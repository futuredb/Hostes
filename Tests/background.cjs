// A real CLI run against a selected inactive tab. The server and the profile
// are disposable. The question never mentions the answer or the site.
const { chromium } = require('playwright-core')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')
const assert = require('node:assert/strict')
const endpoint = 'http://127.0.0.1:' + (process.env.HOSTESS_PORT || 41687)

async function test() {
  if (process.env.HOSTESS_LIVE !== '1') throw Error('Set HOSTESS_LIVE=1 to run with Codex CLI')
  const site = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(req.url === '/reading' ? '<title>Reader</title><button>Next</button>' : `
      <!doctype html><title>Studio</title>
      <style>body {background:#f7f8fb; margin:32px; font:16px system-ui}
        button {position:fixed; padding:12px 18px; font:inherit; background:white;
          border:1px solid #ddd; border-radius:12px}</style>
      <h1>Studio</h1>
      <button style="bottom:32px;left:32px">Notifications</button>
      <button style="top:32px;right:32px">Palette</button>
      <button style="top:48%;left:44%">Projects</button>
      <button style="bottom:32px;right:32px">Help</button>
      <script>document.onclick = () => window.clicked = true</script>`)
  })
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'hostess-position-'))
  let browser
  try {
    await new Promise(resolve => site.listen(0, '127.0.0.1', resolve))
    const origin = 'http://127.0.0.1:' + site.address().port
    require('./fixture-extension.cjs')(ext, { endpoint })
    const manifest = require(path.join(ext, 'manifest.json'))
    manifest.permissions.push('tabs')
    delete manifest.optional_permissions
    fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(manifest))
    browser = await chromium.launchPersistentContext('', {
      executablePath: process.env.CHROME, headless: true,
      args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext, '--no-first-run'],
    })
    const worker = await require('./installed.cjs')(browser)
    const page = await browser.newPage()
    await page.goto(origin + '/studio')
    const other = await browser.newPage()
    await other.goto(origin + '/reading')
    const panel = await browser.newPage()
    await panel.setViewportSize({ width: 385, height: 675 })
    const reads = []
    panel.on('request', request => {
      if (request.url() === endpoint + '/observation') reads.push(request.postDataJSON().value)
    })
    await panel.goto(new URL('ui/index.html', worker.url()).href)
    await other.bringToFront()
    const active = () => worker.evaluate(async () => (await chrome.tabs.query({active:true,currentWindow:true}))[0].id)
    const selected = await worker.evaluate(async () => (await chrome.tabs.query({title:'Studio'}))[0].id)
    const reading = await active()
    assert.notEqual(selected, reading)
    await panel.waitForSelector('#go:enabled')
    await panel.selectOption('#tab', String(selected), { force: true })
    await panel.fill('#goal', 'Без справки проверь выбранную страницу и покажи мне подсветкой, какая кнопка находится вверху справа. Не нажимай её.')
    await panel.press('#goal', 'Enter')
    await panel.waitForFunction(() => !busy, null, {timeout:120000})
    const steps = await panel.evaluate(() => lesson?.steps.map(s => [s.target, s.event]))
    assert.deepEqual(steps, [['Palette','manual']], await panel.innerText('#chat'))
    assert(reads.some(r => r.background && r.items.some(i => i.label === 'Palette' && i.place === 'top-right')))
    assert(!reads.some(r => r.png || r.reason || r.error))
    assert.equal(await active(), reading)
    assert.equal(await other.locator('[data-hostess]').count(), 0)
    assert.equal(await page.locator('[data-hostess]').count(), 0)
    assert.equal(await panel.innerText('#showTab'), 'Открыть')
    assert.equal(await panel.innerText('.lesson-meta'), '1 шаг')
    if (process.env.WO) await panel.screenshot({path:path.join(process.env.WO,'background.png')})
    await panel.click('#showTab')
    await page.waitForSelector('[data-hostess]', { state: 'attached' })
    await panel.waitForFunction(() => destination?.live && !destination.presenting)
    assert.equal(await active(), selected)
    assert.equal(await page.evaluate(() => !!window.clicked), false)
    if (process.env.WO) {
      await page.waitForTimeout(450)
      await page.screenshot({path:path.join(process.env.WO,'place.png')})
    }
    console.log('PASS real CLI located Palette by position in the background, waited for launch and never clicked it')
  } finally {
    await browser?.close()
    site.close()
    fs.rmSync(ext, {recursive:true,force:true})
  }
}
test().catch(error => { console.error(error); process.exitCode=1 })
