// Shared by the site overlay, the side panel and the companion. Lessons are data only.
;(() => {
  if (globalThis.HostessSteps) return
  const components = ['message', 'tooltip', 'dialog', 'context', 'intro']
  const highlights = ['none', 'outline', 'spotlight']
  const challenges = ['direct', 'context', 'gesture', 'relationship', 'result']
  const visuals = ['none', 'vector', 'flow']
  const isModal = (step) => step?.component === 'dialog' || step?.component === 'intro'
  const textField = (v, limit) => (typeof v === 'string' ? [...v.trim()].slice(0, limit).join('') : '')
  // Only fixed local explanations belong here. Keep them separate from
  // lesson text so they cannot become part of the narration script.
  const menuChecks = new Map([
    ['preview', 'Хостес нашла название в списке пунктов меню.'],
    ['replay', 'Хостес проверила этот путь на обезличенной копии меню.'],
    ['simplified', 'Хостес проверила меню на копии страницы без части параметров адреса.'],
  ])
  const sameLine = (a, b) => {
    const line = text => text.replace(/\s+/gu, ' ').replace(/[.]$/u, '').trim()
    return line(a) === line(b)
  }
  function connections(data, target) {
    if (!data || typeof data.center !== 'string' || data.center.toLowerCase() !== target.toLowerCase()) return
    const safe = (v) => typeof v === 'string' && /^[\p{L}_][\p{L}\p{N} _.()-]{0,63}$/u.test(v)
    const row = (v) => Array.isArray(v) && v.length <= 50 && v.every(safe)
    if (!safe(data.center) || !row(data.incoming) || !row(data.outgoing)) return
    if (!data.incoming.length && !data.outgoing.length) return
    return { center: data.center, incoming: [...data.incoming], outgoing: [...data.outgoing] }
  }

  // Rebuild from data on both sides of the extension boundary. Never pass
  // arbitrary attributes, markup or animation parameters into the renderer.
  function drawing(input) {
    if (!Array.isArray(input) || !input.length || input.length > 40) return
    const result = []
    for (const mark of input) {
      const { shape, points, text, motion, tone } = mark || {}
      if (!['primary','secondary','ink','muted','paper','soft','tint','shade'].includes(tone) ||
          !['still','trace','appear','slide'].includes(motion) ||
          (motion === 'slide' && shape !== 'box') ||
          (motion === 'trace' && !['line','arrow','curve'].includes(shape)) ||
          typeof text !== 'string' || [...text].length > 32 || /[<>\p{Cc}]/u.test(text) ||
          !Array.isArray(points) || points.length > (shape === 'contour' ? 50 : 24) ||
          !points.every((n,i) => Number.isInteger(n) && n >= 0 && n <= (i % 2 ? 118 : 288))) return
      const [x,y,w,h,fromX,fromY] = points
      const n = points.length
      if (shape === 'box') {
        if (!w || !h || x+w > 288 || y+h > 118 || (motion === 'slide'
          ? n !== 6 || fromX+w > 288 || fromY+h > 118 : n !== 4)) return
      } else if (shape === 'disc') {
        if (n !== 3 || !w || x<w || y<w || x+w>288 || y+w>118) return
      } else if (shape === 'round') {
        if (n !== 5 || !w || !h || x+w>288 || y+h>118 || fromX>59) return
      } else if (shape === 'oval') {
        if (n !== 4 || !w || !h || x<w || y<h || x+w>288 || y+h>118) return
      } else if (shape === 'ring') {
        if (n !== 4 || !h || h>=w || x<w || y<w || x+w>288 || y+w>118) return
      } else if (shape === 'band') {
        if (![5,9].includes(n) || points.at(-1)<1 || points.at(-1)>24) return
      } else if (shape === 'contour') {
        if (n < 8 || (n-2)%6) return
      } else if (shape === 'label') {
        if (n !== 2 || !text.trim()) return
      } else if (shape === 'curve') {
        if (n !== 8) return
      } else if (!['line','arrow','area'].includes(shape) || n % 2 || n < (shape === 'area' ? 6 : 4)) return
      result.push({ shape, points:[...points], text, motion, tone })
    }
    return result
  }

  function assess(step) {
    let visual = visuals.includes(step.visual) ? step.visual : 'none'
    const challenge = challenges.includes(step.challenge) ? step.challenge :
      step.challenge == null && (validImage(step.image) || visual !== 'none' || step.imageBrief) ? 'result' :
      step.details ? 'context' : 'direct'
    const needsVisual = ['gesture', 'relationship', 'result'].includes(challenge)
    const marks = needsVisual && visual === 'vector' ? drawing(step.drawing) : undefined
    if (!needsVisual || (visual === 'vector' && !marks) || (visual === 'flow' && challenge !== 'relationship')) visual = 'none'
    const imageBrief = needsVisual ? textField(step.imageBrief, 240) : ''
    const image =
      needsVisual && validImage(step.image)
        ? { id: step.image.id, alt: step.image.alt, src: step.image.src }
        : undefined
    return { challenge, visual, imageBrief, image, ...(marks && { drawing: marks }) }
  }

  function normalize(step, index = 0) {
    const target = textField(step.target, 100)
    const also = textField(step.also, 100)
    const targeted = !!(target || also)
    const event =
      targeted && ['click', 'hover', 'scroll', 'arrowDown', 'change', 'focus'].includes(step.event)
        ? step.event
        : 'manual'
    const details = textField(step.details, 3200)
    let component = step.component
    if (targeted) {
      component = component === 'message' ? 'message' : 'tooltip'
    } else {
      const modal = isModal(step) && index === 0 && step.event === 'manual'
      component = modal ? (details ? 'intro' : 'dialog') : details ? 'context' : 'message'
    }
    let highlight = highlights.includes(step.highlight) ? step.highlight : 'outline'
    if (!targeted) highlight = 'none'
    if (event === 'click' && highlight === 'none') highlight = 'outline'
    if (component === 'message' && targeted && highlight === 'none') highlight = 'outline'
    // Never forward the input object. The viewer owns all styling and animation.
    const media = assess(step)
    if (targeted && menuChecks.has(step.menuCheck)) media.menuCheck = step.menuCheck
    const a = step.anchor
    const labels = (list, max) => Array.isArray(list) && list.length <= max &&
      list.every(s => typeof s === 'string' && s.length > 0 && s.length <= 38 &&
        !/[@<>⟦⟧\p{Cc}]|:\/\/|\d{4}|password|passcode|secret|token|парол|секрет/iu.test(s))
    if (target && ['button','summary','link','tab','menuitem','treeitem','option'].includes(a?.role) &&
        labels(a.blocks,2) && labels(a.peers,4) && labels(a.names,3)) {
      media.anchor = { role:a.role, blocks:[...a.blocks], peers:[...a.peers], names:[...a.names],
        ...(a.distinguish === true && { distinguish:true }) }
    }
    if (step.unverified === true) media.unverified = true
    if (event === 'click' && /^(?:\d{1,3}-){31}\d{1,3}$/.test(step.routeKey) &&
        typeof step.via === 'string' && step.via.trim() && step.via.length <= 85) {
      media.routeKey = step.routeKey
      media.via = step.via
    }
    if (!targeted && step.switchTab === true) media.switchTab = true
    if (event === 'click' && step.returnLink === true) media.returnLink = true
    if (event === 'click' && step.checkHeading === true && step.check &&
        (step.check === target || step.check === also)) media.checkHeading = true
    if (event === 'manual' && Number.isInteger(step.embedded?.slot) && step.embedded.slot >= 0 &&
        step.embedded.slot < 64 && /^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i.test(step.embedded.document) &&
        target.endsWith(' ⟦Панель ' + (step.embedded.slot + 1) + '⟧'))
      media.embedded = { slot: step.embedded.slot, document: step.embedded.document }
    if (targeted && typeof step.section === 'string' && step.section.length <= 85 &&
        !/[\u0000-\u001f⟦⟧]/.test(step.section)) media.section = step.section.trim()
    if (event === 'manual' && /^[a-f0-9]{64}$/.test(step.board?.hash) &&
      Array.isArray(step.board.box) && step.board.box.length === 4 &&
      step.board.box.every(v => Number.isFinite(v) && v >= 0 && v <= 1)) {
      media.board = {hash:step.board.hash, box:step.board.box.slice()}
    }
    if (event === 'click' && /^(?:\d{1,3}-){31}\d{1,3}$/.test(step.destination))
      media.destination = step.destination
    if (media.visual === 'flow' && event === 'manual')
      media.connections = connections(step.connections, target)
    // A group describes a single read-only step. It never broadens the
    // set of controls that can complete a gesture.
    const related = step.relatedTargets
    if (step.event === 'manual' && target && !step.check && !media.board && !media.embedded &&
        media.visual !== 'flow' && !target.endsWith(' ⟦Столбцы⟧') &&
        Array.isArray(related) && related.length > 0 && related.length <= 3 &&
        related.every(s => typeof s === 'string' && s.trim() && [...s].length <= 100 && !/[<>\p{Cc}]/u.test(s)) &&
        new Set([target,...related].map(s => s.trim().toLowerCase())).size === related.length + 1) {
      media.relatedTargets = related.map(s => s.trim())
      if (highlight === 'none') highlight = 'outline'
    }
    const instruction = textField(step.instruction, 240)
    const why = textField(step.why, 400)
    return {
      instruction,
      why: sameLine(instruction, why) ? '' : why,
      check: textField(step.check, 100),
      target,
      also: media.relatedTargets ? '' : also,
      component,
      highlight,
      event,
      details,
      ...media,
    }
  }
  function nextLabel(step, index, length) {
    if (!step) return 'Повторить'
    if (step.switchTab) return 'Перейти'
    if (isModal(step) && length > 1) return 'Начать'
    if (step.event !== 'manual') return 'Я сделал'
    return index === length - 1 ? 'Готово' : 'Далее'
  }
  function progress(container, index, length) {
    // Group only the marks when the lesson outgrows the header. The first
    // paint can happen before the overlay dialog has a measurable width.
    const capacity = Math.max(1, Math.floor((container.clientWidth || 240) / 10))
    const marks = Math.min(length, capacity)
    const current = length ? Math.floor(index * marks / length) : 0
    container.replaceChildren(
      ...Array.from({ length: marks }, (_, j) => {
        const part = document.createElement('i')
        part.className = j < current ? 'past' : j === current ? 'current' : ''
        return part
      }),
    )
    const label = index < length ? 'Шаг ' + (index + 1) + ' из ' + length : 'Урок завершён'
    if (container.getAttribute('role') === 'progressbar') {
      container.setAttribute('aria-valuenow', Math.min(index + 1, length))
      container.setAttribute('aria-valuemax', length)
      container.setAttribute('aria-valuetext', label)
    }
    return label
  }
  // Only the illustration skill supplies a finished raster. No network, HTML or SVG from a lesson.
  function validImage(image) {
    return (
      !!image &&
      typeof image.id === 'string' &&
      /^[a-zA-Z0-9_-]{1,80}$/.test(image.id) &&
      typeof image.alt === 'string' &&
      !!image.alt.trim() &&
      image.alt.length <= 320 &&
      typeof image.src === 'string' &&
      image.src.length <= 262144 &&
      /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(image.src)
    )
  }
  function renderImage(slot, step, palette) {
    slot.replaceChildren()
    slot.hidden = true
    if (!step) return
    const fallback = () => {
      const graph = step.visual === 'flow' && connections(step.connections, step.target)
      const marks = step.visual === 'vector' && drawing(step.drawing)
      if (!graph && !marks) return
      globalThis.HostessVisuals.render(slot, marks, palette, graph, step.imageBrief || step.instruction)
      slot.hidden = false
    }
    const image = step.image
    if (!validImage(image)) return fallback()
    const img = new Image()
    img.style.filter = 'grayscale(1)'
    img.alt = image.alt
    img.draggable = false
    img.referrerPolicy = 'no-referrer'
    img.onload = () => {
      if (img.parentNode === slot && img.naturalWidth && img.naturalHeight) slot.hidden = false
    }
    img.onerror = () => {
      if (img.parentNode !== slot) return
      img.remove()
      fallback()
    }
    slot.append(img)
    img.src = image.src
  }

  function renderDetails(slot, step, collapsed = false) {
    slot.replaceChildren()
    const note = menuChecks.get(step?.menuCheck)
    slot.hidden = !step?.details && !note
    if (slot.hidden) return
    const text = document.createElement('div')
    text.textContent = [step.details, note].filter(Boolean).join('\n\n')
    if (collapsed || step.target || step.also) {
      const more = document.createElement('details')
      const label = document.createElement('summary')
      label.textContent = step.details ? 'Подробнее' : 'Как это проверили'
      const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
      chevron.setAttribute('viewBox', '0 0 24 24')
      chevron.setAttribute('width', '16')
      chevron.setAttribute('height', '16')
      chevron.setAttribute('aria-hidden', 'true')
      chevron.innerHTML = '<path d="m6 9 6 6 6-6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>'
      label.append(chevron)
      more.append(label, text)
      slot.append(more)
    } else slot.append(text)
  }
  globalThis.HostessSteps = Object.freeze({
    components: Object.freeze(components),
    highlights: Object.freeze(highlights),
    challenges: Object.freeze(challenges),
    visuals: Object.freeze(visuals),
    isModal,
    normalize,
    progress,
    nextLabel,
    validImage,
    renderImage,
    renderDetails,
  })
})()
