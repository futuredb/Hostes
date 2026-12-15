// A real host denial on localhost (not the required 127.0.0.1 permission).
// The optional grant decision is simulated, never change a user profile.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const server = require('node:http').createServer((req, res) =>
  res.end('<title>Flows | Kestra</title><button>Notifications</button>'),
)
server.listen(0, '127.0.0.1', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hostess-denied-'))
  const ext = path.join(dir, 'Extension')
  let browser
  try {
    require('./fixture-extension.cjs')(ext)
    const file = path.join(ext, 'manifest.json')
    const manifest = require(file)
    manifest.permissions.push('tabs')
    delete manifest.optional_permissions
    fs.writeFileSync(file, JSON.stringify(manifest))
    browser = await chromium.launchPersistentContext('', {
      executablePath: process.env.CHROME,
      headless: true,
      args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext, '--no-first-run'],
    })
    const worker = await require('./installed.cjs')(browser)
    const page = await browser.newPage()
    await page.goto('http://localhost:' + server.address().port)
    const panel = await browser.newPage()
    const requests = []
    let observation
    await panel.route('http://127.0.0.1:41687/**', (route) => {
      const api = new URL(route.request().url()).pathname
      if (api === '/lesson') requests.push(route.request().postDataJSON().goal)
      if (api === '/observation') observation = route.request().postDataJSON().value
      const json = {
        '/account': { codex: true },
        '/lesson': { id: 'lesson' },
        '/result':
          requests.length > 1
            ? { text: 'Вопрос повторён' }
            : observation
              ? { title: 'Not a lesson', steps: [{ instruction: 'Go to settings', event: 'manual' }] }
              : { state: 'waiting', computer: { op: 'inspect', tab: 0, token: 'inspect' } },
      }[api]
      return route.fulfill({ json: json || {} })
    })
    await panel.goto('chrome-extension://' + new URL(worker.url()).host + '/ui/index.html')
    await page.bringToFront()
    await panel.waitForSelector('#go:enabled')
    const goal = 'Где Notifications?'
    await panel.fill('#goal', goal)
    await panel.press('#goal', 'Enter')
    const grant = panel.locator('#retryWithAccess')
    await grant.waitFor({ timeout: 6000 })
    assert.equal(observation.reason, 'access')
    assert.equal(await panel.inputValue('#goal'), goal)
    assert.equal(await page.locator('[data-hostess]').count(), 0)
    assert.equal(await panel.evaluate(() => lesson), null)
    assert.match(await panel.innerText('#chat'), /разового доступа/)
    assert.match(await grant.innerText(), /localhost на всех портах/)
    await panel.evaluate(() => {
      window.decisions = []
      hostessPanel.requestSite = async (site) => {
        decisions.push(site)
        return decisions.length > 1
      }
    })
    await grant.click()
    await panel.waitForFunction(() => decisions.length === 1)
    assert.deepEqual(requests, [goal])
    assert.equal(await panel.inputValue('#goal'), goal)
    await grant.click()
    await panel.waitForFunction(() => document.querySelector('#chat').innerText.includes('Вопрос повторён'))
    assert.deepEqual(requests, [goal, goal])
    assert.deepEqual(
      await panel.evaluate(() => decisions),
      Array(2).fill({ origins: ['http://localhost/*'] }),
    )
    assert.equal(await grant.count(), 0)
    console.log(
      'PASS actual missing host access, no empty lesson, typed question retained, simulated optional host-only refusal and one explicit retry',
    )
  } catch (e) {
    console.error(e)
    process.exitCode = 1
  } finally {
    await browser?.close()
    server.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
