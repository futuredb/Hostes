// One loopback MCP endpoint per planning run. Only the originating panel knows
// the job id. Neither browser tab ids nor raw navigation URLs reach the CLI.
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    io::Read,
    sync::{mpsc, Arc, Mutex},
    thread,
    time::{Duration, Instant},
};
use tiny_http::{Header, Method, Response, Server};
use uuid::Uuid;

struct Pending {
    command: Value,
    reply: mpsc::Sender<Value>,
    probed: bool,
    replay: Option<String>,
}

#[derive(Default, Clone)]
pub struct Channel {
    pending: Arc<Mutex<Option<Pending>>>,
    host: Option<String>,
    snapshots: Arc<Mutex<HashSet<u32>>>,
}

#[derive(Deserialize)]
#[serde(
    tag = "name",
    content = "arguments",
    rename_all = "lowercase",
    deny_unknown_fields
)]
enum Action {
    Tabs {},
    Inspect {
        tab: u32,
        #[serde(default)]
        offset: u16,
        #[serde(default)]
        workflow: bool,
    },
    Open {
        tab: u32,
        target: String,
        filter: Option<String>,
    },
    Screenshot {
        #[serde(default)]
        tab: u32,
    },
}

pub fn valid_filter(value: &str) -> bool {
    value.trim() == value
        && value.starts_with(char::is_alphabetic)
        && value.chars().count() <= 40
        && value
            .chars()
            .all(|c| c.is_alphabetic() || matches!(c, ' ' | '-'))
}
fn tools() -> Value {
    let tab = json!({"type":"integer","minimum":0,"description":"0 is the selected page. Other handles come from tabs or open."});
    let tool = |name: &str, description: &str, properties: Value, required: Value| {
        json!({
            "name":name, "description":description,
            "annotations":{"readOnlyHint":name != "open","destructiveHint":false,"openWorldHint":name == "open"},
            "inputSchema":{"type":"object","properties":properties,"required":required,"additionalProperties":false}
        })
    };
    json!({"tools":[
        tool("tabs", "List related tabs of the selected site in this window. Do not switch focus.", json!({}), json!([])),
        tool("inspect", "Observe live visible controls and headings. For a question about the current workflow only, set workflow=true to include visible nodes and dependencies. Use next for more.", json!({"tab":tab,"offset":{"type":"integer","minimum":0,"maximum":1000},"workflow":{"type":"boolean"}}), json!(["tab"])),
        tool("open", "Check one navigation handle on its issuing tab. Prefer visit=true for actual sections, menus and read-only row details in a background tab of this browser. Inspect each resulting screen before the next open. Other handles probe a guest copy. Only for role=search supply filter, a short generic UI term to test offline, never private data. For a single control stop once visible in items. For a lesson about a section open it and verify its contents. Never perform a final data action.", json!({"tab":tab,"target":{"type":"string"},"filter":{"type":"string","minLength":1,"maxLength":40}}), json!(["tab","target"])),
        tool("screenshot", "See a masked image of controls on visible selected page 0 or a saved isolated menu from open. Use its returned tab number. No other live tabs. Only to resolve visual ambiguity.", json!({"tab":tab}), json!([]))
    ]})
}

fn failure(reason: &str) -> Value {
    json!({"isError":true,"content":[{"type":"text","text":reason}]})
}

impl Channel {
    pub fn for_site(app: &str) -> Self {
        Self {
            host: app.strip_prefix("Сайт ").map(str::to_owned),
            ..Self::default()
        }
    }

    // Only open can issue a temporary view outside the browser tab range.
    fn known_view(&self, tab: u32) -> bool {
        tab < 32 || self.snapshots.lock().unwrap().contains(&tab)
    }

    // A pending open command can request one disposable browser. The origin
    // and click path are supplied by the trusted extension, never by the model.
    pub fn claim_probe(&self, token: &str, host: &str) -> bool {
        if self.host.as_deref() != Some(host) {
            return false;
        }
        let mut state = self.pending.lock().unwrap();
        let Some(p) = state.as_mut() else {
            return false;
        };
        if p.probed || p.command["op"] != "open" || p.command["token"] != token {
            return false;
        }
        p.probed = true;
        true
    }
    // A denied menu GET can authorize one replay of the exact same path,
    // viewport, assets and actions. The only additional input is a masked tree.
    pub fn arm_replay(&self, token: &str, key: String) {
        if let Some(p) = self.pending.lock().unwrap().as_mut() {
            if p.probed && p.command["token"] == token {
                p.replay = Some(key);
            }
        }
    }
    pub fn claim_replay(&self, token: &str, key: &str) -> bool {
        let mut state = self.pending.lock().unwrap();
        let Some(p) = state.as_mut() else {
            return false;
        };
        if p.command["token"] != token || p.replay.as_deref() != Some(key) {
            return false;
        }
        p.replay.take().is_some()
    }
    pub fn command(&self) -> Option<Value> {
        self.pending
            .lock()
            .unwrap()
            .as_ref()
            .map(|p| p.command.clone())
    }

    pub fn answer(&self, token: &Value, value: Value) -> bool {
        let mut pending = self.pending.lock().unwrap();
        if pending
            .as_ref()
            .is_some_and(|p| p.command["token"] == *token)
        {
            return pending.take().unwrap().reply.send(value).is_ok();
        }
        false
    }

    fn call(&self, params: &Value, emit: &impl Fn(Value)) -> Value {
        let seconds = if params["name"] == "open" { 34 } else { 12 };
        self.call_with_timeout(params, emit, Duration::from_secs(seconds))
    }

    fn call_with_timeout(&self, params: &Value, emit: &impl Fn(Value), timeout: Duration) -> Value {
        let Ok(action) = serde_json::from_value::<Action>(json!({
            "name": params["name"], "arguments": params.get("arguments").cloned().unwrap_or(json!({}))
        })) else {
            return failure("Unknown action or arguments.");
        };
        let (kind, detail, mut cmd) = match action {
            Action::Tabs {} => ("tabs", "Вкладки выбранного сайта", json!({})),
            Action::Inspect {
                tab,
                offset,
                workflow,
            } if self.known_view(tab) && offset <= 1000 => (
                "computer",
                if workflow {
                    "Структура процесса"
                } else {
                    "Элементы страницы"
                },
                json!({"tab":tab,"offset":offset,"workflow":workflow}),
            ),
            Action::Open {
                tab,
                target,
                filter,
            } if self.known_view(tab)
                && Uuid::parse_str(&target).is_ok()
                && filter.as_deref().is_none_or(valid_filter) =>
            {
                (
                    "computer",
                    if filter.is_some() {
                        "Поиск в отдельном профиле"
                    } else {
                        "Проверка перехода"
                    },
                    json!({"tab":tab,"target":target,"filter":filter}),
                )
            }
            Action::Screenshot { tab } if self.known_view(tab) => (
                "screenshot",
                if tab == 0 {
                    "Видимые элементы страницы"
                } else {
                    "Видимые элементы открытого меню"
                },
                json!({"tab":tab}),
            ),
            _ => return failure("Use current tab handles and targets from inspect."),
        };
        let token = Uuid::new_v4().to_string();
        let event = |state: &str| json!({"id":token,"kind":kind,"detail":detail,"state":state});
        cmd["op"] = params["name"].clone();
        if kind == "computer" {
            cmd["withPreview"] = json!(true);
        }
        cmd["token"] = json!(token);
        let (reply, rx) = mpsc::channel();
        *self.pending.lock().unwrap() = Some(Pending {
            command: cmd,
            reply,
            probed: false,
            replay: None,
        });
        emit(event("running"));
        let observation = rx.recv_timeout(timeout);
        self.pending.lock().unwrap().take();
        let mut value = observation
            .unwrap_or_else(|_| json!({"error":"The panel did not respond.","reason":"timeout"}));
        let icons = value.as_object_mut().and_then(|obj| obj.remove("icons"));
        // Keep image bytes out of the text budget, errors and activity log.
        let screen = value.as_object_mut().and_then(|obj| obj.remove("screen"));
        let preview = screen.as_ref().and_then(|image| {
            let label = match image["kind"].as_str()? {
                "masked" => "Снимок элементов",
                "layout" => "Расположение элементов",
                _ => return None,
            };
            let data = image["png"].as_str()?;
            (kind == "computer" && data.starts_with("iVBOR") && data.len() < 750_000)
                .then_some((label, data))
        });
        let result = if let Some(error) = value["error"].as_str() {
            failure(error)
        } else if kind == "screenshot" {
            match value["png"]
                .as_str()
                .filter(|s| !s.is_empty() && s.starts_with("iVBOR") && s.len() < 750_000)
            {
                Some(data) => {
                    json!({"content":[{"type":"image","mimeType":"image/png","data":data}]})
                }
                None => failure("No safe image is available."),
            }
        } else if value.is_object() && value.to_string().len() < 48_000 {
            let mut content = vec![json!({"type":"text","text":value.to_string()})];
            if let Some((label, data)) = preview {
                content.push(json!({"type":"text","text":label}));
                content.push(json!({"type":"image","mimeType":"image/png","data":data}));
            }
            if let Some(images) = icons.as_ref().and_then(Value::as_array) {
                for (i, image) in images.iter().take(12).enumerate() {
                    if let Some(data) = image
                        .as_str()
                        .filter(|s| s.starts_with("iVBOR") && s.len() < 5000)
                    {
                        content.push(json!({"type":"text","text":format!("icon {}",i+1)}));
                        content.push(json!({"type":"image","mimeType":"image/png","data":data}));
                    }
                }
            }
            json!({"content":content})
        } else {
            failure("No observation available.")
        };
        if result["isError"] == true {
            // Only fixed reason codes cross into history. Browser errors and
            // observations can contain page contents or credentials.
            let reason = if value["needsAccess"] == true {
                "access"
            } else {
                match value["reason"].as_str() {
                    Some(
                        code @ ("changed" | "expiredTarget" | "wrongView" | "image" | "unchanged"
                        | "timeout" | "disconnected" | "browser" | "browserUnavailable"
                        | "browserLaunch"),
                    ) => code,
                    _ if kind == "screenshot" => "image",
                    _ => "unavailable",
                }
            };
            let mut failed = event("failed");
            failed["reason"] = json!(reason);
            emit(failed);
        } else {
            let mut done = event("done");
            if let Some((label, _)) = preview {
                done["screen"] = json!(label);
            }
            if params["name"] == "open" {
                if let Some(view) = value["tab"].as_u64().and_then(|n| u32::try_from(n).ok()) {
                    self.snapshots.lock().unwrap().insert(view);
                }
                match value["navigation"].as_str() {
                    Some("isolated") if value["gesture"] == "filter" => {
                        done["detail"] = json!("Поиск в отдельном профиле")
                    }
                    Some("isolated") if value["gesture"] == "hover" => {
                        done["detail"] = json!("Наведение в отдельном профиле")
                    }
                    Some("isolated") if value["gesture"] == "scroll" => {
                        done["detail"] = json!("Прокрутка в отдельном профиле")
                    }
                    Some("isolated") if value["gesture"] == "arrowDown" => {
                        done["detail"] = json!("Меню с клавиатуры в отдельном профиле")
                    }
                    Some("isolated") => done["detail"] = json!("Переход в отдельном профиле"),
                    Some("canvas") => done["detail"] = json!("Узлы на холсте"),
                    Some("existing") => done["detail"] = json!("Проверка открытой страницы"),
                    Some("browser") => done["detail"] = json!("Проверка в фоновой вкладке"),
                    Some("sessionMenu") => done["detail"] = json!("Подписи меню текущей сессии"),
                    Some("sessionReplay") => {
                        done["detail"] = json!("Открытие обезличенной копии меню")
                    }
                    Some("menuPreview") => done["detail"] = json!("Подписи свёрнутого меню"),
                    _ => {}
                }
            }
            emit(done);
        }
        result
    }
}

pub struct Session {
    pub url: String,
    server: Arc<Server>,
    channel: Channel,
    deadline: Arc<Mutex<Instant>>,
}
impl Drop for Session {
    fn drop(&mut self) {
        self.channel.pending.lock().unwrap().take();
        self.server.unblock();
    }
}

impl Session {
    pub fn remaining_seconds(&self) -> u64 {
        self.deadline
            .lock()
            .unwrap()
            .saturating_duration_since(Instant::now())
            .as_secs()
    }

    pub fn start(channel: Channel, emit: impl Fn(Value) + Send + 'static) -> Option<Self> {
        let server = Arc::new(Server::http("127.0.0.1:0").ok()?);
        let host = server.server_addr().to_string();
        let path = format!("/{}", Uuid::new_v4());
        // A verified screen gives the planner time to explain it. Polling,
        // retries that fail and keep-alives do not extend the session.
        let started = Instant::now();
        let limit = started + Duration::from_secs(super::MAX_PLAN_SECONDS);
        let idle = Duration::from_secs(super::PLAN_SECONDS);
        let deadline = Arc::new(Mutex::new(started + idle));
        let session = Self {
            url: format!("http://{host}{path}"),
            server: server.clone(),
            channel: channel.clone(),
            deadline: deadline.clone(),
        };
        thread::spawn(move || {
            let mut visited = HashSet::new();
            while let Ok(mut request) = server.recv() {
                if request.url() != path
                    || request.headers().iter().any(|h| h.field.equiv("Origin"))
                    || !request
                        .headers()
                        .iter()
                        .any(|h| h.field.equiv("Host") && h.value.as_str() == host)
                {
                    let _ = request.respond(Response::empty(403));
                    continue;
                }
                if request.method() != &Method::Post {
                    let _ = request.respond(Response::empty(405));
                    continue;
                }
                let mut data = Vec::new();
                let _ = request.as_reader().take(16385).read_to_end(&mut data);
                let Ok(msg) = serde_json::from_slice::<Value>(&data) else {
                    let _ = request.respond(Response::empty(400));
                    continue;
                };
                if msg.get("id").is_none() {
                    let _ = request.respond(Response::empty(202));
                    continue;
                }
                let mut response = json!({"jsonrpc":"2.0","id":msg["id"]});
                response["result"] = match msg["method"].as_str() {
                    Some("initialize") => json!({
                        "protocolVersion":msg["params"]["protocolVersion"],
                        "capabilities":{"tools":{}},
                        "serverInfo":{"name":"hostess","version":"1.0"}
                    }),
                    Some("ping") => json!({}),
                    Some("tools/list") => tools(),
                    Some("tools/call") => {
                        let mut result = channel.call(&msg["params"], &emit);
                        let now = Instant::now();
                        if result["isError"] != true
                            && matches!(msg["params"]["name"].as_str(), Some("inspect" | "open"))
                        {
                            // Writing a grounded explanation for many different
                            // screens takes longer than a single answer. Credit
                            // only confirmed transitions, never failed retries.
                            if msg["params"]["name"] == "open" {
                                if let Some(tab) = result["content"][0]["text"]
                                    .as_str()
                                    .and_then(|text| serde_json::from_str::<Value>(text).ok())
                                    .and_then(|view| view["tab"].as_u64())
                                {
                                    visited.insert(tab);
                                }
                            }
                            let writing = Duration::from_secs(15 * visited.len() as u64);
                            *deadline.lock().unwrap() = (now + idle + writing).min(limit);
                        }
                        if deadline
                            .lock()
                            .unwrap()
                            .saturating_duration_since(now)
                            .as_secs()
                            <= 60
                        {
                            if let Some(parts) = result["content"].as_array_mut() {
                                parts.push(json!({"type":"text","text":
                                    "Inspection budget almost spent. Finish now with the verified part of the route. State what remains unverified."}));
                            }
                        }
                        result
                    }
                    _ => Value::Null,
                };
                if response["result"].is_null() {
                    response.as_object_mut().unwrap().remove("result");
                    response["error"] = json!({"code":-32601,"message":"Method not found"});
                }
                let _ =
                    request.respond(Response::from_string(response.to_string()).with_header(
                        Header::from_bytes("Content-Type", "application/json").unwrap(),
                    ));
            }
        });
        Some(session)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_tour_can_keep_inspecting_issued_views_after_sixteen_calls() {
        use std::{io::Write, net::TcpStream};
        let channel = Channel::default();
        let panel = channel.clone();
        let session = Session::start(channel.clone(), move |event| {
            if event["state"] == "running" {
                assert!(panel.answer(
                    &event["id"],
                    json!({"tab":42,"navigation":"isolated","items":[{"label":"Reports"}]}),
                ));
            }
        })
        .unwrap();
        let url = url::Url::parse(&session.url).unwrap();
        let addr = format!("127.0.0.1:{}", url.port().unwrap());
        let call = |params: Value| {
            let mut stream = TcpStream::connect(&addr).unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let request =
                json!({"jsonrpc":"2.0","id":1,"method":"tools/call","params":params}).to_string();
            write!(stream, "POST {} HTTP/1.1\r\nHost: {addr}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{request}", url.path(), request.len()).unwrap();
            let mut reply = String::new();
            stream.read_to_string(&mut reply).unwrap();
            assert!(reply.contains("Reports"), "{reply}");
            assert!(!reply.contains("Finish now"));
        };
        assert!(!channel.known_view(42));
        *session.deadline.lock().unwrap() = Instant::now() + Duration::from_secs(20);
        call(json!({"name":"open","arguments":{"tab":0,"target":Uuid::new_v4().to_string()}}));
        assert!(session.remaining_seconds() > super::super::PLAN_SECONDS);
        assert!(!Channel::default().known_view(42));
        for _ in 0..20 {
            call(json!({"name":"inspect","arguments":{"tab":42}}));
        }
        call(json!({"name":"open","arguments":{"tab":0,"target":Uuid::new_v4().to_string()}}));
        assert!(session.remaining_seconds() <= super::super::PLAN_SECONDS + 15);
    }

    #[test]
    fn disposable_browser_requires_a_pending_open_with_matching_host_and_one_time_token() {
        let channel = Channel::for_site("Сайт www.example.org");
        assert!(!channel.claim_probe("anything", "www.example.org"));
        let result = channel.call(
            &json!({"name":"open","arguments":{"tab":0,"target":Uuid::new_v4().to_string()}}),
            &|e| {
                let token = e["id"].as_str().unwrap();
                if e["state"] == "running" {
                    assert!(!channel.claim_probe(token, "different.example.org"));
                    assert!(!channel.claim_probe("wrong", "www.example.org"));
                    assert!(channel.claim_probe(token, "www.example.org"));
                    assert!(!channel.claim_probe(token, "www.example.org"));
                    assert!(!channel.claim_replay(token, "path"));
                    channel.arm_replay(token, "path".into());
                    assert!(!channel.claim_replay("wrong", "path"));
                    assert!(!channel.claim_replay(token, "other"));
                    assert!(channel.claim_replay(token, "path"));
                    assert!(!channel.claim_replay(token, "path"));
                    channel.answer(&e["id"], json!({"navigation":"isolated","items":[]}));
                } else {
                    assert_eq!(e["detail"], "Переход в отдельном профиле");
                }
            },
        );
        assert!(result["content"].is_array());
    }
    #[test]
    fn refuses_unbounded_or_unsolicited_browser_operations() {
        let channel = Channel::default();
        for params in [
            json!({"name":"inspect","arguments":{"tab":42}}),
            json!({"name":"inspect","arguments":{"tab":1,"script":"content"}}),
            json!({"name":"open","arguments":{"tab":0,"target":"https://example.org/"}}),
            json!({"name":"open","arguments":{"tab":0,"target":"button"}}),
            json!({"name":"click","arguments":{"x":0,"y":20}}),
            json!({"name":"type","arguments":{"text":"test"}}),
        ] {
            assert_eq!(
                channel.call(&params, &|_| panic!("unexpected operation"))["isError"],
                true
            );
        }
        assert!(channel.command().is_none());
        assert!(!channel.answer(&Value::Null, Value::Null));
    }

    #[test]
    fn commands_are_single_use_and_observations_stay_out_of_activity() {
        let channel = Channel::default();
        let (tx, rx) = mpsc::channel();
        let worker = channel.clone();
        let handle = thread::spawn(move || {
            worker.call(&json!({"name":"inspect","arguments":{"tab":0}}), &|event| {
                tx.send(event).unwrap()
            })
        });
        let start = rx.recv_timeout(Duration::from_secs(2)).unwrap();
        let cmd = channel.command().unwrap();
        assert_eq!(cmd["op"], "inspect");
        assert_eq!(start["kind"], "computer");
        assert_eq!(start["state"], "running");
        assert!(!channel.answer(&json!("old"), json!({})));
        assert!(!Channel::default().answer(&cmd["token"], json!({})));
        assert!(channel.answer(&cmd["token"], json!({"items":[{"label":"private"}]})));
        assert!(!channel.answer(&cmd["token"], json!({})));
        let end = rx.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!(start["id"], end["id"]);
        assert_eq!(end["state"], "done");
        assert!(!end.to_string().contains("private"));
        assert!(handle.join().unwrap().to_string().contains("private"));
        assert!(channel.command().is_none());
    }

    fn trace(params: Value, reply: Option<Value>) -> (Value, Vec<Value>) {
        let channel = Channel::default();
        let events = Mutex::new(Vec::new());
        let result = channel.call_with_timeout(
            &params,
            &|event| {
                if event["state"] == "running" {
                    let cmd = channel.command().unwrap();
                    assert_eq!(cmd["op"], params["name"]);
                    assert_eq!(cmd["token"], event["id"]);
                    if let Some(value) = &reply {
                        assert!(channel.answer(&event["id"], value.clone()));
                    }
                }
                events.lock().unwrap().push(event);
            },
            Duration::ZERO,
        );
        let events = events.into_inner().unwrap();
        assert_eq!(events.len(), 2);
        assert_eq!(events[0]["state"], "running");
        assert_eq!(events[0]["id"], events[1]["id"]);
        assert_eq!(events[0]["kind"], events[1]["kind"]);
        assert_eq!(events[0]["detail"], events[1]["detail"]);
        assert!(!json!(events).to_string().contains("private"));
        assert!(channel.command().is_none());
        assert!(!channel.answer(&events[0]["id"], json!({})));
        (result, events)
    }

    #[test]
    fn screen_context_is_an_attachment_only_and_does_not_consume_the_text_budget() {
        let png = format!("iVBORprivate{}", "A".repeat(50_000));
        for (kind, label) in [
            ("layout", "Расположение элементов"),
            ("masked", "Снимок элементов"),
        ] {
            let (result, events) = trace(
                json!({"name":"inspect","arguments":{"tab":0}}),
                Some(json!({"items":[],"screen":{"kind":kind,"png":png}})),
            );
            assert_eq!(result["content"][0]["text"], r#"{"items":[]}"#);
            assert_eq!(result["content"][1]["text"], label);
            assert_eq!(result["content"][2]["data"], png);
            assert_eq!(events[1]["screen"], label);
        }
        let (result, events) = trace(
            json!({"name":"inspect","arguments":{"tab":0}}),
            Some(json!({"items":[],"screen":{"kind":"unknown","png":png}})),
        );
        assert_eq!(result["content"].as_array().unwrap().len(), 1);
        assert!(events[1].get("screen").is_none());
    }

    #[test]
    fn icon_geometry_is_sent_as_an_image_only_to_the_tool() {
        let (result, events) = trace(
            json!({"name":"inspect","arguments":{"tab":0}}),
            Some(json!({"items":[{"icon":1}],"icons":["iVBORprivate","not an image"]})),
        );
        assert_eq!(result["content"][2]["data"], "iVBORprivate");
        assert_eq!(result["content"].as_array().unwrap().len(), 3);
        assert!(!result["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("private"));
        assert!(!json!(events).to_string().contains("private"));
    }

    #[test]
    fn every_tool_completes_one_trace_without_observations() {
        let target = Uuid::new_v4();
        for (params, reply, kind, label) in [
            (
                json!({"name":"tabs"}),
                json!({"tabs":[{"title":"private"}]}),
                "tabs",
                "Вкладки выбранного сайта",
            ),
            (
                json!({"name":"inspect","arguments":{"tab":31,"offset":1000}}),
                json!({"items":["private"]}),
                "computer",
                "Элементы страницы",
            ),
            (
                json!({"name":"open","arguments":{"tab":0,"target":target.to_string()}}),
                json!({"tab":1,"items":["private"]}),
                "computer",
                "Проверка перехода",
            ),
            (
                json!({"name":"screenshot"}),
                json!({"png":"iVBORprivate"}),
                "screenshot",
                "Видимые элементы страницы",
            ),
        ] {
            let (result, events) = trace(params, Some(reply));
            assert_eq!(events[1]["state"], "done");
            assert_eq!(events[1]["kind"], kind);
            assert_eq!(events[1]["detail"], label);
            assert!(result.to_string().contains("private"));
            assert!(!json!(events).to_string().contains(&target.to_string()));
            assert_eq!(
                result["content"][0]["type"],
                if kind == "screenshot" {
                    "image"
                } else {
                    "text"
                }
            );
        }
    }

    #[test]
    fn typed_failure_traces_never_expose_browser_errors() {
        for (reply, reason) in [
            (None, "timeout"),
            (
                Some(json!({"error":"private","needsAccess":true})),
                "access",
            ),
            (
                Some(json!({"error":"private", "reason":"private"})),
                "unavailable",
            ),
            (Some(json!({"items":"private".repeat(8000)})), "unavailable"),
            (Some(Value::Null), "unavailable"),
        ] {
            let (result, events) = trace(json!({"name":"inspect","arguments":{"tab":0}}), reply);
            assert_eq!(result["isError"], true);
            assert_eq!(events[1]["state"], "failed");
            assert_eq!(events[1]["reason"], reason);
        }
        for reason in [
            "changed",
            "expiredTarget",
            "wrongView",
            "browser",
            "browserUnavailable",
            "browserLaunch",
            "disconnected",
            "timeout",
            "unchanged",
            "image",
        ] {
            let (_, events) = trace(
                json!({"name":"tabs"}),
                Some(json!({"error":"private","reason":reason})),
            );
            assert_eq!(events[1]["reason"], reason);
        }
        for png in ["private".to_owned(), "iVBOR".repeat(150_000)] {
            let (result, events) = trace(json!({"name":"screenshot"}), Some(json!({"png":png})));
            assert_eq!(events[1]["reason"], "image");
            assert!(result["content"][0].get("data").is_none());
        }
    }
}
