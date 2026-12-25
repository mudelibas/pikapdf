#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;
mod gs;
mod i18n;
mod links;
mod menu;
mod queue;
mod saving;
mod settings;

use i18n::texts;
use queue::{Event, JobView, Queue};
use saving::{SaveAll, SaveLock, SaveOne};
use serde::Serialize;
use serde_json::{json, Map, Value};
use settings::Settings;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, RunEvent, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

struct App {
    queue: Arc<Queue>,
    settings: Mutex<Settings>,
    settings_file: PathBuf,
    save_lock: SaveLock,
    gs: PathBuf,
}

impl App {
    fn persist(&self, s: &Settings) {
        if let Err(e) = s.save(&self.settings_file) {
            eprintln!("settings not saved: {e}");
        }
    }
}

#[derive(Clone, Default, Serialize)]
struct Added {
    ignored: usize,
    truncated: bool,
}

/// Files opened from Finder can arrive before the app is ready.
static EARLY: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());
static PAGE_READY: AtomicBool = AtomicBool::new(false);

fn add_paths(app: &AppHandle, paths: Vec<PathBuf>) -> Added {
    let found = files::collect_pdfs(&paths, files::MAX_FILES);
    app.state::<App>().queue.add(found.files);
    Added { ignored: found.ignored, truncated: found.truncated }
}

fn add_in_background(app: &AppHandle, paths: Vec<PathBuf>) {
    if paths.is_empty() {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let added = add_paths(&app, paths);
        let _ = app.emit("files:added", added);
    });
}

// ── Commands for the window. It names work by id only, never by path. ──────────

#[tauri::command(async)]
fn pick_files(app: AppHandle, window: WebviewWindow) -> Added {
    let picked = app.dialog().file().set_parent(&window).add_filter("PDF", &["pdf"]).blocking_pick_files();
    let paths = picked.into_iter().flatten().filter_map(|f| f.into_path().ok()).collect();
    add_paths(&app, paths)
}

#[tauri::command(async)]
fn list_jobs(app: State<App>) -> Vec<JobView> {
    app.queue.list()
}

#[tauri::command(async)]
fn remove_job(app: State<App>, id: String) {
    app.queue.remove(&id);
}

#[tauri::command(async)]
fn clear_jobs(app: State<App>) {
    app.queue.clear();
}

#[tauri::command(async)]
fn get_settings(app: State<App>) -> Settings {
    app.settings.lock().unwrap().clone()
}

#[tauri::command(async)]
fn set_settings(app: AppHandle, state: State<App>, partial: Map<String, Value>) -> Settings {
    let (before, now) = {
        let mut s = state.settings.lock().unwrap();
        let before = s.clone();
        s.apply(&partial);
        state.persist(&s);
        if s.compression() != before.compression() {
            state.queue.set_compression(s.compression());
        }
        (before, s.clone())
    };
    if now.language != before.language {
        i18n::choose(&now.language);
        if let Err(e) = menu::build(&app).and_then(|m| app.set_menu(m)) {
            eprintln!("menu language not changed: {e}");
        }
    }
    now
}

fn ask_folder(app: &AppHandle, window: &WebviewWindow) -> Option<PathBuf> {
    app.dialog().file().set_parent(window).blocking_pick_folder()?.into_path().ok()
}

#[tauri::command(async)]
fn pick_save_folder(app: AppHandle, window: WebviewWindow, state: State<App>) -> bool {
    let Some(folder) = ask_folder(&app, &window) else { return false };
    let mut s = state.settings.lock().unwrap();
    s.save_mode = "folder".into();
    s.save_folder = Some(folder);
    state.persist(&s);
    true
}

struct Dialogs(AppHandle, WebviewWindow);

impl saving::Ask for Dialogs {
    fn confirm_overwrite(&self) -> bool {
        let t = |k| texts().native(k);
        self.0
            .dialog()
            .message(t("confirmBody"))
            .title(t("confirmTitle"))
            .kind(MessageDialogKind::Warning)
            .parent(&self.1)
            .buttons(MessageDialogButtons::OkCancelCustom(t("confirmOk").into(), t("cancel").into()))
            .blocking_show()
    }
    fn folder(&self) -> Option<PathBuf> {
        ask_folder(&self.0, &self.1)
    }
    fn save_as(&self, suggested: &Path) -> Option<PathBuf> {
        let mut dialog = self.0.dialog().file().set_parent(&self.1).add_filter("PDF", &["pdf"]);
        if let (Some(dir), Some(name)) = (suggested.parent(), suggested.file_name()) {
            dialog = dialog.set_directory(dir).set_file_name(name.to_string_lossy());
        }
        dialog.blocking_save_file()?.into_path().ok()
    }
    fn trash(&self, p: &Path) -> Result<(), String> {
        files::move_to_trash(p)
    }
}

#[tauri::command(async)]
fn save_all(app: AppHandle, window: WebviewWindow, state: State<App>) -> SaveAll {
    saving::save_all(&state.queue, &state.settings, &|s| state.persist(s), &state.save_lock, &Dialogs(app, window))
}

#[tauri::command(async)]
fn save_one_as(app: AppHandle, window: WebviewWindow, state: State<App>, id: String) -> SaveOne {
    saving::save_one(&state.queue, &id, &state.save_lock, &Dialogs(app, window))
}

#[tauri::command(async)]
fn reveal(app: AppHandle, state: State<App>, id: String) {
    if let Some(p) = state.queue.get(&id).and_then(|j| j.saved_path) {
        let _ = app.opener().reveal_item_in_dir(p);
    }
}

#[tauri::command(async)]
fn copy_error(state: State<App>, id: String) {
    if let Some(text) = state.queue.get(&id).and_then(|j| j.error_detail) {
        let _ = arboard::Clipboard::new().and_then(|mut c| c.set_text(text));
    }
}

#[tauri::command(async)]
fn app_info(state: State<App>) -> Value {
    json!({
        "locale": texts().locale,
        "strings": texts().ui(),
        "gsVersion": gs::version(&state.gs),
        "company": { "name": links::COMPANY, "country": links::COUNTRY },
    })
}

#[tauri::command(async)]
fn open_link(app: AppHandle, key: String) {
    if key == "licenses" {
        if let Ok(dir) = app.path().resource_dir() {
            let _ = app.opener().open_path(dir.join("licenses/THIRD-PARTY-NOTICES.txt").to_string_lossy(), None::<&str>);
        }
    } else if let Some(url) = links::link(&key) {
        let _ = app.opener().open_url(url, None::<&str>);
    }
}

// ── App ────────────────────────────────────────────────────────────────────────

fn gs_path() -> PathBuf {
    let exe = std::env::current_exe().unwrap_or_default();
    exe.with_file_name(if cfg!(windows) { "gs.exe" } else { "gs" })
}

fn setup(app: &AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    gs::sweep_temp(&std::env::temp_dir());
    let settings_file = app.path().app_config_dir()?.join("settings.json");
    let settings = Settings::load(&settings_file);
    i18n::choose(&settings.language);
    let cores = std::thread::available_parallelism().map_or(2, |n| n.get());
    let (gs, runner_gs, events) = (gs_path(), gs_path(), app.clone());
    let queue = Queue::new(
        cores.saturating_sub(1).clamp(1, 3),
        settings.compression(),
        Box::new(move |input, c, cancel, progress| gs::compress(&runner_gs, input, c, cancel, progress)),
        Box::new(move |e| {
            let _ = match e {
                Event::Update(job) => events.emit("job:update", job),
                Event::Removed(id) => events.emit("job:removed", id),
            };
        }),
    );
    app.manage(App { queue, settings: Mutex::new(settings), settings_file, save_lock: SaveLock::default(), gs });
    app.set_menu(menu::build(app)?)?;

    WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title("PikaPDF")
        .inner_size(560.0, 620.0)
        .min_inner_size(460.0, 480.0)
        .visible(false)
        // The window never leaves the app's own page.
        .on_navigation(|url| url.scheme() == "tauri" || url.host_str() == Some("tauri.localhost"))
        // Shown only once the page is there, so nobody sees an empty window.
        .on_page_load(|window, page| {
            if page.event() == PageLoadEvent::Finished {
                PAGE_READY.store(true, Ordering::SeqCst);
                show_window(window.app_handle());
            }
        })
        .build()?;

    let mut paths = std::mem::take(&mut *EARLY.lock().unwrap());
    paths.extend(pdf_args(std::env::args().skip(1)));
    add_in_background(app, paths);
    Ok(())
}

fn pdf_args(args: impl Iterator<Item = String>) -> Vec<PathBuf> {
    args.map(PathBuf::from).filter(|p| p.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf")) && p.is_file()).collect()
}

fn show_window(app: &AppHandle) {
    if !PAGE_READY.load(Ordering::SeqCst) {
        return; // it appears by itself when the page has loaded
    }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn main() {
    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _| {
        show_window(app);
        add_in_background(app, pdf_args(args.into_iter().skip(1)));
    }));
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        .setup(|app| setup(app.handle()))
        .on_menu_event(|app, event| match event.id().as_ref() {
            id @ ("open" | "saveAll" | "about") => {
                show_window(app);
                let _ = app.emit("menu:command", id);
            }
            id => open_link(app.clone(), id.into()),
        })
        .on_window_event(|window, event| match event {
            WindowEvent::DragDrop(DragDropEvent::Enter { .. }) => {
                let _ = window.emit("drag", true);
            }
            WindowEvent::DragDrop(DragDropEvent::Leave) => {
                let _ = window.emit("drag", false);
            }
            WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) => {
                let _ = window.emit("drag", false);
                add_in_background(window.app_handle(), paths.clone());
            }
            // On a Mac, closing the window keeps the app and its list.
            #[cfg(target_os = "macos")]
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let _ = window.hide();
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            pick_files, list_jobs, remove_job, clear_jobs, get_settings, set_settings, pick_save_folder,
            save_all, save_one_as, reveal, copy_error, app_info, open_link
        ])
        .build(tauri::generate_context!())
        .expect("PikaPDF could not start")
        .run(|app, event| match event {
            RunEvent::Exit => {
                if let Some(state) = app.try_state::<App>() {
                    state.queue.dispose(Duration::from_secs(3));
                }
            }
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => show_window(app),
            #[cfg(target_os = "macos")]
            RunEvent::Opened { urls } => {
                let paths: Vec<PathBuf> = urls.iter().filter_map(|u| u.to_file_path().ok()).collect();
                if app.try_state::<App>().is_some() {
                    show_window(app);
                    add_in_background(app, paths);
                } else {
                    EARLY.lock().unwrap().extend(paths);
                }
            }
            _ => {}
        });
}
