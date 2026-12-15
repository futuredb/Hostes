// A study tab belongs to one Computer Use session. It is never a lesson
// destination, a selected page, or a source of browser tab IDs for the model.
const hostessStudyTabs = new Set()
const hostessStudySources = new Map()

// Other windows can synchronise a table's display defaults with the source
// via local storage. Keep the pin only during this study, for additive layout
// changes, and require the original document again before the next operation.
function hostessStudyReflow(id, from, to) {
  if (!hostessStudySources.has(id) || !to || !from || from === to) return false
  const previous = new URL(from), next = new URL(to)
  if (previous.hash !== next.hash || !hostessStudyDestination(to,from,previous.origin)) return false
  if (next.searchParams.size <= previous.searchParams.size) return false
  for (const k of next.searchParams.keys())
    if (!previous.searchParams.has(k) &&
        !/(?:^|[_.-])(?:height|width|density|layout|size|page_size|columns|spacing|theme)$/i.test(k)) return false
  return true
}

// A study address comes from a selected document or its verified navigation,
// never from model text. Keep filters local, including on hash-based routers.
// This policy is separate from the narrower set of URLs sent to the guest.
function hostessStudyAddress(href, origin, current = true) {
  if (typeof href !== 'string' || href.length > 4096 || !URL.canParse(href) ||
      /[\s\\\u0000-\u001f]/.test(href) || /%(?![\da-f]{2})/i.test(href)) return
  const url = new URL(href)
  if (url.origin !== origin || url.username || url.password) return
  const [hash, inner] = url.hash.split('?')
  if (inner != null && (!/^#!?\//.test(hash) || url.hash.indexOf('?') !== url.hash.lastIndexOf('?'))) return
  const parts = [url.searchParams, new URLSearchParams(inner)]
  const route = new URL(url.href)
  route.search = ''
  route.hash = hash
  if (!hostessRoute(route.href, origin, current)) return

  const unsafe = (value, field = false) => {
    const words = value.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase()
    return (!field && (hostessActionPath(words.replace(/[\[\]]/g,'-')) || /\bticket\b/.test(words.replaceAll('_','-')))) ||
      /(?:^|[^a-z0-9])(?:access|action|auth|bearer|code|cookie|credentials?|csrf|email|jwt|key|login|logout|mutation|nonce|otp|pass|password|private|redirect|returnurl|secret|session|sig|signature|token|url|webhook|xsrf|q|query|search)(?:$|[^a-z0-9])/.test(words)
  }
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i
  const simple = v => !v || uuid.test(v) || /^-?\d{1,16}(?:\.\d{1,6})?$/.test(v) ||
    /^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?Z?)?$/.test(v) ||
    (/^[a-z][a-z0-9_.-]{0,47}$/i.test(v) && !/[a-z0-9]{25,}/i.test(v) && !unsafe(v))
  // A sort descriptor's column is data, not a route verb. Keep the same
  // credential checks and require a real direction and a bounded field name.
  const column = v => typeof v === 'string' && /^[a-z_][\w.-]{0,63}$/i.test(v) &&
    !unsafe(v, true) && (!hostessActionPath(v) || /[_.-]|[a-z][A-Z]/.test(v))
  const direction = v => typeof v === 'boolean' ||
    (typeof v === 'string' && /^(?:asc|desc|ascending|descending)$/i.test(v))
  const filter = (v, depth) => {
    if (depth > 3) return false
    if (Array.isArray(v)) return v.length <= 20 && v.every(item => filter(item, depth + 1))
    if (v && typeof v === 'object') {
      const sort = Object.entries(v).some(([k,value]) =>
        /^(?:asc|desc|ascending|descending|direction|order|sort)$/i.test(k) && direction(value))
      return Object.entries(v).every(([k,value]) => {
        if (sort && /^(?:id|column|field|property|accessorKey|sortBy|key)$/i.test(k)) return column(value)
        if (sort && k === 'order') return direction(value)
        return /^[a-z][\w.-]{0,47}$/i.test(k) && !unsafe(k) && filter(value,depth + 1)
      })
    }
    return simple(String(v))
  }
  for (const params of parts) {
    if (params.size > 32 || new Set(params.keys()).size !== params.size) return
    for (const [k, v] of params) {
      if (/^order$/i.test(k) && direction(v)) continue
      if (/^(?:sort|order)(?:_?by)?$/i.test(k) && column(v)) continue
      if (!/^[a-z_][\w.\[\]-]{0,79}$/i.test(k) || unsafe(k) || v.length > 1024) return
      if (/^id$/i.test(k) && !uuid.test(v) && !/^\d{1,16}$/.test(v)) return
      if (simple(v)) continue
      if (!/^[\[{]/.test(v)) return
      try { if (!filter(JSON.parse(v),0)) return } catch { return }
    }
  }
  return { path:route.pathname.replace(/\/$/, ''), hash, parts }
}

function hostessStudyUrl(href, origin, current = true) {
  return !!hostessStudyAddress(href, origin, current)
}

// An SPA can add default filters, sorting and pagination after a transition.
// Changing the page, resource, or an explicit parameter is not the same visit.
function hostessStudyDestination(actual, requested, origin) {
  const a = hostessStudyAddress(actual, origin)
  const b = hostessStudyAddress(requested, origin)
  if (!a || !b || a.path !== b.path || a.hash !== b.hash) return false
  return b.parts.every((params,i) => {
    for (const [k,v] of params) if (a.parts[i].get(k) !== v) return false
    for (const [k,v] of a.parts[i]) {
      if (!params.has(k) && (/(?:^|[_-])id$|[a-z]Id$/.test(k) || /^[a-f0-9-]{32,}$/i.test(v))) return false
    }
    return true
  })
}
// An application can synchronise a selected tab with other windows by
// writing to localStorage. Keep writes made by our gestures in this one
// temporary document. Never export keys or values to the extension.
function hostessStudyPreferences() {
  if (window !== top || document.hasFocus()) return false
  const original = Object.getOwnPropertyDescriptor(window, 'localStorage')
  if (!original?.configurable) return false
  const store = window.localStorage
  const changes = new Map()
  let cleared = false
  const get = key => changes.has(key) ? changes.get(key) : cleared ? null : store.getItem(key)
  const methods = {
    getItem: k => get(String(k)),
    setItem(k, v) { changes.set(String(k), String(v)) },
    removeItem(k) { changes.set(String(k), null) },
    clear() { changes.clear(); cleared = true },
    key: i => cleared ? null : store.key(i),
  }
  const local = new Proxy(store, {
    get(_, k) {
      if (typeof k === 'symbol' || k === 'length') return store[k]
      if (Object.hasOwn(methods, k)) return methods[k]
      return get(k) ?? undefined
    },
    set(_, k, v) { methods.setItem(k, v); return true },
    deleteProperty(_, k) { methods.removeItem(k); return true },
  })
  Object.defineProperty(window, 'localStorage', {configurable:true, get:() => local})
  function restore() {
    if (document.hidden) return
    if (window.localStorage === local) Object.defineProperty(window, 'localStorage', original)
    document.removeEventListener('visibilitychange', restore, true)
  }
  document.addEventListener('visibilitychange', restore, true)
  return true
}

function HostessVisit(origin, windowId, checkSource) {
  const rules = chrome.declarativeNetRequest
  let scratch, last, isolatedDocument, closed = false
  const owner = {}
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const key = c => JSON.stringify([c.role, c.label])
  const matches = (list, action) => {
    const found = list.filter(c => key(c) === key(action))
    return found.length === 1 && !found[0].disabled && found[0].visit &&
      found[0].link === action.link && found[0].disclosure === action.disclosure && !found[0].active
  }
  async function release(id, taken = false) {
    if (id !== scratch) return
    scratch = last = undefined
    try {
      const tab = await chrome.tabs.get(id).catch(() => null)
      if (!taken && tab && !tab.active && tab.windowId === windowId)
        await chrome.tabs.remove(id).catch(() => {})
    } finally {
      hostessStudyTabs.delete(id)
      await rules.updateSessionRules({ removeRuleIds:[id] }).catch(() => {})
    }
  }
  const activated = ({tabId}) => { if (tabId === scratch) void release(tabId, true) }
  const removed = id => { if (id === scratch) void release(id, true) }
  chrome.tabs.onActivated.addListener(activated)
  chrome.tabs.onRemoved.addListener(removed)
  async function owned(id) {
    const t = await chrome.tabs.get(id)
    if (closed || id !== scratch || t.windowId !== windowId || t.active || t.incognito || t.discarded)
      throw Error('Study ended')
    return t
  }
  async function create() {
    const {id} = await chrome.tabs.create({ windowId, active:false, url:'about:blank' })
    scratch = id
    hostessStudyTabs.add(id)
    await owned(id)
    // Scope the network restriction to this new tab *before* loading the site.
    // A POST from a menu handler must not reach the service.
    await rules.updateSessionRules({ addRules:[{
      id, action:{ type:'block' },
      condition:{ tabIds:[id], excludedRequestMethods:['get','head','options'],
        excludedResourceTypes:[] },
    }] })
    if (scratch !== id || closed) {
      await rules.updateSessionRules({removeRuleIds:[id]})
      throw Error('Study ended')
    }
    return id
  }
  async function scan(id) {
    const tab = await owned(id)
    if (tab.status === 'loading' || tab.pendingUrl || tab.url === 'about:blank') return
    if (!hostessStudyUrl(tab.url, origin)) throw Error('Outside study route')
    const [frame] = await chrome.scripting.executeScript({
      target:{tabId:id}, func:observe, args:[tab.url,0,null,false,true,null,true],
    }).catch(() => [])
    // A SPA may add defaults between tabs.get and the injected URL check.
    // Read the tab again within the existing deadline before trusting it.
    if (!frame?.documentId || !frame.result?.controls?.length) return
    return { url:tab.url, document:frame.documentId, ...frame.result }
  }
  async function wait(id, until, accept) {
    let previous, since
    while (Date.now() < until) {
      const state = await scan(id)
      if (state && accept(state)) {
        const stamp = JSON.stringify([state.document, state.url,
          state.controls.map(c => [c.role, c.label, c.active, c.panel])])
        if (stamp !== previous) {
          previous = stamp
          since = Date.now()
        } else if (Date.now() - since >= (state.controls.some(c => c.appeared) ? 650 : 240)) return state
      } else previous = undefined
      await pause(120)
    }
    throw Error('No stable destination')
  }
  async function open(source, path, action, selectedTab, sourceControls) {
    const until = Date.now() + 10500
    await checkSource(source)
    const id = scratch ?? await create()
    hostessStudySources.set(source.id, owner)
    const direct = action.link && sourceControls && matches(sourceControls, action)
    const steps = direct ? [action] : [...(path || []), action]
    const forward = !direct && path && path === last?.path && source === last.source
    let state
    if (direct) {
      // open() just re-read this exact link in the original document.
      // Do not reload the dashboard on every visit to a sibling section.
      state = {controls:sourceControls}
    } else if (forward) {
      state = await scan(id)
      if (!state || state.url !== last.url || state.document !== last.document) throw Error('View changed')
    } else {
      await owned(id)
      await chrome.tabs.update(id, { url:source.url, active:false })
      // Some SPAs keep the current section only in memory. Reproduce a
      // unique selected tab before looking for the control inside it.
      const restore = !action.link && selectedTab && {role:'tab',label:selectedTab,disclosure:true}
      state = await wait(id, until, s => {
        if (!hostessStudyDestination(s.url, source.url, origin)) return false
        if (restore && matches(s.controls, restore)) return true
        if (restore && !s.controls.some(c => key(c) === key(restore) && c.active)) return false
        return matches(s.controls, steps[0])
      })
      if (restore && matches(state.controls, restore)) steps.unshift(restore)
    }
    for (const step of forward ? [action] : steps) {
      if (!matches(state.controls, step)) throw Error('Control changed')
      await checkSource(source)
      const tab = await owned(id)
      if (!direct && (tab.url !== state.url || tab.pendingUrl)) throw Error('Page changed')
      if (step.link) {
        if (!hostessStudyUrl(step.link, origin, false)) throw Error('Invalid route')
        await chrome.tabs.update(id, {url:step.link, active:false})
      } else {
        const target = {tabId:id, documentIds:[state.document]}
        if (isolatedDocument !== state.document) {
          const [guard] = await chrome.scripting.executeScript({
            target, world:'MAIN', func:hostessStudyPreferences,
          })
          if (!guard?.result || guard.documentId !== state.document) throw Error('No private preferences')
          isolatedDocument = state.document
          await owned(id)
        }
        const [frame] = await chrome.scripting.executeScript({
          target, func:observe,
          args:[state.url,0,{role:step.role,label:step.label},false,true,null,true],
        })
        if (!frame?.result) throw Error('No gesture')
      }
      const before = new Set(state.controls.map(key))
      state = await wait(id, until, s => {
        if (step.link && !hostessStudyDestination(s.url, step.link, origin)) return false
        let revealedPanel = false
        if (step.role === 'tab') {
          const selected = s.controls.filter(c => key(c) === key(step) && c.active)
          if (selected.length !== 1) return false
          // Require newly rendered content in this tab's own panel. A
          // selected flag alone, or an already visible panel, is insufficient.
          revealedPanel = selected[0].panel && !state.controls.some(c => key(c) === key(step) && c.panel)
        }
        for (const c of s.controls) if (!before.has(key(c))) c.appeared = true
        return revealedPanel || s.controls.some(c => c.appeared && !['scroll','row'].includes(c.role)) ||
          (step.role === 'tab' && state.url !== s.url && s.controls.length < state.controls.length)
      })
    }
    await checkSource(source)
    await owned(id)
    // A table can have hundreds of controls before a drawer in DOM order.
    // Show the newly revealed controls in the first observation.
    state.controls.sort((a,b) => Number(!!b.appeared) - Number(!!a.appeared))
    last = { path:steps, source, url:state.url, document:state.document }
    return { path:steps, snapshot:state }
  }
  return {
    async visit(source, path, action, selectedTab, sourceControls) {
      try { return await open(source, path, action, selectedTab, sourceControls) }
      catch { if (scratch != null) await release(scratch) }
    },
    close() {
      closed = true
      for (const [id, session] of hostessStudySources)
        if (session === owner) hostessStudySources.delete(id)
      chrome.tabs.onActivated.removeListener(activated)
      chrome.tabs.onRemoved.removeListener(removed)
      if (scratch != null) void release(scratch)
    },
  }
}
