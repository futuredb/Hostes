// No real user profile. --serve exposes local, read-only pages for a manual Dia run.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const workspace = '/workspace/my-team?view=overview&tab=design'
const server = http.createServer((req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8')
  if (req.url === '/regions-long' || req.url === '/regions-ambiguous')
    return res.end(`<!doctype html>
      <section aria-label="Layout"><button aria-expanded="false">Settings</button></section>
      ${Array.from({ length: 79 }, (_, i) => '<button>Item ' + i + '</button>').join('')}
      <section aria-label="${req.url.endsWith('long') ? 'Account' : 'Layout'}">
      <button aria-expanded="false" onclick="if(event.isTrusted)target.hidden=false">Settings</button>
      <button id="target" hidden>Palette</button></section>`)
  if (['/ui/main/executions', '/ui/main/logs', '/ui/main/unknown-level', '/ui/main/unsafe-filter'].includes(req.url))
    return res.end(
      `<!doctype html><link rel="modulepreload" href="/ui/assets/_plugin-vue_export-helper-BDNMzG2s.js">
       <body><script type="module">import '/ui/assets/_plugin-vue_export-helper-BDNMzG2s.js'</script></body>`,
    )
  if (req.url === '/ui/assets/_plugin-vue_export-helper-BDNMzG2s.js') {
    res.setHeader('Content-Type', 'text/javascript')
    return res.end(`import './common-dashboard-dependencies-execution-flow-login-D_HUqFG7.js'`)
  }
  if (req.url === '/ui/assets/common-dashboard-dependencies-execution-flow-login-D_HUqFG7.js') {
    res.setHeader('Content-Type', 'text/javascript')
    return res.end(`const range = '?filters%5BtimeRange%5D%5BEQUALS%5D='
      const level = '&filters%5Blevel%5D%5BGREATER_THAN_OR_EQUAL_TO%5D='
      history.replaceState({}, '', range + (location.pathname.endsWith('/unsafe-filter') ? 'private' : 'PT24H') +
        (location.pathname.endsWith('/logs') ? level + 'INFO' : location.pathname.endsWith('/unknown-level') ? level + 'private' : ''))
      document.body.innerHTML='<h1>Executions</h1><button>Sort by State</button>'`)
  }
  if (req.url === '/modules')
    return res.end('<!doctype html><body><script type="module" src="/src/main.ts"></script></body>')
  if (req.url === '/lazy-modules')
    return res.end(
      '<!doctype html><body><script type="module" src="/@vite/client"></script><script type="module" src="/src/base.tsx"></script></body>',
    )
  if (['/@vite/client', '/src/base.tsx', '/src/library/palette.tsx'].includes(req.url)) {
    res.setHeader('Content-Type', 'text/javascript')
    if (req.url === '/@vite/client') return res.end('export {}')
    if (req.url === '/src/base.tsx')
      return res.end(`document.body.innerHTML='<button id="tools">Artboard</button>'
        tools.onclick=async e=>{if(e.isTrusted)await import('/src/library/palette.tsx')}`)
    return res.end(
      `const b=document.createElement('button');b.textContent='Color scheme';document.body.append(b)`,
    )
  }
  if (req.url === '/src/main.ts' || req.url === '/src/menu.tsx?t=1234567890123') {
    res.setHeader('Content-Type', 'application/javascript')
    return res.end(
      req.url.endsWith('.ts')
        ? "import './menu.tsx?t=1234567890123'"
        : `document.body.innerHTML='<button id="tools" aria-expanded="false">Tools</button><button hidden id="item">Palette</button>'
       tools.onclick=e=>{if(e.isTrusted)item.hidden=false}`,
    )
  }
  if (req.url === '/regions')
    return res.end(`<!doctype html><title>Разделы | Студия</title>
      <style>body{margin:5rem;font:20px system-ui;color:#262141}button{display:block;background:#f4f2ff;
      color:#4740af;border:0;font:inherit;padding:16px 24px;margin:10px 0;border-radius:14px;width:max-content}
      section{padding:20px 45px;border:1px solid #e7e7ed;border-radius:24px;min-width:300px}
      main{display:flex;gap:36px}button+button{color:#102735;background:#ccdffe}</style>
      <h1>Студия</h1><main>
      <section><h2>Печать</h2><button aria-expanded="false" id="first">Настройки</button></section>
      <section aria-labelledby="layout"><h2 id="layout">Макет</h2><button aria-expanded="false" id="second">Настройки</button></section>
      </main><script>for(const el of [first,second])el.onclick=e=>{if(e.isTrusted && el.ariaExpanded==='false'){
        el.ariaExpanded='true';const b=document.createElement('button');
        b.textContent=el===first?'Размер бумаги':'Сетка колонок';el.after(b)}}</script>`)
  if (req.url === '/noisy-link')
    return res.end(`<!doctype html><title>Дизайн | Мастерская</title>
      <style>body{margin:5rem;font:20px system-ui;color:#262141}a,button{display:block;
      background:#f4f2ff;color:#4740af;border:0;font:inherit;padding:16px 24px;
      margin:10px 0;border-radius:14px;width:max-content}button{color:#102735;background:#ccdffe}
      aside{position:fixed;right:40px;bottom:30px}</style>
      <h1>Мастерская</h1><nav><a href="/tools" aria-haspopup="menu" aria-expanded="false" id="tools">Инструменты</a></nav>
      <aside></aside><script>tools.onclick=e=>{e.preventDefault();if(e.isTrusted && tools.ariaExpanded==='false'){
        tools.ariaExpanded='true';const b=document.createElement('button');b.textContent='Палитра цветов';
        document.querySelector('nav').append(b)}}
        setTimeout(()=>{const b=document.createElement('button');b.textContent='Помощь';document.querySelector('aside').append(b)},800)
      </script>`)
  if (req.method === 'GET' && req.url.startsWith('/forms?')) {
    console.log('Form page', req.url.includes('q=') ? 'with query' : 'without query')
    return res.end(`<!doctype html><meta charset="utf-8"><title>Отчёты | Студия</title>
      <style>body{margin:4rem;font:20px system-ui}button,input{margin:10px;padding:12px;font:inherit}</style>
      <h1>Отчёты</h1><button role="tab" aria-selected="false" id="tools">Отчёты 2026</button>
      <form hidden id="form" onsubmit="event.preventDefault();window.sent=true">
      <input type="button" value="Предпросмотр"><input type="submit" value="Отправить">
      <input type="reset" value="Очистить форму"><input type="image" alt="Распечатать">
      <input type="hidden" value="private"></form>
      <script>tools.onclick=()=>{tools.ariaSelected='true';document.querySelector('form').hidden=false}
      setTimeout(()=>{const b=document.createElement('button');b.textContent='Помощь';document.body.append(b)},800)</script>`)
  }
  if (req.method === 'GET' && (req.url.startsWith('/workspace?') || req.url === '/studio-guest')) {
    console.log('GET workspace', req.url.includes('q=') ? 'with query' : 'without query')
    return res.end(`<!doctype html><title>Мастерская</title>
      <style>body{margin:4rem;font:20px system-ui}button{margin:10px;padding:12px;font:inherit}</style>
      <h1>Мастерская</h1><nav id="links"></nav>
      <script>function show(items){
        for(const item of items){
          const b=document.createElement('button')
          b.textContent=item.label
          if(item.children){
            b.ariaExpanded='false'
            b.onclick=e=>{if(e.isTrusted){b.ariaExpanded='true';show(item.children)}}
          }
          links.append(b)
        }
      }
      fetch(location.pathname==='/studio-guest'?'/api/navigation/entries':'/api/navigation/sections').then(r=>r.json()).then(r=>show(r.items||[]))</script>`)
  }
  if (req.url === '/api/navigation/sections' || req.url === '/api/navigation/entries') {
    const local = req.headers['sec-fetch-site'] === 'same-origin'
    if (!local && req.url.endsWith('/entries')) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      console.log('Guest navigation', 200)
      return res.end(JSON.stringify({ items: [{ label: 'Гостевое меню' }] }))
    }
    res.writeHead(local ? 200 : 401, { 'Content-Type': 'application/json' })
    console.log('GET', req.url, local ? 200 : 401)
    return res.end(
      JSON.stringify(
        local
          ? {
              items: [
                {
                  label: 'Рабочее пространство',
                  children: [{ label: 'Мои инструменты', children: [{ label: 'Образцы кистей' }] }],
                },
              ],
            }
          : {},
      ),
    )
  }
  if (req.method === 'GET' && req.url === '/history') {
    return res.end(`<!doctype html><meta charset="utf-8"><title>Process manager</title>
    <style>body{font:19px system-ui;margin:70px}button,a{padding:10px 18px;font:inherit;margin:4px}</style>
    <h1>Process manager</h1>
    <nav><a href="/docs/getting-started">Getting started</a>
      <a href="/guide">Installation</a><a href="/guide">Start here</a><a href="/guide">Documentation</a>
      <a href="/guide">Install</a><a href="/guide">Start</a><a href="/guide">Start trial</a>
      <a href="/guide" download>Installation guide</a>
    </nav>
    <input type="button" value="Menu" onclick="if(event.isTrusted) later.hidden=false">
    <button hidden id="later">Palette</button>
    <input type="button" value="Tools" form="account">
    <form id="account"><input type="button" value="More"></form>
    <input type="submit" value="Settings"><button>Installation instructions</button>
    <div role="tablist">
    <button role="tab" aria-selected="false" onclick="if(event.isTrusted) logs.hidden=false">Run history</button>
    <button role="tab" aria-selected="false" onclick="if(event.isTrusted) schedule.hidden=false">Triggers</button>
    </div><button hidden id="logs">Execution timeline</button><button hidden id="schedule">Detailed schedule</button>
    <button aria-expanded="false">Run</button><button role="tab">Run flow</button>
    <button aria-expanded="false">Trigger now</button><button aria-controls="logs">Publish</button>
    <button role="tab">Save changes</button><button role="tab">Delete all triggers</button>
    <form><button aria-expanded="false">Archived</button></form>
    <button role="tab" disabled>Saved items</button>`)
  }
  if (req.method === 'GET' && req.url === '/separate') {
    return res.end(`<!doctype html><meta charset="utf-8"><title>Дизайн-система</title>
      <style>body{font:19px system-ui;margin:70px}a{padding:10px 18px;font:inherit;margin:4px}</style>
      <h1>Дизайн-система</h1>
      <nav><a href="/settings" target="_blank">Настройки</a></nav>`)
  }
  if (req.method === 'GET' && req.url === '/diagram') {
    return res.end(`<!doctype html><meta charset="utf-8"><title>Обработка заказов | Студия</title>
      <style>body{font:18px system-ui;margin:64px}canvas{max-width:95%;background:#f4f5fb}</style>
      <h1>Обработка заказов</h1><canvas width="840" height="280" aria-label="Схема процесса"></canvas>
      <script>
      const ctx=document.querySelector('canvas').getContext('2d')
      ctx.font='18px sans-serif'
      ctx.fillText('Отдельная надпись',18,30)
      ctx.fillStyle='#dde1fe'
      ctx.fillRect(20,96,241,68)
      ctx.fillStyle='#212536'
      ctx.fillText('Старое название',35,135)
      ;['Приём заказа','Проверка 2','Подготовка к выдаче'].forEach((label,index)=>{
        const x=20+index*279
        ctx.fillStyle='#dde1fe'
        ctx.fillRect(x,96,241,68)
        ctx.fillStyle='transparent'
        ctx.fillText('Скрытый текст',x+17,135)
        ctx.fillStyle='#212536'
        ctx.fillText(label,x+17,135)
      })
      ctx.strokeRect(21,195,196,45)
      ctx.fillText('Code 123456',36,219)
      ctx.clearRect(700,220,20,20)
      </script>`)
  }
  if (req.method === 'GET' && req.url === '/palette') {
    return res.end(`<!doctype html><meta charset="utf-8"><title>Параметры | Мастерская</title>
      <style>body{font:20px system-ui;margin:4rem}input,button{font:inherit;padding:12px;margin:10px 0}</style>
      <h1>Параметры</h1><input type="search" aria-label="Поиск настроек" placeholder="Поиск настроек"
      oninput="if(event.isTrusted) theme.hidden=!/^тем[ау]?/i.test(this.value.trim()) && !this.value.toLowerCase().includes('интерфейс')">
      <div><button id="theme" hidden disabled style="pointer-events:none">Тема интерфейса</button></div>`)
  }
  if (req.method === 'GET' && req.url === '/flyout') {
    return res.end(`<!doctype html><meta charset="utf-8"><title>Галерея</title>
      <style>body{font:20px system-ui;margin:5rem}button{font:inherit}nav{display:flex;gap:40px}
        .group{padding:12px}.group>ul{display:none}.group:hover>ul{display:block}</style>
      <nav><div class="group"><a href="/products" aria-haspopup="menu">Продукты</a><ul><li><button>Фигуры</button></li></ul></div>
      <div class="group"><span>Портфолио</span><ul><li><a href="/gallery">Каталоги</a></li></ul></div></nav>`)
  }
  if (req.method === 'GET' && req.url === '/studio-tools') {
    return res.end(`<!doctype html><meta charset="utf-8"><title>Оформление | Студия</title>
      <style>body{font:20px system-ui;margin:5rem}button{font:inherit;padding:14px}</style>
      <h1>Оформление</h1><button onclick="if(event.isTrusted)location.href='/collections'">Коллекции</button>`)
  }
  if (req.method === 'GET' && req.url === '/collections') {
    return res.end(`<!doctype html><meta charset="utf-8"><title>Коллекции | Студия</title>
      <style>body{font:20px system-ui;margin:5rem}button,[role=treeitem],[role=option]{font:inherit;background:#eee;
      width:max-content;border:0;padding:13px;margin:12px;cursor:pointer}</style>
      <h1>Коллекции</h1><div role="tree">
      <div tabindex="0" role="treeitem" aria-expanded="false" aria-controls="folder"
      onclick="if(event.isTrusted){this.ariaExpanded='true';folder.hidden=false}">Библиотека стилей</div>
      <div id="folder" role="group" hidden><button role="combobox" aria-controls="picker" aria-expanded="false"
      onclick="if(event.isTrusted){this.ariaExpanded='true';picker.hidden=false}">Вид оформления</button></div>
      </div><div role="listbox" id="picker" hidden><div role="option" onclick="fetch('/unexpected')">Градиентная заливка</div></div>`)
  }
  if (req.method === 'GET' && req.url === '/stream') {
    return res.end(`<!doctype html><title>Альбом</title><style>body{font:20px system-ui;margin:4rem}
      main{height:220vh;background:linear-gradient(#fafafa,#cef)}button{font:inherit;padding:14px}</style>
      <h1>Альбом</h1><main></main><script>let loading=false; addEventListener('scroll',e=>{
        if (!e.isTrusted || scrollY < innerHeight || loading) return
        loading=true
        setTimeout(()=>{const el=document.createElement('button');el.innerText='Настройки ленты';document.body.append(el)},200)
      })</script>`)
  }
  if (req.method === 'GET' && req.url === '/conditions') {
    return res.end(`<!doctype html><title>Процесс | Студия</title>
      <style>body{font:18px system-ui;margin:48px}.cm-content{font:17px/1.8 monospace;white-space:pre;width:max-content}</style>
      <h1>Проверка заявки</h1><section class="cm-content" contenteditable="false"><div>tasks:</div><div>  - id: review</div><div>    type: io.kestra.plugin.core.flow.If</div><div>    then:</div><div>      - id: approved</div><div>        type: io.kestra.plugin.core.log.Log</div><div>    else:</div><div>      - id: rejected</div><div>        type: io.kestra.plugin.core.execution.Fail</div></section>`)
  }
  if (req.method === 'GET' && req.url === '/deep') {
    const names = [
      'Настройки',
      'Оформление',
      'Темы',
      'Палитры',
      'Акценты',
      'Тени',
      'Контраст',
      'Образцы теней',
    ]
    const buttons = names.map(
      (label, i) =>
        `<button id="m${i}" ${i ? 'hidden' : ''} ${
          i === names.length - 1
            ? ''
            : `aria-expanded="false" onclick="if(event.isTrusted){this.ariaExpanded='true';m${i + 1}.hidden=false}"`
        }>${label}</button>`,
    )
    console.log('GET /deep')
    return res.end(`<!doctype html><meta charset="utf-8"><title>Мастерская стилей</title>
      <style>body{font:18px system-ui;margin:56px}button{font:inherit;padding:9px;margin:4px}
      nav{display:flex;flex-direction:column;align-items:flex-start}</style>
      <h1>Мастерская стилей</h1><nav>${buttons.join('')}</nav>`)
  }
  if (req.method === 'GET' && req.url === '/buttons') {
    console.log('GET /buttons')
    return res.end(`<!doctype html><meta charset="utf-8"><title>Коллекция | Мастерская</title>
      <style>body{font:20px system-ui;margin:72px}button{font:inherit;padding:13px}</style>
      <h1>Коллекция</h1><button onclick="if(event.isTrusted) location.href='/settings'">Настройки</button>`)
  }
  if (req.method === 'GET' && req.url === '/shelf') {
    return res.end(`<!doctype html><meta charset="utf-8"><title>Каталог | Мастерская</title>
      <style>body{font:20px system-ui;margin:5rem}#shelf{height:185px;overflow:auto;width:380px;border:1px solid #ccc}
      button{font:inherit;margin:18px;padding:12px}#items{height:460px;position:relative}</style>
      <h1>Каталог</h1><section role="list" aria-label="Инструменты дизайна" id="shelf">
      <div id="items"><button>Выбрать цвет</button></div></section>
      <script>shelf.addEventListener('scroll',e=>{
        if(!e.isTrusted || shelf.scrollTop<90 || document.getElementById('grid'))return
        setTimeout(()=>{items.innerHTML='<button id="grid" style="position:absolute;top:175px">Сетка колонок</button>'},270)
      })</script>`)
  }
  if (req.method === 'GET' && req.url === '/branch') {
    return res.end(`<!doctype html><meta charset="utf-8"><title>Обработка заявок | Мастерская</title>
      <style>body{font:19px system-ui;margin:70px;color:#222}main{display:flex;align-items:center;gap:20px;margin-top:160px}
      [data-node-id]{background:#eef1ff;padding:16px;border-radius:12px;margin:10px}
      span{color:#453ad4;font-size:34px}</style>
      <h1>Обработка заявок</h1><main><div data-node-id="a">Заявка</div>
      <span data-source="a" data-target="b">→</span><div data-node-id="b">Проверка</div>
      <div><span data-source="b" data-target="c">↗</span><br><span data-source="b" data-target="d">↘</span></div>
      <div><div data-node-id="c">В работу</div><div data-node-id="d">На доработку</div></div></main>`)
  }
  if (req.method === 'GET' && req.url === '/api/navigation/links') {
    console.log('GET /api/navigation/links')
    res.setHeader('Content-Type', 'application/json')
    return res.end(JSON.stringify({ label: 'Образцы обложек' }))
  }
  if (req.method === 'GET' && ['/authors', '/order-history'].includes(req.url)) {
    return res.end(`<!doctype html><meta charset=utf-8><title>Авторы | Библиотека</title>
      <style>body{font:20px system-ui;margin:60px}button{font:inherit;padding:12px;margin:5px}#box{width:max-content}</style>
      <h1>Авторы</h1><main id="box"><button id="drawer">Библиотека изданий</button>
      <button id="catalog" hidden>Каталог</button><button id="item" hidden></button></main>
      <script>
      drawer.onmouseenter=event=>{if(event.isTrusted)catalog.hidden=false}
      drawer.onclick=()=>{catalog.hidden=true}
      catalog.onclick=async event=>{
        if(!event.isTrusted)return
        item.textContent=(await (await fetch('/api/navigation/links')).json()).label
        item.hidden=false
      }</script>`)
  }
  if (req.method === 'GET' && req.url === '/studio') {
    return res.end(`<!doctype html><meta charset=utf-8><title>Студия макетов</title>
      <style>body{font:20px system-ui;margin:68px}a{display:inline-block;padding:26px;background:#eef0fc;border-radius:14px}</style>
      <main><h1>Студия макетов</h1><a href="/settings">Настройки</a></main>`)
  }
  if (req.method === 'GET' && req.url === '/nested') {
    return res.end(`<!doctype html><meta charset=utf-8><title>Панель компоновки</title>
      <style>body{font:18px system-ui;margin:58px}iframe{width:96%;height:350px;border:0}</style>
      <h1>Панель компоновки</h1><iframe src="/designer"></iframe>`)
  }
  if (req.method === 'GET' && req.url === '/designer') {
    return res.end(`<!doctype html><meta charset=utf-8><title>Редактор макетов</title>
      <style>body{font:18px system-ui;margin:58px}iframe{width:82%;height:290px;border:1px solid #ddd;border-radius:16px}</style>
      <h1>Редактор макетов</h1><iframe src="/toolbar"></iframe>`)
  }
  if (req.method === 'GET' && req.url === '/toolbar') {
    return res.end(`<!doctype html><meta charset=utf-8>
      <style>body{margin:26px}button{font:18px system-ui;color:#234;border:0;background:#ebeff5;border-radius:10px;padding:12px;margin:6px}svg{display:block;width:28px;height:28px;fill:none;stroke:#234;stroke-width:2;stroke-linecap:round}</style>
      <svg style="display:none"><symbol id="drawer-icon" viewBox="0 0 24 24"><path d="M3 5 H21 M3 12 H21 M3 19 H21"/></symbol></svg>
      <nav style="display:flex">
      <button><img id="magnify" width="28" height="28" alt=""></button>
      <button id="drawer" aria-expanded="false"><svg viewBox="0 0 24 24"><use href="#drawer-icon"/></svg></button>
      <button><canvas width="28" height="28" id="addIcon"></canvas></button>
      </nav>
      <script>const ctx=addIcon.getContext('2d')
      ctx.strokeStyle='#223344';ctx.lineWidth=2;ctx.lineCap='round'
      ctx.beginPath();ctx.arc(12,12,8,0,Math.PI*2);ctx.moveTo(18,18);ctx.lineTo(24,24);ctx.stroke()
      magnify.src=addIcon.toDataURL()
      ctx.clearRect(0,0,28,28);ctx.stroke(new Path2D('M3 14 H25 M14 3 V25'))
      drawer.onclick=event=>{
        if(!event.isTrusted)return
        const item=document.createElement('button')
        item.textContent='Выравнивание'
        drawer.ariaExpanded='true'
        document.body.append(item)
      }</script>`)
  }
  if (req.method === 'GET' && req.url === '/member') {
    return res.end(`<!doctype html><title>Библиотека макетов</title>
      <style>body{font:20px system-ui;margin:70px}button{font:inherit;margin:12px;padding:12px}</style>
      <h1>Библиотека макетов</h1><nav><button aria-expanded="false" id="library">Материалы</button></nav>
      <script>function add(rows){
        for (const row of rows) {
          const button=document.createElement('button')
          button.textContent=row.label
          if (row.children) {
            button.ariaExpanded='false'
            button.onclick=()=>{button.ariaExpanded='true';add(row.children)}
          }
          document.querySelector('nav').append(button)
        }
      }
      library.onclick=async()=>{
        const res=await fetch('/api/menu/items')
        if(!res.ok)return
        library.ariaExpanded='true'
        add((await res.json()).items)
      }</script>`)
  }
  // No login, user data or stored cookie needed for the manual demo. The
  // separate state.cjs fixture additionally exercises a real session cookie.
  if (req.method === 'GET' && req.url === '/api/menu/items') {
    const local = req.headers['sec-fetch-site'] === 'same-origin'
    res.writeHead(local ? 200 : 401, { 'Content-Type': 'application/json' })
    console.log('GET /api/menu/items', local ? 200 : 401)
    return res.end(
      local
        ? JSON.stringify({ items: [{ label: 'Наборы', children: [{ label: 'Сетка отступов' }] }] })
        : '{}',
    )
  }
  if (req.method === 'GET' && req.url === '/workflow') {
    return res.end(`<!doctype html><html lang="ru"><meta charset="utf-8"><title>Отчёт по складу | Мастерская</title>
      <style>body{font:17px system-ui;background:#f6f7f9;color:#182235;margin:60px}
      h1{font-size:28px}main{display:flex;flex-wrap:wrap;align-items:center;gap:18px;margin:105px 0}
      main div{background:white;padding:20px 24px;border:1px solid #c9d4e2;border-radius:12px}
      span{color:#526b97;font-size:25px}</style>
      <h1>Отчёт по складу</h1>
      <main><div data-node-id="a">Сверить остатки</div>
      <span data-source="a" data-target="b">→</span><div data-node-id="b">Отобрать дефицит</div>
      <span data-source="b" data-target="c">→</span><div data-node-id="c">Собрать отчёт</div></main>
      <div data-node-id="unrelated" hidden>Невидимая задача</div></html>`)
  }
  if (
    req.method !== 'GET' ||
    !['/workspace/my-team', workspace, '/api/workspaces', '/settings'].includes(req.url)
  ) {
    res.writeHead(404)
    return res.end()
  }
  console.log('GET', req.url)
  if (req.url === '/api/workspaces') {
    res.setHeader('Content-Type', 'application/json')
    return setTimeout(() => res.end(JSON.stringify({ name: 'Настройки' })), 360)
  }
  res.end(
    '<title>Мастерская макетов</title><style>body{font:20px system-ui;margin:70px}button,a{font:inherit;margin:20px;padding:8px}</style>' +
      (req.url === '/settings'
        ? '<h1>Настройки</h1><button>Палитра теней</button><button>Радиус скругления</button>'
        : '<h1>Мастерская макетов</h1><nav><button aria-expanded="false" aria-controls="list" id="tools">Инструменты</button>' +
          '<div id="list" hidden></div></nav>' +
          '<script>tools.addEventListener("click",async()=>{list.hidden=false;tools.ariaExpanded="true";' +
          'const data=await (await fetch("/api/workspaces")).json();' +
          'const link=document.createElement("a");link.href="/settings";link.textContent=data.name;list.replaceChildren(link)})</script>'),
  )
})

async function test(url) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hostess-resume-'))
  const ext = path.join(dir, 'Extension')
  require('./fixture-extension.cjs')(ext)
  const file = path.join(ext, 'manifest.json')
  const manifest = require(file)
  manifest.permissions.push('tabs')
  delete manifest.optional_permissions
  fs.writeFileSync(file, JSON.stringify(manifest))
  const context = await chromium.launchPersistentContext('', {
    executablePath: process.env.CHROME,
    headless: true,
    args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext, '--no-first-run'],
  })
  try {
    context.setDefaultTimeout(7000)
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'))
    const prefix = 'chrome-extension://' + new URL(worker.url()).host
    const page = await context.newPage()
    await page.goto(url + workspace)
    const panel = await context.newPage()
    const steps = ['Инструменты', 'Настройки', 'Палитра теней'].map((target, i) => ({
      target,
      event: i === 2 ? 'manual' : 'click',
      instruction: target,
      why: '',
      component: 'tooltip',
    }))
    const requests = []
    const checkedSteps = steps.map((s, i) => ({ ...s, check: steps[i + 1]?.target || '' }))
    let answer = { title: 'Маршрут', steps: checkedSteps }
    await panel.route('http://127.0.0.1:41687/**', (route) => {
      const api = new URL(route.request().url()).pathname
      if (api === '/lesson') requests.push(route.request().postDataJSON())
      const json = {
        '/account': { codex: true },
        '/lesson': { id: 'nav' },
        '/result': answer,
      }[api]
      return route.fulfill({ json: json || {} })
    })
    await panel.goto(prefix + '/ui/index.html')
    await page.bringToFront()
    await panel.waitForSelector('#go:enabled').catch(async (e) => {
      console.error((await panel.innerText('body')).slice(0, 260))
      throw e
    })
    await panel.fill('#goal', 'Где палитра?')
    await panel.press('#goal', 'Enter')
    await page.waitForSelector('[data-hostess]')
    await page.getByRole('button', { name: 'Инструменты' }).click()
    await panel.waitForFunction(() => index === 1 && destination?.live)
    await page.getByRole('link', { name: 'Настройки' }).click()
    await page.waitForURL(url + '/settings')
    await page.waitForSelector('[data-hostess]')
    await panel.waitForFunction(() => index === 2 && destination?.live)
    assert.equal(await panel.evaluate(() => lesson.steps[index].instruction), 'Палитра теней')
    const askAgain = async () => {
      const before = requests.length
      await panel.waitForSelector('#go:enabled')
      answer = { text: 'Второй вопрос принят', steps: [] }
      await panel.fill('#goal', 'И что ещё здесь можно настроить?')
      await panel.press('#goal', 'Enter')
      await panel.waitForFunction(() => !busy)
      assert.equal(requests.length, before + 1, await panel.innerText('#chat'))
      assert.equal(await panel.locator('.lesson-card[data-state=paused]').count(), 1)
      assert.equal(requests.at(-1).pageTitle, 'Мастерская макетов')
      assert.match(requests.at(-1).history.at(-1).reply, /Палитра теней/)
    }
    await askAgain()
    await page.reload()
    await page.waitForTimeout(320)
    assert.equal(await page.locator('[data-hostess]').count(), 0)
    console.log('PASS trusted disclosure, same-tab cross-document lesson resume, no replay after reload')
    await page.goto(url + '/separate')
    await page.bringToFront()
    await panel.evaluate(() => $('newChat').onclick())
    await panel.waitForFunction(() => choice()?.title === 'Дизайн-система')
    answer = { title: 'Палитра', steps: checkedSteps.slice(1) }
    await panel.fill('#goal', 'Где палитра?')
    await panel.press('#goal', 'Enter')
    await panel.waitForFunction(() => destination?.live)
    const linkLesson = await panel.evaluate(() => destination)
    const popup = page.waitForEvent('popup')
    await page.getByRole('link', { name: 'Настройки' }).click()
    const newTab = await popup
    await newTab.waitForURL(url + '/settings')
    await newTab.waitForSelector('[data-hostess]')
    await page.waitForSelector('[data-hostess]', { state: 'detached' })
    await panel.waitForFunction(() => pinned.title === 'Мастерская макетов' && pinned.id === destination.tab)
    await panel.waitForFunction(() => index === 1 && destination?.live)
    assert.equal(
      await worker.evaluate(
        async (run) =>
          Object.values(await chrome.storage.session.get(null)).filter((v) => v?.run === run && v.index === 1)
            .length,
        linkLesson.run,
      ),
      1,
    )
    await askAgain()
    await newTab.reload()
    await newTab.waitForTimeout(300)
    assert.equal(await newTab.locator('[data-hostess]').count(), 0)
    await newTab.close()
    await page.bringToFront()
    console.log(
      'PASS trusted same-origin link in new tab, lesson moved once from original document, no replay on reload',
    )
    await page.goto(url + '/buttons')
    const buttonProbe = await require('./fixture-probe.cjs')(
      {
        url: page.url(),
        width: 1250,
        height: 800,
        steps: [{ role: 'button', label: 'Настройки', optional: false }],
      },
      url,
    )
    const digest = Array.from(
      require('node:crypto')
        .createHash('sha256')
        .update(url + '/settings')
        .digest(),
    ).join('-')
    assert.equal(buttonProbe.destination, digest)
    assert(buttonProbe.controls.some((c) => c.label === 'Палитра теней'))
    const start = await panel.evaluate(
      async ({ steps, destination }) => {
        const t = (await hostessPanel.local('tabs', {})).tabs.find(
          (t) => t.title === 'Коллекция | Мастерская',
        )
        const evidence = HostessEvidence()
        evidence.add({ op: 'inspect', tab: 0 }, { tab: 0, items: [{ label: 'Настройки', target: 'link' }] })
        evidence.add(
          { op: 'open', target: 'link' },
          { navigation: 'isolated', tab: 1, destination, items: [{ label: 'Палитра теней' }] },
        )
        const lesson = evidence.check({ title: 'Палитра', steps })
        lesson.steps = lesson.steps.map(HostessSteps.normalize)
        return hostessPanel.local('present', { tab: t.id, page: t.page, lesson })
      },
      { steps: steps.slice(1), destination: buttonProbe.destination },
    )
    assert(start.started)
    await page.getByRole('button', { name: 'Настройки' }).click()
    await page.waitForURL(url + '/settings')
    await page.waitForSelector('[data-hostess]')
    assert.equal(
      await worker.evaluate(
        async (run) =>
          Object.values(await chrome.storage.session.get(null)).find((v) => v?.run === run)?.index,
        start.run,
      ),
      1,
    )
    console.log('PASS confirmed JS button navigation, matching document digest and resumed step')
    await page.goto(url + '/nested')
    const read = require('node:vm').runInNewContext(
      fs.readFileSync('Extension/observe.js', 'utf8') + '\nobserve',
    )
    const state = await page.evaluate(read, [page.url(), 0, null, false, false])
    assert.deepEqual(state.documents, [url + '/designer', url + '/toolbar'])
    assert.equal(state.controls.filter((c) => c.glyph).length, 3)
    const button = state.controls.find((c) => c.disclosure === true)
    assert.match(button.glyph, /^data:image\/png;base64,iVBOR/)
    const input = {
      width: 1200,
      height: 900,
      url: page.url(),
      steps: [{ role: 'button', label: button.label, optional: false }],
      assets: state.documents.map((src) =>
        require('node:crypto')
          .createHash('sha256')
          .update('frame:' + src)
          .digest('hex'),
      ),
    }
    const probe = require('./fixture-probe.cjs')
    {
      await page.goto(url + '/regions')
      const choices = (await page.evaluate(read, [page.url(), 0, null, false])).controls
      const label = 'Настройки ⟦Макет⟧'
      assert.deepEqual(
        choices.filter((c) => c.role === 'button').map((c) => c.label),
        ['Настройки ⟦Печать⟧', label],
      )
      const choice = await probe(
        { width: 1200, height: 850, url: page.url(), steps: [{ role: 'button', label, optional: false }] },
        url,
      )
      assert.equal(choice.gesture, 'click')
      assert(choice.controls.some((c) => c.appeared && c.label === 'Сетка колонок'))
      assert.equal(choice.controls.find((c) => c.label === 'Сетка колонок').relativeToTrigger, 'below')
      assert(!choice.controls.some((c) => c.bounds))
      assert(!choice.controls.some((c) => c.label === 'Размер бумаги'))
      assert.equal(await page.locator('[aria-expanded=true]').count(), 0)
      await page.evaluate(() => {
        document.querySelector('main').prepend(document.querySelector('section:last-child'))
        const attach = Element.prototype.attachShadow
        Element.prototype.attachShadow = function (opts) {
          return attach.call(this, this.hasAttribute('data-hostess') ? { mode: 'open' } : opts)
        }
      })
      for (const file of ['ui/font', 'ui/visuals', 'ui/steps', 'step-view', 'observe', 'workflow', 'overlay'])
        await page.addScriptTag({ path: 'Extension/' + file + '.js' })
      await page.evaluate(
        (target) =>
          HostessCoach.start({
            title: 'Сетка',
            steps: [
              {
                target,
                also: 'Настройки',
                event: 'click',
                instruction: 'Откройте настройки макета',
                highlight: 'outline',
              },
            ],
          }),
        label,
      )
      const outline = page.locator('[data-hostess] #outline')
      await outline.waitFor({ state: 'visible', timeout: 3000 })
      const expected = await page.locator('#second').boundingBox()
      assert(Math.abs((await outline.boundingBox()).x - expected.x) < 16)
      await page.locator('#second').evaluate((el) => el.remove())
      await outline.waitFor({ state: 'hidden', timeout: 3000 })
      console.log('PASS duplicate settings by region, order independent outline, no fallback after removal')
      await page.evaluate(() => {
        HostessCoach.stop()
        const entry = document.createElement('button')
        entry.textContent = 'Экспорт картинки'
        document.body.prepend(entry)
        window.addEventListener('pointerdown', () => entry.remove(), { capture: true, once: true })
        HostessCoach.start({
          title: 'Экспорт',
          steps: [
            { instruction: 'Вот команда', target: entry.textContent, event: 'manual', highlight: 'outline' },
          ],
        })
      })
      await outline.waitFor({ state: 'visible' })
      const done = page.locator('[data-hostess] #next')
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(120)
      const before = await done.boundingBox()
      await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
      await page.mouse.down()
      await page.waitForTimeout(260)
      assert.equal(await page.getByText('Экспорт картинки', { exact: true }).count(), 0)
      const during = await done.boundingBox()
      assert(Math.hypot(during.x - before.x, during.y - before.y) <= 2, 'button moved before pointerup')
      await page.mouse.up()
      await page.locator('[data-hostess] #again').waitFor({ state: 'visible' })
      console.log('PASS one click on Done survives disappearing menu between pointerdown and pointerup')
      await page.evaluate(() => {
        HostessCoach.stop()
        document.getElementById('first').focus()
        HostessCoach.start(
          { title: 'Урок', steps: [{ instruction: 'Начало', event: 'manual', component: 'dialog' }] },
          { compact: true },
        )
      })
      assert.equal(await page.evaluate(() => document.activeElement.id), 'first')
      console.log('PASS panel introduction leaves focus in the current web app')
      await page.evaluate(() => {
        HostessCoach.stop()
        document.querySelector('main').innerHTML = `<h1 style="pointer-events:none">Dashboard</h1>
          <div style="opacity:0"><h2>Hidden Reports</h2><button>Hidden Action</button>
            <label>Hidden Label</label><span role="heading">Hidden Heading</span></div>
          <h3 style="position:absolute;top:200vh">Later Reports</h3>`
      })
      for (const isolated of [false, true]) {
        const { controls } = await page.evaluate(read, [page.url(), 0, null, false, isolated])
        const names = controls.map((c) => c.label)
        assert(!names.some((name) => name.startsWith('Hidden ')), names)
        assert(names.includes('Dashboard') && names.includes('Later Reports'), names)
      }
      console.log('PASS hidden parent excludes headings and labels, visible passive and scrollable headings remain')
      await page.evaluate(() => {
        document.querySelector('main').innerHTML = `<style>button{cursor:pointer}</style>
          <button id="visual" type="button" aria-hidden="true" aria-label="Internal" title="Internal"><span>Algebra</span></button>
          <div aria-hidden="true"><button type="button" aria-hidden="true">Inactive</button></div>
          <button type="button" aria-hidden="true" style="opacity:0">Absent</button>
          <button type="button" aria-hidden="true" style="position:fixed;left:-999px">Outside</button>`
      })
      const painted = (await page.evaluate(read, [page.url(), 0, null, false])).controls.filter(
        (c) => c.role === 'button',
      )
      assert.deepEqual(
        painted.map((c) => c.label),
        ['Algebra'],
      )
      assert(!painted[0].disclosure)
      await page.evaluate(() =>
        HostessCoach.start({
          title: 'Обзор',
          steps: [{ target: 'Algebra', instruction: 'Выражения', event: 'manual', highlight: 'outline' }],
        }),
      )
      await outline.waitFor({ state: 'visible', timeout: 3000 })
      const buttonBox = await page.locator('#visual').boundingBox()
      const visualBox = await outline.boundingBox()
      assert(Math.abs(buttonBox.x - visualBox.x) < 16 && Math.abs(buttonBox.y - visualBox.y) < 16)
      console.log(
        'PASS painted native tab caption anchors a manual step, hidden group, offscreen and metadata excluded',
      )
      await page.evaluate(() => {
        HostessCoach.stop()
        document.querySelector('main').innerHTML =
          '<button title="Live collaboration...">Share</button><button id="live">Live collaboration...</button>'
        HostessCoach.start({
          title: 'Доска',
          steps: [
            {
              target: 'Live collaboration...',
              instruction: 'Совместная работа',
              event: 'manual',
              highlight: 'outline',
            },
          ],
        })
      })
      await outline.waitFor({ state: 'visible', timeout: 1800 })
      const live = await page.locator('#live').boundingBox()
      assert(Math.abs((await outline.boundingBox()).x - live.x) < 16)
      await page.locator('#live').evaluate((el) => el.before(el.cloneNode(true)))
      await outline.waitFor({ state: 'hidden', timeout: 1800 })
      console.log('PASS observed title resolves a tooltip collision, two primary labels remain ambiguous')
      await page.evaluate(() => {
        HostessCoach.stop()
        document.body.innerHTML = `<style>nav{width:220px}nav ul{opacity:0;pointer-events:none;transition:opacity 300ms 150ms}
          nav:hover ul{opacity:1;pointer-events:auto}</style>
          <nav aria-label="Main"><button id="lang">Node.js</button><ul><li><a id="language" href="/python/">Python</a></li></ul></nav>
          <a href="/python-intro">Python</a><a href="/python-start">Python</a>`
        HostessCoach.start({
          title: 'Languages',
          steps: [
            { target: 'Node.js', instruction: 'Menu', event: 'hover', highlight: 'outline' },
            { target: 'Python ⟦Main⟧', instruction: 'Python', event: 'manual', highlight: 'outline' },
          ],
        })
      })
      await page.locator('#lang').hover()
      await page.locator('[data-hostess] h2').filter({ hasText: 'Python' }).waitFor({ timeout: 1800 })
      await outline.waitFor({ state: 'visible', timeout: 1800 })
      const language = await page.locator('#language').boundingBox()
      assert(Math.abs((await outline.boundingBox()).y - language.y) < 16)
      await page.mouse.move(2, 670)
      await outline.waitFor({ state: 'hidden', timeout: 1800 })
      await page.locator('#lang').hover()
      await outline.waitFor({ state: 'visible', timeout: 1800 })
      console.log('PASS delayed CSS flyout rebinds the correct link when opened, hidden and reopened')
      await page.evaluate(() => {
        HostessCoach.stop()
        document.body.innerHTML =
          '<button id="expand">Colors</button><button id="palette" hidden>Palette</button>'
        document.getElementById('expand').onclick = () =>
          setTimeout(() => {
            document.getElementById('palette').hidden = false
          }, 750)
        HostessCoach.start({
          title: 'Tools',
          steps: [
            { target: 'Colors', instruction: 'Open', event: 'click', highlight: 'outline' },
            {
              target: 'Palette',
              instruction: 'Palette',
              why: 'Look here',
              event: 'manual',
              highlight: 'outline',
            },
          ],
        })
      })
      await page.locator('#expand').click()
      const note = page.locator('[data-hostess] p')
      await note.filter({ hasText: 'Жду появления элемента' }).waitFor({ timeout: 700 })
      await outline.waitFor({ state: 'visible', timeout: 2000 })
      assert.equal(await note.innerText(), 'Look here')
      console.log('PASS delayed target shows waiting status until the actual control can be highlighted')
      for (const mode of ['light', 'dark']) {
        await page.evaluate((mode) => {
          HostessCoach.stop()
          document.body.innerHTML = `<style>
          body{--primary:#7520e0;--secondary:#ef9451;background:${mode === 'dark' ? '#121212' : '#fafafa'};margin:52px}
          button{padding:12px;margin:8px;font:16px system-ui}</style>
          <div role="tablist"><button role="tab" aria-selected="true">Flows</button>
          <button role="tab" aria-selected="false">Executions</button></div>
          <section role="tabpanel"><button>Notifications</button></section>
          <section role="tabpanel" hidden><button>Log details</button><button>Notifications</button></section>
          <header><button>Help</button></header>`
          const tabs = [...document.querySelectorAll('[role=tab]')]
          const sections = [...document.querySelectorAll('[role=tabpanel]')]
          tabs.forEach(
            (tab, n) =>
              (tab.onclick = () => {
                sections.forEach((s, i) => (s.hidden = i !== n))
                tabs.forEach((t, i) => t.setAttribute('aria-selected', String(i === n)))
              }),
          )
          HostessCoach.start(
            {
              title: 'Flows',
              steps: [
                {
                  target: 'Executions',
                  instruction: 'Откройте Executions',
                  event: 'click',
                  highlight: 'none',
                },
                {
                  target: 'Log details',
                  instruction: 'Журнал выполнения',
                  event: 'manual',
                  highlight: 'outline',
                  section: 'Executions',
                },
                {
                  target: 'Notifications',
                  section: mode === 'light' ? 'Flows' : undefined,
                  instruction: 'Уведомления',
                  event: 'manual',
                  highlight: 'outline',
                },
              ],
            },
            { theme: mode },
          )
        }, mode)
        const stroke = () => outline.evaluate((el) => getComputedStyle(el, '::after').borderTopColor)
        const heading = (text) =>
          page.locator('[data-hostess] h2').filter({ hasText: text }).waitFor({ timeout: 2100 })
        const frame = async (name, color) => {
          await outline.waitFor({ state: 'visible', timeout: 1200 })
          const expected = await page
            .getByRole(name === 'Flows' || name === 'Executions' ? 'tab' : 'button', { name, exact: true })
            .boundingBox()
          const box = await outline.boundingBox()
          assert(Math.abs(box.x - expected.x + 5) < 2 && Math.abs(box.y - expected.y + 5) < 2, name)
          assert.equal(await stroke(), color)
          if (process.env.HOSTESS_FRAMES)
            await page.screenshot({
              path: process.env.HOSTESS_FRAMES + '/' + mode + '-' + name.replaceAll(' ', '-') + '.png',
            })
        }
        const primary = 'rgb(117, 32, 224)',
          passive = mode === 'dark' ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)'
        await frame('Executions', primary)
        await page.getByRole('tab', { name: 'Executions' }).click()
        await heading('Журнал выполнения')
        await frame('Log details', passive)
        assert(await page.locator('section:visible').getByText('Notifications').isVisible())
        await done.click()
        await heading('Вернитесь на вкладку «Flows»')
        await frame('Flows', primary)
        await page.getByRole('tab', { name: 'Flows' }).click()
        await heading('Уведомления')
        await frame('Notifications', passive)
        assert.equal(await page.locator('[data-hostess] #progress').getAttribute('aria-valuenow'), '3')
        await page.locator('[data-hostess] #back').click()
        await heading('Вернитесь на вкладку «Executions»')
        await page.getByRole('tab', { name: 'Executions' }).click()
        await heading('Журнал выполнения')
        await frame('Log details', passive)
        await page.evaluate(() => {
          HostessCoach.stop()
          HostessCoach.start({
            title: 'Shared',
            steps: [
              { target: 'Flows', event: 'click', instruction: 'Перейдите в Flows' },
              { target: 'Help', event: 'manual', instruction: 'Общая справка', section: 'Executions' },
            ],
          })
        })
        await page.getByRole('tab', { name: 'Flows' }).click()
        await heading('Общая справка')
        await frame('Help', passive)
      }
      console.log(
        'PASS primary click stroke and adaptive information stroke, return despite duplicate Notifications in a different tab, shared Help, both themes',
      )
      await page.evaluate(() => {
        HostessCoach.stop()
        history.replaceState({}, '', '/ui/main/flows')
        document.body.innerHTML = `<aside><a href="/ui/main/flows">Flows</a>
          <a href="/ui/main/executions">Executions</a></aside>
          <main><button>Notifications</button><button>Add filters</button></main>`
        for (const link of document.querySelectorAll('aside a'))
          link.onclick = (e) => {
            e.preventDefault()
            const finish = () => {
              history.pushState({}, '', link.href)
              document.querySelector('main').innerHTML =
                link.textContent === 'Flows' ? '<button>Notifications</button>' : '<button>Add filters</button>'
            }
            if (link.textContent === 'Flows') finish()
            else window.finishRoute = finish
          }
        HostessCoach.start({
          title: 'Kestra',
          steps: [
            { target: 'Executions', event: 'click', instruction: 'Откройте Executions' },
            { target: 'Add filters', event: 'manual', instruction: 'Детали', section: 'Executions' },
            { target: 'Notifications', event: 'manual', instruction: 'Уведомления' },
          ],
        })
      })
      await page.locator('aside a').last().click()
      const routeTitle = page.locator('[data-hostess] h2')
      await routeTitle.filter({ hasText: 'Жду открытия раздела «Executions»' }).waitFor()
      assert(await outline.isHidden(), 'never highlight the old Add filters during navigation')
      await routeTitle.filter({ hasText: 'Откройте раздел «Executions»' }).waitFor({ timeout: 8000 })
      assert(await outline.evaluate((el) => el.hasAttribute('data-click')))
      await done.click()
      assert.equal(await page.locator('[data-hostess] #progress').getAttribute('aria-valuenow'), '2')
      await page.evaluate(() => window.finishRoute())
      await page.locator('[data-hostess] h2').filter({ hasText: 'Детали' }).waitFor()
      assert(!(await outline.evaluate((el) => el.hasAttribute('data-click'))))
      console.log('PASS slow SPA waits, offers first visit, ignores duplicate and recovers without skipping')
      await done.click()
      await page.locator('[data-hostess] h2').filter({ hasText: 'Вернитесь на вкладку «Flows»' }).waitFor()
      assert(await outline.evaluate((el) => el.hasAttribute('data-click')))
      await page.locator('aside a').first().click()
      await page.locator('[data-hostess] h2').filter({ hasText: 'Уведомления' }).waitFor()
      assert(!(await outline.evaluate((el) => el.hasAttribute('data-click'))))
      assert.equal(await page.locator('[data-hostess] #progress').getAttribute('aria-valuenow'), '3')
      console.log(
        'PASS return to Flows via sidebar links in an SPA without tab roles or selected CSS classes',
      )
      await page.evaluate(() => {
        HostessCoach.stop()
        const [flows, executions] = document.querySelectorAll('aside a')
        flows.setAttribute('aria-current', 'page')
        document.querySelector('main').innerHTML = '<button>Add filters</button>'
        executions.onclick = (event) => {
          event.preventDefault()
          history.pushState({}, '', executions.href)
          window.finishRoute = () => {
            flows.removeAttribute('aria-current')
            executions.setAttribute('aria-current', 'page')
            document.querySelector('main').innerHTML = '<h1>Executions</h1><button>Add filters</button>'
          }
        }
        HostessCoach.start({
          title: 'Filters',
          steps: [
            { target: 'Executions', event: 'click', instruction: 'Откройте Executions' },
            { target: 'Add filters', event: 'manual', instruction: 'Фильтры', section: 'Executions' },
          ],
        })
      })
      await page.locator('aside a').last().click()
      await routeTitle.filter({ hasText: 'Жду открытия раздела «Executions»' }).waitFor()
      assert(page.url().endsWith('/executions'))
      assert(await outline.isHidden())
      await page.evaluate(() => window.finishRoute())
      await routeTitle.filter({ hasText: 'Фильтры' }).waitFor()
      await outline.waitFor({ state: 'visible' })
      console.log('PASS URL changes before displayed section, no highlight on old Add filters')
      await page.evaluate(() => {
        HostessCoach.stop()
        history.replaceState({}, '', '/ui/main/flows')
        document.body.innerHTML = `<header><button>Notifications</button></header>
          <aside><a aria-current="page" href="/ui/main/flows">Flows</a>
          <a href="/ui/main/executions">Executions</a></aside>`
        const [flows, executions] = document.querySelectorAll('aside a')
        const activate = (link) => {
          history.pushState({}, '', link.href)
          for (const a of [flows, executions]) a.removeAttribute('aria-current')
          link.setAttribute('aria-current', 'page')
        }
        executions.onclick = (e) => {
          e.preventDefault()
          activate(executions)
        }
        flows.onclick = (e) => {
          e.preventDefault()
          window.finishRoute = () => activate(flows)
        }
        HostessCoach.start({
          title: 'Уведомления',
          steps: [
            { target: 'Executions', event: 'click', instruction: 'История' },
            { target: 'Flows', event: 'click', instruction: 'Вернитесь в Flows', returnLink: true },
            { target: 'Notifications', event: 'manual', instruction: 'Колокольчик', section: 'Flows' },
          ],
        })
      })
      const original = await page.evaluate(() => observe(location.href, 0).controls.find(c => c.returnLink))
      assert.equal(original?.label, 'Flows')
      assert.equal(original?.link, page.url())
      await page.locator('aside a').last().click()
      await routeTitle.filter({ hasText: 'Вернитесь в Flows' }).waitFor()
      await outline.waitFor({ state: 'visible' })
      const backLink = page.locator('aside a').first()
      await backLink.evaluate(el => { el.href = '/ui/elsewhere/flows' })
      await outline.waitFor({ state: 'hidden', timeout: 2000 })
      await backLink.evaluate(el => { el.href = '/ui/main/flows' })
      await outline.waitFor({ state: 'visible', timeout: 2000 })
      console.log('PASS verified return ignores a namesake whose destination changed')
      await page.locator('aside a').first().click()
      await routeTitle.filter({ hasText: 'Жду открытия раздела «Flows»' }).waitFor()
      assert(await outline.isHidden())
      assert(await page.getByRole('button', { name: 'Notifications' }).isVisible())
      await page.evaluate(() => window.finishRoute())
      await routeTitle.filter({ hasText: 'Колокольчик' }).waitFor()
      await outline.waitFor({ state: 'visible' })
      assert(!(await outline.evaluate((el) => el.hasAttribute('data-click'))))
      console.log('PASS explicit return awaits Flows even with a persistent Notifications in the toolbar')
      await page.evaluate(() => {
        HostessCoach.stop()
        document.body.innerHTML = `<pre>tasks:
  - id: second_task
    type: io.kestra.plugin.scripts.shell.Commands
    commands:
      - privateCommand</pre>
          <div class="vue-flow" style="width:410px;height:210px;overflow:hidden;margin-left:240px">
            <div class="vue-flow__node" data-id="root.first_task">first_task</div>
            <div class="vue-flow__node" data-id="root.second_task" id="action" style="height:50px;width:220px">
              SCRIPTS Docker second_task scripts.shell.Commands</div>
            <div class="vue-flow__node" data-id="root.hello_world">hello_world</div>
            <div class="vue-flow__edge" aria-label="Edge from root.first_task to root.second_task">→</div>
            <div class="vue-flow__edge" aria-label="Edge from root.second_task to root.hello_world">→</div>
          </div>`
        HostessCoach.start({
          title: 'Flow',
          steps: [{ target: 'second_task', instruction: 'Commands', event: 'manual', highlight: 'outline' }],
        })
      })
      const readFlow = () => page.evaluate(() => hostessWorkflow(location.href))
      await page.evaluate(() => {
        document.body.insertAdjacentHTML('beforeend', `
          <section style="opacity:0">
            <div class="react-flow__node">invisible_node</div>
            <pre>tasks:
  - id: invisible_task
    type: io.kestra.plugin.core.log.Log</pre>
            <div class="monaco-editor"><div class="view-lines" aria-hidden="true" style="white-space:pre">
              <div>tasks:</div><div>  - id: invisible_line</div><div>    type: io.kestra.plugin.core.log.Log</div>
            </div></div>
          </section>
          <pre>tasks:
  - id: <span style="opacity:0">invisible_span</span>
    type: io.kestra.plugin.core.log.Log</pre>`)
      })
      const full = await readFlow()
      assert.deepEqual(full.nodes, ['first_task', 'second_task', 'hello_world'])
      assert.deepEqual(full.tasks.map((t) => t.id), ['second_task'])
      assert.equal(await page.evaluate(() => hostessWorkflow(location.href, ['invisible_node']).length), 0)
      assert.deepEqual(full.edges, [
        { from: 'first_task', to: 'second_task' },
        { from: 'second_task', to: 'hello_world' },
      ])
      assert.doesNotMatch(JSON.stringify(full), /privateCommand|SCRIPTS Docker/)
      await outline.waitFor({ state: 'visible', timeout: 1800 })
      const action = page.locator('#action')
      await action.evaluate((el) => {
        el.textContent = ''
        el.style.transform = 'translateX(-230px) scale(.2)'
      })
      await outline.waitFor({ state: 'hidden', timeout: 1800 })
      await note.filter({ hasText: 'масштаб' }).waitFor({ timeout: 1800 })
      assert.deepEqual((await readFlow()).edges, full.edges)
      await action.evaluate((el) => (el.style.transform = 'scale(.2)'))
      await outline.waitFor({ state: 'visible', timeout: 1800 })
      await note.filter({ hasText: 'масштаб' }).waitFor({ state: 'hidden', timeout: 1800 })
      assert(!/масштаб|не найден/.test(await note.innerText()))
      assert(Math.abs((await outline.boundingBox()).x - (await action.boundingBox()).x) < 16)
      console.log(
        'PASS stable Kestra node and edges from labelled card to icon, no outline outside panned graph',
      )
      await action.evaluate((el) => { el.parentElement.style.opacity = '0' })
      await outline.waitFor({ state: 'hidden', timeout: 1800 })
      assert.deepEqual((await readFlow()).nodes, [])
      await action.evaluate((el) => { el.parentElement.style.opacity = '1' })
      await outline.waitFor({ state: 'visible', timeout: 1800 })
      console.log('PASS transparent graph, editor, syntax span and old tasks excluded until actually visible')
    }
    {
      await page.goto(url + '/regions-long')
      const first = await page.evaluate(read, [page.url(), 0, null, false])
      assert.equal(first.next, 80)
      assert.equal(first.controls[0].label, 'Settings ⟦Layout⟧')
      const next = await page.evaluate(read, [page.url(), first.next, null, false])
      assert.equal(next.controls[0].label, 'Settings ⟦Account⟧')
      assert(next.controls[0].disclosure)
      const settings = { role: 'button', label: next.controls[0].label, optional: false }
      const result = await probe({ url: page.url(), width: 1200, height: 850, steps: [settings] }, url)
      assert.equal(result.clicked, 1)
      assert(result.controls.some((c) => c.appeared && c.label === 'Palette'))
      assert.equal(await page.locator('#target').isVisible(), false)
      await page.goto(url + '/regions-ambiguous')
      for (const offset of [0, 80])
        assert(!(await page.evaluate(read, [page.url(), offset, null, false])).controls[0].disclosure)
      console.log('PASS region disambiguation across pages, no handle when both region names match')
      await page.goto(url + '/ui/main/executions')
      const loaded = await page.evaluate(read, [page.url(), 0, null, false])
      const bundles = loaded.assets.map((a) =>
        require('node:crypto').createHash('sha256').update(a).digest('hex'),
      )
      assert.equal(bundles.length, 2)
      const visit = { url: url + '/ui/main/executions', width: 1100, height: 800, steps: [], assets: bundles }
      const historyView = await probe(visit, url)
      assert(historyView.controls.some((c) => c.label === 'Sort by State'))
      assert.match(historyView.preview, /^iVBOR/)
      assert.deepEqual(await probe({ ...visit, assets: bundles.slice(0, 1) }, url), {})
      assert.deepEqual(await probe({ ...visit, url: url + '/ui/main/unsafe-filter' }, url), {})
      const logs = await probe({ ...visit, url: url + '/ui/main/logs' }, url)
      assert(logs.controls.some(c => c.label === 'Sort by State'))
      assert(!JSON.stringify(logs.controls).includes('GREATER_THAN_OR_EQUAL_TO'))
      assert.deepEqual(await probe({ ...visit, url: url + '/ui/main/unknown-level' }, url), {})
      console.log(
        'PASS default client time range and observed production chunks, missing digest and unknown filter refused',
      )
      await page.goto(url + '/modules')
      const live = await page.evaluate(read, [page.url(), 0, null, false])
      const assets = live.assets.map((a) =>
        require('node:crypto').createHash('sha256').update(a).digest('hex'),
      )
      const request = {
        width: 1200,
        height: 850,
        url: page.url(),
        steps: [{ label: 'Tools', role: 'button', optional: false }],
      }
      assert.deepEqual(await probe({ ...request, assets: assets.slice(0, 1) }, url), {})
      const replay = await probe({ ...request, assets }, url)
      assert.equal(replay.clicked, 1)
      assert(replay.controls.some((c) => c.appeared && c.label === 'Palette'))
      console.log('PASS transformed TypeScript entry and TSX import require both exact live module digests')
      await page.goto(url + '/lazy-modules')
      const app = await page.evaluate(read, [page.url(), 0, null, false])
      assert(!app.assets.some((src) => src.includes('palette.tsx')))
      const digests = app.assets.map((a) =>
        require('node:crypto').createHash('sha256').update(a).digest('hex'),
      )
      const lazy = await probe(
        {
          ...request,
          url: page.url(),
          steps: [{ label: 'Artboard', role: 'button', optional: false }],
          assets: digests,
        },
        url,
      )
      assert.equal(lazy.clicked, 1)
      assert(lazy.controls.some((c) => c.appeared && c.label === 'Color scheme'))
      assert.equal(await page.getByText('Color scheme').count(), 0)
      console.log('PASS Vite TSX module first imported on click after observed runtime and entry')
    }
    await page.goto(url + '/forms?workspace=design')
    const manual = await probe(
      {
        url: page.url(),
        width: 1200,
        height: 800,
        steps: [{ label: 'Отчёты 2026', role: 'tab', optional: false }],
      },
      url,
    )
    assert.equal(manual.gesture, 'click')
    assert.equal(manual.hovered, 0)
    for (const label of ['Предпросмотр', 'Отправить', 'Очистить форму', 'Распечатать'])
      assert(
        manual.controls.some((c) => c.label === label && c.role === 'button' && c.appeared && !c.disclosure),
      )
    assert(!JSON.stringify(manual).includes('private'))
    console.log(
      'PASS follow-up after lesson navigation in same and new tabs, submit/reset/image/button captions read only',
    )
    await page.goto(url + '/flyout')
    for (const [label, target] of [
      ['Продукты', 'Фигуры'],
      ['Портфолио', 'Каталоги'],
    ]) {
      const controls = (await page.evaluate(read, [page.url(), 0, null, false])).controls
      const trigger = controls.find((c) => c.label === label)
      assert.equal(trigger.disclosure, 'hover')
      const result = await probe(
        {
          url: page.url(),
          width: 1200,
          height: 800,
          steps: [{ label, role: trigger.role, optional: false }],
        },
        url,
      )
      assert.equal(result.gesture, 'hover')
      assert.equal(result.clicked, 0)
      assert(result.controls.some((c) => c.appeared && c.label === target))
    }
    console.log('PASS flyout on link and plain nav group without following href')
    await page.goto(url + '/palette')
    await page.evaluate(() => {
      const attach = Element.prototype.attachShadow
      Element.prototype.attachShadow = function (opts) {
        return attach.call(this, this.hasAttribute('data-hostess') ? { mode: 'open' } : opts)
      }
    })
    for (const file of ['ui/font', 'ui/visuals', 'ui/steps', 'step-view', 'observe', 'workflow', 'overlay']) {
      await page.addScriptTag({ path: 'Extension/' + file + '.js' })
    }
    await page.locator('input[type=search]').fill('тема')
    const disabled = (await page.evaluate(read, [page.url(), 0, null, false])).controls.find(
      (c) => c.label === 'Тема интерфейса',
    )
    assert(disabled?.disabled && !disabled.disclosure)
    await page.evaluate(() =>
      HostessCoach.start({
        title: 'Показать',
        steps: [
          {
            target: 'Тема интерфейса',
            instruction: 'Посмотрите на кнопку',
            event: 'manual',
            highlight: 'outline',
          },
        ],
      }),
    )
    await page.locator('[data-hostess] #outline').waitFor({ state: 'visible', timeout: 3000 })
    assert.match(await page.locator('[data-hostess] dialog').innerText(), /недоступен/)
    const box = await page.locator('#theme').boundingBox(),
      ring = await page.locator('[data-hostess] #outline').boundingBox()
    assert(Math.abs(box.x - ring.x) < 16 && Math.abs(box.y - ring.y) < 16)
    console.log('PASS visible disabled button is highlighted in a manual explanation')
    await page.evaluate(() => {
      const dialog = document.createElement('dialog')
      dialog.textContent = 'Дождитесь загрузки'
      document.body.append(dialog)
      dialog.showModal()
    })
    assert(
      !(await page.evaluate(read, [page.url(), 0, null, false])).controls.some(
        (c) => c.label === 'Тема интерфейса',
      ),
    )
    await page.goto(url + '/history')
    const sections = (await page.evaluate(read, [page.url(), 0, null, false])).controls
    assert(sections.find((c) => c.label === 'Getting started')?.link?.endsWith('/docs/getting-started'))
    for (const label of ['Installation', 'Start here', 'Documentation']) {
      assert.equal(sections.find((c) => c.label === label)?.link, url + '/guide', label)
    }
    assert(sections.find((c) => c.label === 'Menu')?.disclosure)
    const standalone = await probe(
      {
        url: page.url(),
        width: 1100,
        height: 760,
        steps: [{ label: 'Menu', role: 'button', optional: false }],
      },
      url,
    )
    assert.equal(standalone.gesture, 'click')
    assert(standalone.controls.some((c) => c.appeared && c.label === 'Palette'))
    assert.equal(await page.getByText('Palette', { exact: true }).isVisible(), false)
    console.log('PASS documentation chapter links and standalone input menu in isolation')
    for (const label of [
      'Install',
      'Start',
      'Start trial',
      'Installation guide',
      'Installation instructions',
      'Tools',
      'More',
      'Settings',
      'Run',
      'Run flow',
      'Trigger now',
      'Publish',
      'Save changes',
      'Delete all triggers',
      'Archived',
      'Saved items',
    ]) {
      const blocked = sections.find((c) => c.label === label)
      assert(blocked && !blocked.disclosure && !blocked.link, label)
    }
    for (const [label, goal] of [
      ['Run history', 'Execution timeline'],
      ['Triggers', 'Detailed schedule'],
    ]) {
      assert(sections.find((c) => c.label === label)?.disclosure, label)
      const isolated = await probe(
        { url: page.url(), width: 1100, height: 760, steps: [{ label, role: 'tab', optional: false }] },
        url,
      )
      assert(
        isolated.clicked === 1 && isolated.controls.some((c) => c.label === goal && c.appeared),
        JSON.stringify(isolated),
      )
      assert.equal(await page.getByText(goal).isVisible(), false)
    }
    console.log(
      'PASS isolated Run history and Triggers tabs, explicit action controls excluded, modal stays respected',
    )
    await page.goto(url + '/diagram')
    const helpers = require('./unit/helpers.cjs')
    const env = helpers.context({
      location: { protocol: 'https:' },
      chrome: {
        permissions: { contains: async () => true },
        tabs: {
          get: async () => ({ id: 0, windowId: 1, url: page.url() }),
          onActivated: helpers.event(),
          onUpdated: helpers.event(),
        },
        scripting: {
          executeScript: async ({ func, args }) => [
            { documentId: 'current', result: await page.evaluate(func, args) },
          ],
        },
      },
      AbortSignal,
      fetch: async (_, options) => {
        assert.doesNotMatch(options.body, /runs|reference|Приём|Проверка/)
        const value = await probe(JSON.parse(options.body), url)
        return { ok: true, json: async () => value }
      },
    })
    for (const js of ['observe', 'workflow', 'computer', 'ui/panel', 'ui/steps']) env.load(js + '.js')
    const computer = env.HostessComputer(
      null,
      new Map([[0, { page: 'p', url: page.url() }]]),
      Boolean,
      (t) => t.url,
    )
    const evidence = env.HostessEvidence()
    const request = async (op, target) => {
      const command = { op, tab: 0, target, workflow: true, token: crypto.randomUUID() }
      const value = await computer.request({ selected: { tab: 0, page: 'p' }, command })
      evidence.add(command, value)
      return value
    }
    const chart = async () => {
      const snap = await request('inspect')
      const target = snap.items.find((c) => c.role === 'diagram')?.target
      assert(target)
      return request('open', target)
    }
    const found = await chart()
    assert.equal(found.navigation, 'canvas', JSON.stringify(found))
    assert.deepEqual(
      Array.from(found.items, (n) => n.label),
      ['Приём заказа', 'Проверка 2', 'Подготовка к выдаче'],
    )
    assert.doesNotMatch(JSON.stringify(found), /board|box|hash|runs|reference/)
    const step = env.HostessSteps.normalize(
      evidence.check({
        steps: [
          { target: found.items[1].label, instruction: 'Наличие', event: 'manual', highlight: 'outline' },
        ],
      }).steps[0],
    )
    assert(step.board?.box)
    await page.evaluate(() => {
      const attach = Element.prototype.attachShadow
      Element.prototype.attachShadow = function (opts) {
        return attach.call(this, this.hasAttribute('data-hostess') ? { mode: 'open' } : opts)
      }
    })
    for (const file of ['ui/font', 'ui/visuals', 'ui/steps', 'step-view', 'observe', 'workflow', 'overlay']) {
      await page.addScriptTag({ path: 'Extension/' + file + '.js' })
    }
    assert.equal(await page.evaluate(() => hostessBoard(location.href)), step.board.hash)
    await page.setViewportSize({ width: 752, height: 730 })
    await page.evaluate((step) => HostessCoach.start({ title: 'Схема', steps: [step] }), step)
    const mark = page.locator('[data-hostess] #outline')
    await mark.waitFor({ state: 'visible', timeout: 2500 })
    const outline = await mark.boundingBox(),
      canvas = await page.locator('canvas').boundingBox()
    assert(Math.abs(outline.x - canvas.x - (299 * canvas.width) / 840) < 14)
    assert(Math.abs(outline.width - (241 * canvas.width) / 840) < 29)
    await page.evaluate(() => document.querySelector('canvas').getContext('2d').clearRect(0, 0, 840, 280))
    await mark.waitFor({ state: 'hidden', timeout: 3000 })
    assert.equal((await chart()).reason, 'unchanged')
    computer.close()
    await page.setViewportSize({ width: 1280, height: 800 })
    console.log(
      'PASS canvas labels inside boxes, per pixel comparison, exact live digest, scaled node outline, rejected after redraw',
    )
    await page.goto(url + '/nested')
    assert.deepEqual(await probe({ ...input, assets: [] }, url), {})
    const opened = await probe(input, url)
    assert(
      opened.controls?.some((c) => c.label === 'Выравнивание'),
      JSON.stringify(opened),
    )
    const child = page.frameLocator('iframe').frameLocator('iframe')
    assert.equal(await child.locator('button').count(), 3)
    await page.addScriptTag({ path: 'Extension/observe.js' })
    assert.equal(
      await page.evaluate(
        (label) => observe(location.href, 0, null, false, false, label.toLowerCase())[0]?.id,
        button.label,
      ),
      'drawer',
    )
    for (const file of ['ui/font', 'ui/visuals', 'ui/steps', 'step-view', 'workflow', 'overlay']) {
      await page.addScriptTag({ path: 'Extension/' + file + '.js' })
    }
    await page.evaluate((label) => {
      window.statuses = []
      HostessCoach.start(
        {
          title: 'Меню',
          steps: [
            { target: label, instruction: 'Откройте меню', event: 'click' },
            { target: 'Выравнивание', instruction: 'Выравнивание', event: 'manual' },
          ],
        },
        { onProgress: (s) => window.statuses.push(s.index) },
      )
    }, button.label)
    await child.locator('#drawer').click()
    await page.waitForFunction(() => window.statuses.includes(1))
    assert.equal(await child.getByText('Выравнивание').count(), 1)
    await page.evaluate(() => HostessCoach.stop())
    await page.goto(url + '/studio')
    await page.evaluate(() => {
      document.querySelector('main').insertAdjacentHTML(
        'beforeend',
        `<svg style="display:none"><symbol id="menu"><path d="M2 4h16 M2 10h16" stroke="black"/></symbol></svg>
        <button><svg viewBox="0 0 20 20" width="20" height="20"><use href="#menu"/></svg></button>
        <button><svg viewBox="0 0 20 20" width="20" height="20"><use href="data:image/svg+xml,foo#menu"/></svg></button>
        <button><canvas width="22" height="22" id="avatar"></canvas></button>
        <button><canvas width="144" height="144" style="width:32px;height:32px" id="large"></canvas></button>
        <button><canvas width="32" height="32" id="colour"></canvas></button>`,
      )
      for (const id of ['avatar', 'large', 'colour']) {
        const ctx = document.getElementById(id).getContext('2d')
        if (id === 'colour') {
          for (let x = 0; x < 32; x++) {
            ctx.fillStyle = 'hsl(' + x * 11 + ' 100% 50%)'
            ctx.fillRect(x, 0, 1, 32)
          }
        } else ctx.fillRect(3, 3, 10, 10)
      }
    })
    const icons = await page.evaluate(read, [page.url(), 0, null, false, false])
    assert.equal(icons.controls.filter((c) => c.glyph).length, 1)
    assert.equal(icons.controls.find((c) => c.label === 'Настройки').link, url + '/settings')
    await page.goto(url + '/authors')
    const reveal = { role: 'button', label: 'Библиотека изданий', optional: false }
    const openCatalog = { role: 'button', label: 'Каталог', optional: false }
    const settings = { url: page.url(), width: 1250, height: 800 }
    const shown = await probe({ ...settings, steps: [reveal] }, url)
    assert.equal(shown.gesture, 'hover')
    assert.equal(shown.clicked, 0)
    assert(shown.controls.some((c) => c.label === 'Каталог' && c.appeared))
    const dynamic = await probe({ ...settings, steps: [reveal, openCatalog] }, url)
    assert.equal(dynamic.gesture, 'click')
    assert.equal(dynamic.clicked, 1)
    assert.equal(dynamic.hovered, 1)
    assert(dynamic.controls.some((c) => c.label === 'Образцы обложек' && c.appeared))
    assert.equal(await page.locator('#catalog').isVisible(), false)
    for (const file of ['ui/font', 'ui/visuals', 'ui/steps', 'step-view', 'observe', 'workflow', 'overlay']) {
      await page.addScriptTag({ path: 'Extension/' + file + '.js' })
    }
    await page.evaluate(() => {
      window.statuses = []
      HostessCoach.start(
        {
          title: 'Библиотека',
          steps: [
            { target: 'Библиотека изданий', instruction: 'Наведите указатель', event: 'hover' },
            { target: 'Каталог', instruction: 'Откройте каталог', event: 'click' },
            { target: 'Образцы обложек', instruction: 'Вот образцы', event: 'manual' },
          ],
        },
        { onProgress: (s) => window.statuses.push(s.index) },
      )
    })
    await page.locator('#drawer').dispatchEvent('mouseover')
    assert.deepEqual(await page.evaluate(() => statuses), [0])
    await page.locator('#drawer').hover()
    await page.waitForFunction(() => statuses.includes(1))
    await page.locator('#catalog').click()
    await page.waitForFunction(() => statuses.includes(2))
    await page.getByText('Образцы обложек').waitFor()
    assert.equal(await page.locator('#catalog').isVisible(), true)
    await page.evaluate(() => HostessCoach.stop())
    console.log(
      'PASS real hover, plain button, menu GET, trusted lesson transitions from hover to click to target',
    )
    await page.goto(url + '/shelf')
    const lower = await probe(
      {
        ...settings,
        url: page.url(),
        steps: [{ role: 'scroll', label: 'Инструменты дизайна', optional: false }],
      },
      url,
    )
    assert.equal(lower.gesture, 'scroll')
    assert.equal(lower.clicked, 0)
    assert(lower.controls.some((c) => c.appeared && c.label === 'Сетка колонок'))
    assert.equal(await page.locator('#shelf').evaluate((el) => el.scrollTop), 0)
    await page.evaluate(() => {
      const attach = Element.prototype.attachShadow
      Element.prototype.attachShadow = function (options) {
        return attach.call(this, this.hasAttribute('data-hostess') ? { mode: 'open' } : options)
      }
    })
    for (const file of ['ui/font', 'ui/visuals', 'ui/steps', 'step-view', 'observe', 'workflow', 'overlay']) {
      await page.addScriptTag({ path: 'Extension/' + file + '.js' })
    }
    await page.evaluate(() => {
      window.statuses = []
      HostessCoach.start(
        {
          title: 'Каталог',
          steps: [
            { target: 'Инструменты дизайна', event: 'scroll', instruction: 'Прокрутите список' },
            { target: 'Сетка колонок', event: 'manual', instruction: 'Вот сетка' },
          ],
        },
        { onProgress: (s) => statuses.push(s.index) },
      )
    })
    await page.locator('#shelf').dispatchEvent('scroll')
    assert.deepEqual(await page.evaluate(() => statuses), [0])
    await page.locator('#shelf').hover()
    await page.mouse.wheel(0, 150)
    await page.waitForFunction(() => statuses.includes(1), null, { timeout: 3000 })
    assert(await page.locator('#grid').isVisible())
    await page.waitForSelector('#outline')
    await page.mouse.wheel(0, 400)
    await page.waitForSelector('#find')
    assert(await page.locator('#outline').isHidden())
    await page.evaluate(() => {
      // Responsive menus (including MDN) dismiss on an outside click. The
      // reveal button belongs to the lesson, not the site.
      const trigger = document.createElement('button')
      trigger.textContent = 'Tools'
      trigger.id = 'menu-trigger'
      document.body.append(trigger)
      trigger.focus({ preventScroll: true })
      const close = () => { document.querySelector('#grid').hidden = true }
      trigger.addEventListener('blur', close, { once: true })
      document.addEventListener('click', close, { once: true })
    })
    await page.click('#find')
    await page.waitForSelector('#outline')
    assert(await page.locator('#find').isHidden())
    assert.equal(await page.evaluate(() => document.activeElement.id), 'menu-trigger')
    assert(await page.locator('#grid').isVisible())
    console.log('PASS clipped row offers explicit reveal and returns spotlight to the actual item')
    const runPath = (path, steps) => probe({ ...settings, url: url + path, steps }, url)
    const parents = [
      { role: 'button', label: 'Коллекции', optional: false, replay: 'click' },
      { role: 'treeitem', label: 'Библиотека стилей', optional: false, replay: 'click' },
      { role: 'combobox', label: 'Вид оформления', optional: false },
    ]
    const choice = await runPath('/studio-tools', parents)
    assert.equal(choice.clicked, 3)
    const item = choice.controls.find((c) => c.label === 'Градиентная заливка')
    assert.equal(item.role, 'option')
    assert(!item.disclosure && !item.link)
    console.log('PASS JS /collections, collapsed tree and non-editable picker, option is read-only')
    await page.goto(url + '/stream')
    const label = 'Прокрутка страницы'
    const stream = await runPath('/stream', [{ role: 'scroll', label, optional: false }])
    assert.equal(stream.gesture, 'scroll')
    assert(stream.controls.some((c) => c.label === 'Настройки ленты' && c.appeared))
    assert.equal(await page.evaluate(() => scrollY), 0)
    for (const file of ['ui/font', 'ui/visuals', 'ui/steps', 'step-view', 'observe', 'workflow', 'overlay'])
      await page.addScriptTag({ path: 'Extension/' + file + '.js' })
    await page.evaluate((label) => {
      window.statuses = []
      HostessCoach.start(
        {
          title: 'Лента',
          steps: [
            { target: label, event: 'scroll', instruction: 'Прокрутите страницу' },
            { target: 'Настройки ленты', event: 'manual', instruction: 'Вот настройки' },
          ],
        },
        { onProgress: (s) => statuses.push(s.index) },
      )
    }, label)
    await page.mouse.move(320, 247)
    await page.mouse.wheel(0, 3400)
    await page.waitForSelector('body > button', { timeout: 3400 })
    assert.equal(await page.locator('body > button').count(), 1)
    await page.waitForFunction(() => statuses.includes(1), null, { timeout: 4200 })
    await page.evaluate(() => HostessCoach.stop())
    console.log('PASS lazy page scroll in isolation, trusted lesson scroll waits for loaded target')
    console.log(
      'PASS isolated scroll loads a new list item, original scroll preserved, hint advances after item renders',
    )
    console.log(
      'PASS nested same-origin frames, SVG sprite, PNG and canvas icons, isolated trusted click, manual click advances the original lesson, excluded images',
    )
  } finally {
    await context.close()
    fs.rmSync(dir, { recursive: true, force: true })
  }
}
server.listen(0, '127.0.0.1', () => {
  const url = 'http://127.0.0.1:' + server.address().port
  if (process.argv.includes('--serve')) return console.log(url + workspace)
  test(url)
    .catch((e) => {
      console.error(e)
      process.exitCode = 1
    })
    .finally(() => server.close())
})
