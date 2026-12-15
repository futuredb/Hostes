const { test } = require('node:test')
const assert = require('node:assert/strict')
const { context, event } = require('./helpers.cjs')

function worker() {
  const state = new Map()
  const messages = []
  const env = context({
    importScripts() {},
    setTimeout: () => 1,
    chrome: {
      runtime: { id: 'id', onMessage: event() },
      action: { onClicked: event() },
      tabs: {
        onUpdated: event(),
        onCreated: event(),
        onRemoved: event(),
        sendMessage: async (id, msg) => messages.push([id, structuredClone(msg)]),
      },
      storage: {
        session: {
          get: async (keys) =>
            Object.fromEntries([keys].flat().map((k) => [k, structuredClone(state.get(k))])),
          set: async (values) => Object.entries(values).forEach(([k, v]) => state.set(k, structuredClone(v))),
          remove: async (k) => state.delete(k),
        },
      },
    },
  })
  env.load('pinterest.js')
  env.load('worker.js')
  const sender = { id: 'id', frameId: 0, url: 'https://www.pinterest.com/', tab: { id: 4, windowId: 1 } }
  const lesson = { steps: [{}, {}] }
  state.set('lesson:4', {
    origin: 'https://www.pinterest.com',
    lesson,
    index: 0,
    run: 'run',
    updated: Date.now(),
  })
  const progress = (status, index = 1, who = sender, run = 'run') =>
    env.receive({ kind: 'progress', status, index, run, checked: 1 }, who)
  const ready = (tab = { id: 8, windowId: 1, openerTabId: 4 }) =>
    env.receive(
      { kind: 'settings-ready' },
      { ...sender, tab, url: 'https://ru.pinterest.com/settings/edit-profile' },
    )
  return { state, messages, sender, progress, ready, env }
}

test('progress ignores foreign frames, other sites, stale runs and out-of-range steps', async () => {
  const { state, sender, progress } = worker()
  for (const change of [{ id: 'wrong' }, { frameId: 3 }, { url: 'https://example.org/' }, { tab: { id: 8 } }])
    await progress('step', 1, { ...sender, ...change })
  for (const i of [-1, 2, '1', 0.5]) await progress('step', i)
  await progress('close', 0, sender, 'old')
  assert.equal(state.get('lesson:4').index, 0)
  await progress('step')
  assert.equal(state.get('lesson:4').index, 1)
  assert.equal(state.get('lesson:4').checked, 1)
})

test('a return after navigation requires the original digest, current run and correct step', async () => {
  const {env,state,sender} = worker()
  env.load('observe.js')
  const record = state.get('lesson:4')
  const href = record.origin + '/flows'
  record.panel = true
  record.returnKey = await env.addressKey(href)
  record.lesson.steps[1].returnLink = true
  const message = {kind:'return-link', run:'run', index:1, href}
  const page = {...sender, url:record.origin + '/guide'}
  assert.equal(await env.receive(message, page), true)
  for (const input of [{run:'stale'}, {index:0}, {href:href + '/'}, {href:record.origin + '/other/flows'}])
    assert(!await env.receive({...message, ...input}, page))
  for (const change of [{frameId:1}, {url:'http://localhost/flows'}, {tab:{id:8}}])
    assert(!await env.receive(message, {...page, ...change}))
  assert(!JSON.stringify(record).includes('/flows'))
})

test('restart authorizes only the original page at step zero and never a new tab', async () => {
  const {env,state,sender} = worker()
  env.load('observe.js')
  const record = state.get('lesson:4')
  const href = record.origin + '/flows'
  record.panel = true
  record.lesson.startSection = 'Flows'
  record.returnKey = await env.addressKey(href)
  const page = {...sender,documentId:'source',url:record.origin + '/logs'}
  const message = {kind:'return-link',run:'run',index:0,href}
  assert.equal(await env.receive(message,page),true)
  assert(!await env.receive({...message,index:1},page))
  const move = {kind:'progress',run:'run',status:'step',index:0,navigation:href}
  for (const patch of [{navigation:href+'/other'}, {newTab:true}, {run:'stale'}]) {
    await env.receive({...move,...patch},page)
    assert(!state.get('lesson:4').navigation)
  }
  await env.receive(move,page)
  assert.equal(state.get('lesson:4').navigation.key,record.returnKey)
})

test('default log filters bind only a verified transition inside the original document', async () => {
  const {env,state,sender,progress} = worker()
  env.load('observe.js')
  const record = state.get('lesson:4')
  record.panel = true
  sender.documentId = 'current'
  const url = record.origin + '/logs'
  const query = '?filters[timeRange][EQUALS]=PT24H&filters[level][GREATER_THAN_OR_EQUAL_TO]=INFO'
  const arrived = []
  env.hostessArrived = (_, tab, href) => arrived.push([tab, href])
  await env.receive({kind:'progress', run:'run', status:'step', index:1, navigation:url},sender)
  const digest = await env.addressKey(url)
  assert.equal(await env.matchesDestination(url + query, digest), false)
  await progress('step',1,{...sender, url:url + query, documentId:'other'})
  for (const href of [url + query + '&q=abc', url + query + '#other', url + query.replace('INFO','OTHER'),
    url + query.replace('PT24H','yesterday'), url + '/other' + query]) {
    await progress('step',1,{...sender,url:href})
  }
  assert.deepEqual(arrived,[])
  await progress('step',1,{...sender,url:url + query})
  assert.deepEqual(arrived,[[4,url + query]])
  assert(!JSON.stringify(state.get('lesson:4')).includes('timeRange'))
})

test('settings transfer is one-use and must belong to the same session', async () => {
  const { state, ready, messages, progress } = worker()
  await progress('transition')
  assert.equal(await ready({ id: 6, windowId: 2, active: true }), undefined)
  const record = await ready()
  assert.equal(record.index, 1)
  assert.equal(record.origin, 'https://ru.pinterest.com')
  assert.equal(state.has('lesson:4'), false)
  assert.equal(state.has('settings-transfer'), false)
  assert.deepEqual(messages, [[4, { kind: 'moved', run: 'run' }]])
  assert.equal(await ready({ id: 9, openerTabId: 4 }), undefined)
})

for (const status of ['done', 'close'])
  test(status + ' removes progress and pending handoff', async () => {
    const { state, ready, progress } = worker()
    await progress('transition')
    await progress(status)
    assert.equal(state.size, 0)
    assert.equal(await ready(), undefined)
  })

test('expired handoff cannot open an old lesson in the next tab', async () => {
  const { state, ready, progress } = worker()
  await progress('transition')
  state.get('settings-transfer').at -= 41_000
  assert.equal(await ready(), undefined)
  assert.equal(state.has('lesson:8'), false)
})

test('only a canonical slash redirect can continue the trusted path', async () => {
  const env = context({
    importScripts() {},
    chrome: {
      storage: { session: {} },
      runtime: { onMessage: event() },
      action: { onClicked: event() },
      tabs: { onRemoved: event() },
    },
  })
  env.load('worker.js')
  const key = await env.addressKey('https://site.org/docs?view=home#top')
  assert(await env.matchesDestination('https://site.org/docs/?view=home#top', key))
  for (const other of [
    'https://else.org/docs/?view=home#top',
    'https://site.org/docs//?view=home#top',
    'https://site.org/docs/?view=sale#top',
    'https://site.org/docs/?view=home#next',
  ]) {
    assert.equal(await env.matchesDestination(other, key), false)
  }
})

test('new tab handoff requires exact destination, fresh user click and original document', async () => {
  const { env, sender, state, messages } = worker()
  env.load('observe.js')
  sender.documentId = 'old'
  const url = 'https://www.pinterest.com/gallery'
  state.get('lesson:4').lesson.steps[0].event = 'click'
  const click = () =>
    env.receive(
      { kind: 'progress', run: 'run', status: 'step', index: 1, navigation: url, newTab: true },
      sender,
    )
  const opened = []
  let source = 'old'
  env.chrome.scripting = {
    executeScript: async ({ target, files }) => {
      if (target.tabId === 4) {
        assert.equal(target.documentIds[0], 'old')
        return [{ documentId: source, result: true }]
      }
      if (files) opened.push(target.tabId)
      return [{ documentId: 'new', result: true }]
    },
  }
  const follow = async (change, created = true) => {
    const child = { id: 6, openerTabId: 4, active: true, windowId: 1, url, ...change }
    if (created) await env.chrome.tabs.onCreated.fire(child)
    await env.chrome.tabs.onUpdated.fire(child.id, { status: 'complete' }, child)
    await env.enqueue(async () => {})
  }
  await follow({})
  await click()
  await follow({}, false)
  for (const change of [
    { url: url + '?switch=true' },
    { url: 'https://example.org/gallery' },
    { windowId: 8 },
    { openerTabId: 5 },
    { active: false },
    { incognito: true },
    { openerTabId: undefined },
  ])
    await follow(change)
  source = 'reloaded'
  await follow({})
  source = 'old'
  state.get('lesson:4').navigation.at -= 6000
  await follow({})
  assert.deepEqual(opened, [])
  assert.deepEqual(messages, [])
  await click()
  await follow({})
  await follow({ id: 7 })
  assert.deepEqual(opened, [6])
  assert.equal(state.get('lesson:6').index, 1)
  assert.equal(state.has('lesson:4'), false)
  assert.deepEqual(messages, [[4, { kind: 'moved', run: 'run' }]])
})

test('a verified SPA route rebinds the chat only in the trusted frame and only once', async () => {
  const { env, sender, state, progress } = worker()
  env.load('observe.js')
  sender.documentId = 'source'
  const target = 'https://www.pinterest.com/gallery'
  const destination = await env.addressKey(target)
  state.get('lesson:4').lesson.steps[0] = { event: 'click', destination }
  const arrived = []
  env.hostessArrived = async (record, tab, url) => arrived.push([record.run, tab, url])
  await env.receive({ kind: 'progress', run: 'run', status: 'step', index: 1, destination }, sender)
  await progress('step', 1, { ...sender, url: target, documentId: 'other' })
  await progress('step', 1, { ...sender, url: target + '?other' })
  assert.deepEqual(arrived, [])
  await progress('step', 1, { ...sender, url: target })
  await progress('step', 1, { ...sender, url: target })
  assert.deepEqual(arrived, [['run', 4, target]])
})

test('voice and Dot share one document and require the current run, origin and active top-level tab', async () => {
  const { env, sender } = worker()
  const who = { ...sender, tab: { ...sender.tab, active: true } }
  const open = (from, run = 'run') => env.prepareVoice({ run }, from)
  const dot = (from, run = 'run') => env.prepareVoice({ kind:'dot-open', run }, from)
  for (const change of [{ id: 'foreign' }, { frameId: 1 }, { url: 'https://example.org/' }, { tab: { id: 8, active: true } }])
    assert.equal(await open({ ...who, ...change }), undefined)
  assert.equal(await open(sender), undefined)
  assert.equal(await open(who, 'old'), undefined)
  assert.equal(await open(who), 'hostess-panel-voice')
  assert.equal(await dot(who), undefined)
  let count = 0
  env.chrome.runtime.getURL = path => 'chrome-extension://id/' + path
  env.chrome.runtime.getContexts = async () => []
  env.chrome.offscreen = { async createDocument() { count++ } }
  assert.equal(await dot(sender), undefined)
  assert.equal(await dot(who, 'old'), undefined)
  assert.equal(await dot({...who, url:'https://example.org/'}), undefined)
  assert.equal(await dot({...who, frameId:1}), undefined)
  assert.deepEqual(await Promise.all([open(who), open(who), dot(who)]), ['hostess-voice', 'hostess-voice', 'hostess-dot'])
  assert.equal(count, 1)
})

test('late narration opt-in requires enabled preference and uses the saved plan, never sender text', async () => {
  const { env, state, sender } = worker()
  const who = { ...sender, tab: { ...sender.tab, active: true } }
  const request = { kind:'voice-enable', run:'run', steps:[{ instruction:'untrusted' }] }
  const calls = []
  const { runtime, storage } = env.chrome
  storage.onChanged = event()
  storage.local = { get: async () => ({ narration:false }) }
  runtime.sendMessage = async msg => { calls.push(structuredClone(msg)) }
  runtime.getURL = p => 'chrome-extension://id/' + p
  runtime.getContexts = async () => [{}]
  env.chrome.offscreen = {}
  await env.prepareVoice(request, who)
  storage.local.get = async () => ({ narration:true })
  await env.prepareVoice(request, sender)
  await env.prepareVoice({ ...request, run:'stale' }, who)
  assert.deepEqual(calls, [])
  await env.prepareVoice(request, who)
  assert.deepEqual(calls, [
    {kind:'voice-lesson', run:'run'},
    {kind:'voice-record', run:'run', steps:state.get('lesson:4').lesson.steps},
  ])
  assert.equal(storage.onChanged.count(),0)
})
