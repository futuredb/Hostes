// Run with HOSTESS_LIVE_VOICE=1 and the local bridge to exercise the signed-in
// Codex CLI. Only the fixed Russian sentences below are sent. No audio output.
const { chromium } = require('playwright-core')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const live = process.env.HOSTESS_LIVE_VOICE === '1'
const lesson = { title: 'Запуски', steps: [
    { event:'manual', target:'Запуски', instruction: 'Откройте раздел «Запуски»', why: 'Здесь видна история выполнения задач.', details: 'В таблице показаны время запуска, статус и длительность каждой задачи.' },
    { event:'manual', target:'Статус', instruction: 'Посмотрите на статус', why: 'Зелёный цвет означает, что задача выполнена.' },
] }
async function run() {
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'hostess-voice-ext-'))
  require('./fixture-extension.cjs')(ext)
  const manifest = require(path.join(ext,'manifest.json'))
  manifest.permissions.push('tabs')
  delete manifest.optional_permissions
  manifest.host_permissions.push('http://localhost/*')
  fs.writeFileSync(path.join(ext,'manifest.json'), JSON.stringify(manifest))
  const overlay = path.join(ext,'overlay.js')
  fs.writeFileSync(overlay,fs.readFileSync(overlay,'utf8').replace("mode: 'closed'", "mode: 'open'"))
  // Track which text and cancellation events crossed the extension boundary.
  fs.appendFileSync(path.join(ext,'worker.js'), `
    globalThis.voiceLog=[]
    chrome.runtime.onMessage.addListener((m,s)=>{ if(m.testVoice && s.id===chrome.runtime.id)voiceLog.push(m.testVoice) })
  `)
  const speaker = path.join(ext,'ui/speaker.js')
  // Replace only the remote recorder, preserving the queue, real IndexedDB
  // commits, offscreen player and the overlay. A read during playback fails.
  const fake = `async function record(next, commit, signal) {
    let text
    while ((text=next())) {
      await new Promise(resolve=>setTimeout(resolve, 350))
      if (signal.aborted) return 'cancelled'
      await commit(Int16Array.from({length:24000},(_,i)=>5000*Math.sin(i/8)),24000)
    }
    return 'done'
  }`
  let src = fs.readFileSync(speaker,'utf8')
  if (!live) src = src.slice(0,src.indexOf('function record(')) + fake + src.slice(src.indexOf('  function connectOnce('))
  src = src.replace('const moduleURL', `
    const log = testVoice => chrome.runtime.sendMessage({testVoice}).catch(()=>{})
    const moduleURL`)
    .replace('return task?.text', "if(task) log({read:task.text}); return task?.text")
    .replace('await save(task.id, samples, rate)', `
      await save(task.id, samples, rate)
      log({saved:task.text, ms:Math.round(samples.length*1000/rate), sound:samples.some(s=>Math.abs(s)>300)})`)
    .replace('stop = play(parts, send)',`
      log(parts.join(' '))
      const cancel = play(parts, state => { log(state); send(state) })
      stop = () => {log('stop');cancel()}
    `)
  fs.writeFileSync(speaker,src)
  const browser = await chromium.launchPersistentContext('',{
    executablePath:process.env.CHROME,headless:true,
    args:['--mute-audio','--disable-extensions-except='+ext,'--load-extension='+ext,'--no-first-run']
  })
  try {
    const page = await browser.newPage()
    const worker = browser.serviceWorkers()[0] || await browser.waitForEvent('serviceworker')
    await page.route('http://localhost:4321/**',r=>r.fulfill({contentType:'text/html',body:'<meta charset=utf-8><title>Secret</title><h1>Запуски</h1><h2>Статус</h2><input type=password value="never-speak"><p>Secret page</p>'}))
    await page.goto('http://localhost:4321/')
    const panel = await browser.newPage()
    panel.setDefaultTimeout(6000)
    await panel.setViewportSize({width:375,height:620})
    await panel.emulateMedia({colorScheme:'dark'})
    let fixture = lesson
    let inspected = false
    let offline = false
    const unexpected = []
    panel.on('pageerror', e=>console.error(e.message))
    await browser.route('http://127.0.0.1:41687/**', r=>{
      const name = new URL(r.request().url()).pathname.slice(1)
      if (name === 'lesson') inspected = false
      if (name === 'observation') inspected = true
      if (name === 'result' && !inspected) return r.fulfill({json:{state:'waiting',
        computer:{op:'inspect',tab:0,token:crypto.randomUUID()}}})
      if (name.startsWith('voice/')) {
        if (live && !offline) return r.continue()
        unexpected.push(name)
        return r.abort()
      }
      return r.fulfill({json:({account:{codex:true},lesson:{id:'job'},result:fixture})[name]||{}})
    })
    const panelURL = new URL('ui/index.html',worker.url()).href
    await panel.goto(panelURL)
    await page.bringToFront()
    await panel.waitForSelector('#go:enabled')
    await panel.evaluate(()=>pinService())
    const header = panel.locator('#panelVoice')
    const setting = panel.getByRole('switch',{name:'Озвучка уроков'})
    const pressed = enabled => panel.locator('#panelVoice[aria-pressed="'+enabled+'"]').waitFor()
    const shot = async name => {
      if (process.env.WO) await panel.screenshot({path:path.join(process.env.WO,'voice-'+name+'.png')})
    }
    await pressed(false)
    await panel.fill('#goal','Черновик вопроса')
    await shot('header')
    await header.click()
    await pressed(true)
    await panel.waitForSelector('#panelVoiceStatus:visible')
    await panel.click('#settings')
    await setting.waitFor()
    assert.equal(await setting.getAttribute('aria-checked'),'true')
    await shot('setting')
    await setting.click()
    await pressed(false)
    await panel.click('#closePrefs')
    assert.equal(await panel.inputValue('#goal'),'Черновик вопроса')
    const show = () => worker.evaluate(async lesson => {
      const tab = (await chrome.tabs.query({})).find(t=>t.url?.startsWith('http://localhost:4321/'))
      if (!tab) throw new Error("Test tab unavailable")
      await chrome.tabs.update(tab.id, {active:true})
      const run = crypto.randomUUID()
      const target = { tabId:tab.id }
      await chrome.storage.session.set({['lesson:'+tab.id]:{origin:new URL(tab.url).origin, lesson, run, index:0, updated:Date.now()}})
      await chrome.scripting.executeScript({ target, files:coachFiles })
      await chrome.scripting.executeScript({ target, func:(lesson,run)=>{HostessCoach.start(lesson,{run,compact:true})}, args:[lesson,run] })
    },lesson)
    const log = () => worker.evaluate(()=>voiceLog)
    // A rapid step switch can log the previous stop before the last play.
    // Require the offscreen player to stay stopped for a full interval.
    const stopped = async () => {
      let events = await log()
      for (let i = 0; i < 6; i++) {
        const count = events.length
        await page.waitForTimeout(250)
        events = await log()
        if (events.length === count && events.at(-1) === 'stop') return events
      }
      assert.fail('Playback did not stop, last event: ' + events.at(-1))
    }
    const state = async s => {
      try { await page.locator('#voice[data-voice="'+s+'"]').waitFor({timeout: live ? 28000 : 3800}) }
      catch(e){ console.log('Observed',await log(),await page.locator('#voice').getAttribute('data-voice')); throw e }
    }
    async function heard(text) {
      for (let i = 0; i < 80; ++i) {
        if ((await log()).includes(text)) return state('playing')
        await page.waitForTimeout(30)
      }
      assert.fail('No playback of ' + text)
    }
    const submit = async () => {
      await panel.fill('#goal','Объясни историю запусков')
      await panel.press('#goal','Enter')
    }
    const expected = [lesson.steps[0].instruction+'. '+lesson.steps[0].why,
      lesson.steps[1].instruction+'. '+lesson.steps[1].why, lesson.steps[0].details]
    const button = page.locator('#voice')
    await header.click()
    await pressed(true)
    await submit()
    await panel.locator('.chat-status', {hasText:'Озвучка'}).waitFor()
    assert.ok(await button.isHidden())
    assert.ok(await panel.locator('.lesson-head').isHidden())
    await button.waitFor({timeout:live?115000:8500})
    assert.equal(await page.locator('#lessonDot #voice').count(), 1)
    await page.waitForFunction(() => {
      const dot = document.querySelector('[data-hostess]').shadowRoot.querySelector('#lessonDot canvas')
      return dot.getContext('2d').getImageData(dot.width/2,dot.height/2,1,1).data[3] > 0
    }, null, {timeout:3000})
    const before = await log()
    assert.deepEqual(before.filter(e=>e.saved).map(e=>e.saved).sort(), [...expected].sort())
    assert.ok(before.filter(e=>e.saved).every(e=>e.sound && e.ms>500))
    assert.ok(before.filter(e=>e.read).every(e=>expected.includes(e.read)))
    const reads = before.filter(e=>e.read).length
    if (!live) {
      assert.equal(reads,3)
      const started = before.slice(0, before.findIndex(e=>e.saved))
      assert.deepEqual(started.filter(e=>e.read).map(e=>e.read).sort(), [...expected].sort())
    }
    offline = true
    console.log('PASS all recordings committed before lesson opens, durations (ms)',before.filter(e=>e.saved).map(e=>e.ms))
    await state('playing')
    assert.equal(await button.getAttribute('aria-pressed'),'true')
    assert.equal(await page.locator('#lessonDot').getAttribute('data-activity'),'speaking')
    if (live) await state('done')
    assert.equal((await log()).find(e=>typeof e==='string'),expected[0])
    await button.evaluate(b=>b.click())
    assert.equal(await button.getAttribute('aria-pressed'),'true')
    await page.locator('summary').click()
    await heard(expected[2])
    if (live) await state('done')
    assert.ok((await log()).includes(lesson.steps[0].details))
    await page.locator('summary').click()
    await page.locator('#next').click()
    await heard(expected[1])
    await page.locator('#back').click()
    await page.locator('h2').filter({hasText:'Откройте'}).waitFor()
    await button.press('Space')
    await state('idle')
    assert.equal(await page.locator('#lessonDot').getAttribute('data-activity'),'idle')
    await pressed(false)
    await page.waitForTimeout(350)
    assert.equal(await button.getAttribute('aria-pressed'),'false')
    await panel.click('#settings')
    assert.equal(await setting.getAttribute('aria-checked'),'false')
    await setting.click()
    await panel.click('#closePrefs')
    await state('playing')
    await header.click()
    await state('idle')
    await button.click()
    await pressed(true)
    await state('playing')
    await page.locator('#quit').click()
    await stopped()
    await panel.getByRole('button',{name:'Продолжить'}).click()
    await state('playing')
    await page.locator('#quit').click()
    await panel.getByRole('button',{name:'Начать сначала'}).first().click()
    await state('playing')
    await page.locator('#quit').click()
    await worker.evaluate(()=>chrome.offscreen.closeDocument())
    await panel.reload()
    await pressed(true)
    await show()
    await state('playing')
    await page.locator('#next').click()
    await page.locator('#next').click()
    assert.ok(await button.isHidden())
    const events = await stopped()
    assert.ok(!/Secret|never-speak/.test(JSON.stringify(events)))
    assert.deepEqual(unexpected,[])
    assert.equal(events.filter(e=>e.read).length,reads)
    assert.ok(!events.includes('missing')&&!events.includes('error'))
    assert.ok(events.includes(lesson.steps[1].instruction+'. '+lesson.steps[1].why))
    console.log('PASS',live?'Codex WebRTC':'mock audio','· real panel header, settings, draft, saved preference, exact copy, details, back, rapid switch, stop, close, restore, completion',events.length)
    if (live) return
    const readCount = async () => (await log()).filter(e=>e.read).length
    await panel.evaluate(async () => {
      const request = indexedDB.open('hostess-narration')
      await new Promise(resolve=>{ request.onsuccess=resolve })
      const tx = request.result.transaction('clips','readwrite')
      tx.objectStore('clips').clear()
      await new Promise(resolve=>{ tx.oncomplete=resolve })
      request.result.close()
    })
    await show()
    await state('missing')
    await page.locator('#next').click()
    await state('missing')
    assert.equal(await readCount(), reads)
    await button.click()
    await pressed(false)
    await button.click()
    await state('playing')
    assert.equal(await readCount(),reads+3)
    await page.locator('#quit').click()
    console.log('PASS empty cache never triggers synthesis on navigation, explicit opt-in prepares the entire saved lesson')

    fixture = {title:'Отмена',steps:[{target:'Запуски',instruction:'Тестовая инструкция'}, {target:'Статус',instruction:'Другой шаг'}]}
    await panel.waitForSelector('#go:enabled')
    await panel.evaluate(()=>pinService())
    await submit()
    const skip = panel.locator('.chat-status button')
    await skip.waitFor()
    await panel.click('#newChat')
    await panel.waitForTimeout(600)
    assert.ok(await button.isHidden())
    assert.ok(await panel.locator('.lesson-head').isHidden())
    await panel.waitForSelector('#go:enabled')
    await panel.evaluate(()=>pinService())
    await submit()
    await skip.click()
    await pressed(false)
    await state('idle')
    const count = await readCount()
    await submit()
    await panel.waitForFunction(()=>!busy && !!lesson)
    await state('idle')
    assert.equal(await readCount(),count)
    await header.click()
    await state('playing')
    assert.equal(await readCount(),count+2)
    assert.deepEqual(unexpected,[])
    console.log('PASS cancel, disable during recording, no reads when muted, late opt-in through the active lesson panel')

    const offset = (await log()).length
    const phrases = Array.from({length:20}, (_,i)=>'Фрагмент ' + i)
    const result = await panel.evaluate(async parts => {
      const updates = []
      const state = await HostessSpeaker.prepare(parts, new AbortController().signal,
        (done,total)=>updates.push([done,total]))
      return { state, updates }
    }, [expected[0], ...phrases, ...phrases])
    assert.equal(result.state, 'done')
    assert.deepEqual(result.updates, [[0,21], ...Array.from({length:21},(_,i)=>[i+1,21])])
    const batch = (await log()).slice(offset)
    const initial = batch.slice(0,batch.findIndex(e=>e.saved)).filter(e=>e.read)
    assert.equal(initial.length,16)
    assert.deepEqual(batch.filter(e=>e.read).map(e=>e.read),phrases)
    assert.deepEqual(batch.filter(e=>e.saved).map(e=>e.saved).sort(),[...phrases].sort())
    console.log('PASS 16 simultaneous starts, remaining clips queued, cached and repeated phrases skipped')
  }finally{
    await browser.close()
    fs.rmSync(ext,{recursive:true,force:true})
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})
