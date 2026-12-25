//! All texts live in `locales/*.json`; the window gets its own part from `app_info`.
use serde_json::Value;
use std::sync::{OnceLock, RwLock};

/// The first one is used when the computer's language is not in the list.
const LOCALES: &[(&str, &str)] = &[
    ("en", include_str!("../locales/en.json")),
    ("tr", include_str!("../locales/tr.json")),
    ("de", include_str!("../locales/de.json")),
    ("fr", include_str!("../locales/fr.json")),
    ("es", include_str!("../locales/es.json")),
    ("it", include_str!("../locales/it.json")),
    ("pt", include_str!("../locales/pt.json")),
    ("ru", include_str!("../locales/ru.json")),
];

pub struct Texts {
    pub locale: &'static str,
    table: Value,
}

fn pick(system: &str) -> &'static Texts {
    static ALL: OnceLock<Vec<Texts>> = OnceLock::new();
    let all = ALL.get_or_init(|| {
        let load = |&(locale, json): &(&'static str, &str)| Texts { locale, table: serde_json::from_str(json).expect("locale file") };
        LOCALES.iter().map(load).collect()
    });
    let lang = system.split(['-', '_']).next().unwrap_or("").to_lowercase();
    all.iter().find(|t| t.locale == lang).unwrap_or(&all[0])
}

pub fn is_known(code: &str) -> bool {
    LOCALES.iter().any(|(c, _)| *c == code)
}

fn texts_for(choice: &str, system: &str) -> &'static Texts {
    pick(if choice == "auto" { system } else { choice })
}

static CURRENT: RwLock<Option<&'static Texts>> = RwLock::new(None);

/// "auto" or one of the known codes.
pub fn choose(choice: &str) {
    *CURRENT.write().unwrap() = Some(texts_for(choice, &sys_locale::get_locale().unwrap_or_default()));
}

pub fn texts() -> &'static Texts {
    let current = *CURRENT.read().unwrap();
    current.unwrap_or_else(|| pick(""))
}

impl Texts {
    pub fn ui(&self) -> &Value {
        &self.table["ui"]
    }
    /// Menu and dialog text.
    pub fn native<'a>(&'a self, key: &'a str) -> &'a str {
        self.table["native"][key].as_str().unwrap_or(key)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    /// Every key with the {placeholders} its text uses.
    fn shape(json: &str) -> BTreeSet<String> {
        let v: Value = serde_json::from_str(json).unwrap();
        let mut out = BTreeSet::new();
        for part in ["ui", "native"] {
            for (k, text) in v[part].as_object().unwrap() {
                let text = text.as_str().unwrap();
                assert!(!text.trim().is_empty(), "{k} is empty");
                let mut vars: Vec<_> = text.split('{').skip(1).map(|s| s.split('}').next().unwrap()).collect();
                vars.sort();
                out.insert(format!("{part}.{k}({})", vars.join(",")));
            }
        }
        out
    }

    #[test]
    fn all_languages_have_the_same_texts_and_placeholders() {
        for (code, json) in LOCALES {
            assert_eq!(shape(json), shape(LOCALES[0].1), "{code}");
        }
    }
    #[test]
    fn picks_the_system_language_or_english() {
        assert_eq!(pick("tr-TR").locale, "tr");
        assert_eq!(pick("en_US.UTF-8").locale, "en");
        assert_eq!(pick("pt-BR").locale, "pt");
        assert_eq!(pick("ru_RU").locale, "ru");
        assert_eq!(pick("ja-JP").locale, "en");
        assert_eq!(pick("").locale, "en");
    }
    #[test]
    fn a_chosen_language_wins_over_the_system() {
        assert_eq!(texts_for("tr", "en-US").locale, "tr");
        assert_eq!(texts_for("auto", "de-DE").locale, "de");
        assert_eq!(texts_for("tr", "en-US").native("quit"), "PikaPDF’den Çık");
    }
    #[test]
    fn the_window_offers_every_language() {
        let page = include_str!("../../ui/index.html");
        let offered: Vec<_> = page.split("<option value=\"").skip(1).map(|s| s.split('"').next().unwrap()).collect();
        let mut known: Vec<_> = LOCALES.iter().map(|(code, _)| *code).collect();
        known.insert(0, "auto");
        assert_eq!(BTreeSet::from_iter(offered), BTreeSet::from_iter(known));
    }
}
