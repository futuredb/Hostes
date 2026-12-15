// Computer Use for one panel request. Scope stays in this worker. Model tools
// accept only session-local tab numbers and fresh, single-use element handles.
function HostessComputer(port, pages, site, pageTitle, lookup) {
  const tabs = []
  // Real browser tab handles fit the lesson schema. Disposable views have
  // separate, never reused handles, so a long tour cannot consume tab slots.
  const snapshots = new Map()
  let nextSnapshot = 32
  const routes = new Map()
  const maxReplaySteps = 12 // same limit as src/probe.rs
  const lifetime = new AbortController()
  let study
  const changed = 'Вкладка изменилась. Не продолжайте проверку по старым данным.'
  const expiredTarget = 'Эта команда уже использована или устарела. Обновите список через inspect нужного tab и берите только новые target. Не повторяйте старые команды.'
  const wrongView = 'Цель получена на другом экране. Используйте tab из того же ответа, что и target.'
  const denied =
    'Нет доступа к интерфейсу. Для проверки откройте настройки Хостес и разрешите доступ к выбранному сайту.'
  const noImage = 'Нет доступного снимка выбранной вкладки.'
  const unchanged = 'Проверьте другой доступный путь. Включайте в урок только открытые экраны.'
  const unavailable = 'Не найдены компоненты отдельного браузера. Проверьте установку Node.js, Playwright и Chromium для Хостес.'
  const launchFailed = 'Не удалось запустить отдельный Chromium. Проверьте установку браузера для Хостес.'
  let root,
    origin,
    windowId,
    closed = false,
    viewEpoch = 0
  function requireState(ok, message = changed) {
    if (!ok) throw message
  }
  function related(t) {
    return site(t) && t.windowId === windowId && new URL(t.url).origin === origin &&
      !(typeof hostessStudyTabs !== 'undefined' && hostessStudyTabs.has(t.id))
  }
  async function current(ref) {
    if (ref !== tabs[0]) await current(tabs[0])
    requireState(ref && !closed)
    const t = await chrome.tabs.get(ref.id).catch(() => null)
    if (ref.temporary && ref.source) ref.url = ref.source.url
    if (t && ref.document && ref.url !== t.url && !ref.invalid && related(t) &&
        typeof hostessStudyReflow === 'function' && hostessStudyReflow(t.id, ref.url, t.url)) {
      const [proof] = await chrome.scripting.executeScript({
        target:{tabId:t.id,documentIds:[ref.document]}, func:() => location.href,
      }).catch(() => [])
      requireState(proof?.documentId === ref.document && proof.result === t.url)
      ref.url = t.url
    }
    requireState(!closed && related(t) && ref.url === t.url && !ref.invalid)
    if (ref === tabs[0]) requireState(pages.get(t.id)?.page === root.page)
    return t
  }
  async function bind(selected) {
    const saved = lookup ? await lookup(selected.tab, selected.page) : pages.get(selected.tab)
    requireState(saved && selected.page === saved.page)
    const t = await chrome.tabs.get(selected.tab).catch(() => null)
    requireState(site(t) && saved.url === t.url && !closed)
    root = selected
    origin = new URL(t.url).origin
    windowId = t.windowId
    tabs.push({ id: t.id, url: t.url, document: saved.document })
  }
  async function list() {
    if (!(await chrome.permissions.contains({ permissions: ['tabs'] }))) {
      return { tabs: [{ tab: 0, title: pageTitle(await current(tabs[0])) }] }
    }
    const rows = []
    const u = new URL(origin)
    const shared = await chrome.permissions.contains({ origins: [u.protocol + '//' + u.hostname + '/*'] })
    let skipped = 0
    for (const t of await chrome.tabs.query({ windowId })) {
      if (!related(t)) continue
      // A discarded tab has a title but no readable document. Never wake
      // it or use it as an alternative to the selected page.
      if (t.id !== tabs[0].id && (t.discarded || t.frozen)) continue
      // A title grant does not imply a scripting grant. Check temporary
      // access without reading content, and omit inaccessible siblings.
      if (!shared && t.id !== tabs[0].id) {
        const [frame] = await chrome.scripting
          .executeScript({
            target: { tabId: t.id },
            func: () => true,
          })
          .catch(() => [])
        if (!frame?.documentId || frame.result !== true) {
          skipped++
          continue
        }
      }
      let tab = tabs.findIndex((r) => r.id === t.id && !r.invalid && r.url === t.url)
      if (tab < 0 && tabs.length < 24) tab = tabs.push({ id: t.id, url: t.url }) - 1
      if (tab >= 0) rows.push({ tab, title: pageTitle(t) })
    }
    await current(tabs[0])
    return { tabs: rows, restricted: skipped > 0 || undefined }
  }

  async function scan(ref, offset = 0, menuOnly = false) {
    await current(ref)
    if (ref.temporary) {
      // A snapshot can issue another handle, but the next action replays and
      // checks every parent in a new isolated browser before using it.
      await scan(ref.source)
      const { controls, width, height, locale, assets, truncated } = ref.snapshot
      return {
        controls: controls.slice(offset, offset + 80),
        next: controls.length > offset + 80 && offset + 80 <= 1000 ? offset + 80 : undefined,
        truncated,
        width,
        height,
        locale,
        digests: assets,
      }
    }
    const target = { tabId: ref.id }
    if (ref.document) target.documentIds = [ref.document]
    const [frame] = await chrome.scripting
      .executeScript({
        target,
        func: observe,
        args: [ref.url, offset, null, menuOnly],
      })
      .catch(async (error) => {
        await current(ref)
        const u = new URL(ref.url)
        const site = { origins: [u.protocol + '//' + u.hostname + '/*'] }
        if (!(await chrome.permissions.contains(site))) throw denied
        throw error
      })
    requireState(frame?.documentId && frame.result)
    ref.document = frame.documentId
    const tab = await current(ref)
    if (tab.active === false) frame.result.hidden = true
    return frame.result
  }

  const route = (href, currentDocument) => hostessRoute(href, origin, currentDocument)
  async function embeddedItems(ref, embeds) {
    const candidates = embeds.filter(({ src }) => hostessRoute(src, new URL(src).origin, true))
    if (!candidates.length) return []
    // Only locate direct children within the already granted host. A
    // frame index alone cannot identify a document after a navigation.
    const frames = await chrome.scripting
      .executeScript({
        target: { tabId: ref.id, allFrames: true },
        func: (owner, allowed) => {
          if (
            window === top ||
            parent !== top ||
            location.ancestorOrigins[0] !== owner ||
            self.origin !== location.origin
          )
            return
          return allowed.find(({ slot, src }) => src === location.href && parent[slot] === window)?.slot
        },
        args: [origin, candidates],
      })
      .catch(() => [])
    if (!frames.some((f) => f.frameId === 0 && f.documentId === ref.document)) return []
    const groups = await Promise.all(
      candidates.map(async ({ slot, src }) => {
        const child = frames.find((f) => f.frameId && f.result === slot)
        if (!child?.documentId) return []
        const [read] = await chrome.scripting
          .executeScript({
            target: { tabId: ref.id, documentIds: [child.documentId] },
            func: observe,
            args: [src, 0, null, true, false, { embedded: { slot, parent: origin } }],
          })
          .catch(() => [])
        if (!Array.isArray(read?.result) || read.documentId !== child.documentId) return []
        return read.result.map(({ label, role, disabled }) => ({
          role,
          disabled,
          label: label + ' ⟦Панель ' + (slot + 1) + '⟧',
          embedded: true,
          localFrame: { slot, document: child.documentId },
        }))
      }),
    )
    await current(ref)
    return groups.flat().slice(0, 24)
  }
  // Only an unused handle on the same document, view and slice can survive
  // a re-read. Never match by label alone or restore a consumed handle.
  function controlKey({ role, label, link, disclosure, returnLink, active }) {
    return JSON.stringify([role, label, link, disclosure, !!returnLink, !!active])
  }
  async function inspect(tab, offset = 0, workflow = false) {
    const ref = tabs[tab] || snapshots.get(tab)
    requireState(ref)
    // activeTab allows a read of the original only. A public navigation can
    // be checked in a separate browser with no access to this profile.
    if (!ref.temporary) {
      ref.entry = hostessProbeEntry(ref.url)
      ref.simplified = ref.entry !== ref.url
    }
    const u = new URL(ref.entry || ref.url)
    const allowed = await chrome.permissions.contains({ origins: [u.protocol + '//' + u.hostname + '/*'] })
    const anonymous =
      hostessViewQuery(u) &&
      (['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) ||
        (u.protocol === 'https:' &&
          !u.port &&
          u.hostname.includes('.') &&
          !/\.(internal|local|test|lan|home|localhost|\d+)$/i.test(u.hostname)))
    const canNavigate = allowed || anonymous
    const canVisit = allowed && (!ref.temporary || !!ref.visit) &&
      typeof HostessVisit === 'function' && !!chrome.declarativeNetRequest?.updateSessionRules &&
      hostessStudyUrl(ref.url, origin)
    const replayable = route(u.href, true)
    // A link begins a new document. Only disclosures replay the whole
    // path. Keep the final visible labels for the last explanatory step.
    const navigationLimit = ref.steps?.length >= maxReplaySteps ? 'depth' : undefined
    const { controls, next, truncated, embeds, hidden } = await scan(ref, offset, !canNavigate || !replayable)
    const background = !ref.temporary && hidden === true
    // A tour may inspect sibling sections separately. Recognize the same
    // destination without sharing URLs or making action handles reusable.
    const strip = controls.filter(c => c.role === 'tab')
    const labels = strip.map(c => c.label)
    const singleStrip = strip.filter(c => c.active).length === 1 && new Set(labels).size === strip.length
    const source = ref.source || ref
    // Two sibling sections may each have the same language tabs. Bind
    // their evidence to the page that owns the strip, including its
    // initially selected tab, which may have no action handle.
    const stripPage = ref.visit?.findLast(step => step.link)?.link || u.href
    function localRoute(parts) {
      const key = JSON.stringify([source.id, source.document, ...parts])
      if (!routes.has(key)) routes.set(key, crypto.randomUUID())
      return routes.get(key)
    }
    // Inspecting the next slice must not cancel a queued section tour.
    // Retire missing or changed actions in just the slice we refreshed.
    ref.targets ??= new Map()
    const unused = new Map()
    for (const [token, action] of ref.targets) {
      if (action.offset !== offset) continue
      unused.set(controlKey(action), token)
      ref.targets.delete(token)
    }
    const images = []
    const items = controls.map(
      ({ role, label, active, link, disclosure, menu, glyph, appeared, disabled, relativeToTrigger, returnLink, place, localAnchor, visit, panel, navigation }) => {
        const item = { role, label, active, menu }
        if (navigation && (role === 'a' || role === 'link')) item.localNavigation = true
        if (role === 'tab' && active && ['code','text'].includes(panel)) item.panel = panel
        if (localAnchor) item.localAnchor = localAnchor
        if ((background || ref.visit) && typeof place === 'string' && /^(top|middle|bottom)-(left|center|right)$/.test(place))
          item.place = place
        if (disabled) item.disabled = true
        if (appeared) item.appeared = true
        if (appeared && ['below', 'above', 'left', 'right'].includes(relativeToTrigger))
          item.relativeToTrigger = relativeToTrigger
        if (glyph?.startsWith('data:image/png;base64,iVBOR') && glyph.length < 5000 && images.length < 12) {
          item.icon = images.push(glyph.slice('data:image/png;base64,'.length))
        }
        const live = !!(canVisit && visit && !active && !navigationLimit &&
          (!link || hostessStudyUrl(link, origin, false)))
        if (
          canNavigate && !disabled &&
          (live || (!ref.visit && (route(link) || (disclosure && replayable && !navigationLimit)))) &&
          (!returnLink || (tab === 0 && active && !ref.simplified && link === ref.url &&
            !u.search && !u.hash && ['a', 'link'].includes(role))) &&
          controls.filter((c) => c.role === role && c.label === label).length === 1
        ) {
          const action = { role, label, link, disclosure, offset, returnLink, active }
          if (live) item.visit = action.visit = true
          item.target = unused.get(controlKey(action)) || crypto.randomUUID()
          if ((role === 'link' || role === 'a') && (route(link) || (live && link)))
            item.localRoute = localRoute([link])
          if (disclosure === 'unmarked') item.unmarked = true
          if (returnLink) item.returnLink = true
          ref.targets.set(item.target, action)
        }
        if (role === 'tab' && singleStrip && !ref.session && (item.target || active))
          item.localRoute = localRoute([stripPage, labels, label])
        return item
      },
    )
    if (tab === 0 && !ref.temporary) {
      await Promise.all(controls.map(async (control, i) => {
        if (!control.sibling || !items[i].target || !items[i].localRoute) return
        // Only an opaque binding stays in the panel. The model sees no URL.
        const bytes = new TextEncoder().encode(control.link)
        const hash = await crypto.subtle.digest('SHA-256', bytes)
        items[i].localSibling = Array.from(new Uint8Array(hash)).join('-')
      }))
    }
    if (allowed && !ref.temporary && !offset && embeds?.length)
      items.push(...(await embeddedItems(ref, embeds)))
    let graph
    if (workflow && !offset && ref.temporary) {
      graph = ref.snapshot.workflow
    } else if (workflow && !offset) {
      ref.graphRequested = true
      const oldBoard = [...ref.targets].find(([, action]) => action.diagram)
      if (oldBoard) ref.targets.delete(oldBoard[0])
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: ref.id, documentIds: [ref.document] },
        func: hostessWorkflow,
        args: [ref.url],
      })
      await current(ref)
      requireState(frame?.documentId === ref.document && frame.result)
      graph = frame.result
      if (!navigationLimit && canNavigate && replayable && !graph.nodes.length && typeof hostessBoard === 'function') {
        const hash = await boardHash(ref)
        if (hash) {
          const target = oldBoard?.[1].diagram === hash ? oldBoard[0] : crypto.randomUUID()
          ref.targets.set(target, { diagram: hash })
          items.push({ role: 'diagram', label: 'Узлы схемы на холсте', target })
        }
      }
    }
    for (const label of graph?.nodes || []) {
      if (!items.some(item => item.role === 'task' && item.label === label)) items.push({ role: 'task', label })
    }
    // Never send browser tab/document IDs to the planner. The panel strips
    // this binding before forwarding the observation and keeps it per turn.
    let localPage
    if (!ref.temporary && ref.document) {
      const page = pages.get(ref.id)
      if (page?.url === ref.url && page.page && (!page.document || page.document === ref.document)) {
        const t = await current(ref)
        localPage = { tab: ref.id, page: page.page, document: ref.document, windowId, title: pageTitle(t) }
      }
    }
    return {
      tab,
      localPage,
      background: background || undefined,
      items,
      workflow: graph,
      simplified: ref.simplified || undefined,
      icons: images.length ? images : undefined,
      next,
      truncated,
      navigationLimit,
      navigation: ref.visit ? 'browser' : ref.session
        ? 'sessionReplay'
        : ref.temporary
          ? 'isolated'
          : allowed
            ? 'scoped'
            : anonymous
              ? 'publicNavigation'
              : 'activeTabOnly',
    }
  }

  async function existingPage(ref, link) {
    if (
      !link ||
      link === ref.url ||
      !route(link) ||
      !(await chrome.permissions.contains({ permissions: ['tabs'] }))
    )
      return
    const matches = (await chrome.tabs.query({ windowId })).filter(
      (t) => related(t) && t.id !== ref.id && !t.discarded && !t.frozen && t.url === link,
    )
    if (matches.length !== 1 || tabs.length >= 32) return
    // A pinned tab may already have the exact destination after login. Read
    // its actual document, never copy credentials, reload it or switch focus.
    const entry = { id: matches[0].id, url: link }
    const tab = tabs.push(entry) - 1
    try {
      const found = await inspect(tab, 0, !!(ref.source || ref).graphRequested)
      await current(ref)
      return { ...found, navigation: 'existing' }
    } catch (error) {
      entry.invalid = true
      if (error !== denied) throw error
    }
  }

  async function boardHash(ref, reference = false) {
    const [frame] = await chrome.scripting
      .executeScript({
        target: { tabId: ref.id, documentIds: [ref.document] },
        func: hostessBoard,
        args: [ref.url, reference],
      })
      .catch(() => [])
    await current(ref)
    if (frame?.documentId === ref.document) return frame.result
  }
  async function sessionMenu(ref, resource) {
    await current(ref)
    const [frame] = await chrome.scripting
      .executeScript({
        target: { tabId: ref.id, documentIds: [ref.document] },
        func: hostessSessionMenu,
        args: [ref.url, resource],
      })
      .catch(() => [])
    await current(ref)
    if (frame?.documentId !== ref.document || !frame.result?.items?.length) return
    const { aliases, tree, items } = frame.result
    return { aliases: new Map(aliases), menu: tree && { path: resource, tree }, items }
  }
  async function anonymousNavigation(ref, action, state, token) {
    const entry = action.link ? new URL(action.link, origin).href : ref.entry || ref.url
    if (!token || !route(entry, !!action.diagram || !action.link)) return
    const parents = [...(!ref.steps && action.offset ? (await scan(ref)).controls : []), ...state.controls]
    const steps =
      ref.steps ||
      parents
        .filter(
          (c) =>
            (c.expanded || (c.role === 'tab' && c.active)) &&
            parents.filter((x) => x.label === c.label && x.role === c.role).length === 1,
        )
        .slice(-5)
        .map(({ role, label }) => ({ role, label, optional: true }))
    const control = state.controls.find((c) => c.role === action.role && c.label === action.label)
    const path = action.link
      ? []
      : [
          ...steps,
          { role: action.role, label: control.alias || action.label, optional: false, filter: action.filter },
        ]
    if (path.length > maxReplaySteps) return
    const { width, height, locale } = state
    const workflow = !!(ref.source || ref).graphRequested
    const assets =
      state.digests ||
      (await Promise.all(
        [
          ...(state.documents || []).filter((url) => route(url)).map((url) => 'frame:' + url.split('#')[0]),
          ...(state.assets || []),
        ]
          .slice(0, 256)
          .map(async (src) => {
            const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(src))
            return Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, '0')).join('')
          }),
      ))
    // Leave time for document checks and sending the observation to the CLI.
    // More fast disclosures may fit the same overall command deadline.
    const replayTime = Math.max(0, Math.min(6, path.length - 1)) * 2400
    const until = Date.now() + 15100 + replayTime
    const probe = (menu) =>
      HostessCodex.request('probe', {
        url: entry, width, height, locale, steps: path, token, assets, menu, workflow,
      }, AbortSignal.any([
        lifetime.signal,
        AbortSignal.timeout(Math.max(0, Math.min(12100 + replayTime, until - Date.now()))),
      ]))
        .catch(() => null)
        .then(result => {
          if (result?.reason === 'browserUnavailable') throw unavailable
          if (result?.reason === 'browserLaunch') throw launchFailed
          return result
        })
    let session = ref.session
    let result = await probe(session?.menu)
    if (action.diagram) {
      if (!result?.board?.reference || (await boardHash(ref, result.board.reference)) !== action.diagram)
        return
      const nodes = result.board.nodes
        .filter(
          (n) =>
            typeof n.label === 'string' &&
            /^[\p{L}][\p{L}\p{N} _().-]{1,45}$/u.test(n.label) &&
            !/secret|password|token|key|парол|секрет|cookie|credential|otp|passcode|[a-z0-9_-]{23,}/i.test(
              n.label,
            ) &&
            (n.label.match(/\p{N}/gu)?.length || 0) <= 3 &&
            Array.isArray(n.box) &&
            n.box.length === 4 &&
            n.box.every((v) => Number.isFinite(v) && v >= 0 && v <= 1),
        )
        .slice(0, 30)
      if (!nodes.length) return
      const workflow = { nodes: nodes.map(n => n.label), edges: [], tasks: [], icons: [] }
      if (result.board.truncated || result.board.nodes.length > nodes.length)
        Object.assign(workflow, { truncated: true, limits: ['canvas'] })
      return {
        navigation: 'canvas',
        board: { hash: action.diagram, nodes },
        items: nodes.map(({ label }) => ({ role: 'task', label })),
        workflow,
      }
    }
    if (!ref.temporary && !action.link) {
      const resource =
        result?.protectedMenu ||
        (!result?.clicked && !result?.hovered && !result?.scrolled && control.menuPath)
      if (resource) {
        session = await sessionMenu(ref, resource)
        if (!session) return
        if (result?.startup) {
          // Some SPAs fetch the entire signed-in navigation tree before
          // painting a single control. Only replay the unique clicked root.
          const match = session.items.filter((i) => i.label === action.label)
          const aliases = [...session.aliases].filter(([, label]) => label === action.label)
          if (!session.menu || match.length !== 1 || aliases.length !== 1) return
          session.menu.trigger = aliases[0][0]
          session.items = match[0].menu || []
        }
        // A protected or verified startup menu arms one exact retry. An
        // attribute alone provides structure without another browser.
        result =
          result?.protectedMenu && session.menu && Date.now() + 1000 < until
            ? await probe(session.menu)
            : null
      }
    }
    await current(ref)
    if (session) {
      // Only keep controls the site's own code actually made visible. Bind
      // placeholders back to labels in the worker. No private text or URLs
      // enter the anonymous browser, even when following nested disclosures.
      const controls =
        result?.replayed &&
        (result?.clicked || result?.hovered || result?.scrolled) &&
        result.controls?.flatMap((c) => {
          const label = session.aliases.get(c.label)
          if (!label || (session.menu?.trigger && !c.appeared && !ref.session)) return []
          return [
            {
              label,
              alias: c.label,
              role: c.role,
              active: c.active,
              disclosure: c.disclosure,
              appeared: c.appeared,
            },
          ]
        })
      if (!controls?.length)
        return ref.session || !session.items.length
          ? undefined
          : { navigation: 'sessionMenu', items: session.items }
      result.controls = controls
    }
    if (
      !(action.link
        ? result?.document
        : result?.clicked || result?.hovered || result?.scrolled || result?.filtered) ||
      !Array.isArray(result.controls)
    )
      return
    const source = ref.source || ref
    // Preserve the actual gesture for each verified parent. A later open
    // starts a fresh browser, but does not need to rediscover the gesture.
    if (path.length && ['click', 'hover', 'arrowDown', 'scroll', 'filter'].includes(result.gesture))
      path[path.length - 1].replay = result.gesture
    // Bound retained screenshots, not the number of visited sections.
    // The panel keeps their lightweight evidence for the entire lesson.
    if (snapshots.size >= 32) snapshots.delete(snapshots.keys().next().value)
    const next = nextSnapshot++
    snapshots.set(next, {
      id: source.id,
      url: source.url,
      source,
      entry,
      steps: path,
      temporary: true,
      simplified: ref.simplified && !action.link,
      session,
      snapshot: {
        controls: result.controls,
        preview: !session && !result.filtered && result.preview,
        width,
        height,
        locale,
        assets,
        truncated: result.truncated,
        workflow: result.workflow,
      },
    })
    const opened = await inspect(next, 0, workflow)
    if (action.returnLink) {
      // A successful GET alone might be a sign-in page. Require a unique
      // matching destination title and re-read the original link after it.
      const headings = result.controls.filter(c => c.role === 'h1')
      const live = await scan(ref, action.offset)
      opened.returnVerified = !result.destination && headings.length === 1 &&
        headings[0].label.toLowerCase() === action.label.toLowerCase() &&
        live.controls.filter(c => c.returnLink && c.active && c.link === ref.url &&
          c.role === action.role && c.label === action.label).length === 1
    }
    if (result.destination) opened.destination = result.destination
    if (['hover', 'scroll', 'arrowDown', 'filter'].includes(result.gesture)) opened.gesture = result.gesture
    return opened
  }

  async function open(tab, token, commandToken, filter) {
    const ref = tabs[tab] || snapshots.get(tab)
    requireState(ref)
    const action = ref.targets?.get(token)
    if (!action) {
      if ([...tabs, ...snapshots.values()].some(view => view.targets?.has(token))) throw wrongView
      throw expiredTarget
    }
    if (action.diagram) {
      ref.targets.delete(token)
      const state = await scan(ref)
      const diagram = await anonymousNavigation(
        ref,
        { ...action, link: ref.entry || ref.url },
        state,
        commandToken,
      )
      if (!diagram) throw unchanged
      return { tab, ...diagram }
    }
    if (action.role === 'search') {
      requireState(
        action.disclosure === 'filter' &&
          typeof filter === 'string' &&
          /^[\p{L}][\p{L} -]{0,39}$/u.test(filter) &&
          filter.trim() === filter,
        'Для поиска укажите короткое слово без цифр и специальных знаков.',
      )
      action.filter = filter
    } else requireState(filter == null)
    ref.targets.delete(token)
    const state = await scan(ref, action.offset)
    const { controls } = state
    const matches = controls.filter(c => c.role === action.role && c.label === action.label)
    requireState(matches.length === 1 && !matches[0].disabled && controlKey(matches[0]) === controlKey(action))
    requireState(action.disclosure || action.link || action.visit)
    const selectedMenu = async (compare = false) => {
      const live = await scan(ref, action.offset, { role: action.role, label: action.label, compare })
      const matches = live.controls.filter(
        c => c.role === action.role && c.label === action.label && c.disclosure === action.disclosure,
      )
      if (matches.length === 1 && matches[0].menu?.length) return matches[0].menu
    }
    try {
      const existing = await existingPage(ref, action.link)
      if (existing) return existing
      if (action.visit && matches[0].visit) {
        const source = ref.source || ref
        const u = new URL(source.url)
        requireState(await chrome.permissions.contains({ origins:[u.protocol + '//' + u.hostname + '/*'] }), denied)
        study ??= HostessVisit(origin, windowId, current)
        const activeTabs = ref.visit ? [] : state.controls.filter(c => c.role === 'tab' && c.active)
        // A persistent rail can lead straight to a sibling. Revalidate
        // the exact link on the source, including its URL, before shortening
        // a replay which might otherwise cross a one-time dialog.
        const sourceControls = ref.visit && action.link ? (await scan(source)).controls : state.controls
        const result = ref.dismissed?.token === token ? ref.dismissed.result : await study.visit(source, ref.visit, action,
          activeTabs.length === 1 ? activeTabs[0].label : undefined, sourceControls)
        await current(source)
        if (result) {
          if (snapshots.size >= 32) snapshots.delete(snapshots.keys().next().value)
          const next = nextSnapshot++
          snapshots.set(next, {
            id:source.id, url:source.url, source, temporary:true,
            visit:result.path, steps:result.path, snapshot:result.snapshot,
          })
          const view = await inspect(next)
          // Prove that dismissing a blocking information dialog really
          // exposes the next navigation links. Keep this proof local.
          const close = result.snapshot.controls.filter(c => c.dismiss && c.appeared)
          if (action.link && close.length === 1 && !view.items.some(i => i.role === 'a' && i.target)) {
            const exit = close[0]
            const behind = await study.visit(source, result.path,
              {role:exit.role, label:exit.label, disclosure:true, visit:true})
            await current(source)
            if (behind) {
              // Reuse this exact, checked transition when the planner asks
              // to look behind the dialog. Do not replay the launch dialog
              // (it may show only once) or expose the study as a user's tab.
              const button = view.items.find(i => i.visit && i.role === exit.role && i.label === exit.label)
              if (button?.target) {
                button.revealsPage = true
                snapshots.get(next).dismissed = {token:button.target, result:behind}
              }
              const items = []
              for (const c of behind.snapshot.controls) {
                if (!c.visit || !c.appeared || !c.link || c.disabled || c.active) continue
                const localRoute = routes.get(JSON.stringify([source.id,source.document,c.link]))
                if (localRoute) items.push({role:c.role,label:c.label,localRoute})
              }
              if (items.length) view.localDismiss = {label:exit.label,items}
            }
          }
          return view
        }
      }
      // Never send a signed-in path, row or detail URL to a guest browser.
      if (ref.visit || action.role === 'row') throw unchanged
      const preview = await anonymousNavigation(ref, action, state, commandToken)
      if (preview?.items) {
        // A guest can successfully open the same menu but see different
        // entries. Keep evidence from the selected document separate.
        if (!ref.temporary && !action.link && preview.navigation === 'isolated' &&
            (action.disclosure === true || action.disclosure === 'hover')) {
          const menu = await selectedMenu(true)
          const added = new Set(preview.items.filter(i => i.appeared).map(i => i.label))
          if (menu?.some(i => i.menu?.length || !added.has(i.label))) preview.pageMenu = menu
        }
        return { tab, ...preview }
      }
      throw unchanged
    } catch (error) {
      // A site can depend on cookies, JavaScript modules or persistent
      // storage the sandbox cannot use. Keep isolation and report only the
      // menu structure still present on the pinned document.
      if (action.link || ![unchanged, changed, unavailable, launchFailed].includes(error)) throw error
      const items = await selectedMenu()
      if (!items) throw error
      return { tab, navigation: 'menuPreview', items }
    }
  }

  async function screenshot(tab = 0, observed) {
    if (tab !== 0) {
      const ref = tabs[tab] || snapshots.get(tab)
      requireState(ref?.temporary && !ref.session && !ref.visit, noImage)
      await current(ref)
      await scan(ref.source)
      const png = ref.snapshot.preview
      requireState(typeof png === 'string' && png.startsWith('iVBOR') && png.length < 640000, noImage)
      return { png }
    }
    const ref = tabs[0]
    const epoch = viewEpoch
    const before = observed || await scan(ref)
    requireState(!before.hidden && before.rects.length && (await current(ref)).active, noImage)
    const raw = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' }).catch(() => {
      throw noImage
    })
    const after = await scan(ref)
    requireState(
      (await current(ref)).active && viewEpoch === epoch && JSON.stringify(before) === JSON.stringify(after),
    )
    const bitmap = await createImageBitmap(await (await fetch(raw)).blob())
    const scale = Math.min(1, 1100 / bitmap.width, 850 / bitmap.height)
    const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    context.fillStyle = '#eee'
    context.fillRect(0, 0, canvas.width, canvas.height)
    // Only copy small verified control rectangles. No full screenshot leaves the worker.
    for (const [x, y, w, h] of before.rects) {
      const sx = bitmap.width / before.width,
        sy = bitmap.height / before.height
      context.drawImage(
        bitmap,
        x * sx,
        y * sy,
        w * sx,
        h * sy,
        x * sx * scale,
        y * sy * scale,
        w * sx * scale,
        h * sy * scale,
      )
    }
    bitmap.close()
    return encodeScreen(canvas)
  }

  async function encodeScreen(canvas) {
    const bytes = new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer())
    requireState(bytes.length < 540000)
    let data = ''
    for (let i = 0; i < bytes.length; i += 8192) data += String.fromCharCode(...bytes.subarray(i, i + 8192))
    return { png: btoa(data) }
  }

  // captureVisibleTab cannot target an inactive document. Render only the
  // verified, visible controls at their measured positions. No page pixels,
  // inferred controls, inputs, row data or URLs are read for this image.
  async function layoutScreen({ width, height, controls }) {
    const visible = controls.filter(c => c.layout && !c.disabled)
    if (!visible.length || !(width > 0 && height > 0)) return
    const scale = Math.min(1, 1100 / width, 850 / height)
    const canvas = new OffscreenCanvas(Math.ceil(width * scale), Math.ceil(height * scale))
    const ctx = canvas.getContext('2d')
    ctx.fillStyle = '#f4f5f7'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.scale(scale, scale)
    ctx.textBaseline = 'middle'
    for (const c of visible) {
      const [x, y, w, h] = c.layout
      ctx.fillStyle = c.active ? '#283b70' : c.appeared ? '#cce8ff' : '#fff'
      ctx.strokeStyle = c.appeared ? '#2675b5' : '#aab3c4'
      ctx.fillRect(x, y, w, h)
      ctx.strokeRect(x, y, w, h)
      ctx.fillStyle = c.active ? '#fff' : '#16223b'
      ctx.font = Math.min(16, h * 0.7) + 'px sans-serif'
      ctx.fillText(c.label, x + 3, y + h / 2, Math.max(1, w - 6))
    }
    return { kind:'layout', ...await encodeScreen(canvas) }
  }

  // One attachment per visited view, never per page of the same list.
  // Bounded independently of how many sections a tour may explore.
  let previews = 0
  async function attachScreen(command, value) {
    if (!command.withPreview || command.offset || command.filter || command.workflow ||
        previews >= 20 || !value.items?.length) return value
    const ref = tabs[value.tab] || snapshots.get(value.tab)
    if (!ref || ref.previewSent || ref.session || (!ref.temporary && value.tab !== 0)) return value
    let screen
    if (ref.temporary && !ref.visit) {
      if (!ref.snapshot.preview) return value
      screen = { kind:'masked', ...await screenshot(value.tab) }
    } else {
      const state = await scan(ref)
      if (!state.controls.every((c,i) => c.label === value.items[i]?.label && c.role === value.items[i]?.role))
        return value
      if (value.tab === 0 && !state.hidden && state.rects?.length) {
        const capture = await screenshot(0, state).catch(() => null)
        if (capture) screen = {kind:'masked', ...capture}
      }
      screen ??= await layoutScreen(state)
    }
    if (screen) {
      await current(ref)
      ref.previewSent = true
      previews++
      value.screen = screen
    }
    return value
  }

  async function run({ selected, command }) {
    if (!root) await bind(selected)
    requireState(root.tab === selected.tab && root.page === selected.page)
    await current(tabs[0])
    switch (command.op) {
      case 'tabs':
        return list()
      case 'inspect':
      case 'open': {
        const value = command.op === 'inspect'
          ? await inspect(command.tab, command.offset, command.workflow)
          : await open(command.tab, command.target, command.token, command.filter)
        // A denied or failed image must never lose a verified transition.
        return attachScreen(command, value).catch(() => value)
      }
      case 'screenshot':
        return screenshot(command.tab)
      default:
        throw denied
    }
  }
  function trackFocus({ windowId: activatedWindow }) {
    if (windowId === activatedWindow) viewEpoch++
  }
  function invalidate(id, change) {
    if (change.url || change.status === 'loading') {
      for (const ref of tabs) {
        if (ref.id !== id) continue
        if (ref.document && typeof hostessStudyReflow === 'function' &&
            hostessStudyReflow(id, ref.url, change.url)) continue
        ref.invalid = true
      }
    }
  }
  chrome.tabs.onActivated.addListener(trackFocus)
  chrome.tabs.onUpdated.addListener(invalidate)
  function close() {
    closed = true
    lifetime.abort()
    study?.close()
    chrome.tabs.onActivated.removeListener(trackFocus)
    chrome.tabs.onUpdated.removeListener(invalidate)
  }
  const failures = new Map([
    [denied, 'access'],
    [changed, 'changed'],
    [expiredTarget, 'expiredTarget'],
    [wrongView, 'wrongView'],
    [noImage, 'image'],
    [unchanged, 'unchanged'],
    [unavailable, 'browserUnavailable'],
    [launchFailed, 'browserLaunch'],
  ])
  function request(msg) {
    return run(msg).catch((e) => ({
      error: typeof e === 'string' ? e : 'Не удалось проверить страницу. Оставьте этот шаг пользователю.',
      needsAccess: e === denied,
      reason: failures.get(e) || 'browser',
    }))
  }
  if (port) {
    port.onDisconnect.addListener(close)
    port.onMessage.addListener(async (msg) => {
      const value = await request(msg)
      if (!closed) port.postMessage(value)
    })
  }
  return { request, close }
}
