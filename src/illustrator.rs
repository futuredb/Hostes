// The planner can select a step and describe its meaning. Only a second,
// tool-free invocation may supply drawing commands for that step.
use super::*;

pub(super) const BUDGET_SECONDS: u64 = 240;
const BATCH: usize = 5;
const PARALLEL_BATCHES: usize = 3;

pub(super) fn select(lesson: &mut Lesson) -> Vec<usize> {
    let mode = &lesson.visual_mode;
    let steps = &mut lesson.steps;
    for step in steps.iter_mut() {
        step.drawing.clear();
        if *mode == VisualMode::TextOnly {
            step.key_screen = false;
            step.visual = Some(Visual::None);
            step.image_brief.clear();
            continue;
        }
        // An observed workflow is drawn from exact edges by the browser.
        if matches!(step.visual, Some(Visual::Flow)) {
            step.challenge = Some(Challenge::Relationship);
            continue;
        }
        if *mode == VisualMode::EveryStep
            || step.key_screen
            || matches!(
                step.challenge,
                Some(Challenge::Relationship | Challenge::Gesture | Challenge::Result)
            )
        {
            step.visual = Some(Visual::Vector);
        } else {
            step.visual = Some(Visual::None);
        }
    }
    if *mode == VisualMode::Tour {
        // The tour contract uses a navigation action between sections and
        // manual explanations inside a section. A tab switch is also a boundary.
        for section in steps.chunk_by_mut(|a, b| {
            a.event == "manual" && b.event == "manual" && a.browser_tab == b.browser_tab
        }) {
            if section[0].event != "manual"
                || section
                    .iter()
                    .any(|s| matches!(s.visual, Some(Visual::Vector | Visual::Flow)))
            {
                continue;
            }
            let i = section
                .iter()
                .position(|s| !s.target.is_empty())
                .unwrap_or(0);
            section[i].visual = Some(Visual::Vector);
        }
    }
    let mut targets = Vec::new();
    for (i, step) in steps.iter_mut().enumerate() {
        if matches!(step.visual, Some(Visual::Vector)) {
            if !matches!(step.challenge, Some(Challenge::Gesture | Challenge::Result)) {
                step.challenge = Some(Challenge::Relationship);
            }
            // The final plan can only advertise artwork after it passes validation.
            step.visual = Some(Visual::None);
            targets.push(i);
        }
    }
    targets
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Response {
    illustrations: Vec<Picture>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Picture {
    index: usize,
    image_brief: String,
    drawing: Vec<Mark>,
}

fn briefs(lesson: &Lesson, indices: &[usize]) -> Vec<Value> {
    indices
        .iter()
        .map(|&index| {
            let s = &lesson.steps[index];
            json!({"index":index, "instruction":s.instruction, "why":s.why,
            "challenge":s.challenge, "imageBrief":s.image_brief, "imageLabels":s.image_labels})
        })
        .collect()
}

// The description belongs to the screen reader. A drawing may only print
// names explicitly requested for this step, each once.
fn valid_drawing(drawing: &[Mark], labels: &[String]) -> bool {
    if !(2..=40).contains(&drawing.len())
        || labels.len() > 2
        || drawing.iter().filter(|m| m.shape != "label").count() < 2
    {
        return false;
    }
    let mut pending: HashSet<_> = labels.iter().collect();
    pending.len() == labels.len()
        && drawing.iter().all(|m| {
            m.valid()
                && (m.text.is_empty()
                    || (matches!(m.shape.as_str(), "box" | "disc" | "label")
                        && !m.text.trim().is_empty()
                        && m.text.chars().count() <= 12
                        && pending.remove(&m.text)))
        })
        && pending.is_empty()
}

fn fill(
    lesson: &mut Lesson,
    targets: &[usize],
    cancelled: &AtomicBool,
    request: impl Fn(Vec<Value>, bool) -> Result<Response> + Sync,
) -> Result<usize> {
    let mut drawings = HashSet::new();
    let mut pending = targets.to_vec();
    // Give every section a first attempt before spending time on retries.
    // Apply replies in route order so duplicate checks are deterministic.
    for retry in [false, true] {
        let mut missing = Vec::new();
        for group in pending.chunks(BATCH * PARALLEL_BATCHES) {
            if cancelled.load(Ordering::Acquire) {
                return Err("Запрос остановлен.".into());
            }
            let results = std::thread::scope(|scope| {
                let handles: Vec<_> = group
                    .chunks(BATCH)
                    .map(|batch| {
                        let input = briefs(lesson, batch);
                        let request = &request;
                        (batch, scope.spawn(move || request(input, retry)))
                    })
                    .collect();
                handles
                    .into_iter()
                    .map(|(batch, handle)| (batch, handle.join().ok().and_then(Result::ok)))
                    .collect::<Vec<_>>()
            });
            if cancelled.load(Ordering::Acquire) {
                return Err("Запрос остановлен.".into());
            }
            for (batch, response) in results {
                let mut remaining = batch.to_vec();
                if let Some(response) = response {
                    for Picture {
                        index,
                        image_brief,
                        drawing,
                    } in response.illustrations
                    {
                        if !remaining.contains(&index)
                            || !valid_drawing(&drawing, &lesson.steps[index].image_labels)
                            || image_brief.trim().is_empty()
                            || image_brief.chars().count() > 240
                            || !drawings.insert(json!(drawing).to_string())
                        {
                            continue;
                        }
                        let step = &mut lesson.steps[index];
                        step.visual = Some(Visual::Vector);
                        step.image_brief = image_brief.trim().into();
                        step.drawing = drawing;
                        remaining.retain(|i| *i != index);
                    }
                }
                missing.extend(remaining);
            }
        }
        pending = missing;
    }
    Ok(pending.len())
}

pub(super) fn render(
    lesson: &mut Lesson,
    targets: &[usize],
    model: &str,
    cancelled: &AtomicBool,
    emit: impl Fn(Value),
) -> Result<()> {
    // A route retry shares the chat timeline with the preceding attempt.
    let id = uuid::Uuid::new_v4().to_string();
    let event = |state: &str| {
        emit(json!({
            "id":id, "kind":"illustrate", "state":state, "detail":model
        }))
    };
    event("running");
    let started = Instant::now();
    let missing = fill(lesson, targets, cancelled, |data, retry| {
        if started.elapsed().as_secs() >= BUDGET_SECONDS {
            return Err(PLAN_TIMEOUT.into());
        }
        let mut cmd = generation_command(model);
        cmd.args([
            "-c",
            r#"web_search="disabled""#,
            "-c",
            r#"model_reasoning_effort="medium""#,
        ]);
        let hint = if retry {
            "Упрости рисунок до одного узнаваемого действия. При пустом imageLabels убери все надписи и label, у каждой фигуры задай text=\"\". Проверь номера шагов и координаты."
        } else {
            ""
        };
        let prompt = format!(
            "{}\n{}\n{}",
            include_str!("illustrator.txt"),
            hint,
            json!(data)
        );
        let attempt = Instant::now();
        generate(
            cmd,
            include_str!("illustrations.json"),
            &prompt,
            cancelled,
            |_| {},
            || started.elapsed().as_secs() < BUDGET_SECONDS && attempt.elapsed().as_secs() < 120,
        )
        .map(|(response, _)| response)
    })?;
    if missing > 0 {
        lesson.visual_warning = if missing == targets.len() {
            "Не удалось нарисовать схемы. Урок можно пройти по тексту.".into()
        } else {
            format!(
                "Готово схем — {} из {}. Остальные шаги можно пройти по тексту.",
                targets.len() - missing,
                targets.len()
            )
        };
    }
    event(if missing == 0 { "done" } else { "failed" });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{atomic::AtomicUsize, Mutex};

    fn plan(mode: &str) -> Lesson {
        let step = json!({
            "instruction":"Отбор заявок", "why":"Выберите статус.", "event":"manual",
            "target":"Статус", "also":"", "check":"", "details":"Пояснение",
            "challenge":"direct", "visual":"none", "keyScreen":false, "browserTab":0
        });
        let mut lesson: Lesson = serde_json::from_value(json!({
            "title":"Заявки", "source":"", "question":"", "visualMode":mode, "steps":vec![step;5]
        }))
        .unwrap();
        lesson.steps[1].key_screen = true;
        lesson.steps[2].event = "click".into();
        lesson.steps[4].browser_tab = Some(1);
        lesson
    }

    fn picture(index: usize, caption: &str) -> Picture {
        serde_json::from_value(json!({"index":index, "imageBrief":"Статусы заявок", "drawing":[
            {"shape":"box","points":[14,16,90,30],"text":caption,"motion":"still","tone":"primary"},
            {"shape":"disc","points":[152,35,12],"text":"","motion":"appear","tone":"ink"}
        ]})).unwrap()
    }

    #[test]
    fn cover_key_steps_and_missing_sections_but_preserve_explicit_modes_and_edges() {
        assert_eq!(select(&mut plan("focused")), [1]);
        assert_eq!(select(&mut plan("tour")), [1, 3, 4]);
        assert_eq!(select(&mut plan("everyStep")), [0, 1, 2, 3, 4]);
        let mut l = plan("tour");
        l.steps[1].visual = Some(Visual::Flow);
        l.steps[3].challenge = Some(Challenge::Gesture);
        l.steps[3].drawing = picture(3, "Не доверять").drawing;
        assert_eq!(select(&mut l), [3, 4]);
        assert!(l.steps[3].drawing.is_empty());
        assert!(matches!(l.steps[1].visual, Some(Visual::Flow)));
        l.visual_mode = VisualMode::TextOnly;
        assert!(select(&mut l).is_empty());
        assert!(l
            .steps
            .iter()
            .all(|s| matches!(s.visual, Some(Visual::None))));
    }

    #[test]
    fn ordinary_illustrations_retry_as_wordless_scenes_and_keep_accessible_descriptions() {
        let mut lesson = plan("focused");
        let targets = select(&mut lesson);
        let attempts = Mutex::new(Vec::new());
        let missing = fill(
            &mut lesson,
            &targets,
            &AtomicBool::new(false),
            |data, retry| {
                attempts.lock().unwrap().push(retry);
                assert_eq!(data[0]["imageLabels"], json!([]));
                Ok(Response {
                    illustrations: vec![picture(1, if retry { "" } else { "Статус" })],
                })
            },
        )
        .unwrap();
        assert_eq!(attempts.into_inner().unwrap(), [false, true]);
        assert_eq!(missing, 0);
        assert!(lesson.steps[1].drawing.iter().all(|m| m.text.is_empty()));
        assert_eq!(lesson.steps[1].image_brief, "Статусы заявок");
        assert!(json!(lesson.steps[1]).get("imageLabels").is_none());
    }

    #[test]
    fn captions_are_short_explicit_and_cannot_replace_the_picture() {
        let mut marks = picture(1, "Вход").drawing;
        let labels = ["Вход".to_string(), "Выход".to_string()];
        assert!(!valid_drawing(&marks, &[]));
        assert!(!valid_drawing(&marks, &labels));
        assert!(valid_drawing(&marks, &labels[..1]));
        marks[1].text = "Вход".into();
        assert!(!valid_drawing(&marks, &labels));
        marks[1].text = "Выход".into();
        assert!(valid_drawing(&marks, &labels));
        marks[1].text = "Очень длинное название".into();
        assert!(!valid_drawing(
            &marks,
            &[labels[0].clone(), marks[1].text.clone()]
        ));
        marks[1].text = "Выход".into();
        marks[1].shape = "label".into();
        marks[1].points = vec![140, 20];
        assert!(!valid_drawing(&marks, &labels));
    }

    #[test]
    fn retry_only_invalid_duplicate_or_missing_indices_without_changing_text() {
        let mut lesson = plan("tour");
        lesson.steps[1].image_labels = vec!["Новое".into()];
        lesson.steps[3].image_labels = vec!["Отбор".into()];
        lesson.steps[4].image_labels = vec!["Отбор".into()];
        let targets = select(&mut lesson);
        let mut lesson = verify(lesson, &HashSet::new()).unwrap();
        let calls = AtomicUsize::new(0);
        let missing = fill(
            &mut lesson,
            &targets,
            &AtomicBool::new(false),
            |input, retry| {
                calls.fetch_add(1, Ordering::Relaxed);
                let ids: Vec<_> = input.iter().map(|s| s["index"].as_u64().unwrap()).collect();
                for s in input {
                    assert!(s.get("target").is_none() && s.get("details").is_none());
                }
                let illustrations = if retry {
                    assert_eq!(ids, [1, 4]);
                    let mut unique = picture(4, "Отбор");
                    unique.drawing[1].points[0] = 175;
                    vec![picture(3, "Подмена"), picture(1, "Новое"), unique]
                } else {
                    assert_eq!(ids, [1, 3, 4]);
                    let mut invalid = picture(1, "Новое");
                    invalid.drawing[0].points[1] = 119;
                    vec![
                        picture(20, "Чужой"),
                        picture(2, "Переход"),
                        invalid,
                        picture(3, "Отбор"),
                        picture(4, "Отбор"),
                    ]
                };
                Ok(Response { illustrations })
            },
        )
        .unwrap();
        assert_eq!((missing, calls.into_inner()), (0, 2));
        assert_eq!(lesson.steps[3].drawing[0].text, "Отбор");
        assert_eq!(lesson.steps[3].instruction, "Отбор заявок");
        for (i, s) in lesson.steps.iter().enumerate() {
            assert_eq!(
                matches!(s.visual, Some(Visual::Vector)),
                targets.contains(&i)
            );
            assert_eq!(!s.drawing.is_empty(), targets.contains(&i));
        }
    }

    #[test]
    fn long_tours_attempt_all_screens_before_retrying_only_missing_pictures() {
        let mut lesson = plan("everyStep");
        for _ in 0..3 {
            lesson.steps.extend(plan("everyStep").steps);
        }
        let targets = select(&mut lesson);
        let attempted = AtomicUsize::new(0);
        let concurrent = AtomicUsize::new(0);
        let peak = AtomicUsize::new(0);
        let missing = fill(
            &mut lesson,
            &targets,
            &AtomicBool::new(false),
            |data, retry| {
                assert!(data.len() <= BATCH);
                if retry {
                    assert_eq!(attempted.load(Ordering::Relaxed), 20);
                    assert_eq!(data.len(), 1);
                    assert_eq!(data[0]["index"], 6);
                } else {
                    attempted.fetch_add(data.len(), Ordering::Relaxed);
                }
                let active = concurrent.fetch_add(1, Ordering::Relaxed) + 1;
                peak.fetch_max(active, Ordering::Relaxed);
                std::thread::sleep(Duration::from_millis(20));
                concurrent.fetch_sub(1, Ordering::Relaxed);
                let illustrations = data
                    .iter()
                    .filter_map(|step| {
                        let index = step["index"].as_u64().unwrap() as usize;
                        if !retry && index == 6 {
                            return None;
                        }
                        let mut image = picture(index, "");
                        image.drawing[1].points[0] += index as i32;
                        Some(image)
                    })
                    .collect();
                Ok(Response { illustrations })
            },
        )
        .unwrap();
        assert_eq!(missing, 0);
        assert!((2..=PARALLEL_BATCHES).contains(&peak.into_inner()));
        assert!(lesson.steps.iter().all(|s| !s.drawing.is_empty()));
    }

    #[test]
    fn failed_drawing_does_not_replace_text_and_cancel_stops_before_retry() {
        let mut l = plan("focused");
        let targets = select(&mut l);
        let mut l = verify(l, &HashSet::new()).unwrap();
        let cancelled = AtomicBool::new(false);
        let calls = AtomicUsize::new(0);
        let missing = fill(&mut l, &targets, &cancelled, |_, _| {
            calls.fetch_add(1, Ordering::Relaxed);
            Err("Нет сети".into())
        })
        .unwrap();
        assert_eq!((calls.into_inner(), missing), (2, 1));
        assert!(matches!(l.steps[1].visual, Some(Visual::None)));
        assert_eq!(l.steps[1].instruction, "Отбор заявок");
        let result = fill(&mut l, &targets, &cancelled, |_, retry| {
            assert!(!retry);
            cancelled.store(true, Ordering::Release);
            Err("Отмена".into())
        });
        assert_eq!(result.unwrap_err(), "Запрос остановлен.");
    }
}
