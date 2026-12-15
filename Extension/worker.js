const coachFiles = [
  'pinterest.js',
  'ui/font.js',
  'ui/visuals.js',
  'ui/steps.js',
  'ui/dot.js',
  'ui/narration.js',
  'step-view.js',
  'observe.js',
  'workflow.js',
  'overlay.js',
]
importScripts('ui/codex.js', 'pinterest.js', 'observe.js', 'workflow.js', 'visit.js', 'computer.js', 'discovery.js')
importScripts('updates.js')
const prefs = chrome.storage.session
const children = new Map()
const handoff = 'settings-transfer'
async function addressKey(url) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(url))
  return Array.from(new Uint8Array(hash)).join('-')
}

// Queue navigation writes so a new settings document never observes
// half a transition or the close message from an older lesson.
let tasks = Promise.resolve()
function enqueue(handler) {
  const result = tasks.then(handler)
  tasks = result.catch(() => {})
  return result
}
async function receive(msg, sender) {
  const tab = sender.tab?.id
  if (tab == null || sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.url) return
  const url = new URL(sender.url)
  const key = 'lesson:' + tab
  const state = await prefs.get([key, handoff])
  const record = state[key],
    transfer = state[handoff]
  if (msg.kind === 'return-link') {
    if (!record?.panel || !record.returnKey || !msg.run || record.run !== msg.run ||
        record.origin !== url.origin || !Number.isInteger(msg.index) ||
        !(record.lesson.steps[msg.index]?.returnLink || (msg.index === 0 && record.lesson.startSection)) ||
        !hostessRoute(msg.href, url.origin)) return
    return await addressKey(msg.href) === record.returnKey
  }
  if (msg.kind === 'settings-ready') {
    if (!HostessPinterest.isSettings(url)) return
    const live = transfer && Date.now() - transfer.at < 40000
    const related =
      live &&
      (tab === transfer.tab ||
        sender.tab.openerTabId === transfer.tab ||
        (sender.tab.openerTabId == null && sender.tab.windowId === transfer.windowId && sender.tab.active))
    if (related) {
      const previous = (await prefs.get('lesson:' + transfer.tab))['lesson:' + transfer.tab]
      if (previous?.run !== transfer.run || !previous?.lesson?.steps?.[transfer.index]) return
      const current = { ...previous, origin: url.origin, index: transfer.index, updated: Date.now() }
      await prefs.set({ [key]: current })
      await prefs.remove(handoff)
      if (tab !== transfer.tab) {
        await prefs.remove('lesson:' + transfer.tab)
        await chrome.tabs.sendMessage(transfer.tab, { kind: 'moved', run: transfer.run }).catch(() => {})
      }
      return current
    }
    if (
      record?.lesson &&
      !record.queued &&
      record.origin === url.origin &&
      record.index >= 0 &&
      Date.now() - record.updated < 900000
    )
      return record
    return
  }
  if (
    msg.kind !== 'progress' ||
    !record?.lesson ||
    url.origin !== record.origin ||
    (msg.run || null) !== (record.run || null)
  )
    return
  if (msg.status === 'close' || msg.status === 'done') {
    await prefs.remove(key)
    if (transfer?.run && transfer.run === record.run) await prefs.remove(handoff)
    return
  }
  if (!Number.isInteger(msg.index) || msg.index < 0 || msg.index >= record.lesson.steps.length) return
  delete record.queued
  // An SPA may have changed URL without creating a new document. Only
  // accept the replayed destination after the trusted gesture in that frame.
  const prior = record.navigation
  if (prior?.source && !prior.child && sender.documentId === prior.source &&
      Date.now() - prior.at <= 30000 && await matchesDestination(sender.url, prior.key, true)) {
    delete record.navigation
    record.arrival = prior
    await globalThis.hostessArrived?.(record, tab, sender.url)
  }
  if (record.index !== msg.index) {
    delete record.navigation
    delete record.arrival
  }
  // A click with an expected result keeps its current index. Carry the
  // check across the same verified document handoff, including on step 0.
  const verifying = !!(msg.verifying && record.lesson.steps[msg.index]?.check?.trim())
  const action = record.lesson.steps[verifying ? msg.index : msg.index - 1]
  if (
    msg.destination &&
    sender.documentId &&
    msg.status === 'step' &&
    msg.destination === action?.destination &&
    action.event === 'click'
  ) {
    record.navigation = { key: msg.destination, at: Date.now(), source: sender.documentId, verifying }
  } else if (msg.navigation && sender.documentId && msg.status === 'step' && (action ||
      (msg.index === 0 && record.panel && record.lesson.startSection && !msg.newTab &&
       hostessRoute(msg.navigation, url.origin) && await addressKey(msg.navigation) === record.returnKey))) {
    const next = new URL(msg.navigation)
    if (next.origin === url.origin && !next.username && !next.password) {
      record.navigation = { key: await addressKey(next.href), at: Date.now(), source: sender.documentId, verifying }
      if (msg.newTab) {
        if (action.event !== 'click' || !hostessRoute(next.href, url.origin))
          return
        record.navigation.child = { window: sender.tab.windowId, source: sender.documentId }
      }
    }
  }
  record.index = msg.index
  record.checked = msg.checked
  record.updated = Date.now()
  const changes = { [key]: record }
  if (record.run && HostessPinterest.isSite(url) && msg.status === 'transition' && msg.index > 0) {
    changes[handoff] = {
      tab,
      index: msg.index,
      run: record.run,
      at: Date.now(),
      windowId: sender.tab.windowId,
    }
  } else if (
    transfer?.run &&
    transfer.run === record.run &&
    (msg.index !== transfer.index || HostessPinterest.isSettings(url))
  ) {
    await prefs.remove(handoff)
  }
  await prefs.set(changes)
}
// Resolve only the current lesson's bound child. A replacement with the
// same src and caption must not inherit a previous document's highlight.
async function embeddedRect(msg, sender) {
  const id = sender.tab?.id
  if (id == null || sender.id !== chrome.runtime.id || sender.frameId !== 0 ||
      !sender.url || !msg.run || !Number.isInteger(msg.index)) return
  const key = 'lesson:' + id
  const record = (await prefs.get(key))[key]
  const step = record?.lesson?.steps?.[msg.index]
  const binding = step?.embedded
  if (!record?.panel || record.run !== msg.run || record.index !== msg.index ||
      !binding || step.event !== 'manual' || !URL.canParse(msg.src)) return
  const parent = new URL(sender.url)
  const u = new URL(msg.src)
  if (parent.origin !== record.origin || parent.protocol !== u.protocol || parent.hostname !== u.hostname ||
      parent.origin === u.origin || u.search || u.hash || !hostessRoute(u.href, u.origin, true) ||
      !(await chrome.permissions.contains({ origins: [u.protocol + '//' + u.hostname + '/*'] }))) return
  const label = step.target.split(' ⟦')[0]
  const [frame] = await chrome.scripting.executeScript({
    target: { tabId: id, documentIds: [binding.document] },
    func: observe,
    args: [u.href, 0, null, true, false, { embedded: { parent: parent.origin, slot: binding.slot, label } }],
  })
  if (frame?.documentId === binding.document && Array.isArray(frame.result) && frame.result.length === 4 &&
      frame.result.every(v => Number.isFinite(v) && v >= 0 && v <= 1)) return frame.result
}
let creatingMedia
function ensureMedia() {
  return creatingMedia ||= openMedia().finally(() => { creatingMedia = null })
}
async function openMedia() {
  const url = chrome.runtime.getURL('voice.html')
  const contexts = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'], documentUrls: [url] })
  if (!contexts.length) {
    await chrome.offscreen.createDocument({
      url, reasons: ['WEB_RTC', 'AUDIO_PLAYBACK', 'WORKERS'],
      justification: 'Озвучивать шаги урока и отрисовывать Дота в изолированном потоке.',
    })
  }
}
async function prepareVoice(msg, sender) {
  if (sender.id !== chrome.runtime.id || sender.frameId !== 0 || !sender.tab?.active || !msg.run) return
  const key = 'lesson:' + sender.tab.id
  const record = (await prefs.get(key))[key]
  if (!record?.lesson || record.run !== msg.run || record.origin !== new URL(sender.url).origin) return
  if (msg.kind === 'dot-open') {
    if (!chrome.offscreen) return
    await ensureMedia()
    return 'hostess-dot'
  }
  const enable = msg.kind === 'voice-enable'
  if (enable) {
    if (!(await chrome.storage.local.get('narration')).narration) return
    // Only the owner knows all the steps across tabs. Prefer its full
    // plan. After the panel closes, use the worker's saved lesson instead.
    const result = await chrome.runtime.sendMessage({kind:'voice-lesson', run:record.run}).catch(() => null)
    if (result) return result
  }
  if (!chrome.offscreen) return 'hostess-panel-voice'
  await ensureMedia()
  if (!enable) return 'hostess-voice'
  const cancel = (changes, area) => {
    if (area === 'local' && changes.narration && !changes.narration.newValue)
      chrome.runtime.sendMessage({kind:'voice-cancel', run:record.run}).catch(() => {})
  }
  chrome.storage.onChanged.addListener(cancel)
  try {
    if (!(await chrome.storage.local.get('narration')).narration) return
    return await chrome.runtime.sendMessage({kind:'voice-record', run:record.run, steps:record.lesson.steps})
  } finally {
    chrome.storage.onChanged.removeListener(cancel)
  }
}
chrome.runtime.onMessage.addListener((msg, sender, respond) => {
  if (msg.kind === 'dot-open') {
    prepareVoice(msg, sender).then(name => respond(name || null), () => respond(null))
    return true
  }
  if (msg.kind === 'voice-open' || msg.kind === 'voice-enable') {
    prepareVoice(msg, sender).then(name => respond(name || null), () => respond('hostess-panel-voice'))
    return true
  }
  if (msg.kind === 'embedded-rect') {
    embeddedRect(msg, sender).then(rect => respond(rect || null), () => respond(null))
    return true
  }
  if (msg.kind !== 'progress' && msg.kind !== 'settings-ready' && msg.kind !== 'return-link') return
  enqueue(() => receive(msg, sender)).then(
    (x) => respond(x || null),
    () => respond(null),
  )
  return true
})
chrome.tabs.onRemoved.addListener((id) =>
  enqueue(async () => {
    children.delete(id)
    const state = await prefs.get(handoff)
    await prefs.remove('lesson:' + id)
    if (state[handoff]?.tab === id) await prefs.remove(handoff)
  }),
)

// A server may add/remove one trailing slash. Keep scheme, host, query and
// fragment exact. Never resume after a redirect to a different section.
async function matchesDestination(url, key, sameDocument = false) {
  if ((await addressKey(url)) === key) return true
  const u = new URL(url)
  if (sameDocument && hostessDefaultFilters(u)) {
    u.search = ''
    return (await addressKey(u.href)) === key
  }
  if (u.pathname === '/' || u.pathname.endsWith('//')) return false
  u.pathname = u.pathname.endsWith('/') ? u.pathname.slice(0, -1) : u.pathname + '/'
  return (await addressKey(u.href)) === key
}
// A router may finish after the next step is drawn or set default filters
// in a second history change. Only re-pin the same live document after a
// trusted lesson gesture. This handler cannot inject or start a new lesson.
chrome.tabs.onUpdated?.addListener((id, change, tab) => {
  // Chromium also reports "loading" for pushState and replaceState.
  if (!change.url || change.url !== tab.url || tab.pendingUrl || tab.incognito) return
  enqueue(async () => {
    const key = 'lesson:' + id
    const record = (await prefs.get(key))[key]
    const pending = record?.navigation || record?.arrival
    if (!record?.panel || !pending?.source || pending.child || Date.now() - pending.at > 30000 ||
        (!record.navigation && !hostessDefaultFilters(new URL(tab.url))) ||
        new URL(tab.url).origin !== record.origin || !(await matchesDestination(tab.url, pending.key, true))) return
    const [frame] = await chrome.scripting.executeScript({
      target: { tabId: id, documentIds: [pending.source] },
      func: url => location.href === url && !!document.querySelector('[data-hostess]'),
      args: [tab.url],
    })
    if (!frame?.result || frame.documentId !== pending.source || frame.frameId !== 0) return
    delete record.navigation
    record.arrival = pending
    await prefs.set({ [key]: record })
    await globalThis.hostessArrived?.(record, id, tab.url)
  }).catch(() => {})
})
// A site can open a section in a new tab. Follow only a user's trusted
// link click and an actual, newly created child of that exact document.
// Never select a tab or infer its identity from a title or URL alone.
chrome.tabs.onCreated?.addListener((tab) => {
  if (!tab.active || tab.incognito || tab.openerTabId == null || tab.id == null) return
  const child = { opener: tab.openerTabId, window: tab.windowId, at: Date.now() }
  children.set(tab.id, child)
  setTimeout(() => children.delete(tab.id), 30000)
})
chrome.tabs.onUpdated?.addListener((id, change, tab) => {
  if (
    change.status !== 'complete' ||
    !tab.url ||
    tab.incognito ||
    tab.pendingUrl ||
    !/^https?:/.test(tab.url)
  )
    return
  const child = children.get(id)
  children.delete(id)
  enqueue(async () => {
    const key = 'lesson:' + id
    const own = (await prefs.get(key))[key]
    const sourceKey = 'lesson:' + child?.opener
    const record = own || (child && (await prefs.get(sourceKey))[sourceKey])
    const pending = record?.navigation
    if (!pending || (own ? pending.child : !pending.child)) return
    if (
      !own &&
      (tab.openerTabId !== child.opener ||
        !tab.active ||
        child.window !== tab.windowId ||
        pending.child.window !== tab.windowId ||
        Math.abs(child.at - pending.at) > 2500)
    )
      return
    delete record.navigation
    if (own) await prefs.set({ [key]: record })
    if (
      Date.now() - pending.at > 30000 ||
      !record.lesson?.steps[record.index] ||
      record.origin !== new URL(tab.url).origin ||
      !(await matchesDestination(tab.url, pending.key))
    )
      return
    if (!own) {
      const [source] = await chrome.scripting.executeScript({
        target: { tabId: child.opener, documentIds: [pending.child.source] },
        func: () => !!document.querySelector('[data-hostess]'),
      })
      if (!source?.result || source.documentId !== pending.child.source) return
    }
    const target = { tabId: id }
    const [frame] = await chrome.scripting.executeScript({ target, files: coachFiles })
    if (!frame?.documentId) return
    const [started] = await chrome.scripting.executeScript({
      target: { ...target, documentIds: [frame.documentId] },
      func: (url, state) => {
        if (location.href !== url || document.querySelector('[data-hostess]')) return false
        globalThis.HostessCoach.start(state.lesson, state)
        return true
      },
      args: [tab.url, { ...record, verifying: pending.verifying === true }],
    })
    if (!own && started?.result) {
      await prefs.set({ [key]: record })
      await prefs.remove(sourceKey)
      await chrome.tabs
        .sendMessage(child.opener, { kind: 'moved', run: record.run }, { documentId: pending.child.source })
        .catch(() => {})
    }
    if (started?.result) await globalThis.hostessArrived?.(record, id, tab.url)
  }).catch(() => {})
})

// Open in browser chrome so the website can reflow and keep receiving clicks.
chrome.action.onClicked.addListener((tab) => {
  if (chrome.sidePanel?.open) {
    chrome.sidePanel
      .open({ windowId: tab.windowId })
      .catch(() => chrome.tabs.create({ url: chrome.runtime.getURL('ui/index.html') }))
  } else chrome.tabs.create({ url: chrome.runtime.getURL('ui/index.html') })
  if (tab.id != null)
    enqueue(async () => {
      const key = 'lesson:' + tab.id
      const record = (await prefs.get(key))[key]
      if (!record?.queued || !tab.url) return
      const digest = await addressKey(tab.url)
      await chrome.action.setBadgeText({ tabId: tab.id, text: '' })
      if (record.queued !== digest || Date.now() - record.updated > 900000) {
        await prefs.remove(key)
        return
      }
      const target = { tabId: tab.id }
      await chrome.scripting.executeScript({ target, files: coachFiles })
      await chrome.scripting.executeScript({
        target,
        func: (url, l, run) => {
          if (location.href === url) globalThis.HostessCoach.start(l, { run })
        },
        args: [tab.url, record.lesson, record.run],
      })
    }).catch(() => {})
})
