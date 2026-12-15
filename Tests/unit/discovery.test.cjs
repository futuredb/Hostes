const { test } = require('node:test')
const assert = require('node:assert/strict')
const { context, event } = require('./helpers.cjs')

function browser(fetch = async () => { throw Error('offline') }) {
  const calls = [],
    records = new Map()
  const tab = {
    id: 2,
    index: 0,
    windowId: 1,
    url: 'http://localhost:8080/ui/flows?secret=1',
    title: 'Flows | Kestra',
    active: false,
  }
  const rows = [
    tab,
    { ...tab, id: 3, active: true },
    { ...tab, id: 4, incognito: true },
    { ...tab, id: 5, pendingUrl: tab.url },
    { ...tab, id: 6, url: 'http://user@localhost:8080/' },
    { ...tab, id: 7, url: 'http://localhost:4175/' },
    { ...tab, id: 8, url: 'chrome://settings' },
    { ...tab, id: 9, title: 'user@example.org 12345' },
    { ...tab, id: 10, title: tab.url },
  ]
  const chrome = {
    runtime: {
      id: 'id',
      getURL: (file) => 'chrome-extension://id/' + file,
      onConnect: event(),
      onStartup: event(),
      onInstalled: event(),
      onMessage: event(),
    },
    storage: {
      onChanged: event(),
      session: {
        get: async () => ({ device: 'browser' }),
        set: async (data) => Object.entries(data).forEach(([key, value]) => records.set(key, value)),
        remove: async (key) => records.delete(key),
      },
      local: { get: async () => ({ browser: 'Test' }) },
    },
    alarms: { clear: async () => true, onAlarm: event() },
    permissions: { contains: async () => true, onRemoved: event() },
    tabs: {
      onRemoved: event(),
      onUpdated: event(),
      get: async (id) => rows.find((t) => t.id === id),
      query: async ({ active }) => (active ? rows.filter((t) => t.active) : rows),
      update: async (id, opts) => {
        calls.push(['activate', id])
        Object.assign(
          rows.find((t) => t.id === id),
          opts,
        )
      },
    },
    action: { setBadgeText: async () => {} },
    scripting: {
      executeScript: async ({ target, files }) => {
        calls.push([files ? 'load' : 'start', structuredClone(target)])
        return [{ documentId: 'doc', result: {} }]
      },
    },
  }
  const sandbox = context({
    chrome,
    addressKey: async value => require('node:crypto').createHash('sha256').update(value).digest('hex'),
    coachFiles: ['overlay.js'],
    AbortSignal, fetch,
  })
  sandbox.load('discovery.js')
  const sender = { id: 'id', url: chrome.runtime.getURL('ui/index.html') }
  function local(path, data = {}) {
    return new Promise((resolve) =>
      chrome.runtime.onMessage.fire({ kind: 'local', path, data }, sender, resolve),
    )
  }
  return {
    chrome,
    calls,
    records,
    tab,
    rows,
    list: () => local('tabs'),
    pinnedList: selected => local('tabs',{selected}),
    show: ({ id, page }, activate = true) => local('present', { tab: id, page, activate, lesson: { steps: [{ instruction: 'Test' }] } }),
  }
}

test('local chat continuity is bound to the exact tab, window, origin, path, query and fragment', async () => {
  const b = browser()
  const first = await b.list()
  assert(!first.scope)
  const selected = {tab:b.tab.id,page:first.tabs[0].page}
  const before = await b.pinnedList(selected)
  await b.chrome.tabs.onUpdated.fire(b.tab.id,{status:'loading'})
  const after = await b.pinnedList(selected)
  assert(before.scope && before.scope === after.scope)
  assert.notEqual(before.tabs[0].page, after.tabs[0].page)
  assert(!JSON.stringify(after).includes('secret=1'))
  assert.notEqual((await b.pinnedList({tab:3})).scope,before.scope)
  const original = b.tab.url
  for (const url of [original+'#new',original+'2',original.replace('8080','8081'),
    original.replace('flows','logs'),original.replace('http:','https:')]) {
    b.tab.url = url
    assert.notEqual((await b.pinnedList(selected)).scope,before.scope)
  }
  b.tab.url=original
  b.tab.windowId++
  assert.notEqual((await b.pinnedList(selected)).scope,before.scope)
})

test('catalog omits hidden pages, paths, credentials and private titles, preserving per-tab tokens', async () => {
  const b = browser()
  const first = await b.list()
  assert.deepEqual(
    Array.from(first.tabs, (t) => t.id),
    [2, 3, 9, 10],
  )
  assert.doesNotMatch(JSON.stringify(first), /secret|8080|user@example|12345/)
  assert.notEqual(first.tabs[0].page, first.tabs[1].page)
  assert.equal(first.tabs[0].page, (await b.list()).tabs[0].page)
  assert.equal(b.calls.length, 0)
  await b.chrome.tabs.onUpdated.fire(2, { status: 'loading' })
  assert.notEqual(first.tabs[0].page, (await b.list()).tabs[0].page)
  assert((await b.show(first.tabs[0])).error)
  assert.equal(b.calls.length, 0)
})

test('a vector icon is offered only for a permitted origin and without URL parameters', async () => {
  const b = browser()
  const icon = 'https://developer.mozilla.org/favicon.svg'
  b.tab.favIconUrl = icon
  b.chrome.permissions.contains = async ({ origins }) => !origins
  const vector = async () => (await b.list()).tabs.find((t) => t.id === b.tab.id)?.vector
  assert.equal(await vector(), undefined)
  b.chrome.permissions.contains = async ({ origins }) =>
    !origins || origins[0] === 'https://developer.mozilla.org/*'
  assert.equal(await vector(), icon)
  b.tab.favIconUrl = icon + '?secret=test'
  assert.equal(await vector(), undefined)
})

test('only a requested transition activates the exact selected tab, then targets that document', async () => {
  const b = browser()
  const [selected] = (await b.list()).tabs
  assert.equal((await b.show(selected, false)).background, true)
  assert.equal(b.calls.length, 0)
  assert.equal(b.records.size, 0)
  assert.equal((await b.show(selected)).started, true)
  assert.deepEqual(b.calls, [
    ['activate', 2],
    ['load', { tabId: 2 }],
    ['start', { tabId: 2, documentIds: ['doc'] }],
  ])
  assert(b.records.has('lesson:2'))
  assert(!b.records.has('lesson:3'))
})

test('rejects a navigation race during tab activation', async () => {
  const b = browser()
  const [selected] = (await b.list()).tabs
  b.chrome.tabs.update = async () => {
    b.tab.active = true
    b.tab.url = 'http://localhost:9000/flows'
  }
  assert((await b.show(selected)).error)
  assert.equal(b.calls.length, 0)
  assert.equal(b.records.size, 0)
})

test('no late queued lesson on permission denial or failed injection', async () => {
  const b = browser()
  const [selected] = (await b.list()).tabs
  b.chrome.scripting.executeScript = async () => {
    throw Error('private')
  }
  b.chrome.permissions.contains = async (p) => !!p.permissions
  assert.equal((await b.show(selected)).needsAccess, true)
  assert.equal(b.records.size, 0)
  b.chrome.permissions.contains = async () => true
  assert.match((await b.show(selected)).error, /подсказку/)
  assert.equal(b.records.size, 0)
})

test('without tabs permission only the active page can be presented', async () => {
  const b = browser()
  const [selected] = (await b.list()).tabs
  b.chrome.permissions.contains = async () => false
  assert((await b.show(selected)).error)
  const list = await b.list()
  assert.equal(list.permission, false)
  assert.deepEqual(
    Array.from(list.tabs, (t) => t.id),
    [3],
  )
  assert.equal(b.calls.length, 0)
})

test('desktop catalog requires explicit opt-in and cancels its long poll when switched off', async () => {
  const signals = []
  let enabled = false, alarm = false
  const { chrome } = browser(async (_, opts) => {
    signals.push(opts.signal)
    return new Promise((resolve, reject) => opts.signal.addEventListener('abort', () => reject(Error('off'))))
  })
  chrome.storage.local.get = async () => ({ desktopCatalog: enabled, browser: 'Test' })
  chrome.alarms.create = async () => { alarm = true }
  chrome.alarms.clear = async () => { alarm = false }
  const tick = () => new Promise(resolve => setImmediate(resolve))
  await chrome.alarms.onAlarm.fire({name:'hostess-connect'})
  await tick()
  assert.equal(signals.length,0)
  assert(!alarm)
  enabled = true
  await chrome.storage.onChanged.fire({desktopCatalog:{newValue:true}},'local')
  await tick()
  assert.equal(signals.length,1)
  assert(alarm)
  enabled = false
  await chrome.storage.onChanged.fire({desktopCatalog:{newValue:false}},'local')
  await tick()
  assert.equal(signals[0].aborted,true)
  assert(!alarm)
  await chrome.alarms.onAlarm.fire({name:'hostess-connect'})
  await tick()
  assert.equal(signals.length,1)
})
