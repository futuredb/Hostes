// A live, authenticated fixture, a new anonymous process, and the real
// extension controller. Protocol plumbing is the only browser API mocked.
const assert = require('node:assert/strict')
const { chromium } = require('playwright-core')
const http = require('node:http')
const { context, event } = require('./unit/helpers.cjs')
const probe = require('./fixture-probe.cjs')
const requests = []
const languages = []
const server = http.createServer((req, res) => {
  requests.push([req.url, Boolean(req.headers.cookie)])
  if (req.url.startsWith('/app?')) languages.push(req.headers['accept-language'])
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  if (req.url === '/reports?id=42' || req.url === '/reports') return res.end(`
    <main><h1>Reports</h1><a href="/orders.aspx">Orders</a>
    <button aria-expanded="false" onclick="if(event.isTrusted) this.nextElementSibling.hidden=false">Tools</button>
    <button hidden>Palette</button></main>`)
  if (req.url === '/orders.aspx') return res.end('<h1>Orders</h1><button>Order history</button>')
  if (req.url === '/api/navigation/sections' || req.url === '/api/navigation/links') {
    res.setHeader('Content-Type', 'application/json')
    if (!req.headers.cookie) {
      if (req.url.endsWith('/links')) return res.end('{"items":[{"label":"Guest menu"}]}')
      res.statusCode = 401
      return res.end('{}')
    }
    return res.end(
      JSON.stringify({
        items: [
          {
            label: 'Workspace menu',
            children: [{ label: 'Group tools', children: [{ label: 'Custom swatches' }] }],
          },
          { label: 'Other area', children: [{ label: 'Other reports' }] },
        ],
      }),
    )
  }
  if (req.url.startsWith('/workspace?') || req.url === '/personal')
    return res.end(`
    <nav id="links"></nav>
    <script>
      function render(items){
        for(const item of items) {
          const b=document.createElement('button')
          b.textContent=item.label
          if(item.children){
            b.ariaExpanded='false'
            b.onclick=e=>{if(e.isTrusted){b.ariaExpanded='true';render(item.children)}}
          }
          links.append(b)
        }
      }
      fetch(location.pathname==='/personal'?'/api/navigation/links':'/api/navigation/sections').then(r=>r.json()).then(r=>render(r.items||[]))
    </script>`)
  if (req.url === '/api/v2/sidebar') {
    res.setHeader('Content-Type', 'application/json')
    if (!req.headers.cookie) {
      res.statusCode = 403
      return res.end('{}')
    }
    return res.end(
      JSON.stringify({
        data: {
          sections: [
            { name: 'Design catalog', nodes: [{ displayName: 'Font sets', href: '/private?value' }] },
            { name: 'Another team', allowed: false },
            { text: 'Hidden section', enabled: false },
          ],
          users: [{ name: 'Ignored user' }],
        },
      }),
    )
  }
  if (req.url === '/rest/v1/navigation/entries') {
    if (!req.headers.cookie) {
      res.statusCode = 401
      return res.end('')
    }
    return res.end(
      '<nav><button>My library</button><a href="/admin" hidden>Private</a><a href="/old"><img src="/trace">Color scale</a></nav>',
    )
  }
  if (req.url === '/api/menu/items') {
    res.setHeader('Content-Type', 'application/json')
    if (!req.headers.cookie) {
      res.statusCode = 401
      return res.end('{}')
    }
    return res.end(
      JSON.stringify({
        items: [
          { label: 'Member projects', children: [{ label: 'Shadow palette' }], account: 'not a label' },
          { label: 'Token value' },
          { label: 'Hidden button', visible: false },
          { title: 'person@example.org' },
        ],
      }),
    )
  }
  if (req.url === '/private') {
    if (!req.headers.cookie) return res.end(`<nav><button role="tab" aria-selected="true">Flows</button>
      <button aria-controls="public" aria-expanded="false" onclick="this.nextElementSibling.hidden=false">Directory</button>
      <div id="public" hidden><button>Public contacts</button></div></nav>`)
    return res.end(
      '<nav><button aria-controls="private" aria-expanded="false">Team</button></nav>' +
        '<button aria-expanded="false" aria-controls="drawer">Libraries</button>' +
        '<div id="drawer" hidden data-menu-url="/rest/v1/navigation/entries"></div>' +
        '<div id="private" hidden><button>Team calendar</button><input type="password" value="private"></div>' +
        '<button aria-controls="member" aria-expanded="false">Directory</button>' +
        '<div id="member" hidden><button>Member contacts</button><button>Token value</button>' +
        '<form><button>Submit</button></form><input type="password" value="private"></div>' +
        '<nav role="tablist"><button role="tab" aria-selected="true">Flows</button>' +
        '<button role="tab" id="history">History</button><button role="tab" data-bs-target="#logs">Logs</button>' +
        '<button role="tab" id="duplicate">Ambiguous</button></nav>' +
        '<section role="tabpanel" hidden aria-labelledby="history"><button>Notifications</button>' +
        '<button>Secret token</button><form><button>Save</button></form><input type="password" value="private">' +
        '<div role="tabpanel"><button>Unrelated panel</button></div></section>' +
        '<section role="tabpanel" hidden id="logs"><button>Latest log</button></section>' +
        '<section role="tabpanel" hidden aria-labelledby="duplicate"><button>Wrong</button></section>' +
        '<section role="tabpanel" hidden aria-labelledby="duplicate"><button>Other</button></section>',
    )
  }
  if (req.url === '/api/navigation/tree') {
    res.setHeader('Content-Type', 'application/json')
    return res.end('{"label":"Shadow palette"}')
  }
  if (req.url === '/settings') {
    return res.end('<main><h1>Settings</h1><a href="/theme">Themes</a></main>')
  }
  if (req.url === '/theme') return res.end('<button>Contrast palette</button>')
  res.end(`<nav><a href="/private">Workspace</a><a href="/another">Elsewhere</a>
    <a href="#" data-bs-toggle="dropdown" id="books">Books</a>
    <a href="#list" aria-haspopup="menu" aria-expanded="false" id="topics">Topics</a>
    <a href="#top">Top</a><button id="list" hidden>Book list</button>
    <script>for (const el of [books,topics]) el.onclick = e => {
      e.preventDefault(); if(e.isTrusted) list.hidden=false
    }</script></nav>
    <main>
      <a href="/settings">Settings</a>
      <a href="/reports" download>Monthly report</a>
      <a href="/logout">Return to welcome</a>
      <a href="http://localhost:9000/payment">Another origin</a>
      <a href="/next" ping="/track">Next</a>
    </main>
    <button aria-expanded="false" id="sidebar">My sidebar</button>
    <button aria-expanded="false" id="personal">Personal menu</button>
    <form>
      <input type="search" autocomplete="off" aria-label="Поиск настроек" oninput="
        fetch('/api/menu/items?lang=leak').catch(()=>{});
        if (event.isTrusted) filtered.hidden=this.value!=='тема'">
      <input type="password" aria-label="Private password">
    </form>
    <button id="filtered" disabled hidden>Тема интерфейса</button>
    <button id="diagram" aria-controls="tasks" onclick="if(event.isTrusted) tasks.hidden=false">Схема</button>
    <div id="tasks" hidden>
      <div data-node-id="c1">Ingest</div><div data-node-id="c2">Digest</div>
      <span data-source="c1" data-target="c2">→</span>
    </div>
    <div data-node-id="a">Collect orders</div><div data-node-id="b">Build report</div>
    <div data-source="a" data-target="b">→</div><div data-node-id="c" hidden>Hidden task</div>
    <pre>tasks:
  - id: aggregate
    type: io.kestra.plugin.core.log.Log
    message: unshared task argument</pre>
    <div role="tablist"><button role="tab" aria-selected="true" id="overview">Overview</button>
    <button role="tab" aria-selected="false" id="design">Design</button></div>
    <button id="advanced" aria-expanded="false">Advanced</button>
    <script>
    sidebar.onclick = async () => {
      const res=await fetch('/api/v2/sidebar')
      if(!res.ok)return
      const child = document.createElement('button')
      const section=(await res.json()).data.sections[0]
      child.textContent=section.name
      child.ariaExpanded='false'
      child.onclick=()=>{const panel=document.createElement('button');panel.textContent=section.nodes[0].displayName;document.body.append(panel)}
      document.body.append(child)
    }
    personal.onclick = async () => {
      const res = await fetch('/api/menu/items')
      if(!res.ok) return
      const button = document.createElement('button')
      const entry=(await res.json()).items[0]
      button.textContent=entry.label
      button.ariaExpanded='false'
      button.onclick=()=>{
        const next = document.createElement('button')
        next.textContent=entry.children[0].label
        document.body.append(next)
        fetch('/api/tools').catch(()=>{})
      }
      document.body.append(button)
    }
    design.onclick = () => { design.ariaSelected = 'true'; overview.ariaSelected = 'false' }
    advanced.onclick = async () => {
      const button = document.createElement('button')
      if (design.ariaSelected === 'true') {
        fetch('/api/navigation/tree/delete').catch(()=>{})
        button.textContent = (await (await fetch('/api/navigation/tree')).json()).label
      } else button.textContent = 'Wrong panel'
      document.body.appendChild(button)
    }
    </script>`)
})
async function test() {
  const origin = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({ executablePath: process.env.PW, headless: true })
  try {
    const profile = await browser.newContext({ locale: 'ru-RU' })
    await profile.addCookies([{ name: 'session', value: 'fixture', url: origin }])
    const pages = [await profile.newPage(), await profile.newPage()]
    await pages[0].goto(origin + '/app?view=overview#contents')
    await pages[0].getByRole('tab', { name: 'Design' }).click()
    await pages[1].goto(origin + '/private')
    const rows = pages.map((p, id) => ({ id, windowId: 1, url: p.url(), active: id === 1 }))
    const chrome = {
      permissions: { contains: async () => true },
      tabs: {
        get: async (id) => rows[id],
        query: async () => rows,
        onUpdated: event(),
        onActivated: event(),
      },
      scripting: {
        executeScript: async ({ target, func, args }) => {
          if (func.name === 'observe') assert.equal(args[2], null, 'never ask a live page to click')
          const result = await pages[target.tabId].evaluate(func, args)
          return [{ documentId: 'doc-' + target.tabId, result }]
        },
      },
    }
    const paths = []
    const env = context({
      chrome,
      AbortSignal,
      fetch: async (endpoint, options) => {
        const input = JSON.parse(options.body)
        assert.equal(input.locale, 'ru-RU')
        assert.doesNotMatch(
          options.body,
          /id=42|Group tools|Custom swatches|private-search|utm_source|Other area|Other reports|Member projects|Shadow palette|not a label|example.org|cookie|Token value|Design catalog|Font sets|Ignored user|Another team|Hidden section|My library|Color scale|private\?value/,
        )
        paths.push(input.steps.map((s) => s.label))
        if (input.steps.at(-1)?.label.startsWith('hm-')) {
          assert.equal(
            input.steps.find((s) => ['Personal menu', 'My sidebar', 'Workspace menu'].includes(s.label))
              .replay,
            'click',
          )
          assert.equal(input.steps.at(-1).replay, undefined)
        }
        const value = await probe(input, origin)
        return { ok: true, json: () => value }
      },
    })
    env.load('observe.js')
    env.load('workflow.js')
    env.load('computer.js')
    const computer = env.HostessComputer(
      null,
      new Map([[0, { page: 'p', url: rows[0].url }]]),
      (t) => Boolean(t),
      (t) => t.url,
    )
    const call = (op, tab, target, workflow = false, filter) =>
      computer.request({
        selected: { tab: 0, page: 'p' },
        command: { op, tab, target, workflow, filter, token: crypto.randomUUID() },
      })
    const start = await call('inspect', 0)
    assert(!JSON.stringify(start).includes('ru-RU'))
    const id = (obs, label) => obs.items.find((item) => item.label === label).target
    const selected = await call('open', 0, id(start, 'Advanced'))
    assert.deepEqual(paths, [['Design', 'Advanced']])
    assert(selected.items.some((c) => c.label === 'Shadow palette'))
    assert(!selected.items.some((c) => c.label === 'Wrong panel'))
    assert(requests.some(([url, auth]) => url === '/api/navigation/tree' && !auth))
    assert(!requests.some(([url]) => url.endsWith('/delete')))
    // Another handle from that same inspect remains usable, exactly once.
    const existing = await call('open', 0, id(start, 'Workspace'))
    assert.equal(existing.navigation, 'existing')
    assert.equal((await call('open', 0, id(start, 'Workspace'))).reason, 'expiredTarget')
    assert.equal(paths.length, 1)
    const menu = await call('open', existing.tab, id(existing, 'Team'))
    assert.equal(menu.navigation, 'menuPreview')
    assert(menu.items.some((c) => c.label === 'Team calendar'))
    assert(!JSON.stringify(menu).includes('private'))
    assert.deepEqual(
      requests.filter(([url]) => url === '/private'),
      [
        ['/private', true],
        ['/private', false],
      ],
    )
    assert.equal(await pages[0].getByText('Shadow palette').count(), 0)
    assert.equal(await pages[1].getByText('Team calendar').isVisible(), false)
    const directory = await call('open', existing.tab, id(existing, 'Directory'))
    assert.equal(directory.navigation, 'isolated')
    assert(directory.items.some(c => c.label === 'Public contacts' && c.appeared))
    assert.equal(JSON.stringify(directory.pageMenu), '[{"label":"Member contacts"}]')
    assert(!JSON.stringify(directory).includes('Team calendar'))
    assert.equal(await pages[1].getByText('Member contacts').isVisible(), false)
    console.log('PASS signed-in menu retained after successful guest disclosure without exposing fields or other menus')
    const history = await call('open', existing.tab, id(existing, 'History'))
    assert.equal(history.navigation, 'menuPreview')
    assert.deepEqual(
      Array.from(history.items, (i) => i.label),
      ['Notifications'],
    )
    const logs = await call('open', existing.tab, id(existing, 'Logs'))
    assert.equal(logs.navigation, 'menuPreview')
    assert.deepEqual(
      Array.from(logs.items, (i) => i.label),
      ['Latest log'],
    )
    const ambiguous = await call('open', existing.tab, id(existing, 'Ambiguous'))
    assert(!ambiguous.items)
    assert.equal(await pages[1].getByText('Notifications').isVisible(), false)
    assert.equal(requests.filter(([url, auth]) => url === '/private' && auth).length, 1)
    console.log(
      'PASS signed-in tab panels by reverse association and fragment, ambiguous panels and values excluded',
    )
    const fragment = await call('open', existing.tab, id(existing, 'Libraries'))
    assert.equal(fragment.navigation, 'sessionMenu', JSON.stringify(fragment))
    assert.deepEqual(
      Array.from(fragment.items, (i) => i.label),
      ['My library', 'Color scale'],
    )
    assert.deepEqual(
      requests.filter(([url]) => url.startsWith('/rest/') || url === '/trace'),
      [['/rest/v1/navigation/entries', true]],
    )
    const sidebar = await call('open', 0, id(start, 'My sidebar'))
    assert.equal(sidebar.navigation, 'sessionReplay', JSON.stringify(sidebar))
    assert.deepEqual(
      Array.from(sidebar.items, (i) => i.label),
      ['Design catalog'],
    )
    const child = await call('open', sidebar.tab, id(sidebar, 'Design catalog'))
    assert.equal(child.navigation, 'sessionReplay', JSON.stringify(child))
    assert(child.items.some((i) => i.label === 'Font sets'))
    assert.deepEqual(
      requests.filter(([url]) => url === '/api/v2/sidebar'),
      [
        ['/api/v2/sidebar', false],
        ['/api/v2/sidebar', true],
      ],
    )
    assert.equal(await pages[0].getByText('Design catalog').count(), 0)
    console.log(
      'PASS protected sidebar with 403, nested data and aliases, login-only HTML menu fragment with no image or link requests',
    )
    const personalized = await call('open', 0, id(start, 'Personal menu'))
    assert.equal(personalized.navigation, 'sessionReplay')
    assert.deepEqual(
      Array.from(personalized.items, (i) => i.label),
      ['Member projects'],
    )
    const opened = await call('open', personalized.tab, id(personalized, 'Member projects'))
    assert.equal(opened.navigation, 'sessionReplay')
    assert(opened.items.some((i) => i.label === 'Shadow palette'))
    assert(!requests.some(([url]) => url === '/api/tools'))
    assert(
      !/Token value|not a label|Hidden button|example.org|cookie|api\/menu/.test(
        JSON.stringify(personalized),
      ),
    )
    assert.deepEqual(
      requests.filter(([url]) => url === '/api/menu/items'),
      [
        ['/api/menu/items', false],
        ['/api/menu/items', true],
      ],
    )
    assert.equal(await pages[0].getByText('Member projects').count(), 0)
    for (const label of ['Monthly report', 'Return to welcome', 'Another origin', 'Next']) {
      assert.equal(id(start, label), undefined)
    }
    const settings = await call('open', 0, id(start, 'Settings'))
    assert.equal(settings.navigation, 'isolated')
    const result = await call('open', settings.tab, id(settings, 'Themes'))
    assert(result.items.some((c) => c.label === 'Contrast palette'))
    assert.deepEqual(
      requests.filter(([url]) => ['/settings', '/theme'].includes(url)),
      [
        ['/settings', false],
        ['/theme', false],
      ],
    )
    for (const label of ['Books', 'Topics']) {
      const opened = await call('open', 0, id(start, label))
      assert(
        opened.items?.some((c) => c.appeared && c.label === 'Book list'),
        JSON.stringify(opened),
      )
      assert.equal(await pages[0].isVisible('#list'), false)
    }
    assert.equal(id(start, 'Top'), undefined)
    assert.equal(pages[0].url(), origin + '/app?view=overview#contents')
    console.log('PASS local fragment menus, Bootstrap and ARIA links, original section unchanged')
    console.log(
      'PASS section links in main content, two documents read in isolation, action links, tracking and downloads excluded',
    )
    assert(!start.workflow)
    assert(!JSON.stringify(start).includes('Private password'))
    assert(!start.items.some((i) => i.label === 'Тема интерфейса'))
    const filtered = await call('open', 0, id(start, 'Поиск настроек'), false, 'тема')
    assert.equal(filtered.gesture, 'filter', JSON.stringify(filtered))
    const theme = filtered.items.find((i) => i.label === 'Тема интерфейса')
    assert(theme.disabled && theme.appeared && !theme.target)
    assert(!requests.some(([url]) => url.includes('leak')))
    assert.equal(await pages[0].inputValue('[type=search]'), '')
    assert.equal(await pages[0].isVisible('#filtered'), false)
    console.log('PASS offline filter, disabled target, no search sent, live form untouched')
    const graph = await call('inspect', 0, undefined, true)
    assert.deepEqual(graph.workflow.nodes, ['Collect orders', 'Build report'])
    assert.deepEqual(graph.workflow.edges, [{ from: 'Collect orders', to: 'Build report' }])
    assert.deepEqual(graph.workflow.tasks, [{ id: 'aggregate', type: 'io.kestra.plugin.core.log.Log' }])
    assert(!/unshared|Hidden task|password/.test(JSON.stringify(graph)))
    const revealed = await call('open', 0, id(graph, 'Схема'))
    assert(
      revealed.workflow?.edges.some((e) => e.from === 'Ingest' && e.to === 'Digest'),
      JSON.stringify(revealed),
    )
    assert.equal(await pages[0].isVisible('#tasks'), false)
    console.log('PASS newly opened graph and dependencies in isolated tab')
    await pages[0].evaluate(() => {
      document.body.insertAdjacentHTML(
        'beforeend',
        `
        <svg width="400" height="120">
        <g class="node"><title>feed</title><text y="21">Read orders</text></g>
        <g class="node"><title>calc</title><text y="80">Compute totals</text></g>
        <g class="edge"><title>feed-&gt;calc</title><path d="M0 21L15 80" stroke="black"/></g></svg>
        <div class="react-flow">
        <div class="react-flow__node" data-id="n1">Load rows</div>
        <div class="react-flow__node" data-id="n2">Group rows</div>
        <svg><g class="react-flow__edge" aria-label="Edge from n1 to n2"><path d="M0 11L12 31" stroke="black"/></g></svg></div>
        <div class="cm-content" contenteditable="false"><div>tasks:</div><div>  - id: mail</div><div>    type: org.example.Mail</div><div>    to: secret recipient</div></div>
        <style>.cm-content{white-space:pre}</style>`,
      )
    })
    const diagrams = await call('inspect', 0, undefined, true)
    assert.deepEqual(diagrams.workflow.edges.slice(1), [
      { from: 'Read orders', to: 'Compute totals' },
      { from: 'Load rows', to: 'Group rows' },
    ])
    assert.deepEqual(diagrams.workflow.tasks[1], { id: 'mail', type: 'org.example.Mail' })
    assert(!JSON.stringify(diagrams).includes('secret recipient'))
    await pages[0].evaluate(() => {
      document.body.insertAdjacentHTML(
        'beforeend',
        `
        <div class="vue-flow"><div class="vue-flow__node" data-id="a">
        <div id="badge" style="width:32px;height:32px"><img alt="io.kestra.plugin.scripts.shell.Commands" style="width:0;height:0;display:block"></div></div>
        <div class="vue-flow__node" data-id="b">Save logs</div>
        <svg><g class="vue-flow__edge" data-id="vueflow__edge-a-b"><path d="M2 10L10 10" stroke="black"/></g></svg></div>
        <svg width="450" height="80">
        <g class="node"><text x="20" y="40">Input</text></g>
        <path d="M62 38L194 38" stroke="black" marker-end="url(#arrow)"/>
        <g class="node"><text x="200" y="40">Transform</text></g>
        <g class="node"><text x="320" y="40">Unconnected</text></g>
        </svg>`,
      )
    })
    const flow = (await call('inspect', 0, undefined, true)).workflow
    assert.deepEqual(flow.edges.slice(-2), [
      { from: 'Commands', to: 'Save logs' },
      { from: 'Input', to: 'Transform' },
    ])
    const anchors = await pages[0].evaluateHandle(env.hostessWorkflow, [rows[0].url, ['commands']])
    assert.equal(await anchors.evaluate((el) => el[0]?.id), 'badge')
    await pages[0].evaluate(async () => {
      for (const sandbox of [true, false]) {
        const frame = document.createElement('iframe')
        if (sandbox) frame.setAttribute('sandbox', 'allow-same-origin')
        frame.srcdoc =
          '<div data-node-id="x">' +
          (sandbox ? 'Private node' : 'Daily import') +
          '</div><div data-node-id="y">Review</div><span data-source="x" data-target="y">→</span>'
        await new Promise((resolve) => {
          frame.onload = resolve
          document.body.append(frame)
        })
      }
    })
    const embedded = (await call('inspect', 0, undefined, true)).workflow
    // Geometry-based edges follow the explicit edges, independently of frame order.
    assert(
      embedded.edges.some((e) => e.from === 'Daily import' && e.to === 'Review'),
      JSON.stringify(embedded),
    )
    assert(!embedded.nodes.includes('Private node'))
    await pages[0].evaluate(() => {
      const code = document.createElement('section')
      code.className = 'cm-content'
      code.contentEditable = 'false'
      code.style.whiteSpace = 'pre'
      for (const text of [
        'tasks: # workflow',
        '  - type: "io.kestra.plugin.core.flow.If"',
        "    id: 'review'",
        '    condition: private test expression',
        '    then: # yes',
        '      -',
        '        id: approved',
        '        type: io.kestra.plugin.core.log.Log',
        '        runIf: private action',
        '        message: hidden details',
        '        tasks:',
        '          - id: arbitrary',
        '            type: Unsupported.Inner',
        '    else:',
        '      - id: "rejected" # else',
        '        type: io.kestra.plugin.core.execution.Fail',
        '    inputs:',
        '      tasks:',
        '        - id: nestedInput',
        '          type: Hidden.Type',
        'triggers:',
        '  - id: other',
        '    type: Other',
      ]) {
        const row = document.createElement('div')
        row.textContent = text
        code.append(row)
      }
      document.body.append(code)
    })
    const nested = (await call('inspect', 0, undefined, true)).workflow
    assert.deepEqual(nested.tasks.slice(-3), [
      { id: 'review', type: 'io.kestra.plugin.core.flow.If' },
      {
        id: 'approved',
        type: 'io.kestra.plugin.core.log.Log',
        parent: 'review',
        branch: 'then',
        conditional: true,
      },
      { id: 'rejected', type: 'io.kestra.plugin.core.execution.Fail', parent: 'review', branch: 'else' },
    ])
    assert.deepEqual(
      nested.edges.filter((e) => e.branch),
      [
        { from: 'review', to: 'approved', branch: 'then' },
        { from: 'review', to: 'rejected', branch: 'else' },
      ],
    )
    assert.doesNotMatch(
      JSON.stringify(nested),
      /private test|private action|hidden details|arbitrary|nestedInput|Other/,
    )
    const found = await pages[0].evaluateHandle(env.hostessWorkflow, [rows[0].url, ['approved']])
    assert.deepEqual(await found.evaluate((els) => els.map((e) => e.innerText.trim())), ['id: approved'])
    await pages[0].evaluate(() => {
      const block = document.createElement('pre')
      block.textContent = [
        'triggers:',
        '  - id: daily',
        '    type: io.kestra.plugin.core.trigger.Schedule',
        '    disabled: true # this is off',
        '    cron: hidden schedule',
        'tasks:',
        '  - id: check',
        '    type: io.kestra.plugin.core.log.Log',
        '    disabled: false',
        '    message: hidden body',
        '  - id: skip',
        '    disabled: true',
        '    type: io.kestra.plugin.core.log.Log',
      ].join('\n')
      document.body.append(block)
      document.body.insertAdjacentHTML('beforeend', '<div class="vue-flow__node disabled">weekly</div>')
    })
    const status = (await call('inspect', 0, undefined, true)).workflow
    assert.deepEqual(status.triggers, [
      { id: 'daily', type: 'io.kestra.plugin.core.trigger.Schedule', disabled: true },
    ])
    assert.deepEqual(status.disabled.sort(), ['daily', 'skip', 'weekly'])
    assert.doesNotMatch(JSON.stringify(status), /hidden schedule|hidden body|Other/)
    await pages[0].evaluate(() => {
      const pre = document.createElement('pre')
      pre.textContent = [
        'tasks:',
        '  - id: route',
        '    type: io.kestra.plugin.core.flow.If',
        '    condition: "{{ inputs.veryPrivateFlag == true }}"',
        '    then:',
        '      - id: checkStatus',
        '        type: io.kestra.plugin.core.http.Request',
        '        method: GET',
        '        uri: "https://never-send.example/path"',
        '        runIf: "{{ outputs.decision.privateFlag != false }}"',
        '    else:',
        '      - id: onHold',
        '        type: io.kestra.plugin.scripts.shell.Commands',
        '        commands:',
        '          - privateCommandOne',
        '          - privateCommandTwo',
        'triggers:',
        '  - id: weekdays',
        '    type: io.kestra.plugin.core.trigger.Schedule',
        '    cron: "5 8 * * 1-5"',
        '    timezone: UTC',
        '  - id: otherSchedule',
        '    type: io.kestra.plugin.core.trigger.Schedule',
        '    cron: "62 29 * * *"',
      ].join('\n')
      document.body.append(pre)
    })
    const configSummary = (await call('inspect', 0, undefined, true)).workflow
    assert.deepEqual(configSummary.triggers.at(-2).schedule, {
      days: 'weekdays',
      time: '08:05',
      timezone: 'UTC',
    })
    assert(!configSummary.triggers.at(-1).schedule)
    assert.deepEqual(configSummary.tasks.at(-3).test, { source: 'inputs', operator: '==', expected: true })
    assert.equal(configSummary.tasks.at(-2).method, 'GET')
    assert.deepEqual(configSummary.tasks.at(-2).runTest, {
      source: 'outputs',
      operator: '!=',
      expected: false,
    })
    assert.equal(configSummary.tasks.at(-1).commandEntries, 2)
    assert.doesNotMatch(
      JSON.stringify(configSummary),
      /privateFlag|privateCommand|decision|never-send|62 29/i,
    )
    console.log(
      'PASS rendered schedule, boolean tests, method and command count, no raw fields or private contents',
    )
    console.log('PASS disabled trigger and task, diagram status, no schedule or contents')
    console.log(
      'PASS nested If branches, YAML quotes, key order, comments, rendered line anchor, no plugin arguments or private conditions',
    )
    assert(languages.length > 3 && languages.every((language) => language?.startsWith('ru-RU')))
    console.log('PASS same browser language on original, isolated and replayed pages')
    console.log(
      'PASS protected menu replay + child click with aliases only, offline after substitution, Graphviz and React Flow edges, visible tasks without arguments',
    )
    const structure = async text => {
      await pages[0].evaluate(text => {
        const pre = document.createElement('pre')
        pre.textContent = text
        document.body.replaceChildren(pre)
      }, text)
      return (await call('inspect', 0, undefined, true)).workflow
    }
    const route = await structure(`tasks:
  - id: choose
    type: io.kestra.plugin.core.flow.Switch
    cases:
      "private value":
        - id: blue
          type: io.kestra.plugin.core.log.Log
          message: private message
        - id: blue_result
          type: io.kestra.plugin.core.log.Log
      another:
        - id: green
          type: io.kestra.plugin.core.log.Log
    defaults:
      - id: fallback
        type: io.kestra.plugin.core.log.Log
errors:
  - id: recovery
    type: io.kestra.plugin.core.log.Log
finally:
  - id: cleanup
    type: io.kestra.plugin.core.log.Log
afterExecution:
  - id: record_status
    type: io.kestra.plugin.core.log.Log`)
    assert(!route.truncated)
    assert.deepEqual(route.tasks.map(t => [t.id, t.parent, t.branch, t.caseIndex]), [
      ['choose', undefined, undefined, undefined],
      ['blue', 'choose', 'cases', 1], ['blue_result', 'choose', 'cases', 1],
      ['green', 'choose', 'cases', 2], ['fallback', 'choose', 'defaults', undefined],
      ['recovery', undefined, 'errors', undefined], ['cleanup', undefined, 'finally', undefined],
      ['record_status', undefined, 'afterExecution', undefined],
    ])
    assert.doesNotMatch(JSON.stringify(route), /private|another/)
    assert.deepEqual(route.edges, [])
    const nestedDag = await structure(`tasks:
- id: build
  type: io.kestra.plugin.core.flow.Dag
  tasks:
    - task:
        id: decide
        type: io.kestra.plugin.core.flow.If
        then:
          - id: review
            type: io.kestra.plugin.core.log.Log
    - dependsOn:
        - decide
      task:
        id: archive
        type: io.kestra.plugin.core.log.Log
  errors:
    - id: fix
      type: io.kestra.plugin.core.log.Log
finally:
- id: cleanup
  type: io.kestra.plugin.core.log.Log`)
    assert(!nestedDag.truncated)
    assert.deepEqual(nestedDag.tasks.map(t => [t.id,t.parent,t.branch]), [
      ['build',undefined,undefined], ['decide','build','tasks'], ['review','decide','then'],
      ['archive','build','tasks'], ['fix','build','errors'], ['cleanup',undefined,'finally'],
    ])
    for (const text of [
      'tasks: [{id: private, type: other}]',
      'tasks:\n  - id: demo\n    type: io.kestra.plugin.core.flow.Switch\n    cases:\n      A: *private',
      'tasks:\n  - id: demo\n    type: io.kestra.plugin.core.flow.Switch\n    cases: {private: []}',
      'tasks:\n  - id: demo\n    type: io.kestra.plugin.core.flow.Dag\n    tasks:\n      - task: *private',
      'tasks: []\nerrors: *private',
    ]) {
      const incomplete = await structure(text)
      assert(incomplete.truncated && incomplete.limits.includes('unreadable'))
      assert.doesNotMatch(JSON.stringify(incomplete), /private/)
    }
    console.log('PASS Switch alternatives, defaults, root handlers, nested Dag, redacted cases and unsupported structures')
    const big = async (tasks, triggers = 0) => {
      await pages[0].evaluate(({tasks, triggers}) => {
        const list = (n, type) => Array.from({length:n}, (_, i) =>
          '  - id: task' + (i + 1) + '\n    type: io.kestra.plugin.core.' + type).join('\n')
        const pre = document.createElement('pre')
        pre.textContent = 'tasks:\n' + list(tasks, 'log.Log') + '\ntriggers:\n' + list(triggers, 'trigger.Schedule')
        document.body.replaceChildren(pre)
      }, {tasks, triggers})
      return (await call('inspect', 0, undefined, true)).workflow
    }
    const thirtyOne = await big(31)
    assert.equal(thirtyOne.tasks.at(-1).id, 'task31')
    assert(!thirtyOne.truncated)
    assert(!(await big(60,10)).truncated)
    const long = await big(61,11)
    assert.equal(long.tasks.length, 60)
    assert.equal(long.triggers.length, 10)
    assert(long.truncated && long.limits.includes('tasks') && long.limits.includes('triggers'))
    await pages[0].evaluate(() => {
      document.body.innerHTML = Array.from({length:41}, (_,i) =>
        '<div data-node-id="n' + i + '">Step ' + i + '</div>').join('') +
        Array.from({length:51}, (_,i) =>
        '<div data-source="n' + Math.floor(i / 10) + '" data-target="n' + (10 + i % 10) + '">→</div>').join('')
    })
    const crowded = (await call('inspect', 0, undefined, true)).workflow
    assert.equal(crowded.nodes.length, 40)
    assert.equal(crowded.edges.length, 50)
    assert(crowded.truncated && crowded.limits.includes('nodes') && crowded.limits.includes('edges'))
    console.log('PASS all 31 tasks, exact bounds, truncation reasons for tasks, triggers, nodes and edges')
    computer.close()
    await pages[0].goto(origin + '/reports?id=42')
    rows[0].url = pages[0].url()
    const reports = env.HostessComputer(null, new Map([[0, {page:'p', url:rows[0].url}]]), Boolean, () => 'Reports')
    const checkReport = (op, target) => reports.request({
      selected:{tab:0,page:'p'}, command:{op,tab:0,target,token:crypto.randomUUID()},
    })
    const report = await checkReport('inspect')
    assert(report.simplified)
    const tools = await checkReport('open', id(report, 'Tools'))
    assert(tools.simplified && tools.items.some(item => item.label === 'Palette' && item.appeared))
    const orders = await checkReport('open', id(report, 'Orders'))
    assert(orders.items.some(item => item.label === 'Order history'))
    assert.deepEqual(requests.filter(([url]) => /^\/(reports|orders)/.test(url)), [
      ['/reports?id=42', true], ['/reports', false], ['/orders.aspx', false],
    ])
    assert.equal(pages[0].url(), origin + '/reports?id=42')
    assert(!await pages[0].getByText('Palette').isVisible())
    reports.close()
    console.log('PASS menu gesture without record id, separate Orders document, no live click or session transfer')
    for (const mode of ['guest', 'denied']) {
      const guest = mode === 'guest'
      await pages[0].goto(
        origin + (guest ? '/personal' : '/workspace?workspace=design&q=private-search&utm_source=hidden'),
      )
      rows[0].url = pages[0].url()
      await pages[0].getByText('Workspace menu').waitFor()
      const startup = env.HostessComputer(
        null,
        new Map([[0, { page: 'p', url: rows[0].url }]]),
        (t) => Boolean(t),
        (t) => t.title,
      )
      const checkStartup = (op, tab = 0, target) =>
        startup.request({
          selected: { tab: 0, page: 'p' },
          command: { op, tab, target, token: crypto.randomUUID() },
        })
      const initial = await checkStartup('inspect')
      assert.equal(!!initial.simplified, !guest)
      const branch = await checkStartup('open', 0, id(initial, 'Workspace menu'))
      assert.equal(branch.navigation, 'sessionReplay', JSON.stringify(branch))
      assert.deepEqual(
        Array.from(branch.items, (i) => i.label),
        ['Group tools'],
      )
      const leaf = await checkStartup('open', branch.tab, id(branch, 'Group tools'))
      assert.equal(leaf.navigation, 'sessionReplay', JSON.stringify(leaf))
      assert(leaf.items.some((i) => i.label === 'Custom swatches' && i.appeared))
      assert.equal(await pages[0].getByText('Group tools').count(), 0)
      assert(!requests.some(([url, cookie]) => !cookie && /private-search|utm_source/.test(url)))
      assert.deepEqual(
        requests
          .filter(([url]) => url === (guest ? '/api/navigation/links' : '/api/navigation/sections'))
          .map((r) => r[1]),
        [true, false, true],
      )
      startup.close()
    }
    console.log(
      'PASS authenticated startup with guest HTTP 200 and denied 401, search removed, two trusted clicks',
    )
    console.log(
      'PASS active tab replay, REST navigation tree, independent handles, authenticated existing destination, marked private menu, no credential transfer',
    )
  } finally {
    await browser.close()
  }
}
server.listen(0, '127.0.0.1', () =>
  test()
    .catch((e) => {
      console.error(e)
      process.exitCode = 1
    })
    .finally(() => server.close()),
)
