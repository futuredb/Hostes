// Production extension transport, disposable Chrome profile and synthetic page.
// HOSTESS_LIVE=1 also sends this one test question through the user's Codex CLI.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')

async function run() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hostess-native-'))
  const ext = path.join(tmp, 'Extension')
  const profile = path.join(tmp, 'profile')
  const host = path.join(tmp,'hostess-codex')
  const id = 'opdalhhchmnanmkhgeccedpbelcblocg'
  const probe = process.env.HOSTESS_LIVE_PROBE === '1'
  let visits = 0
  const server = http.createServer((req, res) => {
    if (req.url === '/studio') visits++
    res.setHeader('Content-Type','text/html; charset=utf-8')
    if (probe) return res.end(`<title>Учебная студия</title><h1>Настройки</h1>
      <button id="tools" aria-controls="swatches">Инструменты</button><div id="swatches" hidden>
      <button>Палитра</button><button>Шрифты</button></div>
      <script>tools.onclick = e => { if(e.isTrusted) swatches.hidden=false }
      document.onclick=()=>window.clicked=true</script>`)
    res.end('<title>Учебная студия</title><h1>Настройки</h1><button>Палитра</button><button>Шрифты</button><script>document.onclick=()=>window.clicked=true</script>')
  })
  let browser
  try {
    fs.copyFileSync(process.env.HOSTESS_NATIVE || path.resolve('target/release/hostess-codex'), host)
    fs.accessSync(host, fs.constants.X_OK)
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    fs.cpSync('Extension', ext, {recursive:true})
    const manifest = require(path.join(ext,'manifest.json'))
    assert.deepEqual(manifest.host_permissions, [])
    manifest.host_permissions.push('http://127.0.0.1/*')
    manifest.permissions.push('tabs')
    delete manifest.optional_permissions
    fs.writeFileSync(path.join(ext,'manifest.json'),JSON.stringify(manifest))
    browser = await chromium.launchPersistentContext(profile,{
      headless:true, executablePath:process.env.CHROME,
      args:['--disable-extensions-except='+ext,'--load-extension='+ext,'--no-first-run','--mute-audio'],
    })
    browser.setDefaultTimeout(9000)
    const worker = await require('./installed.cjs')(browser)
    assert.equal(new URL(worker.url()).host, id)
    const errors = [], loopback = []
    browser.on('request', r => { if (r.url().includes(':41687')) loopback.push(r.url()) })
    await worker.evaluate(() => {
      const native = chrome.runtime.connectNative.bind(chrome.runtime)
      globalThis.hostLaunches = 0
      chrome.runtime.connectNative = name => {
        hostLaunches++
        return native(name)
      }
    })
    const page = await browser.newPage()
    await page.goto('http://127.0.0.1:'+server.address().port+'/studio')
    const panel = await browser.newPage()
    panel.on('pageerror', error => errors.push(error.message))
    await panel.setViewportSize({width:365,height:660})
    await panel.goto(new URL('ui/index.html',worker.url()).href)
    await page.bringToFront()
    await panel.waitForSelector('#go:enabled')
    await panel.waitForSelector('.cli-help:visible')
    assert.match(await panel.innerText('.cli-help'), /Подключите Хостес/)
    assert.equal(await worker.evaluate(() => hostLaunches),1)
    if (process.env.WO) await panel.screenshot({path:path.join(process.env.WO,'bridge.png')})
    assert.equal(await worker.evaluate(async () => !!(await chrome.alarms.get('hostess-connect'))),false)
    assert.equal(await panel.isVisible('#account'),false)
    console.log('PASS one startup check, tabs and composer usable without host or desktop polling')
    const goal = probe
      ? 'Найди кнопку «Палитра» в меню «Инструменты». Проверь это меню сам без справки. Покажи путь в два шага. Саму кнопку «Палитра» не нажимай.'
      : 'Проверь на странице и покажи мне подсветкой, где кнопка «Палитра». Только один шаг, сам не нажимай, без справки.'
    await panel.fill('#goal',goal)
    await panel.press('#goal','Enter')
    await panel.waitForSelector('.chat-retry')
    assert.match(await panel.innerText('#chat'),/модуль Codex/)
    assert.equal(await panel.inputValue('#goal'),goal)
    console.log('PASS missing host preserves question and offers explicit retry')
    const dir = path.join(profile,'NativeMessagingHosts')
    fs.mkdirSync(dir,{recursive:true})
    fs.writeFileSync(path.join(dir,'app.hostess.codex.json'),JSON.stringify({
      name:'app.hostess.codex',description:'Hostess QA',path:host,type:'stdio',
      allowed_origins:['chrome-extension://'+id+'/'],
    }))
    await panel.click('#settings')
    await panel.click('#testModule')
    await panel.waitForSelector('#testModule:enabled')
    const status = await panel.innerText('#moduleStatus')
    assert.match(status,process.env.HOSTESS_LIVE ? /Codex подключён/ : /Codex подключён|Войдите в Codex|Установите Codex CLI/)
    if (process.env.WO) {
      await panel.screenshot({path:path.join(process.env.WO,'settings.png')})
      await panel.click('[data-mode=dark]')
      await panel.setViewportSize({width:320,height:640})
      await panel.screenshot({path:path.join(process.env.WO,'settings-dark.png')})
    }
    await panel.click('#closePrefs')
    const results = await panel.evaluate(() => Promise.all([
      HostessCodex.request('lesson',{}),HostessCodex.request('observation',{id:'missing'}),
      HostessCodex.request('voice/start',{id:crypto.randomUUID(),sdp:'invalid'}),
      HostessCodex.request('cancel',{id:'missing'}),
    ]))
    assert.match(results[0].error,/формат/)
    assert.equal(results[1].accepted,false)
    assert.equal(results[2].error,'voice')
    assert.equal(results[3].ok,true)
    assert.equal(await worker.evaluate(() => hostLaunches),3)
    console.log('PASS native login, concurrent responses, validation, voice routing and cancellation')
    if (probe || process.env.HOSTESS_LIVE === '1') {
      await panel.click('.chat-retry')
      await panel.waitForFunction(()=>!busy,null,{timeout:165000})
      const steps = await panel.evaluate(()=>lesson?.steps.map(s=>s.target))
      assert.deepEqual(steps,probe ? ['Инструменты','Палитра'] : ['Палитра'],await panel.innerText('#chat'))
      if (probe) {
        assert(visits > 1, 'Expected a separate browser visit')
        assert.equal(await page.locator('#swatches').isVisible(),false)
        console.log('PASS Codex verified the two-step menu in a disposable browser')
      }
      await page.waitForSelector('[data-hostess]',{state:'attached'})
      assert.equal(await page.evaluate(()=>!!window.clicked),false)
      assert(await panel.locator('[data-family=screen] .activity-row').count())
      console.log('PASS real Codex inspected the synthetic page and highlighted the correct control after retry')
    }
    if (process.env.HOSTESS_LIVE_VOICE === '1') {
      const recorded = await panel.evaluate(() =>
        HostessSpeaker.prepare(['Откройте палитру.', 'Выберите цвет.'], new AbortController().signal))
      assert.equal(recorded, 'done')
      console.log('PASS two real native WebRTC recordings saved in the temporary profile, output muted')
    }
    assert.deepEqual(errors,[])
    assert.deepEqual(loopback,[])
  } finally {
    await browser?.close()
    server.close()
    fs.rmSync(tmp,{recursive:true,force:true})
  }
}
run().catch(error=>{ console.error(error);process.exitCode=1 })
