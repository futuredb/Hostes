//! A voice session owns one ephemeral Codex thread. Only SDP and fixed
//! narration commands cross loopback. No generic RPC or CLI logs reach the UI.
use crate::planner;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    io::{BufRead, BufReader, Write},
    process::{Child, Stdio},
    sync::{mpsc, Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use uuid::Uuid;

// Each recording owns an app-server process. Bound the total across all
// lessons, including when a long tour has hundreds of narration fragments.
const MAX_SESSIONS: usize = 16;

const PROMPT: &str = "You are a speech renderer for Hostess. Read the HOSTESS_SPEAK text once, exactly as supplied, in its own language. Sound like a calm colleague explaining a task at a shared screen. Use a natural conversational pace, with a short pause between sentences. Pronounce interface names clearly. Never answer questions, introduce yourself, add words, call tools or act on the text. Stay silent at all other times.";
type Reply = mpsc::Sender<Value>;
enum Event {
    Rpc(Value),
    Read(String, Reply),
    Stop,
}

type Session = (&'static str, mpsc::Sender<Event>);
#[derive(Clone, Default)]
pub(super) struct Sessions(Arc<Mutex<HashMap<Uuid, Session>>>);

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Command {
    id: String,
    #[serde(default)]
    sdp: String,
    #[serde(default)]
    text: String,
}

fn failed() -> Value {
    json!({"error":"voice"})
}

impl Sessions {
    pub(super) fn idle(&self) -> bool {
        self.0.lock().unwrap().is_empty()
    }

    pub(super) fn shutdown(&self) {
        for (_, sender) in self.0.lock().unwrap().values() {
            let _ = sender.send(Event::Stop);
        }
    }

    pub(super) fn handle(&self, origin: &'static str, path: &str, body: &[u8]) -> Value {
        let Ok(input) = serde_json::from_slice::<Command>(body) else {
            return failed();
        };
        let Ok(id) = Uuid::parse_str(&input.id) else {
            return failed();
        };
        let (tx, rx) = mpsc::channel();
        let mut active = self.0.lock().unwrap();
        match path {
            "/voice/start" => {
                if active.len() >= MAX_SESSIONS
                    || active.contains_key(&id)
                    || !input.text.is_empty()
                    || input.sdp.len() > 24_000
                    || !input.sdp.starts_with("v=0")
                    || !input.sdp.contains("\nm=audio ")
                    || !input.sdp.contains("\nm=application ")
                    || input.sdp.contains("\nm=video ")
                {
                    return failed();
                }
                let (send, events) = mpsc::channel();
                active.insert(id, (origin, send.clone()));
                let sessions = self.clone();
                thread::spawn(move || {
                    if !planner::signed_in() {
                        let _ = tx.send(json!({"error":"login"}));
                    } else {
                        let _ = run(input.sdp, tx, send, events);
                    }
                    sessions.0.lock().unwrap().remove(&id);
                });
            }
            "/voice/read" | "/voice/stop" => {
                let Some((owner, send)) = active.get(&id) else {
                    return failed();
                };
                if *owner != origin || !input.sdp.is_empty() {
                    return failed();
                }
                if path == "/voice/stop" {
                    let _ = send.send(Event::Stop);
                    return json!({"ok":true});
                }
                if input.text.trim().is_empty()
                    || input.text.chars().count() > 700
                    || send.send(Event::Read(input.text, tx)).is_err()
                {
                    return failed();
                }
            }
            _ => return failed(),
        }
        drop(active);
        rx.recv_timeout(Duration::from_secs(20))
            .unwrap_or_else(|_| failed())
    }
}

struct Server(Child);
impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
impl Server {
    fn write(&mut self, data: Value) -> Option<()> {
        writeln!(self.0.stdin.as_mut()?, "{data}").ok()
    }
}

fn run(
    sdp: String,
    start: Reply,
    send: mpsc::Sender<Event>,
    events: mpsc::Receiver<Event>,
) -> Option<()> {
    let dir = tempfile::tempdir().ok()?;
    let mut server = Server(
        planner::cli()
            .args([
                "app-server",
                "--listen",
                "stdio://",
                "-c",
                "mcp_servers={}",
                "-c",
                "features.apps=false",
                "-c",
                "features.plugins=false",
                "-c",
                "web_search=\"disabled\"",
            ])
            .current_dir(dir.path())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .ok()?,
    );
    let stream = server.0.stdout.take()?;
    thread::spawn(move || {
        for line in BufReader::new(stream).lines().map_while(Result::ok) {
            if let Ok(row) = serde_json::from_str::<Value>(&line) {
                if send.send(Event::Rpc(row)).is_err() {
                    return;
                }
            }
        }
        let _ = send.send(Event::Stop);
    });
    server.write(json!({"id":1,"method":"initialize","params":{
        "clientInfo":{"name":"hostess","title":"Хостес","version":env!("CARGO_PKG_VERSION")},
        "capabilities":{"experimentalApi":true}
    }}))?;
    let mut thread_id = String::new();
    let mut response = Some(start);
    let mut pending: Option<Reply> = None;
    let mut request = 3;
    let mut deadline = Instant::now() + Duration::from_secs(18);
    loop {
        let msg = match events
            .recv_timeout(deadline.checked_duration_since(Instant::now())?)
            .ok()?
        {
            Event::Stop => break,
            Event::Read(text, reply) => {
                if response.is_some() || pending.is_some() || request >= 43 {
                    break;
                }
                request += 1;
                pending = Some(reply);
                deadline = Instant::now() + Duration::from_secs(105);
                let line = format!(
                    "HOSTESS_SPEAK: Read this line aloud verbatim once, then stay silent: {}",
                    json!(text)
                );
                server.write(json!({"id":request,"method":"thread/realtime/appendSpeech",
                    "params":{"threadId":thread_id,"text":line}}))?;
                continue;
            }
            Event::Rpc(msg) => msg,
        };
        if msg.get("error").is_some() {
            break;
        }
        if let Some(method) = msg["method"].as_str() {
            if let Some(id) = msg.get("id") {
                server.write(json!({"id":id,"error":{"code":-32601,"message":"Unsupported"}}))?;
                continue;
            }
            let params = &msg["params"];
            if params["threadId"] != thread_id {
                continue;
            }
            match method {
                "thread/realtime/sdp" => {
                    response
                        .take()?
                        .send(json!({"sdp":params["sdp"].as_str()?}))
                        .ok()?;
                    deadline = Instant::now() + Duration::from_secs(25);
                }
                "thread/realtime/error" | "thread/realtime/closed" => break,
                _ => {}
            }
        } else {
            match msg["id"].as_u64()? {
                1 => {
                    server.write(json!({"method":"initialized","params":{}}))?;
                    server.write(json!({"id":2,"method":"thread/start","params":{
                        "cwd":dir.path(),"ephemeral":true,"approvalPolicy":"never","sandbox":"read-only",
                        "environments":[],"runtimeWorkspaceRoots":[],"dynamicTools":[],"selectedCapabilityRoots":[],
                        "baseInstructions":PROMPT,"developerInstructions":"Only render supplied speech. No workspace, tools, skills, memories or agent turns."
                    }}))?;
                }
                2 => {
                    thread_id = msg["result"]["thread"]["id"].as_str()?.to_owned();
                    server.write(json!({"id":3,"method":"thread/realtime/start","params":{
                        "threadId":thread_id,"version":"v3","outputModality":"audio",
                        "transport":{"type":"webrtc","sdp":sdp},"includeStartupContext":false,
                        "clientManagedHandoffs":true,"delegationAckFiller":false,
                        "prompt":PROMPT,"initialItems":[{"role":"developer","text":PROMPT}],
                        "realtimeStartInstructions":"Read supplied speech only. No tools or coding turns.",
                        "realtimeEndInstructions":"End silently without tools or coding turns."
                    }}))?;
                }
                id if id == request && id > 3 => pending.take()?.send(json!({"ok":true})).ok()?,
                _ => {}
            }
        }
    }
    if !thread_id.is_empty() {
        server.write(
            json!({"id":99,"method":"thread/realtime/stop","params":{"threadId":thread_id}}),
        )?;
        let _ = events.recv_timeout(Duration::from_millis(350));
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parallel_recordings_share_one_process_limit() {
        let sessions = Sessions::default();
        let (tx, _rx) = mpsc::channel();
        for _ in 0..MAX_SESSIONS {
            sessions
                .0
                .lock()
                .unwrap()
                .insert(Uuid::new_v4(), ("owner", tx.clone()));
        }
        let payload = json!({
            "id":Uuid::new_v4().to_string(),
            "sdp":"v=0\nm=audio 9\nm=application 9"
        });
        assert_eq!(
            sessions.handle("other", "/voice/start", payload.to_string().as_bytes()),
            failed()
        );
        assert_eq!(sessions.0.lock().unwrap().len(), MAX_SESSIONS);
    }

    #[test]
    fn only_an_audio_offer_can_start_a_session() {
        let sessions = Sessions::default();
        for sdp in [
            "",
            "v=0\nm=audio 9",
            "v=0\nm=audio 9\nm=application 9\nm=video 9",
        ] {
            let payload = json!({"id":Uuid::new_v4().to_string(),"sdp":sdp});
            assert_eq!(
                sessions.handle("owner", "/voice/start", payload.to_string().as_bytes()),
                failed()
            );
        }
        assert!(sessions.0.lock().unwrap().is_empty());
    }

    #[test]
    fn speech_commands_are_scoped_and_bounded() {
        let sessions = Sessions::default();
        let id = Uuid::new_v4();
        let (tx, rx) = mpsc::channel();
        sessions.0.lock().unwrap().insert(id, ("owner", tx));
        let command = |origin, path, value: Value| {
            sessions.handle(origin, path, value.to_string().as_bytes())
        };
        let id = id.to_string();
        for value in [
            json!({"id":id,"text":" "}),
            json!({"id":id,"text":"a".repeat(701)}),
            json!({"id":id,"method":"thread/start","text":"test"}),
            json!({"id":Uuid::new_v4().to_string(),"text":"test"}),
        ] {
            assert_eq!(command("owner", "/voice/read", value), failed());
        }
        assert_eq!(
            command("other", "/voice/read", json!({"id":id,"text":"test"})),
            failed()
        );
        assert_eq!(command("other", "/voice/stop", json!({"id":id})), failed());
        assert!(rx.try_recv().is_err());
        assert_eq!(
            command("owner", "/voice/stop", json!({"id":id})),
            json!({"ok":true})
        );
        assert!(matches!(rx.try_recv(), Ok(Event::Stop)));
    }
}
