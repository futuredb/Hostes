//! Chromium Native Messaging host. No Tauri windows, desktop catalog or HTTP
//! listener. Updates use a dedicated short-lived port and a fixed release source.
#[allow(dead_code)]
mod planner;
mod service;
#[cfg(target_os = "macos")]
mod updates;

use serde::Deserialize;
use serde_json::{json, Value};
use service::{Service, ORIGIN};
use std::{
    io::{self, Read, Write},
    thread,
    time::Duration,
};

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Call {
    seq: u32,
    path: String,
    data: Value,
}

fn read_call(input: &mut impl Read) -> io::Result<Call> {
    let mut length = [0; 4];
    input.read_exact(&mut length)?;
    let length = u32::from_ne_bytes(length) as usize;
    if !(1..=1_010_000).contains(&length) {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut payload = vec![0; length];
    input.read_exact(&mut payload)?;
    Ok(serde_json::from_slice(&payload)?)
}

fn dispatch(service: &Service, call: Call) -> Value {
    let limit = match call.path.as_str() {
        "observation" => 1_000_000,
        "account" | "lesson" | "result" | "cancel" | "probe" | "voice/start" | "voice/read"
        | "voice/stop" => 48_000,
        _ => return json!({"error":"Неизвестная команда."}),
    };
    let body = call.data.to_string();
    if !call.data.is_object() || body.len() > limit {
        return json!({"error":"Проверьте размер и формат запроса."});
    }
    service.handle(ORIGIN, &format!("/{}", call.path), body.as_bytes())
}

// Chromium caps *each* native reply at 1 MiB. The guest browser may return
// 2.49 MB including its preview. Split on UTF-8 boundaries before JSON escaping.
fn reply(out: &mut impl Write, seq: u32, value: Value) -> io::Result<()> {
    let mut body = value.to_string();
    if body.len() > 8 * 1024 * 1024 {
        body = json!({"error":"Урок слишком большой. Уточните раздел."}).to_string();
    }
    let mut text = body.as_str();
    while !text.is_empty() {
        let mut end = text.len().min(480_000);
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        let (chunk, tail) = text.split_at(end);
        let frame = json!({"seq":seq, "chunk":chunk, "more":!tail.is_empty()}).to_string();
        out.write_all(&(frame.len() as u32).to_ne_bytes())?;
        out.write_all(frame.as_bytes())?;
        text = tail;
    }
    out.flush()
}

fn main() {
    #[cfg(target_os = "macos")]
    if std::env::args().nth(1).as_deref() == Some("--install") {
        if let Err(error) = updates::install(&std::env::args().nth(2).unwrap_or_default()) {
            eprintln!("Не удалось установить Хостес. {error}");
            std::process::exit(1);
        }
        return;
    }
    if std::env::args().nth(1).as_deref() != Some(&format!("{ORIGIN}/")) {
        std::process::exit(2);
    }
    let service = Service::default();
    let mut input = io::stdin().lock();
    let mut tasks: Vec<thread::JoinHandle<()>> = Vec::new();
    while let Ok(call) = read_call(&mut input) {
        #[cfg(target_os = "macos")]
        if call.path == "update/check" && call.seq == 0 && tasks.is_empty() && service.idle() {
            if updates::check(call.data, &mut input).is_err() {
                let _ = reply(&mut io::stdout().lock(), 0, json!({"status":"failed"}));
            }
            return;
        }
        service.expire();
        let seq = call.seq;
        // A probe or a WebRTC handshake must never delay cancellation or
        // polling. Keep job creation, observations and cancellation ordered.
        if matches!(
            call.path.as_str(),
            "probe" | "voice/start" | "voice/read" | "account"
        ) {
            tasks.retain(|task| !task.is_finished());
            if tasks.len() < 36 {
                let copy = service.clone();
                tasks.push(thread::spawn(move || {
                    let value = dispatch(&copy, call);
                    let _ = reply(&mut io::stdout().lock(), seq, value);
                }));
                continue;
            }
            let _ = reply(
                &mut io::stdout().lock(),
                seq,
                json!({"error":"Модуль занят. Повторите запрос."}),
            );
        } else {
            let value = dispatch(&service, call);
            if reply(&mut io::stdout().lock(), seq, value).is_err() {
                break;
            }
        }
    }
    // Give the planner and recorder loops time to reap their CLI children
    // if the browser closes a port during a request.
    for _ in 0..40 {
        service.shutdown();
        if tasks.iter().all(|task| task.is_finished()) && service.idle() {
            break;
        }
        thread::sleep(Duration::from_millis(25));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_bad_lengths_and_non_planner_commands() {
        for n in [0u32, 1_010_001, u32::MAX] {
            assert!(read_call(&mut n.to_ne_bytes().as_slice()).is_err());
        }
        for path in [
            "watch",
            "tabs",
            "present",
            "setup",
            "voice/exec",
            "lesson/../result",
        ] {
            let value = dispatch(
                &Service::default(),
                Call {
                    seq: 1,
                    path: path.into(),
                    data: json!({}),
                },
            );
            assert!(value["error"].is_string());
        }
    }

    #[test]
    fn large_unicode_responses_round_trip_below_chromium_limit() {
        let value = json!({"controls":"Ж🎨\\\"".repeat(230_000)});
        let mut data = Vec::new();
        reply(&mut data, 42, value.clone()).unwrap();
        let mut frames = data.as_slice();
        let mut body = String::new();
        while !frames.is_empty() {
            let n = u32::from_ne_bytes(frames[..4].try_into().unwrap()) as usize;
            assert!(n < 1024 * 1024);
            let frame: Value = serde_json::from_slice(&frames[4..4 + n]).unwrap();
            frames = &frames[4 + n..];
            assert_eq!(frame["seq"], 42);
            assert_eq!(frame["more"], !frames.is_empty());
            body.push_str(frame["chunk"].as_str().unwrap());
        }
        assert_eq!(serde_json::from_str::<Value>(&body).unwrap(), value);
    }
}
