// Render the current lesson's validated local drawing. No asset registry or cross-lesson cache.
;(() => {
  if (globalThis.HostessVisuals) return
  const defaults = Object.freeze(['#202020', '#858585'])
  const valid = (s) => typeof s === 'string' && /^#[0-9a-f]{6}$/i.test(s)
  const rgb = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16))
  const hex = (values) => '#' + values.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
  const mix = (a, b, t) => hex(rgb(a).map((v, i) => v * (1 - t) + rgb(b)[i] * t))
  const normalize = (pair) =>
    Array.isArray(pair) && pair.length === 2 && pair.every(valid) ? pair : defaults
  // The neutral illustration defaults are not a site palette. An explicitly
  // declared dark primary can have exactly the same RGB as that default.
  function actionStroke(palette) {
    const pair = normalize(palette)
    return pair === defaults || Math.min(...rgb(pair[0])) >= 230 ? '#635bff' : pair[0]
  }

  function luminance(color) {
    const [r, g, b] = color.map(v => v / 255).map(c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4)
    return r * .2126 + g * .7152 + b * .0722
  }

  // Convert CSS paints (including OKLCH and P3) without reading any page pixels.
  let ctx
  function rgba(raw) {
    const match = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(raw)
    if (match) return [+match[1], +match[2], +match[3], Number(match[4] ?? 1)]
    if (!ctx) {
      const swatch = document.createElement('canvas')
      swatch.width = swatch.height = 1
      ctx = swatch.getContext('2d', { willReadFrequently: true })
      if (!ctx) return [0, 0, 0, 0]
    }
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = 'transparent'
    ctx.fillStyle = raw
    ctx.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
    return [r, g, b, a / 255]
  }

  function canvasColor(doc) {
    // An unstyled page has a light canvas even on a dark desktop.
    const win = doc.defaultView
    let scheme = win.getComputedStyle(doc.documentElement).colorScheme
    if (scheme === 'normal') scheme = doc.querySelector('meta[name="color-scheme" i]')?.content || ''
    const modes = scheme.toLowerCase().split(/\s+/)
    return modes.includes('dark') && (!modes.includes('light') || win.matchMedia('(prefers-color-scheme: dark)').matches)
      ? 0 : 255
  }

  function focusStroke(target, inside = false) {
    // The outline sits outside the control. Resolve the surrounding surface
    // after CSS variables, including transparent panels and slotted controls.
    const parent = el => el.assignedSlot || el.parentElement || el.getRootNode().host ||
      (el.ownerDocument !== document && el.ownerDocument.defaultView?.frameElement)
    const color = [0, 0, 0]
    let remaining = 1, bounds
    for (let el = inside ? target : parent(target); el; el = parent(el)) {
      const doc = el.ownerDocument
      const css = doc.defaultView.getComputedStyle(el)
      if (css.display === 'contents' || css.backgroundColor === 'rgba(0, 0, 0, 0)') continue
      // A tight wrapper may paint the button itself but end before the ring.
      if (!inside && doc === target.ownerDocument && el !== doc.body && el !== doc.documentElement) {
        bounds ??= target.getBoundingClientRect()
        const box = el.getBoundingClientRect()
        if (bounds.left - box.left < 5 && box.right - bounds.right < 5 &&
            bounds.top - box.top < 5 && box.bottom - bounds.bottom < 5) continue
      }
      const paint = rgba(css.backgroundColor)
      const weight = remaining * paint[3]
      for (let i = 0; i < 3; i++) color[i] += weight * paint[i]
      remaining -= weight
      if (remaining <= 0) break
    }
    if (remaining > 0) {
      const base = canvasColor(document)
      for (let i = 0; i < 3; i++) color[i] += remaining * base
    }
    const light = luminance(color) + .05
    return light / .05 >= 1.05 / light ? '#000' : '#fff'
  }

  // Keep only two opaque RGB values.
  function readPalette(doc = document) {
    const win = doc.defaultView
    function paint(raw, explicit = false) {
      let s = raw?.trim()
      if (!s || s.length > 120) return
      if (/^[\d.]+\s+[\d.]+%\s+[\d.]+%$/.test(s)) s = 'hsl(' + s + ')'
      if (/^\d+[, ]+\d+[, ]+\d+$/.test(s)) s = 'rgb(' + s + ')'
      if (!CSS.supports('color', s)) return
      const [r, g, b, a] = rgba(s)
      const spread = Math.max(r, g, b) - Math.min(r, g, b)
      if (a > 190 / 255 && (explicit || spread >= 26)) return hex([r, g, b])
    }
    const roots = [doc.documentElement, doc.body].filter(Boolean).map((el) => win.getComputedStyle(el))
    function token(names, explicit = false) {
      for (const name of names)
        for (const css of roots) {
          const color = paint(css.getPropertyValue('--' + name), explicit)
          if (color) return color
        }
    }
    const primary = token([
      'color-primary',
      'primary',
      'primary-color',
      'brand-primary',
      'brand-color',
      'brand',
      'color-brand',
      'primary-500',
      'bs-primary',
      'el-color-primary',
      'ks-primary',
      'ks-content-link',
      'bs-primary-rgb',
      'md-sys-color-primary',
    ], true)
    const secondary = token([
      'color-secondary',
      'secondary',
      'secondary-color',
      'brand-secondary',
      'color-accent',
      'accent',
      'accent-color',
      'secondary-500',
      'bs-secondary',
      'md-sys-color-secondary',
    ])
    if (primary && secondary && primary !== secondary) return [primary, secondary]
    const meta = [...doc.querySelectorAll('meta[name="theme-color"]')].find(
      (el) => !el.media || win.matchMedia(el.media).matches,
    )
    const colors = new Map()
    const add = (raw, weight) => {
      const color = paint(raw)
      if (color) colors.set(color, (colors.get(color) || 0) + weight)
    }
    const controls = doc.querySelectorAll(
      'button, [role="button"], a[href], [aria-selected="true"], [aria-current="page"]',
    )
    for (let i = 0; i < Math.min(48, controls.length); i++) {
      const el = controls[i]
      const css = win.getComputedStyle(el)
      if (!el.getClientRects().length || css.visibility !== 'visible') continue
      add(css.backgroundColor, el.matches('button, [role="button"]') ? 6 : 3)
      add(css.color, 1)
      if (css.borderTopWidth !== '0px') add(css.borderTopColor, 1)
    }
    const ranked = [...colors.keys()].sort((a, b) => colors.get(b) - colors.get(a))
    const first = primary || paint(meta?.content) || ranked[0] || secondary
    if (!first) return defaults
    const different = (c) => c && Math.hypot(...rgb(c).map((v, i) => v - rgb(first)[i])) > 65
    const second = [secondary, ...ranked].find(different)
    if (second) return [first, second]
    // A single brand color can also supply a lighter or deeper companion.
    return [first, mix(first, rgb(first).reduce((a, b) => a + b) > 470 ? '#171717' : '#ffffff', 0.46)]
  }

  const style = `
    .hostess-art {position:relative}
    .hostess-scene {
      --primary:#202020;--secondary:#858585;
      display:block;width:100%;max-height:208px;
      stroke-linecap:round;stroke-linejoin:round
    }
    .hostess-art .hv-toggle {
      position:absolute;right:4px;bottom:4px;display:grid;place-items:center;
      width:25px;height:25px;padding:0;border-radius:50%;background:#fff;color:#222;
      border:1px solid #0002;cursor:pointer;opacity:0
    }
    .hostess-art:hover .hv-toggle,.hostess-art .hv-toggle:focus-visible {opacity:1}
    .hostess-art .hv-toggle:hover {background:#ececec}
    @media (hover:none){.hostess-art .hv-toggle{opacity:1}}
    @media (prefers-reduced-motion:reduce){.hostess-art .hv-toggle{display:none}}
    @media (prefers-reduced-motion:no-preference) {
      .hostess-scene [data-run] {animation:hv-run 3.8s cubic-bezier(.6,0,.25,1) infinite}
      .hostess-scene [data-drag] {animation:hv-drag 3.8s cubic-bezier(.65,0,.25,1) infinite}
      .hostess-scene [data-done] {animation:hv-done 3.8s linear infinite}
      .hostess-art[data-paused] .hostess-scene * {animation-play-state:paused}
      @keyframes hv-run {
        0%,9% {stroke-dashoffset:16;opacity:0}
        14%,51% {opacity:1}
        57%,100% {stroke-dashoffset:-100;opacity:0}
      }
      @keyframes hv-drag {
        0%,14% {transform:translate(var(--dx),var(--dy));opacity:1}
        54%,86% {transform:translateX(0);opacity:1}
        93% {transform:translateX(0);opacity:0}
        94% {transform:translate(var(--dx),var(--dy));opacity:0}
        100% {transform:translate(var(--dx),var(--dy));opacity:1}
      }
      @keyframes hv-done {0%,48%,94%,100%{opacity:0} 55%,86%{opacity:1}}
    }`

  const primary = 'var(--primary)'
  const secondary = 'var(--secondary)'
  const item = (tag, attrs, parent) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [key, val] of Object.entries(attrs)) node.setAttribute(key, val)
    parent.append(node)
    return node
  }

  const tones = { primary, secondary, ink:'#222222', muted:'#999999', paper:'#ffffff', soft:'#c9c9c9' }
  function line(parent, d, stroke, trace) {
    item('path', { d, fill:'none', stroke, 'stroke-width':1.7 }, parent)
    if (trace) item('path', {
      d, fill:'none', pathLength:100, 'data-run':'', 'stroke-dasharray':'16 110',
      'stroke-dashoffset':-35, stroke:stroke === secondary ? primary : secondary, 'stroke-width':3.6,
    }, parent)
  }

  function textAt(parent, text, fill, x, y, width) {
    if (!text || width < 6) return
    const label = item('text', {
      x, y:y+4, fill, 'font-size':11, 'font-family':'system-ui,sans-serif',
      'font-weight':550, 'text-anchor':'middle',
    }, parent)
    label.textContent = text
    // A tooltip can be measured before the browser has opened its dialog.
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.font = '550 11px system-ui,sans-serif'
    const size = ctx.measureText(text).width
    if (size <= width) return
    if (size > width * 1.25) {
      const chars = Array.from(text)
      while (chars.length && ctx.measureText(chars.join('')+'…').width > width) chars.pop()
      label.textContent = chars.join('')+'…'
      item('title', {}, parent).textContent = text
    } else {
      label.setAttribute('lengthAdjust','spacingAndGlyphs')
      label.setAttribute('textLength',width)
    }
  }

  // Trim both ends of each corner equally. Quadratic joins also soften
  // polygon silhouettes in lessons saved before cubic fills were available.
  function roundedArea(points) {
    const n = points.length
    let d = ''
    for (let i = 0; i < n; i += 2) {
      const x = points[i], y = points[i+1]
      const a = (i+n-2)%n, b = (i+2)%n
      const length = j => Math.hypot(points[j]-x,points[j+1]-y)
      const trim = Math.min(4,length(a)*.24,length(b)*.24)
      const edge = j => {
        const t = trim / (length(j) || 1)
        return (x+(points[j]-x)*t)+' '+(y+(points[j+1]-y)*t)
      }
      d += (i ? 'L' : 'M') + edge(a) + 'Q' + x+' '+y+' '+edge(b)
    }
    return d+'Z'
  }
  function draw(svg, marks, palette) {
    const paints = { ...tones, tint:mix(palette[0],'#ffffff',.68), shade:mix(palette[0],'#101022',.56) }
    const colors = { ...paints, primary:palette[0], secondary:palette[1] }
    for (const { shape, points, text, tone, motion } of marks) {
      const [x,y,w,h,fromX,fromY] = points
      const group = item('g', {}, svg)
      if (motion === 'appear') group.setAttribute('data-done','')
      if (motion === 'slide') {
        group.setAttribute('data-drag','')
        group.style.setProperty('--dx', (fromX-x)+'px')
        group.style.setProperty('--dy', (fromY-y)+'px')
      }
      const fill = paints[tone]
      if (shape === 'label') {
        textAt(group,text,fill,x,y,2*Math.min(x,288-x))
      } else if (shape === 'box' || shape === 'disc') {
        const box = shape === 'box'
        if (box) item('rect',{ x,y,width:w,height:h,rx:Math.min(8,h/3,w/3),fill },group)
        else item('circle',{ cx:x,cy:y,r:w,fill },group)
        const ink = luminance(rgb(colors[tone])) > .18 ? '#111' : '#fff'
        textAt(group,text,ink,box ? x+w/2 : x,box ? y+h/2 : y,(box ? w : w*2)-6)
      } else if (shape === 'round') {
        item('rect',{ x,y,width:w,height:h,rx:Math.min(fromX,w/2,h/2),fill },group)
      } else if (shape === 'oval') {
        item('ellipse',{ cx:x,cy:y,rx:w,ry:h,fill },group)
      } else if (shape === 'ring') {
        item('circle',{ cx:x,cy:y,r:w-h/2,fill:'none',stroke:fill,'stroke-width':h },group)
      } else if (shape === 'band') {
        const d = 'M'+x+' '+y+(points.length === 9 ? 'C' : 'L')+points.slice(2,-1).join(' ')
        item('path',{ d,fill:'none',stroke:fill,'stroke-width':points.at(-1) },group)
      } else if (shape === 'contour' || shape === 'area') {
        const d = shape === 'area' ? roundedArea(points) : 'M'+x+' '+y+'C'+points.slice(2).join(' ')+'Z'
        item('path',{ d,fill },group)
      } else {
        const d = 'M'+x+' '+y+(shape === 'curve' ? 'C' : 'L')+points.slice(2).join(' ')
        line(group,d,fill,motion === 'trace')
        if (shape === 'arrow') {
          const [a,b,u,v] = points.slice(-4)
          const angle = Math.atan2(v-b,u-a)*180/Math.PI
          item('path',{d:'M-5 -4L0 0L-5 4',fill:'none',stroke:fill,'stroke-width':1.8,
            transform:'translate('+u+' '+v+') rotate('+angle+')'},group)
        }
      }
    }
  }

  // Draw the observed neighbourhood of the highlighted node. Columns
  // represent direct predecessors and successors, including branches.
  function diagram(svg, { center, incoming, outgoing }) {
    const describe = [
      incoming.length && 'Входящие связи от ' + incoming.join(', '),
      'Текущий узел ' + center,
      outgoing.length && 'Исходящие связи к ' + outgoing.join(', '),
    ]
    svg.setAttribute('aria-label', describe.filter(Boolean).join('. '))
    const rows = (names) => (names.length > 3 ? [...names.slice(0, 2), 'Ещё ' + (names.length - 2)] : names)
    const left = rows(incoming),
      right = rows(outgoing)
    const both = left.length && right.length
    const width = both ? 74 : 108
    const first = 8 + width / 2,
      last = 288 - first
    const mid = both ? 144 : left.length ? last : first
    const points = [{ x: mid, y: 59, name: center, focus: true }]
    for (const [column, x] of [
      [left, first],
      [right, last],
    ]) {
      column.forEach((name, i) => {
        const y = 59 + (i - (column.length - 1) / 2) * 35
        const [x1, y1, x2, y2] =
          x < mid ? [x + width / 2, y, mid - width / 2 - 3, 59] : [mid + width / 2, 59, x - width / 2 - 3, y]
        const bend = (x1 + x2) / 2
        line(svg, `M${x1} ${y1}C${bend} ${y1} ${bend} ${y2} ${x2} ${y2}`, tones.muted, true)
        line(svg, `M${x2 - 4} ${y2 - 3}l4 3-4 3`, "#555", false)
        points.push({ x, y, name })
      })
    }
    for (const { x, y, name, focus } of points) {
      const group = item('g', { transform: `translate(${x} ${y})` }, svg)
      item('title', {}, group).textContent = name
      item(
        'rect',
        {
          x: -width / 2,
          y: -14,
          width,
          height: 28,
          rx: 8,
          fill: '#fff',
          stroke: focus ? primary : '#bcbcbc',
          'stroke-width': focus ? 2.3 : 1,
        },
        group,
      )
      textAt(group,name,'#181818',0,0,width-10)
    }
  }

  function render(slot, marks, palette, connections, alt) {
    const art = document.createElement('div')
    art.className = 'hostess-art'
    art.innerHTML = `<style>${style}</style>
      <svg class="hostess-scene" role="img" viewBox="0 0 288 118" xmlns="http://www.w3.org/2000/svg">
      </svg>
      <button type="button" class="hv-toggle">
        <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path/></svg>
      </button>`
    const svg = art.querySelector('.hostess-scene')
    const [first, second] = normalize(palette)
    svg.style.setProperty('--primary', first)
    svg.style.setProperty('--secondary', second)
    if (connections) diagram(svg,connections)
    else {
      svg.setAttribute('aria-label',alt)
      draw(svg,marks,[first,second])
    }
    const button = art.querySelector('button')
    if (!svg.querySelector('[data-run],[data-done],[data-drag]')) button.remove()
    function paused(value) {
      art.toggleAttribute('data-paused', value)
      button.title = value ? 'Продолжить анимацию' : 'Приостановить анимацию'
      button.setAttribute('aria-label', button.title)
      button.querySelector('path').setAttribute('d', value ? 'M4 2v12l10-6Z' : 'M4 3h3v10H4zM9 3h3v10H9z')
    }
    paused(false)
    button.onclick = () => paused(!art.hasAttribute('data-paused'))
    slot.replaceChildren(art)
  }
  globalThis.HostessVisuals = Object.freeze({ readPalette, render, normalize, actionStroke, focusStroke })
})()
