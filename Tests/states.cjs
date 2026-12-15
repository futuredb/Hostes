// Exercise the same local examples used in the all-states page, without an account.
const { chromium } = require('playwright-core')
const { pathToFileURL } = require('node:url')
const { resolve } = require('node:path')
const assert = require('node:assert/strict')

;(async () => {
  const browser = await chromium.launch({ executablePath:process.env.PW, headless:true })
  try {
    const page = await browser.newPage({viewport:{width:1400,height:900}})
    const errors = []
    page.setDefaultTimeout(5000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('request', r => {
      if (r.method() !== 'GET' || r.url().includes(':41687')) errors.push(r.url())
    })
    const url = new URL(process.env.STEPS_URL || pathToFileURL(resolve('examples/steps.html')))
    url.search = '?states'
    await page.goto(url.href)
    const count = await page.locator('.tile').count()
    assert.equal(count, Number(await page.locator('a[href="#all"] small').textContent()))
    const select = async id => {
      await page.locator('a[href="#' + id + '"]').click()
      await page.locator('a[href="#' + id + '"][aria-current]').waitFor()
    }
    async function loadGroup() {
      const tiles = page.locator('.tile')
      for (let i = 0; i < await tiles.count(); i += 2) await tiles.nth(i).scrollIntoViewIfNeeded()
      await tiles.last().scrollIntoViewIfNeeded()
      await page.waitForFunction(() => [...document.querySelectorAll('.tile')].every(t =>
        t.querySelector('iframe[data-ready]')?.contentWindow.HostessStepView.current.card.open))
    }
    async function positions() {
      await loadGroup()
      const states = await page.locator('.tile iframe').evaluateAll(frames => frames.map(f => {
        const { card, $ } = f.contentWindow.HostessStepView.current
        const dot = $('#lessonDot').getBoundingClientRect()
        if (dot.left < 11 || dot.top < 11) throw Error('Clipped Dot in ' + f.title)
        const side = card.dataset.side
        const size = ['left','right'].includes(side) ? card.offsetHeight : card.offsetWidth
        const offset = parseFloat(card.style.getPropertyValue('--tip'))
        const startInset = ['right','bottom'].includes(side) ? 54 : 32
        const slot = [startInset,size/2,size-32].findIndex(x => Math.abs(x-offset)<1)
        const nose = new DOMPoint(16,1).matrixTransform($('#tip').getScreenCTM())
        const curve = $('#curve')
        const start = curve.getPointAtLength(0).matrixTransform($('#tether g').getScreenCTM())
        if ($('#tether').hasAttribute('hidden') || Math.hypot(nose.x-start.x,nose.y-start.y) > .1)
          throw Error('Detached curve in ' + f.title)
        return [f.dataset.position, {left:'right',right:'left',top:'bottom',bottom:'top'}[side]+'-'+slot]
      }))
      assert.equal(new Set(states.map(s=>s[0])).size,12)
      for (const [expected,actual] of states) assert.equal(actual,expected)
    }
    let total = 0
    for (const group of ['actions','highlight','content','target','lesson','voice','positions']) {
      await select(group)
      await loadGroup()
      total += await page.locator('.tile').count()
      if (group === 'actions' || group === 'content') {
        const frames = await page.locator('.tile iframe').evaluateAll(list => list.flatMap(f => {
          const media = f.contentWindow.HostessStepView.current.$('#image').querySelector('img, .hostess-scene')
          if (!media) return []
          const css = f.contentWindow.getComputedStyle(media)
          return [[f.title, css.backgroundColor, css.outlineWidth, css.outlineOffset]]
        }))
        assert.ok(frames.length > 0)
        for (const [name, ...style] of frames)
          assert.deepEqual(style, ['rgb(229, 229, 229)', '1px', '-1px'], name)
      }
      const outlines = await page.locator('.tile iframe').evaluateAll(frames => frames.flatMap(f => {
        const ring = f.contentWindow.HostessStepView.current.$('#outline')
        if (ring.hidden) return []
        const style = f.contentWindow.getComputedStyle(ring, '::after')
        const surface = f.contentDocument.querySelector('main').dataset.surface || 'light'
        return [{name:f.title, surface, click:ring.hasAttribute('data-click'), pulse:style.animationName,
          glow:style.boxShadow !== 'none', color:style.borderTopColor}]
      }))
      for (const o of outlines) {
        assert.equal(o.pulse, o.click ? 'breathe' : 'none', o.name)
        assert.equal(o.glow, o.click, o.name)
        if (!o.click) assert.equal(o.color, o.surface === 'dark' ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)', o.name)
      }
      if (group === 'highlight') {
        for (const theme of ['dark', 'light']) {
          await page.click('.mode [value=' + theme + ']')
          await page.waitForFunction(theme => [...document.querySelectorAll('.tile iframe')].every(f => {
            const ring = f.contentWindow.HostessStepView.current.$('#outline')
            if (ring.hidden || ring.hasAttribute('data-click')) return true
            const surface = f.contentDocument.querySelector('main').dataset.surface || theme
            const style = f.contentWindow.getComputedStyle(ring, '::after')
            return style.animationName === 'none' && style.boxShadow === 'none' &&
              style.borderTopColor === (surface === 'dark' ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)')
          }), theme)
        }
      }
      if (group === 'actions') {
        for (const title of ['Просмотр блока','Наведение на блок','Наведение на кнопку','Нажатие на блок','Нажатие на кнопку'])
          assert.equal(outlines.find(o => o.name === title)?.click, title.startsWith('Нажатие'), title)
        const frame = page.frameLocator('iframe[title="Нажатие на кнопку"]')
        await frame.locator('button.primary').click()
        await page.waitForFunction(() => document.querySelector('iframe[title="Нажатие на кнопку"]')
          .contentWindow.HostessStepView.current.$('h2').textContent === 'Проверьте настройки')
        const hover = page.frameLocator('iframe[title="Наведение на блок"]')
        await hover.locator('button.block').hover()
        await page.waitForFunction(() => document.querySelector('iframe[title="Наведение на блок"]')
          .contentWindow.HostessStepView.current.$('h2').textContent === 'Проверьте настройки')
        await page.mouse.move(0,0)
      }
      if (group === 'content') {
        const pictures = await page.locator('.tile iframe').evaluateAll(frames => frames.flatMap(f => {
          const svg = f.contentWindow.HostessStepView.current.$('#image').querySelector('.hostess-scene')
          if (!svg) return []
          return [{name:f.title, alt:svg.getAttribute('aria-label'), labels:svg.querySelectorAll('text').length}]
        }))
        assert.ok(pictures.length >= 6)
        for (const picture of pictures) {
          assert.ok(picture.alt, picture.name)
          if (picture.name !== 'Связи между блоками') assert.equal(picture.labels, 0, picture.name)
        }
      }
      if (group === 'voice') {
        for (const theme of ['dark', 'light']) {
          await page.click('.mode [value=' + theme + ']')
          await page.waitForFunction(theme => [...document.querySelectorAll('.tile iframe')].every(f => {
            const { card, $ } = f.contentWindow.HostessStepView.current
            const canvas = $('#lessonDot canvas')
            return card.classList.contains('dark') === (theme === 'dark') &&
              canvas.getContext('2d').getImageData(canvas.width/2,canvas.height/2,1,1).data[3] > 0
          }), theme)
          const headers = await page.locator('.tile iframe').evaluateAll(frames => frames.map(f => {
            const { $ } = f.contentWindow.HostessStepView.current
            const rect = id => $(id).getBoundingClientRect()
            const background = id => f.contentWindow.getComputedStyle($(id)).backgroundColor
            const [card,dot,voice,progress,close] = ['dialog','#lessonDot','#voice','#progress','#quit'].map(rect)
            const circle = f.contentWindow.getComputedStyle($('#lessonSurface'), '::before')
            const center = box => box.top + box.height / 2
            return { name:f.title, paper:background('#lessonSurface'), badge:background('#voice'), next:background('#next'),
              circle:[circle.backgroundColor,circle.width,circle.height,circle.borderRadius,circle.clipPath,circle.animationName],
              dotShadow:f.contentWindow.getComputedStyle($('#lessonDot')).boxShadow,
              geometry:[dot.width,dot.height,card.left-dot.left,card.top-dot.top,voice.width,voice.height],
              aligned:voice.left > dot.left && voice.left < dot.right && voice.right > dot.right &&
                center(voice) === center(progress) && center(voice) === center(close) &&
                voice.bottom < rect('h2').top && voice.right < progress.left && progress.right < close.left }
          }))
          for (const h of headers) {
            assert.equal(h.paper, theme === 'dark' ? 'rgb(36, 36, 36)' : 'rgb(247, 247, 247)', h.name)
            assert.deepEqual(h.circle, [h.paper,'52px','52px','50%','none','none'], h.name)
            assert.equal(h.dotShadow, 'none', h.name)
            assert.equal(h.badge, theme === 'dark' ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)', h.name)
            assert.equal(h.next,h.badge,h.name)
            assert.deepEqual(h.geometry,[52,52,10,10,26,26],h.name)
            assert.ok(h.aligned,h.name)
          }
        }
      }
      if (group === 'target') {
        const check = async (name, index) => {
          const f = page.locator('iframe[title="'+name+'"]')
          await f.scrollIntoViewIfNeeded()
          const match = await f.evaluate(frame => {
            const { $ } = frame.contentWindow.HostessStepView.current
            if ($('#outline').hidden) return -1
            const r = $('#outline').getBoundingClientRect()
            return [...frame.contentDocument.querySelectorAll('main button')].findIndex(b => {
              const rect = b.getBoundingClientRect()
              return Math.abs(rect.left-r.left-5)<1 && Math.abs(rect.top-r.top-5)<1
            })
          })
          assert.equal(match,index,name)
        }
        await check('Две кнопки в разных блоках', 1)
        await check('Блоки поменялись местами', 0)
        await check('Две неразличимые кнопки', -1)
      }
    }
    assert.equal(total,count)
    await positions()
    await page.click('.mode [value=dark]')
    assert.ok(await page.locator('main iframe').evaluateAll(frames=>frames.every(f=>
      f.contentWindow.HostessStepView.current.card.classList.contains('dark'))))
    await page.click('.play')
    await page.locator('dialog iframe[data-ready]').waitFor()
    await page.click('button[title="Следующий пример"]')
    await page.locator('dialog iframe[data-position="left-0"][data-ready]').waitFor()
    await page.click('button[title="Закрыть просмотр"]')
    await page.setViewportSize({width:390,height:845})
    await page.waitForFunction(()=>document.querySelector('iframe').contentWindow.innerWidth === 540)
    await positions()
    assert.deepEqual(errors,[])
    console.log('PASS',total,'isolated previews, click, hover, theme, expanded mode and 12 tip positions at both widths')
  } finally {
    await browser.close()
  }
})().catch(e => { console.error(e); process.exitCode = 1 })
