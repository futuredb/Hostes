// Exercise the shipped extension in a disposable Chromium profile. The
// native reply here is a fixture, the extension reload and storage are real.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')

async function run() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hostes-release-'))
  const ext = path.join(root, 'Extension')
  let browser
  try {
    execFileSync('/usr/bin/ditto', ['-x', '-k', 'dist/stable/Hostes.zip', root])
    const manifest = require(path.join(ext, 'manifest.json'))
    assert(!fs.existsSync(path.join(ext, 'orbit')))
    assert(!fs.existsSync(path.join(root, 'Resources/codex')))
    browser = await chromium.launchPersistentContext(path.join(root, 'profile'), {
      headless:true, executablePath:process.env.CHROME,
      args:['--load-extension='+ext, '--disable-extensions-except='+ext, '--no-first-run'],
    })
    browser.setDefaultTimeout(9000)
    const worker = await require('./installed.cjs')(browser)
    assert.equal(new URL(worker.url()).host, 'opdalhhchmnanmkhgeccedpbelcblocg')
    assert.equal(await worker.evaluate(async()=> (await chrome.alarms.get('hostess-update'))?.periodInMinutes), 15)
    const setup = browser.pages().find(page => page.url().endsWith('/setup.html'))
    await setup.waitForSelector('.cli-help:visible')
    const panel = await browser.newPage()
    const errors = []
    panel.on('pageerror', error => errors.push(error.message))
    await panel.setViewportSize({width:320, height:610})
    await panel.goto(new URL('ui/index.html', worker.url()).href)
    await panel.waitForSelector('.cli-help:visible')
    await panel.fill('#goal', 'Черновик')
    await worker.evaluate(()=>chrome.storage.local.set({qa:42}))
    for (const [status, label, suffix] of [
      ['missing','Установите Codex CLI','/cli/'],
      ['login','Войдите в Codex','/auth/'],
      ['error','Не удалось проверить Codex CLI','/auth/'],
      ['ready',null,null],
    ]) {
      for (const page of [panel,setup]) {
        await page.evaluate(async cli => {
          HostessCodex.request = async()=>({cli, codex:cli==='ready'})
          await document.querySelector('.cli-help button').onclick()
        }, status)
        if (label) {
          assert.equal(await page.innerText('.cli-help strong'), label)
          assert((await page.getAttribute('.cli-help a','href')).endsWith(suffix))
          assert(await page.evaluate(()=>document.body.scrollWidth <= innerWidth))
        } else assert(!await page.isVisible('.cli-help'))
      }
      if (status === 'missing') {
        assert(await panel.evaluate(()=>document.querySelector('#composer').getBoundingClientRect().bottom <= innerHeight))
        await panel.evaluate(()=>document.documentElement.dataset.theme = 'dark')
      }
      assert.equal(await panel.inputValue('#goal'), 'Черновик')
    }
    assert.deepEqual(errors, [])
    console.log('PASS update alarm, setup and CLI status, retry preserves draft')

    // Chrome disables a reloaded unpacked extension unless Developer mode
    // is on. This changes only the new temporary test profile.
    const options = await browser.newPage()
    await options.goto('chrome://extensions/')
    const dev = options.locator('extensions-toolbar #devMode')
    if (await dev.getAttribute('aria-pressed') !== 'true' && await dev.getAttribute('aria-checked') !== 'true')
      await dev.click()
    await options.waitForFunction(async()=> (await chrome.developerPrivate.getProfileConfiguration()).inDeveloperMode)
    await panel.close()
    await setup.close()
    const build = Number(manifest.version.split('.')[3]) + 1
    const version = manifest.version.replace(/\d+$/, String(build))
    const reloaded = browser.waitForEvent('serviceworker')
    await worker.evaluate(build => {
      chrome.runtime.connectNative = () => {
        let reply
        return {
          onMessage: {addListener(fn) {reply = fn}},
          onDisconnect: {addListener() {}},
          postMessage(m) {
            const status = m.path === 'update/check' ? 'ready' : 'reload'
            setTimeout(()=>reply({seq:0, more:false, chunk:JSON.stringify({status,build})}), 30)
          },
          disconnect() {},
        }
      }
    }, build)
    fs.writeFileSync(path.join(ext,'manifest.json'), JSON.stringify({
      ...manifest, version, version_name:version+' (stable '+build+')',
    }))
    await worker.evaluate(()=>chrome.alarms.create('hostess-update',{when:Date.now()+500}))
    const next = await reloaded
    assert.equal(await next.evaluate(()=>chrome.runtime.getManifest().version), version)
    assert.equal(await next.evaluate(async()=> (await chrome.storage.local.get('qa')).qa), 42)
    console.log('PASS simulated native reply, browser reloads extension and preserves settings')
  } finally {
    await browser?.close()
    fs.rmSync(root, {recursive:true, force:true})
  }
}
run().catch(error => { console.error(error); process.exitCode = 1 })
