// Exercise both transitions in a disposable profile. Only HOSTESS_LIVE=1
// sends the synthetic service to the local Codex bridge.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const http = require('node:http')
const live = process.env.HOSTESS_LIVE === '1'
const bridge = 'http://127.0.0.1:41687/'
const html = `<!doctype html><html lang="ru"><meta charset="utf-8"><title>Traces | Маяк</title>
<style>body{font:16px system-ui;margin:60px}button{font:inherit;padding:12px;margin:6px;border:0;border-radius:9px}
[aria-selected=true]{background:#5041c7;color:white}main{margin-top:70px}</style>
<nav role="tablist"><button role="tab" aria-selected="true">Traces</button>
<button role="tab" aria-selected="false">Logs</button><button role="tab" aria-selected="false">Metrics</button></nav>
<main><section><h1>Трассировка запросов</h1><button>Список запросов</button>
<button>Время выполнения</button><button>Этапы запроса</button><button>Статус запроса</button></section>
<section hidden><h1>Журнал событий</h1><button>Фильтр по запросу</button><button>Ошибки</button><button>Время события</button></section>
<section hidden><h1>Метрики сервиса</h1><button>Время ответа</button><button>Доля ошибок</button></section></main>
<script>
const tabs = document.querySelectorAll('[role=tab]')
for (const [i,t] of tabs.entries()) t.onclick = e => {
  if(!e.isTrusted && document.hasFocus())return
  tabs.forEach((b,j)=>b.ariaSelected=String(i===j))
  document.title=t.textContent+' | Маяк'
  document.querySelectorAll('section').forEach((b,j)=>b.hidden=i!==j)
}
</script>`
const first = {
  title: 'Как читать трассировку запроса',
  steps: [{ target: 'Список запросов', event: 'manual', instruction: 'У каждого запроса своя трассировка' },
    { target: 'Этапы запроса', event: 'manual', instruction: 'Сравните длительность этапов' }],
  nextTopics: [
    {target:'Logs', question:'Как найти сообщения об ошибке для этого запроса?'},
    {target:'Metrics', question:'Как проверить, замедлился ли весь сервис?'},
    {target:'Несуществующий раздел', question:'Куда перейти?'},
  ],
}
async function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hostess-learning-'))
  const server = http.createServer((req,res) => {
    res.setHeader('Content-Type','text/html; charset=utf-8')
    res.end(html)
  })
  let browser
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    require('./fixture-extension.cjs')(dir)
    const file = path.join(dir, 'manifest.json')
    const manifest = require(file)
    manifest.permissions.push('tabs')
    delete manifest.optional_permissions
    fs.writeFileSync(file, JSON.stringify(manifest))
    const overlay = path.join(dir, 'overlay.js')
    fs.writeFileSync(overlay, fs.readFileSync(overlay, 'utf8').replace("mode: 'closed'", "mode: 'open'"))
    browser = await chromium.launchPersistentContext('', { executablePath:process.env.CHROME, headless:true,
      args:['--disable-extensions-except=' + dir, '--load-extension=' + dir, '--no-first-run'] })
    browser.setDefaultTimeout(8500)
    const worker = await require('./installed.cjs')(browser)
    const app = await browser.newPage()
    await app.goto('http://127.0.0.1:' + server.address().port + '/studio')
    const panel = await browser.newPage()
    browser.on('page', async p => {
      const client = await browser.newCDPSession(p)
      const background = () => client.send('Emulation.setFocusEmulationEnabled',{enabled:false}).catch(()=>{})
      p.on('framenavigated',background)
      p.on('load',background)
      await background()
    })
    await panel.setViewportSize({width:354, height:644})
    const requests = []
    const errors = []
    panel.on('pageerror', e => errors.push(e.message))
    let observations = []
    await panel.route(bridge + '**', r => {
      const api = r.request().url().slice(bridge.length)
      if (api === 'lesson') {
        requests.push(r.request().postDataJSON())
        observations = []
      }
      if (live) return r.continue()
      const body = requests.at(-1)
      if (api === 'result' && body.goal === 'Хочу освоиться' && !body.answer)
        return r.fulfill({json:{askDepth:true, question:'Какой формат вам подойдёт?'}})
      if (api === 'observation') observations.push(r.request().postDataJSON().value)
      if (api === 'result' && !observations.length) {
        return r.fulfill({json:{state:'waiting', computer:{op:'inspect',tab:0,token:crypto.randomUUID()}}})
      }
      // Ground the two proposed continuations in actual content.
      if (api === 'result' && observations.length < 3) {
        const label = ['Logs','Metrics'][observations.length-1]
        const item = observations[0].items.find(i=>i.label === label)
        assert(item?.visit)
        return r.fulfill({json:{state:'waiting',computer:{op:'open',tab:0,target:item.target,token:crypto.randomUUID()}}})
      }
      const next = {title:'События запроса',steps:[{target:'Logs',event:'manual',instruction:'Журнал событий'}],
        nextTopics:[first.nextTopics[0], first.nextTopics[1]]}
      return r.fulfill({json:({account:{codex:true},lesson:{id:'study'},observation:{accepted:true},
        result:body?.goal.includes('«Logs»') ? next : first})[api] || {}})
    })
    await panel.goto(new URL('ui/index.html',worker.url()).href)
    await app.bringToFront()
    const send = async text => {
      await panel.waitForSelector('#go:enabled')
      await panel.fill('#goal',text)
      await panel.press('#goal','Enter')
    }
    const ready = async () => {
      await panel.waitForFunction(() => !busy, null, {timeout:live ? 880000 : 30000})
      const steps = await panel.evaluate(() => lesson?.steps)
      assert(steps?.length, await panel.innerText('#chat'))
      if (live) console.log(steps.map(s => [s.target,s.event,s.instruction]))
      return steps
    }
    const options = panel.locator('[data-choices=next]')
    const checkCards = async count => {
      const cards = await panel.locator('.chat-choice').evaluateAll(buttons => buttons.map(button => {
        const style = getComputedStyle(button)
        const previous = button.previousElementSibling
        return { radius:style.borderRadius, fill:style.backgroundColor,
          gap:previous && button.getBoundingClientRect().top - previous.getBoundingClientRect().bottom }
      }))
      assert.equal(cards.length, count)
      for (const [i,card] of cards.entries()) {
        assert.notEqual(card.fill, 'rgba(0, 0, 0, 0)')
        if (i) assert.equal(card.gap, 3)
        assert.equal(card.radius, count === 1 ? '16px' : i === 0 ? '16px 16px 6px 6px'
          : i === count - 1 ? '6px 6px 16px 16px' : '6px')
      }
    }
    const shot = async name => {
      if (process.env.HOSTESS_FRAMES) await panel.screenshot({path:path.join(process.env.HOSTESS_FRAMES,name+'.png')})
    }
    const card = app.locator('[data-hostess]')
    const finish = async steps => {
      for (const [i,s] of steps.entries()) {
        await card.locator('#progress[aria-valuenow="'+(i+1)+'"]').waitFor()
        assert.equal(await options.count(),0)
        if (s.event === 'click') await app.getByRole('tab',{name:s.target,exact:true}).click()
        else await card.locator('#next').click()
      }
      await panel.waitForFunction(() => index === lesson.steps.length)
    }
    await send('Познакомь меня с разделом Traces')
    await panel.waitForSelector('[data-choices=depth]')
    await checkCards(3)
    assert.equal(requests.length,0)
    await shot('trace-depth')
    await panel.getByText('Быстрый обзор',{exact:true}).click()
    const steps = await ready()
    assert.equal(requests[0].depth,'quick')
    assert.equal(await options.count(),0)
    await finish(steps)
    await options.waitFor()
    const finished = panel.locator('.lesson-card[data-state=finished]')
    const restart = await finished.getByRole('button',{name:'Начать сначала'}).boundingBox()
    const art = await finished.locator('.lesson-art').boundingBox()
    assert.equal(restart.x, art.x, 'Wrapped restart button aligns with the left edge of the card content')
    console.log(await options.innerText())
    await shot('trace-topics')
    const titles = await options.locator('.choice-label').allInnerTexts()
    await checkCards(titles.length)
    if (!live) assert.deepEqual(titles,['Logs','Metrics'])
    const target = titles.find(name=>name==='Logs'||name==='Metrics')
    assert(target, 'missing a related section')
    assert.equal(await panel.locator('.chat-choices').count(),1)
    assert.equal(requests.length,1)
    assert.equal(await panel.evaluate(() => 'nextTopics' in lesson),false)
    await panel.fill('#goal', 'Черновик')
    await options.getByText(target, {exact:true}).click()
    const next = await ready()
    assert.equal(await panel.inputValue('#goal'),'Черновик')
    assert.equal(requests.length,2)
    assert.equal(requests[1].depth,'guided')
    assert(requests[1].goal.includes(target))
    assert.equal(requests[1].history[0].completed,true)
    assert.equal(requests[1].history[0].goal,requests[0].goal)
    assert.equal(await panel.locator('.chat-choices').count(),0)
    assert.equal(await panel.locator('.lesson-card').count(),2)
    await shot('trace-continue')
    if (!live) {
      await finish(next)
      assert.deepEqual(await options.locator('.choice-label').allInnerTexts(), ['Metrics'])
      await checkCards(1)
      await shot('one-topic')
      await options.locator('button').click()
      await ready()
      assert.equal(requests[2].depth,'deep')
      await panel.click('#newChat')
      await send('Хочу освоиться')
      await panel.waitForSelector('[data-choices=depth]')
      assert.equal(requests[3].history,undefined)
      await panel.fill('#answer','Мне нужен только список запросов')
      await panel.press('#answer','Enter')
      await ready()
      assert.equal(requests[4].depth,'custom')
      assert.match(requests[4].answer,/только список/)
      await panel.click('#newChat')
      await send('Проведи экскурсию')
      await panel.getByText('Полный разбор',{exact:true}).click()
      await ready()
      assert.equal(requests[5].depth,'deep')
      assert.equal(requests[5].history,undefined)
    }
    assert.deepEqual(errors,[])
    console.log('PASS chat depth, completed lesson, grounded cross-section continuation and history')
  } finally {
    await browser?.close()
    server.close()
    fs.rmSync(dir,{recursive:true,force:true})
  }
}
run().catch(e=>{console.error(e);process.exitCode=1})
