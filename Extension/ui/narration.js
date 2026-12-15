// Only lesson copy is speakable. Never read the page, button labels, chat,
// links or the contents of an input. Keep a sentence together when possible.
;(() => {
  if (globalThis.HostessNarration) return
  function passages(text) {
    const parts = []
    let rest = text.replace(/\s+/gu, ' ').trim()
    while (rest.length > 300) {
      const prefix = rest.slice(0, 300)
      let at = prefix.search(/[.!?…][»”"]?\s(?=[^.!?…]*$)/u)
      at = at >= 90 ? prefix.indexOf(' ', at) : prefix.lastIndexOf(' ')
      if (at < 1) at = /[\uD800-\uDBFF]/.test(prefix.at(-1)) ? 299 : 300
      parts.push(rest.slice(0, at).trim())
      rest = rest.slice(at).trim()
    }
    if (rest) parts.push(rest)
    return parts
  }
  function tracks(step) {
    const heading = step.instruction && !/[.!?…]$/.test(step.instruction) ? step.instruction + '.' : step.instruction
    return {
      body: passages([heading, step.why].filter(Boolean).join(' ')),
      details: passages(step.details || ''),
    }
  }
  function partsFor(steps) {
    const all = steps.map(tracks)
    return [...all.flatMap(t => t.body), ...all.flatMap(t => t.details)]
  }
  // The exact same boundaries must be used by the planner and both players.
  // Record collapsed details independently, after the main copy.
  async function prepare(steps, signal, progress) {
    const storage = globalThis.chrome?.storage
    const job = new AbortController()
    const cancel = () => job.abort()
    function changed(changes, area) {
      if (area === 'local' && changes.narration && !changes.narration.newValue) cancel()
    }
    try {
      signal?.addEventListener('abort', cancel, { once: true })
      window.addEventListener('pagehide', cancel, { once: true })
      storage?.onChanged.addListener(changed)
      const enabled = storage?.local ? (await storage.local.get('narration')).narration === true
        : localStorage.getItem('hostess.narration') === 'true'
      if (!enabled || signal?.aborted || job.signal.aborted) return 'off'
      return await HostessSpeaker.prepare(partsFor(steps), job.signal,
        (ready, total) => progress?.(ready, total, cancel))
    } catch {
      return 'error'
    } finally {
      signal?.removeEventListener('abort', cancel)
      window.removeEventListener('pagehide', cancel)
      storage?.onChanged.removeListener(changed)
    }
  }
  function browserVoice(run, parts, report) {
    let port, ended = false
    const timer = setTimeout(() => report('error'), 6000)
    chrome.runtime.sendMessage({ kind: 'voice-open', run }).then(name => {
      if (ended) return
      if (!name) return report('error')
      port = chrome.runtime.connect({ name })
      port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError
        if (!ended) report('error')
      })
      port.onMessage.addListener(state => {
        if (ended) return
        if (state === 'ready') {
          clearTimeout(timer)
          port.postMessage(parts)
        } else report(state)
      })
    }).catch(() => { if (!ended) report('error') })
    return () => {
      ended = true
      clearTimeout(timer)
      try { port?.postMessage('stop') } catch {}
      try { port?.disconnect() } catch {}
    }
  }
  function paintSpeaker(button, enabled, state = 'idle') {
    const icon = '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
    const cone = '<path d="M11 4 5.5 9H3v6h2.5l5.5 5z"/>'
    const on = icon + cone + '<path d="M15 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/></svg>'
    const off = icon + cone + '<path d="m16 10 5 5m0-5-5 5"/></svg>'
    const loading = icon + '<path d="M20 12a8 8 0 1 1-8-8"/></svg>'
    button.dataset.voice = state
    button.setAttribute('aria-pressed', String(enabled))
    button.innerHTML = state === 'loading' ? loading : enabled ? on : off
    const label = enabled
      ? (state === 'loading' ? 'Загружаю озвучку · Отменить' : 'Выключить озвучку уроков')
      : 'Включить озвучку уроков через Codex'
    button.title = label
    button.setAttribute('aria-label', label)
  }
  // The panel owns the preference. Audio stays with the visible lesson,
  // including when the panel is closed or the user navigates between steps.
  function mountPanel(button, setting, status, isReading, prepareSaved) {
    const storage = globalThis.chrome?.storage
    if (!storage?.local) return
    let enabled = false, revision = 0, timer
    function paint(value) {
      enabled = value === true
      paintSpeaker(button, enabled)
      setting.setAttribute('aria-checked', String(enabled))
      button.hidden = setting.hidden = false
      status.hidden = true
    }
    function hint(text) {
      clearTimeout(timer)
      status.textContent = text
      status.hidden = false
      timer = setTimeout(() => { status.hidden = true }, 3200)
    }
    storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.narration) return
      revision++
      paint(changes.narration.newValue)
    })
    storage.local.get('narration').then(values => {
      if (!revision) paint(values.narration)
    }).catch(() => paint(false))
    button.onclick = setting.onclick = async event => {
      if (!event.isTrusted || button.disabled) return
      const header = event.currentTarget === button
      const next = !enabled
      button.disabled = setting.disabled = true
      try {
        await storage.local.set({ narration: next })
        if (enabled !== next) paint(next)
        if (next && !isReading()) prepareSaved?.()
        if (header) hint(!next ? 'Озвучка выключена' : isReading()
          ? 'Озвучка включена' : 'Озвучка включена. Запустите урок, чтобы услышать голос.')
      } catch {
        hint('Не удалось сохранить настройку озвучки.')
      } finally {
        button.disabled = setting.disabled = false
      }
    }
  }
  function mount(button, reading, notice, run) {
    const dot = globalThis.HostessDot?.(button, run)
    const browser = !!(run && globalThis.chrome?.runtime?.id)
    if (!browser && !globalThis.HostessSpeaker) return
    let enabled = false, touched = false, step, key, cancel, pending, closed = false
    let generation = 0, preparing, plan
    const ctrl = new AbortController()
    function paint(state) {
      button.hidden = !step
      paintSpeaker(button, enabled, state)
      dot?.voice(state)
      notice.textContent = state === 'login' ? 'Для озвучки войдите в Codex через ChatGPT.'
        : state === 'error' ? 'Не удалось воспроизвести запись. Можно продолжить по тексту.'
        : state === 'missing' ? 'Для этого шага нет записи. Можно продолжить по тексту.'
        : preparing && enabled ? 'Готовлю озвучку урока…' : ''
      notice.hidden = !notice.textContent
    }
    function stop() {
      generation++
      cancel?.()
      cancel = undefined
    }
    function save() {
      try {
        if (browser) chrome.storage.local.set({ narration: enabled }).catch(() => {})
        else localStorage.setItem('hostess.narration', String(enabled))
      } catch {}
    }
    function speak(kind = 'step') {
      stop()
      pending = step && enabled ? kind : null
      if (!pending || document.hidden) return paint('idle')
      if (preparing) return paint('loading')
      const more = reading.querySelector('details')
      const { body, details } = tracks(step)
      const parts = kind === 'detail' ? details : !more || more.open ? body.concat(details) : body
      if (!parts.length) return paint('idle')
      paint('loading')
      const ticket = generation
      const report = state => {
        if (closed || ticket !== generation) return
        if (state !== 'playing') {
          stop()
          pending = null
          if (state === 'login') {
            enabled = false
            save()
          }
        }
        paint(state)
      }
      try {
        cancel = browser ? browserVoice(run, parts, report) : HostessSpeaker.play(parts, report)
      } catch { report('error') }
    }
    // Explicit opt-in after a silent lesson was created is a separate
    // preparation request. Step changes only change which clip to play next.
    function toggle(next) {
      enabled = next
      preparing?.abort()
      preparing = null
      if (!enabled || (!browser && !plan)) return speak()
      const job = preparing = new AbortController()
      speak()
      const ready = browser ? chrome.runtime.sendMessage({kind:'voice-enable', run})
        : prepare(plan.steps, job.signal)
      ready.catch(() => 'error').then(state => {
        if (closed || job.signal.aborted) return
        preparing = null
        if (state === 'login') return paint(state)
        speak(pending || 'step')
      })
    }
    button.onclick = e => {
      if (!e.isTrusted || !step || closed) return
      touched = true
      const next = !enabled
      if (browser) {
        // Persist before preparing. The worker checks the preference again.
        chrome.storage.local.set({ narration: next }).then(() => {
          if (!closed && enabled !== next) toggle(next)
        }).catch(() => paint('error'))
      } else {
        enabled = next
        save()
        toggle(next)
      }
    }
    reading.addEventListener('toggle', e => {
      if (!step?.details || !reading.contains(e.target)) return
      if (!enabled) return dot?.details(e.target.open)
      if (e.target.open) speak('detail')
      else if (pending) {
        stop()
        pending = null
        paint('idle')
      }
    }, { capture: true, signal: ctrl.signal })
    const suspend = () => {
      stop()
      paint('idle')
    }
    const resume = () => { if (pending && !cancel && !document.hidden) speak(pending) }
    document.addEventListener('visibilitychange', () => document.hidden ? suspend() : resume(), { signal: ctrl.signal })
    window.addEventListener('pagehide', suspend, { signal: ctrl.signal })
    window.addEventListener('pageshow', resume, { signal: ctrl.signal })
    if (browser) {
      const preference = (changes, area) => {
        if (closed || area !== 'local' || !changes.narration) return
        touched = true
        const next = changes.narration.newValue === true
        // A click on the step itself already applied this change.
        if (enabled === next) return
        toggle(next)
      }
      chrome.storage.onChanged.addListener(preference)
      ctrl.signal.addEventListener('abort', () => {
        try { chrome.storage.onChanged.removeListener(preference) } catch {}
      })
      chrome.storage.local.get('narration').then(v => {
        if (!closed && !touched && v.narration === true) {
          enabled = true
          speak()
        }
      }).catch(() => {})
    } else {
      try { enabled = localStorage.getItem('hostess.narration') === 'true' } catch {}
    }
    return {
      mute() {
        toggle(false)
        save()
      },
      show(next, index, lesson, finished = false) {
        // Temporary navigation and verification prompts are not authored steps.
        const visible = next
        if (next?.transient) next = undefined
        if (lesson || !next) plan = lesson
        if (!next && !lesson) {
          preparing?.abort()
          preparing = null
        }
        const identity = next ? JSON.stringify([index, next.instruction, next.why, next.details])
          : finished ? 'done' : visible?.transient ? 'checking' : undefined
        if (key === identity) return
        key = identity
        step = next
        dot?.show(visible,finished)
        speak()
      },
      close() {
        closed = true
        dot?.close()
        preparing?.abort()
        ctrl.abort()
        button.onclick = null
        stop()
      },
    }
  }
  globalThis.HostessNarration = { mount, mountPanel, passages, partsFor, prepare }
})()
