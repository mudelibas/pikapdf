//! The only web pages the app can open. The window asks by key, never by address.
pub const COMPANY: &str = "Gray Mars LLC";
pub const COUNTRY: &str = "United States";

pub fn link(key: &str) -> Option<&'static str> {
    Some(match key {
        "website" => "https://www.graymars.studio/products/pikapdf",
        "support" => "https://www.graymars.studio/contact?product=pikapdf",
        "privacy" => "https://www.graymars.studio/legal/privacy",
        "terms" => "https://www.graymars.studio/legal/terms",
        "source" => env!("CARGO_PKG_REPOSITORY"),
        _ => return None,
    })
}
