#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "macos")]
fn ensure_macos_bundle() {
    use std::env;
    use std::os::unix::process::CommandExt;
    use std::process::Command;

    if env::var("TEAM_BIN_REEXEC").is_ok() {
        return;
    }

    if let Ok(current_exe) = env::current_exe() {
        let exe_str = current_exe.to_string_lossy();
        if !exe_str.contains(".app/Contents/MacOS") {
            if let Some(parent) = current_exe.parent() {
                let bundle_dir = parent.join("TeamBin.app");
                let contents_dir = bundle_dir.join("Contents");
                let macos_dir = contents_dir.join("MacOS");
                let bundle_exe = macos_dir.join("team_bin");

                let resources_dir = contents_dir.join("Resources");
                let _ = std::fs::create_dir_all(&macos_dir);
                let _ = std::fs::create_dir_all(&resources_dir);
                // The same file as in the real app: without its usage texts,
                // macOS refuses the microphone and the camera without asking.
                // The bundler adds these keys itself.
                let info_plist = include_str!("../Info.plist").replacen(
                    "<dict>",
                    concat!(
                        "<dict>\n    <key>CFBundleExecutable</key>\n    <string>team_bin</string>",
                        "\n    <key>CFBundleIconFile</key>\n    <string>icon</string>",
                        "\n    <key>CFBundleVersion</key>\n    <string>0.1.0</string>",
                        "\n    <key>CFBundleShortVersionString</key>\n    <string>0.1.0</string>",
                    ),
                    1,
                );
                // macOS takes the icon of a notification from the bundle that sends it.
                let icon: &[u8] = include_bytes!("../icons/icon.icns");
                let files = [
                    (contents_dir.join("Info.plist"), info_plist.as_bytes()),
                    (resources_dir.join("icon.icns"), icon),
                ];
                let mut changed = false;
                for (path, content) in files {
                    if std::fs::read(&path).ok().as_deref() != Some(content) {
                        let _ = std::fs::write(&path, content);
                        changed = true;
                    }
                }
                if changed {
                    // macOS keeps the old icon until the date of the bundle folder changes.
                    if let Ok(dir) = std::fs::File::open(&bundle_dir) {
                        let _ = dir.set_modified(std::time::SystemTime::now());
                    }
                }

                if !bundle_exe.exists() {
                    let _ = std::os::unix::fs::symlink(&current_exe, &bundle_exe);
                }

                if bundle_exe.exists() {
                    let mut cmd = Command::new(&bundle_exe);
                    cmd.args(env::args().skip(1));
                    cmd.env("TEAM_BIN_REEXEC", "1");
                    let _ = cmd.exec();
                }
            }
        }
    }
}

fn main() {
    #[cfg(target_os = "macos")]
    {
        ensure_macos_bundle();

        use objc2_foundation::{NSProcessInfo, NSString, NSUserDefaults};
        let defaults = NSUserDefaults::standardUserDefaults();
        defaults.setBool_forKey(true, &NSString::from_str("ApplePersistenceIgnoreState"));
        defaults.setBool_forKey(false, &NSString::from_str("NSQuitAlwaysKeepsWindows"));

        let info = NSProcessInfo::processInfo();
        let name = NSString::from_str("TeamBin");
        info.setProcessName(&name);
    }

    team_bin_lib::run();
}
