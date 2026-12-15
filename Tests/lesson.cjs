// A real extension and worker, two local origins with identical titles, and
// deterministic planner replies. No connection to Kestra or a user profile.
const { chromium } = require('playwright-core')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const broker = 'http://127.0.0.1:41687/'
const fixture = {
  title: 'Знакомство с основными разделами Kestra',
  source: 'https://example.org/help',
  steps: [
    {
      instruction: 'Откройте Executions',
      why: 'Здесь видна история запусков.',
      event: 'click',
      target: 'Executions',
      component: 'tooltip',
      highlight: 'outline',
    },
    { instruction: 'Проверьте статус запуска', why: 'Вверху последний запуск.', event: 'manual', target: 'Status' },
  ],
}
async function checkColdStart(context, panel, target, worker, selected) {
  // Kill the MV3 worker in this throwaway Chrome profile. No page scripting
  // or extension-side mocks can emulate the loss of worker globals.
  const cdp = await context.newCDPSession(panel)
  const versions = new Map()
  cdp.on('ServiceWorker.workerVersionUpdated', ({ versions: updates }) => {
    for (const version of updates)
      if (version.scriptURL === worker.url()) versions.set(version.versionId, version)
  })
  await cdp.send('ServiceWorker.enable')
  const waitFor = async (status) => {
    for (let i = 0; i < 80; i++) {
      const result = [...versions.values()].find((v) => v.runningStatus === status)
      if (result) return result
      await panel.waitForTimeout(35)
    }
    assert.fail('No worker with status ' + status)
  }
  for (const changed of [false, true]) {
    const { versionId } = await waitFor('running')
    await cdp.send('ServiceWorker.stopWorker', { versionId })
    await waitFor('stopped')
    if (changed) await target.reload()
    const result = await panel.evaluate(async (selected) => {
      const session = crypto.randomUUID()
      const value = await chrome.runtime.sendMessage({
        kind: 'computer',
        session,
        selected,
        command: { op: 'inspect', tab: 0, offset: 0 },
      })
      await chrome.runtime.sendMessage({ kind: 'computer', session, end: true }).catch(() => {})
      const { tabs } = await hostessPanel.local('tabs', { selected })
      return {
        reason: value?.reason,
        found: !!value?.items?.some((i) => i.label === 'Executions'),
        sameToken: tabs.find((t) => t.id === selected.tab)?.page === selected.page,
        proof: (await chrome.storage.session.get('pinned:' + selected.tab))['pinned:' + selected.tab],
      }
    }, selected)
    assert.equal(result.sameToken, !changed)
    assert.equal(result.found, !changed)
    assert.equal(result.reason, changed ? 'changed' : undefined)
    if (!changed) assert.doesNotMatch(JSON.stringify(result.proof), /private|localhost|8788|Executions/)
  }
  await cdp.detach()
  console.log('PASS cold MV3 worker recovers only the original document, rejects same-URL reload')
}
async function run(full, fallback = false) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hostess-local-'))
  const ext = path.join(dir, 'Extension')
  require('./fixture-extension.cjs')(ext)
  // Inspect and operate the real on-page controls in this test profile.
  const overlay = path.join(ext, 'overlay.js')
  fs.writeFileSync(overlay, fs.readFileSync(overlay, 'utf8').replace("mode: 'closed'", "mode: 'open'"))
  const json = path.join(ext, 'manifest.json')
  const manifest = require(json)
  manifest.permissions.push('tabs')
  delete manifest.optional_permissions
  if (full) {
    manifest.host_permissions.push(...manifest.optional_host_permissions)
    delete manifest.optional_host_permissions
  }
  fs.writeFileSync(json, JSON.stringify(manifest))
  const context = await chromium.launchPersistentContext('', {
    executablePath: process.env.CHROME,
    headless: true,
    args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext, '--no-first-run'],
  })
  try {
    const errors = []
    context.setDefaultTimeout(6500)
    context.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)))
    await context.route('http://localhost:*/**', (route) =>
      route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: route.request().url().endsWith('/logs')
          ? '<title>Logs | Kestra</title><button>Notifications</button>'
          : '<title>Flows | Kestra</title><style>body{font:16px system-ui;margin:60px}button{font:inherit;padding:10px;margin:8px}nav{display:flex;flex-direction:column;width:180px}</style>' +
            '<nav role="tablist"><button role="tab" aria-selected="true">Flows</button><button role="tab" aria-selected="false">Executions</button><a href="http://[">Links</a></nav>' +
            '<button id="status" hidden>Status</button><input type=password value=private>' +
            '<button style="position:fixed;right:12px;top:12px">Notifications</button>' +
            '<button style="position:fixed;left:12px;bottom:12px">Support</button>' +
            '<form><button type=button>Preview</button></form>' +
            '<button style="position:fixed;right:0;bottom:0">Covered</button>' +
            '<div style="position:fixed;right:0;bottom:0;width:180px;height:80px"></div>' +
            '<script>const tabs = document.querySelectorAll("[role=tab]");tabs[1].onclick=()=>{tabs[0].setAttribute("aria-selected","false");tabs[1].setAttribute("aria-selected","true");document.querySelector("#status").hidden=false}</script>',
      }),
    )
    let observation,
      tour = false,
      stage = 0,
      relatedId
    const actions = []
    const questions = []
    let switchWhilePreparing = false
    await context.route(broker + '**', async (route) => {
      const req = route.request()
      const name = req.url().slice(broker.length)
      const data = req.postDataJSON()
      const event = { id: 'token', kind: 'computer', detail: 'Элементы страницы' }
      if (name === 'lesson') {
        questions.push(data)
        assert.equal(data.pageTitle, ['Краткий обзор главной','Я всё ещё здесь?'].includes(data.goal) ? 'Default Dashboard | Kestra' : 'Flows | Kestra')
        assert.equal(data.app, 'Сайт localhost')
        assert.doesNotMatch(JSON.stringify(data), /private|8788|8789|scope|(?:\d{1,3}-){31}\d{1,3}/)
      }
      if (name === 'observation') {
        if (data.token !== 'destination') observation = data.value
        if (!tour && data.token === 'destination') {
          assert(data.value.items?.some(i=>i.label==='Status' && i.appeared))
          // The result is already on the original page by playback time.
          if (fallback) await target.evaluate(()=>document.querySelector('#status').hidden=false)
        }
        if (switchWhilePreparing && data.token === 'destination') {
          switchWhilePreparing = false
          await target.evaluate(() => history.pushState({}, '', '/ui/flows?private=2'))
          await panel.waitForTimeout(160)
        }
        assert(!('localPage' in observation))
        if (tour && observation.tabs)
          relatedId = observation.tabs.find((t) => t.title === 'Logs | Kestra')?.tab
      }
      if (name === 'result' && ['А что дальше?', 'Краткий обзор главной', 'Я всё ещё здесь?', 'Теперь о процессах'].includes(questions.at(-1)?.goal))
        return route.fulfill({json:{text:'Начните с истории запусков.'}})
      if (tour && name === 'result') {
        const command = [{ op: 'inspect', tab: 0 }, { op: 'tabs' }, { op: 'inspect', tab: relatedId }][
          stage++
        ]
        if (command)
          return route.fulfill({
            json: { state: 'waiting', computer: { ...command, token: 'step-' + stage } },
          })
        return route.fulfill({
          json: {
            title: 'Обзор',
            steps: [
              { target: 'Flows', event: 'manual', instruction: 'Список процессов', browserTab: 0 },
              { target: 'Notifications', event: 'manual', instruction: 'Уведомления', browserTab: relatedId },
              { target: 'Executions', event: 'manual', instruction: 'Запуски', browserTab: 0 },
            ],
          },
        })
      }
      if (name === 'result') {
        actions.push(data.after)
        if (!data.after)
          return route.fulfill({
            json: {
              state: 'waiting',
              activity: [{ ...event, state: 'running' }],
              computer: { op: 'inspect', tab: 0, offset: 0, token: 'token' },
            },
          })
        if (full && data.after === 1) {
          const item = observation.items.find(i=>i.label==='Executions')
          assert(item.visit)
          return route.fulfill({json:{state:'waiting',activity:[{...event,state:'done'}],
            computer:{op:'open',tab:0,target:item.target,token:'destination'}}})
        }
        return route.fulfill({
          json: {
            ...fixture,
            ...(fallback && { steps: [{ ...fixture.steps[0], check: 'Status' }, fixture.steps[1]] }),
            activity: [{ ...event, state: full ? 'done' : 'failed', reason: full ? undefined : 'access' }],
          },
        })
      }
      const responses = {
        account: { codex: true },
        lesson: { id: 'job' },
        observation: { accepted: true },
        watch: { retry: true },
      }
      await route.fulfill({ json: responses[name] || {} })
    })
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'))
    const origin = new URL(worker.url()).host
    const open = async (url) => {
      const p = await context.newPage()
      await p.goto(url)
      return p
    }
    const setup = await open('chrome-extension://' + origin + '/setup.html')
    await setup.waitForSelector(full ? '#finish' : '#connectTabs')
    assert.equal(await setup.isVisible('#finish'), full)
    assert.match(await setup.innerText('main'), /localhost/)
    const target = await open('http://localhost:8788/ui/flows?view=default')
    const other = await open('http://localhost:8789/ui/flows')
    const panel = await open('chrome-extension://' + origin + '/ui/index.html')
    await panel.setViewportSize({ width: 382, height: 620 })
    await other.bringToFront()
    const ids = await worker.evaluate(async () =>
      (await chrome.tabs.query({}))
        .filter((t) => t.url.startsWith('http://localhost:87'))
        .sort((a, b) => a.url.localeCompare(b.url))
        .map((t) => t.id),
    )
    assert.equal(ids.length, 2)
    const active = () =>
      worker.evaluate(async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0].id)
    await panel.waitForSelector('#go:enabled')
    // Profiles upgraded from tabs-only must be able to finish onboarding
    // without reinstalling or losing the selected tab on a refusal.
    await panel.click('#settings')
    await panel.waitForSelector('#prefs[open]')
    assert(await panel.isHidden('#manage'))
    assert(await panel.isHidden('#disconnect'))
    assert.equal(await panel.isVisible('#siteSettings'), !full)
    await panel.click('#browserAccess summary')
    assert(await panel.isVisible('#disconnect'))
    if (full) {
      assert.equal(await panel.innerText('#manage'), 'Настроить расширение')
      assert.equal(await panel.innerText('#prefsText'), 'Полный доступ')
    } else {
      assert.equal(await panel.innerText('#manage'), 'Дать полный доступ')
      assert.match(await panel.innerText('#browserAccess'), /HTTP и HTTPS, включая localhost/)
      await panel.evaluate(() => {
        chrome.permissions.request = async (v) => {
          window.requested = v
          return false
        }
      })
      await panel.click('#manage')
      await panel.waitForSelector('#prefsNotice:not(:empty)')
      assert.deepEqual(await panel.evaluate(() => requested), {
        permissions: ['tabs'],
        origins: ['http://*/*', 'https://*/*'],
      })
      assert.match(await panel.innerText('#prefsNotice'), /не изменились/)
      await panel.press('#prefs', 'Escape')
      await panel.click('#settings')
      await panel.waitForSelector('#prefs[open]')
      assert(await panel.isHidden('#manage'))
      const toggle = panel.getByRole('switch', { name: 'Доступ к сайту localhost' })
      await toggle.press('Space')
      await panel.waitForSelector('#siteNotice:not(:empty)')
      assert.equal(await toggle.getAttribute('aria-checked'), 'false')
      assert.deepEqual(await panel.evaluate(() => requested), { origins: ['http://localhost/*'] })
      await panel.evaluate(() => {
        const { contains, request, remove } = chrome.permissions
        window.restorePermissions = () => Object.assign(chrome.permissions, { contains, request, remove })
        let enabled = false
        chrome.permissions.contains = (v) =>
          v.origins?.[0] === 'http://localhost/*' ? Promise.resolve(enabled) : contains.call(chrome.permissions, v)
        chrome.permissions.request = async () => (enabled = true)
        chrome.permissions.remove = async (v) => {
          window.removed = v
          enabled = false
          return true
        }
      })
      await toggle.click()
      await panel.waitForSelector('#siteGrant[aria-checked="true"]')
      assert.equal(await panel.innerText('#siteNotice'), '')
      await toggle.click()
      await panel.waitForSelector('#siteGrant[aria-checked="false"]')
      assert.deepEqual(await panel.evaluate(() => removed), { origins: ['http://localhost/*'] })
      await panel.evaluate(() => { window.restorePermissions() })
    }
    await panel.click('#closePrefs')
    await other.bringToFront()
    if (fallback) {
      await panel.evaluate(() => {
        chrome.runtime.connect = () => {
          throw Error('No port')
        }
      })
    }
    await panel.selectOption('#tab', String(ids[0]), { force: true })
    if (full && !fallback) {
      // The pinned title can predate a route change, even before the first question.
      await panel.evaluate(() => pinService())
      const change = async (route, title) => {
        await target.evaluate(([route, title]) => {
          history.pushState({}, '', route)
          document.title = title + ' | Kestra'
        }, [route, title])
        await panel.waitForTimeout(120)
      }
      const ask = async (goal, title) => {
        await panel.fill('#goal', goal)
        await panel.press('#goal', 'Enter')
        await panel.waitForFunction(() => !busy && !document.querySelector('.chat-status'))
        assert.equal(await panel.locator('.chat-failure').count(), 0, await panel.innerText('#chat'))
        assert.equal(questions.at(-1).goal, goal)
        assert.equal(questions.at(-1).pageTitle, title + ' | Kestra')
        assert.match(await panel.innerText('#contextTitle'), new RegExp(title))
        assert.equal(await active(), ids[1])
      }
      const old = await panel.evaluate(() => pinned.page)
      await change('/ui/dashboards?private=1','Default Dashboard')
      await ask('Краткий обзор главной','Default Dashboard')
      assert.notEqual(await panel.evaluate(() => pinned.page),old)
      await target.bringToFront()
      await other.bringToFront()
      await ask('Я всё ещё здесь?','Default Dashboard')
      await change('/ui/flows?private=1','Flows')
      await ask('Теперь о процессах','Flows')
      assert.equal(questions.at(-1).history[0].goal,'Краткий обзор главной')
      assert.equal(await panel.locator('#chat .user').count(),3)
      await target.goto('http://localhost:8789/other')
      await panel.fill('#goal','Вопрос на другом порту')
      await panel.press('#goal','Enter')
      await panel.waitForSelector('.chat-failure')
      assert.equal(questions.length,3)
      const notice = panel.locator('.chat-error-text')
      await notice.hover()
      assert.ok(await notice.evaluate(el=>el.scrollWidth<=el.clientWidth&&!el.classList.contains('scrolling')))
      await target.goto('http://localhost:8788/ui/flows?view=default')
      await panel.click('#newChat')
      await panel.waitForSelector('#go:enabled')
      await panel.selectOption('#tab',String(ids[0]),{force:true})
      questions.length=0
      console.log('PASS same-tab route before first submit, background activation, follow-up in same document, port isolation')
    }
    const selected = await panel.evaluate(() => ({ tab: choice().id, page: choice().page }))
    context.on('page', async p => {
      if (p.url() !== 'about:blank') return
      const client = await context.newCDPSession(p)
      await client.send('Emulation.setFocusEmulationEnabled',{enabled:false}).catch(()=>{})
    })
    assert.equal(await active(), ids[1])
    switchWhilePreparing = full && !fallback
    await panel.fill('#goal', 'Познакомь меня с интерфейсом')
    await panel.press('#goal', 'Enter')
    await panel.waitForSelector('[data-choices=depth]')
    assert.equal(questions.length, 0)
    assert.equal(await panel.locator('.chat-choice').count(), 3)
    if (process.env.WO && full) await panel.screenshot({path:path.join(process.env.WO, 'depth.png')})
    await panel.getByText('Быстрый обзор', { exact: true }).click()
    if (!full) {
      await panel.waitForSelector('#retryWithAccess')
      assert.equal(observation.needsAccess, true)
      assert.equal(await panel.evaluate(() => lesson), null)
      assert.equal(await target.locator('[data-hostess]').count(), 0)
      assert.deepEqual(await worker.evaluate(async () =>
        Object.keys(await chrome.storage.session.get(null)).filter(k => k.startsWith('lesson:'))), [])
      console.log('PASS no tour from documentation without access to the actual page')
      return
    }
    await panel.waitForFunction(() => !busy && !!lesson)
    assert.equal(questions[0].depth, 'quick')
    assert.equal(questions[0].goal, 'Познакомь меня с интерфейсом')
    assert.match(questions[0].answer, /Быстрый обзор/)
    assert.equal(await active(), ids[1], 'lesson completion stole the active tab')
    if (full && !fallback) {
      const page = await panel.evaluate(() => pinned.page)
      assert.notEqual(page, selected.page)
      assert.equal(await panel.evaluate(() => destination.page), page)
      selected.page = page
      console.log('PASS in-flight route change rematches labels in the same document without changing the active tab')
    }
    assert.equal(await target.locator('[data-hostess]').count(), 0)
    const card = target.locator('[data-hostess]')
    const quit = () => card.locator('#quit').click()
    const next = () => card.locator('#next').click()
    assert.equal(await panel.innerText('#showTab'), 'Открыть')
    assert.equal(await panel.innerText('.lesson-meta'), '2 шага')
    assert.equal(await panel.locator('#chat #tutor, #toggleStep, #chat [role=progressbar]').count(),0)
    assert.equal(await panel.locator('#chat .lesson-card #showTab').count(), 1)
    if (full && process.env.WO) {
      await panel.waitForTimeout(1200)
      await panel.screenshot({path:path.join(process.env.WO, 'ready.png')})
      await panel.locator('.lesson-card').screenshot({path:path.join(process.env.WO,'tile-ready.png')})
    }
    await panel.click('#showTab')
    await panel.waitForFunction(() => !destination.presenting)
    if (process.env.WO)
      await panel.screenshot({ path: path.join(process.env.WO, full ? 'compact.png' : 'site-access.png') })
    assert.equal(await active(), ids[0])
    assert.equal(await other.locator('[data-hostess]').count(), 0)
    assert.deepEqual(actions, [0, 1, 2])
    assert.equal(await panel.locator('[data-family=screen] .activity-row').count(), 1)
    for (const selector of ['#tutor', '#source', '#action', '#why', '#reading', '#stepBody'])
      assert(await panel.isHidden(selector), selector)
    if (full) {
      assert(observation.items.some((i) => i.label === 'Executions'))
      assert.equal(observation.background, true)
      const place = label => observation.items.find(item => item.label === label)?.place
      assert.equal(place('Notifications'), 'top-right')
      assert.equal(place('Support'), 'bottom-left')
      assert.equal(place('Preview'), undefined)
      assert.equal(place('Covered'), undefined)
      assert.doesNotMatch(JSON.stringify(observation), /"bounds"|"rects"|"width"|"height"/)
      assert.doesNotMatch(JSON.stringify(observation), /private|localhost|8788|8789/)
      await target.waitForSelector('[data-hostess]')
      assert(await panel.isHidden('#showTab'))
      assert.equal(await panel.locator('.activity-warning').count(), 0)
      if (process.env.WO) await target.screenshot({ path: path.join(process.env.WO, 'local-lesson.png') })
      await target.getByText('Executions', { exact: true }).click()
      if (fallback) {
        await panel.waitForFunction(() => destination?.verifying === 0 && destination.existingResult)
        await quit()
        await panel.getByText('Продолжить', {exact:true}).click()
        await panel.waitForFunction(() => destination?.live && !destination.presenting)
        assert.equal(await card.locator('h2').innerText(), 'Проверяю результат')
        assert.match(await card.locator('#why').innerText(), /уже был/)
        await next()
        console.log('PASS resume while checking keeps confirmation, no instruction to repeat the action')
      }
      await card.locator('#progress[aria-valuenow="2"]').waitFor()
      assert(await panel.isHidden('#stepBody'))
      const runId = await panel.evaluate(() => destination.run)
      await other.bringToFront()
      await panel.waitForSelector('#showTab:not([hidden])')
      assert.equal(await panel.innerText('#showTab'), 'Продолжить')
      assert.match(await panel.getAttribute('#showTab', 'title'), /Flows \| Kestra/)
      assert.equal(await active(), ids[1])
      await panel.click('#showTab')
      await panel.waitForSelector('#showTab[hidden]', { state: 'attached' })
      assert.equal(await active(), ids[0])
      assert.equal(await panel.evaluate(() => destination.run), runId)
      assert.equal(await card.locator('#progress').getAttribute('aria-valuenow'), '2')
      console.log('PASS explicit return to same lesson and step after a tab change, identical titles')
      await quit()
      await target.waitForSelector('[data-hostess]', { state: 'detached' })
      const paused = panel.locator('#chat .lesson-card[data-state=paused]')
      await paused.waitFor()
      assert.equal(await panel.locator('[data-choices=next]').count(),0)
      assert.equal(await paused.locator('.lesson-meta').textContent(), '2 шага')
      assert.doesNotMatch(await paused.innerText(), /localhost|Шаг \d+ из/)
      assert.deepEqual(await paused.locator('button').allInnerTexts(), ['Начать сначала','Продолжить'])
      assert.equal(await paused.locator('strong').textContent(), fixture.title)
      if (process.env.WO) {
        await panel.waitForTimeout(1200)
        await panel.screenshot({path:path.join(process.env.WO, 'paused.png')})
      }
      await paused.getByText('Продолжить').click()
      await panel.waitForFunction(() => destination?.live && !destination.presenting && index === 1)
      assert.notEqual(await panel.evaluate(() => destination.run), runId)
      assert.equal(await panel.locator('.lesson-card').count(), 1)
      assert.equal(await target.locator('[data-hostess]').count(), 1)
      await quit()
      await paused.getByText('Начать сначала').click()
      await panel.waitForFunction(() => destination?.live && !destination.presenting && index === 0)
      await next()
      await panel.waitForFunction(() => index === 1)
      assert.equal(await panel.locator('#chat #tutor').count(), 0)
      assert.equal(await card.count(), 1)
      console.log('PASS open, pause, resume and restart from a compact card without a second request')
      assert.equal(await card.locator('h2').innerText(), 'Проверьте статус запуска')
      await next()
      await panel.waitForFunction(() => index === lesson.steps.length)
      assert(await panel.isHidden('#tutor'))
      assert.equal(await panel.innerText('.lesson-meta'), '2 шага')
      assert.equal((await panel.innerText('.lesson-card')).split(fixture.title).length, 2)
      assert.deepEqual(await panel.locator('.lesson-card button:visible').allInnerTexts(), ['Начать сначала'])
      console.log('PASS on-page completion with no progress or step text in chat')
    }
    if (process.env.WO)
      await panel.screenshot({ path: path.join(process.env.WO, full ? 'expanded.png' : 'denied.png') })
    if (full) await quit()
    await target.waitForSelector('[data-hostess]', { state: 'detached' })
    if (full && !fallback) {
      await checkColdStart(context, panel, target, worker, selected)
      const count = questions.length
      await panel.fill('#goal','А что дальше?')
      await panel.press('#goal','Enter')
      await panel.waitForSelector('#retryWithPage')
      assert.equal(questions.length,count)
      assert.equal(await target.locator('[data-hostess]').count(),0)
      if (process.env.WO) await panel.screenshot({path:path.join(process.env.WO,'reload.png')})
      await panel.click('#retryWithPage')
      await panel.getByText('Начните с истории запусков.',{exact:true}).waitFor()
      assert.equal(questions.length,count+1)
      assert.equal(questions.at(-1).history[0].goal,questions[0].goal)
      assert.equal(await panel.locator('#chat .user').count(),3)
      assert.notEqual(await panel.evaluate(()=>pinned.page), selected.page)
      await panel.getByText('Начать сначала',{exact:true}).click()
      await target.waitForSelector('[data-hostess]')
      assert.equal(await panel.evaluate(()=>destination.page===pinned.page && index===0),true)
      await quit()
      await target.waitForSelector('[data-hostess]',{state:'detached'})
      await target.goto('http://localhost:8788/ui/flows?private=3')
      await panel.fill('#goal','Что изменилось?')
      await panel.press('#goal','Enter')
      await panel.waitForSelector('.chat-failure')
      assert.equal(await panel.locator('#retryWithPage').count(),0)
      assert.equal(questions.length,count+1)
      console.log('PASS explicit same-address reload keeps the conversation with a fresh token, changed query refused')
    }
    assert(await panel.isVisible('#composer'))
    if (full) {
      const logs = await open('http://localhost:8788/logs')
      await target.bringToFront()
      tour = true
      await panel.click('#newChat')
      await panel.waitForSelector('#go:enabled')
      await panel.selectOption('#tab', String(ids[0]), { force: true })
      await panel.fill('#goal', 'Покажи уведомления из соседней вкладки и вернись к запускам')
      await panel.press('#goal', 'Enter')
      await panel.waitForFunction(() => !busy && destination?.live)
      assert(relatedId > 0)
      assert.equal(await active(), ids[0])
      await next()
      await panel.waitForSelector('#showTab:not([hidden])')
      assert.match(await panel.getAttribute('#showTab', 'title'), /Logs \| Kestra/)
      assert.equal(await active(), ids[0])
      if (fallback) await logs.reload()
      await panel.click('#showTab')
      if (fallback) {
        await panel.waitForFunction(() => !destination.live)
        assert.equal(await active(), ids[0])
        assert.match(await panel.innerText('#notice'), /Не удалось открыть проверенную вкладку/)
        assert.equal(await logs.locator('[data-hostess]').count(), 0)
        console.log('PASS reloaded related tab refused, no automatic activation')
      } else {
        await logs.waitForSelector('[data-hostess]')
        await target.waitForSelector('[data-hostess]', { state: 'detached' })
        assert.equal(await logs.locator('[data-hostess] h2').innerText(), 'Уведомления')
        await logs.locator('[data-hostess] #next').click()
        await panel.waitForSelector('#showTab:not([hidden])')
        assert.match(await panel.getAttribute('#showTab', 'title'), /Flows \| Kestra/)
        await panel.click('#showTab')
        await target.waitForSelector('[data-hostess]')
        await logs.waitForSelector('[data-hostess]', { state: 'detached' })
        assert.equal(await active(), ids[0])
        assert.equal(await card.locator('h2').innerText(), 'Запуски')
        assert.equal(await card.locator('#progress').getAttribute('aria-valuenow'), '3')
        console.log('PASS Flows to Logs to Flows, exact original tab and step after two explicit transfers')
      }
      if (!fallback) await quit()
    }
    assert.deepEqual(errors, [])
    console.log(
      'PASS localhost, identical titles on different ports, ' +
        (fallback
          ? 'message fallback, activation and overlay'
          : full
            ? 'inspection, activation, overlay and progress'
            : 'limited grants, recovery and refusal'),
    )
  } finally {
    await context.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
run(true)
  .then(() => run(true, true))
  .then(() => run(false))
  .catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
