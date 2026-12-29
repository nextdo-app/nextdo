//! One process-wide accelerator. The main webview installs its listener before
//! registration and can replace it on reload without acquiring the key twice.
use tauri::{AppHandle, Emitter, Manager, Wry};
use tauri_plugin_global_shortcut::{GlobalShortcut, ShortcutState};

#[cfg(target_os = "macos")]
const KEY: &str = "Cmd+Shift+Space";
#[cfg(not(target_os = "macos"))]
const KEY: &str = "Ctrl+Shift+Space";

// The plugin uses a non-exclusive Carbon registration. macOS accepts it
// even when an exclusive owner suppresses all delivery. Probe for that
// conflict on the setup thread and immediately relinquish the test binding.
#[cfg(target_os = "macos")]
fn shortcut_available() -> bool {
    use std::ffi::c_void;

    #[repr(C)]
    struct HotKeyId {
        signature: u32,
        id: u32,
    }

    #[link(name = "Carbon", kind = "framework")]
    extern "C" {
        fn GetApplicationEventTarget() -> *mut c_void;
        fn RegisterEventHotKey(
            code: u32,
            modifiers: u32,
            id: HotKeyId,
            target: *mut c_void,
            options: u32,
            reference: *mut *mut c_void,
        ) -> i32;
        fn UnregisterEventHotKey(reference: *mut c_void) -> i32;
    }

    const SPACE: u32 = 0x31;
    const CMD_SHIFT: u32 = (1 << 8) | (1 << 9);
    const EXCLUSIVE: u32 = 1;
    let id = HotKeyId {
        signature: u32::from_be_bytes(*b"NxtD"),
        id: 1,
    };
    let mut reference = std::ptr::null_mut();
    // SAFETY: Tauri setup runs on the main thread. Carbon writes the
    // registration handle to our stack slot and owns it until unregister.
    unsafe {
        RegisterEventHotKey(
            SPACE,
            CMD_SHIFT,
            id,
            GetApplicationEventTarget(),
            EXCLUSIVE,
            &mut reference,
        ) == 0
            && UnregisterEventHotKey(reference) == 0
    }
}

pub fn install(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    if !shortcut_available() {
        eprintln!("capture shortcut unavailable: macOS registration denied");
        return;
    }
    // The Linux backend only receives X11 events. A successful XWayland grab
    // wouldn't make the shortcut available in other Wayland applications.
    #[cfg(target_os = "linux")]
    if std::env::var_os("DISPLAY").is_none()
        || std::env::var("XDG_SESSION_TYPE").as_deref() == Ok("wayland")
    {
        return;
    }
    if let Err(error) = app.plugin(tauri_plugin_global_shortcut::Builder::new().build()) {
        eprintln!("capture shortcut unavailable: {error}");
    }
}

#[tauri::command]
pub fn register_capture(app: AppHandle, key: String) -> Result<(), String> {
    if key != KEY {
        return Err("capture.invalid-shortcut".into());
    }
    let shortcuts = app
        .try_state::<GlobalShortcut<Wry>>()
        .ok_or("capture.unsupported")?;
    if shortcuts.is_registered(KEY) {
        return Ok(());
    }
    shortcuts
        .on_shortcut(KEY, |app, _, event| {
            if event.state != ShortcutState::Pressed {
                return;
            }
            if app.get_webview_window("main").is_none() {
                eprintln!("capture: main window unavailable");
                return;
            }
            if let Err(error) = app.emit_to("main", "capture-request", ()) {
                eprintln!("capture delivery failed: {error}");
                let _ = app.emit_to("main", "capture-failed", ());
            }
        })
        .map_err(|error| {
            eprintln!("capture registration failed: {error}");
            "capture.registration-failed".into()
        })
}

#[tauri::command]
pub fn restore_capture(app: AppHandle) -> Result<(), String> {
    crate::focus_island::restore_main(&app).inspect_err(|err| {
        eprintln!("capture window restore failed: {err}");
    })
}

pub fn release(app: &AppHandle) {
    if let Some(shortcuts) = app.try_state::<GlobalShortcut<Wry>>() {
        if shortcuts.is_registered(KEY) {
            if let Err(error) = shortcuts.unregister(KEY) {
                eprintln!("capture shortcut release failed: {error}");
            }
        }
    }
}
