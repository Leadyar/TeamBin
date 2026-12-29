//! The sound the computer plays: in an online meeting, everyone but the user.
//!
//! macOS 14.4 and later let an app listen through a Core Audio process tap. The
//! system asks the user first; without permission the tap delivers silence, and
//! there is no public way to ask which of the two it is. Other systems have no
//! support here.

/// Mono samples and their rate in Hz. Runs on the audio thread.
pub type OnSamples = Box<dyn Fn(Vec<f32>, f64) + Send + Sync>;

#[cfg(target_os = "macos")]
pub use macos::{available, SystemAudio};

#[cfg(not(target_os = "macos"))]
pub use unsupported::{available, SystemAudio};

#[cfg(not(target_os = "macos"))]
mod unsupported {
    use super::OnSamples;

    pub fn available() -> bool {
        false
    }

    pub struct SystemAudio;

    impl SystemAudio {
        pub fn start(_on_samples: OnSamples) -> Result<Self, String> {
            Err("not supported on this system".to_owned())
        }

        pub fn follow_output(&mut self) {}
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use std::ffi::{c_char, c_void, CStr};
    use std::ptr::null;
    use std::sync::Arc;
    use std::time::{Duration, Instant};

    use objc2::rc::{autoreleasepool, Allocated, Retained};
    use objc2::runtime::{AnyClass, AnyObject, Bool};
    use objc2::{msg_send, ClassType};
    use objc2_foundation::{
        NSArray, NSMutableDictionary, NSNumber, NSOperatingSystemVersion, NSProcessInfo, NSString,
        NSUUID,
    };

    use super::OnSamples;

    type ObjectId = u32;
    type Status = i32;
    type IoProc = unsafe extern "C" fn(
        ObjectId,
        *const c_void,
        *const BufferList,
        *const c_void,
        *mut BufferList,
        *const c_void,
        *mut c_void,
    ) -> Status;
    type CreateTap = unsafe extern "C" fn(*mut AnyObject, *mut ObjectId) -> Status;
    type DestroyTap = unsafe extern "C" fn(ObjectId) -> Status;

    const SYSTEM_OBJECT: ObjectId = 1;
    /// How often a change of the output device is looked for.
    const FOLLOW_INTERVAL: Duration = Duration::from_secs(2);

    #[repr(C)]
    struct Address {
        selector: u32,
        scope: u32,
        element: u32,
    }

    #[repr(C)]
    struct Buffer {
        channels: u32,
        byte_size: u32,
        data: *const f32,
    }

    #[repr(C)]
    struct BufferList {
        count: u32,
        /// `count` buffers follow each other in memory.
        first: Buffer,
    }

    /// `AudioStreamBasicDescription`
    #[repr(C)]
    #[derive(Default)]
    struct StreamFormat {
        sample_rate: f64,
        format_id: u32,
        format_flags: u32,
        bytes_per_packet: u32,
        frames_per_packet: u32,
        bytes_per_frame: u32,
        channels_per_frame: u32,
        bits_per_channel: u32,
        reserved: u32,
    }

    #[link(name = "CoreAudio", kind = "framework")]
    extern "C" {
        fn AudioObjectGetPropertyData(
            object: ObjectId,
            address: *const Address,
            qualifier_size: u32,
            qualifier: *const c_void,
            size: *mut u32,
            data: *mut c_void,
        ) -> Status;
        fn AudioHardwareCreateAggregateDevice(
            description: *const c_void,
            device: *mut ObjectId,
        ) -> Status;
        fn AudioHardwareDestroyAggregateDevice(device: ObjectId) -> Status;
        fn AudioDeviceCreateIOProcID(
            device: ObjectId,
            proc_: IoProc,
            client: *mut c_void,
            id: *mut Option<IoProc>,
        ) -> Status;
        fn AudioDeviceDestroyIOProcID(device: ObjectId, id: Option<IoProc>) -> Status;
        fn AudioDeviceStart(device: ObjectId, id: Option<IoProc>) -> Status;
        fn AudioDeviceStop(device: ObjectId, id: Option<IoProc>) -> Status;
    }

    extern "C" {
        fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
    }

    /// Looked up at run time: linking them would keep the app from starting on
    /// the older systems it supports.
    fn tap_functions() -> Option<(CreateTap, DestroyTap)> {
        const RTLD_DEFAULT: *mut c_void = -2isize as *mut c_void;
        let find = |name: &CStr| {
            // SAFETY: `name` ends with a NUL, and `RTLD_DEFAULT` is a valid handle.
            let symbol = unsafe { dlsym(RTLD_DEFAULT, name.as_ptr()) };
            (!symbol.is_null()).then_some(symbol)
        };
        let create = find(c"AudioHardwareCreateProcessTap")?;
        let destroy = find(c"AudioHardwareDestroyProcessTap")?;
        // SAFETY: the signatures are those of AudioHardwareTapping.h.
        Some(unsafe {
            (
                std::mem::transmute::<*mut c_void, CreateTap>(create),
                std::mem::transmute::<*mut c_void, DestroyTap>(destroy),
            )
        })
    }

    pub fn available() -> bool {
        // 14.4 is the first system that asks the user with our explanation.
        let needed = NSOperatingSystemVersion {
            majorVersion: 14,
            minorVersion: 4,
            patchVersion: 0,
        };
        NSProcessInfo::processInfo().isOperatingSystemAtLeastVersion(needed)
            && tap_functions().is_some()
    }

    const fn code(text: &[u8; 4]) -> u32 {
        u32::from_be_bytes(*text)
    }

    /// Reads a property that is a plain value.
    fn property<T: Default>(object: ObjectId, selector: &[u8; 4]) -> Result<T, String> {
        let address = Address {
            selector: code(selector),
            scope: code(b"glob"),
            element: 0,
        };
        let mut value = T::default();
        let mut size = size_of::<T>() as u32;
        // SAFETY: `value` has room for the `size` bytes that are asked for.
        check("read audio property", unsafe {
            AudioObjectGetPropertyData(
                object,
                &address,
                0,
                null(),
                &mut size,
                (&raw mut value).cast(),
            )
        })?;
        Ok(value)
    }

    fn check(what: &str, status: Status) -> Result<(), String> {
        if status == 0 {
            Ok(())
        } else {
            Err(format!("{what}: {status}"))
        }
    }

    fn output_device() -> Option<ObjectId> {
        property(SYSTEM_OBJECT, b"dOut").ok()
    }

    struct Client {
        on_samples: Arc<OnSamples>,
        sample_rate: f64,
    }

    /// A running tap. Each part is released on drop, also when a later one
    /// could not be made.
    #[derive(Default)]
    struct Capture {
        tap: Option<(ObjectId, DestroyTap)>,
        device: Option<ObjectId>,
        proc_id: Option<IoProc>,
        client: Option<Box<Client>>,
    }

    // SAFETY: Core Audio's functions may be called from any thread, and the
    // client is only read, by the audio thread, until the device is stopped.
    unsafe impl Send for Capture {}

    impl Capture {
        fn start(on_samples: Arc<OnSamples>) -> Result<Self, String> {
            autoreleasepool(|_| {
                let mut capture = Capture::default();
                let (create_tap, destroy_tap) = tap_functions().ok_or("no process taps")?;
                let class = AnyClass::get(c"CATapDescription").ok_or("no tap description")?;

                let nobody = NSArray::<NSNumber>::new();
                // SAFETY: the methods and their types are those of CATapDescription.h.
                let (description, uid) = unsafe {
                    let allocated: Allocated<AnyObject> = msg_send![class, alloc];
                    let description: Option<Retained<AnyObject>> =
                        msg_send![allocated, initMonoGlobalTapButExcludeProcesses: &*nobody];
                    let description = description.ok_or("no tap description")?;
                    let _: () = msg_send![&*description, setPrivate: Bool::YES];
                    let uuid: Retained<NSUUID> = msg_send![&*description, UUID];
                    (description, uuid.UUIDString())
                };
                let mut tap = 0;
                // SAFETY: the description is alive, and `tap` receives the new id.
                check("create tap", unsafe {
                    create_tap(Retained::as_ptr(&description).cast_mut(), &mut tap)
                })?;
                capture.tap = Some((tap, destroy_tap));
                let format: StreamFormat = property(tap, b"tfmt")?;
                if format.sample_rate <= 0.0 || format.bits_per_channel != 32 {
                    return Err("unexpected tap format".to_owned());
                }

                let sub_tap = NSMutableDictionary::<NSString, AnyObject>::new();
                sub_tap.insert(&*NSString::from_str("uid"), uid.as_super().as_super());
                sub_tap.insert(
                    &*NSString::from_str("drift"),
                    NSNumber::new_bool(true).as_super().as_super().as_super(),
                );
                let taps = NSArray::from_slice(&[&*sub_tap]);
                let aggregate = NSMutableDictionary::<NSString, AnyObject>::new();
                let name = NSString::from_str("TeamBin meeting audio");
                let device_uid = NSUUID::new().UUIDString();
                let yes = NSNumber::new_bool(true);
                aggregate.insert(&*NSString::from_str("name"), name.as_super().as_super());
                aggregate.insert(
                    &*NSString::from_str("uid"),
                    device_uid.as_super().as_super(),
                );
                // Private: other apps do not see the device.
                aggregate.insert(
                    &*NSString::from_str("private"),
                    yes.as_super().as_super().as_super(),
                );
                aggregate.insert(&*NSString::from_str("taps"), taps.as_super().as_super());
                let mut device = 0;
                // SAFETY: NSDictionary is toll-free bridged to the CFDictionary that is expected.
                check("create device", unsafe {
                    AudioHardwareCreateAggregateDevice(
                        Retained::as_ptr(&aggregate).cast(),
                        &mut device,
                    )
                })?;
                capture.device = Some(device);

                let client = capture.client.insert(Box::new(Client {
                    on_samples,
                    sample_rate: format.sample_rate,
                }));
                let client: *const Client = &**client;
                let mut proc_id = None;
                // SAFETY: `client` stays in its box until the device is stopped, in `drop`.
                check("create audio callback", unsafe {
                    AudioDeviceCreateIOProcID(
                        device,
                        receive,
                        client.cast_mut().cast(),
                        &mut proc_id,
                    )
                })?;
                capture.proc_id = proc_id;
                // SAFETY: both ids were just made.
                check("start device", unsafe { AudioDeviceStart(device, proc_id) })?;
                Ok(capture)
            })
        }
    }

    impl Drop for Capture {
        fn drop(&mut self) {
            // SAFETY: each id is one this value made and has not released yet.
            // Stopping waits for a running callback, so the client is freed after it.
            unsafe {
                if let Some(device) = self.device {
                    if self.proc_id.is_some() {
                        AudioDeviceStop(device, self.proc_id);
                        AudioDeviceDestroyIOProcID(device, self.proc_id);
                    }
                    AudioHardwareDestroyAggregateDevice(device);
                }
                if let Some((tap, destroy)) = self.tap {
                    destroy(tap);
                }
            }
        }
    }

    unsafe extern "C" fn receive(
        _device: ObjectId,
        _now: *const c_void,
        input: *const BufferList,
        _input_time: *const c_void,
        _output: *mut BufferList,
        _output_time: *const c_void,
        client: *mut c_void,
    ) -> Status {
        if input.is_null() || client.is_null() {
            return 0;
        }
        // SAFETY: Core Audio passes a valid list, and `client` as it was given.
        let (client, list) = unsafe { (&*client.cast::<Client>(), &*input) };
        if list.count == 0 || list.first.data.is_null() || list.first.channels == 0 {
            return 0;
        }
        // SAFETY: the buffer holds `byte_size` bytes of 32-bit floats.
        let samples = unsafe {
            std::slice::from_raw_parts(
                list.first.data,
                list.first.byte_size as usize / size_of::<f32>(),
            )
        };
        let channels = list.first.channels as usize;
        let mono = samples
            .chunks_exact(channels)
            .map(|frame| frame.iter().sum::<f32>() / channels as f32)
            .collect();
        (client.on_samples)(mono, client.sample_rate);
        0
    }

    pub struct SystemAudio {
        on_samples: Arc<OnSamples>,
        capture: Option<Capture>,
        output: Option<ObjectId>,
        checked_at: Instant,
    }

    impl SystemAudio {
        pub fn start(on_samples: OnSamples) -> Result<Self, String> {
            let on_samples = Arc::new(on_samples);
            Ok(Self {
                output: output_device(),
                capture: Some(Capture::start(on_samples.clone())?),
                on_samples,
                checked_at: Instant::now(),
            })
        }

        /// Starts again when the sound goes to another device, for example to
        /// headphones: their sample rate can differ. Meant to be called often.
        pub fn follow_output(&mut self) {
            if self.checked_at.elapsed() < FOLLOW_INTERVAL {
                return;
            }
            self.checked_at = Instant::now();
            let output = output_device();
            if self.capture.is_some() && output == self.output {
                return;
            }
            self.output = output;
            self.capture = None;
            match Capture::start(self.on_samples.clone()) {
                Ok(capture) => self.capture = Some(capture),
                Err(error) => eprintln!("[transcription] system audio: {error}"),
            }
        }
    }

    // The layouts of CoreAudioBaseTypes.h.
    const _: () = assert!(size_of::<StreamFormat>() == 40);
    const _: () = assert!(std::mem::offset_of!(BufferList, first) == 8);
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    /// Asks for the permission, so it only runs by hand. Counts the samples and
    /// keeps none of them.
    #[test]
    #[ignore = "listens to the sound of this computer"]
    fn a_tap_delivers_samples_and_ends() {
        assert!(available());
        for _ in 0..2 {
            let count = Arc::new(AtomicUsize::new(0));
            let counter = count.clone();
            let mut audio = SystemAudio::start(Box::new(move |samples, rate| {
                assert!(rate >= 8_000.0);
                counter.fetch_add(samples.len(), Ordering::Relaxed);
            }))
            .unwrap();
            std::thread::sleep(std::time::Duration::from_millis(2_500));
            audio.follow_output();
            drop(audio);
            let heard = count.load(Ordering::Relaxed);
            println!("{heard} samples");
            std::thread::sleep(std::time::Duration::from_millis(300));
            assert_eq!(count.load(Ordering::Relaxed), heard);
        }
    }
}
