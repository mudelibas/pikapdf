//! Runs the bundled Ghostscript for one PDF.
use std::ffi::OsString;
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

pub const TEMP_PREFIX: &str = "pikapdf-";
const STRIP_INFO: &str = "[ /Title () /Author () /Subject () /Keywords () /Creator () /Producer () /DOCINFO pdfmark";
const MAX_LOG: usize = 256 * 1024;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Compression {
    pub dpi: u32,
    pub grayscale: bool,
    pub strip_metadata: bool,
}

#[derive(Debug, PartialEq)]
pub struct Failure {
    pub code: &'static str,
    pub detail: String,
}

impl Failure {
    fn new(code: &'static str, detail: impl Into<String>) -> Self {
        Self { code, detail: detail.into() }
    }
}

#[derive(Debug)]
pub struct Output {
    pub path: PathBuf,
    pub temp_dir: PathBuf,
    pub size: u64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Progress {
    Total(u32),
    Page(u32),
}

/// Lets another thread stop a running Ghostscript.
#[derive(Default)]
pub struct Cancel {
    cancelled: AtomicBool,
    child: Mutex<Option<Child>>,
}

impl Cancel {
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        if let Some(child) = self.child.lock().unwrap().as_mut() {
            let _ = child.kill();
        }
    }
    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }
}

/// Paths are separate arguments (no shell) and absolute, so they can never be read as options.
pub fn build_args(input: &Path, output: &Path, c: Compression) -> Result<Vec<OsString>, String> {
    if !input.is_absolute() || !output.is_absolute() {
        return Err("Input and output paths must be absolute".into());
    }
    if ![72, 150, 300].contains(&c.dpi) {
        return Err(format!("Unsupported dpi: {}", c.dpi));
    }
    let mut args: Vec<OsString> = [
        "-sDEVICE=pdfwrite",
        "-dSAFER",
        "-dNOPAUSE",
        "-dBATCH",
        "-dCompatibilityLevel=1.5",
        "-dDetectDuplicateImages=true",
        "-dCompressFonts=true",
        "-dSubsetFonts=true",
        "-dAutoRotatePages=/None",
    ]
    .map(OsString::from)
    .into();
    for kind in ["Color", "Gray"] {
        args.push(format!("-dDownsample{kind}Images=true").into());
        args.push(format!("-d{kind}ImageResolution={}", c.dpi).into());
        args.push(format!("-d{kind}ImageDownsampleType=/Bicubic").into());
        args.push(format!("-d{kind}ImageDownsampleThreshold=1.0").into());
    }
    args.push("-dDownsampleMonoImages=true".into());
    args.push(format!("-dMonoImageResolution={}", (c.dpi * 2).max(300)).into());
    args.push("-dMonoImageDownsampleType=/Subsample".into());
    if c.grayscale {
        args.push("-sColorConversionStrategy=Gray".into());
        args.push("-dProcessColorModel=/DeviceGray".into());
    }
    if c.strip_metadata {
        args.push("-dOmitXMP=true".into());
    }
    let mut out = OsString::from("-sOutputFile=");
    out.push(output);
    args.push(out);
    // Resolution alone changes nothing when the images are already small, so each level
    // also has its own JPEG quality. If a file grows, the original is kept.
    let (q, s) = match c.dpi {
        300 => ("0.4", 1),
        150 => ("0.76", 2),
        _ => ("1.2", 2),
    };
    args.push("-dPassThroughJPEGImages=false".into());
    let dict = format!("<< /QFactor {q} /Blend 1 /HSamples [{s} 1 1 {s}] /VSamples [{s} 1 1 {s}] >>");
    let all = ["ColorACSImageDict", "ColorImageDict", "GrayACSImageDict", "GrayImageDict"].map(|k| format!("/{k} {dict}")).join(" ");
    args.push("-c".into());
    args.push(format!("<< {all} >> setdistillerparams").into());
    args.push("-f".into());
    args.push(input.into());
    if c.strip_metadata {
        args.push("-c".into());
        args.push(STRIP_INFO.into());
    }
    Ok(args)
}

fn parse_line(line: &str) -> Option<Progress> {
    let line = line.trim();
    if let Some(rest) = line.strip_prefix("Processing pages ") {
        let (from, to) = rest.split_once('.')?.0.split_once(" through ")?;
        let (from, to): (u32, u32) = (from.parse().ok()?, to.parse().ok()?);
        return Some(Progress::Total(to.checked_sub(from)?.checked_add(1)?));
    }
    line.strip_prefix("Page ")?.parse().ok().map(Progress::Page)
}

/// Splits Ghostscript's output into lines, whatever the chunk boundaries are.
#[derive(Default)]
struct LineParser(Vec<u8>);

impl LineParser {
    fn feed(&mut self, chunk: &[u8]) -> Vec<Progress> {
        let mut found = Vec::new();
        for &b in chunk {
            if b == b'\n' {
                found.extend(parse_line(&String::from_utf8_lossy(&self.0)));
                self.0.clear();
            } else if self.0.len() < 1024 {
                self.0.push(b);
            }
        }
        found
    }
}

/// Keeps only the start and the end, so a hostile PDF cannot fill the memory with messages.
fn append_bounded(log: &mut Vec<u8>, chunk: &[u8]) {
    log.extend_from_slice(chunk);
    if log.len() > MAX_LOG {
        log.drain(MAX_LOG / 4..log.len() - MAX_LOG / 4);
    }
}

/// Ghostscript often exits with 0 even when it could not read the input, so its messages decide.
fn classify(success: bool, log: &str, saw_pages: bool, size: u64) -> Option<&'static str> {
    let log = log.to_lowercase();
    let has = |s: &str| log.contains(s);
    if has("requires a password") || (!saw_pages && (has("password") || has("encrypt"))) {
        return Some("ENCRYPTED");
    }
    if !saw_pages || has("couldn't initialise file") || has("couldn't initialize file") || has("no pages will be processed") {
        return Some("INVALID_PDF");
    }
    if !success {
        return Some("GS_FAILED");
    }
    (size == 0).then_some("INVALID_PDF")
}

fn tail(log: &str) -> String {
    let lines: Vec<&str> = log.trim().lines().collect();
    lines[lines.len().saturating_sub(20)..].join("\n")
}

fn command(gs: &Path) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(gs);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    cmd
}

/// Compresses `input` into a fresh private temp folder. The folder is gone again on every failure.
pub fn compress(gs: &Path, input: &Path, c: Compression, cancel: &Cancel, on_progress: &mut dyn FnMut(Progress)) -> Result<Output, Failure> {
    if cancel.is_cancelled() {
        return Err(Failure::new("ABORTED", ""));
    }
    if !gs.exists() {
        return Err(Failure::new("GS_MISSING", gs.display().to_string()));
    }
    let temp_dir = std::env::temp_dir().join(format!("{TEMP_PREFIX}{}", uuid::Uuid::new_v4()));
    create_private_dir(&temp_dir).map_err(|e| Failure::new("GS_FAILED", e.to_string()))?;
    let result = run(gs, input, &temp_dir, c, cancel, on_progress);
    if result.is_err() {
        let _ = std::fs::remove_dir_all(&temp_dir);
    }
    result
}

fn create_private_dir(dir: &Path) -> std::io::Result<()> {
    #[allow(unused_mut)]
    let mut builder = std::fs::DirBuilder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(dir)
}

fn run(gs: &Path, input: &Path, temp_dir: &Path, c: Compression, cancel: &Cancel, on_progress: &mut dyn FnMut(Progress)) -> Result<Output, Failure> {
    let failed = |e: std::io::Error| Failure::new("GS_FAILED", e.to_string());
    let path = temp_dir.join("out.pdf");
    let args = build_args(input, &path, c).map_err(|e| Failure::new("GS_FAILED", e))?;
    let mut child = command(gs)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(failed)?;
    let mut stdout = child.stdout.take().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    *cancel.child.lock().unwrap() = Some(child);
    if cancel.is_cancelled() {
        cancel.cancel(); // cancelled while it was starting
    }

    let log = Arc::new(Mutex::new(Vec::new()));
    let err_log = log.clone();
    let err_thread = std::thread::spawn(move || pump(&mut stderr, |chunk| append_bounded(&mut err_log.lock().unwrap(), chunk)));
    let mut parser = LineParser::default();
    let mut saw_pages = false;
    pump(&mut stdout, |chunk| {
        append_bounded(&mut log.lock().unwrap(), chunk);
        for p in parser.feed(chunk) {
            saw_pages = true;
            on_progress(p);
        }
    });
    let _ = err_thread.join();

    let status = loop {
        let polled = cancel.child.lock().unwrap().as_mut().unwrap().try_wait().map_err(failed)?;
        match polled {
            Some(status) => break status,
            None => std::thread::sleep(Duration::from_millis(5)),
        }
    };
    *cancel.child.lock().unwrap() = None;
    if cancel.is_cancelled() {
        return Err(Failure::new("ABORTED", ""));
    }
    let size = std::fs::metadata(&path).map(|m| m.len()).unwrap_or(0);
    let log = String::from_utf8_lossy(&log.lock().unwrap()).into_owned();
    match classify(status.success(), &log, saw_pages, size) {
        Some(code) => Err(Failure::new(code, tail(&log))),
        None => Ok(Output { path, temp_dir: temp_dir.into(), size }),
    }
}

fn pump(source: &mut dyn Read, mut each: impl FnMut(&[u8])) {
    let mut buf = [0u8; 8192];
    loop {
        match source.read(&mut buf) {
            Ok(0) => return,
            Ok(n) => each(&buf[..n]),
            Err(e) if e.kind() == ErrorKind::Interrupted => {}
            Err(_) => return,
        }
    }
}

pub fn version(gs: &Path) -> Option<String> {
    let out = command(gs).arg("--version").stdin(Stdio::null()).output().ok()?;
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

/// Removes temp folders left by a crash.
pub fn sweep_temp(root: &Path) {
    for entry in std::fs::read_dir(root).into_iter().flatten().flatten() {
        if entry.file_name().to_string_lossy().starts_with(TEMP_PREFIX) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const C: Compression = Compression { dpi: 72, grayscale: false, strip_metadata: false };

    fn root() -> PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap().to_path_buf()
    }
    fn gs() -> PathBuf {
        let rel = match (std::env::consts::OS, std::env::consts::ARCH) {
            ("windows", _) => "win32-x64/gswin64c.exe",
            (_, "aarch64") => "darwin-arm64/gs",
            _ => "darwin-x64/gs",
        };
        root().join("ghostscript").join(rel)
    }
    fn fixture(name: &str) -> PathBuf {
        root().join("tests/fixtures").join(name)
    }
    fn code(name: &str) -> &'static str {
        compress(&gs(), &fixture(name), C, &Cancel::default(), &mut |_| {}).unwrap_err().code
    }

    #[test]
    fn compresses_with_page_progress() {
        let mut seen = vec![];
        let r = compress(&gs(), &fixture("photo-heavy.pdf"), C, &Cancel::default(), &mut |p| seen.push(p)).unwrap();
        assert!(r.size > 0 && r.size < std::fs::metadata(fixture("photo-heavy.pdf")).unwrap().len());
        assert_eq!(seen.first(), Some(&Progress::Total(3)));
        assert_eq!(seen.last(), Some(&Progress::Page(3)));
        std::fs::remove_dir_all(r.temp_dir).unwrap();
    }
    #[test]
    fn handles_spaces_quotes_and_turkish_letters_in_the_path() {
        let r = compress(&gs(), &fixture("Müşteri 'A'/rapor (1).pdf"), C, &Cancel::default(), &mut |_| {}).unwrap();
        std::fs::remove_dir_all(r.temp_dir).unwrap();
    }
    #[test]
    fn grayscale_and_strip_metadata() {
        let c = Compression { dpi: 150, grayscale: true, strip_metadata: true };
        let r = compress(&gs(), &fixture("photo-heavy.pdf"), c, &Cancel::default(), &mut |_| {}).unwrap();
        let bytes = std::fs::read(&r.path).unwrap();
        assert!(bytes.starts_with(b"%PDF-"));
        assert!(!String::from_utf8_lossy(&bytes).contains("<x:xmpmeta"));
        std::fs::remove_dir_all(r.temp_dir).unwrap();
    }
    #[test]
    fn each_level_gives_a_different_size_even_for_low_resolution_images() {
        let size = |dpi| {
            let r = compress(&gs(), &fixture("low-res.pdf"), Compression { dpi, ..C }, &Cancel::default(), &mut |_| {}).unwrap();
            std::fs::remove_dir_all(r.temp_dir).unwrap();
            r.size as f64
        };
        let original = std::fs::metadata(fixture("low-res.pdf")).unwrap().len() as f64;
        let (balanced, strong) = (size(150), size(72));
        assert!(balanced < original * 0.7, "balanced {balanced} of {original}");
        assert!(strong < balanced * 0.9, "strong {strong}, balanced {balanced}");
        let light = size(300);
        assert!(light > balanced, "light keeps more quality");
        assert!(light < original * 0.9, "light {light} of {original}");
    }
    #[test]
    fn unreadable_files_are_explained() {
        assert_eq!(code("corrupt.pdf"), "INVALID_PDF");
        assert_eq!(code("encrypted.pdf"), "ENCRYPTED");
        let missing = compress(Path::new("/nope/gs"), &fixture("text-only.pdf"), C, &Cancel::default(), &mut |_| {});
        assert_eq!(missing.unwrap_err().code, "GS_MISSING");
    }
    #[test]
    fn cancel_stops_ghostscript() {
        let cancel = Cancel::default();
        let r = compress(&gs(), &fixture("photo-heavy.pdf"), C, &cancel, &mut |_| cancel.cancel());
        assert_eq!(r.unwrap_err().code, "ABORTED");
        let r = compress(&gs(), &fixture("photo-heavy.pdf"), C, &cancel, &mut |_| {});
        assert_eq!(r.unwrap_err().code, "ABORTED");
    }
    #[test]
    fn args_are_safe() {
        let abs = std::env::temp_dir().join("a.pdf");
        assert!(build_args(Path::new("-dEvil.pdf"), &abs, C).is_err());
        assert!(build_args(&abs, &abs, Compression { dpi: 9, ..C }).is_err());
        let args = build_args(&abs, &abs, C).unwrap();
        assert!(args.contains(&OsString::from("-dSAFER")));
        assert_eq!(args.last().unwrap(), abs.as_os_str());
    }
    #[test]
    fn progress_survives_chunk_boundaries() {
        let mut p = LineParser::default();
        assert_eq!(p.feed(b"Processing pages 1 thr"), vec![]);
        assert_eq!(p.feed(b"ough 14.\r\nPage 1\nPa"), vec![Progress::Total(14), Progress::Page(1)]);
        assert_eq!(p.feed(b"ge 2\n"), vec![Progress::Page(2)]);
    }
    #[test]
    fn log_is_bounded_and_keeps_both_ends() {
        let mut log = b"START".to_vec();
        for _ in 0..200 {
            append_bounded(&mut log, &[b'x'; 10_000]);
        }
        append_bounded(&mut log, b"END");
        assert!(log.len() <= MAX_LOG && log.starts_with(b"START") && log.ends_with(b"END"));
    }
}
