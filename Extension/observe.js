// Runs in Chromium's isolated world. Never read field values, page body,
// arbitrary attributes or HTML. Check the same element immediately at click.
function observe(url, offset, action, menuOnly, anonymous = false, findIcon = null, visit = false) {
  // Playwright passes a single structured argument in its disposable context.
  if (Array.isArray(url)) [url, offset, action, menuOnly, anonymous] = url
  if (location.href !== url || (action && !anonymous)) return
  // Only the worker can request a gesture, in its own inactive document.
  if (visit && (window !== top || (action && document.hasFocus()))) return
  const embedded = findIcon?.embedded
  if (embedded) {
    if (
      window === top ||
      parent !== top ||
      location.ancestorOrigins[0] !== embedded.parent ||
      parent[embedded.slot] !== window ||
      location.origin !== self.origin
    )
      return
    findIcon = null
  }
  const custom = ':is(div,span,li):is([onclick],[tabindex="0"]):not([role])'
  const interactive =
    'a[href],button,summary,[role=tab],[role=button],[role=menuitem],[role=link],[role=treeitem],[role=combobox],' +
    custom
  const scrollRegion =
    ':is([role=list],[role=grid],[role=listbox],[role=tree],[role=menu],[role=feed],ul,ol,section,div):is([aria-label],[aria-labelledby]):not([role=button],[role=tab],[role=menuitem],[role=link])'
  const searchField = 'input[type=search],input[role=searchbox]:is([type=text],:not([type]))'
  // These input types display a caption in place of an editable value.
  // A standalone type=button may be a menu. Submits, resets, images and
  // anything associated with a form remain read-only destinations.
  const inputButton = 'input:is([type=button],[type=submit],[type=reset],[type=image])'
  const namedControls =
    interactive +
    ',h1,h2,h3,[role=heading],label,[role=switch],[role=checkbox],[role=combobox],[role=option],[role=treeitem],' +
    searchField +
    ',' +
    inputButton
  const flyout = ':is(ul,ol,[role=menu],[role=menubar])'
  const navGroup =
    ':is(nav,[role=navigation],[role=menubar]) :is(div,li,span):not([role]):has(> ' + flyout + ')'
  const headerRow = 'thead > tr:has(> th),[role=row]:has(> [role=columnheader])'
  const selector = namedControls + ',' + scrollRegion + ',' + navGroup + ',' + headerRow
  const privateArea =
    'input,textarea,select,[contenteditable],[role=textbox],iframe,canvas,video,[data-hostess]'
  const unsafe =
    /(?:clear|empty|purge|очист|archive|pause|stop|resume|block|purge|export|transfer|архив|останов|удалить|перевести|заблокир|приостанов|delete|remove|log.?out|sign.?out|revoke|reset|apply|submit|send|save|upload|download|publish|install|confirm|purchase|checkout|create|execute|trigger|run\b|start|enable|disable|toggle|copy|удал|выйти|выход|сохран|примен|отправ|оплат|купить|подтверд|измен|загруз|созда|запуст|включ|отключ|сброс|публиков|выполн)/i
  // A plural section or a history tab can contain an action verb.
  // Match the entire noun phrase, only on explicit navigation controls.
  // This never overrides form/disabled checks or the route policy.
  const sectionName =
    /^(?:getting started|quick[ -]?start|(?:run|trigger|execution|download|upload|export|import|installation|transfer|deployment|version|change|payment|order)[ -]history|(?:(?:my|all|saved|archived|disabled|enabled|published|installed|recent) )?(?:triggers|runs|downloads|uploads|exports|imports|transfers|versions|items|views|filters|searches|reports|tasks|flows|workflows|projects|integrations|templates|extensions|plugins|dashboards)|archived|published|saved|enabled|disabled|история (?:запусков|выполнений|заказов|изменений|платежей|загрузок)|(?:архивные|отключённые|сохранённые|установленные|опубликованные)(?: (?:отчёты|задачи|фильтры|объекты|процессы|проекты|шаблоны|версии|триггеры|расширения))?)(?: \(\d{1,3}\))?$/i
  function section(el, label) {
    // In documentation, "Installation" is a chapter. Only a plain link
    // gets this exception. Its URL is still checked by hostessRoute.
    if (
      el.matches('a[href]:not([onclick],[download],[ping],[aria-haspopup],[aria-expanded],[role=button])') &&
      /^(?:installation(?: guide| instructions)?|start here|get started|quick[ -]?start guide|начать работу|с чего начать|руководство по установке)$/i.test(
        label,
      )
    )
      return true
    return (
      sectionName.test(label) &&
      el.matches(
        'a[href],[role=tab],[role=menuitem],[aria-controls],[aria-haspopup=menu],[aria-expanded=false],details > summary',
      )
    )
  }
  const controls = []
  const frameControls = new Map()
  const rects = []
  const matches = []
  // An unlabeled control is identified by geometry. Local sprites are read
  // without inserting a clone, following an external reference or fetching.
  // The same key also locates the exact icon in the lesson.
  let iconCount = 0
  const primitives = 'path,rect,line,circle,polyline,polygon,ellipse'
  const excluded = 'text,image,foreignObject,script,style,pattern,animate,set'
  function vectorParts(svg) {
    if (svg.querySelector(excluded)) return []
    const result = []
    for (const element of svg.querySelectorAll(primitives + ',use')) {
      if (element.closest('defs,symbol,clipPath,mask,marker')) continue
      const style = getComputedStyle(element)
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue
      const screen = element.getScreenCTM()
      if (!screen) continue
      if (element.localName !== 'use') {
        result.push({ shape: element, style, m: screen })
      } else {
        const ref = element.href?.baseVal
        if (!/^#[^#\s]{1,120}$/.test(ref)) return []
        const def = element.getRootNode().getElementById(ref.slice(1))
        if (!def || !def.matches(primitives + ',symbol,g,svg') || def.querySelector(excluded + ',use'))
          return []
        let matrix = screen.translate(element.x.baseVal.value, element.y.baseVal.value)
        const box = def.viewBox?.baseVal
        if (box?.width && box.height) {
          const w = element.width.baseVal.value || svg.viewBox.baseVal.width || svg.width.baseVal.value
          const h = element.height.baseVal.value || svg.viewBox.baseVal.height || svg.height.baseVal.value
          const ratio = Math.min(w / box.width, h / box.height)
          matrix = matrix
            .translate((w - ratio * box.width) / 2, (h - ratio * box.height) / 2)
            .scale(ratio)
            .translate(-box.x, -box.y)
        }
        for (const shape of def.matches(primitives) ? [def] : def.querySelectorAll(primitives)) {
          let m = matrix
          const parents = []
          for (let p = shape; p && p !== def.parentElement; p = p.parentElement) parents.unshift(p)
          if (parents.length > 12 || result.length >= 20) return []
          const paint = {}
          for (const p of parents) {
            const transforms = p.transform?.baseVal
            if (transforms?.numberOfItems > 12) return []
            for (let n = 0; n < transforms?.numberOfItems; n++) m = m.multiply(transforms.getItem(n).matrix)
            for (const name of ['fill', 'stroke', 'fill-rule', 'stroke-width', 'stroke-linecap']) {
              const val = p.style?.getPropertyValue(name) || p.getAttribute(name)
              if (val) paint[name] = val
            }
          }
          result.push({
            shape,
            m,
            style: {
              fill: paint.fill || style.fill,
              stroke: paint.stroke || style.stroke,
              fillRule: paint['fill-rule'] || style.fillRule,
              strokeWidth: paint['stroke-width'] || style.strokeWidth,
              strokeLinecap: paint['stroke-linecap'] || style.strokeLinecap,
            },
          })
        }
      }
      if (result.length > 20) return []
    }
    return result
  }
  // Accept only tiny icon-like bitmaps inside unnamed controls. Keep a binary
  // silhouette, never image bytes, colours, arbitrary canvases or page pixels.
  function paintSilhouette(source, ctx) {
    const w = source.naturalWidth ?? source.width,
      h = source.naturalHeight ?? source.height
    const r = source.getBoundingClientRect()
    if (
      Math.min(w, h) < 8 ||
      Math.max(w, h) > 96 ||
      Math.max(r.width, r.height) > 64 ||
      w / h < 0.65 ||
      w / h > 1.55 ||
      Math.abs(r.width / r.height - w / h) > 0.2 ||
      source.closest('[role=img][aria-label],picture,[hidden]') ||
      /(?:avatar|profile|photo|captcha|qr[-_]?code|account|person|user)/i.test(
        [
          source.id,
          source.className,
          source.parentElement?.className,
          source.currentSrc?.split('?')[0]?.slice(0, 180),
        ].join(' '),
      )
    )
      return false
    if (source.localName === 'img' && !iconSrc(source)) return false
    const size = 34 / Math.max(w, h)
    ctx.drawImage(source, 20 - (w * size) / 2, 20 - (h * size) / 2, w * size, h * size)
    const pixels = ctx.getImageData(0, 0, 40, 40)
    const data = pixels.data
    const colors = new Set()
    let opaque = 0
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 245) continue
      opaque++
      colors.add(((data[i] >> 5) << 6) | ((data[i + 1] >> 5) << 3) | (data[i + 2] >> 5))
      if (colors.size > 10) return false
    }
    const solid = opaque > w * h * size * size * 0.9
    const corner = (Math.round(21 - (h * size) / 2) * 40 + Math.round(21 - (w * size) / 2)) * 4
    let count = 0
    for (let i = 0; i < data.length; i += 4) {
      const visible =
        data[i + 3] >= 128 &&
        (!solid || Math.max(...[0, 1, 2].map((k) => Math.abs(data[i + k] - data[corner + k]))) > 85)
      if (visible) count++
      data[i + 3] = visible ? 255 : 0
    }
    if (count < 18 || count > 680) return false
    for (let i = 0; i < data.length; i += 4) data[i] = data[i + 1] = data[i + 2] = 17
    ctx.putImageData(pixels, 0, 0)
    return true
  }
  function iconSrc(img) {
    if (!img.complete || !img.naturalWidth || !img.currentSrc) return
    if (/^data:image\/(?:png|svg\+xml|webp)[;,]/i.test(img.currentSrc)) return 'data:'
    const u = new URL(img.currentSrc)
    if (
      u.origin === location.origin &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      u.href.length <= 360 &&
      /\.(?:png|webp|svg)$/i.test(u.pathname)
    )
      return u.href
  }
  const bitmapSources = new Set()
  function glyph(el) {
    if (!el.matches(interactive) || el.closest('form,[contenteditable]')) return
    const svg = el.querySelector('svg')
    const source = svg || el.querySelector('img,canvas')
    if (!source || iconCount >= 32) return
    const bounds = source.getBoundingClientRect()
    if (!bounds.width || !bounds.height || Math.max(bounds.width, bounds.height) > 96) return
    try {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 40
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      ctx.fillStyle = ctx.strokeStyle = '#111'
      const scale = 36 / Math.max(bounds.width, bounds.height)
      let ink = false
      if (!svg && !paintSilhouette(source, ctx)) return
      for (const { shape, style, m } of svg ? vectorParts(svg) : []) {
        ctx.setTransform(
          scale * m.a,
          scale * m.b,
          scale * m.c,
          scale * m.d,
          20 + scale * (m.e - bounds.left - bounds.width / 2),
          20 + scale * (m.f - bounds.top - bounds.height / 2),
        )
        const path = new Path2D()
        const n = (key) => shape[key]?.baseVal?.value || 0
        if (shape.localName === 'path') {
          const d = shape.getAttribute('d')
          if (!d || d.length > 2048) return
          path.addPath(new Path2D(d))
        } else if (shape.localName === 'line') {
          path.moveTo(n('x1'), n('y1'))
          path.lineTo(n('x2'), n('y2'))
        } else if (shape.localName === 'rect') {
          path.roundRect(n('x'), n('y'), n('width'), n('height'), n('rx'))
        } else if (shape.points) {
          if (shape.points.length > 50) return
          for (const p of shape.points) path.lineTo(p.x, p.y)
          if (shape.localName === 'polygon') path.closePath()
        } else path.ellipse(n('cx'), n('cy'), n('r') || n('rx'), n('r') || n('ry'), 0, 0, Math.PI * 2)
        if (style.fill !== 'none') ctx.fill(path, style.fillRule)
        if (style.stroke !== 'none') {
          ctx.lineWidth = parseFloat(style.strokeWidth) || 1
          ctx.lineCap = style.strokeLinecap
          ctx.stroke(path)
        }
      }
      let hash = 2166136261
      const data = ctx.getImageData(0, 0, 40, 40).data
      for (let i = 3; i < data.length; i += 4) {
        if (data[i]) ink = true
        hash = Math.imul(hash ^ (data[i] >>> 5), 16777619)
      }
      if (!ink) return
      if (!anonymous && !findIcon && source.localName === 'img' && !source.currentSrc.startsWith('data:'))
        bitmapSources.add(source.currentSrc)
      iconCount++
      const code = Array.from({ length: 8 }, (_, i) =>
        String.fromCharCode(97 + ((hash >>> (i * 4)) & 15)),
      ).join('')
      return { label: 'Значок ' + code, png: action || findIcon ? undefined : canvas.toDataURL() }
    } catch {
      return
    }
  }
  // Labels and headings can be visible without accepting pointer events.
  // checkVisibility also accounts for opacity on their ancestors. Do not
  // require viewport intersection here, since the lesson can scroll to them.
  function rendered(el) {
    if (el.checkVisibility) return el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
    return !!el.getClientRects().length && getComputedStyle(el).visibility === 'visible' &&
      getComputedStyle(el).opacity !== '0'
  }
  // A blocking dialog also hides the page's headings from a lesson, even
  // when the browser still paints them through the backdrop.
  const modals = new Map()
  function visibleBox(el) {
    const doc = el.ownerDocument
    if (!modals.has(doc)) {
      const modal = doc.querySelector('dialog:modal') ||
        [...doc.querySelectorAll('[role=dialog][aria-modal=true],[role=alertdialog][aria-modal=true]')]
          .find(node => !node.closest('[aria-hidden=true],[inert]') && rendered(node))
      modals.set(doc, modal)
    }
    const modal = modals.get(doc)
    return (!modal || modal.contains(el) || modal.contains(el.getRootNode().host)) && rendered(el)
  }
  function reachable(el) {
    if (!visibleBox(el)) return false
    const r = el.getBoundingClientRect()
    if (!r.width || !r.height) return false
    const root = el.getRootNode()
    const doc = el.ownerDocument
    // In quirks mode the root element's height can be the length of the
    // entire document, while elementFromPoint still takes viewport pixels.
    const left = Math.max(0, r.left),
      right = Math.min(doc.defaultView.innerWidth, doc.documentElement.clientWidth, r.right)
    const top = Math.max(0, r.top),
      bottom = Math.min(doc.defaultView.innerHeight, doc.documentElement.clientHeight, r.bottom)
    // An off-screen element may need scrolling. The browser checks the actual
    // pointer position again after scrolling and before sending the click.
    if (right <= left || bottom <= top) return true
    return [
      [0.5, 0.5],
      [0.18, 0.25],
      [0.82, 0.75],
    ].some(([fx, fy]) => {
      const x = left + (right - left) * fx,
        y = top + (bottom - top) * fy
      let node = el
      while (node) {
        const scope = node.getRootNode()
        let hit = scope.elementFromPoint(x, y)
        // The overlay's own card starts at (0,0) before the first layout.
        // It must not make a second matching control appear unique.
        if (findIcon && hit?.hasAttribute('data-hostess'))
          hit = scope.elementsFromPoint(x,y).find(node => !node.hasAttribute('data-hostess'))
        // Disabled controls often let pointer events pass to their parent.
        // Still exclude an unrelated dialog or another control covering them.
        const passive =
          node === el &&
          (el.matches(':disabled') || el.closest('[aria-disabled=true]')) &&
          getComputedStyle(el).pointerEvents === 'none' &&
          hit?.contains(el)
        if (!node.contains(hit) && !passive) return false
        node = scope.host
      }
      return true
    })
  }
  // Some visual toolbars suppress the buttons themselves in the accessibility
  // tree. A painted, hit-testable caption can still anchor a manual hint.
  // Never read hidden metadata or enable autonomous clicks by this exception.
  function paintedCaption(el) {
    if (
      !el.matches('button[type=button][aria-hidden=true]') ||
      el.parentElement?.closest('[aria-hidden=true],form') ||
      el.querySelector(privateArea + ',[aria-hidden=true],[hidden],[inert]') ||
      getComputedStyle(el).cursor !== 'pointer'
    )
      return
    const box = el.getBoundingClientRect()
    if (box.width < 16 || box.height < 16 || box.width > 480 || box.height > 210) return
    const text = el.innerText?.trim()
    if (!text || text.length > 48 || !/^[\p{L}][\p{L}\p{M} .-]*$/u.test(text)) return
    const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    for (let node; (node = walker.nextNode()); ) {
      if (node.textContent.trim() !== text) continue
      const range = el.ownerDocument.createRange()
      range.selectNodeContents(node)
      const r = range.getBoundingClientRect()
      const hit = el.getRootNode().elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      if (
        r.width >= 6 &&
        r.height >= 8 &&
        node.parentElement.contains(hit) &&
        node.parentElement.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      )
        return text
    }
  }
  const safeLabel = (label, el) =>
    label &&
    label.length <= 85 &&
    !/@|:\/\/|[\w-]{24,}|[?&]\w+=|[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(label) &&
    (!/\d{4}/.test(label) ||
      (el?.matches('button,a[href],[role=button],[role=tab],[role=menuitem],[role=gridcell]') &&
        !el.closest('form,[contenteditable],[role=textbox]') &&
        !/otp|pin|pass|code|token|key|secret|код|парол|секрет|вход/i.test(label) &&
        /^(?:[\p{L} .-]+ )?(?:19|20)\d{2}(?: [\p{L} .-]+)?$/u.test(label)))
  // Only short UI labels are usable as landmarks. No field values, CSS
  // class names, generated IDs, table contents or arbitrary sibling text.
  const repeated = new Map()
  const anchorCache = new WeakMap()
  const landmarkCache = new WeakMap()
  const heading = 'h1,h2,h3,h4,h5,h6,[role=heading],legend'
  const block = 'section,article,nav,aside,dialog,fieldset,form,[role=region],[role=dialog],[role=toolbar],[role=group],[role=tabpanel],[role=navigation],[aria-labelledby],div[aria-label]'
  const words = value => {
    const text = value?.trim().replace(/\s+/g, ' ')
    if (safeLabel(text) && text.length <= 38 &&
        !/[⟦⟧]|secret|passcode|password|token|парол|секрет|\botp\b/i.test(text)) return text
  }
  function captionOf(node) {
    if (!node || node.closest(privateArea+',td,[role=cell],[aria-hidden=true],[inert],[hidden]') ||
        node.querySelector(privateArea) || !visibleBox(node)) return
    return words(node.innerText)
  }
  function landmark(parent) {
    if (landmarkCache.has(parent)) return landmarkCache.get(parent)
    let name
    if (parent.matches(block)) {
      const ref = parent.getAttribute('aria-labelledby')
      name = words(parent.getAttribute('aria-label')) ||
        (ref && captionOf(parent.getRootNode().getElementById(ref)))
    }
    if (!name && parent.childElementCount <= 48) {
      const titles = parent.querySelectorAll(':scope > :is('+heading+'),:scope > header > :is('+heading+')')
      if (titles.length === 1) name = captionOf(titles[0])
    }
    landmarkCache.set(parent,name)
    return name
  }
  function anchorFor(el) {
    if (anchorCache.has(el)) return anchorCache.get(el)
    if (!el.matches('button,a[href],summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=option],[role=treeitem]') ||
        el.closest(privateArea+',td,[role=cell],[aria-hidden=true]') || el.querySelector(privateArea)) return
    const role = el.getAttribute('role') || (el.localName === 'a' ? 'link' : el.localName)
    const blocks = [], peers = []
    let node = el
    for (let level = 0; level < 7 && blocks.length < 2; level++) {
      const parent = node.parentElement || node.getRootNode().host
      if (!parent || parent.matches('body,html,main,td,[role=cell],'+privateArea)) break
      const name = landmark(parent)
      if (name && !blocks.includes(name)) blocks.push(name)
      if (!peers.length && parent.childElementCount <= 12) {
        for (const sibling of parent.children) {
          if (sibling === node || !sibling.matches('a[href],button,summary,[role=tab],[role=button],[role=menuitem]')) continue
          const label = captionOf(sibling)
          if (label && !peers.includes(label)) peers.push(label)
          if (peers.length === 4) break
        }
      }
      node = parent
    }
    const names = [...new Set([words(el.getAttribute('aria-label')),captionOf(el),words(el.title)].filter(Boolean))]
    const anchor = { role, blocks, peers:peers.filter(s => !names.includes(s)).sort(), names }
    anchorCache.set(el,anchor)
    return anchor
  }
  // Live lesson only. These nodes never cross the extension messaging boundary.
  if (findIcon?.anchors) return findIcon.anchors.map(anchorFor)
  function qualified(el, label) {
    if (/[⟦⟧]/.test(label) || el.closest('form,' + privateArea)) return
    const name = anchorFor(el)?.blocks.find(text => text !== label)
    if (!name) return
    const candidate = label + ' ⟦' + name + '⟧'
    if (candidate.length <= 85) return candidate
  }
  // An activeTab grant doesn't extend to a second tab. Some navigation
  // menus already expose their links in the DOM before they are expanded.
  // Return only linked menu labels, never a click handle or generic hidden text.
  // For a comparison after open, read only the selected disclosure.
  // Resolve it after duplicate names have been qualified.
  const menuTarget = menuOnly && typeof menuOnly === 'object' ? menuOnly : null
  let menuBudget = menuTarget?.compare ? 40 : 110
  const menuCandidates = new Map()
  // Signed-in tab panels sometimes name their tab in the reverse direction
  // (aria-labelledby) or use a local Bootstrap id. Only a single explicitly
  // associated panel qualifies. Never infer a private region from its text.
  function tabPanel(trigger) {
    if (!trigger.matches('[role=tab]') || !trigger.closest('[role=tablist]')) return
    const root = trigger.getRootNode()
    const fragment = trigger.getAttribute('data-bs-target') || trigger.getAttribute('href') || ''
    const target = trigger.getAttribute('aria-controls') ||
      (/^#[\p{L}_][\p{L}\p{N}_.:-]{0,63}$/u.test(fragment) ? fragment.slice(1) : '')
    const id = trigger.id
    if (!id && !target) return
    if (target && (/\s/.test(target) || root.querySelectorAll('#' + CSS.escape(target)).length !== 1)) return
    if (id && root.querySelectorAll('#' + CSS.escape(id)).length !== 1) return
    const panels = [...root.querySelectorAll('[role=tabpanel]')].filter(
      (panel) => (id && panel.getAttribute('aria-labelledby') === id) || (target && panel.id === target),
    )
    if (panels.length !== 1) return
    const panel = panels[0]
    if (panel.hasAttribute('aria-labelledby') && panel.getAttribute('aria-labelledby') !== id) return
    if (target && panel.id !== target) return
    return panel
  }
  // A tab can replace just a code example or a paragraph. Only attest to
  // the kind of rendered content. No text, DOM id or fingerprint leaves it.
  function renderedPanel(tab) {
    const panel = tabPanel(tab)
    if (!panel || !visibleBox(panel) || panel.closest('[inert],[aria-hidden=true],[aria-busy=true]')) return
    if (panel.id && [...tab.closest('[role=tablist]').querySelectorAll('[role=tab]')].some(
      peer => peer !== tab && peer.getAttribute('aria-controls') === panel.id)) return
    if (panel.querySelector('[aria-busy=true],[role=progressbar],progress')) return
    for (const content of panel.querySelectorAll('pre,code,p,li,blockquote')) {
      if (content.closest('[role=tabpanel]') !== panel || !visibleBox(content) ||
          content.closest('form,[contenteditable],[aria-hidden=true],[role=status],button,a')) continue
      if (content.innerText?.trim()) return content.matches('pre,code') ? 'code' : 'text'
    }
  }
  function menuLabels(trigger, depth = 0) {
    if (!menuOnly || depth > 5 || !menuBudget) return
    const nav = trigger.closest('nav,[role=navigation],header,[role=menubar]')
    const id = trigger.getAttribute('aria-controls') || trigger.getAttribute('popovertarget')
    if (id && trigger.getRootNode().querySelectorAll('#' + CSS.escape(id)).length !== 1) return
    const section = id
      ? trigger.getRootNode().getElementById(id)
      : trigger.matches('[role=tab]')
        ? tabPanel(trigger)
        : trigger.matches('details > summary')
          ? trigger.parentElement
          : nav && trigger.matches(navGroup)
            ? trigger.querySelector(':scope > ' + flyout)
            : nav && trigger.nextElementSibling?.matches(flyout)
              ? trigger.nextElementSibling
              : nav &&
                  /^(?:menu|меню|toggle navigation)$/i.test(
                    (trigger.getAttribute('aria-label') || trigger.innerText).trim(),
                  )
                ? trigger.parentElement
                : null
    if (
      !section ||
      section.closest('form,[inert],[contenteditable]') ||
      !(
        nav?.contains(section) ||
        section.matches('details,[role=menu],[role=menubar],[role=tabpanel],[popover]') ||
        (id && trigger.matches('[aria-expanded=false],[role=tab]'))
      )
    )
      return
    const entries = []
    const nested = Array.from(section.querySelectorAll('[aria-controls]'), (el) =>
      section.getRootNode().getElementById(el.getAttribute('aria-controls')),
    ).filter((group) => group && group !== section && section.contains(group))
    for (const child of section.querySelectorAll(
      'a[href],button,summary,[role=button],[role=tab],[role=menuitem],[role=treeitem],[role=option]',
    )) {
      if (!menuBudget || entries.length >= 22) break
      if (
        child === trigger ||
        child.getClientRects().length ||
        (section.matches('[role=tabpanel]') && child.closest('[role=tabpanel]') !== section) ||
        child.closest(privateArea + ',form,[hidden][aria-hidden=true],[disabled],[inert]') ||
        child.querySelector(privateArea) ||
        nested.some((group) => group.contains(child))
      )
        continue
      const name = (child.getAttribute('aria-label') || child.innerText || child.title || '')
        .trim()
        .replace(/\s+/g, ' ')
      if (
        !safeLabel(name, child) ||
        /password|passcode|secret|token|парол|секрет|одноразов|api[ _-]?key/i.test(name)
      )
        continue
      menuBudget--
      const menu = child.matches('summary,[aria-controls],[popovertarget]')
        ? menuLabels(child, depth + 1)
        : undefined
      entries.push({ label: name, menu })
    }
    if (entries.length) return entries
  }
  const documents = []
  let skippedRoots = false
  // Some applications delegate clicks to a container, leaving no onclick,
  // role or tabindex on the visible trigger. A pointer alone could also
  // mean a clickable record. Limit this fallback to short, visible UI
  // captions. Never use hidden metadata, field values or card contents.
  const pointerLabels = new WeakMap()
  const menuCaption =
    /^(?:menu|navigation|tools|more|settings|sections?|categories|options|preferences|resources|advanced|sidebar|details|library|filters?|help|view|format|edit|insert|window|file|меню|навигация|инструменты|ещё|еще|настройки|разделы|категории|параметры|ресурсы|дополнительно|подробнее|библиотека|фильтры?|помощь|справка|вид|формат|правка|вставка|окно|файл)$/i
  function pointerCaption(el) {
    if (!['div', 'span', 'li'].includes(el.localName) || el.hasAttribute('role') ||
        el.hasAttribute('onclick') || el.hasAttribute('tabindex') || el.childElementCount > 3 ||
        !el.childNodes.length || getComputedStyle(el).cursor !== 'pointer' ||
        (el.parentElement && getComputedStyle(el.parentElement).cursor === 'pointer') ||
        el.matches(selector) || el.closest(privateArea + ',a,button,form,label,summary,table,article,pre,code,' +
          '[role=row],[role=grid],[role=cell],[role=listbox],[role=option],[role=table],' +
          '[inert],[hidden],[aria-hidden=true],[draggable=true],[disabled],[aria-disabled=true]') ||
        el.parentElement?.closest(namedControls) ||
        el.querySelector(':not(span,b,strong,i,em,small,svg,svg *),[role],[hidden],[aria-hidden=true],[onclick],[tabindex]'))
      return
    const style = getComputedStyle(el)
    if (style.pointerEvents === 'none' || !el.getClientRects().length) return
    const label = el.innerText?.trim().replace(/\s+/g, ' ')
    if (!label || label.length > 46 || !/^[\p{L}][\p{L}\p{M} &….-]*$/u.test(label) ||
        /pass(word|code)|secret|token|парол|секрет|одноразов|api[ -]?key|verification code/i.test(label) ||
        !safeLabel(label, el)) return
    if (menuCaption.test(label) || el.closest('nav,[role=navigation],[role=toolbar],[role=menu],[role=menubar]') ||
        el.matches('[aria-haspopup=menu],[aria-expanded],[aria-controls]') ||
        /(?:^|[ _-])(?:btn|button|menuitem|menu|dropdown|toolbar|tab|trigger)(?:[ _-]|$)/i.test(el.className))
      return label
  }
  // A single manual anchor for the table heading. Never read body cells,
  // row headers or filter values. A sort tooltip is not a column name.
  function columnNames(row) {
    if (
      row.closest('form,[contenteditable],[aria-hidden=true],[hidden],[inert]') ||
      !reachable(row) ||
      row.children.length > 40
    )
      return
    const names = []
    for (const cell of row.children) {
      if (!cell.matches('th:not([scope=row],[scope=rowgroup]),[role=columnheader]')) return
      if (cell.querySelector(privateArea) || !reachable(cell) || cell.closest('[aria-hidden=true]')) continue
      const name = (cell.getAttribute('aria-label') || cell.innerText || '').trim().replace(/\s+/g, ' ')
      if (!safeLabel(name, cell) || name.length > 40 || /[⟦⟧]|password|secret|token|парол|секрет/i.test(name))
        continue
      if ([...names, name].join(' · ').length > 72) break
      names.push(name)
    }
    if (names.length > 1) return names.join(' · ') + ' ⟦Столбцы⟧'
  }
  // Bind the first record by the table's public headings, never by a cell
  // value or a record ID. Never press a checkbox or button inside a row.
  function firstRecord(header) {
    const table = header.closest('table,[role=table],[role=grid]')
    if (!table || table.ownerDocument !== document || table.closest('form,[inert],[contenteditable]')) return
    const row = table.querySelector('tbody > tr:has(> td),[role=row]:has(> :is([role=cell],[role=gridcell]))')
    if (!row || row.closest('table,[role=table],[role=grid]') !== table ||
        row.matches('[aria-disabled=true],[aria-selected],[aria-checked],[aria-expanded=true],[draggable=true]') ||
        row.closest('a,button,form,[hidden],[aria-hidden=true],[inert]') ||
        row.querySelector('[contenteditable],input:not([type=checkbox]),textarea,select') ||
        !(row.matches('[aria-expanded=false],[aria-haspopup=dialog]') || getComputedStyle(row).cursor === 'pointer') ||
        !reachable(row)) return
    return row
  }
  function viewGroup(group) {
    const choices = [...group.children]
    if (choices.length < 2 || choices.length > 12 ||
        choices.filter(b => b.matches('[aria-checked=true]')).length !== 1 ||
        !choices.every(b => b.matches('button[type=button][role=radio][aria-checked]') &&
          !b.matches('[form],[formaction],[name],[aria-pressed]'))) return false
    if (choices.every(b => {
      const id = b.getAttribute('aria-controls')
      return id && group.getRootNode().getElementById(id)?.matches('[role=tabpanel],[role=region]')
    })) return true
    // For tab strips without aria-controls, require a single nearby data view.
    if (!choices.every(b => b.matches('[data-state=on],[data-state=off]'))) return false
    const active = choices.find(b => b.matches('[aria-checked=true]')).innerText.trim().toLowerCase()
    // An empty view can replace its table with a placeholder. A switch
    // mirrored in the page's current URL still identifies the selected view.
    if (active.length >= 3 && [...new URL(location.href).searchParams.values()]
      .some(value => value.toLowerCase() === active)) return true
    let parent = group.parentElement
    for (let level = 0; parent && level < 6 && !parent.matches('body,form,[role=form]'); level++) {
      const tables = parent.querySelectorAll('table,[role=table],[role=grid]')
      if (tables.length) return tables.length === 1 && !tables[0].contains(group)
      parent = parent.parentElement
    }
    return false
  }
  function* elements() {
    const roots = [document]
    for (const root of roots) {
      if (!findIcon?.pointer) yield* root.querySelectorAll(selector)
      for (const host of root.querySelectorAll('*')) {
        const label = pointerCaption(host)
        if (label) {
          pointerLabels.set(host, label)
          yield host
        }
        if (
          host.localName === 'iframe' &&
          !host.hasAttribute('sandbox') &&
          !host.closest('form,[hidden],[inert],[aria-hidden=true],[contenteditable],[data-hostess]') &&
          reachable(host) &&
          host.contentDocument?.documentElement
        ) {
          const frame = host.contentDocument
          // A cross-origin iframe has no accessible contentDocument. Never
          // ask for additional host access or cross an opaque sandbox.
          if (frame.URL === 'about:srcdoc' || new URL(frame.URL).origin === location.origin) {
            if (documents.length >= 24 || roots.length >= 4096) {
              skippedRoots = true
              continue
            }
            documents.push(frame.URL)
            roots.push(frame)
          }
        }
        if (
          !host.shadowRoot ||
          (!host.getClientRects().length && getComputedStyle(host).display !== 'contents') ||
          host.closest(privateArea + ',form,[hidden],[inert],[aria-hidden=true]')
        )
          continue
        // A list may use one component per cell. Keep walking the selected
        // roots even when the safety limit excludes a later sibling.
        if (roots.length >= 4096) {
          skippedRoots = true
          break
        }
        roots.push(host.shadowRoot)
      }
    }
  }
  // The disposable browser must cover every page inspect can reach (13
  // batches of 80). Reserve room for controls revealed by the last action.
  const limit = anonymous ? 2080 : 80
  let count = 0
  for (const el of elements()) {
    if (count > 2080) break
    const pointer = pointerLabels.get(el)
    if (el.matches(headerRow)) {
      if ((action && !(visit && action.role === 'row')) || (findIcon && !findIcon.qualified)) continue
      const label = columnNames(el)
      if (!label) continue
      if (!action && findIcon) {
        if (findIcon.columns ? el.ownerDocument === findIcon.columns : label.toLowerCase() === findIcon.qualified)
          matches.push(el)
      } else if (!action) {
        if (count >= offset && count < offset + limit) controls.push({ role: 'columnheaders', label })
        count++
      }
      if ((!anonymous || visit) && !embedded && !findIcon?.columns) {
        const row = firstRecord(el)
        const columns = label.split(' ⟦')[0].split(' · ')
        while (columns.length > 1 && columns.join(' · ').length > 69) columns.pop()
        const name = 'Первая строка ⟦' + columns.join(' · ') + '⟧'
        if (row && (action || findIcon)) {
          if (action ? action.label === name : findIcon.qualified === name.toLowerCase()) matches.push(row)
        } else if (row) {
          if (count >= offset && count < offset + limit)
            controls.push({ role:'row', label:name, visit:true })
          count++
        }
      }
      continue
    }
    const scrolling =
      el.matches(scrollRegion) &&
      !el.closest('form,[contenteditable]') &&
      el.clientHeight >= 48 &&
      el.scrollHeight > el.clientHeight + 2 &&
      /^(auto|scroll)$/.test(getComputedStyle(el).overflowY)
    // Some navigation bars use CSS on a plain list item. Only recognise
    // a direct label with a submenu. Never click the wrapper or include
    // its descendants in its accessible name when the menu opens.
    const group =
      !scrolling &&
      el.matches(navGroup) &&
      !el.matches(custom) &&
      !el.closest('a,button,form') &&
      !el.querySelector(':scope > :is(a[href],button,[role=button],[role=menuitem])')
    const scripted = !scrolling && (pointer || el.matches(custom))
    const caption = el.matches(inputButton)
    const standalone =
      caption &&
      el.type === 'button' &&
      !el.form &&
      !el.hasAttribute('form') &&
      (el.matches(
        '[aria-controls],[aria-haspopup=menu],[aria-haspopup=true],[aria-expanded=false],[popovertarget]',
      ) ||
        /^(?:menu|navigation|tools|more|settings|меню|навигация|инструменты|ещё|еще|настройки)$/i.test(
          el.getAttribute('value') || '',
        ))
    if (!scrolling && !group && !pointer && !el.matches(namedControls)) continue
    if (
      scripted &&
      (el.closest('a,button,form') ||
        el.querySelector(interactive) ||
        (!el.hasAttribute('onclick') && getComputedStyle(el).cursor !== 'pointer'))
    )
      continue
    // A local fragment with disclosure semantics is often a JS dropdown.
    // A GET of the current document would never operate the control.
    const anchorButton =
      el.matches('a[href^="#"]:not([ping],[download],[target],[rel~=external],[rel~=payment])') &&
      typeof el.href === 'string' &&
      el.href.split('#')[0] === el.ownerDocument.URL.split('#')[0] &&
      /^#(?:[\p{L}_][\p{L}\p{N}_.:-]{0,63})?$/u.test(el.getAttribute('href')) &&
      el.matches(
        '[href="#"],[role=button],[role=tab],[role=menuitem],[onclick],[aria-expanded],[aria-controls],[aria-haspopup=menu],[aria-haspopup=true],[data-bs-toggle=dropdown],[data-toggle=dropdown]',
      )
    const hidden = el.closest('[aria-hidden=true]')
    const painted = hidden === el && paintedCaption(el)
    if (
      (hidden && !painted) ||
      (el.closest(privateArea) && !el.matches(searchField) && !caption) ||
      ((caption || el.matches(searchField)) && el.parentElement?.closest(privateArea)) ||
      el.closest('[hidden],[inert],[data-hostess],[contenteditable]') ||
      (el.querySelector(privateArea) &&
        !(
          el.matches('button,[role=button],[role=menuitem]') &&
          !el.querySelector(
            'input,textarea,select,[contenteditable],[role=textbox],iframe,video,[data-hostess]',
          )
        )) ||
      !(pointer || caption || scrolling || group || el.matches(searchField) || el.matches(interactive)
        ? reachable(el)
        : visibleBox(el))
    )
      continue
    const namedBy = !pointer && el
      .getAttribute('aria-labelledby')
      ?.split(/\s+/)
      .map((id) => {
        const node = el.getRootNode().getElementById(id)
        return node && !node.closest(privateArea) && !node.querySelector(privateArea) ? node.innerText : ''
      })
      .join(' ')
      .trim()
    let label = (
      pointer || painted ||
      el.getAttribute('aria-label') ||
      namedBy ||
      (caption && el.getAttribute(el.type === 'image' ? 'alt' : 'value')) ||
      (el.matches(searchField) && el.labels?.[0]?.innerText) ||
      (group
        ? Array.from(el.childNodes)
            .filter(
              (n) =>
                n.nodeType === 3 ||
                (n.nodeType === 1 &&
                  n.matches('span,strong,b,em') &&
                  !n.matches('[hidden],[aria-hidden=true],[role]') &&
                  !n.querySelector(interactive + ',' + privateArea) &&
                  visibleBox(n)),
            )
            .map((n) => (n.nodeType === 3 ? n.textContent : n.innerText))
            .join(' ')
            .trim()
        : !scrolling && el.innerText?.trim()) ||
      el.getAttribute('title') ||
      el.getAttribute('placeholder') ||
      el.querySelector('svg title')?.textContent ||
      el.querySelector('img[alt]')?.alt ||
      ''
    )
      .trim()
      .replace(/\s+/g, ' ')
    if (scrolling && !el.getAttribute('aria-label') && !namedBy) continue
    if (group && !label) continue
    const icon = !label && glyph(el)
    if (icon) label = icon.label
    if (findIcon?.primary) {
      if (safeLabel(label, el) && label.toLowerCase().replace(/(?:…|\.\.\.)$/, '') === findIcon.primary)
        matches.push(el)
      continue
    }
    if (findIcon?.pointer) {
      if (pointer && label.toLowerCase().replace(/(?:…|\.\.\.)$/, '') === findIcon.pointer) matches.push(el)
      continue
    }
    if (findIcon?.qualified) {
      if (safeLabel(label, el) && qualified(el, label)?.toLowerCase() === findIcon.qualified) matches.push(el)
      continue
    }
    if (findIcon) {
      if (
        findIcon.hover
          ? group && findIcon.hover.includes(label.toLowerCase())
          : icon && label.toLowerCase() === findIcon
      )
        matches.push(el)
      continue
    }
    if (!safeLabel(label, el) || /[⟦⟧]/.test(label)) continue
    if (embedded) {
      const key = label.toLowerCase()
      frameControls.set(key, frameControls.has(key) ? null : el)
    }
    const onPage = action || (count >= offset && count < offset + limit)
    if (!action) count++
    // Some read-only data views are segmented radio buttons. Require an
    // exclusive group tied to a panel or table. Never use ordinary inputs.
    const segmentedView = el.matches('button[type=button][role=radio][aria-checked]') &&
      el.parentElement?.matches('[role=radiogroup]') && !el.closest('form,[role=form],fieldset,dialog,[role=dialog]') &&
      viewGroup(el.parentElement)
    const role =
      (segmentedView && 'tab') ||
      (caption && 'button') ||
      (el.matches(searchField) && 'search') ||
      (scrolling && 'scroll') ||
      (group && 'menuitem') ||
      (anchorButton && !el.matches('[role=tab],[role=menuitem]') && 'button') ||
      (el.matches('[role=heading][aria-level="1"]') && 'h1') ||
      el
        .getAttribute('role')
        ?.match(/^(tab|button|link|menuitem|heading|switch|checkbox|combobox|option|treeitem)$/)?.[0] ||
      (scripted || anchorButton ? 'button' : el.localName)
    const item = { role, label }
    // Qualify against the same document-wide set used for replay. Two
    // controls in different batches must not receive the same handle name.
    if (!action && (pointer || scrolling || group || icon || caption || el.matches(interactive + ',' + searchField))) {
      const key = label.toLowerCase()
      if (!repeated.has(key)) repeated.set(key, [])
      repeated.get(key).push({ item, el, qualify: !group && !scrolling && !icon })
    }
    if (!onPage) continue
    if (!action && !embedded && !icon && !group && !scrolling && !pointer) {
      const anchor = anchorFor(el)
      if (anchor && (anchor.blocks.length || anchor.peers.length || anchor.names.length > 1))
        item.localAnchor = anchor
    }
    if (el.matches(':disabled') || el.closest('[aria-disabled=true]')) item.disabled = true
    if (icon) item.glyph = icon.png
    const blocked =
      painted ||
      (caption && !standalone) ||
      item.disabled ||
      el.closest('form,[disabled],[aria-disabled=true],[download],[contenteditable]') ||
      el.matches('[form],[formaction],[aria-pressed],[type=submit],[type=reset],[popovertargetaction=hide]') ||
      (el.hasAttribute('aria-checked') && !segmentedView) ||
      /(?:login|sign.?in|buy|pay\b|subscribe|invite|join\b|follow\b|accept|reject|approve|cancel|\border\b(?![ _-](?:history|status|details|summary|list)\b)|войти|заказ(?:ать|ы?\s+сейчас)|принять|отклон|подпис|отмен|приглас|опубликов|отправ|разреш|добав)/i.test(
        label,
      ) ||
      (unsafe.test(label) && !section(el, label) && !/^toggle (?:navigation|menu|sidebar)$/i.test(label)) ||
      (/^начать /i.test(label) && !section(el, label)) ||
      /^(?:хочу |зарегистр|оформить|связаться|получить доступ|sign up|try now|request access|register|contact us)/i.test(
        label,
      )
    if (
      role === 'search' &&
      !item.disabled &&
      !el.readOnly &&
      !el.closest('[inert],[contenteditable],[data-hostess]') &&
      !el.matches('[autocomplete]:not([autocomplete=off i]):not([autocomplete=on i]),[formaction],[list]') &&
      !/password|otp|login|email|token|парол|авторизац|код подтверждения/i.test(label)
    ) {
      item.disclosure = 'filter'
    } else if (scrolling) {
      if (el.scrollTop + el.clientHeight < el.scrollHeight - 2) item.disclosure = true
    } else if (!blocked && pointer) {
      // Keep the stricter network rules for controls inferred from styling.
      if (!el.matches('[aria-expanded=true],[aria-selected=true]')) item.disclosure = 'unmarked'
    } else if (!blocked && (group || standalone || el.matches(interactive))) {
      const menuLink =
        !anchorButton &&
        el.matches('a[href]:not([download],[ping],[rel~=external],[rel~=payment])') &&
        el.origin === location.origin &&
        !el.matches('[aria-expanded=true]') &&
        (el.matches('[aria-haspopup=menu],[aria-haspopup=true],[aria-expanded=false]') ||
          (el.closest('nav,[role=navigation],[role=menubar]') && el.nextElementSibling?.matches(flyout)))
      // Application cards and inline section links also lead to new screens.
      // The worker revalidates the exact URL against its read-only route policy.
      if (group || menuLink) {
        item.role = 'menuitem'
        item.disclosure = 'hover'
        if (menuOnly) menuCandidates.set(item, el)
      } else if (
        !anonymous && !anchorButton && !menuOnly && el.ownerDocument === document &&
        el.matches('a[href]:not([ping],[rel~=external],[rel~=payment])') &&
        el.getAttribute('href').trim() && el.href === url &&
        (!el.target || el.target === '_self') &&
        (el.matches('[aria-current=page],.router-link-exact-active') ||
          el.closest('nav,aside,[role=navigation]'))
      ) {
        // A navigation rail can be missing for guests. Keep the real
        // current-section link as a separate, read-only return destination.
        item.link = el.href
        item.returnLink = true
      } else if (
        !anchorButton &&
        el.matches('a[href]') &&
        el.origin === location.origin &&
        !el.hasAttribute('ping') &&
        el.href !== el.ownerDocument.URL &&
        !el.matches('[rel~=external],[rel~=payment]')
      ) {
        item.link = el.href
        const navigation = el.closest('nav,aside,[role=navigation],[role=menubar],[role=tablist]')
        if (navigation && (!anonymous || visit)) item.navigation = true
        if (el.ownerDocument === document && navigation && (!el.target || el.target === '_self') &&
            (visit || [...navigation.querySelectorAll('a[href]')].some(peer =>
              peer !== el && (peer.href === url || peer.matches('[aria-current=page]')) && visibleBox(peer))))
          item.visit = true
        if (!anonymous && el.ownerDocument === document && (!el.target || el.target === '_self')) {
          // A signed-in navigation rail may be absent in the guest browser.
          // The link must share a real container with the selected page.
          const rail = el.closest('aside') || el.closest('nav,[role=navigation]')
          if (rail && [...rail.querySelectorAll('a[href]')].some(peer =>
            peer !== el && peer.href === url && peer.getAttribute('href')?.trim() && visibleBox(peer)))
            item.sibling = true
        }
      } else if (
        (role === 'treeitem' || role === 'combobox') &&
        !el.closest('a,form,select,input,textarea,[contenteditable]') &&
        !el.querySelector('input,select,textarea,[contenteditable],[role=textbox]') &&
        el.matches('[aria-expanded=false]') &&
        (role === 'treeitem' ? el.closest('[role=tree]') : el.hasAttribute('aria-controls'))
      ) {
        // Only disclose a collapsed group or non-editable picker. Leaves
        // and choices never receive handles for selecting values.
        item.disclosure = true
        if (menuOnly) menuCandidates.set(item, el)
      } else if (
        (anchorButton || !el.closest('a')) &&
        !el.querySelector('a,button') &&
        (el.matches('details:not([open]) > summary') ||
          (role === 'tab' && !el.matches('[aria-selected=true],[aria-checked=true]')) ||
          (role === 'button' &&
            !el.matches('[aria-expanded=true]') &&
            (el.matches(
              '[aria-expanded=false],[aria-haspopup=menu],[aria-haspopup=true],[popovertarget],[data-bs-toggle=dropdown]',
            ) ||
              (el.hasAttribute('aria-controls') && !el.matches('[aria-pressed],[aria-selected=true]')) ||
              /^(?:menu|navigation|tools|more|settings|sections?|categories|options|preferences|resources|advanced|sidebar|details|library|меню|навигация|инструменты|ещё|еще|настройки|разделы|категории|параметры|ресурсы|дополнительно|подробнее|библиотека)$/i.test(
                label,
              ))))
      ) {
        item.disclosure = true
        if (menuOnly) menuCandidates.set(item, el)
      } else if (
        (role === 'button' || role === 'menuitem') &&
        (anchorButton || !el.closest('a')) &&
        !el.querySelector('a,button') &&
        !el.matches('[aria-expanded=true],[aria-selected=true]')
      ) {
        // A plain button may lazily load its menu. Only bounded navigation
        // resources may be read once this control has been explored.
        item.disclosure = 'unmarked'
      }
    }
    if (!anonymous && item.disclosure && el.ownerDocument === document) {
      const id = el.getAttribute('aria-controls') || el.getAttribute('popovertarget')
      const path = (node) => node?.getAttribute('data-menu-url') || node?.getAttribute('data-navigation-url')
      item.menuPath = path(el) || (id && path(el.getRootNode().getElementById(id)))
    }
    // Unmarked buttons, input fields and inferred pointer targets are
    // restricted to the disposable guest browser, even on a trusted site.
    if (!blocked && !pointer && el.ownerDocument === document && !el.closest('a,form,[role=form]') &&
        item.disclosure === true && !el.matches('[aria-selected=true],[data-state=active]') &&
        ((role === 'tab' && (segmentedView || el.matches('[aria-selected=false],[data-state=inactive]'))) ||
          el.matches('details > summary,[aria-expanded=false],[aria-haspopup=menu],[popovertarget]')))
      item.visit = true
    // Only a freshly opened, non-editable information dialog in our study
    // tab can be dismissed. Exclude confirmation dialogs and saved edits.
    if (visit && !blocked && role === 'button' && /^(close|закрыть)$/i.test(label) &&
        el.matches('button[type=button]:not([form],[formaction],[name])') && !el.closest('a,form')) {
      const dialog = el.closest('dialog[open],[role=dialog]')
      if (dialog && !dialog.matches('[role=alertdialog]') &&
          !dialog.querySelector('form,input,select,textarea,[contenteditable],[role=textbox],[role=alertdialog]') &&
          !dialog.closest('[role=alertdialog]')) {
        item.dismiss = true
        item.visit = true
        item.disclosure = true
      }
    }
    if (action) {
      if (visit) {
        if (item.visit && item.role === action.role &&
            (label === action.label || (action.label.endsWith('⟧') && qualified(el, label) === action.label)))
          matches.push(el)
        continue
      }
      if (
        item.disclosure &&
        item.role === action.role &&
        (label === action.label || (action.label.endsWith('⟧') && qualified(el, label) === action.label))
      )
        matches.push(el)
      continue
    }
    if (
      !blocked &&
      (el.matches(
        'button[aria-expanded=true],[role=button][aria-expanded=true],[role=treeitem][aria-expanded=true],[role=combobox][aria-expanded=true],details[open] > summary',
      ) ||
        (role === 'tab' && el.matches('[aria-selected=true],[aria-checked=true]')))
    ) {
      item.expanded = true
    }
    if (
      el.matches(
        '[aria-selected=true],[aria-expanded=true],[aria-current=page],details[open] > summary,[role=tab]:is(.is-active,.active,[data-state=active]),a.router-link-exact-active',
      ) ||
      (segmentedView && el.matches('[aria-checked=true]')) ||
      (el.matches('a[href]') && el.href === el.ownerDocument.URL && !anchorButton)
    )
      item.active = true
    if (role === 'tab' && !blocked && !embedded && (visit || !anonymous)) {
      const panel = renderedPanel(el)
      if (panel) item.panel = panel
    }
    controls.push(item)
    const r = el.getBoundingClientRect()
    // For an inactive tab there is no captureVisibleTab. A broad area
    // helps distinguish visible controls without switching tabs or sharing
    // coordinates. Do not infer a position through an overlay or a frame.
    if (
      (!anonymous || visit) && !embedded && !blocked && el.ownerDocument === document &&
      (pointer || el.matches(interactive) || segmentedView || /^h[1-3]$/.test(role)) && r.width > 0 && r.height > 0 &&
      r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight
    ) {
      const x = r.left + r.width / 2
      const y = r.top + r.height / 2
      if (el.contains(document.elementFromPoint(x, y))) {
        const row = ['top', 'middle', 'bottom'][Math.floor(3 * y / innerHeight)]
        const column = ['left', 'center', 'right'][Math.floor(3 * x / innerWidth)]
        item.place = row + '-' + column
        // Used only in the worker to draw already disclosed controls in place.
        item.layout = [r.left, r.top, r.width, r.height]
      }
    }
    // Only the isolated runner uses these for relative positions. Never
    // mix coordinate systems across frames or send boxes to the planner.
    if (anonymous && el.ownerDocument === document && r.width > 0 && r.height > 0)
      item.bounds = [r.left, r.top, r.right, r.bottom]
    if (
      !scrolling &&
      !caption &&
      el.matches(interactive) &&
      !blocked && !embedded && !el.closest('form,[role=form],[contenteditable]') &&
      el.ownerDocument === document &&
      !el.querySelector('img,svg,image,picture,' + privateArea) &&
      el.innerText?.trim() === label &&
      r.width <= 300 &&
      r.height <= 64 &&
      r.x >= 0 &&
      r.y >= 0 &&
      r.right <= innerWidth &&
      r.bottom <= innerHeight &&
      [0.1, 0.5, 0.9].every((x) =>
        [0.2, 0.5, 0.8].every((y) =>
          el.contains(document.elementFromPoint(r.x + r.width * x, r.y + r.height * y)),
        ),
      )
    ) {
      rects.push([r.x, r.y, r.width, r.height])
    }
  }
  const scroller = document.scrollingElement
  const documentLabel = 'Прокрутка страницы'
  if (
    scroller &&
    !findIcon &&
    scroller.scrollHeight > scroller.scrollTop + innerHeight + 2 &&
    !document.querySelector('dialog:modal') &&
    !/^(hidden|clip)$/.test(getComputedStyle(scroller).overflowY) &&
    !/^(hidden|clip)$/.test(getComputedStyle(document.body).overflowY)
  ) {
    if (action?.role === 'scroll' && action.label === documentLabel) matches.push(scroller)
    if (!action && count >= offset && count < offset + limit)
      controls.push({ role: 'scroll', label: documentLabel, disclosure: true })
    if (!action) count++
  }
  if (visit && action) {
    if (matches.length !== 1 || document.hasFocus() || location.href !== url) return false
    const el = matches[0]
    if (action.role === 'tab' || el.matches('[aria-haspopup=menu]')) {
      // Some tab strips and popovers select on pointer/mouse down.
      const init = { bubbles:true, cancelable:true, button:0, buttons:1, pointerType:'mouse' }
      el.dispatchEvent(new PointerEvent('pointerdown', init))
      el.dispatchEvent(new MouseEvent('mousedown', init))
      el.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons:0 }))
      el.dispatchEvent(new MouseEvent('mouseup', { ...init, buttons:0 }))
      if (!el.isConnected || el.matches('[aria-selected=true],[aria-expanded=true],[data-state=active]')) return true
    }
    if (!el.isConnected || document.hasFocus() || location.href !== url) return false
    el.click()
    return true
  }
  if (action) return matches.length === 1 ? matches[0] : null
  if (findIcon) return matches
  for (const group of repeated.values()) {
    if (group.length < 2) continue
    const names = new Set(),
      ambiguous = new Set()
    for (const { item, el, qualify } of group) {
      const name = qualify && qualified(el, item.label)
      if (name) item.label = name
      const key = item.label.toLowerCase()
      if (!name || names.has(key)) ambiguous.add(key)
      names.add(key)
    }
    for (const { item } of group) {
      if (!ambiguous.has(item.label.toLowerCase())) continue
      delete item.link
      delete item.returnLink
      delete item.disclosure
    }
  }
  for (const [item, el] of menuCandidates) {
    if (!item.disclosure || (menuTarget && (item.role !== menuTarget.role || item.label !== menuTarget.label))) continue
    item.menu = menuLabels(el)
  }
  const more = count > offset + limit
  // The worker sends only digests of scripts and style sheets the selected
  // document has already loaded. Never include resource URLs in observations.
  const assets = [...bitmapSources].map((src) => 'icon:' + src)
  if (!anonymous && !menuOnly && typeof globalThis.performance?.getEntriesByType === 'function') {
    const resources = performance.getEntriesByType('resource')
    // A site may return a public tree instead of HTTP 401 to guests. Only
    // consider such a menu when this tab also fetched that exact resource.
    for (const r of resources) {
      if (assets.length >= 36) break
      if (
        !['fetch', 'xmlhttprequest'].includes(r.initiatorType) ||
        !r.name.startsWith(location.origin + '/') ||
        r.name.length > location.origin.length + 80
      )
        continue
      const path = r.name.slice(location.origin.length)
      if (
        /^\/(?:(?:api|rest)\/(?:v\d{1,3}\/)?)?(?:navigation|menus?|sidebar|toolbar)(?:\/(?:tree|items|links|entries|children|sections))?\/?$/.test(
          path,
        ) &&
        !assets.includes('menu:' + r.name)
      )
        assets.push('menu:' + r.name)
    }
    const loaded = new Set(
      resources.filter((r) => ['script', 'link'].includes(r.initiatorType)).map((r) => r.name),
    )
    // A compiled chunk name can contain words like "login" or "export".
    // Supply proof of the exact resource already loaded in this tab, never
    // an API URL or a wildcard for other files in the same directory.
    // Chromium records modulepreload links as "other". Require either
    // the matching preload element or an observed JavaScript response.
    const preloads = new Set(
      [...document.querySelectorAll('link[rel~=modulepreload][href]')].map((el) => el.href),
    )
    const chunks = new Set(loaded)
    for (const r of resources) {
      if (
        r.initiatorType === 'other' &&
        r.responseStatus !== 0 &&
        (preloads.has(r.name) || /^(?:text|application)\/(?:javascript|ecmascript)\b/i.test(r.contentType))
      )
        chunks.add(r.name)
    }
    for (const src of chunks) {
      if (assets.length >= 192) break
      if (
        src.length <= 512 &&
        src.startsWith(location.origin + '/') &&
        /\/assets\/[\w.~-]{1,154}-[\w-]{8,12}\.(?:m?js|css)$/.test(src)
      )
        assets.push('bundle:' + src)
    }
    for (const tag of document.querySelectorAll('script[src],link[rel=stylesheet][href]')) {
      const src = tag.src || tag.href
      if (!loaded.has(src) || src.length > 512 || !src.startsWith('https://')) continue
      const u = new URL(src)
      if (
        u.origin !== location.origin &&
        !u.username &&
        !u.password &&
        !u.hash &&
        !u.port &&
        /\.(?:[cm]?js|css)$/i.test(u.pathname) &&
        (!u.search || /^\?v(?:er(?:sion)?)?=[\w.-]{1,20}$/.test(u.search))
      )
        assets.push(src)
      if (assets.length >= 208) break
    }
    // A dev server can transform TS/JSX, Vue and extensionless modules
    // into scripts in the browser. Prove the exact resource, including
    // its version, before the copy can request it as a script.
    const modules = new Set(resources.filter((r) => r.initiatorType === 'script').map((r) => r.name))
    for (const src of modules) {
      if (assets.length >= 256) break
      if (src.length > 512 || !src.startsWith(location.origin + '/')) continue
      const u = new URL(src)
      if (
        !u.hash &&
        (!/\.(?:[cm]?js|css)$/i.test(u.pathname) ||
          u.pathname.includes('/node_modules/.vite/deps/') ||
          u.searchParams.has('t') ||
          u.searchParams.has('import'))
      )
        assets.push('module:' + src)
    }
  }
  if (embedded) {
    // A frame contributes only already visible, uniquely named controls.
    // No URL, screenshot, nested menu, handle or editable data leaves it.
    const visible = []
    for (const item of controls) {
      if (
        !['button', 'link', 'a', 'summary', 'tab', 'menuitem', 'h1', 'h2', 'heading'].includes(item.role) ||
        /[⟦⟧]|^значок |password|passcode|otp|secret|token|парол|секрет/i.test(item.label) ||
        (embedded.label && embedded.label !== item.label)
      )
        continue
      const el = frameControls.get(item.label.toLowerCase())
      if (!el || el.ownerDocument !== document || el.closest('form') || !reachable(el)) continue
      const r = el.getBoundingClientRect()
      if (r.left < 0 || r.top < 0 || r.right > innerWidth || r.bottom > innerHeight) continue
      if (embedded.label)
        return [r.x / innerWidth, r.y / innerHeight, r.width / innerWidth, r.height / innerHeight]
      visible.push({ role: item.role, label: item.label, disabled: item.disabled })
      if (visible.length === 20) break
    }
    return embedded.label ? null : visible
  }
  const embeds = []
  if (!anonymous && window === top && window.length && window.length <= 64) {
    for (const frame of document.querySelectorAll('iframe[src]')) {
      if (
        frame.contentDocument ||
        frame.hasAttribute('sandbox') ||
        frame.hasAttribute('credentialless') ||
        frame.hasAttribute('srcdoc') ||
        frame.closest('form,[inert],[hidden],[aria-hidden=true],[contenteditable],[data-hostess]') ||
        !reachable(frame) ||
        frame.clientWidth < 120 ||
        frame.clientHeight < 80
      )
        continue
      const src = frame.src
      if (!URL.canParse(src)) continue
      const u = new URL(src)
      if (
        u.protocol !== location.protocol ||
        u.hostname !== location.hostname ||
        u.origin === location.origin ||
        u.search ||
        u.hash ||
        u.username ||
        u.password ||
        ['41687', '4175'].includes(u.port)
      )
        continue
      const slot = Array.prototype.indexOf.call(window, frame.contentWindow)
      if (slot >= 0) embeds.push({ slot, src })
      if (embeds.length >= 4) break
    }
  }
  return {
    controls: controls.slice(0, limit),
    next: more && offset + limit <= 1000 ? offset + limit : undefined,
    truncated: skippedRoots || (more && offset + limit > 1000) || undefined,
    rects,
    width: innerWidth,
    height: innerHeight,
    locale: /^[a-z]{2,3}(?:-[a-z]{4})?(?:-[a-z]{2}|-\d{3})?$/i.test(navigator.language)
      ? navigator.language
      : undefined,
    hidden: document.hidden,
    assets,
    documents,
    embeds,
  }
}

// A protected menu is read on its own origin. The isolated browser
// and the model never get the response, request headers or session data.
async function hostessSessionMenu(url, path) {
  if (Array.isArray(url)) [url, path] = url
  if (
    location.href !== url ||
    !/^\/(?:(?:api|rest)\/(?:v\d{1,3}\/)?)?(?:navigation|menus?|sidebar|toolbar)(?:\/(?:tree|items|links|entries|children|sections))?\/?$/.test(
      path,
    )
  )
    return
  const response = await fetch(path, {
    method: 'GET',
    mode: 'same-origin',
    credentials: 'same-origin',
    cache: 'no-store',
    redirect: 'error',
    referrerPolicy: 'no-referrer',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(1000),
  })
  if (
    !response.ok ||
    response.url !== location.origin + path ||
    !/^(?:application\/json|text\/html)\b/i.test(response.headers.get('content-type') || '')
  )
    return
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let text = ''
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    text += decoder.decode(value, { stream: true })
    if (text.length > 96000) {
      await reader.cancel()
      return
    }
  }
  text += decoder.decode()
  const safe = (label) =>
    typeof label === 'string' &&
    /^[\p{L}][\p{L}\p{N} ().,&_-]{0,60}$/u.test(label) &&
    !/\d{4}|[\w-]{24,}|password|token|secret|парол|секрет|credential|cookie|api[ _-]?key/i.test(label)
  if (/^text\/html\b/i.test(response.headers.get('content-type'))) {
    // A single explicitly marked menu fragment only. Template contents are
    // inert. Never insert returned HTML or resolve/follow its links.
    if (/<(?:!doctype|html|head|body|base|form|script|iframe)\b/i.test(text)) return
    const template = document.createElement('template')
    template.innerHTML = text
    const nav = template.content.firstElementChild
    if (
      template.content.childElementCount !== 1 ||
      !nav?.matches('nav,[role=menu],[role=menubar],[role=navigation]')
    )
      return
    const items = []
    for (const el of nav.querySelectorAll('a[href],button,[role=menuitem]')) {
      if (items.length >= 40) break
      if (
        el.closest(
          '[aria-hidden=true],[hidden],[disabled],[aria-disabled=true],[inert],[contenteditable],[style]',
        ) ||
        el.querySelector('input,textarea,select,svg,button,a,style,[hidden],[aria-hidden=true]')
      )
        continue
      const label = (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ')
      if (safe(label)) items.push({ label })
    }
    if (location.href === url && items.length) return { items, aliases: [] }
    return
  }
  const root = JSON.parse(text)
  let budget = 40
  const aliases = []
  const groups = [
    'items',
    'children',
    'menu',
    'links',
    'sections',
    'entries',
    'nodes',
    'menuItems',
    'navigation',
    'sidebar',
    'toolbar',
  ]
  function labels(node, depth = 0) {
    if (depth > 11 || !budget || !node || typeof node !== 'object') return
    if (!Array.isArray(node)) {
      // Ignore unrelated arrays in wrapped API responses (users, records,
      // permissions, etc.). 'data' by itself does not describe a menu.
      let key = groups.find((k) => node[k] && typeof node[k] === 'object')
      if (!key && depth === 0 && node.data && typeof node.data === 'object' && !Array.isArray(node.data))
        key = 'data'
      if (!key) return
      const result = labels(node[key], depth + 1)
      if (result) return { items: result.items, tree: { [key]: result.tree } }
      return
    }
    const items = [],
      tree = []
    for (const row of node.slice(0, 40)) {
      if (
        !budget ||
        !row ||
        typeof row !== 'object' ||
        Array.isArray(row) ||
        row.hidden ||
        row.visible === false ||
        row.disabled ||
        row.enabled === false ||
        row.allowed === false ||
        row.authorized === false
      )
        continue
      const key = ['label', 'title', 'text', 'displayName', 'name'].find((k) => typeof row[k] === 'string')
      if (!key || !safe(row[key])) continue
      const label = row[key]
      budget--
      const alias =
        'hm-' +
        Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) =>
          String.fromCharCode(97 + (n % 26)),
        ).join('')
      aliases.push([alias, label])
      const child = labels(row, depth + 1)
      items.push({ label, menu: child?.items })
      tree.push({ [key]: alias, ...child?.tree })
    }
    if (items.length) return { items, tree }
  }
  const result = labels(root)
  if (location.href === url && result) return { ...result, aliases }
}

// This policy is shared with the disposable browser. The function injected
// into a user's document above is self-contained and only used for reading.
function hostessActionPath(path) {
  // Check route words instead of substrings (authors, borders, installers,
  // order history). Split common action spellings before testing the tokens.
  const normalized = path.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()
  if (/очист|сброс|удал|выйти|выход|отпис|купить|оплат|отмен|подтверд|создать|запуст|отправ/.test(normalized))
    return true
  const protectedWord =
    /^(?:auth|authenticate|authentication|authorize|authorization|oauth2?|sso|api[-_]?key|credential|secret|password|token|session|sign|signin|signup|signout|login|logout|logoff|register|checkout|unsubscribe)$/
  const action =
    /^(?:clear|empty|purge|flush|wipe|restart|restore|truncate|fork|clone|charge|delete|reset|revoke|publish|download|confirm|execute|trigger|submit|install|create|invite|cancel|remove|purchase|update|upload|accept|reject|subscribe|activate|deactivate|disable|enable|approve|follow|dispatch|destroy|drop|erase|invalidate|toggle|uninstall|shutdown|run|send|save|start|stop|edit|pay|buy|join|new|archive|pause|resume|unfollow|disconnect|connect|grant|deny|block|ban|export|import|transfer|move|copy|apply|commit|redeem|share|add|write)$/
  for (const segment of normalized.split(/[\/#]/)) {
    if (
      /(?:log[-_]?(?:off|out|in)|mark[-_]?read|api[-_]?key|password|token|secret|delete|unsubscribe|revoke|checkout|reset|purge)/.test(
        segment,
      )
    )
      return true
    if (
      /^(?:clear|remove|destroy|wipe|empty|disable|enable|run|stop|send|cancel|execute|submit|update|charge|pay|order)(?:all|now|user|cart|data|account|flow|job|cache|file|order|task|[0-9])/.test(
        segment,
      )
    )
      return true
    if (/^(?:(?:run|trigger)[-_]history|start[-_]here|quick[-_]start)(?:\.html?)?$/.test(segment)) continue
    for (const word of segment.split(/[.:_-]/)) {
      if (
        protectedWord.test(word) ||
        action.test(word) ||
        /^(?:set|mark|write|mutate|redeem|switch|payment|leave|close|lock|unlock|disable|reload|renew|rotate|finish|validate|send|approve|notify|submit|unsubscribe|checkout|subscribe|unpin|pin|vote|react|like|dislike|track|webhook|callback|telemetry|eventsink|beacon|analytics|rpc|graphql|cgi|administer|modify|erase|withdraw|deposit|terminate|redeploy|deploy|unpublish|reboot|sync)$/.test(
          word,
        )
      )
        return true
      if (
        word === 'order' &&
        !/(?:^|[-_])order[-_](?:history|status|details|summary|list)(?:$|[-_.])/.test(segment)
      )
        return true
    }
  }
  return false
}

// Read-only comparison after an observed navigation. This is deliberately
// separate from the allowlist for links the probe may actually request.
function hostessDefaultFilters(u) {
  const filters = u.searchParams
  const level = filters.get('filters[level][GREATER_THAN_OR_EQUAL_TO]')
  return (filters.size === 1 || (filters.size === 2 && /^(TRACE|DEBUG|INFO|WARN|ERROR|FATAL)$/.test(level))) &&
    /^P(?:T[1-9]\d{0,2}[HM]|[1-9]\d{0,2}D)$/.test(filters.get('filters[timeRange][EQUALS]'))
}

function hostessViewQuery(u) {
  if (!u.search) return true
  if (u.search.length > 180 || u.searchParams.size > 8) return false
  for (const [k, v] of u.searchParams) {
    if (/^(?:page|size|limit|offset)$/i.test(k) && /^\d{1,5}$/.test(v)) continue
    if (
      !/^(?:view|tab|section|panel|filter|sort|order|mode|lang|locale|workspace)$/i.test(k) ||
      !/^[a-z][a-z0-9_-]{0,31}$/i.test(v) ||
      hostessActionPath(v) ||
      /\d{5}/.test(v)
    )
      return false
  }
  return true
}

// Preserve view parameters but never transmit free text or tracking IDs.
// Only the selected document is eligible. Never rewrite a link supplied
// by the page, or turn an unknown or credential-bearing URL into a GET.
function hostessProbeEntry(href) {
  const u = new URL(href)
  if (!u.search || u.search.length > 1024 || u.searchParams.size > 20) return href
  // A numeric record selector can be omitted when exploring the page's
  // shared menus. Never replay the record identifier or follow an id link.
  const ids = [...u.searchParams].filter(([key]) => /^id$/i.test(key))
  if (ids.length === 1 && /^\d{1,10}$/.test(ids[0][1])) u.searchParams.delete(ids[0][0])
  for (const key of [...u.searchParams.keys()]) {
    if (/^(?:q|query|search|utm_(?:source|medium|term|campaign|content|id)|gclid|fbclid)$/i.test(key))
      u.searchParams.delete(key)
  }
  return hostessViewQuery(u) ? u.href : href
}

// Only follow same-origin, read-only section routes. No arbitrary URLs from
// the model, action links, downloads or authentication paths.
function hostessRoute(href, origin, currentDocument = false) {
  // One malformed href must not discard all controls on the page.
  if (!href || typeof href !== 'string' || href.length > 1024 || !URL.canParse(href, origin)) return false
  const u = new URL(href, origin)
  if (!/^https?:$/.test(u.protocol) || u.origin !== origin || u.username || u.password || /[*|^]/.test(href))
    return false
  // A named section can be part of the current page, but following it
  // as a document link would not verify an actual interface transition.
  const section = currentDocument && /^#[a-z][a-z_-]{0,31}$/i.test(u.hash)
  if (u.hash && !section && !/^#!?\/[^?#]{0,240}$/.test(u.hash)) return false
  if (!currentDocument && href.endsWith('#')) return false
  if (!hostessViewQuery(u)) return false
  let path
  try {
    path = decodeURIComponent(u.pathname + (section ? '/' : '') + u.hash.replace(/^#!?/, '')).replace(
      /\/$/,
      '',
    )
  } catch {
    return false
  }
  // A dynamic page can be the selected document. For a new navigation
  // allow only ordinary view names, without any script parameters. The
  // same rule applies to links and to a document loaded by a JS button.
  const documentPath = decodeURIComponent(u.pathname).replace(/\/$/, '')
  const dynamic = documentPath.match(
    /^\/(?:[\p{L}\p{N}_-]{1,48}\/){0,7}([\p{L}_][\p{L}\p{N}_-]{0,47})\.(?:php|aspx?|jspx?|shtml|xhtml)$/iu,
  )
  const view = dynamic && (currentDocument || (
    !u.search && !u.hash && encodeURI(documentPath) === u.pathname &&
    /^(?:index|default|home|dashboard|overview|reports?|details|orders|history|projects|collections|products|settings|preferences|catalog|library|tools|resources|docs?|documentation|guide|manual|reference|faq|help|about|support|справка|настройки|каталог|заказы|история|проекты|отч[её]ты)$/i.test(dynamic[1])
  ))
  if (
    !/^[/\p{L}\p{N}_.:-]*$/u.test(path) ||
    hostessActionPath(path) ||
    /(?:^|\/)api(?:\/|$)/i.test(path) ||
    (dynamic && /(?:^|\/)rest(?:\/|$)/i.test(path)) ||
    (/\.[a-z0-9]{1,8}$/i.test(documentPath) && !/\.html?$/i.test(documentPath) && !view) ||
    (/\.[a-z0-9]{1,8}$/i.test(path) && !/\.html?$/i.test(path) && path !== documentPath)
  )
    return false
  // Bound section paths, including local hash routers.
  return !/\.{2}|\/\/[^/]*:|[a-f0-9]{32,}|[\w-]{50,}/i.test(path)
}
