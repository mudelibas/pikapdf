use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::path::{Path, PathBuf};

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub dpi: u32,
    pub grayscale: bool,
    pub strip_metadata: bool,
    pub save_mode: String,
    pub save_folder: Option<PathBuf>,
    pub overwrite_confirmed: bool,
    /// "auto" follows the computer until the user picks a language.
    pub language: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self { dpi: 150, grayscale: false, strip_metadata: false, save_mode: "beside".into(), save_folder: None, overwrite_confirmed: false, language: "auto".into() }
    }
}

impl Settings {
    pub fn compression(&self) -> crate::gs::Compression {
        crate::gs::Compression { dpi: self.dpi, grayscale: self.grayscale, strip_metadata: self.strip_metadata }
    }

    /// Applies what the window may change. The folder and the overwrite confirmation
    /// come from system dialogs only, so they are not read here.
    pub fn apply(&mut self, v: &Map<String, Value>) {
        if let Some(dpi) = v.get("dpi").and_then(Value::as_u64).filter(|d| [72, 150, 300].contains(d)) {
            self.dpi = dpi as u32;
        }
        if let Some(b) = v.get("grayscale").and_then(Value::as_bool) {
            self.grayscale = b;
        }
        if let Some(b) = v.get("stripMetadata").and_then(Value::as_bool) {
            self.strip_metadata = b;
        }
        if let Some(m) = v.get("saveMode").and_then(Value::as_str).filter(|m| ["beside", "folder", "overwrite"].contains(m)) {
            self.save_mode = m.into();
        }
        if let Some(l) = v.get("language").and_then(Value::as_str).filter(|l| crate::i18n::is_known(l)) {
            self.language = l.into();
        }
    }

    pub fn load(file: &Path) -> Self {
        let mut s = Self::default();
        let Some(Value::Object(v)) = std::fs::read(file).ok().and_then(|b| serde_json::from_slice(&b).ok()) else {
            return s;
        };
        s.apply(&v);
        s.save_folder = v.get("saveFolder").and_then(Value::as_str).map(PathBuf::from).filter(|p| p.is_absolute());
        s.overwrite_confirmed = v.get("overwriteConfirmed").and_then(Value::as_bool).unwrap_or(false);
        s
    }

    pub fn save(&self, file: &Path) -> std::io::Result<()> {
        if let Some(dir) = file.parent() {
            std::fs::create_dir_all(dir)?;
        }
        let tmp = file.with_extension("tmp");
        std::fs::write(&tmp, serde_json::to_vec_pretty(self)?)?;
        std::fs::rename(tmp, file)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn page_cannot_set_folder_or_confirmation_and_bad_values_are_ignored() {
        let mut s = Settings::default();
        s.apply(json!({"dpi": 72, "saveMode": "nope", "grayscale": "yes", "saveFolder": "/etc", "overwriteConfirmed": true}).as_object().unwrap());
        assert_eq!(s, Settings { dpi: 72, ..Settings::default() });
    }
    #[test]
    fn language_follows_the_computer_until_a_known_one_is_chosen() {
        let mut s = Settings::default();
        assert_eq!(s.language, "auto");
        s.apply(json!({"language": "tr"}).as_object().unwrap());
        assert_eq!(s.language, "tr");
        s.apply(json!({"language": "xx"}).as_object().unwrap());
        assert_eq!(s.language, "tr");
        s.apply(json!({"language": "auto"}).as_object().unwrap());
        assert_eq!(s.language, "tr");
    }
    #[test]
    fn round_trip_and_damaged_file() {
        let d = crate::files::tests::temp();
        let f = d.join("sub/settings.json");
        assert_eq!(Settings::load(&f), Settings::default());
        let s = Settings { dpi: 300, language: "de".into(), save_mode: "folder".into(), save_folder: Some(d.clone()), overwrite_confirmed: true, ..Settings::default() };
        s.save(&f).unwrap();
        assert_eq!(Settings::load(&f), s);
        std::fs::write(&f, "{broken").unwrap();
        assert_eq!(Settings::load(&f), Settings::default());
        std::fs::remove_dir_all(d).unwrap();
    }
}
