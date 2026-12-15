const { test } = require('node:test')
const assert = require('node:assert/strict')
const { context, event } = require('./helpers.cjs')

function worker() {
  const ports = [], timers = new Map()
  let id = 0
  const runtime = {
    id: 'test',
    onMessage: event(),
    getURL: path => 'chrome-extension://test/' + path,
    connectNative(name) {
      assert.equal(name, 'app.hostess.codex')
      const port = {
        messages: [], onMessage: event(), onDisconnect: event(),
        postMessage(msg) { this.messages.push(msg) },
        disconnect() { this.closed = true },
      }
      ports.push(port)
      return port
    },
  }
  const env = context({
    chrome: { runtime },
    location: { protocol: 'chrome-extension:' },
    setTimeout(fn, ms) { timers.set(++id, { fn, ms }); return id },
    clearTimeout(key) { timers.delete(key) },
  })
  env.load('ui/codex.js')
  function expire(ms) {
    const timer = [...timers].find(([,t]) => t.ms === ms)
    assert(timer)
    timers.delete(timer[0])
    timer[1].fn()
  }
  const sender = (file, id = runtime.id) => ({ id, url:runtime.getURL(file) })
  const send = (path, from, reply = () => assert.fail('unexpected response')) =>
    runtime.onMessage.fire({kind:'codex',path,data:{}},from,reply)
  return { ports, expire, send, sender, request:env.HostessCodex.request }
}

test('page overlays, unrelated extensions and offscreen audio cannot submit jobs or probes', async () => {
  const { send, sender, ports } = worker()
  for (const file of ['voice.html','setup.html','ui/other.html','ui/index.html/a']) {
    await send('lesson',sender(file))
  }
  await send('lesson',sender('ui/index.html','other'))
  await send('account',{id:'test',url:'https://example.org/ui/index.html'})
  await send('probe',sender('ui/index.html'))
  await send('watch',sender('ui/index.html'))
  assert.equal(ports.length,0)
  const answer = new Promise(resolve => send('voice/read',sender('voice.html'),resolve))
  const {seq} = ports[0].messages[0]
  ports[0].onMessage.fire({seq,chunk:'{"ok":true}',more:false})
  assert.equal((await answer).ok,true)
})

test('parallel chunks keep their request IDs and the port sleeps only after all replies', async () => {
  const { request, ports, expire } = worker()
  const first = request('probe',{}), second = request('account',{})
  const [port] = ports
  assert.equal(ports.length,1)
  const [{seq:a},{seq:b}] = port.messages
  port.onMessage.fire({seq:a,chunk:'{"controls":["',more:true})
  port.onMessage.fire({seq:b,chunk:'{"codex":true}',more:false})
  assert.equal((await second).codex,true)
  port.onMessage.fire({seq:a,chunk:'Шрифт"]}',more:false})
  assert.equal((await first).controls[0],'Шрифт')
  expire(35000)
  assert(port.closed)
  const next = request('account',{})
  assert.equal(ports.length,2)
  port.onDisconnect.fire()
  ports[1].onDisconnect.fire()
  assert.equal((await next).unavailable,true)
})

test('a lost host or timeout never automatically resubmits a job or mixes old responses', async () => {
  const { request, ports, expire } = worker()
  const first = request('lesson',{})
  const second = request('voice/start',{})
  const [port] = ports
  port.onMessage.fire({seq:port.messages[0].seq,chunk:'{',more:true})
  port.onDisconnect.fire()
  for (const result of await Promise.all([first,second])) assert.match(result.error,/прервалась/)
  assert.equal(ports.length,1)
  const retry = request('lesson',{})
  port.onMessage.fire({seq:ports[1].messages[0].seq,chunk:'{"id":"wrong"}',more:false})
  expire(8500)
  assert.match((await retry).error,/вовремя/)
  const controller = new AbortController()
  const probe = request('probe',{},controller.signal)
  controller.abort()
  assert.equal((await probe).reason,'module')
  assert.deepEqual(ports[1].messages.map(m=>m.path),['lesson','probe'])
})

test('setup can only check the login, no page can trigger an update',async()=>{
  const {send,sender,ports}=worker()
  for (const file of ['setup.html','ui/index.html','voice.html']) {
    await send('update/check',sender(file))
    await send('update/apply',sender(file))
  }
  await send('voice/start',sender('setup.html'))
  assert.equal(ports.length,0)
  const answer = new Promise(resolve => send('account',sender('setup.html'),resolve))
  const {seq} = ports[0].messages[0]
  ports[0].onMessage.fire({seq,chunk:'{"cli":"missing","codex":false}',more:false})
  assert.equal((await answer).cli,'missing')
})
