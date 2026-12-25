//! Saving finished results, one save at a time.
use crate::files;
use crate::queue::{Queue, Ready};
use crate::settings::Settings;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

/// Questions only the user can answer, through system dialogs.
pub trait Ask {
    fn confirm_overwrite(&self) -> bool;
    fn folder(&self) -> Option<PathBuf>;
    fn save_as(&self, suggested: &Path) -> Option<PathBuf>;
    fn trash(&self, p: &Path) -> Result<(), String>;
}

#[derive(Default, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveAll {
    pub saved: usize,
    pub skipped_optimized: usize,
    pub failed: Vec<Failed>,
    pub cancelled: bool,
    pub busy: bool,
}

#[derive(Debug, Serialize)]
pub struct Failed {
    pub name: String,
    pub message: String,
}

#[derive(Default, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveOne {
    pub saved: bool,
    pub file_path: Option<PathBuf>,
    pub message: Option<String>,
}

/// Two overlapping saves of the same file could trash an original twice.
#[derive(Default)]
pub struct SaveLock(AtomicBool);
struct Held<'a>(&'a AtomicBool);
impl SaveLock {
    fn take(&self) -> Option<Held<'_>> {
        (!self.0.swap(true, Ordering::SeqCst)).then_some(Held(&self.0))
    }
}
impl Drop for Held<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

pub fn save_all(queue: &Queue, settings: &Mutex<Settings>, persist: &dyn Fn(&Settings), lock: &SaveLock, ask: &dyn Ask) -> SaveAll {
    let Some(_held) = lock.take() else {
        return SaveAll { busy: true, ..Default::default() };
    };
    let cancelled = || SaveAll { cancelled: true, ..Default::default() };
    let change = |f: &dyn Fn(&mut Settings)| {
        let mut s = settings.lock().unwrap();
        f(&mut s);
        persist(&s);
    };
    let current = settings.lock().unwrap().clone();
    let (overwrite, mut folder) = (current.save_mode == "overwrite", None);
    if !queue.ready().is_empty() {
        if overwrite && !current.overwrite_confirmed {
            if !ask.confirm_overwrite() {
                return cancelled();
            }
            change(&|s| s.overwrite_confirmed = true);
        }
        if current.save_mode == "folder" {
            folder = current.save_folder;
            if folder.is_none() {
                let Some(chosen) = ask.folder() else { return cancelled() };
                change(&|s| s.save_folder = Some(chosen.clone()));
                folder = Some(chosen);
            }
        }
    }
    let mut result = SaveAll { skipped_optimized: queue.list().iter().filter(|j| j.status == "optimized").count(), ..Default::default() };
    for r in queue.ready() {
        let saved = if overwrite {
            files::replace_original(&r.output, &r.input, &|p| ask.trash(p))
        } else {
            files::save_beside(&r.output, &r.input, folder.as_deref()).map_err(|e| e.to_string())
        };
        match saved {
            Ok(p) => {
                queue.mark_saved(&r, &p);
                result.saved += 1;
            }
            Err(message) => result.failed.push(Failed { name: r.name, message }),
        }
    }
    result
}

pub fn save_one(queue: &Queue, id: &str, lock: &SaveLock, ask: &dyn Ask) -> SaveOne {
    let Some(_held) = lock.take() else { return SaveOne::default() };
    let find = || queue.ready().into_iter().find(|r| r.id == id);
    let Some(target) = find().and_then(|r| ask.save_as(&files::target_path(&r.input, None))) else {
        return SaveOne::default();
    };
    // The file may have been removed or redone while the dialog was open.
    let Some(r) = find() else { return SaveOne::default() };
    match write_chosen(&r, &target, ask) {
        Ok(()) => {
            queue.mark_saved(&r, &target);
            SaveOne { saved: true, file_path: Some(target), message: None }
        }
        Err(e) => SaveOne { message: Some(e), ..Default::default() },
    }
}

fn write_chosen(r: &Ready, target: &Path, ask: &dyn Ask) -> Result<(), String> {
    if files::same_path(target, &r.input) {
        return files::replace_original(&r.output, &r.input, &|p| ask.trash(p)).map(|_| ());
    }
    // The system dialog has already asked about replacing an existing file.
    std::fs::copy(&r.output, target).map(|_| ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::files::tests::temp;
    use crate::gs::Output;
    use std::cell::Cell;
    use std::fs;
    use std::sync::Arc;

    struct Fake {
        dir: PathBuf,
        confirm: bool,
        asked: Cell<u32>,
        target: Option<PathBuf>,
    }
    impl Ask for Fake {
        fn confirm_overwrite(&self) -> bool {
            self.asked.set(self.asked.get() + 1);
            self.confirm
        }
        fn folder(&self) -> Option<PathBuf> {
            None
        }
        fn save_as(&self, _: &Path) -> Option<PathBuf> {
            self.target.clone()
        }
        fn trash(&self, p: &Path) -> Result<(), String> {
            fs::rename(p, self.dir.join("trash").join(p.file_name().unwrap())).map_err(|e| e.to_string())
        }
    }

    fn setup(names: &[&str]) -> (PathBuf, Arc<Queue>, Fake) {
        let dir = temp();
        fs::create_dir(dir.join("trash")).unwrap();
        let q = Queue::new(1, Settings::default().compression(), Box::new(|_, _, _, _| {
            let temp_dir = temp();
            let path = temp_dir.join("out.pdf");
            fs::write(&path, "SMALL").unwrap();
            Ok(Output { path, temp_dir, size: 5 })
        }), Box::new(|_| {}));
        q.add(names.iter().map(|n| { let p = dir.join(n); fs::write(&p, "ORIGINAL").unwrap(); p }).collect());
        while q.ready().len() < names.len() {
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        let fake = Fake { dir: dir.clone(), confirm: true, asked: Cell::new(0), target: None };
        (dir, q, fake)
    }
    fn mode(m: &str) -> Mutex<Settings> {
        Mutex::new(Settings { save_mode: m.into(), ..Default::default() })
    }

    #[test]
    fn overwrite_asks_once_and_cancel_saves_nothing() {
        let (d, q, mut ask) = setup(&["a.pdf"]);
        let (s, lock) = (mode("overwrite"), SaveLock::default());
        ask.confirm = false;
        assert!(save_all(&q, &s, &|_| {}, &lock, &ask).cancelled);
        assert_eq!(fs::read_to_string(d.join("a.pdf")).unwrap(), "ORIGINAL");
        ask.confirm = true;
        assert_eq!(save_all(&q, &s, &|_| {}, &lock, &ask).saved, 1);
        assert_eq!(fs::read_to_string(d.join("a.pdf")).unwrap(), "SMALL");
        assert_eq!(fs::read_to_string(d.join("trash/a.pdf")).unwrap(), "ORIGINAL");
        assert_eq!(save_all(&q, &s, &|_| {}, &lock, &ask).saved, 0, "nothing is saved twice");
        assert_eq!(ask.asked.get(), 2);
        assert!(s.lock().unwrap().overwrite_confirmed);
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn one_failure_does_not_stop_the_others() {
        let (d, q, ask) = setup(&["a.pdf", "b.pdf"]);
        fs::remove_file(d.join("a.pdf")).unwrap();
        let s = mode("overwrite");
        let r = save_all(&q, &s, &|_| {}, &SaveLock::default(), &ask);
        assert_eq!((r.saved, r.failed.len(), r.failed[0].name.as_str()), (1, 1, "a.pdf"));
        q.clear();
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn second_save_is_refused_and_folder_choice_can_be_cancelled() {
        let (d, q, ask) = setup(&["a.pdf"]);
        let lock = SaveLock::default();
        let held = lock.take();
        assert!(save_all(&q, &mode("beside"), &|_| {}, &lock, &ask).busy);
        drop(held);
        assert!(save_all(&q, &mode("folder"), &|_| {}, &lock, &ask).cancelled);
        assert_eq!(save_all(&q, &mode("beside"), &|_| {}, &lock, &ask).saved, 1);
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn save_as_onto_the_original_goes_through_the_trash() {
        let (d, q, mut ask) = setup(&["a.pdf"]);
        let id = q.list()[0].id.clone();
        assert!(!save_one(&q, &id, &SaveLock::default(), &ask).saved, "dialog cancelled");
        ask.target = Some(d.join("a.pdf"));
        assert!(save_one(&q, &id, &SaveLock::default(), &ask).saved);
        assert_eq!(fs::read_to_string(d.join("trash/a.pdf")).unwrap(), "ORIGINAL");
        fs::remove_dir_all(d).unwrap();
    }
}
