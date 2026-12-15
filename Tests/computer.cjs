// A private, headless browser and local HTTP fixtures. HOSTESS_LIVE=1 also
// exercises the real Codex CLI through a running preview (uses account quota).
const { spawn } = require('node:child_process')
const fs = require('node:fs')
const http = require('node:http')
const path = require('node:path')
const os = require('node:os')
const assert = require('node:assert/strict')
const live = process.env.HOSTESS_LIVE === '1'
const endpoint = 'http://127.0.0.1:' + (process.env.HOSTESS_PORT || 41687)
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hostess-inspect-'))
const log = []
const memberRequests = []
const { promise: result, resolve, reject } = Promise.withResolvers()
const server = http.createServer(async (req, res) => {
  if (req.url === '/probe' && !live) {
    let body = ''
    for await (const chunk of req) body += chunk
    const result = await require('./fixture-probe.cjs')(
      JSON.parse(body),
      'http://127.0.0.1:' + server.address().port,
    )
    return res.end(JSON.stringify(result))
  }
  if (req.url === '/report') {
    let body = ''
    for await (const chunk of req) body += chunk
    const value = JSON.parse(body)
    if (value.error) reject(Error(value.error))
    else if (value.done) resolve()
    else console.log(value)
    return res.end()
  }
  if (req.url === '/account') return res.end('{"codex":true}')
  if (req.url === '/watch') return res.end('{"retry":true}')
  if (req.url === '/lesson') return res.end('{"id":"test"}')
  if (req.url === '/result') return res.end('{"text":"Kestra автоматизирует процессы.","steps":[]}')

  log.push(req.method + ' ' + req.url)
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  if (req.url === '/member-start') {
    res.writeHead(302, {
      'Set-Cookie': 'fixture=member; Path=/; HttpOnly; SameSite=Strict',
      Location: '/workspace',
    })
    return res.end()
  }
  if (req.url === '/api/navigation/sections') {
    const member = req.headers.cookie === 'fixture=member'
    memberRequests.push(member)
    res.setHeader('Content-Type', 'application/json')
    if (!member) res.statusCode = 401
    return res.end(
      JSON.stringify({
        items: member
          ? [
              {
                label: 'Workshop',
                children: [{ label: 'Print options', children: [{ label: 'Proof colors' }] }],
              },
            ]
          : [],
      }),
    )
  }
  if (req.url === '/workspace')
    return res.end(`<title>Member studio</title>
    <nav id="links"></nav><script>
    function render(items) {
      for (const item of items) {
        const b=document.createElement('button')
        b.textContent=item.label
        if (item.children) {
          b.ariaExpanded='false'
          b.onclick=e=>{if (e.isTrusted) {b.ariaExpanded='true';render(item.children)}}
        }
        links.append(b)
      }
    }
    fetch('/api/navigation/sections').then(r=>r.json()).then(r=>render(r.items))
    </script>`)
  if (req.url === '/resources')
    return res.end(`<title>Workspace</title>
      <nav><button aria-expanded="false" aria-controls="sections">Menu</button>
      <div id="sections" hidden><button aria-expanded="false" aria-controls="tools">Resources</button>
      <div id="tools" hidden><button>Palette editor</button></div></div></nav>
      <script>
        for(const b of document.querySelectorAll('[aria-controls]')) b.onclick = e => {
          if (e.isTrusted) {
            b.ariaExpanded = 'true'
            document.getElementById(b.getAttribute('aria-controls')).hidden = false
          }
        }
      </script>`)
  if (req.url === '/handbook' || req.url === '/handbook.php')
    return res.end(
      '<title>Studio handbook</title><nav><a href="/guide">Installation</a><a href="/install">Install</a></nav>',
    )
  if (req.url === '/guide')
    return res.end(
      '<title>Installation</title><h1>Installation</h1><button hidden id="options">Verify environment</button>' +
        '<script>setTimeout(()=>options.hidden=false,1600)</script>',
    )
  if (req.url === '/studio' || req.url === '/studio.aspx')
    return res.end(
      '<title>Studio</title><nav><button id="tools" hidden aria-expanded="false">Tools</button>' +
        '<button id="colors" hidden aria-expanded="false">Colors</button><button id="palette" hidden>Palette</button></nav>' +
        '<script>setTimeout(()=>tools.hidden=false,1600);tools.onmouseenter=e=>{if(e.isTrusted)colors.hidden=false};' +
        'colors.onclick=e=>{if(e.isTrusted)palette.hidden=false}</script>',
    )
  if (req.url === '/logs') return res.end('<title>Журнал</title><button>Обзор запусков</button>')
  if (req.url === '/settings')
    return res.end('<title>Настройки</title><h2>Отображение ленты</h2><button>Тема</button>')
  if (req.url === '/other') return res.end('<title>Чужой сайт</title><button>Закрытая кнопка</button>')
  res.end(
    '<title>Flows | Kestra</title>' +
      '<nav><a href="/settings">Настройки</a><a href="/delete">Удалить</a><a href="/clear-cache">Обслуживание</a>' +
      '<a href="/settings?private=abc">Личные</a><a href="https://example.org/">Ссылка</a>' +
      '<a href="http://[">Сломанная ссылка</a><a href="/workbench">Мастерская</a>' +
      '<a href="/#/preferences/theme">Внешний вид</a><a href="/#/delete">Плохое действие</a></nav>' +
      '<div id="widget"></div><script>widget.attachShadow({mode:"open"}).innerHTML="<button>Найти шаблон</button>";' +
      'if(location.hash==="#/preferences/theme")widget.innerHTML="",widget.shadowRoot.innerHTML="<button>Системная тема</button>"</script>' +
      (live
        ? ''
        : '<button id="support" style="display:none">Поддержка</button><script>setTimeout(async()=>{await Promise.resolve();support.style.display="block"},2400)</script>') +
      '<div role="tablist"><button role="tab" id="catalog">Каталог курсов</button>' +
      '<button role="tab">Запустить процесс</button></div>' +
      '<form><button type="submit" aria-controls="x" aria-expanded="false">Заказать</button>' +
      '<input type="password" value="secret"><input value="secret"></form><p>secret</p>' +
      '<div id="x" hidden><button>Хочу учиться</button></div>' +
      '<script>catalog.addEventListener("click",()=>{x.hidden=false;try{localStorage.setItem("touched","bad")}catch{} fetch("/unsafe").catch(()=>{});fetch("/unexpected",{method:"POST"}).catch(()=>{})})</script>',
  )
})

// Run inside the disposable extension. Unlike Playwright, vanilla headless
// Chrome keeps inactive pages hidden, just like the user's browser.
async function scenario(url, endpoint, live, capture, publicSites) {
  const report = (value) => fetch(url + '/report', { method: 'POST', body: JSON.stringify(value) })
  const check = (ok, detail) => {
    if (!ok) throw Error(JSON.stringify(detail))
  }
  const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const until = async (test, detail) => {
    const deadline = Date.now() + (live ? 160000 : 9000)
    while (!(await test())) {
      if (Date.now() > deadline) throw Error(detail + ' ' + $('chat').innerText)
      await pause(100)
    }
  }
  try {
    const requests = [],
      events = [],
      observations = []
    const labels = new Map(),
      trace = []
    let pending
    const send = window.fetch.bind(window)
    window.fetch = async (href, options) => {
      if (href === endpoint + '/lesson') requests.push(JSON.parse(options.body))
      if (href === endpoint + '/observation') {
        const value = JSON.parse(options.body).value
        observations.push(value)
        if (publicSites && pending) {
          const { command, start } = pending
          trace.push([
            command.op,
            labels.get(command.target),
            value.gesture || value.reason || value.navigation,
            Date.now() - start,
          ])
          for (const item of value.items || []) if (item.target) labels.set(item.target, item.label)
          pending = null
        }
      }
      const r = await send(href, options)
      if (href === endpoint + '/result') {
        const result = await r.clone().json()
        events.push(...(result.activity || []))
        if (publicSites && result.computer) pending = { command: result.computer, start: Date.now() }
      }
      return r
    }
    await until(() => info && !$('refresh').disabled, 'panel login')
    const active = () => chrome.tabs.query({ active: true, currentWindow: true }).then((r) => r[0].id)
    if (publicSites === 'member') {
      const source = await chrome.tabs.create({ url: url + '/member-start', active: true })
      await until(async () => {
        const t = await chrome.tabs.get(source.id)
        return t.status === 'complete' && t.url === url + '/workspace'
      }, 'member page')
      await pause(400)
      await loadTabs(false, true)
      $('tab').value = source.id
      $('tab').dispatchEvent(new Event('change'))
      $('goal').value =
        'Где кнопка «Proof colors»? Проверь путь сам без справки и покажи по шагам. Саму кнопку не нажимай.'
      $('form').requestSubmit()
      await until(() => !busy && requests.length, 'member lesson')
      const steps = lesson?.steps.map((s) => [s.target, s.event])
      await report(['member journey', steps, trace])
      check(
        destination?.live && steps.map((s) => s[0]).join('/') === 'Workshop/Print options/Proof colors',
        steps,
      )
      check(steps.map((s) => s[1]).join('/') === 'click/click/manual', steps)
      check(observations.filter((o) => o.navigation === 'sessionReplay').length >= 2, trace)
      check(!events.some((e) => e.kind === 'search' || e.state === 'failed'), events)
      check(!JSON.stringify(observations).includes('fixture=member'), 'fixture session leaked')
      check((await active()) === source.id, 'moved active tab')
      const [live] = await chrome.scripting.executeScript({
        target: { tabId: source.id },
        func: () => Array.from(document.querySelectorAll('nav button'), (b) => b.textContent),
      })
      check(live.result.join() === 'Workshop', 'original menu opened')
      check((await chrome.tabs.query({ url: url + '/workspace' })).length === 1, 'extra workspace tab')
      await report(
        'PASS signed-in path discovered using two isolated menu actions, member tab stayed unchanged',
      )
      return report({ done: true })
    }
    if (publicSites === 'related') {
      const logs = await chrome.tabs.create({ url: url + '/logs', active: false })
      const flows = await chrome.tabs.create({ url: url + '/flows', active: true })
      await until(
        async () =>
          (await chrome.tabs.get(flows.id)).status === 'complete' &&
          (await chrome.tabs.get(logs.id)).status === 'complete',
        'related tabs',
      )
      await loadTabs(false, true)
      $('tab').value = flows.id
      $('tab').dispatchEvent(new Event('change'))
      $('goal').value =
        'Проведи мини-обзор в трёх шагах. Покажи здесь «Настройки», потом в другой уже открытой вкладке «Журнал» покажи кнопку обзора, затем верни меня сюда и покажи «Каталог курсов». Проверь обе вкладки сам до начала урока, без справки. Сами кнопки нажимать не надо.'
      $('form').requestSubmit()
      await until(() => !busy && requests.length, 'related overview')
      await report(['related journey', lesson?.steps.map((s) => [s.instruction, s.target, s.event]), trace])
      check(
        destination?.live &&
          destination.guides?.map((p) => p.tab).join() === [flows.id, logs.id, flows.id].join(),
        'missing related tab plan',
      )
      check((await active()) === flows.id, 'left original tab while planning')
      check(
        observations.every((v) => !v.localPage && !JSON.stringify(v).includes('documentId')),
        'local reference in model input',
      )
      for (const [i, tab] of [
        [1, logs],
        [2, flows],
      ]) {
        await $('next').onclick()
        await until(() => index === i && !$('showTab').hidden, 'transfer prompt')
        check((await active()) !== tab.id, 'activated without confirmation')
        await $('showTab').onclick()
        await until(
          () => destination.live && destination.tab === tab.id && index === i && $('showTab').hidden,
          'resume step',
        )
        check((await active()) === tab.id, 'wrong tab')
      }
      await report(
        'PASS real Codex inspected both pages first, Flows → Журнал → Flows after explicit transfers',
      )
      return report({ done: true })
    }
    if (publicSites) {
      const dynamic = publicSites === 'dynamic'
      const delayed = publicSites === 'delayed' || dynamic
      const sites = delayed
        ? [
            [url + (dynamic ? '/handbook.php' : '/handbook'), 'Installation', 'Verify environment'],
            [url + (dynamic ? '/studio.aspx' : '/studio'), 'Tools', 'Palette'],
            [url + '/resources', 'Resources', 'Palette editor'],
          ]
        : [
            ['https://www.iana.org/about', 'Domains', 'Reserved Domains'],
            ['https://developer.mozilla.org/en-US/', 'Tools', 'Color mixer'],
            ['https://www.w3.org/', 'Resources', 'Validators & tools'],
          ]
      for (const [href, menu, name] of sites) {
        const source = await chrome.tabs.create({ url: href, active: true })
        await until(async () => (await chrome.tabs.get(source.id)).status === 'complete', 'load ' + href)
        await pause(delayed ? 2100 : 800)
        await loadTabs(false, true)
        $('tab').value = source.id
        $('tab').dispatchEvent(new Event('change'))
        events.length = observations.length = 0
        labels.clear()
        trace.length = 0
        $('goal').value = 'Где на сайте найти «' + name + '»? Покажи путь по интерфейсу без поиска в справке.'
        $('form').requestSubmit()
        await until(() => !busy, 'public journey')
        const path = lesson?.steps.map((s) => s.target)
        const has = (items, label) => items?.some((i) => i.label === label || has(i.menu, label))
        const preview = observations.some((v) => v.navigation === 'menuPreview' && has(v.items, name))
        await report([
          href,
          path,
          preview ? 'menu structure' : 'live transition',
          trace,
          events.map((e) => [e.kind, e.state, e.reason]),
        ])
        if (publicSites === 'strict' || delayed)
          check(!preview && observations.some((o) => o.tab > 0), 'no verified transition')
        check(destination?.live && path.includes(menu) && path.at(-1) === name, $('chat').innerText)
        for (const [i, step] of lesson.steps.entries()) {
          check(
            observations.some((v) => has(v.items, step.target)),
            step.target,
          )
          if (i < path.length - 1) {
            const expected = delayed && name === 'Palette' && !i ? 'hover' : 'click'
            check(step.event === expected, ['incorrect gesture', step.event, expected])
          }
        }
        if (delayed) {
          check((await chrome.tabs.get(source.id)).url === href, 'navigated in original')
          if (name === 'Palette editor') {
            // After Menu the selected tab's hidden structure already names
            // the target. A second isolated action must actually reveal it.
            const opened = observations.filter(o => o.navigation === 'isolated')
            check(path.join('/') === 'Menu/Resources/Palette editor', path)
            check(has(opened[0]?.pageMenu, name) && !has(opened[0]?.items, name), trace)
            check(opened[1]?.items.some(i => i.appeared && i.label === name), trace)
            check(lesson.steps.at(-1).menuCheck !== 'preview', 'ignored verified submenu')
            const [original] = await chrome.scripting.executeScript({
              target: { tabId: source.id },
              func: () => ['sections', 'tools'].every(id => document.getElementById(id).hidden),
            })
            check(original.result, 'opened nested menu in original')
          }
          if (name === 'Palette') {
            check(path.join('/') === 'Tools/Colors/Palette', path)
            const [original] = await chrome.scripting.executeScript({
              target: { tabId: source.id },
              func: () =>
                document.getElementById('colors').hidden && document.getElementById('palette').hidden,
            })
            check(original.result, 'opened menu in original')
          }
        }
        check(lesson.steps.at(-1).event === 'manual', 'should not click destination')
        check(
          preview
            ? lesson.steps.at(-1).menuCheck === 'preview' && lesson.steps.at(-1).why.includes('проверить, открывается')
            : observations.some((o) => o.tab > 0 && o.items?.some((i) => i.label === name)),
          'missing proof',
        )
        check(
          !events.some((e) => e.state === 'failed' || e.kind === 'search'),
          'unexpected search or failure',
        )
        check((await active()) === source.id, 'moved focus')
        await $('newChat').onclick()
        await pause(550)
        check((await chrome.tabs.query({ url: href })).length === 1, 'leaked background tab')
        await chrome.tabs.remove(source.id)
      }
      return report({ done: true })
    }
    await chrome.tabs.create({ url: url.replace('127.0.0.1', 'localhost') + '/other', active: false })
    const source = await chrome.tabs.create({ url: url + '/flows', active: false })
    const originalIntact = async () => {
      const [original] = await chrome.scripting.executeScript({
        target: { tabId: source.id },
        func: () => document.getElementById('x').hidden && !localStorage.getItem('touched'),
      })
      check(original.result, 'modified original')
    }
    const other = await chrome.tabs.create({ url: url + '/logs', active: true })
    await until(async () => (await chrome.tabs.get(other.id)).status === 'complete', 'active tab')
    await until(async () => {
      await loadTabs(false, true)
      return ['Журнал', 'Flows | Kestra', 'Чужой сайт'].every((title) => tabs.some((t) => t.title === title))
    }, 'carousel list')
    await pause(500)
    const selectedTab = tabs.find((t) => t.title === 'Flows | Kestra')
    check(selectedTab, [
      'no selected page',
      tabs.map((t) => t.title),
      (await chrome.tabs.query({})).map((t) => t.title),
      $('error').innerText,
    ])
    $('tab').value = selectedTab.id
    $('tab').dispatchEvent(new Event('change'))
    check(
      document.querySelector('.orbitTitle').textContent === 'Flows | Kestra' && (await active()) === other.id,
      'context',
    )
    const question = 'объясни мне что это за инструмент вкратце'
    $('goal').value = question
    $('form').requestSubmit()
    await until(() => !busy && requests.length, 'direct reply')
    const text = $('chat').innerText
    check(text.includes('Kestra') && $('clarify').hidden && $('tutor').hidden, text)
    const payload = requests[0]
    check(
      payload.pageTitle === 'Flows | Kestra' &&
        payload.app === 'Сайт 127.0.0.1' &&
        payload.goal === question &&
        payload.computer === true &&
        !payload.labels.length &&
        !/http|Журнал|Чужой|\/flows|secret/.test(JSON.stringify(payload)),
      payload,
    )
    check(events.length === 0 && observations.length === 0, events)
    await report(['PASS selected inactive carousel context, direct answer, no tools', text])

    if (live) {
      $('goal').value =
        'На этой странице есть нестандартный раздел. Проверь интерфейс и покажи, как открыть вкладку со списком курсов. Уточни точное название кнопки заказа доступа, не нажимая её. Также сверь по соседней открытой вкладке «Журнал», как называется кнопка обзора.'
      $('form').requestSubmit()
      await until(() => !busy && requests.length > 1, 'onboarding')
      await report([
        'Live steps',
        lesson?.steps.map((s) => [s.instruction, s.target]),
        events.map((e) => [e.kind, e.state, e.reason]),
      ])
      check(JSON.stringify(lesson).includes('Хочу учиться'), $('chat').innerText)
      check(
        lesson.steps.some((s) => s.target === 'Хочу учиться' && s.event === 'manual'),
        'incorrect access target',
      )
      check(!events.some((e) => e.state === 'failed'), 'unexpected failed operation')
      check(
        events.some((e) => e.kind === 'computer' && e.state === 'done' && e.detail.includes('Переход')),
        events,
      )
      check(
        events.some((e) => e.kind === 'tabs' && e.state === 'done'),
        events,
      )
      check(
        observations.some((v) => v.items?.some((i) => i.label === 'Обзор запусков')),
        'missing second tab observation',
      )
      check(!/secret|private|Чужой сайт|https?:|\/flows/.test(JSON.stringify(observations)), 'unrelated data')
      check((await active()) === other.id && !$('showTab').hidden, 'lesson displaced user')
      await $('showTab').onclick()
      check((await active()) === source.id && destination?.live, 'lesson did not open on pinned tab')
    } else {
      let port, selected
      function session(t) {
        port?.disconnect()
        port = chrome.runtime.connect({ name: 'hostess-computer' })
        selected = { tab: t.id, page: t.page }
      }
      const call = (op, args = {}) =>
        new Promise((resolve, reject) => {
          function done(v) {
            clearTimeout(timer)
            port.onMessage.removeListener(done)
            resolve(v)
          }
          const timer = setTimeout(() => reject(Error('timeout ' + op)), 16400)
          port.onMessage.addListener(done)
          port.postMessage({ selected, command: { op, token: crypto.randomUUID(), ...args } })
        })
      if (!capture) {
        const foreign = tabs.find((t) => t.title === 'Чужой сайт')
        await panel.siteAccess(foreign)
        check(!$('siteSettings').hidden && $('siteHost').textContent === 'localhost'
          && $('siteGrant').getAttribute('aria-checked') === 'false', 'site grant')
        session(foreign)
        check((await call('inspect', { tab: 0 })).needsAccess, 'missing permission')
      }
      session(selectedTab)
      const list = await call('tabs')
      check(
        list.tabs
          ?.map((t) => t.title)
          .sort()
          .join(',') === 'Flows | Kestra,Журнал',
        list,
      )
      const related = list.tabs.find((t) => t.title === 'Журнал')
      const logs = await call('inspect', { tab: related.tab })
      check(JSON.stringify(logs).includes('Обзор запусков'), logs)
      const first = await call('inspect', { tab: 0 })
      check(first.items && !first.screen && !/secret|private|https?:|\/settings/.test(JSON.stringify(first)), first)
      check(
        first.items
          .filter((i) => i.target)
          .map((i) => i.label)
          .join(',') === 'Настройки,Мастерская,Внешний вид,Каталог курсов,Найти шаблон',
        first,
      )
      check((await call('screenshot')).error, 'captured another page')
      check((await call('open', { tab: 0, target: 'made-up' })).error, 'invalid target')
      const link = first.items.find((i) => i.label === 'Настройки').target
      // A tour can read the rest of the page and revisit its first screen
      // before opening the sections it queued from the initial observation.
      await call('inspect', { tab: 0, offset: 80 })
      const refreshed = await call('inspect', { tab: 0 })
      const settings = await call('open', { tab: 0, target: link })
      check(JSON.stringify(settings).includes('Отображение ленты'), settings)
      check(refreshed.items.find(i => i.label === 'Настройки').target === link, 'replaced an unused target')
      check(!settings.preview && !settings.png, 'snapshot leaked into open response')
      check(
        /^iVBOR/.test((await call('screenshot', { tab: settings.tab })).png),
        'masked destination screenshot',
      )
      check((await call('open', { tab: 0, target: link })).reason === 'expiredTarget', 'repeated target')
      await report('PASS unused section survives pagination and a fresh read, used target stays invalid')
      check(
        first.items.some((i) => i.label === 'Найти шаблон'),
        'open shadow root missing',
      )
      const theme = (await call('inspect', { tab: 0 })).items.find((i) => i.label === 'Внешний вид')
      const preferences = await call('open', { tab: 0, target: theme.target })
      check(
        preferences.items?.some((i) => i.label === 'Системная тема'),
        preferences,
      )
      const item = (await call('inspect', { tab: 0 })).items.find((i) => i.label === 'Каталог курсов')
      const after = await call('open', { tab: 0, target: item.target })
      check(
        after.items.some((i) => i.label === 'Хочу учиться' && i.appeared && !i.target),
        after,
      )
      check(
        after.items.some((i) => i.label === 'Заказать' && !i.appeared && !i.target),
        after,
      )
      check(!after.preview && !after.png, 'preview leaked into observation')
      check(
        (await call('screenshot', { tab: related.tab })).reason === 'image',
        'a live sibling was captured',
      )
      const menu = await call('screenshot', { tab: after.tab })
      check(/^iVBOR/.test(menu.png), menu.error)
      const bitmap = await createImageBitmap(await (await fetch('data:image/png;base64,' + menu.png)).blob())
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
      const ctx = canvas.getContext('2d')
      ctx.drawImage(bitmap, 0, 0)
      const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height).data
      const count = pixels.reduce((n, c, i) => n + (i % 4 === 0 && c !== 238), 0)
      check(
        count > 10 && count < (bitmap.width * bitmap.height) / 3,
        'masked preview has no visible controls or exposes its background',
      )
      bitmap.close()
      await report(
        'PASS masked menu image from saved isolated state, no active tab capture or sibling capture',
      )
      check((await active()) === other.id, 'changed focus')
      await originalIntact()
      await report('PASS scoped tabs, isolated link and tab click, protected controls, stale handles, focus')
      if (!capture) {
        const inert = (await call('inspect', { tab: 0 })).items.find((i) => i.label === 'Найти шаблон')
        const noise = await call('open', { tab: 0, target: inert.target })
        check(noise.reason === 'unchanged' && !noise.items, noise)
        check((await active()) === other.id, 'changed focus after inert click')
        await report('PASS inert button with delayed CSS change through extension port returns unchanged')
      }
      if (capture) {
        await chrome.tabs.update(source.id, { active: true })
        await pause(350)
        const view = await call('inspect', { tab: 0, withPreview: true })
        check(view.screen?.kind === 'masked' && /^iVBOR/.test(view.screen.png), 'missing automatic masked capture')
        check(!view.items.some(item => item.bounds || item.layout), 'leaked layout coordinates')
        check(!(await call('inspect', {tab:0, withPreview:true})).screen, 'repeated automatic capture')
        await pause(600)
        const screenshot = await call('screenshot')
        check(/^iVBOR/.test(screenshot.png), screenshot.error)
        await report('PASS masked capture of active selected page')
      }
      await chrome.tabs.reload(source.id)
      await pause(400)
      check((await call('screenshot', { tab: after.tab })).error, 'image survived page change')
      check((await call('inspect', { tab: 0 })).error, 'old document id')
      port.disconnect()
    }
    await pause(500)
    const pages = await chrome.tabs.query({})
    check(pages.filter((t) => t.url.startsWith(url + '/')).length === 2, 'leaked temp tabs')
    await originalIntact()
    await report({ done: true })
  } catch (e) {
    await report({ error: String(e) + ' ' + e.stack })
  }
}

async function run() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const url = 'http://127.0.0.1:' + server.address().port
  const capture = !!process.env.HOSTESS_TEST_CAPTURE
  const publicSites = live && process.env.HOSTESS_PUBLIC
  const ext = path.join(dir, 'Extension')
  require('./fixture-extension.cjs')(ext, { endpoint: live ? endpoint : url })
  const manifest = require(path.join(ext, 'manifest.json'))
  manifest.permissions.push('tabs')
  delete manifest.optional_permissions
  if (capture) manifest.host_permissions.push('<all_urls>')
  if (publicSites && !['delayed', 'dynamic', 'related', 'member'].includes(publicSites))
    manifest.host_permissions.push(
      'https://developer.mozilla.org/*',
      'https://www.w3.org/*',
      'https://www.iana.org/*',
    )
  fs.writeFileSync(path.join(ext, 'manifest.json'), JSON.stringify(manifest))
  const backend = live ? endpoint : url
  const main = path.join(ext, 'ui/main.js')
  const discovery = path.join(ext, 'discovery.js')
  fs.writeFileSync(discovery, fs.readFileSync(discovery, 'utf8').replaceAll('http://127.0.0.1:41687', url))
  fs.writeFileSync(
    main,
    fs.readFileSync(main, 'utf8').replaceAll('http://127.0.0.1:41687', backend) +
      '\n;(' +
      scenario.toString() +
      ')(...' +
      JSON.stringify([url, backend, live, capture, publicSites]) +
      ')\n',
  )
  fs.appendFileSync(
    path.join(ext, 'worker.js'),
    "\nchrome.runtime.onInstalled.addListener(()=>chrome.tabs.create({url:chrome.runtime.getURL('ui/index.html')}))\n",
  )
  const browser = spawn(
    process.env.CHROME,
    [
      '--headless=new',
      ...(publicSites && !process.env.HOSTESS_NARROW ? ['--window-size=1440,950'] : []),
      '--disable-background-timer-throttling',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--user-data-dir=' + path.join(dir, 'profile'),
      '--disable-extensions-except=' + ext,
      '--load-extension=' + ext,
      'about:blank',
    ],
    { stdio: 'ignore' },
  )
  const closed = new Promise((resolve) => browser.once('close', resolve))
  browser.on('error', reject)
  const timeout = setTimeout(() => reject(Error('browser timeout')), live ? 335000 : 39000)
  try {
    await result
    if (publicSites === 'member') {
      assert(memberRequests[0] && memberRequests.includes(false))
      assert.equal(memberRequests.filter(Boolean).length, 2, 'expected only initial load and one menu read')
      console.log(
        'PASS guest profile received HTTP 401, original session used only for page menu and one read',
      )
    }
    assert(
      !log.some((l) => l.startsWith('POST') || l.includes('/unsafe') || /delete|private|\/install/.test(l)),
      JSON.stringify(log),
    )
    console.log('PASS original unchanged, no POST, no temporary tabs in the original profile')
  } finally {
    clearTimeout(timeout)
    browser.kill()
    await closed
  }
}
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => {
    server.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
