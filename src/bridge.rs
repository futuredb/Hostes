#[path = "service.rs"]
mod service;
use serde_json::Value;
use service::{Service, ORIGIN};
use std::{io::Read, thread, time::Duration};
use tiny_http::{Header, Method, Response, Server};

const ENDPOINT: &str = "127.0.0.1:41687";

// A burst of parallel connections can leave tiny_http's last request queued
// behind idle keep-alive readers. For these bounded loopback responses, use
// HTTP/1.0 with Content-Length so browsers release the socket after each reply.
// tiny_http filters Connection on Response::add_header.
pub(crate) fn reply<R: Read>(req: tiny_http::Request, res: Response<R>) {
    let head = req.method() == &Method::Head;
    let mut writer = req.into_writer();
    if res
        .raw_print(&mut writer, tiny_http::HTTPVersion(1, 0), &[], head, None)
        .is_ok()
    {
        let _ = writer.flush();
    }
}

pub fn start() -> bool {
    let Ok(server) = Server::http(ENDPOINT) else {
        return false;
    };
    let service = Service::default();
    let catalog = crate::catalog::Catalog::default();
    thread::spawn(move || loop {
        service.expire();
        let Ok(Some(mut req)) = server.recv_timeout(Duration::from_secs(15)) else {
            continue;
        };
        let matches = |name: &'static str, val: &str| {
            let mut hs = req.headers().iter().filter(|h| h.field.equiv(name));
            hs.next().map(|h| h.value.as_str()) == Some(val) && hs.next().is_none()
        };
        let options = req.method() == &Method::Options;
        const UI: [&str; 6] = [
            ORIGIN,
            "http://localhost:4175",
            "http://127.0.0.1:4175",
            "tauri://localhost",
            "http://tauri.localhost",
            "https://tauri.localhost",
        ];
        let ui = matches!(req.url(), "/clients" | "/tabs" | "/present" | "/setup");
        let speech = matches!(req.url(), "/voice/start" | "/voice/read" | "/voice/stop");
        let origin = if ui || speech {
            UI.iter()
                .copied()
                .find(|o| matches("Origin", o))
                .unwrap_or("")
        } else {
            ORIGIN
        };
        let cap = match req.url() {
            "/answer" | "/observation" => 1_000_000,
            // Bound the loopback payload (including any rasters), not the step count.
            "/present" => 8 * 1024 * 1024,
            _ => 48_000,
        };
        if origin.is_empty()
            || !matches("Origin", origin)
            || !matches("Host", ENDPOINT)
            || !(options
                || req.method() == &Method::Post
                    && matches("Content-Type", "application/json")
                    && req.body_length().is_some_and(|n| n <= cap))
        {
            reply(req, Response::empty(403));
            continue;
        }
        let mut buf = Vec::new();
        if req
            .as_reader()
            .take((cap + 1) as u64)
            .read_to_end(&mut buf)
            .is_err()
            || buf.len() > cap
        {
            reply(req, Response::empty(400));
            continue;
        }
        let hub = catalog.clone();
        let store = service.clone();
        let serve = move || {
            let value = if options {
                String::new()
            } else if ui || matches!(req.url(), "/watch" | "/answer") {
                hub.handle(
                    req.url(),
                    serde_json::from_slice(&buf).unwrap_or(Value::Null),
                )
                .to_string()
            } else {
                store.handle(origin, req.url(), &buf).to_string()
            };
            let mut result = Response::from_string(value);
            for (k, v) in [
                ("Content-Type", "application/json"),
                ("Cache-Control", "no-store"),
                ("Access-Control-Allow-Origin", origin),
                ("Access-Control-Allow-Methods", "POST"),
                ("Access-Control-Allow-Headers", "Content-Type"),
            ] {
                result.add_header(Header::from_bytes(k, v).unwrap());
            }
            reply(req, result);
        };
        thread::spawn(serve);
    });
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parallel_loopback_responses_release_browser_connections() {
        use std::io::{BufRead, BufReader, Write};
        use std::net::TcpStream;

        let server = Server::http(("127.0.0.1", 0)).unwrap();
        let address = server.server_addr().to_ip().unwrap();
        let worker = thread::spawn(move || {
            for req in server.incoming_requests().take(6) {
                reply(req, Response::from_string("test"));
            }
        });
        let mut clients = Vec::new();
        for i in 0..6 {
            let mut stream = TcpStream::connect(address).unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let verb = if i == 0 { "HEAD" } else { "GET" };
            write!(
                stream,
                "{verb} / HTTP/1.1\r\nHost: {address}\r\nConnection: keep-alive\r\n\r\n"
            )
            .unwrap();
            clients.push(thread::spawn(move || {
                let mut reader = BufReader::new(stream);
                let mut headers = String::new();
                while !headers.ends_with("\r\n\r\n") {
                    assert_ne!(reader.read_line(&mut headers).unwrap(), 0);
                }
                assert!(headers.starts_with("HTTP/1.0 200 "));
                assert!(headers.contains("Content-Length: 4\r\n"));
                if verb == "GET" {
                    let mut bytes = [0; 4];
                    reader.read_exact(&mut bytes).unwrap();
                    assert_eq!(bytes, *b"test");
                } else {
                    assert!(reader.buffer().is_empty());
                }
            }));
        }
        for client in clients {
            client.join().unwrap();
        }
        worker.join().unwrap();
    }
}
