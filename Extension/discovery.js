// Only a list request enumerates normal windows. The server never receives paths or query strings.
;(() => {
  const access = { permissions: ['tabs'] }
  const pages = new Map()
  const storage = chrome.storage.session
  const alarm = 'hostess-connect'
  let desktop, revision = 0
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  function browserName() {
    const ua =
      navigator.userAgent + ' ' + (navigator.userAgentData?.brands || []).map((b) => b.brand).join(' ')
    for (const [pattern, name] of [
      [/Dia[ /]/i, 'Dia'],
      [/Edg\/|Microsoft Edge/, 'Microsoft Edge'],
      [/Brave/, 'Brave Browser'],
      [/Arc[ /]/, 'Arc'],
      [/OPR\//, 'Opera'],
      [/Vivaldi/, 'Vivaldi'],
      [/YaBrowser/, 'Yandex'],
      [/Google Chrome/, 'Google Chrome'],
    ]) {
      if (pattern.test(ua)) return name
    }
    return 'Chromium'
  }
  async function identity() {
    let { device } = await storage.get('device')
    if (!device) {
      device = crypto.randomUUID()
      await storage.set({ device })
    }
    const { browser } = await chrome.storage.local.get('browser')
    return { device, name: browser || browserName() }
  }
  async function post(path, data, signal) {
    const r = await fetch('http://127.0.0.1:41687/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(23000)]),
    })
    if (!r.ok) throw Error('offline')
    return r.json()
  }
  function site(t) {
    if (typeof hostessStudyTabs !== 'undefined' && hostessStudyTabs.has(t?.id)) return
    if (!t?.url || t.incognito || t.pendingUrl || !/^https?:\/\//i.test(t.url)) return
    const u = new URL(t.url)
    if (u.username || u.password) return
    if (['localhost', '127.0.0.1'].includes(u.hostname) && ['4175', '41687'].includes(u.port)) return
    return u.hostname
  }
  function pageTitle(t) {
    const host = site(t)
    const title = t.title?.trim()
      .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, '')
      .replace(/\S+@\S+|\b[\w-]{32,}\b|\b\d{5,}\b/g, '…')
      .slice(0, 145)
    return !title || /(?:https?:\/\/|\S+\?\S+=)/i.test(title) || title.includes(host + '/') ? host : title
  }
  // Chromium's local favicon store. No provider or website is contacted by Hostess.
  async function favicon(t) {
    const local = new URL(chrome.runtime.getURL('_favicon/'))
    local.searchParams.set('pageUrl', t.url)
    local.searchParams.set('size', '32')
    try {
      const r = await fetch(local.href, { signal: AbortSignal.timeout(900) })
      if (!r.ok) return
      const data = new Uint8Array(await r.arrayBuffer())
      if (
        data.length > 19500 ||
        data.length < 40 ||
        ![137, 80, 78, 71, 13, 10, 26, 10].every((x, i) => x === data[i])
      )
        return
      return 'data:image/png;base64,' + btoa(String.fromCharCode(...data))
    } catch {
      return
    }
  }
  // Never pass a remote icon address to the companion or to Codex.
  // SVG data stays in an image context. It is never inserted as document markup.
  async function vectorCandidate(value, grants) {
    if (!value || value.length > 65000) return
    if (/^data:image\/svg\+xml[,;]/i.test(value)) return value
    try {
      const u = new URL(value)
      if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash ||
          !/\.svg$/i.test(u.pathname)) return
      // A tab title does not grant network access. Keep Chromium's cached
      // icon when this panel cannot load the site's vector directly.
      const host = 'https://' + u.hostname + '/*'
      if (!grants.has(host)) grants.set(host, chrome.permissions.contains({ origins: [host] }))
      if (await grants.get(host)) return u.href
    } catch {}
  }
  // Worker globals can disappear during planning. Retain proof only for a
  // requested document. No addresses, actions or element handles are saved.
  const pinKey = (id) => 'pinned:' + id
  async function pin(id, page) {
    const entry = pages.get(id)
    if (!entry || entry.page !== page || entry.document) return
    const t = await chrome.tabs.get(id)
    if (!site(t) || t.url !== entry.url) return
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: id },
      func: () => true,
    })
    if (!frame?.documentId || frame.frameId !== 0) return
    const proof = { page, document: frame.documentId, digest: await addressKey(t.url), windowId: t.windowId }
    if (pages.get(id) !== entry) return
    entry.document = proof.document
    await storage.set({ [pinKey(id)]: proof })
  }
  async function restore(id, page) {
    const key = pinKey(id)
    try {
      const proof = (await storage.get(key))[key]
      if (!proof?.document || proof.page !== page) return
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: id, documentIds: [proof.document] },
        func: () => true,
      })
      if (frame?.frameId !== 0 || frame.documentId !== proof.document) return
      const t = await chrome.tabs.get(id)
      if (!site(t) || t.windowId !== proof.windowId || (await addressKey(t.url)) !== proof.digest) return
      if ((await storage.get(key))[key]?.page !== page) return
      const entry = pages.get(id)
      if (entry?.document && entry.page !== page) return
      const restored = { page, url: t.url, document: proof.document }
      pages.set(id, restored)
      return restored
    } catch {
      // An unloaded document, revoked access or unavailable session is stale.
    }
  }
  async function lookup(id, page) {
    const entry = pages.get(id)
    return entry?.page === page ? entry : restore(id, page)
  }
  // A digest can offer the user a fresh selection in this panel only.
  // It is never evidence that an old document or its handles survived.
  const chatScope = t => addressKey(JSON.stringify([t.id, t.windowId, t.url]))
  // This identity is local to the panel. It survives pushState and worker
  // suspension, but changes with the tab, window, scheme, host or port.
  const siteKey = t => addressKey(JSON.stringify([t.id, t.windowId, new URL(t.url).origin]))
  async function list(single = false, localPanel = false, selected) {
    if (selected) {
      // A pending navigation temporarily hides even a valid tab from site().
      // Wait for the committed address without reading the provisional one.
      for (let i = 0; i < 12; i++) {
        const current = await chrome.tabs.get(selected.tab).catch(() => null)
        if (!current?.pendingUrl) break
        await pause(100)
      }
      await lookup(selected.tab, selected.page)
    }
    const icons = []
    let scope
    const tabs = [],
      windows = new Map(),
      valid = new Set()
    // With only activeTab permission, switching foreground tabs must not
    // substitute another page for the one that granted temporary access.
    const candidates = single && selected
      ? [await chrome.tabs.get(selected.tab).catch(() => null)]
      : await chrome.tabs.query(single ? { active: true, currentWindow: true } : { windowType: 'normal' })
    for (const t of candidates) {
      const host = site(t)
      if (!host) continue
      if (localPanel && t.id === selected?.tab) scope = chatScope(t)
      if (!windows.has(t.windowId)) windows.set(t.windowId, windows.size + 1)
      const old = pages.get(t.id)
      const page = old?.url === t.url ? old.page : crypto.randomUUID()
      valid.add(t.id)
      const entry = old?.page === page ? old : { page, url: t.url }
      pages.set(t.id, entry)
      if (
        (t.active || tabs.length < 120) &&
        t.favIconUrl &&
        (!entry.icon || entry.fav !== t.favIconUrl)
      ) {
        entry.fav = t.favIconUrl
        icons.push(favicon(t).then((icon) => (entry.icon = icon)))
      }
      const row = {
        id: t.id,
        page,
        title: pageTitle(t),
        host,
        position: t.index + 1,
        window: windows.get(t.windowId),
        active: t.active,
      }
      tabs.push(row)
      if (localPanel) icons.push(siteKey(t).then(value => { row.siteKey = value }))
    }
    if (!single) for (const id of pages.keys()) if (!valid.has(id)) pages.delete(id)
    await Promise.all(icons)
    // A new route needs fresh proof. Never carry element handles across
    // routes or hand the panel a document ID for a different origin.
    if (selected) {
      const row = tabs.find(t => t.id === selected.tab)
      if (row && (selected.page === row.page || row.siteKey && row.siteKey === selected.siteKey)) {
        await pin(row.id, row.page).catch(() => {})
        const entry = pages.get(row.id)
        if (entry?.page === row.page && entry.document) row.document = entry.document
      }
    }
    if (localPanel) {
      const grants = new Map()
      await Promise.all(tabs.map(async (t) => {
        const entry = pages.get(t.id)
        if (entry?.page !== t.page) return
        const src = await vectorCandidate(entry.fav, grants)
        if (src) t.vector = src
      }))
    }
    let budget = 520000
    for (const t of tabs) {
      const entry = pages.get(t.id)
      if (entry?.page === t.page && entry.icon && budget > entry.icon.length) {
        t.icon = entry.icon
        budget -= entry.icon.length
      }
    }
    return { permission: !single, tabs, ...(scope && { scope: await scope }) }
  }
  async function present({ tab: id, page, lesson, activate = false, resume, startAt, returnKey, checking }, local = false) {
    let t = await chrome.tabs.get(id).catch(() => null)
    const saved = await lookup(id, page)
    const changed = { error: 'Вкладка изменилась или закрылась. Выберите её снова.', reason: 'tabChanged' }
    const valid = () => site(t) && saved && saved.page === page && saved.url === t.url &&
      pages.get(id) === saved
    if (!valid()) return changed
    let index = 0
    if (startAt != null) {
      if (!local || resume || !Number.isInteger(startAt) || startAt < 0 || !lesson.steps[startAt]) return changed
      index = startAt
    }
    if (resume) {
      if (!local || !Number.isInteger(resume.index) || !lesson.steps[resume.index] ||
          !resume.document || t.windowId !== resume.windowId || (saved.document && saved.document !== resume.document)) return changed
      const [frame] = await chrome.scripting.executeScript({
        target: {tabId:id, documentIds:[resume.document]}, func: () => !document.querySelector('[data-hostess]'),
      }).catch(() => [])
      if (!frame?.result || frame.documentId !== resume.document || !valid()) return changed
      index = resume.index
    }
    // Finishing a plan is not a user gesture. Only the panel's explicit
    // "show in tab" button may switch away from what the user is doing.
    if (local && !t.active) {
      if (activate !== true) return { started: false, background: true }
      await chrome.tabs.update(id, { active: true })
      t = await chrome.tabs.get(id).catch(() => null)
      if (!valid() || !t.active) return changed
    }
    const origin = new URL(t.url).origin,
      run = crypto.randomUUID()
    const key = 'lesson:' + id
    const digest = Array.from(
      new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t.url))),
    ).join('-')
    const record = { origin, lesson, index, run, panel: local, queued: digest, updated: Date.now() }
    // A new document cannot recover the initial sidebar from its DOM.
    // Retain only the digest of the selected, verified page for this run.
    if (local && (lesson.startSection || lesson.steps.some(step => step.returnLink))) {
      record.returnKey = typeof returnKey === 'string' && /^(?:\d{1,3}-){31}\d{1,3}$/.test(returnKey) ? returnKey : digest
    }
    const restart = !!(local && !resume && index === 0 && lesson.startSection &&
      record.returnKey !== digest && !checking)
    if (!valid()) return changed
    await storage.set({ [key]: record })
    const doc = resume?.document || saved.document
    const target = { tabId: id, ...(doc && { documentIds: [doc] }) }
    try {
      const [frame] = await chrome.scripting.executeScript({ target, files: coachFiles })
      if (!valid() || !frame?.documentId) {
        await storage.remove(key)
        return changed
      }
      const result = await chrome.scripting.executeScript({
        target: { ...target, documentIds: [frame.documentId] },
        func: (url, l, run, compact, index, verifying, restart) => {
          if (location.href !== url) return false
          return { palette: globalThis.HostessCoach.start(l, { run, compact, index, verifying, restart }) }
        },
        args: [t.url, lesson, run, local, index, local && ['waiting','existing'].includes(checking) ? checking : false, restart],
      })
      if (!result[0]?.result) {
        await storage.remove(key)
        return changed
      }
      await chrome.action.setBadgeText({ tabId: id, text: '' }).catch(() => {})
      return { started: true, run, palette: result[0].result.palette, ...(restart && {restart}),
        ...(record.returnKey && {returnKey:record.returnKey}) }
    } catch {
      t = await chrome.tabs.get(id).catch(() => null)
      if (!valid()) {
        await storage.remove(key)
        return changed
      }
      if (local) {
        // A cancelled panel lesson must never open on a future toolbar click.
        await storage.remove(key)
        const u = new URL(t.url)
        const granted = await chrome.permissions.contains({ origins: [u.protocol + '//' + u.hostname + '/*'] })
        if (granted) return { error: 'Браузер не открыл подсказку. Обновите страницу и повторите урок.' }
        return { started: false, needsAccess: true }
      }
      await chrome.action.setBadgeText({ tabId: id, text: '1' })
      return { started: false, run }
    }
  }
  // Rebind a pinned chat only after the worker verified a lesson transition.
  // No path, tab URL or navigation token is sent to the model.
  globalThis.hostessArrived = async (record, id, url) => {
    if (!record.panel || !record.run) return
    const t = await chrome.tabs.get(id).catch(() => null)
    const host = site(t)
    if (!host || t.url !== url || new URL(url).origin !== record.origin) return
    const old = pages.get(id)
    const page = old?.url === url ? old.page : crypto.randomUUID()
    if (old?.page !== page) pages.set(id, { page, url })
    await pin(id, page).catch(() => {})
    const current = pages.get(id)
    if (current?.page !== page || current.url !== url || !current.document) return
    await chrome.runtime.sendMessage({
      kind: 'lesson-page', run: record.run, document: current.document, windowId: t.windowId, scope: await chatScope(t),
      selected: { id, page, host, title: pageTitle(t), document: current.document, siteKey: await siteKey(t) },
    }).catch(() => {})
  }
  async function respond(cmd) {
    if (cmd.type === 'setup') {
      await chrome.tabs.create({ url: chrome.runtime.getURL('setup.html') })
      return { opened: true }
    }
    if (!(await chrome.permissions.contains(access)))
      return {
        permission: false,
        error: cmd.type === 'tabs' ? undefined : 'Разрешите доступ к вкладкам в настройках Хостес.',
      }
    if (cmd.type === 'tabs') return list()
    if (cmd.type === 'present') return present(cmd)
    return { error: 'Обновите расширение.' }
  }
  // Optional desktop catalog only. An existing install must stop the old
  // periodic /watch immediately, including any in-flight long poll.
  async function watch() {
    if (desktop) return
    const controller = desktop = new AbortController()
    const { signal } = controller
    try {
      while (!signal.aborted) {
        const profile = await identity()
        const cmd = await post('watch', profile, signal)
        if (signal.aborted) return
        if (cmd.retry || cmd.error) {
          await pause(1500)
          continue
        }
        if (!cmd.token) continue
        const value = await respond(cmd).catch(() => ({
          error: 'Не удалось выполнить действие. Обновите список вкладок.',
        }))
        await post('answer', { device: profile.device, token: cmd.token, value }, signal)
      }
    } catch {
      // Only opted-in desktop users retry on the next alarm.
    } finally {
      if (desktop === controller) desktop = null
    }
  }
  async function boot() {
    const current = ++revision
    const { desktopCatalog } = await chrome.storage.local.get('desktopCatalog')
    const enabled = desktopCatalog === true &&
      await chrome.permissions.contains({ origins: ['http://127.0.0.1/*'] })
    if (current !== revision) return
    if (!enabled) {
      desktop?.abort()
      desktop = null
      await chrome.alarms.clear(alarm)
      return
    }
    await chrome.alarms.create(alarm, { periodInMinutes: 0.5 })
    watch()
  }
  chrome.storage.onChanged.addListener((change, area) => {
    if (area === 'local' && change.desktopCatalog) boot()
  })
  function forget(id) {
    pages.delete(id)
    storage.remove(pinKey(id)).catch(() => {})
  }
  chrome.tabs.onRemoved.addListener(forget)
  chrome.tabs.onUpdated.addListener((id, change) => {
    const entry = pages.get(id)
    if (entry?.document && typeof hostessStudyReflow === 'function' &&
        hostessStudyReflow(id, entry.url, change.url)) {
      entry.url = change.url
      storage.remove(pinKey(id)).catch(() => {})
      return
    }
    if (change.url || change.status === 'loading') forget(id)
  })
  chrome.permissions.onRemoved.addListener((p) => {
    if (p.origins?.length) boot()
    if (p.permissions?.includes('tabs') || p.origins?.length) {
      pages.clear()
      storage.get(null).then((data) => storage.remove(Object.keys(data).filter((k) => k.startsWith('pinned:'))))
    }
  })
  chrome.runtime.onInstalled.addListener((info) => {
    if (info.reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('setup.html') })
    boot()
  })
  chrome.runtime.onStartup.addListener(boot)
  const fromPanel = (sender) => sender?.id === chrome.runtime.id &&
    sender.url?.split(/[?#]/, 1)[0] === chrome.runtime.getURL('ui/index.html')
  // Some side panels can send one-shot messages even when runtime.connect
  // doesn't deliver a port. Keep the same browser and document restrictions.
  const sessions = new Map()
  function endSession(key) {
    const entry = sessions.get(key)
    if (!entry) return
    sessions.delete(key)
    clearTimeout(entry.timer)
    entry.computer.close()
  }
  function command(msg, sender) {
    if (!sender.documentId || typeof msg.session !== 'string') return
    const key = sender.documentId + '/' + msg.session
    if (msg.end) return endSession(key)
    let entry = sessions.get(key)
    if (msg.keep && !entry) return
    if (!entry) {
      if (msg.command?.op !== 'inspect' || msg.command.tab !== 0) {
        return { reason: 'changed', error: 'Проверьте выбранную страницу ещё раз.' }
      }
      entry = { computer: HostessComputer(null, pages, site, pageTitle, lookup) }
      sessions.set(key, entry)
    }
    clearTimeout(entry.timer)
    entry.timer = setTimeout(() => endSession(key), 36000)
    if (!msg.keep) return entry.computer.request(msg)
  }
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name === 'hostess-computer' && fromPanel(port.sender)) {
      HostessComputer(port, pages, site, pageTitle, lookup)
    }
  })
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg.kind === 'computer' && fromPanel(sender)) {
      Promise.resolve(command(msg, sender)).then(reply)
      return true
    }
    if (msg.kind === 'planning' && sender.id === chrome.runtime.id) {
      reply(true)
      return
    }
    if (msg.kind === 'connect' && sender.id === chrome.runtime.id) {
      identity().then((p) => reply({ ...p, detected: browserName(), computerProtocol: 27 }))
      return true
    }
    if (
      msg.kind === 'local' &&
      sender.id === chrome.runtime.id &&
      sender.url?.startsWith(chrome.runtime.getURL('ui/'))
    ) {
      ;(async () => {
        if (msg.path === 'tabs') return list(!(await chrome.permissions.contains(access)), true, msg.data?.selected)
        if (msg.path === 'present') {
          const { tab } = msg.data
          if (!(await chrome.permissions.contains(access))) {
            const [current] = await chrome.tabs.query({ active: true, currentWindow: true })
            if (tab !== current?.id)
              return { error: 'Перейдите на нужную вкладку и нажмите значок Хостес.' }
          }
          return present(msg.data, true)
        }
      })().then(reply, () => reply({ error: 'Обновите список вкладок.' }))
      return true
    }
  })
  chrome.alarms.onAlarm.addListener((a) => {
    if (a.name === alarm) boot()
  })
  boot()
})()
