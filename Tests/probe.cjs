// One already-expanded parent, one child whose controls require a fresh GET.
// The page also tries to send unrelated requests and to persist local state.
const http = require('node:http')
const assert = require('node:assert/strict')
const fixtureProbe = require('./fixture-probe.cjs')
const requests = []
const credentials = []
const server = http.createServer((req, res) => {
  requests.push(req.method + ' ' + req.url)
  if (req.headers.cookie || req.headers.authorization || req.headers['x-custom']) credentials.push(req.url)
  if (req.url === '/menu' || req.url === '/api/workspaces') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    return setTimeout(() => res.end('{"label":"Adjust glow"}'), 520)
  }
  res.setHeader('Content-Type', 'text/html')
  res.setHeader('Set-Cookie', 'should_not_persist=1')
  if (['/workbench/docs', '/workbench/chain', '/workbench/blocked'].includes(req.url)) {
    const location = req.url.endsWith('chain') ? '/workbench/docs' :
      req.url.endsWith('blocked') ? '/api/guide' : '/workbench/guide'
    res.writeHead(302, {Location:location})
    return res.end()
  }
  if (req.url === '/workbench/guide') return res.end(`<h1>Guide</h1><nav><a href="/home">Home</a></nav>
    <script>setTimeout(() => {
      document.body.insertAdjacentHTML('beforeend','<button>Color palette</button>')
    }, 2200)</script>`)
  if (req.url === '/workbench/delayed')
    return setTimeout(() => res.end('<h1>Reports</h1><button>Monthly report</button>'), 5300)
  if (req.url === '/workbench/reports')
    return res.end(`<h1>Reports</h1><button>Add filters</button>
      <script>setTimeout(() => document.body.insertAdjacentHTML('beforeend',
        '<table><thead><tr><th>State</th><th>Duration</th></tr></thead><tbody><tr><td>Private row</td></tr></tbody></table>'), 760)</script>`)
  if (req.url.startsWith('/workbench/hydration'))
    return res.end(`<!doctype html><h1>Studio</h1>
      <button id="tools" aria-expanded="false" hidden>Tools</button>
      <button id="colors" hidden>Colors</button><button id="palette" hidden>Palette</button>
      <script>
        setTimeout(()=>tools.hidden=false,1600)
        ${
          req.url.endsWith('hover')
            ? 'tools.onmouseenter=e=>{if(e.isTrusted)colors.hidden=false}'
            : req.url.endsWith('delegate')
              ? "document.addEventListener('pointerover',e=>{if(e.target===tools)setTimeout(()=>colors.hidden=false,400)})"
              : "tools.onclick=e=>{if(e.isTrusted){tools.ariaExpanded='true';colors.hidden=false}}"
        }
        colors.onclick=e=>{if(e.isTrusted)palette.hidden=false}
      </script>`)
  if (req.url.startsWith('/workbench/aria'))
    return res.end(`<nav><a href="${req.url.endsWith('unsafe') ? '/logout' : '/tools'}" id="tools"
      aria-haspopup="menu" aria-expanded="false">Tools</a></nav><script>
      function add(label){const b=document.createElement('button');b.textContent=label;document.body.append(b)}
      tools.onclick=e=>{e.preventDefault();if(e.isTrusted){tools.ariaExpanded='true';add('Color palette')}}
      if(location.pathname.endsWith('noise'))setTimeout(()=>add('Background help'),800)
      </script>`)
  if (req.url.startsWith('/workbench/prefix'))
    return res.end(`<button id="tools" aria-expanded="false">Tools</button>
      <button id="colors" aria-expanded="false" hidden>Colors</button>
      <button id="support" hidden>Support</button><button id="mix" hidden>Color mixer</button>
      <script>
        tools.onclick=()=>{tools.ariaExpanded='true';colors.hidden=false;setTimeout(()=>support.hidden=false,2600)}
        ${req.url.endsWith('working') ? 'colors.onclick=()=>setTimeout(()=>mix.hidden=false,2200)' : ''}
      </script>`)
  if (req.url.startsWith('/workbench/pointer'))
    return res.end(`<button id="tools" aria-expanded="false">Tools</button>
      <button id="help" hidden>Support</button><button id="colors" hidden>Palette</button><script>
        document.addEventListener('pointermove',()=>setTimeout(()=>help.hidden=false,2500),{once:true})
        ${req.url.endsWith('working') ? 'tools.onmouseenter=()=>setTimeout(()=>colors.hidden=false,2600)' : ''}
      </script>`)
  if (req.url === '/workbench/render-loop')
    return res.end(`<button aria-expanded="false" id="tools">Tools</button>
      <button id="rafMenu" hidden>Palette</button>
      <button id="intervalMenu" hidden>Fonts</button>
      <button id="workerMenu" hidden>Layers</button>
      <script>
        let expanded=false
        const worker=new Worker(URL.createObjectURL(new Blob(['onmessage=()=>postMessage("ready")'],{type:'application/javascript'})))
        worker.onmessage=()=>workerMenu.hidden=false
        tools.onclick=event=>{if(event.isTrusted){expanded=true;worker.postMessage('show')}}
        requestAnimationFrame(function paint(){rafMenu.hidden=!expanded;requestAnimationFrame(paint)})
        setInterval(()=>intervalMenu.hidden=!expanded,50)
      </script>`)
  if (req.url === '/api/menu/links') return res.end('[]')
  if (req.url === '/workbench/mixed' || req.url === '/workbench/ambient')
    return res.end(`<!doctype html><style>.gone{display:none}.later{opacity:0;animation:appear 100ms 2400ms forwards}
      @keyframes appear{to{opacity:1}}</style>
      <button aria-expanded="false" id="tools">Tools</button>
      <button id="help" style="display:none">Support</button>
      <button id="news" class="gone">News</button><button id="contact" hidden>Contact</button>
      <button id="animation" class="later">Feedback</button><button id="real" hidden>Palette</button>
      <button id="frameItem" hidden>Frame</button><button id="timerItem" hidden>Timer</button>
      <button id="ending">Ending</button>
      <button id="workerItem" hidden>Background help</button>
      <button id="networkItem" hidden>Network</button><button id="onlineItem" hidden>Online</button>
      <script>
        const background=new Worker(URL.createObjectURL(new Blob(['setTimeout(()=>postMessage("ready"),2650)'],{type:'application/javascript'})))
        background.onmessage=()=>workerItem.hidden=false
        setTimeout(async()=>{if ((await fetch('/api/menu/links')).ok) networkItem.hidden=false},2400)
        if(navigator.onLine)setTimeout(()=>onlineItem.hidden=false,2460)
        setTimeout(()=>tools.setAttribute('aria-expanded','true'),2520)
        requestAnimationFrame(function tick(t){if(t>2450)frameItem.hidden=false;else requestAnimationFrame(tick)})
        setTimeout('timerItem.hidden=false',2400)
        ending.animate([{visibility:'hidden'}, {visibility:'visible'}],
          {duration:2500,easing:'steps(1,end)',fill:'both'})
        setTimeout(()=>help.style.display='block',2400)
        setTimeout(()=>news.className='',2400)
        setTimeout(async()=>{await Promise.resolve();contact.hidden=false},2400)
        ${req.url.endsWith('mixed') ? 'tools.onclick=()=>setTimeout(async()=>{await Promise.resolve();requestAnimationFrame(()=>real.hidden=false)},1200)' : ''}
      </script>`)
  if (req.url === '/workbench/unrelated')
    return res.end(`<button aria-expanded="false">Tools</button><button hidden id="help">Support</button>
      <script>setTimeout(()=>{
        const b=document.createElement('button'); b.textContent='Background help'; document.body.append(b)
        help.hidden=false
      },2400)</script>`)
  if (req.url === '/workbench/async-help')
    return res.end(`<button id="tools" aria-expanded="false">Tools</button>
      <button id="target" hidden>Palette</button><script>
      tools.onclick=()=>{tools.ariaExpanded='true';target.hidden=false}
      setTimeout(()=>{const b=document.createElement('button');b.textContent='Background help';document.body.append(b)},800)
      </script>`)
  if (req.url === '/workbench/language') {
    res.setHeader('Content-Type', 'text/html; charset=utf-8')
    return res.end(`<button aria-expanded="false" onclick="pane.hidden=false">${req.headers['accept-language'] === 'ru-RU' ? 'Настройки' : 'Settings'}</button>
      <button id="pane" hidden></button><script>pane.textContent=navigator.language==='ru-RU'?'Тема':'Theme'</script>`)
  }
  if (req.url === '/workbench/deep')
    return res.end(
      Array.from(
        { length: 13 },
        (_, i) =>
          `<button id="m${i}" aria-expanded="false" ${i ? 'hidden' : ''}
          onclick="if(event.isTrusted){this.ariaExpanded='true';m${i + 1}.hidden=false}">Section ${i}</button>`,
      ).join(''),
    )
  if (req.url === '/workbench/timed' || req.url === '/workbench/long') {
    const long = req.url.endsWith('long')
    const contents = long
      ? Array.from({ length: 355 }, (_, i) => '<h2>Heading ' + i + '</h2>').join('')
      : '<!doctype html>'
    return res.end(
      contents +
        `<button id="tools" aria-expanded="false">Tools</button>
      <button hidden id="palette">Palette</button>
      <script>let count=0;tools.onclick=e=>{
        if(!e.isTrusted || ++count>1) return
        if(${long}) tools.ariaExpanded='true'
        setTimeout(()=>{if(count===1)palette.hidden=false},2200)
      }</script>`,
    )
  }
  if (req.url === '/api/menu/items') {
    res.setHeader('Content-Type', 'application/json')
    // A long-running fetch must complete without replaying the click.
    return setTimeout(() => res.end('{"label":"Palette"}'), 2200)
  }
  if (req.url === '/workbench/authors' || req.url === '/workbench/order-history')
    return res.end(`<button id="catalog">Catalog</button><button hidden id="item"></button>
      <button id="hoverOnly">Workspace</button>
      <script>
        catalog.onclick=async()=>{
          fetch('/api/workspaces').catch(()=>{})
          fetch('/api/menu/items?action=delete').catch(()=>{})
          fetch('/api/menu/items',{method:'POST'}).catch(()=>{})
          item.textContent=(await (await fetch('/api/menu/items')).json()).label
          item.hidden=false
        }
        let timer
        hoverOnly.onmouseenter=event=>{if(event.isTrusted)timer=setTimeout(()=>{item.textContent='Tools';item.hidden=false},800)}
        hoverOnly.onclick=()=>{clearTimeout(timer);item.remove()}
      </script>`)
  if (req.url === '/workbench/main' || req.url === '/workbench/move') {
    res.writeHead(301, { Location: req.url.endsWith('main') ? '/workbench/main/' : '/logout' })
    return res.end()
  }
  if (req.url === '/workbench/main/') return res.end('<nav><a href="items">Catalog</a></nav>')
  if (req.url === '/view-model') {
    res.setHeader('Content-Type', 'application/json')
    return res.end('{"name":"Theme palette"}')
  }
  if (req.url === '/workbench/reports.php' || req.url === '/workbench/Help.aspx')
    return res.end('<h1>Reports</h1><button>Details</button>')
  if (req.url === '/workbench/delegated-menu')
    return res.end(`<h1>Studio</h1><div id="tools" style="cursor:pointer">Tools</div>
      <button id="editor" hidden>Palette editor</button>
      <script>tools.addEventListener('click',e=>{
        if(e.isTrusted){ editor.hidden=false;fetch('/api/workspaces').catch(()=>{}) }
      })</script>`)
  if (req.url.startsWith('/workbench/ui'))
    return res.end(`
    <button id="plain">Sections</button>
    <button id="custom">Studio</button>
    <button id="tools" aria-expanded="false">Tools</button>
    <span tabindex="0" style="cursor:pointer" id="customLink">Navigation palette</span>
    <div role="tab" id="reports">Reports</div>
    <a href="#" role="button" aria-expanded="false" id="popup">View options</a>
    <button id="nested" hidden>Palette</button>
    <button id="keynav" aria-haspopup="menu" onkeydown="if(event.isTrusted && event.key==='ArrowDown')nested.hidden=false">Catalog</button>
    <button onclick="location.href='/logout'">Overview</button>
    <button onclick="location.href='/settings?token=example'">Preferences</button>
    <button aria-expanded="false" onclick="location.href='/workbench/reports.php'">Reports panel</button>
    <button aria-expanded="false" onclick="location.href='/workbench/Help.aspx'">Help</button>
    <button aria-expanded="false" onclick="location.href='/workbench/script.php'">More features</button>
    <button aria-expanded="false" onclick="location.href='/workbench/Help.aspx?tab=overview'">About</button>
    <form id="actions" action="/settings"></form>
    <button onclick="actions.submit()">Settings</button>
    <script>
      for (const item of [customLink,reports,popup]) item.onclick=e=>{e.preventDefault();if(e.isTrusted)nested.hidden=false}
      plain.onclick=event=>{if(event.isTrusted)nested.hidden=false}
      custom.onclick=event=>{fetch('/api/workspaces').catch(()=>{});if(event.isTrusted)nested.hidden=false}
      tools.onclick=async()=>{nested.textContent=(await (await fetch('/view-model')).json()).name;nested.hidden=false}
    </script>
    ${req.url.endsWith('blocked') ? '<div role="dialog" style="position:fixed;inset:0;z-index:9">Busy</div>' : ''}`)
  res.end(`<script src="/logout"></script><link rel="stylesheet" href="/clear-cache.css">
    <nav><button id="tools" onclick="panel.hidden=false;this.ariaExpanded='true'">Tools</button></nav>
    <div id="panel" hidden><button id="colors" aria-expanded="false">Colors</button></div>
    <form><button aria-expanded="false">Login</button></form><button aria-expanded="false">Save</button>
    <script>
    colors.addEventListener('click',async()=>{
      if(localStorage.getItem('opened')) return
      localStorage.setItem('opened','yes')
      history.pushState({}, '', '#/workbench/colors')
      const loading=document.createElement('h2')
      loading.textContent='Loading'
      panel.append(loading)
      fetch('/clear-cache').catch(()=>{})
      fetch('/api/delete-users').catch(()=>{})
      fetch('/api/workspaces?token=example').catch(()=>{})
      fetch('/save',{method:'POST'}).catch(()=>{})
      const button=document.createElement('button')
      const path = location.search ? '/api/workspaces' : '/menu'
      button.textContent=(await (await fetch(path,{headers:{Authorization:'ignore','X-Custom':'ignore'}})).json()).label
      loading.replaceWith(button)
    })
    </script>`)
})
server.listen(0, '127.0.0.1', async () => {
  const url = 'http://127.0.0.1:' + server.address().port + '/workbench'
  const probe = (steps, suffix = '') =>
    fixtureProbe({ url: url + suffix, steps, width: 1250, height: 800 }, new URL(url).origin)
  const action = (label, optional = false) => ({ role: 'button', label, optional })
  try {
    const guide = await probe([], '/docs')
    const digest = require('node:crypto').createHash('sha256').update(url + '/guide').digest()
    assert.equal(guide.destination, Array.from(digest).join('-'))
    assert(guide.controls.some(c => c.label === 'Color palette'))
    assert(guide.controls.some(c => c.label === 'Home'))
    assert(!guide.truncated)
    console.log('PASS stable navigation followed by a delayed button, one document read')
    assert.deepEqual(await probe([], '/chain'), {})
    assert.deepEqual(await probe([], '/blocked'), {})
    assert.deepEqual(requests, ['GET /workbench/docs', 'GET /workbench/guide', 'GET /workbench/chain',
      'GET /workbench/docs', 'GET /workbench/blocked'])
    assert.deepEqual(credentials, [])
    console.log('PASS section alias with verified landing, no redirect chain, cookies or API request')
    const doc = await probe([])
    assert(doc.document && !doc.clicked && doc.controls.some((c) => c.label === 'Tools' && c.disclosure))
    const hydrated = await probe([], '/hydration')
    assert(hydrated.controls.some((c) => c.label === 'Tools' && c.disclosure))
    const reports = await probe([], '/reports')
    assert(reports.controls.some(c => c.role === 'columnheaders' && c.label.includes('Duration')))
    assert(!JSON.stringify(reports).includes('Private row'))
    console.log('PASS table header appears after toolbar, original cells stay private')
    const delayed = await probe([], '/delayed')
    assert(delayed.document && delayed.controls.some(c => c.label === 'Monthly report'))
    assert.equal(delayed.truncated, true)
    assert.equal(requests.filter(r => r === 'GET /workbench/delayed').length, 1)
    console.log('PASS slow document took more than five seconds, only one GET')
    const clicked = await probe([action('Tools')], '/hydration')
    assert.equal(clicked.gesture, 'click')
    assert(clicked.controls.some((c) => c.appeared && c.label === 'Colors'))
    for (const suffix of ['/hydration-hover', '/hydration-delegate']) {
      const parent = await probe([action('Tools')], suffix)
      assert.equal(parent.gesture, 'hover')
      assert(parent.controls.some((c) => c.appeared && c.label === 'Colors'))
      const result = await probe([{ ...action('Tools'), replay: 'hover' }, action('Colors')], suffix)
      assert.equal(result.hovered, 1)
      assert.equal(result.clicked, 1)
      assert(result.controls.some((c) => c.appeared && c.label === 'Palette'))
    }
    console.log('PASS delayed initial button, delegated and persistent hover, child click')
    for (let round = 0; round < 2; round++) {
      const state = await probe([action('Tools', true), action('Colors')])
      assert.equal(state.clicked, 2)
      assert(state.controls.some((c) => c.label === 'Adjust glow'))
    }
    for (const label of ['Save', 'Login']) assert.deepEqual(await probe([action(label)]), {})
    const view = '?view=overview&tab=tools&filter=active'
    const result = await probe([action('Tools'), action('Colors')], view)
    assert(result.controls?.some((c) => c.label === 'Adjust glow'))
    assert.deepEqual(await probe([], '?token=test'), {})
    const redirected = await probe([], '/main')
    assert.equal(redirected.controls?.[0].link, url + '/main/items')
    assert.deepEqual(await probe([], '/move'), {})
    for (const label of ['Sections', 'Studio']) {
      const plain = await probe([action(label)], '/ui')
      assert(plain.controls?.some((c) => c.label === 'Palette'))
    }
    for (const [role, label] of [
      ['button', 'Navigation palette'],
      ['tab', 'Reports'],
      ['button', 'View options'],
    ]) {
      const plain = await probe([{ role, label, optional: false }], '/ui')
      assert(
        plain.controls?.some((c) => c.label === 'Palette' && c.appeared),
        label,
      )
    }
    const data = await probe([action('Tools')], '/ui')
    assert(data.controls?.some((c) => c.label === 'Theme palette'))
    const pointer = await probe([action('Tools')], '/delegated-menu')
    assert.equal(pointer.clicked, 1)
    assert(pointer.controls.some(c => c.label === 'Palette editor' && c.appeared))
    console.log('PASS isolated trusted click on cursor-only Tools with addEventListener')
    const keyboard = await probe([action('Catalog')], '/ui')
    assert.equal(keyboard.gesture, 'arrowDown')
    assert(keyboard.controls.some((c) => c.appeared && c.label === 'Palette'))
    console.log('PASS keyboard-only menu after focused trigger, no text input')
    assert.deepEqual(await probe([action('Sections')], '/ui-blocked'), {})
    for (const label of ['Settings', 'Overview', 'Preferences', 'More features', 'About'])
      assert.deepEqual(await probe([action(label)], '/ui'), {})
    for (const label of ['Reports panel', 'Help']) {
      const view = await probe([action(label)], '/ui')
      assert.equal(view.clicked, 1, label)
      assert(view.destination && view.controls.some((c) => c.appeared && c.label === 'Details'), label)
    }
    console.log('PASS named PHP and ASPX views via JS, unknown scripts and query parameters refused')
    console.log('PASS denied form submission, action destination, private parameters on button navigation')
    for (const path of ['/long', '/timed']) {
      const result = await probe([action('Tools')], path)
      assert.equal(result.clicked, 1)
      assert(result.controls.some((c) => c.appeared && c.label === 'Palette'))
      if (path === '/long') {
        assert.equal(result.controls.length, 357)
        assert.equal(result.controls[0].label, 'Palette')
      }
    }
    console.log('PASS menu below 355 headings, timer-only rendering with and without early expanded state')
    for (const suffix of ['/authors', '/order-history']) {
      const result = await probe([action('Catalog')], suffix)
      assert.equal(result.clicked, 1)
      assert(result.controls.some((c) => c.appeared && c.label === 'Palette'))
    }
    assert.equal(requests.filter((r) => r === 'GET /api/menu/items').length, 2)
    const hover = await probe([action('Workspace')], '/authors')
    assert.equal(hover.gesture, 'hover')
    assert.equal(hover.clicked, 0)
    assert(hover.controls.some((c) => c.appeared && c.label === 'Tools'))
    const noisy = await probe([action('Tools')], '/async-help')
    assert.equal(noisy.gesture, 'click')
    assert.equal(noisy.clicked, 1)
    assert.equal(noisy.hovered, 0)
    assert(noisy.controls.some((c) => c.appeared && c.label === 'Palette'))
    assert(!noisy.controls.some((c) => c.appeared && c.label === 'Background help'))
    assert.deepEqual(await probe([action('Tools')], '/unrelated'), {})
    assert.deepEqual(await probe([action('Tools')], '/ambient'), {})
    assert.equal(requests.filter((r) => r === 'GET /workbench/ambient').length, 1)
    assert.equal(requests.filter((r) => r === 'GET /api/menu/links').length, 1)
    const path = [{ ...action('Tools'), replay: 'click' }, action('Colors')]
    assert.deepEqual(await probe(path, '/prefix'), {})
    assert.deepEqual(await probe([action('Tools')], '/pointer'), {})
    const nested = await probe(path, '/prefix-working')
    const lateHover = await probe([action('Tools')], '/pointer-working')
    const added = (s) => s.controls.filter((c) => c.appeared).map((c) => c.label)
    assert.equal(nested.gesture, 'click')
    assert.deepEqual(added(nested), ['Color mixer'])
    assert.equal(lateHover.gesture, 'hover')
    assert.deepEqual(added(lateHover), ['Palette'])
    for (const route of ['prefix', 'pointer', 'prefix-working', 'pointer-working'])
      assert.equal(requests.filter((r) => r === 'GET /workbench/' + route).length, 1)
    console.log(
      'PASS ancestor timer and pointer movement never confirm a click, delayed nested click and hover detected',
    )
    const loop = await probe([action('Tools')], '/render-loop')
    assert.equal(loop.gesture, 'click')
    assert.deepEqual(
      loop.controls.filter((c) => c.appeared).map((c) => c.label),
      ['Palette', 'Fonts', 'Layers'],
    )
    assert.equal(requests.filter((r) => r === 'GET /workbench/render-loop').length, 1)
    console.log(
      'PASS comparison uses one GET, ignores independent worker, preserves click via RAF, interval and worker',
    )
    const mixed = await probe([action('Tools')], '/mixed')
    assert.equal(mixed.gesture, 'click')
    assert.deepEqual(
      mixed.controls.filter((c) => c.appeared).map((c) => c.label),
      ['Palette'],
    )
    console.log(
      'PASS startup timers, frames, style, class, async hidden and animations cannot confirm inert Tools or contaminate a real click',
    )
    console.log('PASS independent timer is neither a hover nor a click, real menu confirmed after one click')
    const aria = [{ label: 'Tools', role: 'menuitem', optional: false }]
    for (const suffix of ['/aria', '/aria-noise', '/aria/help.php', '/aria/Help.aspx']) {
      const link = await probe(aria, suffix)
      assert.equal(link.gesture, 'click')
      assert.equal(link.clicked, 1)
      assert.equal(link.hovered, 0)
      assert(link.controls.some((c) => c.label === 'Color palette' && c.appeared))
      assert(!link.controls.some((c) => c.label === 'Background help' && c.appeared))
    }
    assert.deepEqual(await probe(aria, '/aria-unsafe'), {})
    console.log('PASS ARIA menu links require a verified gesture, unsafe route never clicked')
    console.log('PASS menu-only GET on unmarked controls, safe route names, browser hover without a click')
    const parents = Array.from({ length: 11 }, (_, i) => ({ ...action('Section ' + i), replay: 'click' }))
    const deep = await probe([...parents, action('Section 11')], '/deep')
    assert.equal(deep.clicked, 12)
    assert(deep.controls.some((c) => c.appeared && c.label === 'Section 12'))
    const mismatch = await probe([{ ...parents[0], replay: 'hover' }, action('Section 1')], '/deep')
    assert.deepEqual(mismatch, {})
    console.log('PASS eleven verified parent gestures, a twelfth gesture, no click after a stale hover')
    const localized = {
      url: url + '/language',
      width: 1250,
      height: 800,
      steps: [action('Настройки')],
      locale: 'ru-RU',
    }
    const russian = await fixtureProbe(localized, new URL(url).origin)
    assert(russian.controls.some((c) => c.appeared && c.label === 'Тема'))
    assert.deepEqual(
      await fixtureProbe({ ...localized, locale: 'ru-RU\r\nX-Custom: bad' }, new URL(url).origin),
      {},
    )
    assert.equal(requests.filter((r) => r === 'GET /workbench/language').length, 1)
    console.log('PASS localised GET and navigator.language agree, arbitrary headers rejected')
    assert.deepEqual(credentials, [])
    assert.equal(requests.filter((r) => r === 'GET /api/workspaces').length, 1)
    assert.equal(requests.filter((r) => r === 'GET /menu').length, 2)
    assert(
      requests.every((r) =>
        [
          'GET /workbench',
          'GET /workbench/deep',
          'GET /workbench/delegated-menu',
          'GET /workbench/reports',
          'GET /workbench/delayed',
          'GET /workbench/language',
          'GET /workbench/ui',
          'GET /workbench/reports.php',
          'GET /workbench/Help.aspx',
          'GET /workbench/ui-blocked',
          'GET /workbench/order-history',
          'GET /workbench/long',
          'GET /workbench/timed',
          'GET /workbench/authors',
          'GET /workbench/async-help',
          'GET /workbench/unrelated',
          'GET /workbench/ambient',
          'GET /workbench/prefix',
          'GET /workbench/prefix-working',
          'GET /workbench/pointer',
          'GET /workbench/pointer-working',
          'GET /workbench/render-loop',
          'GET /workbench/mixed',
          'GET /workbench/aria',
          'GET /workbench/aria/help.php',
          'GET /workbench/aria/Help.aspx',
          'GET /workbench/aria-noise',
          'GET /workbench/aria-unsafe',
          'GET /workbench/hydration',
          'GET /workbench/hydration-hover',
          'GET /workbench/hydration-delegate',
          'GET /api/menu/items',
          'GET /api/menu/links',
          'GET /view-model',
          'GET /workbench' + view,
          'GET /menu',
          'GET /api/workspaces',
          'GET /workbench/main',
          'GET /workbench/main/',
          'GET /workbench/move',
          'GET /workbench/docs',
          'GET /workbench/guide',
          'GET /workbench/chain',
          'GET /workbench/blocked',
        ].includes(r),
      ),
      requests,
    )
    console.log(
      'PASS section read, fresh storage, restored parent, SPA, delayed menu, no GET side effects, POST or form action',
    )
  } catch (e) {
    console.error(e.message, requests)
    process.exitCode = 1
  } finally {
    server.close()
  }
})
