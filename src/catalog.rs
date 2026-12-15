// A browser keeps one short-lived waiting request open. Tab metadata only
// crosses loopback on demand. No tabs or URL history are saved to disk.
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        mpsc::{self, Receiver, Sender},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use uuid::Uuid;

type Response = Sender<Value>;
struct Device {
    name: String,
    seen: Instant,
    pipe: Sender<Value>,
    reader: Arc<Mutex<Receiver<Value>>>,
}
#[derive(Default)]
struct Inner {
    devices: HashMap<String, Device>,
    responses: HashMap<String, (String, Response)>,
}
#[derive(Clone, Default)]
pub struct Catalog(Arc<Mutex<Inner>>);
fn id(v: &Value, key: &str) -> Option<String> {
    let s = v[key].as_str()?;
    Uuid::parse_str(s).ok()?;
    Some(s.into())
}
fn unavailable() -> Value {
    json!({"error":"Браузер не ответил. Проверьте подключение Хостес и обновите список."})
}
impl Catalog {
    pub fn handle(&self, path: &str, v: Value) -> Value {
        let mut data = self.0.lock().unwrap();
        data.devices
            .retain(|_, d| d.seen.elapsed() < Duration::from_secs(30));
        if path == "/clients" {
            let mut list = data
                .devices
                .iter()
                .map(|(key, d)| json!({"id":key,"name":d.name}))
                .collect::<Vec<_>>();
            list.sort_by_key(|b| format!("{}{}", b["name"], b["id"]));
            return json!({"browsers":list});
        }
        let Some(device) = id(&v, "device") else {
            return unavailable();
        };
        if path == "/watch" {
            let name = match v["name"].as_str() {
                Some(s) if !s.is_empty() && s.len() < 65 => s.to_string(),
                _ => "Chromium".into(),
            };
            if data.devices.len() >= 32 && !data.devices.contains_key(&device) {
                return unavailable();
            }
            let d = data.devices.entry(device.clone()).or_insert_with(|| {
                let (pipe, rx) = mpsc::channel();
                Device {
                    name: name.clone(),
                    seen: Instant::now(),
                    pipe,
                    reader: Arc::new(Mutex::new(rx)),
                }
            });
            d.name = name;
            d.seen = Instant::now();
            let reader = Arc::clone(&d.reader);
            drop(data);
            let Ok(rx) = reader.try_lock() else {
                return json!({"retry":true});
            };
            let end = Instant::now() + Duration::from_secs(17);
            while let Ok(cmd) = rx.recv_timeout(end.saturating_duration_since(Instant::now())) {
                let active = self
                    .0
                    .lock()
                    .unwrap()
                    .responses
                    .contains_key(cmd["token"].as_str().unwrap_or(""));
                if active {
                    return cmd;
                }
            }
            return json!({"wait":true});
        }
        if path == "/answer" {
            let Some(token) = id(&v, "token") else {
                return unavailable();
            };
            if let Some((owner, tx)) = data.responses.get(&token) {
                if owner == &device {
                    let _ = tx.send(v["value"].clone());
                    return json!({"ok":true});
                }
            }
            return unavailable();
        }
        let Some(d) = data.devices.get(&device) else {
            return unavailable();
        };
        let token = Uuid::new_v4().to_string();
        let cmd = match path {
            "/setup" => json!({"type":"setup","token":token}),
            "/tabs" => json!({"type":"tabs","token":token}),
            "/present" => {
                let (Some(tab), Some(page), Ok(lesson)) = (
                    v["tab"].as_i64(),
                    id(&v, "page"),
                    serde_json::from_value::<crate::planner::Lesson>(v["lesson"].clone()),
                ) else {
                    return unavailable();
                };
                if lesson.steps.is_empty() {
                    return unavailable();
                }
                json!({"type":"present","token":token,"tab":tab,"page":page,"lesson":lesson})
            }
            _ => return unavailable(),
        };
        let (tx, rx) = mpsc::channel();
        if data.responses.len() >= 32 || d.pipe.send(cmd).is_err() {
            return unavailable();
        }
        data.responses.insert(token.clone(), (device, tx));
        drop(data);
        let result = rx
            .recv_timeout(Duration::from_secs(6))
            .unwrap_or_else(|_| unavailable());
        self.0.lock().unwrap().responses.remove(&token);
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn forwards_the_entire_tour_to_the_browser() {
        let hub = Catalog::default();
        let device = Uuid::new_v4().to_string();
        let client = hub.clone();
        let id = device.clone();
        let watch = std::thread::spawn(move || client.handle("/watch", json!({"device":id})));
        for _ in 0..100 {
            if hub.handle("/clients", json!({}))["browsers"][0]["id"] == device {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        let step = json!({"instruction":"Фильтр", "event":"manual", "why":"Отбор",
            "target":"Статус","also":"","check":"","visual":"vector","drawing":[{"shape":"label","points":[60,20],"text":"Статус","tone":"ink","motion":"still"}],"challenge":"relationship"});
        let mut data = json!({"device":device,"tab":5,"page":Uuid::new_v4().to_string(),
            "lesson":{"title":"Экскурсия","question":"","source":"","steps":[]}});
        assert!(hub.handle("/present", data.clone())["error"].is_string());
        data["lesson"]["steps"] = json!(vec![step; 80]);
        let client = hub.clone();
        let sent = std::thread::spawn(move || client.handle("/present", data));
        let command = watch.join().unwrap();
        assert_eq!(command["type"], "present");
        assert_eq!(command["lesson"]["steps"][79]["drawing"][0]["text"], "Статус");
        hub.handle(
            "/answer",
            json!({"device":device,"token":command["token"],"value":"ok"}),
        );
        assert_eq!(sent.join().unwrap(), "ok");
    }
    #[test]
    fn isolates_profiles() {
        let hub = Catalog::default();
        let a = Uuid::new_v4().to_string();
        let b = Uuid::new_v4().to_string();
        let client = hub.clone();
        let tab = a.clone();
        let request =
            std::thread::spawn(move || client.handle("/watch", json!({"device":tab,"name":"Dia"})));
        for _ in 0..100 {
            if hub.handle("/clients", json!({}))["browsers"][0]["name"] == "Dia" {
                break;
            }
            std::thread::sleep(Duration::from_millis(10))
        }
        let client = hub.clone();
        let tab = a.clone();
        let list = std::thread::spawn(move || client.handle("/tabs", json!({"device":tab})));
        let cmd = request.join().unwrap();
        assert_eq!(cmd["type"], "tabs");
        assert!(hub.handle(
            "/answer",
            json!({"device":b,"token":cmd["token"],"value":"bad"})
        )["error"]
            .is_string());
        hub.handle(
            "/answer",
            json!({"device":a,"token":cmd["token"],"value":"ok"}),
        );
        assert_eq!(list.join().unwrap(), "ok");
    }
}
