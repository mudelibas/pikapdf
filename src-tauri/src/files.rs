//! Finding PDFs in what the user picked, and writing results back safely.
use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

pub const MAX_FILES: usize = 500;

#[derive(Default, Debug)]
pub struct Collected {
    pub files: Vec<PathBuf>,
    pub ignored: usize,
    pub truncated: bool,
}

fn is_pdf(p: &Path) -> bool {
    p.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
}

/// Expands files and folders into PDFs. Hidden entries are skipped; links are not followed.
pub fn collect_pdfs(paths: &[PathBuf], limit: usize) -> Collected {
    let mut out = Collected::default();
    let mut seen = HashSet::new();
    for p in paths {
        visit(p, limit, &mut seen, &mut out);
    }
    out
}

fn visit(p: &Path, limit: usize, seen: &mut HashSet<PathBuf>, out: &mut Collected) {
    if out.truncated {
        return;
    }
    let Ok(meta) = fs::symlink_metadata(p) else {
        out.ignored += 1;
        return;
    };
    if meta.is_dir() {
        let mut entries: Vec<PathBuf> = fs::read_dir(p).into_iter().flatten().flatten().map(|e| e.path()).collect();
        entries.sort();
        for e in entries {
            let hidden = e.file_name().is_some_and(|n| n.to_string_lossy().starts_with('.'));
            let link = fs::symlink_metadata(&e).is_ok_and(|m| m.is_symlink());
            if !hidden && !link {
                visit(&e, limit, seen, out);
            }
        }
    } else if meta.is_file() && is_pdf(p) {
        let Ok(abs) = std::path::absolute(p) else { return };
        if seen.contains(&abs) {
        } else if out.files.len() >= limit {
            out.truncated = true;
        } else {
            seen.insert(abs.clone());
            out.files.push(abs);
        }
    } else {
        out.ignored += 1;
    }
}

/// "rapor.pdf" → "rapor-pikapdf.pdf", next to the original or in `folder`.
pub fn target_path(input: &Path, folder: Option<&Path>) -> PathBuf {
    let mut name = input.file_stem().unwrap_or_default().to_os_string();
    name.push("-pikapdf.pdf");
    folder.or(input.parent()).unwrap_or(Path::new("")).join(name)
}

/// Creates `to`; fails if anything is already there, even a link.
fn copy_new(from: &Path, to: &Path) -> io::Result<()> {
    let mut src = fs::File::open(from)?;
    let mut dst = fs::OpenOptions::new().write(true).create_new(true).open(to)?;
    let copied = io::copy(&mut src, &mut dst).and_then(|_| dst.sync_all());
    if copied.is_err() {
        let _ = fs::remove_file(to);
    }
    copied
}

/// Saves under a free name: "a.pdf", "a 2.pdf", "a 3.pdf"… Never replaces a file.
pub fn save_beside(output: &Path, input: &Path, folder: Option<&Path>) -> io::Result<PathBuf> {
    let first = target_path(input, folder);
    let stem = first.file_stem().unwrap_or_default().to_os_string();
    let mut target = first.clone();
    for n in 2.. {
        match copy_new(output, &target) {
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {
                let mut name = stem.clone();
                name.push(format!(" {n}.pdf"));
                target = first.with_file_name(name);
            }
            other => return other.map(|_| target),
        }
    }
    unreachable!()
}

/// Puts the result in the original's place; the original goes to the trash first.
pub fn replace_original(output: &Path, input: &Path, trash: &dyn Fn(&Path) -> Result<(), String>) -> Result<PathBuf, String> {
    if !input.exists() {
        return Err("Original file no longer exists".into());
    }
    let staging = input.with_file_name(format!(".pikapdf-{}.tmp", uuid::Uuid::new_v4()));
    copy_new(output, &staging).map_err(|e| e.to_string())?;
    if let Err(e) = trash(input) {
        let _ = fs::remove_file(&staging);
        return Err(e);
    }
    fs::rename(&staging, input).map_err(|e| e.to_string())?;
    Ok(input.into())
}

/// Moves a file to the Trash without asking for permission to control Finder.
pub fn move_to_trash(p: &Path) -> Result<(), String> {
    #[allow(unused_mut)]
    let mut ctx = trash::TrashContext::default();
    #[cfg(target_os = "macos")]
    {
        use trash::macos::{DeleteMethod, TrashContextExtMacos};
        ctx.set_delete_method(DeleteMethod::NsFileManager);
    }
    ctx.delete(p).map_err(|e| e.to_string())
}

/// macOS and Windows file names ignore upper/lower case.
pub fn same_path(a: &Path, b: &Path) -> bool {
    let norm = |p: &Path| p.to_string_lossy().to_lowercase();
    norm(a) == norm(b) || matches!((fs::canonicalize(a), fs::canonicalize(b)), (Ok(x), Ok(y)) if x == y)
}

#[cfg(test)]
pub mod tests {
    use super::*;

    pub fn temp() -> PathBuf {
        let d = std::env::temp_dir().join(format!("pk-test Müşteri 'A' {}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&d).unwrap();
        d
    }
    fn write(p: PathBuf, text: &str) -> PathBuf {
        fs::create_dir_all(p.parent().unwrap()).unwrap();
        fs::write(&p, text).unwrap();
        p
    }

    #[test]
    fn collects_recursively_and_skips_hidden_links_and_others() {
        let d = temp();
        let one = write(d.join("dosya.pdf"), "x");
        for f in ["klasör/a.PDF", "klasör/b.txt", "klasör/.gizli.pdf", "klasör/alt/c.pdf", "klasör/.git/d.pdf"] {
            write(d.join(f), "x");
        }
        #[cfg(unix)]
        std::os::unix::fs::symlink(&d, d.join("klasör/loop")).unwrap();
        let r = collect_pdfs(&[one.clone(), one, d.join("klasör"), d.join("yok.pdf")], 500);
        assert_eq!(r.files, [d.join("dosya.pdf"), d.join("klasör/a.PDF"), d.join("klasör/alt/c.pdf")]);
        assert_eq!((r.ignored, r.truncated), (2, false));
        let r = collect_pdfs(&[d.join("klasör")], 1);
        assert_eq!((r.files.len(), r.truncated), (1, true));
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn save_beside_never_overwrites() {
        let d = temp();
        let (input, out) = (write(d.join("r (1).PDF"), "ORIGINAL"), write(d.join("t/out.pdf"), "SMALL"));
        write(d.join("r (1)-pikapdf.pdf"), "EXISTING");
        assert_eq!(save_beside(&out, &input, None).unwrap(), d.join("r (1)-pikapdf 2.pdf"));
        assert_eq!(save_beside(&out, &input, None).unwrap(), d.join("r (1)-pikapdf 3.pdf"));
        assert_eq!(fs::read_to_string(d.join("r (1)-pikapdf.pdf")).unwrap(), "EXISTING");
        assert_eq!(fs::read_to_string(&input).unwrap(), "ORIGINAL");
        assert_eq!(save_beside(&out, &input, Some(&d.join("t"))).unwrap(), d.join("t/r (1)-pikapdf.pdf"));
        assert!(save_beside(&out, &input, Some(&d.join("missing"))).is_err());
        fs::remove_dir_all(d).unwrap();
    }
    #[test]
    fn replace_original_trashes_first_and_leaves_nothing_behind() {
        let d = temp();
        let (input, out) = (write(d.join("a.pdf"), "ORIGINAL"), write(d.join("t/out.pdf"), "SMALL"));
        assert_eq!(replace_original(&out, &input, &|_| Err("no trash".into())).unwrap_err(), "no trash");
        assert_eq!(fs::read_to_string(&input).unwrap(), "ORIGINAL");
        replace_original(&out, &input, &|p| fs::rename(p, d.join("t/trashed")).map_err(|e| e.to_string())).unwrap();
        assert_eq!(fs::read_to_string(&input).unwrap(), "SMALL");
        assert_eq!(fs::read_to_string(d.join("t/trashed")).unwrap(), "ORIGINAL");
        assert_eq!(fs::read_dir(&d).unwrap().count(), 2, "no staging file left");
        fs::remove_file(&input).unwrap();
        assert!(replace_original(&out, &input, &|_| panic!("must not trash")).is_err());
        fs::remove_dir_all(d).unwrap();
    }
}
