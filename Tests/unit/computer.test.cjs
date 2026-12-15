const { test } = require('node:test')
const assert = require('node:assert/strict')
const { context, event } = require('./helpers.cjs')

function fixture(overrides = {}) {
  const selected = { tab: 10, page: 'p' }
  const root = { id: 10, url: 'http://localhost:8080/ui/flows', windowId: 2, title: 'Flows | Kestra' }
  const rows = [
    root,
    { ...root, id: 11, active: true },
    { ...root, id: 12, url: 'http://localhost:8081/ui/flows' },
    { ...root, id: 13, url: 'https://localhost:8080/ui/flows' },
    { ...root, id: 14, windowId: 3 },
    { ...root, id: 15, incognito: true },
  ]
  const pages = new Map([[root.id, { page: 'p', url: root.url }]])
  const calls = [],
    answers = []
  const port = {
    onMessage: event(),
    onDisconnect: event(),
    postMessage: (value) => answers.push(structuredClone(value)),
  }
  const chrome = {
    permissions: { contains: async () => true },
    tabs: {
      onUpdated: event(),
      onActivated: event(),
      get: async (id) => rows.find((t) => t.id === id),
      query: async () => rows,
      captureVisibleTab: async () => assert.fail('inactive page must not be captured'),
    },
    scripting: {
      executeScript: async ({ target, args }) => {
        calls.push(structuredClone({ target, args }))
        return [
          {
            documentId: 'doc',
            result: {
              controls: [
                { role: 'link', label: 'Flows', link: root.url, active: true },
                ...['/delete', '/settings?private=1', '/profile#private', 'http://[', rows[2].url].map(
                  (link) => ({ role: 'link', label: 'Other', link }),
                ),
              ],
              next: 80,
              hidden: true,
            },
          },
        ]
      },
    },
  }
  const env = context({ chrome, ...overrides })
  env.load('observe.js')
  env.load('computer.js')
  env.HostessComputer(
    port,
    pages,
    (t) => !!t?.url && !t.incognito && !t.pendingUrl,
    (t) => t.title,
  )
  return {
    chrome,
    pages,
    calls,
    root,
    port,
    selected,
    async call(op, args = {}) {
      await port.onMessage.fire({ selected, command: { op, ...args } })
      return answers.shift()
    },
  }
}

test('route words distinguish section names from authentication and mutating actions', () => {
  const e = context()
  e.load('observe.js')
  for (const path of [
    '/authors',
    '/blog/author',
    '/order-history',
    '/recent-orders',
    '/borders',
    '/templates',
    '/orders/active',
    '/updates',
  ])
    assert(!e.hostessActionPath(path), path)
  for (const path of [
    '/auth',
    '/auth/login',
    '/logout',
    '/sign-out',
    '/order',
    '/order/commit',
    '/clear-cache',
    '/delete-all',
    '/users/removeUser',
    '/profile/resetPassword',
    '/runFlow',
    '/users/disable',
    '/api/secret',
    '/edit/1',
    '/api/updateCart',
    '/account/checkout',
    '/changeToken',
  ])
    assert(e.hostessActionPath(path), path)
})

test('replay selected dynamic documents and follow only named parameter-free sections', async () => {
  const env = context()
  env.load('observe.js')
  const origin = 'http://localhost:8080'
  for (const path of ['/help.php', '/docs/Help.aspx', '/help.jsp', '/docs/index.xhtml?lang=ru']) {
    assert.equal(env.hostessRoute(path, origin, true), true, path)
    assert.equal(env.hostessRoute(path, origin), !path.includes('?'), path)
    const s = fixture()
    s.root.url = s.pages.get(10).url = origin + path
    s.chrome.scripting.executeScript = async () => [
      {
        documentId: 'doc',
        result: {
          controls: [
            { role: 'button', label: 'Tools', disclosure: true },
            { role: 'link', label: 'Other', link: origin + '/another.php' },
            { role: 'link', label: 'Reports', link: origin + '/views/Reports.aspx' },
          ],
        },
      },
    ]
    const first = await s.call('inspect', { tab: 0 })
    assert(first.items[0].target, path)
    assert(!first.items[1].target, path)
    assert(first.items[2].target, path)
  }
  for (const path of ['/another.php','/helper.php#/tools','/docs/Reports.aspx?tab=users','/reports.php#/', '/%68elp.php','/about.php?lang=en'])
    assert(!env.hostessRoute(path, origin), path)
  for (const path of [
    '/delete.php',
    '/SignOut.aspx',
    '/api/list.php',
    '/rest/orders.jsp',
    '/reset.php?lang=en',
    '/help.php?code=123',
    '/help.php?tab=delete',
    '/help.php?token=abc',
    '/archive.zip',
    '/download.pdf',
    '/dump.cgi',
    'https://example.org/help.php',
  ])
    assert(!env.hostessRoute(path, origin, true), path)
})
test('scoped tabs never substitute another port, scheme, window or private page', async () => {
  const s = fixture()
  assert.deepEqual(
    (await s.call('tabs')).tabs.map((t) => t.tab),
    [0, 1],
  )
  await s.call('inspect', { tab: 1 })
  assert.equal(s.calls[0].target.tabId, 11)
  s.chrome.permissions.contains = async () => false
  assert.deepEqual(
    (await s.call('tabs')).tabs.map((t) => t.tab),
    [0],
  )
})

test('discarded and frozen siblings do not offer unreadable documents', async () => {
  for (const state of ['discarded', 'frozen']) {
    const s = fixture()
    const other = await s.chrome.tabs.get(11)
    other[state] = true
    assert.deepEqual((await s.call('tabs')).tabs.map(t=>t.tab), [0])
  }
})

test('only accessible tabs are offered if the user granted temporary site access', async () => {
  const s = fixture()
  s.chrome.permissions.contains = async (grant) => Boolean(grant.permissions)
  s.chrome.scripting.executeScript = async ({ target, func }) => {
    assert.equal(target.tabId, 11)
    assert.equal(func(), true)
    throw Error('cannot access')
  }
  const scoped = await s.call('tabs')
  assert.deepEqual(
    scoped.tabs.map((t) => t.tab),
    [0],
  )
  assert.equal(scoped.restricted, true)
  s.chrome.scripting.executeScript = async () => [{ documentId: 'related', result: true }]
  assert.deepEqual(
    (await s.call('tabs')).tabs.map((t) => t.tab),
    [0, 1],
  )
})

test('anonymous entry drops search terms, preserves workspace and never rewrites a signed URL', () => {
  const e = context()
  e.load('observe.js')
  const base = 'https://www.example.org/app'
  const sample = base + '?workspace=design&q=private+search&utm_source=private'
  assert.equal(e.hostessProbeEntry(sample), base + '?workspace=design')
  assert(e.hostessRoute(e.hostessProbeEntry(sample), 'https://www.example.org', true))
  assert(!e.hostessRoute(sample, 'https://www.example.org'))
  for (const extra of ['&token=a', '&other=b', '&workspace=delete', '&workspace=123456789']) {
    assert.equal(e.hostessProbeEntry(sample + extra), sample + extra)
    assert(!e.hostessRoute(e.hostessProbeEntry(sample + extra), 'https://www.example.org', true))
  }
})

test('only the selected entry may drop one numeric record id for anonymous menu exploration', () => {
  const e = context()
  e.load('observe.js')
  const origin = 'https://example.org'
  const url = origin + '/reports?id=42'
  assert.equal(e.hostessProbeEntry(url), origin + '/reports')
  assert(!e.hostessRoute(url, origin))
  assert.equal(e.hostessProbeEntry(url + '&tab=design'), origin + '/reports?tab=design')
  for (const suffix of ['?id=42&token=private', '?id=42&ID=2', '?id=private', '?id=42&other=3', '?id=42&mode=delete']) {
    const address = origin + '/reports' + suffix
    assert(!e.hostessRoute(e.hostessProbeEntry(address), origin, true), suffix)
  }
  assert(e.hostessRoute('/orders.aspx', origin))
  for (const path of ['/order.aspx', '/orders.aspx?id=42', '/orders.aspx?mode=delete', '/delete/orders.aspx'])
    assert(!e.hostessRoute(path, origin), path)
})

test('inspect pins the inactive document and keeps only unused targets from its own view', async () => {
  const s = fixture()
  const first = await s.call('inspect', { tab: 0 })
  assert.equal(first.items.filter((i) => i.target).length, 1)
  assert.equal(first.items[0].active, true)
  assert.doesNotMatch(JSON.stringify(first), /localhost|private|http:/)
  await s.call('inspect', { tab: 0, offset: first.next })
  assert.deepEqual(s.calls[1].target, { tabId: 10, documentIds: ['doc'] })
  assert.equal(s.calls[1].args[1], 80)
  assert.equal((await s.call('inspect', { tab: 0 })).items[0].target, first.items[0].target)
  assert.equal((await s.call('screenshot')).reason, 'image')
  assert.equal((await s.call('open', { tab: 23, target: 'old' })).reason, 'changed')
})

test('inactive pages provide only coarse positions, never coordinates or a screenshot', async () => {
  const s = fixture()
  s.chrome.scripting.executeScript = async () => [{
    documentId: 'doc',
    result: { hidden: false, controls: [
      { role:'button', label:'Palette', place:'top-right', bounds:[14,42,108,72] },
      { role:'button', label:'Tools', place:'top-right private' },
    ] },
  }]
  s.root.active = false
  const first = await s.call('inspect', {tab:0})
  assert.equal(first.background, true)
  assert.equal(first.items[0].place, 'top-right')
  assert.doesNotMatch(JSON.stringify(first), /bounds|private/)
  assert.equal((await s.call('screenshot')).reason, 'image')
  s.root.active = true
  const second = await s.call('inspect', {tab:0})
  assert.equal(second.background, undefined)
  assert.equal(second.items[0].place, undefined)
})

test('a fourteen-section tour can queue sections from two slices and inspect both again', async () => {
  const visited = []
  const controls = Array.from({length: 87}, (_, i) =>
    i < 7 || i >= 80
      ? { role: 'link', label: 'Section ' + i, link: 'http://localhost:8080/reports/' + i }
      : { role: 'heading', label: 'Title ' + i })
  const s = fixture({
    AbortSignal,
    fetch: async (_, options) => {
      visited.push(JSON.parse(options.body).url)
      return { ok: true, json: async () => ({document: true, controls: []}) }
    },
  })
  s.chrome.scripting.executeScript = async ({args: [, offset]}) => [{
    documentId:'doc',
    result:{ controls: controls.slice(offset, offset + 80), next: offset === 0 ? 80 : undefined },
  }]
  const read = (offset, tab = 0) => s.call('inspect', {tab, offset})
  const open = (target, tab = 0) => s.call('open', {tab, target, token:crypto.randomUUID()})
  const first = await read(0)
  const second = await read(first.next)
  const queue = [...first.items, ...second.items].filter(i => i.target)
  assert.equal(queue.length, 14)
  assert.deepEqual((await read(80)).items, second.items)
  assert.deepEqual((await read(0)).items, first.items)
  await s.call('tabs')
  const other = await read(0, 1)
  assert.notEqual(other.items[0].target, queue[0].target)
  assert.equal((await open(queue[0].target, 1)).reason, 'wrongView')
  for (const item of queue) {
    assert.equal((await open(item.target)).navigation, 'isolated', item.label)
    const offset = item === queue[0] ? 0 : 80
    await read(offset)
    assert.equal((await open(item.target)).reason, 'expiredTarget')
  }
  assert.deepEqual(visited, controls.filter(c => c.link).map(c => c.link))
})

test('a refreshed or live control must still be unique, enabled and point to the same action', async () => {
  const item = { role: 'link', label: 'Details', link: 'http://localhost:8080/details' }
  const changed = { ...item, link: 'http://localhost:8080/reports' }
  for (const controls of [[], [changed], [item, changed], [{...item, disabled:true}], [{...item, active:true}]]) {
    for (const refresh of [false, true]) {
      const s = fixture()
      let live = [item]
      s.chrome.scripting.executeScript = async () => [{documentId:'doc', result:{controls:live}}]
      const read = () => s.call('inspect', {tab:0})
      const {target} = (await read()).items[0]
      assert(target)
      live = controls
      if (refresh) {
        assert(!(await read()).items.some(i => i.target === target))
        live = [item]
        assert.notEqual((await read()).items[0].target, target)
      }
      const response = await s.call('open', {tab:0, target, token:'test'})
      assert.equal(response.reason, refresh ? 'expiredTarget' : 'changed')
    }
  }
})

test('the selected navigation link requires a matching guest heading and a fresh live link', async () => {
  for (const variant of ['ok', 'wrong', 'duplicate', 'stale', 'query', 'redirect']) {
    let visits = 0
    const s = fixture({
      AbortSignal,
      fetch: async (_, options) => {
        visits++
        const input = JSON.parse(options.body)
        assert.equal(input.url, s.root.url)
        assert.deepEqual(input.steps, [])
        const h1 = { role: 'h1', label: variant === 'wrong' ? 'Login' : 'Flows' }
        const controls = variant === 'duplicate' ? [h1, h1] : [h1]
        return { ok: true, json: async () => ({document: true, controls, destination: variant === 'redirect' ? 'hash' : undefined}) }
      },
    })
    if (variant === 'query') {
      s.root.url += '?view=flows'
      s.pages.get(10).url = s.root.url
    }
    s.chrome.scripting.executeScript = async () => [{
      documentId: 'doc',
      result: { controls: visits && variant === 'stale' ? [] :
        [{ label: 'Flows', role: 'a', link: s.root.url, active: true, returnLink: true }] },
    }]
    const first = await s.call('inspect', { tab: 0 })
    const {target,returnLink} = first.items[0]
    assert(!JSON.stringify(first).includes('localhost'))
    if (variant === 'query') {
      assert(!target)
      continue
    }
    assert.equal(returnLink, true)
    const open = () => s.call('open', { tab: 0, target, token: 'test' })
    const result = await open()
    assert.equal(result.returnVerified, variant === 'ok', variant)
    assert.equal((await open()).reason, 'expiredTarget')
    assert.equal(visits, 1)
  }
})

test('a tour can visit forty sections without exhausting or reusing browser tab handles', async () => {
  const controls = Array.from({ length: 41 }, (_, i) => ({
    label: 'Section ' + i, role: 'tab', active: i === 0, disclosure: true,
  }))
  const s = fixture({
    AbortSignal,
    fetch: async (_, options) => {
      const { steps } = JSON.parse(options.body)
      const current = steps.at(-1).label
      const result = { clicked: true, controls: controls.map(c => ({ ...c, active: current === c.label })) }
      return { ok: true, json: async () => result }
    },
  })
  s.chrome.scripting.executeScript = async () => [{ documentId: 'doc', result: { controls } }]
  const root = await s.call('inspect', { tab: 0 })
  const visited = new Set()
  for (const goal of root.items.slice(1)) {
    const state = await s.call('open', { tab: 0, target: goal.target, token: crypto.randomUUID() })
    assert.equal(state.navigation, 'isolated')
    assert.equal(state.items.find(i => i.active).label, goal.label)
    assert.equal(state.items[2].localRoute, root.items[2].localRoute)
    assert.notEqual(state.items[2].target, root.items[2].target)
    visited.add(state.tab)
  }
  assert.equal(visited.size, 40)
  assert.equal((await s.call('inspect', { tab: [...visited][0] })).reason, 'changed')
  assert.deepEqual((await s.call('tabs')).tabs.map(t => t.tab), [0, 1])
  const related = await s.call('inspect', { tab: 1 })
  assert.notEqual(related.items[2].localRoute, root.items[2].localRoute)
})

test('at replay depth twelve keep safe links and stop offering impossible actions', async () => {
  const controls = (n) => [
    { role: 'button', label: 'Section ' + n, disclosure: true },
    { role: 'link', label: 'Help', link: 'http://localhost:8080/help' },
  ]
  const lengths = []
  const s = fixture({
    AbortSignal,
    fetch: async (_, options) => {
      const { steps } = JSON.parse(options.body)
      lengths.push(steps.length)
      const result = { clicked: true, gesture: 'click', document: true, controls: controls(steps.length) }
      return { ok: true, json: async () => result }
    },
  })
  s.chrome.scripting.executeScript = async () => [{ documentId: 'doc', result: { controls: controls(0) } }]
  let state = await s.call('inspect', { tab: 0 })
  for (let i = 0; i < 12; i++) {
    assert(!state.navigationLimit && state.items[0].target)
    state = await s.call('open', { tab: state.tab, target: state.items[0].target, token: crypto.randomUUID() })
  }
  assert.equal(state.navigationLimit, 'depth')
  assert.equal(state.items[0].label, 'Section 12')
  assert(!state.items[0].target)
  assert(state.items[1].target)
  state = await s.call('open', { tab: state.tab, target: state.items[1].target, token: crypto.randomUUID() })
  assert(!state.navigationLimit && state.items[0].target)
  assert.deepEqual(lengths, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 0])
})

for (const change of ['reload', 'origin', 'token', 'closed', 'pending']) {
  test('refuses stale selection after ' + change, async () => {
    const s = fixture()
    await s.call('tabs')
    if (change === 'reload') await s.chrome.tabs.onUpdated.fire(10, { status: 'loading' })
    if (change === 'origin') s.root.url = 'http://localhost:8081/ui/flows'
    if (change === 'token') s.pages.clear()
    if (change === 'closed')
      s.chrome.tabs.get = async () => {
        throw Error('private')
      }
    if (change === 'pending') s.root.pendingUrl = 'http://localhost:8080/'
    assert.equal((await s.call('inspect', { tab: 0 })).reason, 'changed')
    assert.equal(s.calls.length, 0)
  })
}

test('isolated browser startup failures have fixed reasons and preserve the live menu fallback', async () => {
  for (const reason of ['browserUnavailable', 'browserLaunch']) {
    const s = fixture({
      AbortSignal,
      fetch: async () => ({ok:true, json:async () => ({reason, error:'private path'})}),
    })
    let fallback = false
    s.chrome.scripting.executeScript = async () => [{
      documentId:'doc', result:{controls:[{
        label:'Tools', role:'button', disclosure:true, menu:fallback ? [{label:'Palette',role:'a'}] : undefined,
      }]},
    }]
    const visit = async () => {
      const {items} = await s.call('inspect', {tab:0})
      return s.call('open', {tab:0, target:items[0].target, token:'test'})
    }
    const error = await visit()
    assert.equal(error.reason, reason)
    assert.match(error.error, /Chromium/)
    assert.doesNotMatch(error.error, /private/)
    fallback = true
    assert.equal((await visit()).navigation, 'menuPreview')
  }
})

test('distinguishes site denial from a browser failure and cleans up the session', async () => {
  const s = fixture()
  s.chrome.scripting.executeScript = async () => {
    throw Error('private')
  }
  const blocked = await s.call('inspect', { tab: 0 })
  assert.equal(blocked.reason, 'browser')
  assert.doesNotMatch(blocked.error, /private/)
  s.chrome.permissions.contains = async () => false
  const denied = await s.call('inspect', { tab: 0 })
  assert.equal(denied.needsAccess, true)
  assert.equal(denied.reason, 'access')
  await s.port.onDisconnect.fire()
  assert.equal(s.chrome.tabs.onUpdated.count(), 0)
  assert.equal(s.chrome.tabs.onActivated.count(), 0)
  assert.equal(await s.call('inspect', { tab: 0 }), undefined)
})

test('a private network host with only activeTab does not advertise unusable navigation targets', async () => {
  const s = fixture()
  s.root.url = s.pages.get(10).url = 'http://dashboard.internal/overview'
  s.chrome.permissions.contains = async () => false
  const result = await s.call('inspect', { tab: 0 })
  assert(result.items.length)
  assert.equal(result.navigation, 'activeTabOnly')
  assert(!result.items.some((i) => i.target))
  assert.equal(s.calls[0].args[3], true)
})

test('one-time localhost access supports view parameters, never active controls on the live tab', async () => {
  const s = fixture()
  s.chrome.permissions.contains = async () => false
  s.root.url = s.pages.get(10).url = 'http://localhost:8181/app?view=overview&tab=tools'
  const first = await s.call('inspect', { tab: 0 })
  assert.equal(first.navigation, 'publicNavigation')
  assert(first.items[0].target)
  let created = false
  s.chrome.tabs.create = async () => {
    created = true
  }
  const value = await s.call('open', { tab: 0, target: first.items[0].target })
  assert.equal(value.reason, 'unchanged')
  assert.equal(created, false, 'no fallback in the user profile')
  assert(s.calls.every((c) => c.target.tabId === 10 && c.args[2] === null))
  for (const suffix of ['?tab=tools&token=abc', '?view=delete', '?code=123456', '?filter=abc%40test.com']) {
    const r = fixture()
    r.root.url = r.pages.get(10).url = 'http://localhost:8181/app' + suffix
    assert.equal((await r.call('inspect', { tab: 0 })).items[0].target, undefined)
  }
})
