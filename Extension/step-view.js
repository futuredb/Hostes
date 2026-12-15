// One view per lesson. The controller owns navigation and matching, this view owns all geometry.
;(() => {
  if (globalThis.HostessStepView) return
  const steps = globalThis.HostessSteps
  const tipPath = 'M0 12V11C6 11 7.6 9.2 11.3 4.8C13.3 2.4 14.3 1 16 1S18.7 2.4 20.7 4.8C24.4 9.2 26 11 32 11V12'
  const template = `
    <style>
      *{box-sizing:border-box}
      [hidden],dialog:not([open]){display:none!important}
      #outline{
        position:fixed;pointer-events:none;border-radius:var(--radius);
        --light:rgb(0 0 0 / 30%);
      }
      #outline[data-highlight=spotlight]{
        --light:rgb(255 255 255 / 58%);
        box-shadow:0 0 0 150vmax rgb(0 0 0 / 55%);
      }
      #outline::after{
        content:"";position:absolute;inset:-1px;border-radius:calc(var(--radius) + 1px);
        border:1.5px solid var(--focus-stroke, #000);
      }
      #outline[data-click]::after{border-color:var(--action-stroke);box-shadow:0 0 13px 3px var(--light)}
      #tether{
        position:fixed;inset:0;width:100%;height:100%;pointer-events:none;
        color:#343434;--halo:#fff;
      }
      #tether:has(+ dialog.dark){color:#fafafa;--halo:#242424}
      #tether use{fill:none;stroke-linecap:round;stroke-dasharray:8 10}
      #arrow{fill:currentColor;stroke:var(--halo);stroke-opacity:.8;stroke-width:3;paint-order:stroke}
      dialog{
        --step-axis:22px;
        --action-bg:#000;--action-fg:#fff;--action-hover:#242424;
        --paper:#f7f7f7;--ink:#1a1a1a;--body:#505050;--accent:#242424;
        --paper-shadow:drop-shadow(0 2px 3.5px #00000017) drop-shadow(0 12px 20px #00000026);
        --soft:#e5e5e5;--hover:#d8d8d8;--line:#dedede;--completed:#999;
        position:fixed;inset:auto;margin:0;padding:0;border:0;pointer-events:auto;
        --room-x:calc(100vw - 24px - var(--dot-overhang));--room-y:calc(100dvh - 24px - var(--dot-overhang));
        width:min(312px,var(--room-x));max-width:none;max-height:var(--room-y);
        overflow:visible;border-radius:18px;background:var(--paper);color:var(--ink);color-scheme:light;
        font:400 14px/20px 'Hostess Geist',sans-serif;text-align:left;
        box-shadow:inset 0 0 0 1px rgb(255 255 255 / 5%),0 12px 40px #00000026,0 2px 7px #00000017;overflow-wrap:anywhere;
      }
      dialog:modal{width:min(398px,var(--room-x))}
      dialog[data-component=context]{width:min(396px,var(--room-x))}
      dialog[data-component=intro]{width:min(584px,var(--room-x));max-height:min(82dvh,760px,var(--room-y))}
      dialog::backdrop{background:rgb(0 0 0 / 58%)}
      dialog.dark{
        --action-bg:#fff;--action-fg:#191919;--action-hover:#eee;
        --paper:#242424;--ink:#fff;--body:#cdcdcd;--accent:#fff;
        --soft:#414141;--hover:#505050;--line:#4a4a4a;--completed:#979797;color-scheme:dark;
      }
      #tip{display:none;position:absolute;fill:var(--paper);pointer-events:none}
      [data-side] #tip{display:block}
      [data-side=right] #tip{left:-21px;top:calc(var(--tip) - 6px);transform:rotate(-90deg)}
      [data-side=left] #tip{right:-21px;top:calc(var(--tip) - 6px);transform:rotate(90deg)}
      [data-side=bottom] #tip{top:-11px;left:calc(var(--tip) - 16px)}
      [data-side=top] #tip{bottom:-11px;left:calc(var(--tip) - 16px);transform:rotate(180deg)}
      article{
        display:flex;flex-direction:column;max-height:inherit;padding:0 12px 12px;border-radius:inherit;
        overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;scrollbar-color:var(--completed) transparent;
      }
      ::selection{background:#d8d8d8;color:#171717}
      header,footer{display:flex;align-items:center;gap:8px;flex:none}
      header{cursor:move;touch-action:none;user-select:none;gap:10px;
        position:sticky;top:0;z-index:1;padding:calc(var(--step-axis) - 16px) 0 4px;background:var(--paper)}
      #progress{display:flex;flex:1;gap:4px;margin-left:56px}
      i{height:4px;flex:1;border-radius:2px;background:var(--line)}
      i.current{background:var(--accent)}i.past{background:var(--completed)}
      #content{min-height:min-content}
      [data-component=intro] article{padding:0 24px 22px}
      [data-component=intro]{--step-axis:26px}
      [data-component=intro] header{cursor:default}
      [data-component=intro] footer{margin-top:20px}
      [data-component=context] article{padding:0 16px 16px}
      [data-component=context] footer{margin-top:16px}
      [data-reading] #content{min-height:70px;overflow:auto;overscroll-behavior:contain;scrollbar-width:thin}
      #reading{color:var(--body);line-height:21px;white-space:pre-line;margin-top:12px}
      #reading summary{cursor:pointer;font-weight:550;color:var(--ink);display:flex;align-items:center;gap:5px;list-style:none}
      #reading summary::-webkit-details-marker{display:none}
      #reading details[open] summary svg{transform:rotate(180deg)}
      #reading details[open] summary{margin-bottom:6px}
      [data-component=intro] #reading{line-height:22px;margin-top:16px}
      @media(max-width:480px){
        [data-component=intro] article{padding:0 16px 16px}
        [data-component=intro]{--step-axis:22px}
      }
      #image{margin:4px 0 10px}
      #image img,#image .hostess-scene{
        border-radius:10px;background:#e5e5e5;
        outline:1px solid rgb(0 0 0 / 7%);outline-offset:-1px;
      }
      img{display:block;width:100%;max-height:190px;object-fit:contain}
      h2{font:inherit;font-weight:550;margin:0;text-wrap:balance}
      p{margin:3px 0 0;color:var(--body);text-wrap:pretty}
      p:empty{display:none}
      footer{margin:10px 0 0;flex-wrap:wrap;gap:4px}
      button,a{
        appearance:none;border:0;cursor:pointer;font:inherit;color:var(--body);border-radius:9px;
        line-height:1.25;font-size:13px;font-weight:550;padding:8px;background:transparent;
        display:inline-flex;align-items:center;justify-content:center;
      }
      :focus-visible{outline:2px solid var(--accent);outline-offset:2px}
      #content:focus{outline:none}
      button:hover,a:hover{background:var(--soft)}button:active{transform:translateY(1px)}
      #back,#next,#again{padding:8px 13px}
      #back{background:var(--soft);color:var(--ink)}
      #back:hover{background:var(--hover)}
      #next,#again{margin-left:auto;background:var(--action-bg);color:var(--action-fg);box-shadow:0 1px 3px #0002,0 0 0 1px #0000000d}
      #next:hover,#again:hover{background:var(--action-hover)}
      #voiceNotice{font-size:12px;line-height:17px;margin-top:4px;color:var(--body)}
      #quit{padding:8px;margin-right:-7px}
      #find,a{color:var(--accent)}
      a{align-self:flex-start;font-size:12px;margin-top:6px;padding:5px 0;text-decoration:underline;text-underline-offset:3px}
      @media(prefers-reduced-motion:no-preference){
        #outline[data-click]::after{animation:breathe 2.8s ease-in-out infinite}
        #voice[data-voice=loading] svg{animation:voice-wait .85s linear infinite}
        @keyframes voice-wait{to{transform:rotate(360deg)}}
        @keyframes breathe{0%,100%{opacity:.4}50%{opacity:1}}
      }
      @media(max-width:560px),(max-height:480px){img{max-height:125px}}
      @media(forced-colors:active){dialog,#outline{outline:2px solid Highlight}}
    </style>
    <div id="outline" aria-hidden="true" hidden></div>
    <svg id="tether" aria-hidden="true" hidden>
      <defs><path id="curve"/></defs>
      <g>
        <use href="#curve" stroke="var(--halo)" stroke-opacity=".8" stroke-width="7"/>
        <path id="arrow" d="M-9 -2Q-12 0 -9 2L-0.5 8Q3 10 3 6V-6Q3 -10 -0.5 -8Z"/>
        <path d="M0 0H7" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>
        <use href="#curve" stroke="currentColor" stroke-width="4"/>
      </g>
    </svg>
    <dialog lang="ru" dir="ltr" aria-labelledby="instruction" aria-describedby="why">
      <svg id="tip" width="32" height="12" viewBox="0 0 32 12" clip-path="path('${tipPath}')" aria-hidden="true">
        <path d="${tipPath}" stroke="white" stroke-opacity=".05" stroke-width="2"/>
      </svg>
      <button type="button" id="voice" hidden></button>
      <article>
        <header>
          <div id="progress" role="progressbar" aria-label="Прогресс урока" aria-valuemin="0"></div>
          <button id="quit" aria-label="Закрыть урок" title="Закрыть урок"><svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path d="m3 3 10 10M13 3 3 13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg></button>
        </header>
        <div id="content" aria-live="polite" aria-atomic="true">
          <div id="image" hidden></div><h2 id="instruction"></h2><p id="why"></p>
          <div id="reading" hidden></div>
        </div>
        <div id="voiceNotice" role="status" hidden></div>
        <a hidden target="_blank" rel="noopener noreferrer"></a>
        <footer><button id="back">Назад</button><button id="find" hidden>Показать</button><button id="next"></button><button id="again" hidden>Повторить</button></footer>
      </article>
    </dialog>`

  const clamp = (x, min, max) => Math.max(min, Math.min(x, max))
  const gap = 23, edge = 12, tipInset = 32, tipLength = 10
  const overhang = 10
  const normals = { right: [1, 0], left: [-1, 0], bottom: [0, 1], top: [0, -1] }
  // Only tips on the left and top edges can touch the portrait.
  const tipStart = (side, size) => Math.min(side === 'right' || side === 'bottom' ? 54 : tipInset, size / 2)

  // "right" means the card is to the right, so the tip is on its left edge.
  // Keep a little hysteresis both between edges and between the three slots.
  function nearestTip(ax, ay, left, top, w, h, previous) {
    const gaps = { right: left - ax, left: ax - left - w, bottom: top - ay, top: ay - top - h }
    let side = Object.keys(gaps).reduce((a, b) => gaps[a] > gaps[b] ? a : b)
    if (previous && gaps[previous.side] >= Math.max(tipLength, gaps[side] - 18)) side = previous.side
    const [nx, ny] = normals[side]
    const size = nx ? h : w, desired = nx ? ay - top : ax - left
    const inset = Math.min(tipInset, size / 2)
    const slots = [tipStart(side, size), size / 2, size - inset]
    const distance = slot => Math.abs(slots[slot] - desired)
    let slot = [0, 1, 2].reduce((a, b) => distance(a) < distance(b) ? a : b)
    if (previous?.side === side && distance(previous.slot) <= distance(slot) + 12) slot = previous.slot
    const offset = slots[slot]
    const x = left + (nx ? w / 2 - nx * (w / 2 + tipLength) : offset)
    const y = top + (ny ? h / 2 - ny * (h / 2 + tipLength) : offset)
    return { side, slot, offset, x, y, clearance: gaps[side] }
  }

  // The arrow stays at the target. Build the curve in its coordinate system,
  // with the origin at its base and +x pointing out from the target.
  function connector(r, side, left, top, w, h, previous) {
    const [nx, ny] = normals[side]
    const depth = nx ? r.width : r.height
    const span = (nx ? r.height : r.width) / 2
    const ax = clamp(r.left + r.width / 2 + nx * (depth / 2 + gap), 10, innerWidth - 10)
    const ay = clamp(r.top + r.height / 2 + ny * (depth / 2 + gap), 10, innerHeight - 10)
    const tip = nearestTip(ax, ay, left, top, w, h, previous?.tip)
    const dx = tip.x - ax, dy = tip.y - ay
    const u = dx * nx + dy * ny, v = dy * nx - dx * ny
    const [tx, ty] = normals[tip.side]
    const parallel = tx * nx + ty * ny
    const length = Math.hypot(u, v)
    if (tip.clearance < 0 || length < 14) return { tip }

    const transform = `matrix(${nx} ${ny} ${-ny} ${nx} ${ax} ${ay})`
    const room = { right: innerWidth - ax, left: ax, top: ay, bottom: innerHeight - ay }
    const forward = { right: room.bottom, left: room.top, bottom: room.left, top: room.right }[side]
    const backward = (nx ? innerHeight : innerWidth) - forward
    const reach = Math.min(220, length * .46, room[side] - 4)
    let path, turnSide
    if (parallel === 1) {
      const bow = Math.max(0, Math.min(42, u * .11) - Math.abs(v) / 2) * (forward > backward ? 1 : -1)
      const mid = v / 2 + bow
      const start = Math.max(-gap + 8, u - reach)
      const end = Math.min(reach, Math.max(0, u + tipLength - 2))
      path = bow
        ? `M${u} ${v} C${u - reach / 2} ${v} ${u * .75 - reach / 4} ${v * .75 + bow} ${u / 2} ${mid} S${reach / 2} 0 0 0`
        : `M${u} ${v} C${start} ${v} ${end} 0 0 0`
    } else if (!parallel && u >= -gap + 8) {
      const start = v - (ty * nx - tx * ny) * Math.min(reach, Math.abs(v) * .7)
      path = `M${u} ${v} C${u} ${start} ${reach} 0 0 0`
    } else {
      // Only the target needs a detour when the card passes behind it.
      turnSide = Math.sign(v) || 1
      if (parallel && previous?.turnSide && Math.abs(v) < span) turnSide = previous.turnSide
      if (parallel && Math.min(forward, backward) < span + 24) turnSide = forward > backward ? 1 : -1
      const clearance = Math.min(span + 42, (turnSide > 0 ? forward : backward) - 5)
      // A perpendicular exit must stay in the gap between the tip and the target.
      const bend = turnSide * (parallel
        ? Math.max(clearance, Math.abs(v) * .65)
        : Math.min(Math.abs(v), Math.max(span + 9, Math.abs(v) * .65)))
      const turn = Math.min(reach, Math.abs(bend) * .76)
      const across = parallel && Math.abs(v) < clearance ? Math.max(u, -depth - gap) : 0
      const radius = Math.max(0, Math.min(turn, (across - u) / 2))
      const start = parallel ? `${u + radius} ${v}` : `${u} ${bend}`
      path = `M${u} ${v} C${start} ${across - radius} ${bend} ${across} ${bend} H0 C${turn} ${bend} ${turn} 0 0 0`
    }
    return { transform, path, turnSide, tip }
  }

  function mount(root, run) {
    globalThis.HostessFont()
    root.innerHTML = template
    const $ = (q) => root.querySelector(q)
    const card = $('dialog'),
      ring = $('#outline'),
      tether = $('#tether'),
      drawing = $('#tether g'),
      curve = $('#curve'),
      handle = $('header')
    const voice = globalThis.HostessNarration?.mount($('#voice'), $('#reading'), $('#voiceNotice'), run)
    card.style.setProperty('--dot-overhang', overhang + 'px')
    let step, moving, dragged, anchor, side, box, line
    function placeTip(edgeSide, position) {
      const size = normals[edgeSide][0] ? box.height : box.width
      const inset = Math.min(tipInset, size / 2)
      card.dataset.side = edgeSide
      card.style.setProperty('--tip', clamp(position, tipStart(edgeSide, size), size - inset) + 'px')
    }
    function move(x, y) {
      // The controller remeasures on resize. Pointer moves only write the
      // position and curve, without forcing layout on every pointer sample.
      const { width: w, height: h } = box
      const left = clamp(x, edge + overhang, innerWidth - w - edge)
      const top = clamp(y, edge + overhang, innerHeight - h - edge)
      line = dragged && anchor ? connector(anchor, side, left, top, w, h, line) : null
      card.style.left = left + 'px'
      card.style.top = top + 'px'
      if (line) placeTip(line.tip.side, line.tip.offset)
      tether.toggleAttribute('hidden', !line?.path)
      if (line?.path) {
        drawing.setAttribute('transform', line.transform)
        curve.setAttribute('d', line.path)
      }
    }
    function layout(rect, radius, click = step?.event === 'click', focusStroke) {
      const r =
        rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        rect.left >= -1 &&
        rect.top >= -1 &&
        rect.right <= innerWidth + 1 &&
        rect.bottom <= innerHeight + 1
          ? rect
          : null
      ring.hidden = !r || step.highlight === 'none'
      if (!ring.hidden) {
        ring.toggleAttribute('data-click', click)
        if (focusStroke) ring.style.setProperty('--focus-stroke', focusStroke)
        ring.dataset.highlight = step.highlight
        ring.style.setProperty('--radius', Math.max(6, radius) + 5 + 'px')
        Object.assign(ring.style, {
          left: r.left - 5 + 'px',
          top: r.top - 5 + 'px',
          width: r.width + 10 + 'px',
          height: r.height + 10 + 'px',
        })
      }
      $('#find').hidden = !rect || !!r
      delete card.dataset.side
      const w = card.offsetWidth
      const left = r && r.left >= w + gap + edge + overhang
      const right = r && innerWidth - r.right >= w + gap + edge
      const onRight = right && (!left || r.left + r.width / 2 <= innerWidth / 2)
      const above = r && r.top - overhang > innerHeight - r.bottom
      const free = r && (above ? r.top - overhang : innerHeight - r.bottom) - gap - edge
      anchor = step?.component === 'tooltip' ? r : null
      if (anchor) {
        const available = { left: r.left, right: innerWidth - r.right, top: r.top, bottom: innerHeight - r.bottom }
        if (!dragged || !side) side = left || right ? (onRight ? 'right' : 'left') : (above ? 'top' : 'bottom')
        // Keep the original edge until scrolling or resizing leaves no room for the arrow.
        if (available[side] < gap + 6) {
          side = Object.keys(available).reduce((a, b) => available[a] > available[b] ? a : b)
        }
      }
      // In narrow windows let the card scroll on the roomier side of the target.
      card.style.maxHeight =
        r && !dragged && !left && !right ? `min(var(--room-y),${Math.max(90, free)}px)` : ''
      box = card.getBoundingClientRect()
      if (dragged) return move(box.left, box.top)
      const h = Math.round(box.height)
      if (steps.isModal(step)) return move((innerWidth - w) / 2, (innerHeight - h) / 2)
      if (!r) return move(innerWidth - w - 24, innerHeight - h - 24)
      if (step.component === 'message') {
        const x = right || !left ? innerWidth - w - 24 : 24
        const y = above ? 24 : innerHeight - h - 24
        return move(x, y)
      }
      const cx = r.left + r.width / 2,
        cy = r.top + r.height / 2
      if (left || right) {
        move(onRight ? r.right + gap : r.left - w - gap, cy - h / 2)
        placeTip(side, cy - card.offsetTop)
      } else {
        move(cx - w / 2, above ? r.top - h - gap : r.bottom + gap)
        if (free >= h) placeTip(side, cx - card.offsetLeft)
      }
    }

    function show(lesson, index, canGoBack, palette, compact = false) {
      step = lesson.steps[index]
      ring.style.setProperty('--action-stroke', HostessVisuals.actionStroke(palette))
      // A browser lesson already has a working surface. Keep optional
      // background reading accessible without taking over the whole page.
      if (compact && steps.isModal(step)) step = { ...step, component: 'message' }
      moving = null
      dragged = false
      anchor = side = line = null
      tether.setAttribute('hidden', '')
      $('article').scrollTop = 0
      $('#content').scrollTop = 0
      card.dataset.component = step?.component || 'message'
      card.toggleAttribute('data-reading', !!(step?.details || step?.menuCheck))
      steps.progress($('#progress'), index, lesson.steps.length)
      $('h2').textContent = step ? step.instruction : 'Вы прошли все шаги'
      $('p').textContent = step ? step.why : lesson.title
      steps.renderImage($('#image'), step, palette)
      steps.renderDetails($('#reading'), step, compact)
      voice?.show(step, index, undefined, index >= lesson.steps.length)
      $('#back').hidden = !step || !canGoBack
      $('#back').disabled = !index
      $('#next').hidden = !step
      $('#next').textContent = steps.nextLabel(step, index, lesson.steps.length)
      $('#again').hidden = !!step
      $('a').hidden = true
      if (!step && /^https:\/\//.test(lesson.source) && URL.canParse(lesson.source)) {
        $('a').href = lesson.source
        $('a').textContent = 'Справка · ' + new URL(lesson.source).hostname
        $('a').hidden = false
      }
      const modal = steps.isModal(step)
      if (!modal) $('#content').removeAttribute('tabindex')
      if (card.matches(':modal') !== modal && card.open) card.close()
      if (modal && !card.open) {
        card.showModal()
        // Start reading at the top, with Page Down and the arrow keys on the scrollable text.
        $('#content').tabIndex = -1
        $('#content').focus({ preventScroll: true })
      } else if (!card.open) card.open = true
    }
    card.oncancel = (e) => {
      e.preventDefault()
      $('#quit').click()
    }
    card.onkeydown = (e) => {
      if (e.key === 'Escape' && !card.matches(':modal')) $('#quit').click()
    }
    handle.onpointerdown = (e) => {
      if (moving || e.button || !e.isPrimary || e.target.closest('button') || step?.component === 'intro') return
      box = card.getBoundingClientRect()
      moving = { id: e.pointerId, x: e.clientX - box.left, y: e.clientY - box.top }
      handle.setPointerCapture(e.pointerId)
    }
    function dragTo(x, y) {
      dragged = true
      move(x, y)
    }
    handle.onpointermove = (e) => {
      if (!moving || moving.id !== e.pointerId) return
      dragTo(e.clientX - moving.x, e.clientY - moving.y)
    }
    handle.onlostpointercapture = (e) => {
      if (moving?.id === e.pointerId) moving = null
    }
    return { $, card, show, layout, dragTo, voice }
  }
  globalThis.HostessStepView = Object.freeze({ mount })
})()
