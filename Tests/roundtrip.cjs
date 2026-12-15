// Multi-page lesson. Both profile-specific links and a real HTTP redirect
// are needed to reproduce the return after document replacement.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const probe = require('./fixture-probe.cjs')
const live = process.env.HOSTESS_LIVE === '1'

async function test() {
  const hits = []
  const server = http.createServer((req, res) => {
    const member = req.headers.cookie === 'member=yes'
    if (req.url !== '/favicon.ico') hits.push([req.url, member])
    if (req.url === '/docs') {
      res.writeHead(302, { Location: '/guide' })
      return res.end()
    }
    const home = req.url === '/flows'
    if (!home && req.url !== '/guide') return res.writeHead(404).end()
    const title = home ? 'Flows' : 'Guide'
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(`<!doctype html><title>${title} | Studio</title>
      <style>body{--primary:#5820cb;font:20px system-ui;margin:80px}a,button{margin:16px;padding:10px;font:inherit}</style>
      ${member ? `<nav><a href="/flows" ${home ? 'aria-current="page"' : ''}>Flows</a>
         <a href="/docs">Guide</a></nav>` : ''}
      ${home ? '<h1>Flows</h1>' : `<section id="view"></section><script>
        const root = document.getElementById('view').attachShadow({mode:'open'})
        setTimeout(() => {root.innerHTML='<div role="heading" aria-level="1">Guide</div>'}, 350)
      </script>`}<button>Execute</button>
      ${home ? '<button>Notifications</button>' : `<script>
        for(let i = 0; i < 64; i++){
          const cell = document.body.appendChild(document.createElement('x-cell'))
          cell.attachShadow({mode:'open'}).innerHTML = '<span>·</span>'
        }
        const end = document.body.appendChild(document.createElement('x-action'))
        end.style.display = 'contents'
        const action = end.attachShadow({mode:'open'})
        setTimeout(() => { action.innerHTML = '<button>Color palette</button>' }, 2200)
      </script>`}`)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hostess-roundtrip-'))
  let browser
  try {
    const ext = path.join(tmp, 'Extension')
    require('./fixture-extension.cjs')(ext)
    const overlay = path.join(ext, 'overlay.js')
    fs.writeFileSync(overlay, fs.readFileSync(overlay, 'utf8').replace("mode: 'closed'", "mode: 'open'"))
    browser = await chromium.launchPersistentContext('', {
      executablePath: process.env.CHROME, headless: true,
      args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext, '--no-first-run'],
    })
    browser.setDefaultTimeout(9000)
    const worker = await require('./installed.cjs')(browser)
    await browser.addCookies([{name:'member', value:'yes', url:origin}])
    const page = await browser.newPage()
    await page.goto(origin + '/flows')
    const panel = await browser.newPage()
    const seen = []
    await panel.route('http://127.0.0.1:41687/**', r => {
      const api = new URL(r.request().url()).pathname
      if (api === '/observation') seen.push(r.request().postDataJSON().value)
      return live ? r.continue() : r.fulfill({json:api === '/account' ? {codex:true} : {}})
    })
    await panel.goto('chrome-extension://' + new URL(worker.url()).host + '/ui/index.html')
    await page.bringToFront()
    await panel.waitForSelector('#go:enabled')
    if (live) {
      await panel.fill('#goal', 'Без поиска в справке проведи меня из Flows в Guide, покажи там Color palette, затем верни меня в Flows и покажи Notifications. Обе кнопки оставь закрытыми. Сначала сам проверь путь в обе стороны.')
      await panel.press('#goal', 'Enter')
      await panel.waitForFunction(() => !busy, null, { timeout: 180000 })
      const steps = await panel.evaluate(() => lesson?.steps.map(s => [s.target,s.event,s.instruction,s.check,s.returnLink]))
      console.log('Study', seen.map(o => [o.navigation || o.reason, o.returnVerified]), 'Lesson', steps)
      assert(seen.some(o => o.returnVerified))
      assert(seen.every(o => !o.destination && !JSON.stringify(o).includes(origin)))
      assert.deepEqual(steps.map(s => s[0]), ['Guide','Color palette','Flows','Notifications'])
      assert.equal(steps[2][4], true)
    } else {
      const view = url => probe({url:origin + url, width:1200, height:760, steps:[]}, origin)
      const guide = await view('/docs')
      const home = await view('/flows')
      const result = await panel.evaluate(async ({guide, home}) => {
        const t = (await hostessPanel.local('tabs', {})).tabs.find(tab => tab.title === 'Flows | Studio')
        const evidence = HostessEvidence()
        evidence.add({op:'inspect', tab:0}, {tab:0, items:[
          {role:'a',label:'Flows',active:true,returnLink:true,target:'back'},
          {role:'a',label:'Guide',target:'go'}, {role:'button',label:'Notifications'}, {role:'button',label:'Execute'},
        ]})
        evidence.add({op:'open', tab:0, target:'go'}, {tab:32, navigation:'isolated', items:guide.controls,
          destination:guide.destination})
        evidence.add({op:'open', tab:0, target:'back'}, {tab:33, navigation:'isolated', items:home.controls,
          returnVerified:home.controls.some(c => c.role === 'h1' && c.label === 'Flows')})
        const steps = ['Guide','Color palette','Flows','Notifications'].map((target, i) => ({
          target, instruction:target, event:i % 2 ? 'manual' : 'click',
          check:i % 2 ? '' : 'Execute',
        }))
        const lesson = evidence.check({title:'Studio',steps})
        lesson.steps = lesson.steps.map(HostessSteps.normalize)
        if (!lesson.steps[2].returnLink || !lesson.steps[0].destination) throw Error('Missing evidence')
        if (![0,2].every(i => lesson.steps[i].checkHeading)) throw Error('Ambiguous check')
        return hostessPanel.local('present', {tab:t.id, page:t.page, lesson})
      }, {guide,home})
      assert(result.started)
    }
    assert.deepEqual(hits.filter(h => h[1]), [['/flows',true]])
    for (const url of ['/flows','/docs','/guide']) assert(hits.some(h => h[0] === url && !h[1]), url)
    const root = page.locator('[data-hostess]')
    const ring = root.locator('#outline')
    const next = root.locator('#next')
    const check = async (selector, click, name) => {
      await page.waitForFunction(({selector,click}) => {
        const el = document.querySelector('[data-hostess]')?.shadowRoot.querySelector('#outline')
        const host = document.querySelector(selector)
        const expected = (host?.shadowRoot?.querySelector('button') || host)?.getBoundingClientRect()
        return el && !el.hidden && expected && el.hasAttribute('data-click') === click &&
          Math.abs(expected.left - el.getBoundingClientRect().left) < 14 &&
          Math.abs(expected.top - el.getBoundingClientRect().top) < 14
      }, {selector,click})
      assert.equal(await ring.evaluate(el => getComputedStyle(el,'::after').borderTopColor),
        click ? 'rgb(88, 32, 203)' : 'rgb(0, 0, 0)')
      if (live && process.env.HOSTESS_FRAMES)
        await page.screenshot({path:path.join(process.env.HOSTESS_FRAMES,'roundtrip-' + name + '.png')})
    }
    await check('a[href="/docs"]',true,'guide')
    await page.locator('a[href="/docs"]').click()
    await page.waitForURL(origin + '/guide')
    await check('x-action',false,'palette')
    await next.click()
    await check('a[href="/flows"]',true,'return')
    const back = page.locator('nav a').first()
    await back.evaluate(el => el.href = '/other/flows')
    await ring.waitFor({state:'hidden'})
    await back.evaluate(el => el.href = '/flows')
    await ring.waitFor({state:'visible'})
    await back.click()
    await page.waitForURL(origin + '/flows')
    await check('button:last-of-type',false,'bell')
    await next.click()
    await root.locator('#again').waitFor()
    assert.deepEqual(hits.filter(h => h[1]).map(h => h[0]), ['/flows','/docs','/guide','/flows'])
    console.log('PASS two document swaps, redirect, shadow heading, late button in component 66, private sidebar, rejected namesake, four steps', hits)
  } finally {
    await browser?.close()
    server.close()
    fs.rmSync(tmp, {recursive:true, force:true})
  }
}
test().catch(e => { console.error(e); process.exitCode = 1 })
