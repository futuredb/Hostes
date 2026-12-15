// Two origins on the same host, a real extension worker and a throwaway profile.
// HOSTESS_LIVE=1 replaces the scripted planner with the running local Codex bridge.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const http = require('node:http')
const path = require('node:path')
const live = process.env.HOSTESS_LIVE === '1'
const listen = (server) =>
  new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve('http://127.0.0.1:' + server.address().port)),
  )

async function run() {
  const child = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(`<!doctype html><style>body{margin:40px;background:#fafaff}button{font:18px system-ui;padding:14px 26px}</style>
      <button id="palette">${req.url === '/inner' ? 'Palette' : 'Excluded'}</button>
      <form><button>Do not expose</button><input value="sample"></form>`)
  })
  const host = await listen(child)
  const parent = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(`<!doctype html><title>Studio</title><style>body{font:17px system-ui;margin:50px}iframe{width:550px;height:200px}
      th,td{padding:16px 27px;text-align:left}thead{background:#f5f5f5}</style>
      <h1>Studio</h1>
      <iframe src="${host}/inner"></iframe>
      <iframe sandbox src="${host}/sandbox"></iframe>
      <iframe hidden src="${host}/hidden" style="display:none"></iframe>
      <iframe src="${host}/auth?code=redacted"></iframe>
      <table><thead><tr><th>Flow</th><th>State <button aria-label="Sort by State"></button></th>
      <th>Start date</th><th>Duration</th></tr></thead>
      <tbody><tr><th scope="row">Private detail</th><td>private row</td></tr></tbody></table>`)
  })
  const url = await listen(parent)
  if (process.argv.includes('--serve')) return console.log(url)
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hostess-embed-'))
  let browser
  try {
    const ext = path.join(tmp, 'Extension')
    require('./fixture-extension.cjs')(ext)
    const file = path.join(ext, 'manifest.json')
    const manifest = require(file)
    manifest.permissions.push('tabs')
    delete manifest.optional_permissions
    fs.writeFileSync(file, JSON.stringify(manifest))
    // Expose only the isolated test copy's shadow root for geometry assertions.
    const overlay = path.join(ext, 'overlay.js')
    fs.writeFileSync(overlay, fs.readFileSync(overlay, 'utf8').replace("mode: 'closed'", "mode: 'open'"))
    browser = await chromium.launchPersistentContext('', {
      executablePath: process.env.CHROME,
      headless: true,
      args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext, '--no-first-run'],
    })
    const worker = await require('./installed.cjs')(browser)
    const page = await browser.newPage()
    await page.goto(url)
    const panel = await browser.newPage()
    const label = 'Palette ⟦Панель 1⟧'
    const headings = 'Flow · State · Start date · Duration ⟦Столбцы⟧'
    let observation
    await panel.route('http://127.0.0.1:41687/**', (route) => {
      const api = new URL(route.request().url()).pathname
      if (api === '/observation') observation = route.request().postDataJSON().value
      if (live) return route.continue()
      const json = {
        '/account': { codex: true },
        '/lesson': { id: 'embedded' },
        '/result': observation
          ? {
              title: 'Studio',
              steps: [label, headings].map((target) => ({
                target,
                event: 'manual',
                instruction: 'Обратите внимание',
                highlight: 'outline',
              })),
            }
          : { state: 'waiting', computer: { op: 'inspect', tab: 0, token: 'test' } },
      }[api]
      return route.fulfill({ json: json || {} })
    })
    await panel.goto('chrome-extension://' + new URL(worker.url()).host + '/ui/index.html')
    await page.bringToFront()
    await panel.waitForSelector('#go:enabled')
    await panel.fill(
      '#goal',
      'Без справки покажи, где кнопка Palette во встроенном редакторе, затем объясни по заголовкам, как читать таблицу запусков. Ничего не нажимай.',
    )
    await panel.press('#goal', 'Enter')
    await panel.waitForFunction(() => !busy, null, { timeout: live ? 180000 : 15000 })
    console.log(
      'Observed',
      observation?.items?.map((c) => c.label),
      await panel.evaluate(() => lesson?.steps.map((s) => [s.target, s.instruction, s.why])),
    )
    assert(observation?.items?.find((c) => c.label === label && c.embedded && !c.target))
    assert(observation.items.some((c) => c.label === headings && !c.target))
    assert.doesNotMatch(
      JSON.stringify(observation),
      /localFrame|document|127\.0|private|excluded|do not expose/i,
    )
    const ring = page.locator('[data-hostess] #outline')
    async function check(el) {
      await ring.waitFor({ state: 'visible', timeout: 6000 })
      const b = await el.boundingBox()
      await page.waitForFunction(
        (expected) => {
          const r = document
            .querySelector('[data-hostess]')
            ?.shadowRoot?.querySelector('#outline')
            ?.getBoundingClientRect()
          return (
            r &&
            Math.abs(r.x - expected.x) < 15 &&
            Math.abs(r.y - expected.y) < 15 &&
            Math.abs(r.width - expected.width) < 29
          )
        },
        b,
        { timeout: 3300 },
      )
      assert.equal(await ring.getAttribute('data-click'), null)
    }
    const palette = page.frameLocator('iframe').first().locator('#palette')
    await check(palette)
    const handle = await page.locator('[data-hostess] dialog #progress').boundingBox()
    await page.mouse.move(handle.x + 8, handle.y + handle.height / 2)
    await page.mouse.down()
    await page.mouse.move(760, 440, { steps: 5 })
    await page.mouse.up()
    const tip = page.locator('[data-hostess] dialog #tip')
    const arrow = page.locator('[data-hostess] #arrow')
    const pin = await arrow.boundingBox(), before = await tip.boundingBox()
    await palette.evaluate((el) => (el.style.marginLeft = '65px'))
    await check(palette)
    assert.ok(Math.abs((await arrow.boundingBox()).x - pin.x - 65) < 1)
    assert.deepEqual(await tip.boundingBox(), before)
    await page
      .locator('iframe')
      .first()
      .evaluate((el) => (el.src = el.src))
    await ring.waitFor({ state: 'hidden', timeout: 2300 })
    assert.ok(await tip.isHidden())
    assert.ok(await arrow.isHidden())
    await page.waitForTimeout(780)
    assert(!(await ring.isVisible()))
    await page.locator('[data-hostess] #next').click()
    await check(page.locator('thead tr'))
    await page.locator('[data-hostess] #next').click()
    await page.locator('[data-hostess] #again').waitFor({ state: 'visible' })
    console.log(
      'PASS direct cross-port embed, label-only read, sandbox, form and hidden exclusions, moved target, stale document rejection and table header outline',
    )
  } finally {
    await browser?.close()
    fs.rmSync(tmp, { recursive: true, force: true })
    parent.close()
    child.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
