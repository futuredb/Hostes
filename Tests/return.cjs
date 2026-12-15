// Full browser lesson on a disposable SPA. No Kestra session or customer data.
// With HOSTESS_LIVE=1 only the request and expected targets are specified.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const live = process.env.HOSTESS_LIVE === '1'
const disconnect = live && process.env.HOSTESS_DISCONNECT === '2'
const site = `<!doctype html><html lang="en"><title>Flows | Studio</title>
  <style>body{--primary:#5820cb;font:17px system-ui;margin:3rem;color:#222}
  button,th{background:#edeafa;border:0;padding:12px 18px;border-radius:9px;font:inherit;margin:7px}
  button{cursor:pointer}button[aria-selected=true]{background:var(--primary);color:white}
  header{display:flex;justify-content:space-between}th{font-weight:600}main{margin-top:50px}</style>
  <header><div role="tablist"><button role="tab" aria-selected="true">Flows</button>
  <button role="tab" aria-selected="false">Executions</button></div>
  <button id="bell">Notifications</button></header>
  <main><section role="tabpanel"><button>Flow details</button></section>
  <section role="tabpanel" hidden><table><thead><tr><th>Flow</th><th>State</th>
  <th>Start date</th><th>Duration</th></tr></thead></table><button id="filter">Add filters</button></section></main>
  <script>window.actions = []
  for (const [i,tab] of document.querySelectorAll('[role=tab]').entries())
    tab.onclick = e => {
      actions.push(tab.textContent)
      if (e.isTrusted) setTimeout(()=>{
        for(const [j,el] of document.querySelectorAll('[role=tab]').entries()) el.ariaSelected=String(i===j)
        for(const [j,el] of document.querySelectorAll('section').entries()) el.hidden=i!==j
      },i===1?600:1500)
    }
  bell.onclick=filter.onclick=e=>actions.push(e.target.textContent)
  </script>`
async function run() {
  const server = http.createServer(async (req, res) => {
    if (!live && req.url === '/probe') {
      let body = ''
      for await (const chunk of req) body += chunk
      return res.end(JSON.stringify(await require('./fixture-probe.cjs')(JSON.parse(body), new URL(url).origin)))
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(site)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = 'http://127.0.0.1:' + server.address().port + '/studio.aspx'
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hostess-flow-'))
  let browser
  try {
    const ext = path.join(tmp, 'Extension')
    require('./fixture-extension.cjs')(ext, live ? {} : { probe: new URL(url).origin })
    const file = path.join(ext, 'manifest.json')
    const manifest = require(file)
    manifest.permissions.push('tabs')
    delete manifest.optional_permissions
    fs.writeFileSync(file, JSON.stringify(manifest))
    const overlay = path.join(ext, 'overlay.js')
    fs.writeFileSync(overlay, fs.readFileSync(overlay, 'utf8').replace("mode: 'closed'", "mode: 'open'"))
    browser = await chromium.launchPersistentContext('', {
      executablePath: process.env.CHROME,
      headless: true,
      args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext, '--no-first-run'],
    })
    browser.setDefaultTimeout(9500)
    const worker = await require('./installed.cjs')(browser)
    if (disconnect) {
      await worker.evaluate(() => {
        globalThis.breaks = 0
        globalThis.delivered = []
        chrome.runtime.onConnect.addListener(port => {
          if (port.name === 'hostess-computer' && ++globalThis.breaks <= 2) port.disconnect()
        })
        chrome.runtime.onMessage.addListener(msg => {
          if (msg.kind === 'computer' && msg.command) globalThis.delivered.push(msg.command.op)
        })
      })
    }
    const page = await browser.newPage()
    await page.goto(url)
    const panel = await browser.newPage()
    const targets = [
      'Executions',
      'Flow · State · Start date · Duration ⟦Столбцы⟧',
      'Add filters',
      'Flows',
      'Notifications',
    ]
    const observations = []
    await panel.route('http://127.0.0.1:41687/**', (r) => {
      const api = new URL(r.request().url()).pathname
      if (api === '/observation') observations.push(r.request().postDataJSON().value)
      if (live) return r.continue()
      // A walkthrough requires evidence for both sections. Ask the real
      // worker to inspect and visit them before returning the scripted plan.
      if (api === '/result' && observations.length < 2) {
        const target = observations[0]?.items.find(item => item.label === 'Executions')?.target
        if (observations.length) assert(target, 'missing section handle')
        return r.fulfill({json:{state:'waiting',computer:{
          op:observations.length ? 'open' : 'inspect', tab:0, target, token:crypto.randomUUID(),
        }}})
      }
      const json = {
        '/account': { codex: true },
        '/lesson': { id: 'lesson' },
        '/result': {
          title: 'Studio',
          steps: targets.map((target, i) => ({
            target,
            instruction: target.split(' ⟦')[0],
            event: i === 0 || i === 3 ? 'click' : 'manual',
            check: i === 0 ? 'Add filters' : i === 3 ? 'Flow details' : '',
          })),
        },
      }[api]
      return r.fulfill({ json: json || {} })
    })
    await panel.goto('chrome-extension://' + new URL(worker.url()).host + '/ui/index.html')
    await page.bringToFront()
    await panel.waitForSelector('#go:enabled')
    await panel.fill(
      '#goal',
      'Без справки проведи меня из Flows в Executions. Объясни по заголовкам, как читать историю запусков. Отдельно покажи, где Add filters, затем верни меня в Flows и покажи там Notifications. Не открывай фильтры и уведомления. Проверь интерфейс сам до объяснения.',
    )
    await panel.press('#goal', 'Enter')
    await panel.waitForFunction(() => !busy, null, { timeout: live ? 185000 : 25000 })
    if (disconnect) {
      const detail = await worker.evaluate(() => ({
        disconnected: globalThis.breaks,
        commands: globalThis.delivered,
      }))
      console.log(detail)
      assert.equal(detail.disconnected, 2)
      assert.equal(detail.commands[0], 'inspect')
      assert(detail.commands.includes('open'))
      assert.doesNotMatch(await panel.innerText('#chat'), /связь с расширением прервалась/i)
    }
    const plan = await panel.evaluate(() =>
      lesson?.steps.map((s) => [s.target, s.event, s.check, s.instruction, s.why]),
    )
    console.log(
      'Study',
      observations.map((o) => o.navigation || o.reason),
      'Steps',
      plan,
    )
    assert.deepEqual(
      plan?.map((s) => s[0]),
      targets,
    )
    if (live) {
      assert(
        observations.some(
          (o) => o.navigation === 'isolated' && o.items?.some((c) => c.label === 'Add filters'),
        ),
      )
      assert.match(plan[1][4], /состояни|статус/i)
    }
    assert.deepEqual(await page.evaluate(() => actions), [])
    const root = page.locator('[data-hostess]')
    const ring = root.locator('#outline')
    const next = root.locator('#next')
    async function snapshot(name) {
      if (!live || !process.env.HOSTESS_FRAMES) return
      await page.screenshot({ path: path.join(process.env.HOSTESS_FRAMES, 'studio-' + name + '.png') })
    }
    const match = async (selector, action) => {
      const expected = await page.locator(selector).boundingBox()
      await page.waitForFunction(
        ({ expected, action }) => {
          const outline = document.querySelector('[data-hostess]')?.shadowRoot.querySelector('#outline')
          if (!outline || outline.hidden) return false
          const box = outline.getBoundingClientRect()
          return (
            outline.hasAttribute('data-click') === action &&
            Math.abs(box.x - expected.x) < 13 &&
            Math.abs(box.y - expected.y) < 13 &&
            Math.abs(box.width - expected.width) < 24
          )
        },
        { expected, action },
      )
      assert.equal(
        await ring.evaluate((el) => getComputedStyle(el, '::after').borderTopColor),
        action ? 'rgb(88, 32, 203)' : 'rgb(0, 0, 0)',
      )
    }
    await match('[role=tab]:last-child', true)
    await snapshot('executions')
    await page.locator('[role=tab]:last-child').click()
    await page.waitForSelector('thead tr')
    await match('thead tr', false)
    await snapshot('columns')
    await next.click()
    await match('#filter', false)
    await snapshot('filters')
    await next.click()
    await match('[role=tab]:first-child', true)
    await snapshot('return')
    await page.locator('[role=tab]:first-child').click()
    await page.waitForTimeout(350)
    assert.equal(await page.locator('[aria-selected=true]').innerText(), 'Executions')
    await snapshot('waiting')
    assert(!(await ring.isVisible()), 'persistent bell highlighted before Flows became active')
    await page.locator('[role=tab]:first-child[aria-selected=true]').waitFor()
    await match('#bell', false)
    await snapshot('notifications')
    await next.click()
    await root.locator('#again').waitFor()
    await snapshot('complete')
    assert.deepEqual(await page.evaluate(() => actions), ['Executions', 'Flows'])
    console.log(
      'PASS five steps, table, filters, explicit delayed return to Flows before shared Notifications, two real user gestures only',
    )
  } finally {
    await browser?.close()
    server.close()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
