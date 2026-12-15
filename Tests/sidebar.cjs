// Reproduce a signed-in navigation rail absent in the guest copy. Uses only
// a disposable browser, a fake member cookie and read-only test pages.
const { chromium } = require('playwright-core')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')
const assert = require('node:assert/strict')
const probe = require('./fixture-probe.cjs')
const live = process.env.HOSTESS_LIVE === '1'
const spa = process.env.HOSTESS_SPA === '1'
const mixed = process.env.HOSTESS_MIXED === '1'
const restart = process.env.HOSTESS_RESTART === '1'
const endpoint = 'http://127.0.0.1:' + (process.env.HOSTESS_PORT || 41687)
const steps = [
  { event:'manual', component:'context', instruction:'Разберитесь, из чего состоит автоматизация',
    challenge:'relationship', visual:'vector', imageBrief:'Этапы обработки отчёта',
    drawing:['Inputs','Tasks','Outputs'].map((text,i) =>
      ({shape:'box',points:[12+i*92,38,80,40],tone:'primary',text,motion:'still'})),
    why:'В ежедневном отчёте процесс получает данные, обрабатывает их и отправляет результат.',
    details:'Inputs задают дату отчёта. Tasks получают и обрабатывают данные. Outputs передают результат дальше.' },
  { event:'click', target:'Executions', instruction:'Откройте Executions' },
  { event:'manual', target:'Id · State · Duration ⟦Столбцы⟧', instruction:'Посмотрите, как устроена история запусков',
    why:'У каждого запуска есть идентификатор, состояние и продолжительность.' },
  { event:'click', target:'Flows', instruction:'Вернитесь в раздел Flows' },
  { event:'click', target:'Logs', instruction:'Откройте Logs' },
  { event:'manual', target:'Level', instruction:'Найдите уровень сообщения' },
  { event:'click', target:'Flows', instruction:'Вернитесь в раздел Flows' },
  { event:'manual', target:'Notifications', instruction:'Здесь находятся уведомления' },
]
const routes = ['/flows','/executions','/logs']
const names = ['Flows','Executions','Logs']
const visits = []
const service = http.createServer(async (req, res) => {
  if (!live && req.url === '/probe') {
    let body = ''
    for await (const chunk of req) body += chunk
    return res.end(JSON.stringify(await probe(JSON.parse(body), origin)))
  }
  if (mixed && req.url === '/notes')
    return res.end('<!doctype html><title>Notes | Studio</title><button>Calendar</button>')
  const at = routes.indexOf(req.url)
  if (at === -1 || req.method !== 'GET') return res.writeHead(404).end()
  const member = req.headers.cookie === 'member=yes'
  if (member) visits.push(req.url)
  const links = routes.map((href,i) =>
    '<a href="'+href+'" '+ (i===at ? 'aria-current="page"' : '')+'>'+names[i]+'</a>').join('')
  res.setHeader('Content-Type','text/html; charset=utf-8')
  res.end(`<!doctype html><html><title>${names[at]} | Studio</title><style>
    body{--primary:#703bee;margin:0;background:#161920;color:#f7f7fa;font:16px system-ui}
    h1{font:600 19px system-ui}aside{position:absolute;left:0;top:0;width:205px;height:100vh;background:#20222e;padding:64px 15px;box-sizing:border-box}
    aside a{display:block;color:white;text-decoration:none;padding:10px 12px;margin:4px;border-radius:9px}
    [aria-current]{background:#323449}main{margin:64px 0 0 238px}table{margin-top:205px;width:92%;border-collapse:collapse}
    th,button{background:#262a36;padding:13px 18px;text-align:left;color:#fafbfe;border:0;border-radius:6px;font:500 15px system-ui}
    </style>${member?'<aside>'+links+'</aside>':''}
    <main><h1>${names[at]}</h1>${at===0?'<button>Notifications</button>':
      at===1?'<button>Filter</button><table><thead><tr><th>Id</th><th>State</th><th>Duration</th></tr></thead></table>':
      '<button>Level</button>'}</main>
      ${spa && member && at === 1 ? `<script>
        document.querySelector('a[href="/logs"]').onclick = e => {
          e.preventDefault()
          setTimeout(() => {
            document.title = 'Logs | Studio'
            history.pushState(null,'','/logs')
            document.querySelector('a[aria-current]').removeAttribute('aria-current')
            e.target.setAttribute('aria-current','page')
            document.querySelector('main').innerHTML = '<h1>Logs</h1><button>Level</button>'
            setTimeout(() => history.replaceState(null,'','/logs?filters[timeRange][EQUALS]=PT24H&filters[level][GREATER_THAN_OR_EQUAL_TO]=INFO'), 160)
          }, 120)
        }
      </script>` : ''}`)
})
let origin
async function test() {
  await new Promise(resolve => service.listen(0,'127.0.0.1',resolve))
  origin = 'http://127.0.0.1:' + service.address().port
  const ext = fs.mkdtempSync(path.join(os.tmpdir(),'hostess-sidebar-'))
  let browser
  try {
    require('./fixture-extension.cjs')(ext, { endpoint, probe: live ? endpoint : origin })
    const manifest = require(path.join(ext,'manifest.json'))
    manifest.permissions.push('tabs')
    delete manifest.optional_permissions
    fs.writeFileSync(path.join(ext,'manifest.json'),JSON.stringify(manifest))
    const overlay = path.join(ext,'overlay.js')
    fs.writeFileSync(overlay,fs.readFileSync(overlay,'utf8').replace("mode: 'closed'", "mode: 'open'"))
    // Exercise the guest-only fallback, even on a browser supporting
    // signed-in study tabs (covered by visit.cjs).
    fs.appendFileSync(path.join(ext,'worker.js'), '\nglobalThis.HostessVisit = undefined\n')
    browser = await chromium.launchPersistentContext('', {
      executablePath:process.env.CHROME, headless:true, colorScheme:'dark',
      args:['--disable-extensions-except='+ext,'--load-extension='+ext,'--no-first-run'],
    })
    browser.setDefaultTimeout(11000)
    const worker = await require('./installed.cjs')(browser)
    await browser.addCookies([{url:origin,name:'member',value:'yes'}])
    const page = await browser.newPage()
    await page.setViewportSize({width:1030,height:715})
    await page.goto(origin+'/flows')
    const notes = mixed && await browser.newPage()
    if (mixed) await notes.goto(origin+'/notes')
    const panel = await browser.newPage()
    await panel.setViewportSize({width:375,height:670})
    const seen = []
    let requests = 0
    await panel.route(endpoint+'/**',r=>{
      const api = new URL(r.request().url()).pathname
      if(api==='/lesson') requests++
      if(api==='/observation') seen.push(r.request().postDataJSON().value)
      if(live) return r.continue()
      if(api==='/result' && seen.length<4) {
        const target = seen[0]?.items?.find(item=>item.label===names[seen.length%3] && item.target)?.target
        return r.fulfill({json:{state:'waiting',computer:{
          op:seen.length?'open':'inspect',tab:0,target,token:crypto.randomUUID(),
        }}})
      }
      if (mixed && api === '/result') {
        const other = seen[4]?.tabs?.find(t=>t.title==='Notes | Studio')?.tab
        if (seen.length<6) return r.fulfill({json:{state:'waiting',computer:{
          op:seen.length===4?'tabs':'inspect',tab:other||0,token:crypto.randomUUID(),
        }}})
        assert(other>0)
        steps.splice(6,0,{event:'manual',target:'Calendar',instruction:'Посмотрите на календарь',browserTab:other},
          {event:'manual',target:'Level',instruction:'Вернитесь к уровню события'})
      }
      return r.fulfill({json:{
        '/lesson':{id:'tour'},'/account':{codex:true},'/result':{title:'Знакомство со Studio',steps},
      }[api]||{}})
    })
    await panel.goto('chrome-extension://'+new URL(worker.url()).host+'/ui/index.html')
    await page.bringToFront()
    await panel.waitForSelector('#go:enabled')
    await panel.fill('#goal','Без справки проведи меня по разделам Studio. Сначала объясни на примере смысл автоматизации в Flows, затем покажи Executions, в Logs покажи Level, а в конце покажи Notifications в разделе Flows. Все разделы проверь самостоятельно. Кнопки Level и Notifications не нажимай.')
    await panel.press('#goal','Enter')
    await panel.waitForFunction(()=>!busy,null,{timeout:live?240000:85000})
    const plan = await panel.evaluate(()=>lesson?.steps.map(s=>[s.target,s.event,s.via,!!s.routeKey,s.unverified]))
    assert(!JSON.stringify(seen).includes('localAnchor'))
    assert(plan,await panel.innerText('#chat'))
    console.log('plan',plan)
    assert(!JSON.stringify(seen).includes('localSibling'))
    assert.deepEqual(visits,['/flows'])
    const card = page.locator('[data-hostess]')
    const next = card.locator('#next')
    const ring = card.locator('#outline:visible')
    const shot = async (p,name) => {
      if(process.env.WO) await p.screenshot({path:path.join(process.env.WO,name+'.png')})
    }
    if(live) {
      assert.deepEqual(plan.filter(s=>s[1]==='click').map(s=>s[0]),['Executions','Logs','Flows'])
      assert(seen.filter(v=>v.navigation==='isolated').length>=2)
      for (const [i,[label,action]] of plan.entries()) {
        await panel.waitForFunction(i=>index===i, i)
        if(label) await ring.waitFor()
        if (process.env.WO) {
          await page.waitForTimeout(230)
          await shot(page, 'live-route-' + (i + 1))
        }
        if (action==='click') {
          await card.locator('#outline[data-click]:visible').waitFor()
          await page.getByRole('link',{name:label,exact:true}).click()
          await page.waitForURL(origin+routes[names.indexOf(label)])
        } else {
          assert.equal(action,'manual')
          await next.click()
        }
      }
      await panel.waitForFunction(()=>index===lesson.steps.length)
      assert.equal(requests,1)
      assert.deepEqual(visits,['/flows','/executions','/logs','/flows'])
      console.log('PASS real planner and playback connected guest sections without a repeated return')
      const finished = await panel.evaluate(()=>destination.run)
      await card.locator('#again').click()
      await panel.waitForFunction(old=>destination?.live && destination.run!==old && index===0,finished)
      const firstLink = plan.findIndex(s=>s[1]==='click')
      for (let i=0; i<firstLink; i++) await next.click()
      await card.locator('#outline[data-click]:visible').waitFor()
      await page.getByRole('link',{name:'Executions',exact:true}).click()
      await page.waitForURL(origin+'/executions')
      await ring.waitFor()
      await panel.waitForFunction(step=>index===step,firstLink+1)
      assert.equal(requests,1)
      assert.equal(await panel.locator('#chat .lesson-card').count(),1)
      console.log('PASS real plan replay crossed a document boundary without replanning')
      return
    }
    assert.deepEqual(plan.map(s=>s[0]),['Flows','Executions',steps[2].target,'Logs','Level',
      ...(mixed?['Calendar','Level']:[]),'Flows','Notifications'])
    assert.equal(plan[3][3],true)
    assert(!plan.some(step => step[4]), 'Every stop must be verified before playback')
    await ring.waitFor()
    await card.locator('#image svg').first().waitFor()
    await card.locator('summary svg').click()
    await card.locator('details[open]').waitFor()
    assert.equal(await card.locator('summary').evaluate(el=>getComputedStyle(el).listStyleType),'none')
    // Dot and the tooltip cast one shadow from their shared surface.
    assert.equal(await card.locator('dialog').evaluate(el=>getComputedStyle(el).boxShadow),'none')
    assert.match(await card.locator('#lessonSurface').evaluate(el=>getComputedStyle(el).filter),/drop-shadow.*drop-shadow/)
    await shot(page,'orientation')
    await next.click()
    await page.getByRole('link',{name:'Executions'}).click()
    await page.waitForURL(origin+'/executions')
    await ring.waitFor()
    assert.equal(await card.locator('#why').textContent(),steps[2].why)
    await shot(page,'history')
    await next.click()
    await card.locator('#outline[data-click]:visible').waitFor()
    const at = async (label) => {
      const expected = await page.getByRole('link',{name:label}).boundingBox()
      await page.waitForFunction(y => Math.abs(document.querySelector('[data-hostess]')?.shadowRoot
        .querySelector('#outline').getBoundingClientRect().y - y+5)<1,expected.y)
    }
    await at('Logs')
    await shot(page,'direct')
    const logsLink=page.getByRole('link',{name:'Logs'})
    await logsLink.evaluate(a=>a.href='/other')
    await at('Flows')
    await logsLink.evaluate(a=>a.href='/logs')
    await at('Logs')
    await logsLink.click()
    await page.waitForURL(url=>url.pathname==='/logs' && (!spa || url.search.includes('INFO')))
    await ring.waitFor()
    await panel.waitForFunction(()=>index===4 && pinned.page===destination.page && pinned.title.startsWith('Logs'))
    await card.locator('#quit').click()
    await panel.waitForSelector('[data-state=paused]')
    await card.waitFor({state:'detached'})
    if (process.env.WO) await panel.waitForTimeout(1200)
    const tile = panel.locator('#chat .lesson-card')
    assert.equal(await tile.locator('.lesson-meta').innerText(), mixed ? '9 шагов' : '7 шагов')
    assert.deepEqual(await tile.locator('button:visible').allInnerTexts(), ['Начать сначала', 'Продолжить'])
    assert.doesNotMatch(await tile.innerText(), /127\.0\.0\.1|Шаг \d+ из/)
    assert.equal(await panel.locator('#chat #tutor, #chat [role=progressbar]').count(), 0)
    await shot(panel,'paused-dark')
    if (process.env.WO) await tile.screenshot({path:path.join(process.env.WO,'tile-dark.png')})
    for (const width of [280, 300, 320, 560, 375]) {
      await panel.setViewportSize({width, height:670})
      assert(await tile.evaluate(el => {
        const [first, second] = [...el.querySelectorAll('button')].map(b => b.getBoundingClientRect())
        const {left, right} = el.querySelector('.lesson-head').getBoundingClientRect()
        return first.left === left && second.right === right && second.left - first.right === 4 &&
          Math.abs(first.width - second.width) < 1 && first.top === second.top &&
          first.height === second.height && el.scrollWidth === el.clientWidth
      }), 'buttons must evenly share the full row within the card at ' + width)
    }
    if (restart) {
      const home = page.getByRole('link',{name:'Flows'})
      await home.evaluate(a=>a.href='/other')
      await panel.getByText('Начать сначала',{exact:true}).click()
      await panel.waitForFunction(()=>index===0 && destination?.live)
      await card.locator('h2').waitFor()
      assert.match(await card.locator('h2').innerText(),/Вернитесь.*Flows/)
      assert(!await ring.count())
      await home.evaluate(a=>a.href='/flows')
      await card.locator('#outline[data-click]:visible').waitFor()
      await at('Flows')
      await shot(page,'restart')
      await home.click()
      await page.waitForURL(origin+'/flows')
      await ring.waitFor()
      await card.locator('#image svg').first().waitFor()
      assert.equal(await card.locator('h2').innerText(),steps[0].instruction)
      assert.equal(await panel.evaluate(()=>index),0)
      assert.equal(requests,1)
      console.log('PASS restart from Logs, reject changed link, verified Flows before step one')
      return
    }
    await panel.getByText('Продолжить',{exact:true}).click()
    await panel.waitForFunction(()=>index===4 && destination?.live)
    await ring.waitFor()
    await next.click()
    if (mixed) {
      await panel.waitForSelector('#showTab:not([hidden])')
      assert.match(await panel.getAttribute('#showTab','title'),/Notes/)
      await panel.click('#showTab')
      await notes.locator('[data-hostess] #outline:visible').waitFor()
      await notes.locator('[data-hostess] #next').click()
      await panel.waitForSelector('#showTab:not([hidden])')
      assert.match(await panel.getAttribute('#showTab','title'),/Logs/)
      await panel.click('#showTab')
      await ring.waitFor()
      await panel.waitForFunction(()=>index===6 && destination.live)
      await next.click()
      console.log('PASS document change, pause, resume, another tab and return to verified document')
    }
    await at('Flows')
    await page.getByRole('link',{name:'Flows'}).click()
    await page.waitForURL(origin+'/flows')
    await ring.waitFor()
    await next.click()
    await panel.waitForFunction(()=>index===lesson.steps.length)
    assert.equal(requests,1)
    assert.deepEqual(visits,spa ? ['/flows','/executions','/flows'] : ['/flows','/executions','/logs','/flows'])
    console.log('PASS explanation, diagram, details, live header, direct link with changed href refused, resume, necessary return')
    const oldRun = await panel.evaluate(()=>destination.run)
    if (spa) {
      await panel.getByText('Начать сначала',{exact:true}).click()
    } else {
      await card.locator('#again').click()
    }
    await panel.waitForFunction(()=>index===0 && destination?.live && !destination.presenting)
    await ring.waitFor()
    await next.click()
    await page.getByRole('link',{name:'Executions'}).click()
    await page.waitForURL(origin+'/executions')
    await ring.waitFor()
    assert.equal(await card.locator('#why').textContent(),steps[2].why)
    assert.notEqual(await panel.evaluate(()=>destination.run),oldRun)
    assert.equal(await panel.locator('#chat .lesson-card').count(),1)
    assert.equal(requests,1)
    console.log('PASS repeat from '+(spa?'panel':'overlay')+' after completion, new run survives document navigation')
  } finally {
    await browser?.close()
    fs.rmSync(ext,{recursive:true,force:true})
  }
}
test().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>service.close())
