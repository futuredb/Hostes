const { test } = require('node:test')
const assert = require('node:assert/strict')
const { context, event } = require('./helpers.cjs')

function session(command, responses, followup) {
  const target = { tab: 7, page: 'page' }
  const ports = [],
    requests = [],
    trace = [],
    sent = []
  const controller = new AbortController()
  let heartbeat, timeout
  const sandbox = context({
    location: { protocol: 'chrome-extension:' },
    document: { body: { classList: { add() {} } } },
    matchMedia: () => ({ matches: true }),
    setTimeout(fn, ms) {
      if (ms === 550) return queueMicrotask(fn)
      timeout = fn
      return 1
    },
    clearTimeout() {
      timeout = null
    },
    setInterval(fn) {
      return (heartbeat = fn)
    },
    clearInterval() {
      heartbeat = null
    },
    chrome: {
      runtime: {
        sendMessage: async (msg) => {
          sent.push(structuredClone(msg))
          if (msg.command) {
            const reply = responses.shift()
            if (reply === 'timeout') {
              queueMicrotask(() => timeout())
              return new Promise(() => {})
            }
            return reply
          }
        },
        connect({ name }) {
          assert.equal(name, 'hostess-computer')
          const port = {
            onDisconnect: event(),
            onMessage: event(),
            disconnect() {
              port.closed = true
            },
            postMessage(msg) {
              assert.deepEqual(structuredClone(msg), { selected: target, command })
              const reply = responses.shift()
              if (reply === 'disconnect') port.onDisconnect.fire()
              else if (reply === 'timeout') timeout()
              else if (reply === 'abort') controller.abort()
              else port.onMessage.fire(reply)
            },
          }
          ports.push(port)
          return port
        },
      },
    },
    async broker(path, payload, feed) {
      requests.push([path, structuredClone(payload)])
      if (path === 'lesson') return { id: 'job' }
      if (path === 'result') {
        if (payload.after === 0) {
          heartbeat?.()
          feed({ id: 'one', state: 'running', kind: 'computer' })
          return { state: 'waiting', computer: command }
        }
        feed({ id: 'one', state: 'done', kind: 'computer' })
        if (followup) {
          if (payload.after === 1) {
            command = followup
            return { state: 'waiting', computer: command }
          }
          throw Object.assign(Error('timeout'), { reason: 'planTimeout' })
        }
        return { text: 'Ответ' }
      }
      return { accepted: true }
    },
  })
  sandbox.load('ui/access.js')
  sandbox.load('ui/panel.js')
  return {
    run: () =>
      sandbox.__TAURI__.core.invoke('plan', {
        target,
        request: { goal: 'test' },
        signal: controller.signal,
        onActivity: (e) => trace.push(e.state),
      }),
    controller,
    requests,
    ports,
    trace,
    sent,
    observation: () => requests.find(([path]) => path === 'observation')?.[1],
    clean() {
      assert.equal(heartbeat, null)
      for (const p of ports) {
        assert.equal(p.onMessage.count(), 0)
        assert.equal(p.onDisconnect.count(), 0)
      }
    },
  }
}

const inspect = { op: 'inspect', tab: 0, token: 'token' }
test('a planner timeout returns only the verified partial path and retains retry', async () => {
  const s = session(inspect, [
    { tab: 0, items: [{ role: 'button', label: 'Tools', target: 'handle' }] },
    { tab: 1, items: [{ label: 'Unvisited' }], navigation: 'isolated' },
  ], { op: 'open', tab: 0, target: 'handle', token: 'next' })
  await assert.rejects(s.run(), (error) => {
    assert.match(error.message, /«Tools».+не подтверждена/)
    assert.doesNotMatch(error.message, /Unvisited|handle|token/)
    return true
  })
  assert.equal(s.requests.at(-1)[0], 'cancel')
  s.clean()
})
for (const reply of [{ items: [] }, 'timeout', null]) {
  test('message fallback releases its session after ' + JSON.stringify(reply), async () => {
    const s = session(inspect, ['disconnect', 'disconnect', reply])
    await s.run()
    assert.equal(s.ports.length, 2)
    const [, query, close] = s.sent
    assert.equal(query.kind, 'computer')
    assert.deepEqual(query.command, inspect)
    assert.deepEqual(close, { kind: 'computer', session: query.session, end: true })
    if (reply === null) assert.equal(s.observation().value.reason, 'disconnected')
    else if (reply === 'timeout') assert.equal(s.observation().value.reason, 'timeout')
    else assert.deepEqual(s.observation().value, reply)
    s.clean()
  })
}
test('a lost connection can replay a root read once, preserving offsets and token', async () => {
  const s = session(inspect, ['disconnect', { items: ['private'] }])
  assert.equal((await s.run()).text, 'Ответ')
  assert.equal(s.ports.length, 2)
  assert.deepEqual(s.trace, ['running', 'done'])
  assert.deepEqual(s.sent, [{ kind: 'planning' }])
  assert.deepEqual(s.requests, [
    ['lesson', { goal: 'test', computer: true }],
    ['result', { id: 'job', after: 0 }],
    ['observation', { id: 'job', token: 'token', value: { items: ['private'] } }],
    ['result', { id: 'job', after: 1 }],
  ])
  s.clean()
})

for (const cmd of [{ op: 'open', tab: 0 }, { op: 'inspect', tab: 1 }, { op: 'screenshot' }, { op: 'tabs' }]) {
  test('disconnect does not replay ' + cmd.op + ' with session handles', async () => {
    const s = session({ ...cmd, token: 'token' }, ['disconnect'])
    await s.run()
    assert.equal(s.ports.length, 1)
    assert.equal(s.observation().value.reason, 'disconnected')
    s.clean()
  })
}

test('timeout releases listeners and a late reply cannot replace the failure', async () => {
  const s = session(inspect, ['timeout'])
  await s.run()
  await s.ports[0].onMessage.fire({ items: ['late'] })
  assert.equal(s.ports[0].closed, true)
  assert.equal(s.observation().value.reason, 'timeout')
  s.clean()
})

for (const early of [true, false]) {
  test('abort cancels only its own job without posting stale observations, early = ' + early, async () => {
    const s = session(inspect, ['abort'])
    if (early) s.controller.abort()
    await assert.rejects(s.run(), { name: 'AbortError' })
    assert.deepEqual(
      s.requests.filter(([p]) => p === 'cancel'),
      [['cancel', { id: 'job' }]],
    )
    assert.equal(s.observation(), undefined)
    assert(s.ports.every((p) => p.closed))
    if (!early) s.clean()
  })
}

test('an older background worker or stale manifest offers an explicit reload', async () => {
  const old = Array.from({length: 26}, (_, i) => [i + 1, false, true])
  for (const [protocol, dnr, stale] of [[undefined, true, true], ...old, [27, true, true], [27, false, false]]) {
    const controls = { updateWorker: {}, reloadWorker: {} }
    let reloaded = 0
    const env = context({
      location: { protocol: 'chrome-extension:' },
      matchMedia: () => ({matches:true}),
      document: { body: { classList: { add() {} } }, getElementById: id => controls[id] },
      chrome: { runtime: {
        sendMessage: async () => ({computerProtocol: protocol}),
        getManifest: () => ({ permissions: dnr ? ['declarativeNetRequest'] : [] }),
        reload: () => reloaded++,
      } },
    })
    env.load('ui/access.js')
    env.load('ui/panel.js')
    await env.hostessPanel.self()
    assert.equal(env.hostessPanel.stale, stale)
    assert.equal(controls.updateWorker.hidden, !stale)
    assert.equal(reloaded, 0)
    if (stale) {
      controls.reloadWorker.onclick()
      assert.equal(reloaded, 1)
    }
  }
})
