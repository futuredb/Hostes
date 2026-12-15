const { chromium } = require('playwright-core')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  assert = require('node:assert/strict')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hostess-test-'))
const contexts = []
const url = 'http://127.0.0.1:4175/'
const fixture = {
  title: 'Настройки языка',
  question: '',
  source: 'https://example.com/help',
  steps: [
    {
      instruction: 'Откройте настройки',
      why: 'Откроется меню',
      target: 'Настройки',
      also: 'Settings',
      check: 'Язык',
      event: 'click',
      component: 'tooltip',
      highlight: 'spotlight',
      imageBrief: 'Показать инструмент.',
      image: {
        id: 'sample',
        alt: 'Пример иллюстрации',
        src: 'data:image/png;base64,' + fs.readFileSync('Extension/32.png').toString('base64'),
      },
    },
    {
      instruction: 'Проверьте отбор по языку',
      why: 'В списке останутся только переведённые страницы.',
      component: 'context',
      details: 'Если страницы нет в списке, проверьте выбранный язык.',
      challenge: 'relationship',
      visual: 'vector',
      drawing: [{shape:'label',points:[144,59],tone:'primary',text:'Язык',motion:'still'}],
      target: '',
      also: '',
      check: '',
      event: 'manual',
    },
  ],
}
async function profile(name, permission = true) {
  const ext = path.join(root, name)
  require('./fixture-extension.cjs')(ext)
  // Inspect and operate the real on-page controls in this test profile.
  const overlay = path.join(ext, 'overlay.js')
  fs.writeFileSync(overlay, fs.readFileSync(overlay, 'utf8').replace("mode: 'closed'", "mode: 'open'"))
  const file = path.join(ext, 'manifest.json'),
    m = require(file)
  if (permission) {
    m.permissions.push('tabs')
    delete m.optional_permissions
  }
  m.host_permissions.push('https://example.com/*')
  fs.writeFileSync(file, JSON.stringify(m))
  const c = await chromium.launchPersistentContext('', {
    headless: true,
    executablePath: process.env.CHROME,
    args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext, '--no-first-run'],
  })
  contexts.push(c)
  c.setDefaultTimeout(5400)
  const worker = c.serviceWorkers()[0] || (await c.waitForEvent('serviceworker'))
  const origin = 'chrome-extension://' + worker.url().split('/')[2]
  assert.equal(origin, 'chrome-extension://opdalhhchmnanmkhgeccedpbelcblocg')
  await worker.evaluate((browser) => chrome.storage.local.set({ browser, desktopCatalog: true }), name)
  await c.route('https://example.com/**', (r) =>
    r.request().url().endsWith('32.png')
      ? r.fulfill({ contentType: 'image/png', body: fs.readFileSync('Extension/32.png') })
      : r.fulfill({
          status: 200,
          contentType: 'text/html; charset=utf-8',
          body: '<title>Тестовая страница</title><style>:root{--primary:#007b56;--secondary:#eb6829}</style><link rel="icon" href="/32.png"><button onclick="window.pressed=(window.pressed||0)+1">Настройки</button>',
        }),
  )
  const exec = async (file) => {
    const page = await c.newPage()
    page.on('pageerror', (e) => console.error('Page error', e.message))
    await page.goto(origin + '/' + file)
    return page
  }
  const setup = await exec('setup.html')
  await setup.waitForTimeout(200)
  // Listing every tab does not grant site access, even after an upgrade.
  assert(await setup.isHidden('#finish'))
  assert(await setup.isVisible('#connectTabs'))
  if (permission) assert.match(await setup.innerText('#intro'), /Список вкладок уже доступен/)
  if (permission)
    for (const title of [
      'Почта',
      'Доски',
      'Мои проекты',
      'Календарь',
      'Книги',
      'Задачи',
      'Дизайн',
      'Заметки',
      'Фотографии',
      'Карты',
      'Отчёты',
      'Flows | Kestra',
    ]) {
      const t = await c.newPage()
      await t.goto('https://example.com/p' + encodeURIComponent(title))
      await t.evaluate((v) => (document.title = v), title)
    }
  const tab = await c.newPage()
  await tab.goto('https://example.com/my?secret=xyz')
  const panel = await exec('ui/index.html')
  await panel.setViewportSize({ width: 372, height: 740 })
  await tab.bringToFront()
  await panel.reload()
  await panel.waitForTimeout(850)
  console.log(
    name,
    await panel.evaluate(() => ({
      error: document.querySelector('#error').innerText,
      device: document.querySelector('#client').selectedOptions[0]?.text,
      enabled: !document.querySelector('#go').disabled,
    })),
  )
  return { c, worker, setup, tab, panel, origin }
}
async function shot(p, name) {
  if (process.env.WO) await p.screenshot({ path: path.join(process.env.WO, 'build', name + '.png') })
}
async function checkLogin({ panel, tab, c }) {
  const account = 'http://127.0.0.1:41687/account'
  let signedIn = false
  await panel.route(account, (r) => r.fulfill({ json: { codex: signedIn } }))
  await panel.reload()
  await tab.bringToFront()
  await panel.waitForSelector('#go:enabled')
  await panel.fill('#goal','Черновик')
  await panel.click('#settings')
  assert.equal(await panel.inputValue('#lessonModel'), 'gpt-6.2-sol')
  assert.equal(await panel.inputValue('#visualModel'), 'gpt-6.3-astra')
  await panel.click('#testModule')
  await panel.waitForFunction(() => document.querySelector('#moduleStatus').textContent.includes('Войдите'))
  signedIn = true
  await panel.click('#testModule')
  await panel.waitForFunction(() => document.querySelector('#moduleStatus').textContent === 'Codex подключён')
  await panel.click('#closePrefs')
  assert.equal(await panel.inputValue('#goal'), 'Черновик')
  await panel.fill('#goal','')
  await panel.unroute(account)
  await panel.waitForSelector('.orbitItem[aria-current=true]')
  console.log('PASS checking login leaves local tabs and drafts intact')
}
;(async () => {
  const first = await profile('Chrome QA')
  const { c, worker, tab, panel } = first
  await checkLogin(first)
  assert.deepEqual(
    await panel.locator('header button:visible').evaluateAll((bs) => bs.map((b) => b.id)),
    ['newChat', 'panelVoice', 'settings'],
  )
  assert.equal(await panel.isVisible('header .brand'), false)
  assert.equal(await panel.locator('#privacy, .orbitDomain').count(), 0)
  assert.equal(await panel.isVisible('#refresh'), false)
  assert.equal(await panel.isVisible('#macBtn'), false)
  assert.equal(await panel.isVisible('#clientPicker'), false)
  await shot(panel, 'panel-current')
  assert.equal(await panel.isVisible('#tabPicker'), false)
  await panel.waitForSelector('.orbitItem[aria-current=true] img')
  assert.equal(await panel.innerText('.orbitTitle'), 'Тестовая страница')
  const actualPage = () =>
    worker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id)
  const original = await actualPage()
  await panel.evaluate(() => {
    window.animated = []
    const title = document.querySelector('.orbitTitle')
    new MutationObserver(() => {
      const item = document.querySelector('.orbitItem[aria-current=true]')
      if (item?.getAnimations().some((a) => a.effect.getKeyframes().some((f) => f.transform)))
        window.animated.push(title.textContent)
    }).observe(title, { childList: true })
  })
  const distant = c.pages().filter((t) => t.url().includes('/p%'))[5]
  await distant.bringToFront()
  await panel.waitForFunction(() => document.querySelector('.orbitTitle').textContent === 'Задачи')
  await tab.bringToFront()
  await panel.waitForFunction(
    () => document.querySelector('.orbitTitle').textContent === 'Тестовая страница',
  )
  assert.deepEqual(await panel.evaluate(() => window.animated.slice(0, 2)), [
    'Задачи',
    'Тестовая страница',
  ])
  await panel.waitForTimeout(360)
  assert.equal(await panel.locator('.orbitItem').count(), 5)
  console.log('PASS animated long jumps in both directions and cleanup')
  const checkPositions = async () =>
    assert.ok(
      await panel.evaluate(() => {
        const track = document.querySelector('.orbitTrack').getBoundingClientRect()
        const icons = Array.from(document.querySelectorAll('.orbitItem:not([inert]) img'))
        const boxes = icons.map((img) => img.getBoundingClientRect()).sort((a, b) => a.left - b.left)
        return (
          boxes.length === 5 &&
          boxes.every(
            (b, i) =>
              b.top >= track.top &&
              b.bottom <= track.bottom &&
              b.width > 0 &&
              (!i || boxes[i - 1].right <= b.left),
          )
        )
      }),
      'Favicon images must fit the carousel and stay separated',
    )
  await checkPositions()
  const legacy = await panel.addStyleTag({
    content:
      '.orbitTrack{--step:initial;--rise:initial;--radius:270px;overflow:hidden}.orbitItem{top:calc(58px + var(--radius))}',
  })
  await checkPositions()
  await legacy.evaluate((node) => node.remove())
  // Reverse a long jump while the old icons are still visible. A title update
  // must also leave the in-flight animation running on the same node.
  const continuous = await panel.evaluate(() => {
    const track = document.querySelector('.orbitTrack')
    const current = () => track.querySelector('[aria-current=true]')
    const original = current()
    const draw = window.hostessPanel.drawTabs
    const target = tabs[5]
    draw(tabs, target)
    const moving = current()
    const animations = track
      .getAnimations({ subtree: true })
      .filter((a) => a.effect.getKeyframes().some((frame) => frame.transform))
    for (const a of animations) a.currentTime = 30
    const renamed = tabs.map((t) => ({ ...t, title: t.title + '…' }))
    draw(renamed, renamed[5])
    const kept = moving === current() && animations.every((a) => a.playState === 'running')
    const x = original.getBoundingClientRect().x
    selectionChanged()
    return kept && current() === original && Math.abs(current().getBoundingClientRect().x - x) < 1
  })
  assert.ok(continuous, 'Reversing direction must reuse the icons at their current positions')
  await panel.waitForTimeout(340)
  await checkPositions()
  await panel.dispatchEvent('#carousel', 'wheel', { deltaY: 70 })
  await panel.waitForTimeout(420)
  assert.equal(await panel.innerText('.orbitTitle'), 'Почта')
  assert.equal(await actualPage(), original)
  await panel.press('#carousel', 'ArrowLeft')
  await panel.waitForTimeout(470)
  assert.equal(await panel.innerText('.orbitTitle'), 'Тестовая страница')
  const mail = c.pages().find((t) => t.url().includes('/p%'))
  await panel.click('.orbitArrow:last-child')
  await panel.waitForTimeout(340)
  assert.equal(await actualPage(), original)
  const another = c.pages().filter((t) => t.url().includes('/p%'))[1]
  await mail.evaluate(() => (document.title = 'Почта · Входящие'))
  await panel.waitForFunction(() => document.querySelector('.orbitTitle')?.textContent === 'Почта · Входящие')
  assert.equal(await panel.innerText('.orbitTitle'), 'Почта · Входящие')
  await another.bringToFront()
  await panel.waitForFunction(() => document.querySelector('.orbitTitle').textContent === 'Доски')
  assert.notEqual(await actualPage(), original)
  await tab.bringToFront()
  await panel.waitForFunction(
    () => document.querySelector('.orbitTitle').textContent === 'Тестовая страница',
  )
  assert.ok(await panel.locator('.orbitItem[aria-current=true] img').evaluate((img) => img.width <= 32))
  await panel.evaluate(() => {
    const test = {
      id: 100,
      host: 'example.com',
      title: 'Вектор',
      page: 'vector',
      vector:
        'data:image/svg+xml,' +
        encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 22 22"><circle cx="11" cy="11" r="10" fill="orange"/></svg>',
        ),
    }
    window.hostessPanel.drawTabs([test], test)
  })
  await panel.waitForSelector('img.vector')
  assert.ok(await panel.locator('.orbitItem img.vector').evaluate((img) => img.width > 32))
  let requestHeaders
  await c.addCookies([
    { name: 'test-only', value: 'fixture', url: 'https://example.com/', secure: true, sameSite: 'None' },
  ])
  await panel.route('https://example.com/mark.svg', async (r) => {
    requestHeaders = await r.request().allHeaders()
    await r.fulfill({
      headers: { 'Access-Control-Allow-Origin': '*' },
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 20 20"><circle cx="10" cy="10" r="9" fill="blue"/></svg>',
    })
  })
  await panel.evaluate(() => {
    const t = {
      id: 101,
      title: 'Remote icon',
      host: 'example.com',
      page: 'vector-url',
      vector: 'https://example.com/mark.svg',
    }
    window.hostessPanel.drawTabs([t], t)
  })
  await panel.waitForSelector('img.vector')
  assert.equal(requestHeaders.cookie, undefined)
  assert.equal(requestHeaders.referer, undefined)
  console.log('PASS SVG image without site cookies or referrer')
  await panel.evaluate(() => selectionChanged())
  console.log(
    'PASS context selection does not navigate, follows actual activation, preserves choice on title update, vector plus raster size',
  )
  await panel.click('#settings')
  await panel.click('[data-mode=dark]')
  await panel.selectOption('#lessonModel', 'gpt-6.1-sol')
  assert.equal(await panel.inputValue('#visualModel'), 'gpt-6.3-astra')
  await panel.selectOption('#visualModel', 'gpt-6.2-astra')
  await shot(panel, 'models')
  await panel.click('#closePrefs')
  await panel.waitForTimeout(250)
  await shot(panel, 'night')
  await panel.reload()
  await panel.waitForSelector('.orbitItem')
  assert.equal(await panel.getAttribute('html', 'data-theme'), 'dark')
  await panel.click('#settings')
  assert.equal(await panel.inputValue('#lessonModel'), 'gpt-6.1-sol')
  assert.equal(await panel.inputValue('#visualModel'), 'gpt-6.2-astra')
  assert(await panel.evaluate(() => prefs.scrollWidth <= prefs.clientWidth))
  await panel.click('[data-mode=light]')
  await panel.click('#closePrefs')
  assert.equal(await panel.getAttribute('html', 'data-theme'), 'light')
  console.log('PASS wheel wrap, arrow keys, PNG, themes')
  assert.ok(await panel.isEnabled('#go'))
  let requests = []
  await panel.route('http://127.0.0.1:41687/lesson', async (r) => {
    requests.push(r.request().postDataJSON())
    return r.fulfill({ json: { id: 'mock' } })
  })
  await panel.route('http://127.0.0.1:41687/observation', r => {
    assert(r.request().postDataJSON().value.items.some(item=>item.label==='Настройки'))
    return r.fulfill({json:{accepted:true}})
  })
  const offsets = []
  await panel.route('http://127.0.0.1:41687/result', (r) => {
    const { after } = r.request().postDataJSON()
    offsets.push(after)
    if (requests.length > 1) {
      const drawing = { id: 'art', kind: 'illustrate', detail: 'gpt-6.2-astra' }
      if (!after) return r.fulfill({ json: { state: 'waiting', activity: [{ ...drawing, state: 'running' }], computer: { op: 'inspect', tab: 0, token: crypto.randomUUID() } } })
      return r.fulfill({ json: { ...fixture, visualWarning: 'Часть схем недоступна.', activity: [{ ...drawing, state: 'failed' }] } })
    }
    if (!after) return r.fulfill({ json: {
      state: 'waiting',
      activity: [{ id: 'a', kind: 'search', state: 'running' }],
    } })
    return r.fulfill({ json: {
      question: 'Для какой версии?', steps: [],
      activity: [
        { id: 'a', kind: 'search', state: 'done' },
        { id: 'b', kind: 'open', state: 'done', detail: 'example.com' },
      ],
    } })
  })
  await panel.fill('#goal', 'Как поменять язык?')
  await panel.press('#goal', 'Enter')
  await panel.waitForSelector('#answer', { timeout: 6000 })
  assert.deepEqual(offsets, [0, 1])
  assert.equal(await panel.locator('.activity-row').count(), 2)
  assert.equal(await panel.locator('.chat-status, .icon-running').count(), 0)
  assert.equal(await panel.isVisible('#carousel'), false)
  await panel.click('.activity-summary')
  assert.match(await panel.innerText('.activity-list'), /example.com/)
  await mail.bringToFront()
  await panel.waitForTimeout(350)
  assert.equal(await panel.innerText('#contextTitle'), 'Тестовая страница')
  assert.ok(await panel.isVisible('#answer'))
  // The user may be working elsewhere when the lesson is ready.
  assert.notEqual(await actualPage(), original)
  await shot(panel, 'panel-question')
  await panel.fill('#answer', 'Веб')
  await panel.click('#go')
  await panel.getByText('Рисую схемы…', { exact: true }).first().waitFor()
  await panel.waitForSelector('#showTab:visible')
  assert.match(await panel.innerText('#chat'), /Часть схем недоступна/)
  assert.equal(await panel.locator('[data-family=visuals] .activity-row[data-state=failed]').count(), 1)
  assert.notEqual(await actualPage(), original)
  await panel.click('#showTab')
  await tab.waitForSelector('[data-hostess]')
  assert.equal(await actualPage(), original)
  assert.equal(await mail.locator('[data-hostess]').count(), 0)
  const coach = tab.locator('[data-hostess]')
  assert(await panel.isVisible('#composer'))
  assert(await panel.isHidden('#tutor'))
  assert(await panel.isHidden('#showTab'))
  assert.equal(await panel.innerText('.lesson-meta'),'2 шага')
  assert.equal(await panel.locator('#chat #tutor, #toggleStep, #chat [role=progressbar]').count(), 0)
  await coach.locator('#instruction').waitFor()
  await coach.locator('#image img').waitFor()
  assert.equal(await panel.isVisible('#step'), false)
  assert.equal(await coach.locator('#progress').getAttribute('aria-valuenow'), '1')
  assert.deepEqual(
    await coach.locator('#content').evaluate((el) =>
      ['#instruction', '#why'].map((q) => {
        const css = getComputedStyle(el.querySelector(q))
        return [css.fontSize, css.lineHeight, css.fontWeight]
      }),
    ),
    [['14px', '20px', '550'], ['14px', '20px', '400']],
  )
  assert.deepEqual(requests[0], {
    lessonModel: 'gpt-6.1-sol',
    visualModel: 'gpt-6.2-astra',
    depth: 'auto',
    goal: 'Как поменять язык?',
    app: 'Сайт example.com',
    pageTitle: 'Тестовая страница',
    computer: true,
    answer: '',
    labels: [],
  })
  assert.match(requests[1].answer, /Веб/)
  assert.equal(requests[1].visualModel, 'gpt-6.2-astra')
  await tab.waitForSelector('[data-hostess]')
  for (const page of [tab, panel]) {
    const families = await page.evaluate(async () => {
      const faces = await document.fonts.load('550 14px "Hostess Geist"', 'Я')
      return faces.map((face) => face.family)
    })
    assert.deepEqual(families, ['Hostess Geist'])
  }
  await tab.click('button')
  assert.equal(await tab.evaluate(() => window.pressed), 1)
  // The click alone did not open the declared result. The worker must
  // keep the panel on step 1 until the application renders it.
  await tab.waitForTimeout(350)
  assert.equal(await coach.locator('#progress').getAttribute('aria-valuenow'), '1')
  assert.equal(await coach.locator('#instruction').textContent(), 'Проверяю результат')
  assert.equal(await coach.locator('#next').textContent(), 'Подтвердить')
  assert.match(await coach.locator('#why').textContent(), /Жду появления «Язык»/)
  await tab.evaluate(() => {
    const heading = document.createElement('h2')
    heading.textContent = 'Язык'
    document.body.append(heading)
  })
  await coach.locator('#progress[aria-valuenow="2"]').waitFor({ timeout: 3000 })
  assert.equal(await coach.locator('#image img').isVisible(), false)
  await coach.locator('#image .hostess-scene').waitFor()
  assert.ok(await coach.locator('#reading').isVisible())
  assert.ok(await coach.locator('#reading details div').isHidden())
  await coach.locator('#reading summary').click()
  assert.match(await coach.locator('#reading').innerText(), /проверьте выбранный язык/)
  assert.deepEqual(await coach.locator('#image .hostess-scene').evaluate((el) =>
    ['--primary','--secondary'].map((name) => el.style.getPropertyValue(name))), ['#007b56','#eb6829'])
  await coach.locator('#next').click()
  await panel.waitForFunction(() => index === lesson.steps.length)
  await coach.locator('#quit').click()
  await tab.waitForSelector('[data-hostess]', { state: 'detached' })
  await panel.waitForSelector('#composer')
  assert.equal(await panel.locator('#chat .user').count(), 2)
  assert.deepEqual(await panel.locator('.lesson-card button:visible').allInnerTexts(), ['Начать сначала'])
  assert.equal(await panel.isVisible('#carousel'), false)
  await panel.click('#newChat')
  await panel.waitForSelector('#carousel')
  assert.equal(await panel.locator('.activity, #chat .user').count(), 0)
  console.log('PASS tool updates, pinned context through clarification and lesson, new chat')
  await panel.unroute('http://127.0.0.1:41687/result')
  await panel.route('http://127.0.0.1:41687/result', (r) =>
    r.fulfill({ json: { text: 'Первый вариант — таблица. Второй — список.', steps: [] } }),
  )
  for (const question of ['Сравни варианты', 'А второй подробнее', 'С чего начать?']) {
    const count = requests.length
    await panel.waitForSelector('#newChat:enabled')
    await panel.waitForSelector('#go:enabled')
    await panel.fill('#goal', question)
    await panel.press('#goal', 'Enter')
    await panel.waitForFunction(() => !busy && document.querySelector('#chat').innerText.includes('список.'))
    assert.equal(requests.length, count + 1)
    if (question === 'А второй подробнее') {
      assert.deepEqual(requests.at(-1).history, [
        { goal: 'Сравни варианты', reply: 'Первый вариант — таблица. Второй — список.' },
      ])
      await panel.click('#newChat')
      await panel.waitForSelector('#carousel')
    } else assert.equal(requests.at(-1).history, undefined)
  }
  console.log('PASS follow-up uses the completed public reply, new chat drops it')
  const app = await c.newPage()
  await app.setViewportSize({ width: 800, height: 800 })
  await app.route('**/clients', async (r) => {
    if (r.request().method() !== 'POST') return r.continue()
    const resp = await r.fetch(),
      body = await resp.json()
    const ids = await Promise.all(
      contexts.map(async (c) =>
        c.serviceWorkers()[0].evaluate(async () => (await chrome.storage.session.get('device')).device),
      ),
    )
    return r.fulfill({
      response: resp,
      json: { browsers: body.browsers.filter((b) => ids.includes(b.id)) },
    })
  })
  app.on('requestfailed', (r) =>
    console.log('preview request failed', new URL(r.url()).pathname, r.failure()),
  )
  app.on('pageerror', (e) => console.error('web ui error', e.message))
  await app.goto(url, { timeout: 16000, waitUntil: 'domcontentloaded' })
  await app.waitForSelector('#clientPicker:enabled')
  await app.waitForTimeout(400)
  await shot(app, 'clients')
  const id = await worker.evaluate(async () => (await chrome.storage.session.get('device')).device)
  await app.selectOption('#client', id, { force: true })
  await app.waitForSelector('#tabPicker:enabled')
  await app.click('#tabPicker')
  await app.fill('#filter', 'Тестовая стр')
  await app.waitForSelector('.pick-item')
  await shot(app, 'tab-picker')
  await app.press('#filter', 'Enter')
  await app.fill('#goal', 'Изменить язык')
  await tab.goto('https://example.com/another')
  await app.click('#go')
  await app.waitForSelector('#error:not(:empty)')
  assert.match(await app.innerText('#error'), /изменил/)
  await app.click('#macBtn')
  await app.waitForSelector('#appPicker:enabled')
  console.log('App count', await app.locator('#app option').count())
  const second = await profile('Dia QA', false)
  await shot(second.setup, 'access')
  await shot(second.panel, 'onboarding')
  assert.ok(await second.panel.isVisible('#grant'))
  const secondId = await second.worker.evaluate(
    async () => (await chrome.storage.session.get('device')).device,
  )
  await app.click('#webBtn')
  await app.waitForFunction(
    (id) => [...document.querySelector('#client').options].some((o) => o.value === id),
    secondId,
  )
  await app.selectOption('#client', secondId, { force: true })
  await app.waitForSelector('#grant')
  const newTab = second.c.waitForEvent('page')
  await app.click('#grant')
  const connected = await newTab
  await connected.waitForURL('**/setup.html')
  assert.equal(await connected.isVisible('#connectTabs'), true)
  console.log(
    'PASS panel, private request, clarify, real click, stale tab, macOS, two browsers and onboarding',
  )
})()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(async () => {
    for (const c of contexts) await c.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
