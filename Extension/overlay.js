;(() => {
  if (globalThis.HostessCoach) return
  const custom = ':is(div,span,li):is([onclick],[tabindex="0"]):not([role])'
  const controls =
    'button,a[href],summary,input:not([type="hidden"]):not([type="password"]),select,textarea,[role="button"],[role="menuitem"],[role="tab"],[role="option"],[role="treeitem"],[role="switch"],[role="checkbox"],[role="link"],[role="combobox"],' + custom
  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim()
  const key = (s) =>
    clean(s)
      .toLowerCase()
      .replace(/(?:…|\.\.\.)$/, '')
  function names(e) {
    const button = e.matches('button,summary,[role="button"],[role="tab"],[role="menuitem"],[role="option"],[role="treeitem"],[role="link"],a[href],h1,h2,h3,label,[role="heading"],[role="switch"],[role="checkbox"],[role="combobox"]') ||
      (e.matches(custom) && !e.closest('a,button,form') && !e.querySelector(controls) &&
        (e.hasAttribute('onclick') || getComputedStyle(e).cursor === 'pointer'))
    if (e.matches('[contenteditable],input[type="password"]') || e.closest('[contenteditable="true"]'))
      return []
    return [
      e.getAttribute('aria-label'),
      e.matches('input:is([type=button],[type=submit],[type=reset])') ? e.getAttribute('value') : '',
      e.matches('input[type=image]') ? e.getAttribute('alt') : '',
      e.getAttribute('title'),
      e
        .getAttribute('aria-labelledby')
        ?.split(/\s+/)
        .map((id) => e.getRootNode().getElementById(id)?.textContent)
        .join(' '),
      e.matches('fieldset') ? e.querySelector(':scope > legend')?.textContent : '',
      e.labels?.[0]?.innerText,
      e.getAttribute('placeholder'),
      button ? e.innerText : '',
      button ? e.querySelector('svg title')?.textContent : '',
      button ? e.querySelector('img[alt]')?.alt : '',
    ]
      .map(clean)
      .filter((x) => x && x.length <= 86)
  }
  function visible(e, includeDisabled = false) {
    if (
      (e.checkVisibility && !e.checkVisibility({checkOpacity: true, checkVisibilityCSS: true})) ||
      e.closest('[hidden],[inert],[aria-hidden="true"]') ||
      (!includeDisabled && (e.matches(':disabled') || e.closest('[aria-disabled="true"]')))
    )
      return false
    const r = e.getBoundingClientRect()
    return (
      r.width > 2 &&
      r.height > 2 &&
      getComputedStyle(e).visibility === 'visible' &&
      getComputedStyle(e).opacity !== '0'
    )
  }
  function elements(selector = controls, watch, includeDisabled = false) {
    const roots = [document], result = []
    let frameCount = 0
    for (const root of roots) {
      if (root !== document) watch?.(root)
      for (const el of root.querySelectorAll(selector)) {
        if (visible(el, includeDisabled)) result.push(el)
        if (result.length >= 1800) return result
      }
      if (roots.length >= 4096) continue
      for (const host of root.querySelectorAll('*')) {
        if (host.localName === 'iframe' && frameCount < 24 && !host.hasAttribute('sandbox') &&
            !host.closest('[hidden],[inert],[aria-hidden=true],[data-hostess],form,[contenteditable]') &&
            host.contentDocument?.documentElement && visible(host)) {
          const child = host.contentDocument
          if (child.URL === 'about:srcdoc' || new URL(child.URL).origin === location.origin) {
            roots.push(child)
            frameCount++
          }
          if (roots.length >= 4096) break
        }
        if (!host.shadowRoot || (!host.getClientRects().length && getComputedStyle(host).display !== 'contents') ||
            host.closest('[hidden],[inert],[aria-hidden=true],[data-hostess],form,[contenteditable]')) continue
        roots.push(host.shadowRoot)
        if (roots.length >= 4096) break
      }
    }
    return result
  }
  // A manual explanation can cover a contiguous run of controls. Keep
  // the primary element for navigation and calculate a separate outline.
  const panel = 'nav,aside,form,fieldset,dialog,[role=dialog],[role=toolbar],[role=tabpanel],section[aria-label]'
  function groupMembers(step, first, watch, candidates) {
    if (!first || step.event !== 'manual' || step.key || step.check || step.embedded ||
        step.board || step.visual === 'flow') return []
    const root = first.getRootNode(), scope = first.closest(panel)
    const samePanel = el => el.getRootNode() === root && el.closest(panel) === scope
    // Older lessons only supplied one target. Require exact, whole labels
    // in the visible explanation and visual neighbours, never a translation,
    // a word fragment or a reference used to locate a single control.
    if (!step.relatedTargets) {
      if (!first.matches(controls)) return []
      const tokens = s => ' ' + key(s).replace(/[^\p{L}\p{N}]+/gu,' ').trim() + ' '
      const text = tokens(step.instruction + ' ' + step.why)
      const named = label => label.length >= 3 && /\p{L}/u.test(label) && text.includes(tokens(label))
      const ownNames = names(first)
      if (!ownNames.some(named) || / (рядом|слева|справа|напротив|возле) /u.test(text)) return []
      const aliases = new Set([...ownNames,step.also].map(key))
      const peers = []
      const origin = first.getBoundingClientRect()
      for (const el of candidates()) {
        if (el === first || !samePanel(el)) continue
        const r = el.getBoundingClientRect()
        if (r.bottom <= origin.top || r.top >= origin.bottom) continue
        const name = names(el).find(s => !aliases.has(key(s)) && named(s))
        if (name) peers.push({el,name})
      }
      if (!peers.length || peers.length > 3 || !groupRect([first,...peers.map(p => p.el)])) return []
      // Remember the full set across rerenders. Losing a label must not
      // silently reduce the frame to a subset of the explanation.
      step.relatedTargets = peers.map(p => p.name)
    }
    const members = []
    for (const label of step.relatedTargets) {
      const found = matches({ event:'manual', target:label }, [key(label)], watch, candidates)
      const el = found[0]
      if (found.length !== 1 || el === first || members.includes(el) || !samePanel(el)) return null
      members.push(el)
    }
    return members
  }
  function groupRect(members) {
    const rects = members.map(el => el.getBoundingClientRect())
    // Only one row or column, without large gaps. Never outline the
    // closest common ancestor, which may be the entire page.
    function run(start, end, cross, size) {
      const sorted = [...rects].sort((a,b) => a[start] - b[start])
      const center = r => r[cross] + r[size] / 2
      return sorted.every((r,i) => r.width && r.height &&
        Math.abs(center(r) - center(sorted[0])) <= Math.min(r[size], sorted[0][size]) / 3 &&
        (!i || (r[start] >= sorted[i-1][end] - 2 && r[start] - sorted[i-1][end] <= 32)))
    }
    if (!run('left','right','top','height') && !run('top','bottom','left','width')) return null
    const left = Math.min(...rects.map(r => r.left)), top = Math.min(...rects.map(r => r.top))
    const right = Math.max(...rects.map(r => r.right)), bottom = Math.max(...rects.map(r => r.bottom))
    return new DOMRect(left, top, right-left, bottom-top)
  }
  function labels() {
    return [
      ...new Set(
        elements()
          .map((e) => names(e)[0])
          .filter((x) => x && !x.includes('@') && !/\d{5}/.test(x)),
      ),
    ].slice(0, 80)
  }
  const regions =
    'section[aria-label],section[aria-labelledby],nav,aside,fieldset,[role="region"],[role="group"],[role="toolbar"],[role="navigation"],[role="list"],[role="row"]'
  // Follow the same visible roots as the controls. Watch even empty roots
  // so a title that mounts after the click can complete the transition.
  const pageHeadings = watch => elements('h1,[role=heading][aria-level="1"]', watch)
  // Counters may change while a lesson is open. A shortened name alone
  // never identifies a control, it needs an independent local landmark.
  const caption = s => key(s).replace(/\s*(?:\(\d{1,4}\)|\[\d{1,4}\])$/, '')
  function contextualMatches(step, candidates) {
    const expected = step.anchor
    const base = step.target.split(' ⟦')[0]
    const namesSeen = [base,step.also,...expected.names].filter(Boolean)
    const literal = new Set(namesSeen.map(key))
    const stems = new Set(namesSeen.map(caption))
    const possible = candidates.filter(el => names(el).some(s => literal.has(key(s)) || stems.has(caption(s))))
    if (!possible.length) return []
    const profiles = observe(location.href, 0, null, false, false, {anchors:possible})
    const ranked = []
    for (const [i, found] of profiles.entries()) {
      if (found?.role !== expected.role) continue
      const inBlock = expected.blocks.map(caption).filter(s => found.blocks.some(b => caption(b) === s))
      // Never move to another named block just because a namesake survives.
      if (expected.blocks.length && !found.blocks.some(b => caption(b) === caption(expected.blocks[0]))) continue
      if (expected.blocks.length > 1 && found.blocks.length > 1 && inBlock.length < 2) continue
      const peers = expected.peers.filter(s => found.peers.some(b => key(b) === key(s)))
      if (expected.distinguish && expected.peers.length && !peers.length) continue
      const aliases = expected.names.filter(s => key(s) !== key(base) && found.names.some(n => key(n) === key(s)))
      const labels = names(possible[i]).map(key)
      const exact = labels.includes(key(base))
      if (!inBlock.length && !peers.length && !aliases.length && !exact) continue
      const score = inBlock.length*4 + Math.min(peers.length,2)*2 + aliases.length*2 + Number(exact)
      ranked.push({el:possible[i],score})
    }
    const best = Math.max(...ranked.map(r => r.score))
    return ranked.filter(r => r.score === best).map(r => r.el)
  }
  function matches(step, words, watch, candidates = () => elements(controls, watch, step.event === 'manual')) {
    if (!words.length) return []
    if (step.anchor && typeof observe === 'function' && step.event !== 'scroll')
      return contextualMatches(step, candidates())
    // Never fall back to another region, including a translated alternative.
    if (words[0].endsWith('⟧') && typeof observe === 'function') {
      let columns
      if (step.event === 'manual' && step.section && words[0] === 'заголовки таблицы ⟦столбцы⟧') {
        const headings = pageHeadings(watch)
        if (headings.length !== 1 || !names(headings[0]).some(name => key(name) === key(step.section))) return []
        columns = headings[0].ownerDocument
      }
      const scoped = observe(location.href, 0, null, false, false, { qualified: words[0], columns }) || []
      for (const el of scoped) {
        if (el.ownerDocument !== document) watch?.(el.ownerDocument)
        if (el.getRootNode() !== el.ownerDocument) watch?.(el.getRootNode())
      }
      return scoped
    }
    // A translated alternative can also be the name of a different control.
    // Only consult it if the exact observed label is missing.
    if (words.length > 1) {
      const primary = matches(step, words.slice(0, 1), watch, candidates)
      return primary.length ? primary : matches(step, words.slice(1), watch, candidates)
    }
    if (/^значок [a-p]{8}$/.test(words[0]) && typeof observe === 'function') {
      const icons = observe(location.href, 0, null, false, false, words[0]) || []
      for (const icon of icons) {
        if (icon.ownerDocument !== document) watch?.(icon.ownerDocument)
        if (icon.getRootNode() !== icon.ownerDocument) watch?.(icon.getRootNode())
      }
      return icons
    }
    if (step.event === 'scroll') {
      if (words[0] === 'прокрутка страницы' && document.scrollingElement)
        return [document.scrollingElement]
      return elements('[aria-label],[aria-labelledby]', watch).filter(el =>
        el.scrollHeight > el.clientHeight + 2 && /^(auto|scroll)$/.test(getComputedStyle(el).overflowY) &&
        names(el).some(n=>words.includes(key(n))))
    }
    const found = candidates().filter((el) => names(el).some((n) => words.includes(key(n))))
    if (!found.length && typeof observe === 'function') {
      const pointers = observe(location.href, 0, null, false, false, { pointer: words[0] }) || []
      if (pointers.length) return pointers
    }
    if (!found.length && step.event === 'manual' && typeof observe === 'function' &&
        document.querySelector('button[type=button][aria-hidden=true]')) {
      const exact = observe(location.href, 0, null, false, false, { primary: words[0] }) || []
      if (exact.length === 1 && exact[0].matches('button[aria-hidden=true]')) return exact
    }
    if (found.length > 1 && typeof observe === 'function') {
      // A menu revealed only after the user's gesture may not have been
      // visible during planning. Require an explicit, unique block name.
      if (step.instruction && !step.routeKey && !step.returnLink) {
        const tokens = text => ' ' + key(text).replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' '
        const instruction = tokens(step.instruction)
        const anchors = observe(location.href,0,null,false,false,{anchors:found})
        const scoped = found.filter((el,i) => anchors[i]?.blocks.some(
          block => block.length >= 3 && key(block) !== words[0] && instruction.includes(tokens(block))))
        if (scoped.length === 1) return scoped
      }
      // A tooltip can be identical to a different button's visible name.
      // Resolve only if the observer sees a unique primary label here.
      const exact = observe(location.href, 0, null, false, false, { primary: words[0] }) || []
      if (exact.length === 1 && found.includes(exact[0])) return exact
    }
    if (!found.length && step.event === 'hover' && typeof observe === 'function') {
      return observe(location.href, 0, null, false, false, { hover: words }) || []
    }
    if (found.length !== 1 && step.event === 'manual' && typeof hostessWorkflow === 'function') {
      const nodes = hostessWorkflow(location.href, words)
      if (nodes?.length) return nodes
    }
    if (!found.length && step.event === 'manual') {
      for (const el of elements(regions + ',h1,h2,h3,label,[role=heading]', watch)) {
        if (!el.matches(controls) && visible(el) && names(el).some((n) => words.includes(key(n)))) found.push(el)
      }
    }
    return found
  }
  let close = () => {}
  function start(lesson, options = {}) {
    close(false)
    const pin = globalThis.HostessPinterest?.isSite(location) ? globalThis.HostessPinterest : null
    const run = options.run
    const host = document.createElement('div')
    host.setAttribute('data-hostess', '')
    const owner = globalThis.chrome?.runtime?.id
    if (run && owner) {
      // Reloading the extension invalidates its previous isolated world,
      // but the page and the old card can outlive it.
      for (const old of document.documentElement.children) {
        if (old.hasAttribute('data-hostess') && old.getAttribute('data-hostess-owner') === owner) old.remove()
      }
      host.setAttribute('data-hostess-owner', owner)
    }
    host.style.cssText =
      'all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;display:block!important;'
    const root = host.attachShadow({ mode: 'closed' })
    const view = HostessStepView.mount(root, run)
    const { $, card } = view
    document.documentElement.appendChild(host)
    const extension = globalThis.chrome
    const themeMedia = matchMedia('(prefers-color-scheme: dark)')
    let mode = options.theme || 'system'
    const renderTheme = () =>
      card.classList.toggle('dark', mode === 'dark' || (mode === 'system' && themeMedia.matches))
    const onTheme = (v, area) => {
      if (area === 'local' && v.theme) {
        mode = v.theme.newValue || 'system'
        renderTheme()
      }
    }
    themeMedia.addEventListener('change', renderTheme)
    renderTheme()
    extension?.storage?.local.get('theme').then((v) => {
      mode = v.theme || mode
      renderTheme()
    })
    extension?.storage?.onChanged.addListener(onTheme)
    const ctrl = new AbortController(),
      sig = { capture: true, signal: ctrl.signal }
    const steps = lesson.steps.map(HostessSteps.normalize).map((s) => ({ ...s, key: pin?.key(s) }))
    const palette = HostessVisuals.readPalette()
    lesson = { ...lesson, steps }
    let i = options.index || 0,
      restart = options.restart && lesson.startSection,
      target = null,
      related = [],
      checked = options.checked || 0,
      active = true,
      ticket = 0,
      pending = false,
      verifying = null
    const notify = (kind, navigation, destination, newTab) => {
      options.onProgress?.({ status: kind, index: i, checked, palette })
      try {
        extension?.runtime
          ?.sendMessage({ kind: 'progress', status: kind, index: i, run, checked, palette, navigation, destination, newTab,
            verifying: !!verifying, existingResult: verifying === 'existing', restarting: !!restart })
          .catch(() => {})
      } catch {}
    }
    let frame = 0,
      rescan = 0,
      dirty = false,
      fallbackEdit = false,
      returning = ''
    // Remember where the actual controls were visible before a person
    // changed tabs. There is no click, URL extraction or replay here.
    const tabSelector = '[role=tab],a[href]'
    const selectedTab = el => el.matches('[aria-selected=true],[aria-current=page],[data-state=active],.is-active,.active,.router-link-exact-active')
    const tabGroup = el => el.closest('[role=tablist],nav,[role=navigation],aside')
    // SPA history can move before the page. Prefer the rendered selection
    // within this navigation over a conflicting address-bar match.
    function currentTab(el) {
      if (selectedTab(el)) return true
      if (!el.matches('a[href]') || el.href !== el.ownerDocument.URL) return false
      const group = tabGroup(el)
      return !group || ![...group.querySelectorAll(tabSelector)].some(peer =>
        peer !== el && tabGroup(peer) === group && selectedTab(peer) && visible(peer))
    }
    const sectionName = el => {
      const label = names(el)[0]
      return label && label.length <= 85 && !/[@⟦⟧]|:\/\/|\d{4}|password|token|парол|секрет/i.test(label) ? label : ''
    }
    const observed = new WeakMap(), sectionUrls = new Map(), visited = new Set()
    function rememberSection() {
      const activeTabs = elements(tabSelector).filter(currentTab)
      if (!activeTabs.length) return
      const tabs = activeTabs.filter(el => el.matches('[role=tab]'))
      const sections = tabs.length ? tabs : activeTabs
      if (sections.length !== 1) return
      const label = sectionName(sections[0])
      if (!label) return
      visited.add(key(label))
      if (sections[0].matches('a[href]')) sectionUrls.set(key(label), sections[0].href)
      const primary = new Map()
      for (const el of elements(controls)) {
        const name = key(names(el)[0])
        if (name) primary.set(name, primary.has(name) ? null : el)
      }
      for (const step of steps) {
        if (!step.target || step.key || step.board || step.embedded || observed.has(step)) continue
        if (step.section && key(step.section) !== key(label)) continue
        const el = primary.get(key(step.target))
        if (el && !el.matches(tabSelector)) observed.set(step, { label, el })
      }
    }
    rememberSection()
    // A same-origin navigation can replace the entire document. Ask the
    // worker to bind the link to the selected page, even after that swap.
    // A changed href is a different candidate, including on the same node.
    let backLink
    function verifiedReturn(el, step) {
      if (el.ownerDocument !== document ||
          !el.matches('a[href]:not([ping],[download],[rel~=external],[rel~=payment])') ||
          el.closest('form,[contenteditable]') || (el.target && el.target !== '_self') ||
          el.origin !== location.origin || el.username || el.password || el.search || el.hash) return false
      const href = el.href
      if (!run || !owner) return href === sectionUrls.get(key(step.target))
      if (backLink?.href !== href || backLink.index !== i) {
        const candidate = backLink = { href, index: i, verified: false }
        extension.runtime.sendMessage({kind:'return-link', run, index:i, href}).then(ok => {
          if (!active || candidate !== backLink || candidate.index !== i || ok !== true) return
          candidate.verified = true
          dirty = true
          schedule()
        }).catch(() => {})
      }
      return backLink.verified
    }
    // The signed-in sidebar may differ from our guest view. A matching
    // name elsewhere is insufficient. Compare the live section address
    // inside the extension's isolated world and never follow it for the user.
    let directLink
    function directState(el, step) {
      if (!el || el.ownerDocument !== document || !el.matches('a[href]') || !tabGroup(el) ||
          el.closest('form,[contenteditable],[aria-disabled=true]') ||
          el.matches('[download],[ping],[rel~=external],[rel~=payment]') ||
          (el.target && el.target !== '_self') || !globalThis.crypto?.subtle ||
          typeof hostessRoute !== 'function' || !hostessRoute(el.href, location.origin)) return false
      if (directLink?.href !== el.href || directLink.step !== step) {
        const check = directLink = { href: el.href, step }
        crypto.subtle.digest('SHA-256', new TextEncoder().encode(el.href))
          .then(bytes => Array.from(new Uint8Array(bytes)).join('-') === step.routeKey)
          .catch(() => false)
          .then(ok => {
            if (!active || directLink !== check || steps[i] !== step) return
            check.ok = ok
            dirty = true
            schedule()
          })
      }
      return directLink.ok
    }
    const followsSectionLink = label => steps[i - 1]?.event === 'click' &&
      [steps[i - 1].target, steps[i - 1].also].some(name => key(name) === key(label))
    // On a saved replay the document can be several sections away from
    // step one. Only offer the original address, never a same-name link.
    function restartControl() {
      const links = elements('a[href]').filter(el => key(sectionName(el)) === key(restart) &&
        !el.closest('[aria-disabled=true],[inert]'))
      const link = links.length === 1 && links[0]
      return link && verifiedReturn(link, {target:restart}) ? link : null
    }
    function returnControl(step, found) {
      const previous = observed.get(step)
      if (step.routeKey && found?.length === 1) return
      const label = step.via || step.section || previous?.label
      if (!label) return
      // A persistent toolbar is usable across sections. After a requested
      // return, however, it cannot prove that the new section has loaded.
      if (previous && found?.length === 1 && !previous.el.closest('[role=tabpanel]') &&
          (found[0] === previous.el || !step.section) && !followsSectionLink(label)) return
      const matches = elements(tabSelector).filter(el => key(sectionName(el)) === key(label))
      if (matches.length !== 1) return
      if (currentTab(matches[0])) {
        visited.add(key(label))
        return
      }
      const tab = matches[0]
      if (tab.closest('form,[contenteditable],[download]')) return
      if (tab.matches('a[href]')) {
        const remembered = sectionUrls.get(key(label))
        if (tab.origin !== location.origin || tab.username || tab.password || tab.target && tab.target !== '_self' ||
            tab.matches('[ping],[rel~=external],[rel~=payment]') || (remembered && tab.href !== remembered) ||
            typeof hostessRoute !== 'function' || !hostessRoute(tab.href, location.origin, true)) return
        if (remembered && remembered !== location.href) return { tab, label }
      }
      const group = tabGroup(tab)
      const peers = group ? [...group.querySelectorAll(tabSelector)] : elements(tab.matches('a[href]') ? 'a[href]' : '[role=tab]')
      if (!peers.some(el => el !== tab && currentTab(el) && visible(el))) return
      return { tab, label }
    }
    const schedule = () => {
      if (!active || frame || document.hidden) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (!active) return
        if (dirty) {
          dirty = false
          locate()
        } else layout()
      })
    }
    const measure = new ResizeObserver(schedule)
    function setRelated(next) {
      for (const el of related || []) if (!next?.includes(el)) measure.unobserve(el)
      for (const el of next || []) if (!related?.includes(el)) measure.observe(el)
      related = next
    }
    measure.observe(card)
    themeMedia.addEventListener('change', schedule, sig)
    // A site may dismiss a menu on pointerdown outside it. Keep the button
    // under the pointer until the normal click completes, even if the target
    // disappears. Never synthesize a click or intercept the site's events.
    let pressing = null
    card.addEventListener('pointerdown', (e) => {
      if (e.isTrusted && e.button === 0 && e.isPrimary && e.target.closest('button')) pressing = e.pointerId
    }, sig)
    const release = (e) => {
      if (pressing === null || (e.type !== 'blur' && e.pointerId !== pressing)) return
      pressing = null
      dirty = true
      schedule()
    }
    window.addEventListener('pointerup', release, sig)
    window.addEventListener('pointercancel', release, sig)
    window.addEventListener('blur', release, { signal: ctrl.signal })
    window.addEventListener('pointermove', e => { if (!e.buttons) release(e) }, sig)
    let boardTarget = null, boardTimer, revealTimer, embeddedBox
    function embeddedFrame(binding) {
      const child = window[binding.slot]
      if (!child) return
      return Array.from(document.querySelectorAll('iframe[src]')).find(el =>
        el.contentWindow === child && !el.matches('[sandbox],[srcdoc],[credentialless]') &&
        !el.closest('form,[contenteditable],[data-hostess]') && visible(el))
    }
    async function verifyEmbedded(mark) {
      if (!active || mark !== ticket) return
      if (!document.hidden) {
        const binding = steps[i].embedded
        const frame = embeddedFrame(binding)
        const src = frame?.src
        const box = frame && await extension.runtime.sendMessage({
          kind: 'embedded-rect', run, index: i, src,
        }).catch(() => null)
        if (!active || mark !== ticket) return
        embeddedBox = box && frame.src === src && frame === embeddedFrame(binding) ?
          { frame, src, box } : null
        locate()
      }
      if (active && mark === ticket) boardTimer = setTimeout(() => verifyEmbedded(mark), 550)
    }
    async function verifyBoard(mark) {
      if (!active || mark !== ticket || !steps[i]?.board || typeof hostessBoard !== 'function') return
      if (!document.hidden) {
        const canvas = hostessBoard(location.href, true)
        const hash = canvas && await hostessBoard(location.href)
        if (!active || mark !== ticket) return
        boardTarget = hash === steps[i].board.hash ? canvas : null
        locate()
      }
      if (active && mark === ticket) boardTimer = setTimeout(() => verifyBoard(mark), 1200)
    }
    // Diagram editors pan and scale inside a clipped viewport. An off-canvas
    // node can otherwise put the ring on top of an unrelated editor pane.
    function outsideGraph(el) {
      const graph = el?.closest('.vue-flow,.react-flow')
      if (!graph || !el.closest('.vue-flow__node,.react-flow__node')) return false
      const viewport = graph.getBoundingClientRect(), r = el.getBoundingClientRect()
      const x = r.x + r.width / 2, y = r.y + r.height / 2
      return viewport.width > 0 && viewport.height > 0 &&
        (x < viewport.left || x > viewport.right || y < viewport.top || y > viewport.bottom)
    }
    function layout() {
      if (pressing !== null) return
      if (target && (!target.isConnected || related?.some(el => !el.isConnected)) && !pending) return locate()
      if (!related) return view.layout(null, 0)
      if (target && target === document.scrollingElement) return view.layout(null, 0)
      if (outsideGraph(target)) return view.layout(null, 0)
      const radius = target && parseFloat(getComputedStyle(target).borderTopLeftRadius)
      let rect = related.length ? groupRect([target,...related]) : target?.getBoundingClientRect()
      if (related.length && !rect) return view.layout(null, 0)
      const headings = target && steps[i]?.event === 'manual' && !returning &&
        steps[i]?.target?.endsWith(' ⟦Столбцы⟧') && target.matches('tr,[role=row]')
      // A wide header row cannot fit into a narrow viewport, even after
      // scrollIntoView. Outline only its visible columns in that case.
      function clipColumns(left, right) {
        if (!headings || rect.width <= right - left || rect.right <= left || rect.left >= right) return
        const start = Math.max(rect.left, left)
        rect = new DOMRect(start, rect.top, Math.min(rect.right, right) - start, rect.height)
      }
      const box = steps[i]?.embedded ? embeddedBox?.box : target === boardTarget && steps[i]?.board?.box
      if (rect && box && !returning) {
        const [x, y, w, h] = box
        const sx = rect.width / target.offsetWidth, sy = rect.height / target.offsetHeight
        const width = target.clientWidth * sx, height = target.clientHeight * sy
        rect = new DOMRect(rect.x + target.clientLeft * sx + x * width, rect.y + target.clientTop * sy + y * height,
          w * width, h * height)
      }
      // A row can be inside the window but outside its own scrollport.
      // Use the same explicit "Показать" action as an offscreen target.
      for (let el = target?.parentElement; el && el !== target.ownerDocument.body; el = el.parentElement) {
        const css = getComputedStyle(el)
        const clipsY = /^(auto|scroll)$/.test(css.overflowY) && el.scrollHeight > el.clientHeight
        const clipsX = /^(auto|scroll)$/.test(css.overflowX) && el.scrollWidth > el.clientWidth
        if (!clipsX && !clipsY) continue
        const box = el.getBoundingClientRect()
        if (clipsX) clipColumns(box.left + el.clientLeft, box.left + el.clientLeft + el.clientWidth)
        if ((clipsY && (rect.top < box.top - 1 || rect.bottom > box.bottom + 1)) ||
            (clipsX && (rect.left < box.left - 1 || rect.right > box.right + 1))) {
          return view.layout(new DOMRect(-1, -1, 0, 0), 0)
        }
      }
      for (let doc = target?.ownerDocument; doc && doc !== document;) {
        const frame = doc.defaultView?.frameElement
        if (!frame) {
          rect = null
          break
        }
        doc = frame.ownerDocument
        const r = frame.getBoundingClientRect()
        const sx = r.width / frame.offsetWidth, sy = r.height / frame.offsetHeight
        if (rect.left < 0 || rect.top < 0 || rect.right > frame.clientWidth || rect.bottom > frame.clientHeight) {
          rect = new DOMRect(-1, -1, 0, 0)
          break
        } else {
          rect = new DOMRect(r.left + (frame.clientLeft + rect.left) * sx,
            r.top + (frame.clientTop + rect.top) * sy, rect.width * sx, rect.height * sy)
        }
      }
      clipColumns(0, innerWidth)
      const click = !!(target && (steps[i]?.event === 'click' || fallbackEdit || returning) &&
        !target.matches(':disabled') && !target.closest('[aria-disabled=true]'))
      const stroke = rect && !click && steps[i]?.highlight !== 'none'
        ? HostessVisuals.focusStroke(target, !!box && !returning) : null
      view.layout(rect, radius || 0, click, stroke)
    }
    function visibleName(label) {
      const name = (label || '').split('⟦')[0].trim()
      return name && !/^значок [a-p]{8}$/i.test(name) ? '«' + name + '»' : ''
    }
    function missingTarget(step, ambiguous) {
      const name = visibleName(step.target || step.also)
      const done = step.event === 'manual' ? '' : ' Если вы уже выполнили действие, нажмите «Я сделал».'
      const where = visibleName(step.section)
      if (ambiguous) {
        const problem = name ? 'Вижу несколько вариантов с названием ' + name + '.' : 'Подходят несколько элементов.'
        return problem + (where ? ' Проверьте раздел ' + where + '.' : ' Сверьте название раздела.') + done
      }
      // Filters and charts may render well before the table. We keep
      // observing the page even after the initial reveal timer expires.
      if (step.event === 'manual' && step.target?.endsWith(' ⟦Столбцы⟧'))
        return 'Пока не вижу заголовков. Когда таблица загрузится, я подсвечу их.'
      if (step.key === 'settings') return 'Откройте меню внизу слева ещё раз.'
      if (step.key === 'photo' && !pin.isSettings(location)) return 'Жду открытия настроек Pinterest…'
      if (step.key === 'choose') return 'Если окно выбора фото закрыто, вернитесь на шаг назад.'
      const hint = where ? ' Проверьте раздел ' + where + '.' :
        i && !$('#back').hidden ? ' Проверьте предыдущий шаг.' : ''
      return 'Пока не вижу ' + (name || 'нужный элемент') + '.' + hint + done
    }
    // A trusted gesture proves that the person tried. When the plan names
    // an expected result, keep this step until a unique new match appears.
    // No retry ever dispatches another gesture to the page.
    function resultMatches() {
      if (steps[i].checkHeading) {
        // A matching sidebar link or a title in an old hidden tab is
        // not the new page. During transitions both h1s can coexist.
        const headings = pageHeadings(watch)
        if (headings.length !== 1 && verifying) return []
        return headings.filter(el => names(el).some(name => key(name) === key(steps[i].check)))
      }
      return matches({ event: 'manual' }, [key(steps[i].check)], watch)
    }
    function verificationText() {
      const label = visibleName(steps[i].check)
      return verifying === 'existing'
        ? (label ? 'Элемент ' + label : 'Этот элемент') + ' уже был на странице. Нажмите «Подтвердить», только если видите результат.'
        : revealTimer
        ? 'Жду появления ' + (label || 'результата') + '.'
        : 'Пока не вижу ' + (label || 'результат') + '. Если у вас всё получилось, нажмите «Подтвердить».'
    }
    function verifyResult() {
      if (verifying === 'waiting' && resultMatches().length === 1) {
        checked++
        i++
        return draw(true)
      }
      const text = verificationText()
      if ($('p').textContent !== text) $('p').textContent = text
      layout()
    }
    function waitForResult(wasVisible, navigation, destination, newTab) {
      // Frameworks can rebuild the whole subtree on an unrelated update.
      // A replacement node with the same label is not a new visible result.
      verifying = wasVisible ? 'existing' : 'waiting'
      clearTimeout(revealTimer)
      revealTimer = setTimeout(() => {
        revealTimer = undefined
        dirty = true
        schedule()
      }, 5300)
      if (target) measure.unobserve(target)
      target = null
      const message = { transient: true, instruction: 'Проверяю результат', why: verificationText(),
        event: 'manual', component: 'message', highlight: 'none' }
      view.show({ ...lesson, steps: steps.map((s, n) => n === i ? message : s) }, i, i > 0, palette, true)
      $('#next').textContent = 'Подтвердить'
      notify('step', navigation, destination, newTab)
      dirty = true
      schedule()
    }
    function locate() {
      if (!active || pressing !== null || i >= steps.length) return
      if (verifying) return verifyResult()
      if (restart && i === 0) {
        const link = restartControl()
        if (link && link.href === location.href && currentTab(link)) {
          restart = false
          return draw()
        }
        if (target && target !== link) measure.unobserve(target)
        target = link
        if (target) measure.observe(target)
        returning = 'restart'
        const message = {
          transient: true,
          event: link ? 'click' : 'manual', component: link ? 'tooltip' : 'message',
          highlight: link ? 'outline' : 'none',
          instruction: 'Вернитесь в раздел «' + restart + '»',
          why: link ? 'С него начинается урок.' : 'Найдите раздел в меню. Если он уже открыт, нажмите «Я уже здесь».',
        }
        view.show({ ...lesson, steps:[message,...steps.slice(1)] }, 0, false, palette, true)
        $('#next').textContent = link ? 'Проверить' : 'Я уже здесь'
        return layout()
      }
      const step = steps[i],
        words = [step.target, step.also].map(key).filter(Boolean)
      if (
        step.key === 'edit' &&
        steps[i + 1]?.key === 'photo' &&
        pin?.match('photo', visible).length === 1
      ) {
        i++
        draw()
        return
      }
      // Use the same live snapshot for every name in the step, even on
      // pages with many controls, frames or open shadow roots.
      let pool
      const candidates = () => pool ??= elements(controls, watch, step.event === 'manual')
      let found = step.embedded ?
        (embeddedBox && embeddedBox.frame.src === embeddedBox.src &&
          embeddedFrame(step.embedded) === embeddedBox.frame ? [embeddedBox.frame] : []) :
        step.board ? (boardTarget?.isConnected ? [boardTarget] : []) :
        pin && step.key ? pin.match(step.key, visible) : matches(step, words, watch, candidates)
      if (!found.length && step.key) found = matches(step, words, watch, candidates)
      if (step.returnLink) {
        if (found.length !== 1 || !verifiedReturn(found[0], step)) found = []
      }
      const direct = step.routeKey && directState(found.length === 1 && found[0], step)
      if (step.routeKey && !direct) found = []
      const checkingLink = step.routeKey && direct === undefined
      const restore = !step.key && !checkingLink && returnControl(step, found)
      if (restore || returning) {
        const label = restore?.label
        // A router can leave both the old tab and its identically named
        // controls on screen until the new view is ready.
        const waiting = restore && revealTimer && followsSectionLink(label)
        const state = !restore ? '' : waiting ? 'wait' : visited.has(key(label)) ? 'return' : 'open'
        const prompt = state && state + ':' + label
        if (returning !== prompt) {
          returning = prompt
          const display = returning ? { ...lesson, steps: steps.map((s, n) => n !== i ? s : {
            transient: true,
            event: waiting ? 'manual' : 'click', component: 'tooltip', highlight: 'outline', visual: 'none',
            instruction: (waiting ? 'Жду открытия раздела' : state === 'open' ? 'Откройте раздел' : 'Вернитесь на вкладку') + ' «' + label + '»',
            why: waiting ? 'Когда раздел загрузится, покажу ' + (visibleName(step.target) || 'нужный элемент') + '.'
              : 'Там вы найдёте ' + (visibleName(step.target) || 'нужный элемент') + '.',
          }) } : lesson
          view.show(display, i, i > 0, palette, options.compact || options.panel)
          if (returning) $('#next').textContent = (options.compact || options.panel) && !waiting ? 'Пропустить шаг' : 'Проверить'
        }
        if (returning) found = waiting ? [] : [restore.tab]
      }
      fallbackEdit = false
      if (pin && step.key === 'photo') {
        if (
          !found.length &&
          pin.isSettings(location) &&
          !document.querySelector('a[aria-current="page"][href*="edit-profile"]')
        ) {
          const candidates = pin.match('edit', visible)
          if (
            candidates.length === 1 &&
            !candidates[0].matches('[aria-selected="true"],[aria-current="true"]') &&
            ![...document.querySelectorAll('h1')].some((x) =>
              /^(изменение профиля|изменить профиль|edit profile)$/i.test(x.textContent.trim()),
            )
          ) {
            found = candidates
            fallbackEdit = true
          }
        }
        $('h2').textContent = fallbackEdit ? 'Откройте «Изменение профиля»' : step.instruction
      }
      const next = found.length === 1 ? found[0] : null
      // Remember a uniquely resolved live control for subsequent DOM
      // replacements in this lesson, including steps found after a gesture.
      if (next && !step.anchor && !step.key && !returning && !step.routeKey && !step.returnLink &&
          !step.board && !step.embedded && !step.target.includes('⟦') && step.target &&
          step.event !== 'scroll' && typeof observe === 'function' && next.matches(controls) &&
          names(next).some(n => key(n) === key(step.target))) {
        const [hint] = observe(location.href, 0, null, false, false, { anchors:[next] })
        if (hint?.blocks.length) step.anchor = hint
      }
      if (next !== target) {
        if (target) measure.unobserve(target)
        target = next
      }
      setRelated(returning ? [] : groupMembers(step, next, watch, candidates))
      if (target) measure.observe(target)
      if (returning) return layout()
      // CSS :hover, :focus and :checked may change the page before the
      // corresponding DOM event. Sample the state when we offer the
      // gesture, and keep it across CSS transitions on that same target.
      if (target && key(step.check) && step.event !== 'manual' && step.event !== 'click' &&
          (offered?.target !== target || (step.event === 'hover' && !target.matches(':hover')) ||
            (step.event === 'focus' && !target.matches(':focus-within')))) {
        offered = { target, visible: !!resultMatches().length }
      }
      const why = fallbackEdit ? 'Здесь находятся настройки фотографии и имени.' : step.why
      if (pin && step.key === 'photo')
        view.voice?.show(fallbackEdit ? undefined : step, i)
      if (target || found.length > 1) {
        clearTimeout(revealTimer)
        revealTimer = undefined
      }
      const waiting = checkingLink || (revealTimer && words.length && !step.key)
      const recovery = !target && words.length && !waiting ? missingTarget(step, found.length > 1) : ''
      const disabled = target && (target.matches(':disabled') || target.closest('[aria-disabled=true]'))
      const zoomHint = outsideGraph(target) && 'Узел за границей схемы. Уменьшите масштаб или впишите схему в окно.'
      const text = waiting ? 'Жду появления элемента…' :
        [why, zoomHint, disabled && !/недоступ|отключ|неактив|заблокир/i.test(why) && 'Сейчас элемент недоступен.', recovery].filter(Boolean).join(' ')
      if ($('p').textContent !== text) $('p').textContent = text
      layout()
    }
    function draw(afterGesture = false) {
      verifying = null
      activation = null
      offered = null
      pressing = null
      returning = ''
      ticket++
      clearTimeout(revealTimer)
      revealTimer = undefined
      // The verified destination may still be rendering after the user's
      // gesture. Keep rescanning as usual and defer manual recovery.
      if ((afterGesture || steps[i]?.embedded) && steps[i]?.target) {
        revealTimer = setTimeout(() => {
          revealTimer = undefined
          dirty = true
          schedule()
        }, 5300)
      }
      clearTimeout(boardTimer)
      boardTarget = null
      embeddedBox = null
      pending = false
      setRelated([])
      if (target) measure.unobserve(target)
      target = null
      const done = i >= steps.length
      const back = i > 0 && !(pin?.isSettings(location) && steps[i - 1]?.key === 'settings')
      view.show(lesson, i, back, palette, options.compact || options.panel)
      if (done) {
        notify('done')
        layout()
      } else {
        locate()
        if (steps[i].board) verifyBoard(ticket)
        notify('step')
        if (steps[i].embedded && run && extension?.runtime?.id) verifyEmbedded(ticket)
      }
    }
    let scrollTimer = 0
    // A menu may open on pointerdown, mousedown or keydown, before the
    // trusted click. Only sample here. Progress still requires that click
    // on the same control, in the same step and within the same gesture.
    let activation = null, offered = null
    function beforeClick(e) {
      if (!e.isTrusted || !active || pending || verifying || steps[i]?.event !== 'click' ||
          !key(steps[i].check)) return
      if (e.type === 'keydown' && e.repeat) return
      activation = null
      if (e.type === 'keydown' ? !['Enter', ' '].includes(e.key) : !e.isPrimary || e.button !== 0) return
      if (rescan) locate()
      if (!target || !e.composedPath().includes(target)) return
      activation = { target, at: e.timeStamp, pointer: e.pointerId, visible: !!resultMatches().length }
    }
    function hadResult(e) {
      if (steps[i].event !== 'click' && offered?.target === target) return offered.visible
      const start = activation
      activation = null
      if (e.type === 'click' && start?.target === target && e.timeStamp - start.at < 5000 &&
          (start.pointer == null ? !e.detail : e.pointerId === start.pointer))
        return start.visible
      return !!resultMatches().length
    }
    function event(e) {
      if (!e.isTrusted || pending || verifying || !steps[i] || !active || e.composedPath().includes(host)) return
      const pageScroll = e.type === 'scroll' && e.target === document && target === document.scrollingElement
      if (e.type === 'scroll' && (steps[i].event !== 'scroll' || (!pageScroll && target !== e.target))) return
      if (e.type === 'keydown' && (steps[i].event !== 'arrowDown' || e.key !== 'ArrowDown' ||
          e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || e.repeat)) return
      if (rescan || (pin && (!target || !target.isConnected))) locate()
      if (!target || (!pageScroll && !e.composedPath().includes(target))) return
      const kind = e.type === 'focusin' ? 'focus' : e.type === 'mouseover' ? 'hover' : e.type === 'keydown' ? 'arrowDown' : e.type
      if (returning) {
        if (kind === 'click' && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
          if (target.ownerDocument === document && target.matches('a[href]') &&
              (restart ? restartControl() : returnControl(steps[i])?.tab) === target)
            notify('step', target.href)
          dirty = true
          schedule()
        }
        return
      }
      if (steps[i].event !== kind) return
      if (steps[i].routeKey && !directState(target, steps[i])) return
      if (steps[i].returnLink && !verifiedReturn(target, steps[i])) return
      if (fallbackEdit) {
        dirty = true
        schedule()
        return
      }
      if (kind === 'click' && e.button !== 0) return
      if (kind === 'scroll') {
        if (key(steps[i].check)) return waitForResult(hadResult(e))
        const step = steps[i+1], mark = ticket
        const until = Date.now()+5000
        clearTimeout(scrollTimer)
        const check = () => {
          if (!active || ticket !== mark || !target || pending) return
          if (step && step.event !== 'scroll' && step.target) {
            const found = matches(step,[step.target,step.also].map(key).filter(Boolean),watch)
            if (found.length !== 1 || !target.contains(found[0])) {
              if (Date.now() < until) scrollTimer = setTimeout(check,175)
              return
            }
          }
          checked++
          i++
          draw()
        }
        scrollTimer = setTimeout(check,90)
        return
      }
      const moving = steps[i].key === 'settings'
      const link = kind === 'click' && !moving && !e.metaKey && !e.ctrlKey && !e.shiftKey &&
        target.closest('a[href]:not([download])')
      const newTab = !!(link && link.target.toLowerCase() === '_blank' &&
        typeof hostessRoute === 'function' && hostessRoute(link.href, location.origin))
      const navigation = link && link.ownerDocument === document && (newTab || !link.target || link.target === '_self') &&
        link.origin === location.origin && !link.username && !link.password &&
        (newTab || link.href !== location.href) ? link.href : undefined
      const destination = kind === 'click' && !e.metaKey && !e.ctrlKey && !e.shiftKey &&
        target.ownerDocument === document && steps[i].destination
      if (!moving && key(steps[i].check))
        return waitForResult(hadResult(e), navigation, destination, newTab)
      checked++
      i++
      // Save before default navigation. Never cancel or replay an event.
      if (moving || navigation || destination)
        notify(moving ? 'transition' : i >= steps.length ? 'done' : 'step', navigation, destination, newTab)
      pending = true
      const mark = ticket
      requestAnimationFrame(() => {
        if (active && mark === ticket) draw(['click', 'arrowDown', 'hover'].includes(kind))
      })
    }
    const inputEvents = ['click', 'change', 'focusin', 'mouseover', 'scroll', 'keydown']
    for (const name of inputEvents) document.addEventListener(name, event, sig)
    // A duplicate can appear outside the original target's subtree. Coalesce
    // rescans and keep the site adapter's fast path on busy Pinterest feeds.
    const changes = new MutationObserver((records) => {
      if (!host.isConnected) {
        close()
        return
      }
      if (!active || document.hidden || pending || !steps[i] || !(steps[i].target || steps[i].also))
        return
      if (records.some(r => r.type === 'attributes' && (r.target === document.body ||
          r.target === document.documentElement || r.attributeName.startsWith('data-theme')))) schedule()
      if (
        steps[i].key &&
        target?.isConnected &&
        !fallbackEdit &&
        !records.some(
          ({ target: n }) =>
            n === target ||
            target.contains(n) ||
            (n.nodeType === 1 && n !== document.body && n.contains(target)),
        )
      )
        return
      if (rescan) return
      rescan = setTimeout(() => {
        rescan = 0
        dirty = true
        schedule()
      }, 95)
    })
    // CSS-only menus can become visible *after* the first frame of the
    // next step. Re-resolve the target when the transition ends. A layout
    // pass on the old (possibly null) target cannot find a newly visible row.
    const refreshMenu = e => {
      if (pending || !active || !steps[i] || e.composedPath().includes(host)) return
      const flyout = steps[i - 1]?.event === 'hover'
      if (flyout || (!e.type.startsWith('mouse') && (!target || e.target.contains?.(target)))) {
        dirty = true
        schedule()
      }
    }
    const watched = new WeakSet()
    const watch = node => {
      if (watched.has(node)) return
      watched.add(node)
      if (node === document.documentElement || node.nodeType === Node.DOCUMENT_NODE) {
        const scope = node === document.documentElement ? window : node.defaultView || node
        scope.addEventListener('pointerdown', beforeClick, sig)
        scope.addEventListener('keydown', beforeClick, sig)
        scope.addEventListener('pointercancel', () => { activation = null }, sig)
      }
      for (const name of ['transitionend', 'transitioncancel', 'animationend', 'mouseover', 'mouseout'])
        node.addEventListener(name, refreshMenu, sig)
      if (node.host) node.addEventListener('scroll', event, sig)
      if (node.nodeType === Node.DOCUMENT_NODE && node !== document) {
        for (const name of inputEvents) node.addEventListener(name, event, sig)
        node.addEventListener('scroll',schedule,sig)
      }
      changes.observe(node, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: [
        'hidden',
        'aria-hidden',
        'aria-label',
        'aria-labelledby',
        'aria-level',
        'inert',
        'placeholder',
        'aria-expanded',
        'aria-selected',
        'aria-current',
        'data-state',
        'data-theme',
        'data-bs-theme',
        'data-mode',
        'data-color-mode',
        'data-color-scheme',
        'color-scheme',
        'theme',
        'content',
        'aria-disabled',
        'disabled',
        'role',
        'title',
        'class',
        'style',
        'href',
        'target',
        'rel',
        'download',
        'ping',
        'value',
        'alt',
        'type',
      ],
      })
    }
    document.addEventListener('load', e => {
      if (e.target.localName === 'link' && e.target.relList.contains('stylesheet')) schedule()
      if (e.target.localName === 'iframe') {
        dirty = true
        schedule()
      }
    }, sig)
    watch(document.documentElement)
    document.addEventListener(
      'visibilitychange',
      () => {
        if (!document.hidden) {
          dirty = true
          schedule()
        }
      },
      sig,
    )
    window.addEventListener('scroll', schedule, { capture: true, passive: true, signal: ctrl.signal })
    window.addEventListener(
      'resize',
      () => {
        dirty = !!steps[i]
        schedule()
      },
      sig,
    )
    window.addEventListener('transitionend', schedule, sig)
    const moved = (msg, sender, reply) => {
      if (
        msg.kind === 'coach-control' &&
        run &&
        run === msg.run &&
        sender.id === chrome.runtime.id &&
        sender.url?.startsWith(chrome.runtime.getURL('ui/'))
      ) {
        if (msg.action === 'locate') {
          reply(active && host.isConnected && i < steps.length)
          return
        }
        const control = { next: i >= steps.length ? 'again' : 'next', back: 'back', exit: 'quit' }[
          msg.action
        ]
        const button = control && $('#' + control)
        if (button && !button.hidden && !button.disabled) {
          reply(true)
          button.click()
        } else reply(false)
        return
      }
      if (msg.kind === 'moved' && sender.id === extension?.runtime?.id && !sender.tab && run && run === msg.run) close(false)
    }
    extension?.runtime?.onMessage?.addListener(moved)
    close = (tell = true) => {
      clearTimeout(boardTimer)
      if (!active) return
      active = false
      view.voice?.close()
      changes.disconnect()
      measure.disconnect()
      clearTimeout(rescan)
      clearTimeout(scrollTimer)
      clearTimeout(revealTimer)
      cancelAnimationFrame(frame)
      try { extension?.runtime?.onMessage?.removeListener(moved) } catch {}
      themeMedia.removeEventListener('change', renderTheme)
      try { extension?.storage?.onChanged.removeListener(onTheme) } catch {}
      ctrl.abort()
      if (card.open) card.close()
      host.remove()
      if (tell) notify('close')
    }
    $('#quit').onclick = () => close()
    $('#next').onclick = (e) => {
      if (steps[i]?.switchTab) {
        if (e.isTrusted) notify('request-tab')
        return
      }
      if (restart && !target && e.isTrusted) {
        restart = false
        return draw()
      }
      // Manual recovery belongs to the on-page lesson. A pending route
      // or restart still requires a fresh check of the destination.
      if (returning && (!(options.compact || options.panel) || !e.isTrusted || returning === 'restart' || returning.startsWith('wait:')))
        return locate()
      const afterAction = e.isTrusted && steps[i]?.event !== 'manual'
      i++
      draw(afterAction)
    }
    $('#back').onclick = () => {
      if (i) {
        i--
        if (
          i &&
          steps[i]?.key === 'edit' &&
          steps[i + 1]?.key === 'photo' &&
          pin?.match('photo', visible).length === 1
        )
          i--
        draw()
      }
    }
    $('#again').onclick = () => {
      if (run && owner && (options.compact || options.panel)) {
        extension.runtime.sendMessage({kind:'lesson-repeat',run}).catch(() => false).then(accepted => {
          if (!accepted && active) $('p').textContent = 'Откройте чат Хостес, чтобы запустить урок снова.'
        })
        return
      }
      i = 0
      checked = 0
      draw()
    }
    // This button scrolls the currently open menu. Keep focus on its trigger
    // and don't let the site treat our own click as an outside dismissal.
    $('#find').onpointerdown = e => e.stopPropagation()
    $('#find').onmousedown = e => {
      e.preventDefault()
      e.stopPropagation()
    }
    $('#find').onclick = e => {
      e.stopPropagation()
      target?.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
    }
    if (options.verifying && key(steps[i]?.check)) waitForResult(options.verifying === 'existing')
    else draw()
    return palette
  }
  globalThis.HostessCoach = { start, labels, stop: () => close() }
})()
