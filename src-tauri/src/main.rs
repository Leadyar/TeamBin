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

                let _ = std::fs::create_dir_all(&macos_dir);
                let info_plist = r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>CFBundleName</key>
    <string>TeamBin</string>
    <key>CFBundleDisplayName</key>
    <string>TeamBin</string>
    <key>CFBundleIdentifier</key>
    <string>com.teambin.desktop</string>
    <key>CFBundleVersion</key>
    <string>0.1.0</string>
    <key>CFBundleShortVersionString</key>
    <string>0.1.0</string>
    <key>CFBundleExecutable</key>
    <string>team_bin</string>
    <key>NSHighResolutionCapable</key>
    <true/>
</dict>
</plist>"#;
                let _ = std::fs::write(contents_dir.join("Info.plist"), info_plist);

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
