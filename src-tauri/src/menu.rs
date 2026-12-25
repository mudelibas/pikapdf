use crate::i18n::texts;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem as Std, Submenu};
use tauri::{AppHandle, Wry};

/// Items without a system role: "open", "saveAll", "about" go to the window, the rest are links.
pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let t = |k| texts().native(k);
    let item = |id: &str, key: Option<&str>| MenuItem::with_id(app, id, texts().native(id), true, key);
    let line = || Std::separator(app);
    let menu = Menu::new(app)?;

    #[cfg(target_os = "macos")]
    menu.append(&Submenu::with_items(app, "PikaPDF", true, &[
        &item("about", None)?,
        &line()?,
        &Std::services(app, Some(t("services")))?,
        &line()?,
        &Std::hide(app, Some(t("hide")))?,
        &Std::hide_others(app, Some(t("hideOthers")))?,
        &Std::show_all(app, Some(t("unhide")))?,
        &line()?,
        &Std::quit(app, Some(t("quit")))?,
    ])?)?;

    let file = Submenu::with_items(app, t("file"), true, &[
        &item("open", Some("CmdOrCtrl+O"))?,
        &item("saveAll", Some("CmdOrCtrl+S"))?,
        &line()?,
    ])?;
    #[cfg(target_os = "macos")]
    file.append(&Std::close_window(app, Some(t("close")))?)?;
    #[cfg(not(target_os = "macos"))]
    file.append(&Std::quit(app, Some(t("quit")))?)?;
    menu.append(&file)?;

    #[cfg(target_os = "macos")]
    menu.append_items(&[
        &Submenu::with_items(app, t("edit"), true, &[
            &Std::undo(app, Some(t("undo")))?,
            &Std::redo(app, Some(t("redo")))?,
            &line()?,
            &Std::cut(app, Some(t("cut")))?,
            &Std::copy(app, Some(t("copy")))?,
            &Std::paste(app, Some(t("paste")))?,
            &Std::select_all(app, Some(t("selectAll")))?,
        ])?,
        &Submenu::with_items(app, t("window"), true, &[
            &Std::minimize(app, Some(t("minimize")))?,
            &Std::maximize(app, Some(t("zoom")))?,
        ])?,
    ])?;

    let help = Submenu::with_items(app, t("help"), true, &[
        &item("website", None)?,
        &item("support", None)?,
        &line()?,
        &item("privacy", None)?,
        &item("terms", None)?,
        &line()?,
        &item("licenses", None)?,
        &item("source", None)?,
    ])?;
    #[cfg(not(target_os = "macos"))]
    help.append_items(&[&line()?, &item("about", None)?])?;
    menu.append(&help)?;
    Ok(menu)
}
