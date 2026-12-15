// Disposable service. Opt in to the real planner with HOSTESS_LIVE=1.
const { chromium } = require('playwright-core')
const fs = require('node:fs')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const assert = require('node:assert/strict')
const live = process.env.HOSTESS_LIVE === '1'
const endpoint = 'http://127.0.0.1:' + (process.env.HOSTESS_PORT || 41687)
const sections = [
  ['Проекты', 'Список проектов', 'Шаблоны проектов'],
  ['Заявки', 'Входящие заявки', 'Фильтр по статусу'],
  ['Процессы', 'Схема обработки', 'Этапы согласования'],
  ['Отчёты', 'Сводка по проектам', 'История отчётов'],
  ['Команда', 'Участники команды', 'Роли и права'],
]
const html = `<!doctype html><html lang="ru"><meta charset="utf-8"><title>Проекты | Бюро</title>
<style>body{font:17px system-ui;margin:65px}button{font:inherit;padding:14px;margin:10px;border:0;border-radius:8px}
[aria-selected=true]{background:#4249a5;color:#fff}main{margin-top:100px}</style>
<nav role="tablist">${sections.map(([name], i) =>
  `<button role="tab" aria-selected="${!i}">${name}</button>`).join('')}</nav>
<main>${sections.map(([, first, second], i) => `<section role="tabpanel" ${i ? 'hidden' : ''}>
<button>${first}</button><button>${second}</button>
${i === 2 ? '<h2>От заявки через согласование к отчёту</h2>' : ''}</section>`).join('')}</main>
<script>window.actions=[]
const tabs=document.querySelectorAll('[role=tab]')
for (const [i,button] of tabs.entries()) button.onclick=e=>{
  if (!e.isTrusted) return
  actions.push(button.textContent)
  tabs.forEach((t,j)=>t.ariaSelected=String(j===i))
  document.querySelectorAll('section').forEach((s,j)=>s.hidden=j!==i)
}</script>`
function fixture() {
  const describe = (target, illustrate) => ({
    instruction: target, target, event: 'manual', visual: illustrate ? 'vector' : 'none',
    drawing: illustrate ? [{shape:'label',points:[144,59],tone:'ink',text:target,motion:'still'}] : [],
    challenge: illustrate ? 'relationship' : 'direct',
  })
  const steps = []
  for (const [i, [name, a, b]] of sections.entries()) {
    if (i) steps.push({ instruction: 'Откройте ' + name, target: name, event: 'click', check: a })
    steps.push(describe(a, true), describe(b, false))
  }
  return { title: 'Бюро', steps, nextTopics: [
    { target: 'Заявки', question: 'Как найти заявки, которые ждут согласования?' },
    { target: 'Отчёты', question: 'Как найти прошлый отчёт по проекту?' },
    { target: 'Несуществующий раздел', question: 'Как открыть его?' },
  ] }
}
async function run() {
  const server = http.createServer(async (req, res) => {
    if (!live && req.url === '/probe') {
      let body = ''
      for await (const chunk of req) body += chunk
      const result = await require('./fixture-probe.cjs')(JSON.parse(body), origin)
      return res.end(JSON.stringify(result))
    }
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    res.end(html)
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const origin = 'http://127.0.0.1:' + server.address().port
  const ext = fs.mkdtempSync(path.join(os.tmpdir(), 'hostess-tour-'))
  let browser
  try {
    require('./fixture-extension.cjs')(ext, { endpoint, probe: live ? endpoint : origin })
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
    browser.setDefaultTimeout(8500)
    const worker = await require('./installed.cjs')(browser)
    const page = await browser.newPage()
    await page.goto(origin + '/studio')
    const panel = await browser.newPage()
    await panel.setViewportSize({ width: 320, height: 580 })
    const observations = []
    await panel.route(endpoint + '/**', (r) => {
      const api = new URL(r.request().url()).pathname
      if (api === '/observation') {
        const value = r.request().postDataJSON().value
        observations.push(value)
        if (live) console.log(value.tab, value.navigation || value.reason, value.items?.map(item => item.label))
      }
      if (live) return r.continue()
      // Probe every sibling from the original page, then visit them in
      // sequence. Only the planner is mocked, not the user's navigation.
      if (api === '/result' && observations.length < sections.length) {
        const name = sections[observations.length][0]
        const target = observations[0]?.items?.find(i => i.label === name)?.target
        const computer = { op: observations.length ? 'open' : 'inspect', tab: 0, target, token: crypto.randomUUID() }
        return r.fulfill({ json: { state: 'waiting', computer } })
      }
      const responses = { '/account': { codex: true }, '/lesson': { id: 'tour' }, '/result': fixture() }
      return r.fulfill({ json: responses[api] || {} })
    })
    await panel.goto('chrome-extension://' + new URL(worker.url()).host + '/ui/index.html')
    await page.bringToFront()
    await panel.waitForSelector('#go:enabled')
    await panel.fill('#goal', 'Проведи подробную экскурсию по функционалу сервиса. Без поиска в справке.')
    await panel.press('#goal', 'Enter')
    await panel.waitForFunction(() => !busy, null, { timeout: live ? 880000 : 85000 })
    const plan = await panel.evaluate(() => lesson?.steps)
    assert(plan, await panel.innerText('#chat'))
    assert.equal(await panel.locator('.chat-choices').count(), 0)
    assert.equal(await panel.evaluate(() => 'nextTopics' in lesson), false)
    if (live) console.log('Steps', plan.map(s => [s.target, s.event, s.visual, s.check, s.instruction, s.why]))
    assert.deepEqual(await page.evaluate(() => actions), [])
    assert(!/localRoute|localSibling|localAnchor/.test(JSON.stringify(observations)))
    for (const [name, a] of sections) {
      assert(observations.some(o => o.items?.some(i => i.label === a)), 'not inspected: ' + name)
    }
    const drawings = plan.filter(s => s.visual === 'vector').map(s => JSON.stringify(s.drawing))
    assert.equal(new Set(drawings).size, drawings.length)
    assert(plan.every(s => s.event !== 'click' || s.visual === 'none'))
    for (const step of plan) assert(!step.unverified, step.target)
    if (!live) assert.equal(plan.length, 14)
    const card = page.locator('[data-hostess]')
    const illustrated = new Set()
    for (const [index, step] of plan.entries()) {
      await card.locator('#progress[aria-valuenow="' + (index + 1) + '"]').waitFor()
      assert.equal(await card.locator('#progress').getAttribute('aria-valuemax'), String(plan.length))
      if (step.target && step.highlight !== 'none') await card.locator('#outline:visible').waitFor()
      if (step.visual !== 'none') {
        assert.equal(step.visual, 'vector')
        assert.equal(step.event, 'manual')
        await card.locator('#image svg:visible').first().waitFor()
        const active = await page.locator('[role=tab][aria-selected=true]').innerText()
        illustrated.add(active)
        if (live && process.env.HOSTESS_FRAMES) await page.screenshot({
          path: path.join(process.env.HOSTESS_FRAMES, 'tour-' + index + '.png'),
        })
      }
      if (step.event === 'click') {
        await page.getByRole('tab', { name: step.target, exact: true }).click()
      } else {
        await card.locator('#next').click()
      }
    }
    await panel.waitForFunction(() => index === lesson.steps.length)
    const choices = panel.locator('[data-choices=next]')
    await choices.waitFor()
    const topics = await choices.locator('.choice-label').allTextContents()
    if (live) console.log('Next', await choices.innerText())
    else assert.deepEqual(topics, ['Заявки', 'Отчёты'])
    assert(topics.length && topics.every(title => observations.some(o => o.items?.some(i => i.label === title))))
    if (process.env.HOSTESS_FRAMES) await panel.screenshot({
      path: path.join(process.env.HOSTESS_FRAMES, 'topics.png'),
    })
    assert.deepEqual(illustrated, new Set(sections.map(([name]) => name)))
    assert.deepEqual([...new Set(await page.evaluate(() => actions))].filter(s => s !== sections[0][0]).sort(),
      sections.slice(1).map(([name]) => name).sort())
    console.log('PASS', plan.length, 'steps across', sections.length, 'sections,',
      plan.filter(s => s.visual !== 'none').length, 'visuals')
  } finally {
    await browser?.close()
    server.close()
    fs.rmSync(ext, { recursive: true, force: true })
  }
}
run().catch(e => { console.error(e); process.exitCode = 1 })
