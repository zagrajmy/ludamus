//! Splits the tags `vite(..)` renders so that only stylesheets sit in `<head>`.
//!
//! On a slow link a module script or modulepreload in `<head>` competes with the stylesheet,
//! and nothing paints before the stylesheet arrives. The scripts start instead from one inline
//! loader at the end of `<body>`, and only once the page has loaded: the server-rendered page is
//! complete without them, and their downloads would otherwise compete with the stylesheet, the
//! fonts and the cover images that the largest paint waits for.

use laravel::view::minijinja::{Environment, Value};

const LOADER: &str = r#"(P,S)=>{let started=false;const go=()=>{if(started)return;started=true;for(const h of P){const l=document.createElement("link");l.rel="modulepreload";l.href=h;document.head.append(l)}for(const s of S){import(s)}};if(document.readyState==="complete"){go()}else{addEventListener("load",go,{once:true});setTimeout(go,WAIT)}}"#;

/// How long hydration waits for a slow image or font before starting anyway.
const LOAD_WAIT_MS: u32 = 3000;

fn attribute_values<'a>(tags: &'a str, rel: &'a str, name: &'a str) -> impl Iterator<Item = String> + 'a {
    let prefix = format!(r#"{name}=""#);
    tags.lines()
        .filter(move |line| line.contains(rel))
        .filter_map(move |line| {
            let (_, rest) = line.split_once(prefix.as_str())?;
            let (value, _) = rest.split_once('"')?;
            Some(unescape(value))
        })
}

fn unescape(value: &str) -> String {
    value
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

fn script_literal(values: &[String]) -> String {
    serde_json::to_string(values)
        .unwrap_or_else(|_| "[]".to_owned())
        .replace("</", "<\\/")
}

/// The stylesheet links among `vite(..)`'s tags.
#[must_use]
pub(crate) fn stylesheets(tags: &str) -> Value {
    let links: Vec<&str> = tags
        .lines()
        .filter(|line| line.contains(r#"rel="stylesheet""#))
        .collect();
    Value::from_safe_string(links.join("\n"))
}

/// One inline script that preloads and imports what `vite(..)` would have put in `<head>`.
#[must_use]
pub(crate) fn deferred_scripts(tags: &str) -> Value {
    let preloads: Vec<String> = attribute_values(tags, r#"rel="modulepreload""#, "href").collect();
    let scripts: Vec<String> = attribute_values(tags, r#"<script type="module" src="#, "src").collect();
    if scripts.is_empty() {
        return Value::from_safe_string(String::new());
    }
    Value::from_safe_string(format!(
        "<script{}>({})({},{})</script>",
        nonce_attribute(),
        LOADER.replace("WAIT", &LOAD_WAIT_MS.to_string()),
        script_literal(&preloads),
        script_literal(&scripts)
    ))
}

/// ` nonce="…"` for an inline script where this response sends a content security policy.
#[must_use]
pub(crate) fn nonce_attribute() -> Value {
    let nonce = crate::http::middleware::csp_nonce();
    if nonce.is_empty() {
        return Value::from_safe_string(String::new());
    }
    Value::from_safe_string(format!(r#" nonce="{nonce}""#))
}

/// The head with a bare `<title>`, as Django and crawlers' patterns expect; the framework keys every tag.
#[must_use]
pub(crate) fn unkeyed_title(head: &str) -> Value {
    Value::from_safe_string(head.replacen(r#"<title data-inertia="title">"#, "<title>", 1))
}

pub(crate) fn register(environment: &mut Environment<'static>) {
    environment.add_function("csp_nonce", nonce_attribute);
    environment.add_filter("unkeyed_title", |head: String| unkeyed_title(&head));
    environment.add_filter("stylesheets", |tags: String| stylesheets(&tags));
    environment.add_filter("deferred_scripts", |tags: String| deferred_scripts(&tags));
}

#[cfg(test)]
mod checks {
    use super::*;

    const TAGS: &str = concat!(
        r#"<link rel="stylesheet" href="/build/assets/app.css">"#,
        "\n",
        r#"<link rel="modulepreload" href="/build/assets/vendor.js">"#,
        "\n",
        r#"<script type="module" src="/build/assets/app.js"></script>"#,
        "\n",
        r#"<script type="module" src="/build/assets/About.js"></script>"#,
    );

    #[test]
    fn head_keeps_only_the_stylesheet() {
        assert_eq!(
            stylesheets(TAGS).to_string(),
            r#"<link rel="stylesheet" href="/build/assets/app.css">"#
        );
    }

    #[test]
    fn loader_preloads_then_imports_every_entry_in_order() {
        let loader = deferred_scripts(TAGS).to_string();
        assert!(loader.starts_with("<script>((P,S)=>"));
        assert!(loader.contains("setTimeout(go,3000)"));
        assert!(loader.ends_with(
            r#"})(["/build/assets/vendor.js"],["/build/assets/app.js","/build/assets/About.js"])</script>"#
        ));
    }

    #[test]
    fn no_script_means_no_loader() {
        assert_eq!(
            deferred_scripts(r#"<link rel="stylesheet" href="/a.css">"#).to_string(),
            ""
        );
    }
}
