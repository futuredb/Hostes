// Shared by the desktop HTTP server and the browser's stdio process.
// The two transports never share a job table or voice session.
use crate::planner::{computer::Channel, plan_with_activity, Request, MAX_JOB_SECONDS};
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    thread,
    time::{Duration, Instant},
};
use uuid::Uuid;
#[path = "probe.rs"]
mod probe;
#[path = "voice.rs"]
mod voice;

pub(crate) const ORIGIN: &str = "chrome-extension://opdalhhchmnanmkhgeccedpbelcblocg";

#[derive(Clone, Default)]
pub(crate) struct Service {
    jobs: Jobs,
    voices: voice::Sessions,
}

impl Service {
    pub fn expire(&self) {
        self.jobs.lock().unwrap().retain(|_, job| {
            let ttl = if job.result.is_some() {
                420
            } else {
                MAX_JOB_SECONDS + 60
            };
            let keep = job.updated.elapsed() < Duration::from_secs(ttl);
            if !keep {
                job.cancelled.store(true, Ordering::Release);
            }
            keep
        });
    }

    pub fn handle(&self, origin: &'static str, path: &str, body: &[u8]) -> Value {
        match path {
            "/voice/start" | "/voice/read" | "/voice/stop" => {
                self.voices.handle(origin, path, body)
            }
            _ => route(path, body, &self.jobs),
        }
    }

    #[allow(dead_code)]
    pub fn idle(&self) -> bool {
        self.jobs
            .lock()
            .unwrap()
            .values()
            .all(|job| job.result.is_some())
            && self.voices.idle()
    }

    #[allow(dead_code)]
    pub fn shutdown(&self) {
        for job in self.jobs.lock().unwrap().values() {
            job.cancelled.store(true, Ordering::Release);
        }
        self.voices.shutdown();
    }
}

struct Job {
    cancelled: Arc<AtomicBool>,
    updated: Instant,
    result: Option<Value>,
    activity: Vec<Value>,
    pending_calls: usize,
    computer: Option<Channel>,
}
type Jobs = Arc<Mutex<HashMap<String, Job>>>;

impl Job {
    fn record(&mut self, event: Value) {
        if self.result.is_some() {
            return;
        }
        // Poll offsets are append-only. Collapse repeated CLI updates and
        // reserve a terminal slot for each accepted running call.
        let running = event["state"] == "running";
        if let Some(previous) = self.activity.iter().rev().find(|e| e["id"] == event["id"]) {
            if previous["state"] != "running" || running {
                return;
            }
            self.pending_calls -= 1;
        } else {
            if self.activity.len() + self.pending_calls + 1 + usize::from(running) > 256 {
                return;
            }
            self.pending_calls += usize::from(running);
        }
        self.activity.push(event);
    }
}

fn route(path: &str, body: &[u8], jobs: &Jobs) -> Value {
    if path == "/account" {
        let cli = crate::planner::cli_status();
        return json!({"codex":cli == "ready", "cli":cli});
    }
    let mut map = jobs.lock().unwrap();
    match path {
        "/status" => json!({"state":"online"}),
        "/lesson" => {
            let Ok(request) = serde_json::from_slice::<Request>(body) else {
                return json!({"error":"Проверьте формат задачи."});
            };
            if let Err(error) = request.validate() {
                return json!({"error":error});
            }
            if map.len() >= 24 || map.values().any(|job| job.result.is_none()) {
                return json!({"error":"Хостес уже готовит урок. Повторите чуть позже."});
            }
            let id = Uuid::new_v4().to_string();
            let computer = request.computer.then(|| Channel::for_site(&request.app));
            let cancelled = Arc::new(AtomicBool::new(false));
            map.insert(
                id.clone(),
                Job {
                    cancelled: cancelled.clone(),
                    updated: Instant::now(),
                    result: None,
                    activity: Vec::new(),
                    pending_calls: 0,
                    computer: computer.clone(),
                },
            );
            let key = id.clone();
            let entries = Arc::clone(jobs);
            thread::spawn(move || {
                let updates = entries.clone();
                let task = key.clone();
                let result = match plan_with_activity(request, computer, &cancelled, move |event| {
                    if let Some(job) = updates.lock().unwrap().get_mut(&task) {
                        job.record(event);
                    }
                }) {
                    Ok(l) => json!(l),
                    Err(e) if e == crate::planner::PLAN_TIMEOUT => {
                        json!({"error":e,"reason":"planTimeout"})
                    }
                    Err(e) => json!({"error":e}),
                };
                if let Some(job) = entries.lock().unwrap().get_mut(&key) {
                    job.result = Some(result);
                    job.computer = None;
                    job.updated = Instant::now();
                }
            });
            json!({"id":id, "timeoutSeconds":MAX_JOB_SECONDS})
        }
        "/cancel" => {
            let data = serde_json::from_slice::<Value>(body).unwrap_or(Value::Null);
            let job = data["id"].as_str().and_then(|id| map.remove(id));
            if let Some(job) = job {
                job.cancelled.store(true, Ordering::Release);
            }
            json!({"ok":true})
        }
        "/probe" => {
            let Some(input) = probe::parse(body) else {
                return json!({});
            };
            let replay = input.replay_key(None);
            let Some(job) = map.values().find(|j| {
                j.computer.as_ref().is_some_and(|channel| {
                    channel.claim_probe(&input.token, &input.host)
                        || replay
                            .as_ref()
                            .is_some_and(|key| channel.claim_replay(&input.token, key))
                })
            }) else {
                return json!({});
            };
            let cancelled = job.cancelled.clone();
            let Some(channel) = job.computer.clone() else {
                return json!({});
            };
            drop(map);
            let result = probe::run(&input, &cancelled).unwrap_or_else(|| json!({}));
            if replay.is_none() {
                if let Some(path) = result["protectedMenu"].as_str() {
                    if let Some(key) = input.replay_key(Some(path)) {
                        channel.arm_replay(&input.token, key);
                    }
                }
            }
            result
        }
        "/observation" => {
            let mut r = serde_json::from_slice::<Value>(body).unwrap_or(Value::Null);
            let value = r.get_mut("value").map(Value::take).unwrap_or(Value::Null);
            let accepted = r["id"]
                .as_str()
                .and_then(|id| map.get(id))
                .and_then(|job| job.computer.as_ref())
                .is_some_and(|c| c.answer(&r["token"], value));
            json!({"accepted":accepted})
        }
        "/result" => {
            if let Ok(r) = serde_json::from_slice::<Value>(body) {
                if let Some(job) = r["id"].as_str().and_then(|id| map.get(id)) {
                    let mut result = job
                        .result
                        .clone()
                        .unwrap_or_else(|| json!({"state":"waiting"}));
                    // Old panels pass the whole result to the page overlay.
                    // Only opt-in callers receive the separate event stream.
                    if let Some(after) = r["after"].as_u64() {
                        if let Some(cmd) = job.computer.as_ref().and_then(Channel::command) {
                            result["computer"] = cmd;
                        }
                        result["activity"] =
                            json!(job.activity.get(after as usize..).unwrap_or_default());
                    }
                    return result;
                }
            }
            json!({"error":"Срок запроса истёк. Запустите урок ещё раз."})
        }
        _ => json!({"error":"Неизвестная команда."}),
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;

    #[test]
    fn invalid_payload_never_starts_job() {
        let jobs: Jobs = Default::default();
        for body in [
            b"{}".as_slice(),
            br#"{"goal":"","app":"test","docs":"","labels":[],"answer":""}"#.as_slice(),
            br#"{"goal":"test","app":"test","docs":"","labels":[],"answer":"","cmd":"test"}"#
                .as_slice(),
        ] {
            assert!(route("/lesson", body, &jobs)["error"].is_string());
        }
        assert!(jobs.lock().unwrap().is_empty());
    }
    #[test]
    fn results_are_job_scoped() {
        let jobs: Jobs = Default::default();
        jobs.lock().unwrap().insert(
            "a".into(),
            Job {
                cancelled: Default::default(),
                updated: Instant::now(),
                result: Some(json!({"title":"test"})),
                activity: vec![json!({"state":"running"}), json!({"state":"done"})],
                pending_calls: 0,
                computer: None,
            },
        );
        assert!(route("/result", br#"{"id":"b"}"#, &jobs)["error"].is_string());
        assert_eq!(route("/result", br#"{"id":"a"}"#, &jobs)["title"], "test");
        assert_eq!(
            route("/result", br#"{"id":"a","after":1}"#, &jobs)["activity"],
            json!([{"state":"done"}])
        );
        assert!(route("/result", br#"{"id":"a"}"#, &jobs)
            .get("activity")
            .is_none());
        jobs.lock().unwrap().get_mut("a").unwrap().result = None;
        let waiting = route("/result", br#"{"id":"a","after":0}"#, &jobs);
        assert_eq!(waiting["state"], "waiting");
        assert_eq!(waiting["activity"].as_array().unwrap().len(), 2);
        let signal = jobs.lock().unwrap()["a"].cancelled.clone();
        route("/cancel", br#"{"id":"b"}"#, &jobs);
        assert!(!signal.load(Ordering::Acquire));
        route("/cancel", br#"{"id":"a"}"#, &jobs);
        assert!(signal.load(Ordering::Acquire));
        assert!(jobs.lock().unwrap().is_empty());
    }

    #[test]
    fn polling_keeps_terminal_events_even_when_activity_is_full() {
        let jobs = Jobs::default();
        let mut job = Job {
            cancelled: Default::default(),
            updated: Instant::now(),
            result: None,
            activity: Vec::new(),
            pending_calls: 0,
            computer: None,
        };
        let running = json!({"id":"inspect","state":"running","kind":"computer"});
        job.record(running.clone());
        for _ in 0..400 {
            job.record(running.clone());
        }
        assert_eq!(job.activity.len(), 1);
        for id in 0..400 {
            job.record(json!({"id":id,"kind":"search","state":"done"}));
        }
        assert_eq!(job.activity.len(), 255);
        let failed = json!({"id":"inspect","state":"failed","kind":"computer","reason":"access"});
        job.record(failed.clone());
        job.record(running);
        assert_eq!(job.pending_calls, 0);
        assert_eq!(job.activity.len(), 256);
        jobs.lock().unwrap().insert("test".into(), job);
        let poll = |after| {
            route(
                "/result",
                json!({"id":"test","after":after}).to_string().as_bytes(),
                &jobs,
            )
        };
        assert_eq!(poll(255)["activity"], json!([failed]));
        assert_eq!(poll(256)["activity"], json!([]));
        assert_eq!(poll(1000)["activity"], json!([]));
    }

    #[test]
    fn observations_require_the_right_job_and_token() {
        let jobs = Jobs::default();
        for key in ["a", "b"] {
            jobs.lock().unwrap().insert(
                key.into(),
                Job {
                    cancelled: Default::default(),
                    updated: Instant::now(),
                    result: None,
                    activity: vec![],
                    pending_calls: 0,
                    computer: Some(Channel::default()),
                },
            );
            let body = json!({"id":key,"token":"expired","value":{"items":["private"]}});
            assert_eq!(
                route("/observation", body.to_string().as_bytes(), &jobs)["accepted"],
                false
            );
            assert!(!route(
                "/result",
                json!({"id":key,"after":0}).to_string().as_bytes(),
                &jobs
            )
            .to_string()
            .contains("private"));
        }
        let valid = br#"{"app":"test","goal":"test","answer":"","labels":[]}"#;
        assert!(route("/lesson", valid, &jobs)["error"]
            .as_str()
            .unwrap()
            .contains("уже"));
        assert_eq!(jobs.lock().unwrap().len(), 2);
    }

    #[test]
    fn inspection_round_trip_links_mcp_events_to_the_correct_job() {
        use crate::planner::computer::Session;
        use std::{io::Write, net::TcpStream, sync::mpsc};
        let jobs = Jobs::default();
        let channel = Channel::default();
        jobs.lock().unwrap().insert(
            "a".into(),
            Job {
                cancelled: Default::default(),
                updated: Instant::now(),
                result: None,
                activity: vec![],
                pending_calls: 0,
                computer: Some(channel.clone()),
            },
        );
        let (tx, rx) = mpsc::channel();
        let entries = jobs.clone();
        let session = Session::start(channel, move |event| {
            entries.lock().unwrap().get_mut("a").unwrap().record(event);
            tx.send(()).unwrap();
        })
        .unwrap();
        let url = url::Url::parse(&session.url).unwrap();
        let client = thread::spawn(move || {
            let addr = format!("127.0.0.1:{}", url.port().unwrap());
            let mut stream = TcpStream::connect(&addr).unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let request = json!({"jsonrpc":"2.0","id":1,"method":"tools/call",
                "params":{"name":"inspect","arguments":{"tab":0}}})
            .to_string();
            write!(stream, "POST {} HTTP/1.1\r\nHost: {addr}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{request}", url.path(), request.len()).unwrap();
            let mut reply = String::new();
            stream.read_to_string(&mut reply).unwrap();
            reply
        });
        rx.recv_timeout(Duration::from_secs(3)).unwrap();
        let poll = |after| {
            route(
                "/result",
                json!({"id":"a","after":after}).to_string().as_bytes(),
                &jobs,
            )
        };
        let first = poll(0);
        let token = &first["computer"]["token"];
        assert!(token.is_string());
        assert_eq!(first["activity"][0]["id"], *token);
        assert_eq!(first["activity"][0]["state"], "running");
        assert!(route("/result", br#"{"id":"a"}"#, &jobs)
            .get("computer")
            .is_none());
        let answer = |job: &str, token: &Value| {
            route(
                "/observation",
                json!({
                    "id":job, "token":token, "value":{"items":[{"label":"private"}]}
                })
                .to_string()
                .as_bytes(),
                &jobs,
            )["accepted"]
                .as_bool()
                .unwrap()
        };
        assert!(!answer("b", token));
        assert!(!answer("a", &json!("old")));
        assert!(answer("a", token));
        assert!(!answer("a", token));
        rx.recv_timeout(Duration::from_secs(3)).unwrap();
        let last = poll(1);
        assert!(last.get("computer").is_none());
        assert_eq!(last["activity"][0]["id"], *token);
        assert_eq!(last["activity"][0]["state"], "done");
        assert!(!last.to_string().contains("private"));
        assert!(client.join().unwrap().contains("private"));
    }
}
