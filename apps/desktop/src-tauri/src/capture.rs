//! One process-wide accelerator. The main webview installs its listener before
//! registration and can replace it on reload without acquiring the key twice.
use std::sync::Mutex;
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

// Events only wake the webview. Until the UI acknowledges an open sheet,
// retain one request across reloads and coalesce further key presses.
#[derive(Default)]
struct Requests {
    sequence: u32,
    pending: Option<u32>,
}

impl Requests {
    fn enqueue(&mut self) -> u32 {
        if let Some(id) = self.pending {
            return id;
        }
        self.sequence = self.sequence.wrapping_add(1);
        self.pending = Some(self.sequence);
        self.sequence
    }

    fn finish(&mut self, id: u32) {
        // A late acknowledgement from the previous webview must never
        // discard the next shortcut.
        if self.pending == Some(id) {
            self.pending = None;
        }
    }
}

fn requests(app: &AppHandle) -> std::sync::MutexGuard<'_, Requests> {
    app.state::<Mutex<Requests>>()
        .inner()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub fn install(app: &AppHandle) {
    app.manage(Mutex::new(Requests::default()));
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
pub fn register_capture(app: AppHandle, key: String) -> Result<bool, String> {
    if key != KEY {
        return Err("capture.invalid-shortcut".into());
    }
    let shortcuts = app
        .try_state::<GlobalShortcut<Wry>>()
        .ok_or("capture.unsupported")?;
    if !shortcuts.is_registered(KEY) {
        shortcuts
            .on_shortcut(KEY, |app, _, event| {
                if event.state != ShortcutState::Pressed {
                    return;
                }
                requests(app).enqueue();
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
                "capture.registration-failed".to_string()
            })?;
    }
    // The caller has already installed both listeners. This also covers
    // presses for which emit_to succeeded while no JS listener existed.
    Ok(requests(&app).pending.is_some())
}

#[tauri::command]
pub fn restore_capture(app: AppHandle) -> Result<Option<u32>, String> {
    let pending = requests(&app).pending;
    let Some(id) = pending else {
        // Duplicate wake (registration response racing a live event).
        return Ok(None);
    };
    crate::focus_island::restore_main(&app).inspect_err(|err| {
        requests(&app).finish(id);
        eprintln!("capture window restore failed: {err}");
    })?;
    Ok(Some(id))
}

#[tauri::command]
pub fn acknowledge_capture(app: AppHandle, id: u32) {
    requests(&app).finish(id);
}

#[test]
fn pending_request_survives_reload_and_stale_acknowledgements() {
    let mut requests = Requests::default();
    let first = requests.enqueue();
    assert_eq!(requests.enqueue(), first);
    assert_eq!(requests.pending, Some(first));
    requests.finish(first);
    assert_eq!(requests.pending, None);

    let next = requests.enqueue();
    requests.finish(first);
    assert_eq!(requests.pending, Some(next));
    requests.finish(next);
    assert_eq!(requests.pending, None);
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
