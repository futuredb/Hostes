// A short-lived, anonymous browser context for disclosures that require real
// site JavaScript. No profile paths, credentials, selectors or scripts in IPC.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    env, fs,
    io::Write,
    path::PathBuf,
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use wait_timeout::ChildExt;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Action {
    role: String,
    label: String,
    optional: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    replay: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    filter: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Menu {
    path: String,
    tree: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    trigger: Option<String>,
}

fn masked(tree: &Value, depth: u8, budget: &mut usize) -> bool {
    if depth > 12 {
        return false;
    }
    match tree {
        Value::Array(rows) => {
            !rows.is_empty()
                && rows.len() <= 40
                && rows.iter().all(|v| masked(v, depth + 1, budget))
        }
        Value::Object(map) => {
            !map.is_empty()
                && map.len() <= 2
                && map.iter().all(|(key, v)| match key.as_str() {
                    "label" | "title" | "name" | "displayName" | "text" => {
                        v.as_str().is_some_and(|s| {
                            if *budget == 0 {
                                return false;
                            }
                            *budget -= 1;
                            s.len() == 15
                                && s.starts_with("hm-")
                                && s[3..].bytes().all(|b| b.is_ascii_lowercase())
                        })
                    }
                    "items" | "children" | "links" | "menu" | "sections" | "entries" | "nodes"
                    | "menuItems" | "navigation" | "sidebar" | "toolbar" => {
                        masked(v, depth + 1, budget)
                    }
                    "data" if depth == 0 && v.is_object() => masked(v, depth + 1, budget),
                    _ => false,
                })
        }
        _ => false,
    }
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Probe {
    #[serde(skip_serializing)]
    pub token: String,
    #[serde(skip)]
    pub host: String,
    url: String,
    steps: Vec<Action>,
    width: u16,
    height: u16,
    #[serde(skip_serializing_if = "Option::is_none")]
    locale: Option<String>,
    #[serde(default)]
    workflow: bool,
    #[serde(default)]
    assets: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    menu: Option<Menu>,
}

impl Probe {
    pub fn replay_key(&self, path: Option<&str>) -> Option<String> {
        let path = path.or_else(|| self.menu.as_ref().map(|m| m.path.as_str()))?;
        serde_json::to_string(&(
            &self.url,
            &self.steps,
            self.width,
            self.height,
            &self.locale,
            self.workflow,
            &self.assets,
            path,
        ))
        .ok()
    }
}

fn browser_locale(value: &str) -> bool {
    let alpha = |s: &str| s.bytes().all(|b| b.is_ascii_alphabetic());
    let mut parts = value.split('-');
    let Some(language) = parts.next() else {
        return false;
    };
    if !(2..=3).contains(&language.len()) || !alpha(language) {
        return false;
    }
    let mut region = parts.next();
    if region.is_some_and(|s| s.len() == 4 && alpha(s)) {
        region = parts.next();
    }
    parts.next().is_none()
        && region.is_none_or(|s| {
            s.len() == 2 && alpha(s) || s.len() == 3 && s.bytes().all(|b| b.is_ascii_digit())
        })
}

pub fn parse(body: &[u8]) -> Option<Probe> {
    let mut p: Probe = serde_json::from_slice(body).ok()?;
    let u = url::Url::parse(&p.url).ok()?;
    let host = u.host_str()?;
    if !matches!(u.scheme(), "https" | "http")
        || !u.username().is_empty()
        || u.password().is_some()
        || u.query().is_some_and(|q| q.len() > 179)
        || u.query_pairs().count() > 8
        || u.query_pairs().any(|(name, value)| {
            let ascii = value.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
            match name.to_ascii_lowercase().as_str() {
                "page" | "size" | "limit" | "offset" => {
                    !(1..=5).contains(&value.len()) || !value.bytes().all(|b| b.is_ascii_digit())
                }
                "view" | "tab" | "section" | "panel" | "filter" | "sort" | "order" | "mode"
                | "lang" | "locale" | "workspace" => {
                    !ascii || !(1..=32).contains(&value.len()) || !value.as_bytes()[0].is_ascii_alphabetic()
                }
                _ => true,
            }
        })
        || p.url.len() > 1024
        || p.locale.as_deref().is_some_and(|s| !browser_locale(s))
        || p.assets.len() > 256 || p.assets.iter().any(|a| a.len() != 64 || !a.bytes().all(|c| c.is_ascii_hexdigit()))
        || p.menu.as_ref().is_some_and(|m| {
            p.steps.is_empty() || m.path.len() > 80 || !m.path.starts_with('/') ||
            !m.path.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'/') || !masked(&m.tree, 0, &mut 40)
            || m.trigger.as_ref().is_some_and(|s| s.len() != 15 || !s.starts_with("hm-")
                || !s[3..].bytes().all(|b| b.is_ascii_lowercase()) || !m.tree.to_string().contains(s))
        })
        || matches!(u.port(), Some(41687 | 4175))
        // A verified same-origin section link needs only a document read.
        || p.steps.len() > 12
        || p.steps.last().is_some_and(|a| a.optional || a.replay.is_some())
        || p.steps.iter().any(|a| {
            !matches!(a.role.as_str(), "button" | "tab" | "summary" | "menuitem" | "treeitem" | "combobox" | "scroll" | "search")
                || (a.role == "search") != a.filter.is_some()
                || a.filter.as_deref().is_some_and(|s| a.optional || !crate::planner::computer::valid_filter(s))
                || a.replay.as_deref().is_some_and(|gesture| {
                    a.optional || !matches!(gesture, "click" | "hover" | "arrowDown" | "scroll" | "filter")
                        || (gesture == "filter") != (a.role == "search")
                        || (gesture == "scroll") != (a.role == "scroll")
                        || (gesture == "arrowDown" && !matches!(a.role.as_str(), "button" | "menuitem"))
                })
                || a.label.trim().is_empty()
                || a.label.chars().count() > 85
                || a.label.chars().any(char::is_control)
        })
        || !(200..=4096).contains(&p.width)
        || !(150..=4096).contains(&p.height)
    {
        return None;
    }
    p.host = host.to_owned();
    Some(p)
}

pub fn run(input: &Probe, cancelled: &AtomicBool) -> Option<Value> {
    if cancelled.load(Ordering::Acquire) {
        return None;
    }
    let home = PathBuf::from(env::var_os("HOME").or_else(|| env::var_os("USERPROFILE"))?);
    let node = [
        home.join(".local/bin/node"),
        PathBuf::from("/opt/homebrew/bin/node"),
        PathBuf::from("/usr/local/bin/node"),
        PathBuf::from("/usr/bin/node"),
    ]
    .into_iter()
    .find(|p| p.is_file())
    .unwrap_or_else(|| PathBuf::from("node"));
    let bundled = env::current_exe()
        .ok()?
        .parent()?
        .join("../Resources/playwright-core");
    let library = if bundled.join("index.js").is_file() {
        bundled
    } else {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("node_modules/playwright-core")
    };
    if !library.join("index.js").is_file() {
        return Some(serde_json::json!({"reason":"browserUnavailable"}));
    }
    let dir = tempfile::tempdir().ok()?;
    let runner = dir.path().join("probe.cjs");
    fs::write(
        &runner,
        concat!(
            include_str!("../Extension/observe.js"),
            "\n",
            include_str!("../Extension/workflow.js"),
            "\n",
            include_str!("probe.cjs")
        ),
    )
    .ok()?;
    let output = dir.path().join("result");
    let Ok(mut child) = Command::new(node)
        .current_dir(dir.path())
        .arg(runner)
        .arg(library)
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .env_remove("NODE_EXTRA_CA_CERTS")
        .stdin(Stdio::piped())
        .stdout(fs::File::create(&output).ok()?)
        .stderr(Stdio::null())
        .spawn()
    else {
        return Some(serde_json::json!({"reason":"browserUnavailable"}));
    };
    let replay_ms = input.steps.len().saturating_sub(1).min(6) as u64 * 2400;
    let stop = Instant::now() + Duration::from_millis(11800 + replay_ms);
    let sent = child.stdin.take().is_some_and(|mut pipe| {
        pipe.write_all(&serde_json::to_vec(input).unwrap_or_default())
            .is_ok()
    });
    loop {
        if !sent || cancelled.load(Ordering::Acquire) || Instant::now() >= stop {
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        if let Some(status) = child.wait_timeout(Duration::from_millis(75)).ok()? {
            // The worker pages a local snapshot of up to 1040 controls.
            // The model still receives at most 80 at once.
            if !status.success() || fs::metadata(&output).ok()?.len() > 2_490_000 {
                return None;
            }
            return serde_json::from_reader(fs::File::open(&output).ok()?).ok();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn replay_accepts_only_masked_rows_and_binds_the_action() {
        let mut body = serde_json::json!({"token":"one","url":"http://localhost/app","width":1200,"height":900,
            "steps":[{"label":"Tools","role":"button","optional":false}]});
        let check = |v: &Value| parse(&serde_json::to_vec(v).unwrap());
        let key = check(&body)
            .unwrap()
            .replay_key(Some("/api/menu/items"))
            .unwrap();
        body["menu"] = serde_json::json!({"path":"/api/menu/items","tree":{"items":[{"label":"hm-abcdefghijkl","children":[{"title":"hm-zyxwvutsrqpo"}]}]}});
        assert_eq!(check(&body).unwrap().replay_key(None), Some(key.clone()));
        let mut startup = body.clone();
        startup["menu"]["trigger"] = "hm-abcdefghijkl".into();
        assert_eq!(check(&startup).unwrap().replay_key(None), Some(key.clone()));
        startup["menu"]["trigger"] = "hm-abcdefghijkz".into();
        assert!(check(&startup).is_none());
        startup["menu"]["trigger"] = "Private".into();
        assert!(check(&startup).is_none());
        let mut wrapped = body.clone();
        wrapped["menu"]["tree"] = serde_json::json!({"data":{"sections":[{"name":"hm-abcdefghijkl","nodes":[{"displayName":"hm-zyxwvutsrqpo"}]}]}});
        assert_eq!(check(&wrapped).unwrap().replay_key(None), Some(key.clone()));
        wrapped["menu"]["tree"]["data"]["sections"][0]["nodes"][0]["email"] = "private".into();
        assert!(check(&wrapped).is_none());
        body["steps"][0]["label"] = "Other".into();
        assert_ne!(check(&body).unwrap().replay_key(None), Some(key));
        body["menu"]["tree"]["items"][0]["label"] = "Real name".into();
        assert!(check(&body).is_none());
        body["menu"]["tree"] =
            serde_json::json!({"items":[{"label":"hm-abcdefghijkl","href":"/foo"}]});
        assert!(check(&body).is_none());
    }
    #[test]
    fn allow_a_single_browser_language_without_other_headers() {
        for locale in ["ru", "en-US", "zh-Hant-TW", "es-419"] {
            assert!(browser_locale(locale));
        }
        for locale in [
            "",
            "-US",
            "en\n",
            "en,q=1",
            "ru-RU,en",
            "ru\r\nCookie: x",
            "en-x-private",
        ] {
            assert!(!browser_locale(locale));
        }
    }
    #[test]
    fn offline_search_has_no_free_text_or_non_search_target() {
        let mut req = serde_json::json!({"token":"one","url":"http://localhost/design","width":1200,"height":900,
            "steps":[{"label":"Tools","role":"search","optional":false,"filter":"Тема интерфейса"}]});
        let valid = |v: &Value| parse(&serde_json::to_vec(v).unwrap()).is_some();
        assert!(valid(&req));
        for bad in ["", "1234", "foo@bar", "test\nvalue", "https://example.com"] {
            req["steps"][0]["filter"] = bad.into();
            assert!(!valid(&req));
        }
        req["steps"][0]["filter"] = "theme".into();
        req["steps"][0]["role"] = "button".into();
        assert!(!valid(&req));
    }
    #[test]
    fn replay_is_only_a_known_parent_gesture() {
        let mut req = serde_json::json!({"token":"one","url":"http://localhost/design","width":1200,"height":900,
            "steps":[{"label":"Tools","role":"button","optional":false,"replay":"click"}]});
        let valid = |v: &Value| parse(&serde_json::to_vec(v).unwrap()).is_some();
        assert!(!valid(&req));
        req["steps"]
            .as_array_mut()
            .unwrap()
            .push(serde_json::json!({"label":"Colors","role":"button","optional":false}));
        assert!(valid(&req));
        for bad in ["scroll", "type", "press", ""] {
            req["steps"][0]["replay"] = bad.into();
            assert!(!valid(&req));
        }
    }
    #[test]
    fn only_a_bounded_menu_path_can_enter_the_anonymous_browser() {
        let mut req = serde_json::json!({"token":"one","url":"http://localhost:8181/#/dashboard","width":1250,"height":800,
            "steps":[{"label":"Tools","role":"button","optional":false}]});
        let check = |v: &Value| parse(&serde_json::to_vec(v).unwrap());
        assert_eq!(check(&req).unwrap().host, "localhost");
        let mut nested = req.clone();
        let step = req["steps"][0].clone();
        nested["steps"] = serde_json::json!(vec![step.clone(); 12]);
        assert!(check(&nested).is_some());
        nested["steps"].as_array_mut().unwrap().push(step);
        assert!(check(&nested).is_none());
        req["url"] = "http://localhost:8181/app?view=overview&tab=tools&page=2".into();
        assert!(check(&req).is_some());
        for url in [
            "file:///private",
            "http://x:y@localhost/",
            "https://site.org/?key=x",
            "https://site.org/?tab=tools&token=x",
            "https://site.org/?filter=user%40site.org",
            "http://127.0.0.1:41687",
        ] {
            let mut r = req.clone();
            r["url"] = url.into();
            assert!(check(&r).is_none());
        }
        req["steps"][0]["selector"] = "button".into();
        assert!(check(&req).is_none());
    }
}
