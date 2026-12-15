const fs = require('node:fs'),
  path = require('node:path')
const { chromium } = require('playwright-core'),
  assert = require('node:assert/strict')
const srv = require('node:http').createServer((req, res) =>
  res.end('<title>Flows | Studio</title><h1>Flows</h1><button>Notifications</button>'),
)
const installed = require('./installed.cjs')
async function run(n) {
  const dir = fs.mkdtempSync(require('node:os').tmpdir() + '/h-reconnect-')
  const ext = path.join(dir, 'Extension')
  let browser
  try {
    require('./fixture-extension.cjs')(ext)
    const mf = path.join(ext, 'manifest.json'),
      conf = require(mf)
    conf.permissions.push('tabs')
    delete conf.optional_permissions
    fs.writeFileSync(mf, JSON.stringify(conf))
    browser = await chromium.launchPersistentContext('', {
      executablePath: process.env.CHROME,
      headless: true,
      args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext, '--no-first-run'],
    })
    browser.setDefaultTimeout(10000)
    const worker = await installed(browser)
    // Force a real disconnect on the worker side, without replacing any
    // panel methods or the internal messaging implementation.
    await worker.evaluate((n) => {
      globalThis.opened = 0
      globalThis.messageOps = []
      chrome.runtime.onConnect.addListener((port) => {
        if (port.name === 'hostess-computer' && ++globalThis.opened <= n) port.disconnect()
      })
      chrome.runtime.onMessage.addListener((msg) => {
        if (msg.kind === 'computer' && msg.command) globalThis.messageOps.push(msg.command.op)
      })
    }, n)
    const p = await browser.newPage()
    await p.goto('http://127.0.0.1:' + srv.address().port + '/flows')
    const panel = await browser.newPage(),
      obs = []
    // Simulate two planner calls. The page, extension, observations and lesson are real.
    await panel.route('http://127.0.0.1:41687/**', (r) => {
      const api = new URL(r.request().url()).pathname
      if (api === '/observation') obs.push(r.request().postDataJSON().value)
      const json =
        {
          '/account': { codex: true },
          '/lesson': { id: 'lesson' },
          '/result':
            obs.length < 2
              ? {
                  state: 'waiting',
                  computer: { op: obs.length ? 'tabs' : 'inspect', tab: 0, token: 'T' + obs.length },
                }
              : {
                  title: 'Notifications',
                  steps: [
                    { instruction: 'Посмотрите на Notifications', target: 'Notifications', event: 'manual' },
                  ],
                },
        }[api] || {}
      return r.fulfill({ json })
    })
    await panel.goto('chrome-extension://' + new URL(worker.url()).host + '/ui/index.html')
    await p.bringToFront()
    await panel.waitForSelector('#go:enabled')
    await panel.fill('#goal', 'Где Notifications?')
    await panel.press('#goal', 'Enter')
    await panel.waitForFunction(() => !busy)
    const counts = await worker.evaluate(() => [globalThis.opened, globalThis.messageOps || []])
    const result = await panel.evaluate(() => lesson?.steps[0]?.target)
    console.log({
      disconnects: n,
      counts,
      target: result,
      observations: obs.map((o) => [o.reason || 'ok', o.items?.map((i) => i.label), o.tabs?.length]),
    })
    assert.deepEqual(counts, [2, n === 1 ? [] : ['inspect', 'tabs']])
    assert.ok(obs[0].items.some((i) => i.label === 'Notifications') && obs[1].tabs.length)
    assert.equal(result, 'Notifications')
    assert.doesNotMatch(await panel.innerText('#chat'), /прервалась/)
    await p.waitForSelector('[data-hostess]', { state: 'attached' })
    console.log('PASS disconnected ' + n + ' port(s), selected tab read, subsequent tabs, lesson displayed')
  } finally {
    await browser?.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
srv.listen(0, '127.0.0.1', async () => {
  try {
    await run(1)
    await run(2)
  } catch (e) {
    console.error(e)
    process.exitCode = 1
  } finally {
    srv.close()
  }
})
