//! Local web UI. Read the list of regular applications, never control their windows.
#![allow(dead_code)]
#[path = "../src/bridge.rs"]
mod bridge;
#[path = "../src/catalog.rs"]
mod catalog;
#[cfg(target_os = "macos")]
#[path = "../src/macos.rs"]
mod macos;
#[derive(serde::Serialize)]
struct AppItem {
    pid: i32,
    name: String,
    browser: bool,
}
struct Scan {
    state: &'static str,
    rect: Option<[f64; 4]>,
    check: bool,
}
impl Scan {
    fn reason(state: &'static str) -> Self {
        Self {
            state,
            rect: None,
            check: false,
        }
    }
}
#[path = "../src/planner.rs"]
mod planner;
use serde_json::{json, Value};
use std::{
    fs,
    io::Read,
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    thread,
};
use tiny_http::{Header, Method, Request, Response, Server};

const PORT: u16 = 4175;
static PLANNING: AtomicBool = AtomicBool::new(false);

fn send(req: Request, status: u16, typ: &str, data: String) {
    let mut res = Response::from_string(data).with_status_code(status);
    for (k,v) in [
        ("Content-Type",typ),
        ("Cache-Control","no-store"),
        ("Referrer-Policy","no-referrer"),
        ("X-Content-Type-Options","nosniff"),
        ("Content-Security-Policy","default-src 'self'; img-src 'self' data:; connect-src 'self' http://127.0.0.1:41687; style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'")
    ] {res.add_header(Header::from_bytes(k,v).unwrap());}
    bridge::reply(req, res);
}
fn json_response(req: Request, value: Value) {
    send(
        req,
        200,
        "application/json; charset=utf-8",
        value.to_string(),
    )
}
fn asset(path: &str) -> Option<(&'static str, String)> {
    let file = match path {
        "/" | "/index.html" => "Extension/ui/index.html".to_owned(),
        "/styles.css" | "/theme.js" | "/access.js" | "/picker.js" | "/panel.js" | "/main.js"
        | "/models.js" | "/codex.js" | "/speaker.js" | "/narration.js" | "/dot.js" | "/logo.svg" | "/chevron.svg" | "/font.js"
        | "/steps.js" | "/chat.js" | "/send-light.js" | "/visuals.js" | "/tab-light.js" => {
            format!("Extension/ui{path}")
        }
        "/preview.js" | "/preview.css" => format!("examples{path}"),
        "/examples/steps.html"
        | "/examples/steps-demo.js"
        | "/Extension/ui/logo.svg"
        | "/Extension/ui/font.js"
        | "/Extension/ui/models.js"
        | "/Extension/ui/visuals.js"
        | "/Extension/ui/steps.js"
        | "/Extension/ui/dot.js"
        | "/Extension/ui/speaker.js"
        | "/Extension/ui/narration.js"
        | "/Extension/step-view.js"
        | "/Extension/observe.js"
        | "/Extension/overlay.js" => path[1..].to_owned(),
        _ => return None,
    };
    let mime = match file.rsplit('.').next()? {
        "css" => "text/css; charset=utf-8",
        "js" => "text/javascript; charset=utf-8",
        "svg" => "image/svg+xml",
        _ => "text/html; charset=utf-8",
    };
    let mut source = fs::read_to_string(Path::new(env!("CARGO_MANIFEST_DIR")).join(&file)).ok()?;
    if file == "Extension/ui/index.html" {
        source=source.replace("</head>",r#"<link rel="stylesheet" href="/preview.css"><link rel="icon" href="/logo.svg"></head>"#)
            .replace(r#"<script src="panel.js">"#,r#"<script src="/preview.js"></script><script src="panel.js">"#);
    }

    Some((mime, source))
}

fn handle(mut r: Request) {
    let header = |name: &'static str| {
        r.headers()
            .iter()
            .find(|h| h.field.equiv(name))
            .map(|h| h.value.as_str())
            .unwrap_or("")
    };
    let host = header("Host");
    if host != format!("localhost:{PORT}") && host != format!("127.0.0.1:{PORT}") {
        return send(r, 403, "text/plain", "Forbidden".into());
    }
    if r.method() == &Method::Get || r.method() == &Method::Head {
        return match asset(r.url().split('?').next().unwrap_or("/")) {
            Some((mime, data)) => send(r, 200, mime, data),
            None => send(r, 404, "text/plain", "Not found".into()),
        };
    }
    if r.method() != &Method::Post
        || header("Origin") != format!("http://{host}")
        || header("Content-Type") != "application/json"
        || !r.body_length().is_some_and(|n| n <= 16000)
    {
        return send(r, 403, "text/plain", "Forbidden".into());
    }
    if r.url() == "/api/info" || r.url() == "/api/apps" {
        #[cfg(target_os = "macos")]
        let apps = macos::apps();
        #[cfg(not(target_os = "macos"))]
        let apps = Vec::<AppItem>::new();
        if r.url() == "/api/apps" {
            return json_response(r, json!({"apps":apps}));
        }
        return json_response(
            r,
            json!({"codex":planner::signed_in(),"apps":apps,"ax":false,"bridge":false,"os":std::env::consts::OS}),
        );
    }
    if r.url() != "/api/plan" {
        return send(r, 404, "text/plain", "Not found".into());
    }
    let mut buf = Vec::new();
    if r.as_reader().take(16001).read_to_end(&mut buf).is_err() || buf.len() > 16000 {
        return send(r, 400, "text/plain", "Bad request".into());
    }
    let Ok(input) = serde_json::from_slice::<planner::Request>(&buf) else {
        return json_response(r, json!({"error":"Проверьте поля урока."}));
    };
    if PLANNING.swap(true, Ordering::AcqRel) {
        return json_response(
            r,
            json!({"error":"Урок уже создаётся. Попробуйте чуть позже."}),
        );
    }
    thread::spawn(move || {
        let result = planner::plan(input);
        PLANNING.store(false, Ordering::Release);
        json_response(
            r,
            match result {
                Ok(l) => json!(l),
                Err(e) => json!({"error":e}),
            },
        )
    });
}
fn main() {
    let server = Server::http(("127.0.0.1", PORT)).expect("Не удалось занять порт 4175");
    let _ = bridge::start();
    println!("Хостес · http://localhost:{PORT}/");
    for req in server.incoming_requests() {
        handle(req)
    }
}
