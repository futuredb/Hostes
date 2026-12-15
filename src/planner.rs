use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::HashSet,
    env,
    fs::{self, File},
    io::{BufRead, BufReader, Write},
    path::PathBuf,
    process::{Command, Stdio},
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, Instant},
};
use wait_timeout::ChildExt;
#[path = "computer.rs"]
pub mod computer;
#[path = "illustrator.rs"]
mod illustrator;
type Result<T> = std::result::Result<T, String>;
const PLAN_SECONDS: u64 = 155;
pub const MAX_PLAN_SECONDS: u64 = 600;
pub const MAX_JOB_SECONDS: u64 = MAX_PLAN_SECONDS + illustrator::BUDGET_SECONDS;
pub const PLAN_TIMEOUT: &str = "Codex не успел ответить. Попробуйте снова.";
const MODELS: &[&str] = &[
    "gpt-6.3-astra",
    "gpt-6.2-sol",
    "gpt-6.2-astra",
    "gpt-6.1-terra",
    "gpt-6.1-sol",
    "gpt-6-astra",
    "gpt-6-sol",
    "gpt-6-luna",
    "gpt-5.6-luna",
];
fn lesson_model() -> String {
    "gpt-6.2-sol".into()
}
fn visual_model() -> String {
    "gpt-6.3-astra".into()
}

#[derive(Deserialize, Serialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
pub struct Request {
    pub goal: String,
    pub app: String,
    #[serde(default, rename = "pageTitle")]
    pub page_title: String,
    #[serde(default, skip_serializing)]
    pub computer: bool,
    #[serde(default, rename = "verifyRoute", skip_serializing_if = "std::ops::Not::not")]
    verify_route: bool,
    #[serde(default = "lesson_model", rename = "lessonModel", skip_serializing)]
    lesson_model: String,
    #[serde(default = "visual_model", rename = "visualModel", skip_serializing)]
    visual_model: String,
    pub labels: Vec<String>,
    pub answer: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    depth: Option<Depth>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    history: Vec<Turn>,
}
// Only the chat supports the interactive scope picker. Older and desktop
// clients omit depth and can still receive ordinary clarification questions.
#[derive(Deserialize, Serialize, Debug, Clone, Copy, PartialEq)]
#[serde(rename_all = "camelCase")]
enum Depth {
    Auto,
    Quick,
    Guided,
    Deep,
    Custom,
}

#[derive(Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
struct Topic {
    target: String,
    question: String,
}

#[derive(Deserialize, Serialize, Debug, Clone)]
#[serde(deny_unknown_fields)]
struct Turn {
    goal: String,
    reply: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    completed: bool,
}
#[derive(Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Lesson {
    pub title: String,
    #[serde(default)]
    pub text: String,
    pub question: String,
    #[serde(
        default,
        rename = "askDepth",
        skip_serializing_if = "std::ops::Not::not"
    )]
    ask_depth: bool,
    #[serde(default, rename = "nextTopics", skip_serializing_if = "Vec::is_empty")]
    next_topics: Vec<Topic>,
    pub source: String,
    pub steps: Vec<Step>,
    #[serde(default, rename = "visualMode", skip_serializing)]
    visual_mode: VisualMode,
    #[serde(
        rename = "visualWarning",
        skip_deserializing,
        skip_serializing_if = "String::is_empty"
    )]
    visual_warning: String,
}
#[derive(Default, Deserialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
enum VisualMode {
    #[default]
    Focused,
    Tour,
    EveryStep,
    TextOnly,
}
#[derive(Deserialize, Serialize, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Component {
    Message,
    Tooltip,
    Dialog,
    Context,
    Intro,
}
#[derive(Deserialize, Serialize, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Challenge {
    Direct,
    Context,
    Gesture,
    Relationship,
    Result,
}
#[derive(Deserialize, Serialize, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Visual {
    None,
    Vector,
    Flow,
}
// Drawing commands live inside a single step. Only the viewer creates DOM nodes.
#[derive(Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Mark {
    shape: String,
    points: Vec<i32>,
    tone: String,
    text: String,
    motion: String,
}
impl Mark {
    fn valid(&self) -> bool {
        let p = &self.points;
        let line = matches!(self.shape.as_str(), "line" | "arrow" | "curve");
        let slide = self.motion == "slide";
        let limit = if self.shape == "contour" { 50 } else { 24 };
        if p.len() > limit
            || p.iter()
                .enumerate()
                .any(|(i, v)| !(0..=if i % 2 == 0 { 288 } else { 118 }).contains(v))
            || !matches!(
                self.tone.as_str(),
                "primary" | "secondary" | "ink" | "muted" | "paper" | "soft" | "tint" | "shade"
            )
            || !matches!(self.motion.as_str(), "still" | "trace" | "appear" | "slide")
            || (self.motion == "trace" && !line)
            || (slide && self.shape != "box")
            || self.text.chars().count() > 32
            || self.text.contains(['<', '>'])
            || self.text.chars().any(char::is_control)
        {
            return false;
        }
        match (self.shape.as_str(), p.as_slice()) {
            ("box", [x, y, w, h, from @ ..]) => {
                *w > 0
                    && *h > 0
                    && x + w <= 288
                    && y + h <= 118
                    && if slide {
                        from.len() == 2 && from[0] + w <= 288 && from[1] + h <= 118
                    } else {
                        from.is_empty()
                    }
            }
            ("disc", [x, y, r]) => *r > 0 && x >= r && y >= r && x + r <= 288 && y + r <= 118,
            ("round", [x, y, w, h, r]) => {
                *w > 0 && *h > 0 && x + w <= 288 && y + h <= 118 && *r <= 59
            }
            ("oval", [x, y, rx, ry]) => {
                *rx > 0 && *ry > 0 && x >= rx && y >= ry && x + rx <= 288 && y + ry <= 118
            }
            ("ring", [x, y, r, width]) => {
                *width > 0 && width < r && x >= r && y >= r && x + r <= 288 && y + r <= 118
            }
            ("band", [.., width]) => matches!(p.len(), 5 | 9) && (1..=24).contains(width),
            ("contour", _) => p.len() >= 8 && (p.len() - 2) % 6 == 0,
            ("label", [_, _]) => !self.text.trim().is_empty(),
            ("line" | "arrow", _) => p.len() >= 4 && p.len() % 2 == 0,
            ("area", _) => p.len() >= 6 && p.len() % 2 == 0,
            ("curve", _) => p.len() == 8,
            _ => false,
        }
    }
}
#[derive(Deserialize, Serialize, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Highlight {
    None,
    Outline,
    Spotlight,
}
// Attached by the illustration provider after planning. Never part of the model schema.
#[derive(Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Illustration {
    id: String,
    alt: String,
    src: String,
}
#[derive(Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Step {
    #[serde(
        rename = "browserTab",
        default,
        skip_serializing_if = "Option::is_none"
    )]
    pub browser_tab: Option<u8>,
    pub instruction: String,
    pub why: String,
    pub target: String,
    pub also: String,
    #[serde(
        default,
        rename = "relatedTargets",
        skip_serializing_if = "Vec::is_empty"
    )]
    pub related_targets: Vec<String>,
    pub event: String,
    pub check: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub component: Option<Component>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub highlight: Option<Highlight>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub challenge: Option<Challenge>,
    #[serde(default)]
    pub details: String,
    #[serde(default, rename = "keyScreen", skip_serializing)]
    key_screen: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub visual: Option<Visual>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub drawing: Vec<Mark>,
    #[serde(default, rename = "imageBrief")]
    pub image_brief: String,
    #[serde(default, rename = "imageLabels", skip_serializing)]
    image_labels: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<Illustration>,
}
pub fn public_doc(s: &str) -> bool {
    if s.len() > 1400 || s.chars().any(char::is_whitespace) {
        return false;
    }
    let Ok(url) = url::Url::parse(s) else {
        return false;
    };
    let Some(h) = url.domain() else { return false };
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.query().is_none()
        && url.port().is_none()
        && h.contains('.')
        && !h.ends_with('.')
        && ![
            ".local",
            ".localhost",
            ".internal",
            ".lan",
            ".home",
            ".test",
        ]
        .iter()
        .any(|suffix| h.ends_with(suffix))
}
impl Request {
    pub fn validate(&self) -> Result<()> {
        if !MODELS.contains(&self.lesson_model.as_str())
            || !MODELS.contains(&self.visual_model.as_str())
        {
            return Err("Выберите доступную модель в настройках Хостес.".into());
        }
        if self.app.trim().is_empty()
            || self.goal.trim().is_empty()
            || self.goal.chars().count() > 550
            || self.app.chars().count() > 255
            || self.page_title.chars().count() > 145
            || self.page_title.chars().any(char::is_control)
            || self.answer.chars().count() > 800
            || self.history.len() > 3
            || self
                .history
                .iter()
                .any(|t| t.goal.chars().count() > 300 || t.reply.chars().count() > 520)
            || self.labels.len() > 90
            || self.labels.iter().any(|x| x.chars().count() > 100)
        {
            return Err("Сократите вопрос или список элементов.".into());
        }
        Ok(())
    }
}

pub(crate) fn cli() -> Command {
    let mut paths: Vec<PathBuf> = vec![];
    #[cfg(target_os = "macos")]
    for name in ["ChatGPT", "Codex"] {
        paths.push(format!("/Applications/{name}.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex").into());
    }
    if let Some(home) = env::var_os("HOME") {
        paths.push(PathBuf::from(home).join(".local/bin/codex"));
    }
    #[cfg(unix)]
    for p in ["/opt/homebrew/bin/codex", "/usr/local/bin/codex"] {
        paths.push(p.into())
    }
    let mut c = Command::new(
        paths
            .into_iter()
            .find(|p| p.is_file())
            .unwrap_or_else(|| "codex".into()),
    );
    for (k, _) in env::vars_os() {
        let key = k.to_string_lossy();
        if (key.starts_with("CODEX_") && key != "CODEX_HOME") || key.starts_with("OPENAI_") {
            c.env_remove(k);
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x08000000);
    }
    c
}
// Distinguish a missing executable from an account without ChatGPT login.
// Never return CLI output, paths or credentials to the browser.
fn check_cli(mut command: Command) -> &'static str {
    let mut child = match command
        .args(["login", "status"])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
    {
        Ok(child) => child,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return "missing",
        Err(_) => return "error",
    };
    if !matches!(child.wait_timeout(Duration::from_secs(6)), Ok(Some(_))) {
        let _ = child.kill();
        let _ = child.wait();
        return "error";
    }
    let Ok(output) = child.wait_with_output() else {
        return "error";
    };
    let text = String::from_utf8_lossy(&[output.stderr, output.stdout].concat()).to_lowercase();
    if output.status.success() && text.contains("chatgpt") {
        "ready"
    } else if output.status.success()
        || text.contains("not logged in")
        || text.contains("not signed in")
    {
        "login"
    } else {
        "error"
    }
}

pub fn cli_status() -> &'static str {
    check_cli(cli())
}

pub fn signed_in() -> bool {
    cli_status() == "ready"
}
// Only public tool metadata crosses the bridge. Never forward a CLI line, a
// search query, reasoning, a snippet or the model's structured answer here.
fn read_events(log: impl BufRead, mut emit: impl FnMut(Value)) -> HashSet<String> {
    let mut pages = HashSet::new();
    for (n, line) in log.lines().map_while(|l| l.ok()).enumerate() {
        let Ok(row) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        let item = &row["item"];
        if item["type"] != "web_search" {
            continue;
        }
        let mut state = match row["type"].as_str() {
            Some("item.started" | "item.updated") => "running",
            Some("item.completed") if item["status"] == "failed" => "failed",
            Some("item.completed") => "done",
            _ => continue,
        };
        let kind = match item["action"]["type"].as_str() {
            Some("open_page") => "open",
            Some("find_in_page") => "find",
            _ => "search",
        };
        let id = item["id"].as_str().filter(|s| {
            !s.is_empty()
                && s.len() <= 96
                && s.bytes()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
        });
        if id.is_none() && state == "running" {
            continue;
        }
        let mut host = None;
        let results = item["results"].as_array();
        if state == "done" && kind != "search" {
            for result in results.into_iter().flatten() {
                if let (Some(url), Some(snippet)) =
                    (result["url"].as_str(), result["snippet"].as_str())
                {
                    let s = snippet.trim().to_lowercase();
                    if public_doc(url)
                        && !s.is_empty()
                        && ![
                            "failed to",
                            "error fetching",
                            "could not open",
                            "blocked by",
                            "not safe to open",
                            "not found",
                            "access denied",
                        ]
                        .iter()
                        .any(|x| s.contains(x))
                    {
                        pages.insert(url.to_owned());
                        host = url::Url::parse(url)
                            .ok()
                            .and_then(|u| u.domain().map(str::to_owned));
                    }
                }
            }
            if host.is_none() && results.is_some() {
                state = "failed";
            }
        }
        emit(json!({
            "id": id.map(str::to_owned).unwrap_or_else(|| format!("line-{n}")),
            "kind": kind, "state": state, "detail": host.unwrap_or_default()
        }));
    }
    pages
}
fn verify(mut l: Lesson, pages: &HashSet<String>) -> Result<Lesson> {
    if !pages.contains(&l.source) {
        l.source.clear()
    }
    l.text = l.text.trim().chars().take(1200).collect();
    l.question = l.question.trim().chars().take(300).collect();
    if !l.text.is_empty() {
        l.question.clear();
        l.ask_depth = false;
        l.next_topics.clear();
        l.steps.clear();
        return Ok(l);
    }
    if l.ask_depth || !l.question.is_empty() {
        l.next_topics.clear();
        l.steps.clear();
        return Ok(l);
    }
    let mut topics = HashSet::new();
    l.next_topics.retain_mut(|topic| {
        topic.target = topic.target.trim().to_owned();
        topic.question = topic.question.trim().to_owned();
        let valid = |s: &str, limit| {
            !s.is_empty()
                && s.chars().count() <= limit
                && !s.chars().any(char::is_control)
                && !s.contains(['<', '>', '@'])
                && !s.contains("://")
        };
        valid(&topic.target, 85)
            && valid(&topic.question, 105)
            && topics.insert(topic.target.to_lowercase())
    });
    l.next_topics.truncate(3);
    let mut drawings = HashSet::new();
    for step in &mut l.steps {
        step.image = None;
        if step.event != "manual" || step.target.trim().is_empty() || !step.check.is_empty() {
            step.related_targets.clear();
        } else if !step.related_targets.is_empty() {
            let mut seen = HashSet::from([step.target.trim().to_lowercase()]);
            step.related_targets.retain_mut(|name| {
                *name = name.trim().to_owned();
                !name.is_empty() && seen.insert(name.to_lowercase())
            });
            if step.related_targets.len() > 3
                || step
                    .related_targets
                    .iter()
                    .any(|s| s.chars().count() > 100 || s.chars().any(char::is_control))
            {
                // Never keep just the first part of a group.
                step.target.clear();
                step.related_targets.clear();
            }
            step.also.clear();
        }
        step.details = step.details.trim().chars().take(3200).collect();
        step.image_brief = step.image_brief.trim().chars().take(240).collect();
        if matches!(step.challenge, Some(Challenge::Direct | Challenge::Context)) {
            step.visual = Some(Visual::None);
            step.image_brief.clear();
        }
        if !matches!(step.visual, Some(Visual::Vector)) {
            step.drawing.clear();
        } else if step.drawing.is_empty()
            || step.drawing.len() > 40
            || !step.drawing.iter().all(Mark::valid)
            || !drawings.insert(json!(step.drawing).to_string())
        {
            step.drawing.clear();
            step.visual = Some(Visual::None);
        }
    }
    if l.steps.is_empty()
        || l.steps.iter().any(|s| {
            s.instruction.trim().is_empty()
                || s.instruction.chars().count() > 240
                || s.why.chars().count() > 400
                || !matches!(
                    s.event.as_str(),
                    "click" | "hover" | "scroll" | "arrowDown" | "change" | "focus" | "manual"
                )
                || [&s.target, &s.also, &s.check]
                    .iter()
                    .any(|v| v.chars().count() > 100)
        })
    {
        return Err("Не удалось проверить шаги урока. Попробуйте ещё раз.".into());
    }
    Ok(l)
}
pub fn plan(req: Request) -> Result<Lesson> {
    plan_with_activity(req, None, &AtomicBool::new(false), |_| {})
}
pub fn plan_with_activity(
    req: Request,
    channel: Option<computer::Channel>,
    cancelled: &AtomicBool,
    emit: impl Fn(Value) + Clone + Send + 'static,
) -> Result<Lesson> {
    req.validate()?;
    match cli_status() {
        "ready" => {}
        "missing" => return Err("Установите Codex CLI и повторите запрос.".into()),
        "login" => return Err("Выполните codex login и войдите через ChatGPT.".into()),
        _ => return Err("Не удалось проверить Codex CLI. Выполните codex login status.".into()),
    }
    let session = channel.and_then(|c| computer::Session::start(c, emit.clone()));
    let access = if session.is_some() {
        include_str!("computer.txt")
    } else {
        "Интерфейс недоступен. Не утверждай, что проверил его."
    };
    let mut cmd = generation_command(&req.lesson_model);
    cmd.args([
        "-c",
        r#"web_search="live""#,
        "-c",
        r#"model_reasoning_effort="low""#,
    ]);
    if let Some(s) = &session {
        cmd.arg("-c")
            .arg(format!(r#"mcp_servers.hostess.url="{}""#, s.url))
            .args([
                "-c",
                r#"mcp_servers.hostess.tools.open.approval_mode="approve""#,
            ]);
    }
    let started = Instant::now();
    let (mut lesson, pages): (Lesson, _) = generate(
        cmd,
        include_str!("lesson.json"),
        &format!("{}\n{}\n{}", include_str!("prompt.txt"), access, json!(req)),
        cancelled,
        emit.clone(),
        || match &session {
            Some(s) => s.remaining_seconds() > 0,
            None => started.elapsed().as_secs() < PLAN_SECONDS,
        },
    )?;
    drop(session);
    if req.depth != Some(Depth::Auto) || !req.answer.is_empty() {
        lesson.ask_depth = false;
    }
    if req.depth.is_none() {
        lesson.next_topics.clear();
    }
    let targets = illustrator::select(&mut lesson);
    let mut lesson = verify(lesson, &pages)?;
    if !lesson.steps.is_empty() && !targets.is_empty() {
        illustrator::render(&mut lesson, &targets, &req.visual_model, cancelled, emit)?;
    }
    Ok(lesson)
}

fn generation_command(model: &str) -> Command {
    let mut cmd = cli();
    cmd.args([
        "exec",
        "--model",
        model,
        "--ephemeral",
        "--ignore-user-config",
        "--sandbox",
        "read-only",
        "--skip-git-repo-check",
    ]);
    for flag in [
        "shell_tool",
        "unified_exec",
        "plugins",
        "apps",
        "computer_use",
        "hooks",
        "memories",
        "multi_agent",
    ] {
        cmd.args(["--disable", flag]);
    }
    cmd
}

fn generate<T: serde::de::DeserializeOwned>(
    mut cmd: Command,
    schema_json: &str,
    prompt: &str,
    cancelled: &AtomicBool,
    emit: impl Fn(Value) + Send + 'static,
    has_time: impl Fn() -> bool,
) -> Result<(T, HashSet<String>)> {
    let err = |_: std::io::Error| "Не удалось запустить Codex. Проверьте установку CLI.".to_owned();
    let dir = tempfile::Builder::new()
        .prefix("hostess-")
        .tempdir()
        .map_err(err)?;
    let schema = dir.path().join("schema.json");
    let output = dir.path().join("answer.json");
    fs::write(&schema, schema_json).map_err(err)?;
    if cancelled.load(Ordering::Acquire) {
        return Err("Запрос остановлен.".into());
    }
    let mut child = cmd
        .current_dir(dir.path())
        .arg("--output-schema")
        .arg(&schema)
        .args(["--json", "-o"])
        .arg(&output)
        .arg("-")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(err)?;
    let stream = child.stdout.take().expect("piped Codex stdout");
    let reader = std::thread::spawn(move || read_events(BufReader::new(stream), emit));
    if let Some(mut input) = child.stdin.take() {
        let _ = writeln!(input, "{prompt}");
    }
    loop {
        match child.wait_timeout(Duration::from_millis(200)) {
            Ok(Some(status)) if status.success() => break,
            Ok(Some(_)) => {
                return Err(
                    "Codex не вернул урок. Проверьте сеть, версию CLI и лимит подписки.".into(),
                )
            }
            Ok(None) if !cancelled.load(Ordering::Acquire) && has_time() => continue,
            _ => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(if cancelled.load(Ordering::Acquire) {
                    "Запрос остановлен."
                } else {
                    PLAN_TIMEOUT
                }
                .into());
            }
        }
    }
    let lesson = serde_json::from_reader(File::open(output).map_err(err)?)
        .map_err(|_| "Не удалось прочитать ответ Codex.")?;
    let pages = reader
        .join()
        .map_err(|_| "Не удалось прочитать события Codex.")?;
    Ok((lesson, pages))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[cfg(unix)]
    #[test]
    fn startup_distinguishes_missing_cli_login_and_failures() {
        assert_eq!(check_cli(Command::new("/no/such/codex")), "missing");
        for (script, expected) in [
            ("echo Logged in using ChatGPT >&2", "ready"),
            ("echo Not logged in >&2; exit 1", "login"),
            ("echo Logged in using an API key", "login"),
            ("echo invalid configuration >&2; exit 1", "error"),
        ] {
            let mut command = Command::new("/bin/sh");
            command.args(["-c", script]);
            assert_eq!(check_cli(command), expected);
        }
    }

    #[test]
    fn learning_options_are_typed_and_limited_to_lesson_responses() {
        let mut input = json!({"app":"Маяк","goal":"Познакомь с Traces","answer":"","labels":[],
            "history":[{"goal":"Обзор", "reply":"Список запросов", "completed":true}]});
        for depth in ["auto", "quick", "guided", "deep", "custom"] {
            input["depth"] = json!(depth);
            let request: Request = serde_json::from_value(input.clone()).unwrap();
            assert_eq!(json!(request)["depth"], depth);
            assert_eq!(json!(request)["history"][0]["completed"], true);
        }
        input["depth"] = json!("other");
        assert!(serde_json::from_value::<Request>(input).is_err());

        let mut data = json!({"title":"Трассировка", "question":"", "source":"",
            "steps":[{"instruction":"Список запросов", "why":"", "event":"manual",
                "target":"Traces", "also":"", "check":""}],
            "nextTopics":[{"target":" Logs ", "question":"Как найти ошибку?"},
                {"target":"logs", "question":"Повтор"},
                {"target":"Адрес", "question":"https://example.com"},
                {"target":"Metrics", "question":"Как сравнить время ответа?"}]});
        let checked = |v: &Value| {
            json!(verify(serde_json::from_value(v.clone()).unwrap(), &HashSet::new()).unwrap())
        };
        let result = checked(&data);
        assert_eq!(result["nextTopics"].as_array().unwrap().len(), 2);
        assert_eq!(result["nextTopics"][0]["target"], "Logs");
        data["askDepth"] = json!(true);
        let result = checked(&data);
        assert_eq!(result["steps"], json!([]));
        assert!(result.get("nextTopics").is_none());
        data["text"] = json!("Короткий ответ");
        let result = checked(&data);
        assert!(result.get("askDepth").is_none() && result.get("nextTopics").is_none());
    }
    #[test]
    fn model_routing_is_local_allowlisted_and_independent() {
        let mut input = json!({"app":"Бюро","goal":"Экскурсия","answer":"","labels":[]});
        let defaults: Request = serde_json::from_value(input.clone()).unwrap();
        assert_eq!(defaults.lesson_model, "gpt-6.2-sol");
        assert_eq!(defaults.visual_model, "gpt-6.3-astra");
        input["lessonModel"] = json!("gpt-6.1-sol");
        input["visualModel"] = json!("gpt-6.2-astra");
        let req: Request = serde_json::from_value(input.clone()).unwrap();
        assert!(req.validate().is_ok());
        for key in ["lessonModel", "visualModel"] {
            assert!(json!(req).get(key).is_none());
            let mut bad = input.clone();
            bad[key] = json!("--profile");
            assert!(serde_json::from_value::<Request>(bad)
                .unwrap()
                .validate()
                .is_err());
        }
        for id in [&req.lesson_model, &req.visual_model] {
            let cmd = generation_command(id);
            let mut args = cmd.get_args().skip_while(|s| *s != "--model");
            assert_eq!(args.nth(1), Some(std::ffi::OsStr::new(id)));
        }
    }
    #[test]
    fn selected_title_survives_serialization_without_control_permissions() {
        let mut data = json!({"app":"Сайт localhost","goal":"Что это?", "answer":"",
            "labels":[], "pageTitle":"Flows | Kestra", "computer":true});
        let req: Request = serde_json::from_value(data.clone()).unwrap();
        assert!(req.validate().is_ok() && req.computer);
        assert_eq!(json!(req)["pageTitle"], "Flows | Kestra");
        assert!(json!(req).get("computer").is_none());
        data["pageTitle"] = json!("З".repeat(146));
        assert!(serde_json::from_value::<Request>(data)
            .unwrap()
            .validate()
            .is_err());
    }
    #[test]
    fn direct_answer_needs_no_lesson_or_clarification() {
        let lesson: Lesson = serde_json::from_value(json!({
            "title":"", "text":"  Короткий ответ.  ", "source":"", "question":"Повторите?", "steps":[]
        })).unwrap();
        let result = verify(lesson, &HashSet::new()).unwrap();
        assert_eq!(result.text, "Короткий ответ.");
        assert!(result.question.is_empty() && result.steps.is_empty());
        let empty: Lesson = serde_json::from_value(json!({
            "title":"", "source":"", "question":" ", "steps":[]
        }))
        .unwrap();
        assert!(verify(empty, &HashSet::new()).is_err());
    }
    #[test]
    fn an_explanation_can_cover_neighbours_but_actions_only_have_one_target() {
        let mut step = json!({"instruction":"Охват запросов","why":"","event":"manual",
            "target":"All environments","also":"Все окружения","check":"",
            "relatedTargets":["Past 30 days"," all environments ", "Past 30 days"]});
        let read = |s: &Value| {
            let data = json!({"title":"Обзор","question":"","source":"","steps":[s]});
            verify(serde_json::from_value(data).unwrap(), &HashSet::new())
                .unwrap()
                .steps
                .remove(0)
        };
        let group = read(&step);
        assert_eq!(group.related_targets, ["Past 30 days"]);
        assert!(group.also.is_empty());
        step["event"] = json!("click");
        assert!(read(&step).related_targets.is_empty());
        assert_eq!(read(&step).also, "Все окружения");
        step["event"] = json!("manual");
        step["relatedTargets"] = json!(["A", "B", "C", "D"]);
        assert!(read(&step).target.is_empty());
    }
    #[test]
    fn vector_shapes_use_bounded_numeric_geometry() {
        let valid = |shape, points: Value| {
            let m: Mark = serde_json::from_value(json!({"shape":shape,"points":points,
                "tone":"tint","motion":"still","text":""}))
            .unwrap();
            m.valid()
        };
        assert!(valid("contour", json!(vec![30; 50])));
        assert!(valid("band", json!([20, 20, 80, 70, 5])));
        assert!(valid("ring", json!([56, 50, 23, 4])));
        assert!(valid("oval", json!([140, 59, 80, 42])));
        assert!(valid("round", json!([5, 6, 40, 45, 6])));
        assert!(!valid("contour", json!(vec![30; 48])));
        assert!(!valid("band", json!([20, 20, 80, 70, 25])));
        assert!(!valid("ring", json!([56, 50, 23, 23])));
        assert!(!valid("oval", json!([140, 59, 80, 60])));
        assert!(!valid("round", json!([280, 6, 40, 45, 6])));
    }
    #[test]
    fn tour_length_follows_content_and_the_last_step_is_still_checked() {
        let steps = (0..150).map(|i| json!({
            "instruction": format!("Раздел {i}"), "why":"Пример", "event":"manual",
            "target":"Поток", "also":"", "check":"", "visual":"flow", "challenge":"relationship"
        })).collect::<Vec<_>>();
        let mut data = json!({"title":"Экскурсия","question":"","source":"","steps":steps});
        let read = |v: Value| verify(serde_json::from_value(v).unwrap(), &HashSet::new());
        let result = read(data.clone()).unwrap();
        assert_eq!(result.steps.len(), 150);
        assert_eq!(result.steps[149].instruction, "Раздел 149");
        assert!(matches!(result.steps[149].visual, Some(Visual::Flow)));
        data["steps"][149]["event"] = json!("submit");
        assert!(read(data).is_err());
    }
    #[test]
    fn step_schema_and_illustration_boundary() {
        let mut step = json!({
            "instruction":"Откройте меню", "why":"Здесь находятся настройки.",
            "target":"Меню", "event":"click", "check":"", "also":""
        });
        assert!(serde_json::from_value::<Step>(step.clone()).is_ok());
        for key in [
            "style",
            "primary",
            "secondary",
            "animation",
            "html",
            "selector",
            "svg",
        ] {
            let mut injected = step.clone();
            injected[key] = json!("custom");
            assert!(serde_json::from_value::<Step>(injected).is_err());
        }
        step["component"] = json!("custom");
        assert!(serde_json::from_value::<Step>(step.clone()).is_err());
        let schema: Value = serde_json::from_str(include_str!("lesson.json")).unwrap();
        let props = &schema["properties"]["steps"]["items"]["properties"];
        assert!(props.get("image").is_none());
        assert!(props.get("drawing").is_none());
        assert_eq!(props["keyScreen"]["type"], "boolean");
        let art: Value = serde_json::from_str(include_str!("illustrations.json")).unwrap();
        let outputs = &art["properties"]["illustrations"]["items"]["properties"];
        assert_eq!(outputs["drawing"]["maxItems"], 40);
        assert_eq!(outputs.as_object().unwrap().len(), 3);
        for field in ["component", "highlight", "challenge", "visual"] {
            for value in props[field]["enum"].as_array().unwrap() {
                step[field] = value.clone();
                assert!(serde_json::from_value::<Step>(step.clone()).is_ok());
            }
        }
        step["imageBrief"] = json!("схема ".repeat(90));
        step["image"] =
            json!({"id":"fixture", "alt":"Подсказка", "src":"data:image/png;base64,AA=="});
        let lesson: Lesson = serde_json::from_value(json!({
            "title":"Настройки", "text":"", "source":"", "question":"", "steps":[step]
        }))
        .unwrap();
        assert_eq!(json!(lesson)["steps"][0]["image"]["id"], "fixture");
        let result = verify(lesson, &HashSet::new()).unwrap();
        assert!(result.steps[0].image.is_none());
        assert_eq!(result.steps[0].image_brief.chars().count(), 240);
    }
    #[test]
    fn drawings_are_validated_and_deduplicated_only_within_a_single_lesson() {
        let step = json!({
            "instruction":"Пример", "why":"Результат", "event":"manual",
            "target":"", "also":"", "check":"", "challenge":"result","visual":"vector",
            "drawing":[{"shape":"disc","points":[30,30,12],"text":"1","tone":"ink","motion":"still"}]
        });
        let mut invalid = step.clone();
        invalid["drawing"][0]["points"] = json!([30, 190, 12]);
        let lesson = json!({"title":"Тест","question":"","source":"","steps":[step,step,invalid]});
        for _ in 0..2 {
            let result = verify(
                serde_json::from_value(lesson.clone()).unwrap(),
                &HashSet::new(),
            )
            .unwrap();
            assert_eq!(result.steps[0].drawing.len(), 1);
            for step in &result.steps[1..] {
                assert!(step.drawing.is_empty());
                assert!(matches!(step.visual, Some(Visual::None)));
            }
        }
    }
    #[test]
    fn lesson_keeps_explanations_and_skips_unneeded_visuals() {
        let step = json!({
            "instruction":"Пример", "why":"Результат", "event":"manual",
            "target":"", "also":"", "check":"", "imageBrief":"Нарисовать схему",
            "challenge":"direct", "visual":"vector",
            "drawing":[{"shape":"label","points":[38,14],"text":"Результат","tone":"ink","motion":"still"}]
        });
        let mut intro = step.clone();
        intro["component"] = json!("intro");
        intro["challenge"] = json!("context");
        intro["details"] = json!("Я".repeat(3300));
        let mut complex = step.clone();
        complex["challenge"] = json!("result");
        let lesson: Lesson = serde_json::from_value(json!({
            "title":"Тест", "question":"", "source":"", "steps":[intro, step, complex]
        }))
        .unwrap();
        let result = verify(lesson, &HashSet::new()).unwrap();
        assert_eq!(result.steps[0].details.chars().count(), 3200);
        for s in &result.steps[..2] {
            assert!(s.image_brief.is_empty());
            assert!(matches!(s.visual, Some(Visual::None)));
        }
        assert!(matches!(result.steps[2].visual, Some(Visual::Vector)));
        assert_eq!(result.steps[2].drawing.len(), 1);
        assert!(result.steps[0].drawing.is_empty() && result.steps[1].drawing.is_empty());
    }
    #[test]
    fn docs() {
        for url in [
            "https://localhost",
            "https://test.local/page",
            "https://x:y@site.org",
            "https://example.org/?secret=1",
            "file:///test",
            "https://[::1]",
            "https://127.0.0.1/",
        ] {
            assert!(!public_doc(url))
        }
        assert!(public_doc("https://example.org/doc#steps"))
    }
    #[test]
    fn evidence() {
        let links = |log: &[u8]| read_events(log, |_| {});
        let trace = r#"{"type":"item.completed","item":{"type":"web_search","action":{"type":"open_page"},"results":[{"url":"https://example.org/test","snippet":"Total lines: 80"}]}}"#;
        assert!(links(trace.as_bytes()).contains("https://example.org/test"));
        assert!(links(trace.replace("open_page", "search").as_bytes()).is_empty());
        assert!(links(trace.replace("Total lines", "Failed to").as_bytes()).is_empty());
    }
    #[test]
    fn public_activity_is_scoped_and_redacted() {
        let input = r#"{"type":"item.started","item":{"id":"item_1","type":"web_search","query":"secret"}}
{"type":"item.completed","item":{"id":"item_1","type":"web_search","action":{"type":"open_page"},"results":[{"url":"https://example.org/secret","snippet":"secret"}]}}
{"type":"item.completed","item":{"id":"item_2","type":"web_search","action":{"type":"find_in_page"},"results":[{"url":"https://example.org/?secret","snippet":"access denied"}]}}
{"type":"item.completed","item":{"id":"item_3","type":"reasoning","text":"secret"}}
{"type":"item.completed","item":{"id":"item_4","type":"agent_message","text":"secret"}}"#;
        let mut activity = Vec::new();
        let pages = read_events(input.as_bytes(), |e| activity.push(e));
        assert_eq!(activity.len(), 3);
        assert_eq!(activity[0]["id"], activity[1]["id"]);
        assert_eq!(activity[0]["state"], "running");
        assert_eq!(activity[1]["detail"], "example.org");
        assert_eq!(activity[2]["state"], "failed");
        assert!(!json!(activity).to_string().contains("secret"));
        assert!(pages.contains("https://example.org/secret"));
    }

    #[test]
    fn web_trace_stream_handles_updates_failed_results_and_malformed_lines() {
        let mut log = String::from("invalid\nnull\n");
        for (kind, id, action, status, results) in [
            ("started", "a", "search", "", Value::Null),
            ("updated", "a", "search", "", Value::Null),
            (
                "completed",
                "a",
                "search",
                "completed",
                json!([{"url":"https://example.org/q","snippet":"private"}]),
            ),
            (
                "completed",
                "b",
                "open_page",
                "failed",
                json!([{"url":"https://example.org/b","snippet":"private"}]),
            ),
            (
                "completed",
                "c",
                "find_in_page",
                "",
                json!([{"url":"https://example.org/help","snippet":"private"}]),
            ),
            ("completed", "d", "open_page", "", json!([])),
            (
                "completed",
                "e",
                "open_page",
                "",
                json!([{"url":"https://example.org/e","snippet":"  "}]),
            ),
            ("started", "bad private", "search", "", Value::Null),
            ("completed", "bad private", "search", "", Value::Null),
            ("ignored", "f", "search", "", Value::Null),
        ] {
            log += &json!({"type":format!("item.{kind}"), "item":{"type":"web_search", "id":id,
                "query":"private", "status":status, "action":{"type":action},"results":results}})
            .to_string();
            log.push('\n');
        }
        let mut events = Vec::new();
        let pages = read_events(log.as_bytes(), |e| events.push(e));
        assert_eq!(pages, HashSet::from(["https://example.org/help".into()]));
        assert_eq!(
            events
                .iter()
                .map(|v| (v["kind"].as_str().unwrap(), v["state"].as_str().unwrap()))
                .collect::<Vec<_>>(),
            [
                ("search", "running"),
                ("search", "running"),
                ("search", "done"),
                ("open", "failed"),
                ("find", "done"),
                ("open", "failed"),
                ("open", "failed"),
                ("search", "done")
            ]
        );
        assert_eq!(events[4]["detail"], "example.org");
        assert!(!json!(events).to_string().contains("private"));
    }

    #[test]
    fn request_limits_and_answer_priorities() {
        let input = json!({"app":"Сайт localhost","goal":"Покажи меню","labels":[],"answer":""});
        for (field, value) in [
            ("goal", json!(" ")),
            ("goal", json!("я".repeat(551))),
            ("app", json!("x".repeat(256))),
            ("pageTitle", json!("a\nb")),
            ("answer", json!("x".repeat(801))),
            ("labels", json!(vec!["ok"; 91])),
            ("labels", json!(["a".repeat(101)])),
        ] {
            let mut data = input.clone();
            data[field] = value;
            assert!(
                serde_json::from_value::<Request>(data)
                    .unwrap()
                    .validate()
                    .is_err(),
                "{field}"
            );
        }
        let data = json!({"title":"", "question":" Подробно? ","source":"https://example.org/help",
            "steps":[{"instruction":"Шаг","why":"","event":"manual","target":"","also":"","check":""}]});
        let result = verify(
            serde_json::from_value(data.clone()).unwrap(),
            &HashSet::new(),
        )
        .unwrap();
        assert_eq!(result.question, "Подробно?");
        assert!(result.steps.is_empty() && result.source.is_empty());
        let mut direct = data;
        direct["text"] = json!("я".repeat(1300));
        let result = verify(
            serde_json::from_value(direct).unwrap(),
            &HashSet::from(["https://example.org/help".into()]),
        )
        .unwrap();
        assert_eq!(result.source, "https://example.org/help");
        assert_eq!(result.text.chars().count(), 1200);
        assert!(result.question.is_empty() && result.steps.is_empty());
    }
}
