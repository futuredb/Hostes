// A service with no public UI. Only a signed-in browser tab can see the row,
// and the two controls inside its drawer do not exist until after a click.
const { chromium } = require('playwright-core')
const fs = require('node:fs')
const path = require('node:path')
const http = require('node:http')
const os = require('node:os')
const assert = require('node:assert/strict')
const live = process.env.HOSTESS_LIVE === '1'
const alreadyOpen = process.env.HOSTESS_CURRENT_SECTION === '1'
const html = `<!doctype html><html lang=ru><meta charset=utf-8><title>Мониторинг | Маяк</title>
<style>body{font:16px system-ui;margin:80px}button,td,th{padding:15px}tbody tr{cursor:pointer}</style>
<nav role=radiogroup><button type=button id=home role=radio aria-controls=content aria-checked=true>Обзор</button>
<button type=button id=traces role=radio aria-controls=content aria-checked=false>Traces</button></nav>
<main id=content role=region><h1>Обзор</h1></main><aside></aside>
<form><div role=radiogroup>
  <button type=button role=radio aria-checked=true aria-controls=content>Светлая</button>
  <button type=button role=radio aria-checked=false aria-controls=content>Тёмная</button>
</div></form>
<script>
const main=document.querySelector('main'), drawer=document.querySelector('aside')
window.actions=[]
traces.onclick=()=>{
  actions.push('Traces')
  localStorage.setItem('activePanel','Traces')
  localStorage.pane='table'
  traces.ariaChecked='true';home.ariaChecked='false'
  main.innerHTML='<h1>Traces</h1>'
  setTimeout(()=>{
    main.insertAdjacentHTML('beforeend','<table><thead><tr><th>Название</th><th>Статус</th></tr></thead><tbody><tr><td>private-row-value</td><td>ok</td></tr></tbody></table>')
    document.querySelector('tbody tr').onclick=()=>{
      actions.push('row')
      history.replaceState(null,'','?traceId=10587')
      setTimeout(()=>{
        drawer.innerHTML='<h2>Детали записи</h2><button id=more aria-expanded=false>Подробнее</button><button aria-expanded=false>Удалить</button>'
        document.querySelector('#more').onclick=e=>{
          actions.push('menu')
          e.target.ariaExpanded='true'
          drawer.insertAdjacentHTML('beforeend','<button>Время обработки</button>')
          if(!e.isTrusted) fetch('/blocked',{method:'POST'}).catch(()=>{})
        }
      },230)
    }
  },210)
}
</script>`
const panels = `<!doctype html><meta charset=utf-8><title>Examples</title>
<nav><a href="/panels" aria-current="page">Examples</a> <a href="/studio">Studio</a></nav>
<div role=tablist>
  <button role=tab aria-selected=true aria-controls=one>Python</button>
  <button role=tab aria-selected=false aria-controls=two>TypeScript</button>
</div>
<div role=tabpanel id=one><pre>private-code-one</pre></div>
<div role=tabpanel id=two hidden><pre>private-code-two</pre></div>
<script>
document.querySelector('[aria-controls=two]').onclick=()=>{
  document.querySelector('[aria-controls=one]').ariaSelected='false'
  document.querySelector('[aria-controls=two]').ariaSelected='true'
  one.hidden=true
  setTimeout(()=>two.hidden=false,250)
}
</script>`
const studio = `<!doctype html><meta charset=utf-8><title>Studio</title>
<dialog><h2>Welcome</h2><button type="button" onclick="this.closest('dialog').close()">Close</button></dialog>
<main><h1>Editor</h1><button>Preview</button></main>
<script>document.querySelector('dialog').showModal()</script>`

async function checkPanels(worker, app, origin) {
  await app.goto(origin+'/panels')
  const {first, next, dialog, behind, views} = await worker.evaluate(async url=>{
    const tab = (await chrome.tabs.query({})).find(t=>t.url===url)
    const selected = {tab:tab.id,page:'test'}
    const computer = HostessComputer(null,new Map([[tab.id,{page:'test',url}]]),
      t=>t?.url?.startsWith('http:') && !t.incognito, ()=>'test',null)
    const request = command=>computer.request({selected,command})
    const open = (from,name)=>request({op:'open',tab:from.tab,target:from.items.find(i=>i.label===name)?.target})
    try {
      const first = await request({op:'inspect',tab:0})
      const next = await open(first,'TypeScript')
      const dialog = await open(first,'Studio')
      if (!dialog.items) throw Error('Missing studio dialog: ' + dialog.reason)
      const behind = await open(dialog,'Close')
      const views = await request({op:'tabs'})
      return {first, next, dialog, behind, views}
    } finally { computer.close() }
  },app.url())
  assert.equal(first.items.find(i=>i.label==='Python').panel,'code')
  assert.equal(next.navigation,'browser')
  assert(next.items.some(i=>i.label==='TypeScript' && i.active && i.panel==='code'))
  assert(!next.items.some(i=>i.appeared))
  assert.doesNotMatch(JSON.stringify([first,next]),/private-code|aria-controls/)
  assert(dialog.items.some(i=>i.label==='Close' && i.revealsPage))
  assert(!dialog.items.some(i=>i.label==='Editor'))
  assert(behind.items.some(i=>i.label==='Editor' && i.appeared))
  assert.equal(views.tabs.length,1)
  assert.equal(await app.locator('[aria-selected=true]').innerText(),'Python')
}
async function run() {
  let writes = 0, loads = 0, attempts = 0, start = 0, launches = 0
  const server = http.createServer((req,res)=>{
    if (req.method !== 'GET') { writes++; return res.end() }
    if (req.headers.cookie !== 'fixture=member') {res.writeHead(401); return res.end('Sign in')}
    if (req.url.split('?')[0] === '/study') loads++
    res.setHeader('Content-Type','text/html;charset=utf-8')
    if (req.url === '/panels') return res.end(panels)
    if (req.url === '/studio') {
      launches++
      return res.end(studio)
    }
    res.end(html)
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  const origin = 'http://127.0.0.1:'+server.address().port
  const ext = fs.mkdtempSync(path.join(os.tmpdir(),'hostess-visit-'))
  let browser
  try {
    require('./fixture-extension.cjs')(ext)
    const file = path.join(ext,'manifest.json')
    const manifest = require(file)
    manifest.permissions.push('tabs')
    delete manifest.optional_permissions
    fs.writeFileSync(file,JSON.stringify(manifest))
    const overlay = path.join(ext,'overlay.js')
    fs.writeFileSync(overlay,fs.readFileSync(overlay,'utf8').replace("mode: 'closed'","mode: 'open'"))
    browser = await chromium.launchPersistentContext('',{executablePath:process.env.CHROME,headless:true,
      args:['--mute-audio','--disable-extensions-except='+ext,'--load-extension='+ext,'--no-first-run']})
    browser.setDefaultTimeout(6500)
    const worker = await require('./installed.cjs')(browser)
    await browser.addCookies([{name:'fixture',value:'member',url:origin}])
    const app = await browser.newPage()
    const entry = origin+'/study?density=compact&sortModel='+
      encodeURIComponent(JSON.stringify([{field:'lastUpdate',direction:'DESC'}]))
    const panel = await browser.newPage()
    // Playwright forces foreground visibility even for inactive tabs. Turn
    // off that emulation for the scratch tab so real visibility checks run.
    browser.on('page',async p=>{
      const client = await browser.newCDPSession(p)
      const background = () => client.send('Emulation.setFocusEmulationEnabled',{enabled:false}).catch(()=>{})
      p.on('framenavigated',background)
      p.on('load',background)
      await background()
    })
    panel.on('pageerror',e=>console.error(e.message))
    await panel.setViewportSize({width:370,height:630})
    if (!live) {
      await checkPanels(worker,app,origin)
      assert.equal(launches,1)
      assert.equal(writes,0)
      console.log('PASS content-only tab switch, private code hidden and modal dismissed without replay')
    }
    await app.goto(entry)
    if (alreadyOpen) {
      await app.click('#traces')
      await app.waitForSelector('tbody td')
    }
    const observations = []
    const row = 'Первая строка ⟦Название · Статус⟧'
    const labels = ['Traces',row,'Подробнее','Время обработки']
    const result = {title:'Длительность запроса',steps:labels.map((target,i)=>({
      instruction:i===1?'Откройте первую строку':target, target, event:i<3?'click':'manual',
      check:i<3?labels[i+1]:'',highlight:'outline',component:'tooltip',
    }))}
    await panel.route('http://127.0.0.1:41687/**',route=>{
      const op = new URL(route.request().url()).pathname
      if (op==='/observation') {
        const v = route.request().postDataJSON().value
        observations.push(v)
        console.log(v.navigation || v.reason,v.items?.map(i=>[i.label,!!i.visit]))
      }
      if (live) return route.continue()
      if (op==='/lesson') {
        attempts++
        start = observations.length
        assert.equal(!!route.request().postDataJSON().verifyRoute,attempts===2)
      }
      const current = observations.slice(start)
      if (op==='/result' && attempts===1 && current.length) {
        // A plausible but invented route from documentation must be retried
        // before the panel shows a lesson or starts any audio.
        return route.fulfill({json:{...result,source:'https://example.org/help',
          steps:[result.steps[0],{event:'manual',target:'Imaginary button',instruction:'Imaginary button'}]}})
      }
      if (op==='/result' && current.length<(alreadyOpen ? 3 : 4)) {
        const prev = current.at(-1)
        const selected = prev?.items?.find(i=>i.label===labels[current.length-(alreadyOpen ? 0 : 1)])
        if (!prev || selected?.target) return route.fulfill({json:{state:'waiting',computer:{
          op:prev?'open':'inspect',tab:prev?.tab||0,target:selected?.target,withPreview:true,token:crypto.randomUUID()}}})
      }
      return route.fulfill({json:({'/account':{codex:true},'/lesson':{id:'visit'},'/result':result})[op]||{}})
    })
    await panel.goto(new URL('ui/index.html',worker.url()).href)
    await app.bringToFront()
    await panel.waitForSelector('#go:enabled')
    await panel.fill('#goal','Покажи по шагам, где в деталях первой записи Traces найти «Время обработки». Сам проверь путь в браузере, без справки.')
    await panel.press('#goal','Enter')
    await panel.waitForFunction(()=>!busy,null,{timeout:live?250000:48000})
    const steps = await panel.evaluate(()=>lesson?.steps)
    assert(steps,await panel.innerText('#chat'))
    if (!live) assert.equal(attempts,2)
    assert(observations.filter(v=>v.navigation==='browser').length >= (alreadyOpen ? 2 : 3))
    if (!live) {
      const views = observations.filter(v=>v.navigation==='browser')
      assert(views.every(v=>v.screen?.kind==='layout' && /^iVBOR/.test(v.screen.png)))
      assert(observations[0].screen?.png.startsWith('iVBOR'))
    }
    assert(!/private-row-value|traceId|10587|127\.0\.0\.1|fixture=member|sortModel|lastUpdate|"layout":/.test(JSON.stringify(observations)))
    assert(!observations.some(o=>o.items?.some(i=>i.label==='Удалить' && i.target)))
    assert(!observations.some(o=>o.items?.some(i=>i.label==='Тёмная' && i.target)))
    assert.equal(writes,0)
    assert(loads>=2)
    assert.equal(await app.evaluate(()=>document.visibilityState),'visible')
    assert.deepEqual(await app.evaluate(()=>actions),alreadyOpen ? ['Traces'] : [])
    assert.deepEqual(await app.evaluate(()=>[localStorage.getItem('activePanel'),localStorage.pane ?? null]),
      alreadyOpen ? ['Traces','table'] : [null,null])
    assert.equal(app.url(),entry)
    assert.deepEqual(steps.filter(s=>s.target).map(s=>s.target),labels.slice(Number(alreadyOpen)))
    assert(steps.every(s=>!s.unverified))
    const card = app.locator('[data-hostess]')
    for(const [i,selector] of ['#traces','tbody td:first-child','#more'].slice(Number(alreadyOpen)).entries()){
      await card.locator('#progress[aria-valuenow="'+(i+1)+'"]').waitFor()
      await app.locator(selector).click()
    }
    await card.locator('#progress[aria-valuenow="'+steps.length+'"]').waitFor()
    assert.deepEqual(await app.evaluate(()=>actions),['Traces','row','menu'])
    assert.equal(await worker.evaluate(async()=> (await chrome.declarativeNetRequest.getSessionRules()).length),0)
    assert.equal(browser.pages().filter(p=>p.url().startsWith(origin+'/')).length,1)
    console.log('PASS signed-in tab, asynchronous row, nested menu, blocked POST, original tab untouched, verified lesson and cleanup')
  } finally {
    await browser?.close()
    server.close()
    fs.rmSync(ext,{recursive:true,force:true})
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})
