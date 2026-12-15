const {test} = require('node:test')
const assert = require('node:assert/strict')
const {context, event} = require('./helpers.cjs')

function worker(stable = true) {
  const name = 'hostess-update'
  const ports = [], alarms = [], views = [], records = {}
  let reloads = 0
  const runtime = {
    onStartup: event(), getURL: path => 'chrome-extension://id/' + path,
    getManifest: () => ({version:'0.27.0.3', version_name:stable ? '0.27.0.3 (stable 3)' : undefined}),
    getContexts: async () => views,
    reload: () => reloads++,
    connectNative(host) {
      assert.equal(host,'app.hostess.codex')
      const port = {
        onMessage:event(), onDisconnect:event(), sent:[], closed:false,
        disconnect(){ this.closed = true },
        postMessage(m){ this.sent.push(structuredClone(m)) },
        reply(status, build) {return this.onMessage.fire({seq:0,more:false,chunk:JSON.stringify({status,build})})},
      }
      ports.push(port)
      return port
    },
  }
  const timer = event()
  const env = context({
    chrome:{runtime, storage:{session:{get:async()=>records}},
      alarms:{get:async()=>null,create:(key,value)=>alarms.push([key,value.periodInMinutes]),onAlarm:timer}},
    setTimeout:()=>1,clearTimeout(){},
  })
  env.load('updates.js')
  return {ports,alarms,views,records,reloads:()=>reloads,start:()=>runtime.onStartup.fire(),tick:()=>timer.fire({name})}
}

test('source checkouts do not check or reload',async()=>{
  const w = worker(false)
  await w.start()
  await w.tick()
  assert.deepEqual(w.alarms,[])
  assert.equal(w.ports.length,0)
})

test('check on startup, serialize alarms and apply only a newer ready build', async()=>{
  const w = worker()
  await w.start()
  await w.tick()
  assert.deepEqual(w.alarms,[['hostess-update',15]])
  assert.equal(w.ports.length,1)
  const port = w.ports[0]
  assert.deepEqual(port.sent,[{seq:0,path:'update/check',data:{build:3}}])
  await port.reply('ready',4)
  assert.deepEqual(port.sent[1],{seq:0,path:'update/apply',data:{build:4}})
  assert.equal(w.reloads(),0)
  await port.reply('reload',4)
  assert.equal(w.reloads(),1)
  assert(port.closed)
})

test('an open panel or lesson defers updates, including during download', async()=>{
  const w = worker()
  w.views.push({contextType:'SIDE_PANEL'})
  await w.start()
  w.views.pop()
  w.records['lesson:5']={lesson:{steps:[]},updated:Date.now()}
  await w.tick()
  assert.equal(w.ports.length,0)
  delete w.records['lesson:5']
  await w.tick()
  w.views.push({documentUrl:'chrome-extension://id/ui/index.html#chat'})
  await w.ports[0].reply('ready',5)
  assert.equal(w.ports[0].sent.length,1)
  assert(w.ports[0].closed)
  assert.equal(w.reloads(),0)
})

test('disconnects, invalid messages and older versions keep the current worker', async()=>{
  const w = worker()
  await w.start()
  await w.ports[0].onDisconnect.fire()
  for (const [status,build] of [['reload',3],['ready',2],['current'],['failed'],['bad',5]]) {
    await w.tick()
    const p = w.ports.at(-1)
    await p.reply(status,build)
    assert(p.closed)
    assert.equal(p.sent.length,1)
  }
  assert.equal(w.reloads(),0)
  await w.tick()
  await w.ports.at(-1).reply('reload',6)
  assert.equal(w.reloads(),1)
})
