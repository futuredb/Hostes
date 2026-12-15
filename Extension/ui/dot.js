// Shared by the page overlay and the desktop tutor. Keep the portrait local,
// including on pages that disallow image URLs or use a restrictive base URL.
;(() => {
  if (globalThis.HostessDot) return
  const style = `
    /* Union the full circle and rounded card before casting a single shadow. */
    .with-lesson-dot {
      isolation:isolate; background:transparent; box-shadow:none;
      --dot-size:52px; --dot-offset:calc(-1 * var(--dot-overhang, 10px));
    }
    #lessonSurface {
      position:absolute; inset:0; z-index:-1; pointer-events:none;
      border-radius:inherit; background:var(--paper);
      filter:var(--paper-shadow);
    }
    #lessonSurface::before, #lessonDot {
      position:absolute; left:var(--dot-offset); top:var(--dot-offset);
      width:var(--dot-size); height:var(--dot-size); border-radius:50%; pointer-events:none;
    }
    #lessonSurface::before { content:""; background:inherit }
    #lessonDot {
      z-index:2; display:grid; place-items:center;
    }
    #lessonDot canvas { display:block; width:42px; height:42px }
    #lessonDot[data-live] canvas { width:100%; height:100%; clip-path:circle(50%) }
    #lessonDot #voice {
      position:absolute; left:calc(100% + 3px); top:calc(var(--step-axis) - var(--dot-offset));
      translate:-50% -50%; width:26px; height:26px; padding:0;
      display:grid; place-items:center; border-radius:50%; pointer-events:auto;
      color:var(--action-fg); background:var(--action-bg); box-shadow:0 0 0 1px #0000000a,0 1px 4px #0002;
    }
    #lessonDot #voice::after { content:""; position:absolute; inset:-4px; border-radius:50% }
    #lessonDot #voice svg { width:17px; height:17px; stroke-width:2.1 }
    #lessonDot #voice:hover { background:var(--action-hover) }
    #lessonDot #voice:focus-visible { outline:2px solid currentColor; outline-offset:-2px }
    @media (forced-colors:active) { #lessonDot #voice { outline:1px solid ButtonText } }
  `
  // Le Durak, bundled for high-density displays.
  const webp = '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'
  let portrait
  async function loadPortrait() {
    const bytes = Uint8Array.from(atob(webp), c => c.charCodeAt(0))
    return createImageBitmap(new Blob([bytes], { type: 'image/webp' }))
  }
  globalThis.HostessDot = (button, run) => {
    const card = button.parentElement
    const surface = document.createElement('div')
    surface.id = 'lessonSurface'
    surface.setAttribute('aria-hidden', 'true')
    const tip = card.querySelector('#tip')
    if (tip) surface.append(tip)
    card.classList.add('with-lesson-dot')
    const dot = document.createElement('div')
    dot.id = 'lessonDot'
    const css = document.createElement('style')
    css.textContent = style
    const canvas = document.createElement('canvas')
    canvas.setAttribute('aria-hidden', 'true')
    button.before(surface, dot)
    dot.append(css, canvas, button)
    canvas.width = canvas.height = 138
    const context = canvas.getContext('2d')
    context.globalCompositeOperation = 'copy'
    function still() {
      portrait ??= loadPortrait()
      portrait.then(image => {
        if (!dot.hasAttribute('data-live')) context.drawImage(image, 0, 0)
      }).catch(() => {}) // A failed decode must never hide the switch.
    }
    still()
    if (!run || !globalThis.chrome?.runtime?.id) return

    const events = new AbortController()
    const options = {signal:events.signal}
    const reduce = matchMedia('(prefers-reduced-motion: reduce)')
    let state, rest, port, pending, ready, timer, loading, disabled, hidden
    function stop() {
      clearTimeout(timer)
      pending = ready = false
      const previous = port
      port = undefined
      try { previous?.disconnect() } catch {}
      if (dot.hasAttribute('data-live')) {
        dot.removeAttribute('data-live')
        still()
      }
    }
    function send(message) {
      try { port.postMessage(message) } catch { stop() }
    }
    async function receive(connection, packet) {
      if (port !== connection) return
      if (packet === 'ready') {
        ready = true
        return update()
      }
      if (packet === 'failed') {
        disabled = true
        return stop()
      }
      if (typeof packet !== 'string' || packet.length > 120000) return stop()
      const started = performance.now()
      let frame
      try {
        const bytes = Uint8Array.from(atob(packet), c => c.charCodeAt(0))
        frame = await createImageBitmap(new Blob([bytes],{type:'image/webp'}))
        if (port !== connection) return
        if (!canvas.isConnected) return stop()
        context.drawImage(frame,0,0)
        dot.setAttribute('data-live','')
        clearTimeout(timer)
        const interval = state === 'idle' || state === 'waiting' ? 66 : 40
        timer = setTimeout(() => send('draw'), Math.max(0,interval - (performance.now()-started)))
      } catch {
        if (port === connection) stop()
      } finally { frame?.close() }
    }
    async function update() {
      if (disabled || !state || hidden || document.hidden || reduce.matches || events.signal.aborted) return stop()
      if (ready) {
        clearTimeout(timer)
        return send({state,dark:card.classList.contains('dark')})
      }
      if (port || pending) return
      const request = pending = {}
      try {
        const name = await chrome.runtime.sendMessage({kind:'dot-open',run})
        if (pending !== request || name !== 'hostess-dot') return
        const connection = port = chrome.runtime.connect({name})
        connection.onMessage.addListener(message => receive(connection,message))
        connection.onDisconnect.addListener(() => {
          void chrome.runtime.lastError
          if (connection === port) stop()
        })
      } catch { /* The portrait also works on older browser versions. */ }
      finally { if (pending === request) pending = false }
    }
    function set(next) {
      clearTimeout(loading)
      if (next === state && (port || pending)) return
      state = next
      dot.dataset.activity = state
      update()
    }
    const theme = new MutationObserver(() => { if (ready) update() })
    theme.observe(card,{attributes:true,attributeFilter:['class']})
    reduce.addEventListener('change',update,options)
    document.addEventListener('visibilitychange',update,options)
    window.addEventListener('pagehide',() => { hidden = true; stop() },options)
    window.addEventListener('pageshow',() => { hidden = false; update() },options)
    return {
      show(step, finished) {
        rest = finished ? 'done' : step?.transient ? 'thinking' :
          step?.event && step.event !== 'manual' ? 'waiting' : 'idle'
        set(rest)
      },
      voice(status) {
        if (!rest) return
        if (status === 'loading') {
          clearTimeout(loading)
          loading = setTimeout(() => set('thinking'), 280)
        } else if (status === 'playing') set('speaking')
        else if (['error','login','missing'].includes(status)) set('error')
        else set(rest)
      },
      details(open) {
        if (rest) set(open ? 'reading' : rest)
      },
      close() {
        clearTimeout(loading)
        events.abort()
        theme.disconnect()
        stop()
      },
    }
  }
})()
