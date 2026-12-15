const {chromium} = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
async function run() {
  const ext = fs.mkdtempSync(path.join(os.tmpdir(),'hostess-dot-'))
  fs.cpSync('Extension',ext,{recursive:true})
  const withoutOrbit = process.env.HOSTESS_NO_ORBIT === '1'
  if (withoutOrbit) fs.rmSync(path.join(ext,'orbit'),{recursive:true,force:true})
  fs.appendFileSync(path.join(ext,'dot-host.js'), `
    chrome.runtime.onMessage.addListener((msg, sender, reply) => {
      if (msg.kind === 'test-renderer-present') reply(!!document.querySelector('iframe'))
    })
  `)
  const overlay = path.join(ext,'overlay.js')
  fs.writeFileSync(overlay,fs.readFileSync(overlay,'utf8').replace("mode: 'closed'", "mode: 'open'"))
  const browser = await chromium.launchPersistentContext('',{executablePath:process.env.CHROME,headless:true,
    args:['--mute-audio','--enable-unsafe-swiftshader','--disable-extensions-except='+ext,'--load-extension='+ext,'--no-first-run']})
  try {
    const worker = await require('./installed.cjs')(browser)
    const page = await browser.newPage()
    await page.setViewportSize({width:700,height:510})
    await page.route('http://127.0.0.1:4317/**', r=>r.fulfill({contentType:'text/html',
      headers:{'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'"},
      body:'<!doctype html><meta charset="utf-8"><title>Маяк</title><button style="margin:200px 0 0 90px;padding:10px">Дайджест</button>'}))
    await page.goto('http://127.0.0.1:4317/')
    await page.bringToFront()
    const start = () => worker.evaluate(async()=>{
      const [tab] = await chrome.tabs.query({active:true,currentWindow:true})
      const lesson = {title:'Почта',steps:[
        {event:'manual',component:'tooltip',target:'Дайджест',instruction:'Письма за неделю',why:'Здесь собраны новые письма.',details:'Дайджест приходит по пятницам.'},
        {event:'click',component:'tooltip',target:'Дайджест',instruction:'Откройте дайджест',why:'Посмотрим последние письма.'},
      ]}
      const run=crypto.randomUUID(), target={tabId:tab.id}
      await chrome.storage.session.set({['lesson:'+tab.id]:{origin:new URL(tab.url).origin,run,lesson,index:0}})
      await chrome.scripting.executeScript({target,files:coachFiles})
      await chrome.scripting.executeScript({target,func:(l,r)=>HostessCoach.start(l,{run:r}),args:[lesson,run]})
    })
    const rendererPresent = () => worker.evaluate(()=>chrome.runtime.sendMessage({kind:'test-renderer-present'}).catch(()=>false))
    if (withoutOrbit) await worker.evaluate(()=>chrome.storage.local.set({narration:true}))
    await start()
    const dot = page.locator('#lessonDot')
    const live = page.locator('#lessonDot[data-live]')
    if (withoutOrbit) {
      await page.locator('#voice[aria-pressed=true]').waitFor({timeout:5000})
      await page.locator('#voice').click()
      await page.locator('#voice[aria-pressed=false]').waitFor({timeout:5000})
      await page.locator('#next').click()
      await page.locator('#lessonDot[data-activity=waiting]').waitFor()
      assert.equal(await live.count(),0)
      assert(await dot.locator('canvas').evaluate(el=>el.getContext('2d').getImageData(69,69,1,1).data[3]>0))
      console.log('PASS missing Orbit preserves portrait, mute and step navigation')
      return
    }
    await live.waitFor({timeout:13000})
    assert(await rendererPresent())
    assert.doesNotMatch(await page.locator('dialog p').innerText(), /Пока не вижу/)
    const pixels = () => dot.locator('canvas').evaluate(el=>el.toDataURL())
    const bounds = () => page.locator('dialog').boundingBox()
    const before = await bounds()
    const frames = new Set()
    for (let i=0;i<9;i++) {
      frames.add(await pixels())
      await page.waitForTimeout(170)
    }
    assert(frames.size>2)
    assert.deepEqual(await bounds(),before)
    if (process.env.WO) await page.screenshot({path:path.join(process.env.WO,'dot-light.png')})
    await page.locator('summary').click()
    await page.locator('#lessonDot[data-activity=reading]').waitFor()
    await page.locator('summary').click()
    await page.locator('#next').click()
    await page.locator('#lessonDot[data-activity=waiting]').waitFor()
    await page.emulateMedia({colorScheme:'dark'})
    await page.waitForTimeout(750)
    assert(await live.isVisible())
    if (process.env.WO) await page.screenshot({path:path.join(process.env.WO,'dot-dark.png')})
    await page.emulateMedia({reducedMotion:'reduce'})
    await live.waitFor({state:'detached'})
    await page.waitForTimeout(150)
    const still = await pixels()
    await page.waitForTimeout(350)
    assert.equal(await pixels(),still)
    await page.emulateMedia({reducedMotion:'no-preference'})
    await live.waitFor({timeout:5000})
    await page.getByRole('button',{name:'Дайджест',exact:true}).click()
    await page.locator('#lessonDot[data-live][data-activity=done]').waitFor({timeout:5000})
    await page.locator('#quit').click()
    assert.equal(await dot.count(),0)
    const until = Date.now()+9000
    while (await rendererPresent() && Date.now()<until) await page.waitForTimeout(250)
    assert.equal(await rendererPresent(),false)
    console.log('PASS Orbit in isolated tooltip, distinct frames',frames.size,'static layout, both themes, details, waiting, reduced motion, completion and renderer disposal')
  } finally {
    await browser.close()
    fs.rmSync(ext,{recursive:true,force:true})
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})
