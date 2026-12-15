// A trusted click is not evidence that the application actually responded.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')

async function test() {
  const browser = await chromium.launch({ executablePath: process.env.PW })
  try {
    const page = await browser.newPage()
    page.setDefaultTimeout(8000)
    await page.setContent(`
      <button onclick="window.clicks++">Open reports</button>
      <h2 hidden>Reports</h2><h2 hidden>Reports</h2>
    `)
    await page.evaluate(() => {
      window.clicks = 0
      const attach = Element.prototype.attachShadow
      Element.prototype.attachShadow = function (options) {
        return attach.call(this, this.hasAttribute('data-hostess') ? { mode: 'open' } : options)
      }
    })
    for (const file of ['ui/font', 'ui/visuals', 'ui/steps', 'step-view', 'observe', 'workflow', 'overlay'])
      await page.addScriptTag({ path: 'Extension/' + file + '.js' })
    const show = (color, event = 'click') =>
      page.evaluate(
        ({ color, event }) => {
          window.events = []
          document.documentElement.style.setProperty('--primary', color)
          HostessCoach.start(
            {
              title: 'Отчёты',
              steps: [
                {
                  instruction: 'Откройте отчёты',
                  event,
                  target: 'Open reports',
                  check: 'Reports',
                  highlight: 'outline',
                },
              ],
            },
            { onProgress: (row) => events.push(row) },
          )
        },
        { color, event },
      )
    const stroke = () =>
      page
        .locator('[data-hostess] #outline')
        .evaluate((ring) => getComputedStyle(ring, '::after').borderTopColor)
    const progress = () => page.evaluate(() => events.map((e) => [e.status, e.index, e.checked]))
    const press = () => page.locator('body > button').click()
    const next = page.locator('[data-hostess] #next')
    const heads = page.locator('body > h2')
    const showReports = (count) =>
      heads.evaluateAll((rows, n) => rows.forEach((row, i) => (row.hidden = i >= n)), count)
    await show('')
    assert.equal(await stroke(), 'rgb(99, 91, 255)')
    await show('#fff')
    assert.equal(await stroke(), 'rgb(99, 91, 255)')
    await show('#202020', 'manual')
    assert.equal(await stroke(), 'rgb(0, 0, 0)')
    const expectFocus = async color => {
      await page.waitForFunction(expected => {
        const ring = document.querySelector('[data-hostess]').shadowRoot.querySelector('#outline')
        const css = getComputedStyle(ring, '::after')
        return !ring.hidden && css.borderTopColor === expected &&
          css.boxShadow === 'none' && css.animationName === 'none'
      }, color)
    }
    const black = 'rgb(0, 0, 0)', white = 'rgb(255, 255, 255)'
    const site = await page.addStyleTag({ content: `
      body { --surface: #fafafa; background:var(--surface); padding:50px }
      body[data-theme=night] { --surface:oklch(21% .03 250) }
      button { background:#111; color:white }
      article { padding:20px; background:rgb(255 255 255 / .8) }
      article[data-mode=dim] { background:rgb(255 255 255 / .1) }
    ` })
    await page.emulateMedia({colorScheme:'dark'})
    await page.locator('[data-hostess] dialog.dark').waitFor()
    await expectFocus(black)
    await page.evaluate(() => document.body.dataset.theme = 'night')
    await expectFocus(white)
    await page.evaluate(() => {
      document.body.prepend(document.createElement('article'))
      document.querySelector('article').append(document.querySelector('button'))
    })
    await expectFocus(black)
    await page.evaluate(() => document.querySelector('article').dataset.mode = 'dim')
    await expectFocus(white)
    await page.evaluate(() => {
      const panel = document.querySelector('article')
      panel.replaceWith(panel.firstChild)
      delete document.body.dataset.theme
    })
    await site.evaluate(el => el.remove())
    await expectFocus(black)
    const responsive = await page.addStyleTag({content:'html { color-scheme: light dark }'})
    await expectFocus(white)
    await page.emulateMedia({colorScheme:'light'})
    await expectFocus(black)
    await responsive.evaluate(el => el.remove())
    assert.deepEqual(await page.evaluate(async () => {
      const host = document.createElement('div')
      host.style.cssText = 'background:#181818;padding:30px'
      document.body.append(host)
      const shadow = host.attachShadow({mode:'open'})
      shadow.innerHTML = '<div style="background:white;display:inline-flex"><slot></slot></div>'
      const span = host.appendChild(document.createElement('span'))
      span.textContent = 'Palette'
      const nested = HostessVisuals.focusStroke(span)
      const frame = document.createElement('iframe')
      const loaded = new Promise(resolve => frame.onload = resolve)
      frame.srcdoc = '<main style="padding:15px"><button>View</button></main>'
      document.body.append(frame)
      await loaded
      const inner = frame.contentDocument.querySelector('button')
      frame.style.background = 'black'
      const transparent = HostessVisuals.focusStroke(inner)
      inner.parentElement.style.background = '#fafafa'
      const panel = HostessVisuals.focusStroke(inner)
      host.remove()
      frame.remove()
      return [nested,transparent,panel]
    }), ['#fff','#fff','#000'])
    console.log('PASS passive contrast follows the site, CSS tokens, translucent panels and the browser canvas')
    await show('#202020')
    assert.equal(await stroke(), 'rgb(32, 32, 32)')
    console.log('PASS explicit neutral primary, missing or white token fallback and black information stroke on an unstyled page')
    await press()
    await page.waitForFunction(() =>
      document.querySelector('[data-hostess]').shadowRoot.querySelector('p').textContent.includes('Пока не вижу «Reports»'),
    )
    assert((await progress()).every(([status, i, n]) => status === 'step' && !i && !n))
    assert.equal(await page.evaluate(() => clicks), 1)
    await showReports(2)
    await page.waitForTimeout(300)
    assert.deepEqual((await progress()).at(-1), ['step', 0, 0])
    await showReports(1)
    await page.locator('[data-hostess] #again').waitFor()
    assert.deepEqual(
      (await progress()).filter(([s]) => s === 'done'),
      [['done', 1, 1]],
    )
    console.log(
      'PASS inert click waits, ambiguous results ignored, a late unique result completes exactly once',
    )
    await show('#909090')
    assert.equal(await stroke(), 'rgb(144, 144, 144)')
    await press()
    await heads.first().evaluate((node) => node.replaceWith(node.cloneNode(true)))
    await page.waitForTimeout(300)
    assert.deepEqual((await progress()).at(-1), ['step', 0, 0])
    assert.match(await page.locator('[data-hostess] #why').innerText(), /«Подтвердить», только если видите результат/)
    assert.equal(await next.innerText(), 'Подтвердить')
    await next.click()
    assert.deepEqual((await progress()).at(-1), ['done', 1, 0])
    assert.equal(await page.evaluate(() => clicks), 2)
    console.log(
      'PASS a pre-existing result stays unverified after rerender, manual confirmation does not add a verified gesture',
    )
    for (const event of ['pointerdown', 'mousedown', 'Enter', 'Space']) {
      await showReports(0)
      const keyboard = event === 'Enter' || event === 'Space'
      await page.locator('body > button').evaluate(
        (button, type) => {
          button.addEventListener(type, () => (document.querySelector('h2').hidden = false), { once: true })
        },
        keyboard ? 'keydown' : event,
      )
      await show('#202020')
      if (keyboard) await page.locator('body > button').press(event)
      else await press()
      await page.locator('[data-hostess] #again').waitFor()
      assert.deepEqual((await progress()).at(-1), ['done', 1, 1], event)
    }
    assert.equal(await page.evaluate(() => clicks), 6)
    console.log(
      'PASS result appeared on pointerdown, mousedown, Enter or Space before click, no duplicate activation',
    )
    for (const [event, selector, control] of [
      ['hover', '.menu:hover', '<button>Open reports</button>'],
      ['focus', '.menu:focus-within', '<button>Open reports</button>'],
      ['change', '.menu:has(:checked)', '<input type="checkbox" aria-label="Open reports">'],
    ]) {
      await page.mouse.move(1, 1)
      await page.evaluate(
        ({ selector, control }) => {
          HostessCoach.stop()
          document.body.innerHTML =
            '<style>.menu{margin:100px;width:240px;padding:20px}.result{display:none}' +
            selector +
            ' .result{display:block}</style><div class="menu">' +
            control +
            '<button class="result">Reports</button></div>'
        },
        { selector, control },
      )
      await show('#202020', event)
      const trigger = page.locator('.menu > :first-child')
      assert(!(await page.locator('.result').isVisible()))
      if (event === 'hover') await trigger.hover()
      else if (event === 'focus') await page.keyboard.press('Tab')
      else await trigger.click()
      await page.locator('[data-hostess] #again').waitFor()
      assert.deepEqual((await progress()).at(-1), ['done', 1, 1], event)
      assert(await page.locator('.result').isVisible())
    }
    console.log('PASS CSS hover, focus-within and checked all reveal a result before the DOM event')
    await page.evaluate(() => {
      HostessCoach.stop()
      document.body.innerHTML = '<h1>Other section</h1><table><thead><tr><th>Flow</th><th>State</th></tr></thead></table>'
      HostessCoach.start({title:'Reports', steps:[{instruction:'Посмотрите на заголовки таблицы',
        event:'manual', section:'Reports', target:'Заголовки таблицы ⟦Столбцы⟧', highlight:'outline'}]})
    })
    const tableRing = page.locator('[data-hostess] #outline')
    await page.waitForTimeout(250)
    assert(!await tableRing.isVisible())
    await page.locator('table').evaluate(t => { t.hidden = true })
    await page.locator('h1').evaluate(h => { h.textContent = 'Reports' })
    const why = page.locator('[data-hostess] #why')
    await why.filter({ hasText: 'Пока не вижу заголовков' }).waitFor()
    assert.doesNotMatch(await why.innerText(), /Элемент не найден|вручную/)
    await page.locator('table').evaluate(t => { t.hidden = false })
    await tableRing.waitFor({state:'visible'})
    assert.doesNotMatch(await why.innerText(), /Пока не вижу заголовков/)
    assert.equal(await tableRing.getAttribute('data-click'),null)
    const row = await page.locator('thead tr').boundingBox()
    assert(Math.abs((await tableRing.boundingBox()).width - row.width) < 21)
    await page.locator('table').evaluate(t => t.after(t.cloneNode(true)))
    await tableRing.waitFor({state:'hidden'})
    console.log('PASS local table requires matching section and a single header row, no sort click')
    await page.evaluate(() => {
      HostessCoach.stop()
      document.body.innerHTML = '<nav><a href="#executions">Executions</a></nav><button>Execute</button>' +
        '<h1>Flows</h1><h1 hidden>Executions</h1>'
      window.events = []
      HostessCoach.start({title:'Studio', steps:[
        {event:'click',target:'Executions',instruction:'Откройте Executions',check:'Executions',checkHeading:true},
        {event:'manual',target:'Execute',instruction:'Найдите кнопку'},
      ]},{onProgress:event => events.push(event)})
    })
    await page.locator('nav a').click()
    await why.filter({hasText:'Жду появления'}).waitFor()
    await page.locator('h1').last().evaluate(h => { h.hidden = false })
    await page.waitForTimeout(350)
    assert.deepEqual((await progress()).at(-1), ['step', 0, 0])
    await page.locator('h1').first().evaluate(h => { h.hidden = true })
    await tableRing.waitFor({state:'visible'})
    assert.deepEqual((await progress()).at(-1), ['step', 1, 1])
    console.log('PASS section title appears after click, shared Execute, sidebar link and overlapping titles ignored')
    for (const mode of ['shadow', 'frame', 'nested']) {
      await page.evaluate(async mode => {
        HostessCoach.stop()
        document.body.innerHTML = '<button>Reports</button><div id="surface"></div>'
        let root = document.getElementById('surface')
        if (mode !== 'shadow') {
          const frame = document.createElement('iframe')
          frame.srcdoc = '<main></main>'
          const ready = new Promise(resolve => { frame.onload = resolve })
          root.append(frame)
          await ready
          root = frame.contentDocument.querySelector('main')
        }
        if (mode !== 'frame') root = root.attachShadow({mode:'open'})
        root.innerHTML = '<h1>Home</h1>'
        window.events = []
        window.tableMarkup = '<table><thead><tr><th>Flow</th><th>State</th></tr></thead></table>'
        window.reportsRoot = root
        document.querySelector('button').onclick = () => {
          setTimeout(() => { root.innerHTML = '<h1>Reports</h1>' }, 270)
        }
        HostessCoach.start({title:'Studio', steps:[
          {event:'click',target:'Reports',instruction:'Нажмите Reports',checkHeading:true,check:'Reports'},
          {event:'manual',section:'Reports',target:'Заголовки таблицы ⟦Столбцы⟧',instruction:'Столбцы'},
        ]},{onProgress:e => events.push(e)})
      }, mode)
      await press()
      await page.waitForFunction(() => events.at(-1)?.checked === 1, null, {timeout:2500})
      assert.equal(await page.evaluate(() => observe(location.href,0).controls.some(
        c => c.role === 'h1' && c.label === 'Reports')), true)
      if (mode !== 'shadow') {
        // A heading in the embedded report cannot qualify the host's table.
        await page.evaluate(() => document.body.insertAdjacentHTML('beforeend', tableMarkup))
        await page.waitForTimeout(250)
        assert(!await tableRing.isVisible())
      }
      await page.evaluate(() => { reportsRoot.innerHTML += tableMarkup })
      await tableRing.waitFor({state:'visible',timeout:2500})
      assert.equal(await tableRing.getAttribute('data-click'), null)
      await page.evaluate(() => document.body.insertAdjacentHTML('beforeend','<h1>Reports</h1>'))
      await tableRing.waitFor({state:'hidden',timeout:2500})
      assert.deepEqual((await progress()).at(-1), ['step', 1, 1])
      console.log('PASS delayed heading and local table in', mode, 'with competing heading rejected')
    }
    const coverage = await page.evaluate(() => {
      HostessCoach.stop()
      document.body.replaceChildren()
      for (let i = 1; i <= 90; i++) {
        const host = document.body.appendChild(document.createElement('x-entry'))
        host.style.display = i === 90 ? 'contents' : 'inline-block'
        host.attachShadow({mode:'open'}).innerHTML = i === 90
          ? '<button>Palette</button><div data-task-id="extract">extract</div>'
          : '<button>Tool ' + i + '</button>'
      }
      const first = observe(location.href, 0)
      const second = observe(location.href, first.next)
      const graph = hostessWorkflow(location.href)
      window.events = []
      HostessCoach.start({title:'Studio',steps:[
        {event:'click',target:'Palette',instruction:'Нажмите Palette'},
      ]},{onProgress:e => events.push(e)})
      return [first.next, first.controls.some(c => c.label === 'Tool 65'),
        second.controls.some(c => c.label === 'Palette'), !!second.truncated,
        graph.nodes, !!graph.truncated]
    })
    assert.deepEqual(coverage, [80, true, true, false, ['extract'], false])
    await tableRing.waitFor({state:'visible'})
    assert.notEqual(await tableRing.getAttribute('data-click'), null)
    await page.getByRole('button', {name:'Palette',exact:true}).click()
    await page.waitForFunction(() => events.at(-1)?.status === 'done')
    console.log('PASS paginated controls, workflow and trusted click in the 90th open shadow root')
    const limited = await page.evaluate(async () => {
      HostessCoach.stop()
      const status = () => [!!observe(location.href,0).truncated, hostessWorkflow(location.href).limits || []]
      for (let i = 90; i < 4096; i++) {
        const host = document.body.appendChild(document.createElement('x-item'))
        host.style.display = 'block'
        host.attachShadow({mode:'open'})
      }
      const result = [status()]
      document.body.replaceChildren()
      await Promise.all(Array.from({length:25}, () => new Promise(resolve => {
        const frame = document.createElement('iframe')
        frame.onload = resolve
        frame.srcdoc = '<button>Review</button>'
        document.body.append(frame)
      })))
      result.push(status())
      document.body.lastElementChild.remove()
      result.push(status())
      return result
    })
    assert.deepEqual(limited, [[true,['roots']], [true,['roots']], [false,[]]])
    console.log('PASS explicit partial coverage when eligible components or frames exceed the bounds')
    const pointerControls = await page.evaluate(() => {
      document.body.innerHTML = `
        <style>.tap,nav li,td span{cursor:pointer}</style>
        <div class="tap">Some private record</div>
        <form><div class="tap">Options</div></form>
        <button><span style="cursor:pointer">Help</span></button>
        <table><tr><td><span>Preferences</span></td></tr></table>
        <nav><li>Secret token</li><li>Save</li><li>Catalog</li></nav>
        <div class="tap"><input value="test">Menu</div>
        <div class="tap" id="tools"><span>Tools</span></div>
        <button id="editor" hidden>Palette editor</button>`
      const tools = document.querySelector('#tools')
      tools.addEventListener('click', e => {
        if (e.isTrusted) document.querySelector('#editor').hidden = false
      })
      const result = observe(location.href, 0).controls
      window.events = []
      HostessCoach.start({title:'Studio',steps:[
        {event:'click',target:'Tools',check:'Palette editor',instruction:'Нажмите Tools'},
        {event:'manual',target:'Palette editor',instruction:'Вот редактор'},
      ]},{onProgress:e => events.push(e)})
      return result.map(i => [i.label,i.disclosure || null])
    })
    assert.deepEqual(pointerControls, [['Help','unmarked'],['Save',null],['Catalog','unmarked'],['Tools','unmarked']])
    await tableRing.waitFor({state:'visible'})
    assert.notEqual(await tableRing.getAttribute('data-click'),null)
    await page.locator('#tools span').click()
    await page.waitForFunction(() => events.some(e => e.index === 1 && e.checked === 1))
    assert.equal(await tableRing.getAttribute('data-click'),null)
    console.log('PASS cursor-only trigger, scoped label, no inherited duplicate or data record, verified result')
  } finally {
    await browser.close()
  }
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
