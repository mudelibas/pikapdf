//! The list of PDFs and the few Ghostscript runs that work through it at the same time.
use crate::gs::{Cancel, Compression, Failure, Output, Progress};
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::Duration;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct JobView {
    pub id: String,
    pub name: String,
    pub input_path: PathBuf,
    pub status: &'static str, // queued | running | done | optimized | error
    pub page: u32,
    pub total_pages: Option<u32>,
    pub original_size: u64,
    pub compressed_size: Option<u64>,
    pub saved_path: Option<PathBuf>,
    pub error_code: Option<&'static str>,
    pub error_detail: Option<String>,
}

struct Job {
    view: JobView,
    /// Changes whenever the job is reset, so late results of older runs are ignored.
    generation: u64,
    cancel: Option<Arc<Cancel>>,
    output: Option<Output>,
}

impl Job {
    fn discard(&mut self) {
        self.generation += 1;
        if let Some(c) = self.cancel.take() {
            c.cancel();
        }
        if let Some(o) = self.output.take() {
            remove_dir(&o.temp_dir);
        }
    }
}

/// A finished, unsaved result.
pub struct Ready {
    pub id: String,
    pub name: String,
    pub generation: u64,
    pub input: PathBuf,
    pub output: PathBuf,
}

pub enum Event<'a> {
    Update(&'a JobView),
    Removed(&'a str),
}

type Runner = dyn Fn(&Path, Compression, &Cancel, &mut dyn FnMut(Progress)) -> Result<Output, Failure> + Send + Sync;
type Listener = dyn Fn(Event) + Send + Sync;

struct State {
    jobs: Vec<Job>,
    compression: Compression,
    active: usize,
}

pub struct Queue {
    state: Mutex<State>,
    idle: Condvar,
    concurrency: usize,
    run: Box<Runner>,
    notify: Box<Listener>,
}

fn remove_dir(d: &Path) {
    let _ = std::fs::remove_dir_all(d);
}

impl Queue {
    pub fn new(concurrency: usize, compression: Compression, run: Box<Runner>, notify: Box<Listener>) -> Arc<Self> {
        let state = Mutex::new(State { jobs: vec![], compression, active: 0 });
        Arc::new(Self { state, idle: Condvar::new(), concurrency: concurrency.max(1), run, notify })
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap()
    }

    pub fn add(self: &Arc<Self>, paths: Vec<PathBuf>) -> usize {
        let mut s = self.lock();
        let mut added = 0;
        for p in paths {
            if s.jobs.iter().any(|j| j.view.input_path == p) {
                continue;
            }
            let view = JobView {
                id: uuid::Uuid::new_v4().to_string(),
                name: p.file_name().unwrap_or_default().to_string_lossy().into(),
                original_size: std::fs::metadata(&p).map(|m| m.len()).unwrap_or(0),
                input_path: p,
                status: "queued",
                page: 0,
                total_pages: None,
                compressed_size: None,
                saved_path: None,
                error_code: None,
                error_detail: None,
            };
            (self.notify)(Event::Update(&view));
            s.jobs.push(Job { view, generation: 0, cancel: None, output: None });
            added += 1;
        }
        self.pump(&mut s);
        added
    }

    /// Redoes everything, saved copies too. Only files whose original was replaced stay as they are:
    /// compressing the compressed version again would just ruin it.
    pub fn set_compression(self: &Arc<Self>, c: Compression) {
        let mut s = self.lock();
        s.compression = c;
        for job in s.jobs.iter_mut().filter(|j| j.view.saved_path.as_ref() != Some(&j.view.input_path)) {
            job.discard();
            let v = &mut job.view;
            (v.status, v.page, v.total_pages, v.compressed_size) = ("queued", 0, None, None);
            (v.error_code, v.error_detail, v.saved_path) = (None, None, None);
            (self.notify)(Event::Update(v));
        }
        self.pump(&mut s);
    }

    pub fn remove(self: &Arc<Self>, id: &str) {
        let mut s = self.lock();
        if let Some(i) = s.jobs.iter().position(|j| j.view.id == id) {
            s.jobs.remove(i).discard();
            (self.notify)(Event::Removed(id));
            self.pump(&mut s);
        }
    }

    pub fn clear(&self) {
        for mut job in std::mem::take(&mut self.lock().jobs) {
            job.discard();
            (self.notify)(Event::Removed(&job.view.id));
        }
    }

    /// Stops everything and waits until the killed processes have cleaned up.
    pub fn dispose(&self, timeout: Duration) {
        self.clear();
        let _ = self.idle.wait_timeout_while(self.lock(), timeout, |s| s.active > 0);
    }

    pub fn list(&self) -> Vec<JobView> {
        self.lock().jobs.iter().map(|j| j.view.clone()).collect()
    }

    pub fn get(&self, id: &str) -> Option<JobView> {
        self.lock().jobs.iter().find(|j| j.view.id == id).map(|j| j.view.clone())
    }

    pub fn ready(&self) -> Vec<Ready> {
        let s = self.lock();
        s.jobs
            .iter()
            .filter(|j| j.view.status == "done" && j.view.saved_path.is_none())
            .filter_map(|j| {
                Some(Ready {
                    id: j.view.id.clone(),
                    name: j.view.name.clone(),
                    generation: j.generation,
                    input: j.view.input_path.clone(),
                    output: j.output.as_ref()?.path.clone(),
                })
            })
            .collect()
    }

    /// Ignored if the job was redone or removed while its result was being written.
    pub fn mark_saved(&self, r: &Ready, saved: &Path) {
        let mut s = self.lock();
        if let Some(job) = s.jobs.iter_mut().find(|j| j.view.id == r.id && j.generation == r.generation) {
            job.view.saved_path = Some(saved.into());
            if let Some(o) = job.output.take() {
                remove_dir(&o.temp_dir);
            }
            (self.notify)(Event::Update(&job.view));
        }
    }

    fn pump(self: &Arc<Self>, s: &mut State) {
        let compression = s.compression;
        let running = s.jobs.iter().filter(|j| j.view.status == "running").count();
        let free = self.concurrency.saturating_sub(running);
        for job in s.jobs.iter_mut().filter(|j| j.view.status == "queued").take(free) {
            s.active += 1;
            job.view.status = "running";
            (self.notify)(Event::Update(&job.view));
            let cancel = Arc::new(Cancel::default());
            job.cancel = Some(cancel.clone());
            let (queue, id, generation, input) = (self.clone(), job.view.id.clone(), job.generation, job.view.input_path.clone());
            std::thread::spawn(move || {
                let result = (queue.run)(&input, compression, &cancel, &mut |p| queue.progress(&id, generation, p));
                queue.finish(&id, generation, result);
            });
        }
    }

    fn progress(&self, id: &str, generation: u64, p: Progress) {
        let mut s = self.lock();
        if let Some(job) = s.jobs.iter_mut().find(|j| j.view.id == id && j.generation == generation) {
            match p {
                Progress::Total(n) => job.view.total_pages = Some(n),
                Progress::Page(n) => job.view.page = n,
            }
            (self.notify)(Event::Update(&job.view));
        }
    }

    fn finish(self: &Arc<Self>, id: &str, generation: u64, result: Result<Output, Failure>) {
        let mut s = self.lock();
        s.active -= 1;
        match s.jobs.iter_mut().find(|j| j.view.id == id && j.generation == generation) {
            Some(job) => {
                job.cancel = None;
                let v = &mut job.view;
                match result {
                    Ok(o) => {
                        v.compressed_size = Some(o.size);
                        v.page = v.total_pages.unwrap_or(v.page);
                        if o.size >= v.original_size {
                            v.status = "optimized";
                            remove_dir(&o.temp_dir);
                        } else {
                            v.status = "done";
                            job.output = Some(o);
                        }
                    }
                    Err(f) => {
                        v.status = "error";
                        (v.error_code, v.error_detail) = (Some(f.code), Some(f.detail));
                    }
                }
                (self.notify)(Event::Update(&job.view));
            }
            None => {
                if let Ok(o) = result {
                    remove_dir(&o.temp_dir);
                }
            }
        }
        self.pump(&mut s);
        self.idle.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::files::tests::temp;
    use std::sync::atomic::{AtomicUsize, Ordering::SeqCst};
    use std::time::Instant;

    const C: Compression = Compression { dpi: 150, grayscale: false, strip_metadata: false };

    fn wait(what: &str, f: impl Fn() -> bool) {
        let t = Instant::now();
        while !f() {
            assert!(t.elapsed() < Duration::from_secs(5), "timed out: {what}");
            std::thread::sleep(Duration::from_millis(2));
        }
    }
    fn output(size: u64) -> Output {
        let temp_dir = temp();
        Output { path: temp_dir.join("out.pdf"), temp_dir, size }
    }
    fn input(d: &Path, name: &str) -> PathBuf {
        let p = d.join(name);
        std::fs::write(&p, [0u8; 1000]).unwrap();
        p
    }

    #[test]
    fn limits_concurrency_and_continues_after_errors() {
        let d = temp();
        let (now, max) = (Arc::new(AtomicUsize::new(0)), Arc::new(AtomicUsize::new(0)));
        let (n, m) = (now.clone(), max.clone());
        let q = Queue::new(2, C, Box::new(move |p, _, _, _| {
            m.fetch_max(n.fetch_add(1, SeqCst) + 1, SeqCst);
            std::thread::sleep(Duration::from_millis(15));
            n.fetch_sub(1, SeqCst);
            match p.file_name().unwrap().to_str().unwrap() {
                "0.pdf" => Err(Failure { code: "ENCRYPTED", detail: "pw".into() }),
                "1.pdf" => Ok(output(1000)),
                _ => Ok(output(400)),
            }
        }), Box::new(|_| {}));
        let files: Vec<_> = (0..6).map(|i| input(&d, &format!("{i}.pdf"))).collect();
        assert_eq!(q.add(files.clone()), 6);
        assert_eq!(q.add(files), 0, "same file is listed once");
        wait("all done", || q.list().iter().all(|j| !["queued", "running"].contains(&j.status)));
        let l = q.list();
        assert_eq!((l[0].status, l[0].error_code), ("error", Some("ENCRYPTED")));
        assert_eq!(l[1].status, "optimized");
        assert_eq!((l[5].status, l[5].compressed_size), ("done", Some(400)));
        assert_eq!(max.load(SeqCst), 2);
        assert_eq!(q.ready().len(), 4);
        q.clear();
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn changing_settings_redoes_everything_except_replaced_originals() {
        let d = temp();
        let q = Queue::new(2, C, Box::new(|_, c, _, _| Ok(output(c.dpi as u64))), Box::new(|_| {}));
        q.add(vec![input(&d, "a.pdf"), input(&d, "b.pdf"), input(&d, "c.pdf")]);
        wait("done", || q.ready().len() == 3);
        let ready = q.ready();
        let old = ready[0].output.parent().unwrap().to_path_buf();
        q.mark_saved(&ready[1], &ready[1].input);
        assert!(!ready[1].output.parent().unwrap().exists(), "temp folder removed after saving");
        q.set_compression(Compression { dpi: 72, ..C });
        assert!(!old.exists(), "old result removed");
        q.mark_saved(&ready[0], Path::new("/out/a.pdf"));
        q.mark_saved(&ready[2], Path::new("/out/late.pdf"));
        wait("redone", || q.ready().len() == 2);
        let l = q.list();
        assert_eq!((l[0].compressed_size, l[0].saved_path.is_none()), (Some(72), true));
        assert_eq!((l[1].compressed_size, l[1].saved_path.is_some()), (Some(150), true), "its original is gone");
        let r = q.ready().pop().unwrap();
        q.mark_saved(&r, Path::new("/out/c-pikapdf.pdf"));
        q.set_compression(Compression { dpi: 300, ..C });
        wait("a saved copy is redone too", || q.ready().len() == 2);
        assert_eq!((q.list()[2].compressed_size, q.list()[2].saved_path.is_none()), (Some(300), true));
        q.clear();
        std::fs::remove_dir_all(d).unwrap();
    }

    #[test]
    fn dispose_cancels_and_waits_for_running_work() {
        let d = temp();
        let ended = Arc::new(AtomicUsize::new(0));
        let e = ended.clone();
        let q = Queue::new(1, C, Box::new(move |_, _, cancel, _| {
            wait("cancel", || cancel.is_cancelled());
            std::thread::sleep(Duration::from_millis(30));
            e.fetch_add(1, SeqCst);
            Err(Failure { code: "ABORTED", detail: String::new() })
        }), Box::new(|_| {}));
        q.add(vec![input(&d, "a.pdf"), input(&d, "b.pdf")]);
        q.dispose(Duration::from_secs(3));
        assert_eq!(ended.load(SeqCst), 1, "waited for the running one, never started the other");
        assert!(q.list().is_empty());
        std::fs::remove_dir_all(d).unwrap();
    }
}
