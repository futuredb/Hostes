// Use the production scripts in the local gallery. Expose its closed shadow only in this test.
const { chromium } = require('playwright-core')
const { pathToFileURL } = require('node:url')
const { resolve } = require('node:path')
const assert = require('node:assert/strict')
require('../Extension/ui/steps.js')
const schema = require('../src/lesson.json').properties.steps.items
assert.deepEqual(schema.properties.component.enum, HostessSteps.components)
assert.deepEqual(schema.properties.highlight.enum, HostessSteps.highlights)
assert.deepEqual(schema.properties.visual.enum, HostessSteps.visuals)
assert.deepEqual(schema.properties.challenge.enum, HostessSteps.challenges)
const direct = HostessSteps.normalize({
  instruction: 'Сохраните',
  why: 'Длинное пояснение '.repeat(20),
  challenge: 'direct',
  visual: 'merge',
  imageBrief: 'лишнее',
})
assert.equal(direct.visual, 'none')
assert.equal(direct.imageBrief, '')
const fields = {
  style: 'background:red',
  primary: '#ff1188',
  secondary: '#005500',
  html: '<b>',
  svg: '<svg>',
  animation: 'fast',
  selector: '*',
}
const locked = HostessSteps.normalize({
  ...fields,
  instruction: 'Текст',
  challenge: 'result',
  visual: 'digest',
})
for (const key of Object.keys(fields)) {
  assert.ok(!Object.hasOwn(locked, key))
  assert.ok(!Object.hasOwn(schema.properties, key))
}
assert.equal(HostessSteps.normalize({ instruction: 'Перетащите блок' }).visual, 'none')
assert.equal(HostessSteps.normalize({ challenge: 'relationship', visual: 'filter' }).visual, 'none')
assert.equal(HostessSteps.normalize({ challenge: 'context', visual: 'digest' }).visual, 'none')
assert.equal(HostessSteps.normalize({ challenge: 'gesture', visual: 'digest' }).visual, 'none')
assert.equal(HostessSteps.normalize({ challenge: 'result', visual: '<svg>' }).visual, 'none')
const intro = { component: 'intro', details: 'Текст', event: 'manual' }
assert.equal(HostessSteps.normalize(intro).component, 'intro')
assert.equal(HostessSteps.normalize(intro, 1).component, 'context')
assert.equal(HostessSteps.normalize({ ...intro, target: 'Объект' }).component, 'tooltip')
assert.equal(HostessSteps.normalize({ ...intro, details: '' }).component, 'dialog')
assert.equal(schema.additionalProperties, false)
assert.deepEqual(schema.required.sort(), Object.keys(schema.properties).sort())
assert.equal(HostessSteps.normalize({ target: 'X' }).component, 'tooltip')
assert.equal(HostessSteps.normalize({ component: 'dialog', event: 'manual' }, 1).component, 'message')
assert.equal(HostessSteps.normalize({ component: 'tooltip', highlight: 'spotlight' }).highlight, 'none')
assert.equal(HostessSteps.normalize({ target: 'X', event: 'submit' }).event, 'manual')
assert.equal(
  HostessSteps.normalize({ target: 'X', component: 'custom', highlight: 'unknown' }).highlight,
  'outline',
)
for (const src of [
  'https://example.com/1.png',
  'data:image/svg+xml;base64,AAAA',
  'data:image/png;base64,' + 'A'.repeat(262144),
]) {
  assert.equal(HostessSteps.validImage({ id: 'i', alt: 'example', src }), false)
}

async function checkTether(page, site) {
  await page.setViewportSize({ width: 1380, height: 860 })
  await site.evaluate(() => {
    document.body.style.height = '1800px'
    document.body.innerHTML = '<button style="position:absolute;left:470px;top:310px">Расписание</button>'
    scrollTo(0, 0)
    HostessCoach.start({
      steps: [
        { instruction: 'Откройте расписание', target: 'Расписание', event: 'click' },
        { instruction: 'Проверьте даты' },
      ],
    })
  })
  const frame = await page.locator('iframe').boundingBox()
  const card = site.locator('dialog'), tether = site.locator('#tether')
  const tip = site.locator('#tip'), curve = site.locator('#curve')
  const target = site.locator('body > button')
  const grab = async () => {
    const handle = await card.locator('#progress').boundingBox()
    await page.mouse.move(handle.x + 8, handle.y + handle.height / 2)
    await page.mouse.down()
  }
  await site.locator('dialog[data-side=right]').waitFor()
  assert.ok(await tether.isHidden())
  const original = await tip.elementHandle()
  const appearance = () => tip.evaluate(el => ({
    path: el.querySelector('path').getAttribute('d'),
    fill: getComputedStyle(el.querySelector('path')).fill,
    size: [el.width.baseVal.value, el.height.baseVal.value],
  }))
  const arrow = site.locator('#arrow')
  const before = await appearance()
  await grab()
  await page.mouse.move(frame.x + 780, frame.y + 580, { steps: 6 })
  assert.ok(await tip.evaluate((el, old) => el === old, original))
  assert.deepEqual(await appearance(), before)
  const pin = await arrow.boundingBox()
  const button = await target.boundingBox()
  assert.ok(pin.x > button.x + button.width && pin.x < button.x + button.width + 20)
  assert.equal(await card.getAttribute('data-side'), 'bottom')
  const first = await curve.getAttribute('d')
  await page.mouse.move(frame.x + 110, frame.y + 300, { steps: 10 })
  await page.mouse.up()
  assert.equal(await card.getAttribute('data-side'), 'left')
  assert.deepEqual(await arrow.boundingBox(), pin)
  assert.notEqual(await curve.getAttribute('d'), first)
  await tether.evaluate((svg) => {
    const stroke = getComputedStyle(svg.querySelector('use:last-of-type'))
    if (stroke.strokeLinecap !== 'round' || stroke.strokeDasharray === 'none' ||
        parseFloat(stroke.strokeWidth) < 3 || stroke.pointerEvents !== 'none') throw Error('Invalid dash styling')
    const path = svg.querySelector('#curve'), matrix = svg.querySelector('g').getScreenCTM()
    const point = distance => path.getPointAtLength(distance).matrixTransform(matrix)
    const tip = svg.getRootNode().querySelector('dialog #tip')
    const nose = new DOMPoint(16, 1).matrixTransform(tip.getScreenCTM())
    if (Math.hypot(point(0).x - nose.x, point(0).y - nose.y) > .1) throw Error('Curve misses tip')
    const length = path.getTotalLength()
    const end = point(length)
    const card = svg.getRootNode().querySelector('dialog').getBoundingClientRect()
    const arrow = svg.querySelector('#arrow').getBoundingClientRect()
    if (end.x < arrow.left || end.x > arrow.right || end.y < arrow.top || end.y > arrow.bottom)
      throw Error('Curve misses arrow')
    const target = document.querySelector('body > button').getBoundingClientRect()
    for (let i = 0; i < length; i += 3) {
      const p = point(i)
      if (p.x >= card.left && p.x <= card.right && p.y >= card.top && p.y <= card.bottom)
        throw Error('Curve crosses card')
      if (p.x >= target.left && p.x <= target.right && p.y >= target.top && p.y <= target.bottom)
        throw Error('Curve crosses target')
    }
  })
  const parked = await card.boundingBox()
  await site.evaluate(() => scrollTo(0, 80))
  await site.waitForFunction(() => {
    const tip = document.querySelector('[data-hostess]').shadowRoot.querySelector('#arrow')
    const target = document.querySelector('body > button').getBoundingClientRect()
    const base = new DOMPoint(0, 0).matrixTransform(tip.getScreenCTM())
    return scrollY === 80 && Math.abs(base.y - target.y - target.height / 2) < 1
  })
  assert.ok(Math.abs((await arrow.boundingBox()).y - pin.y + 80) < 1)
  assert.deepEqual(await card.boundingBox(), parked)
  await site.evaluate(() => scrollTo(0, 550))
  await tether.waitFor({ state: 'hidden' })
  await site.evaluate(() => scrollTo(0, 0))
  await tip.waitFor()
  await page.setViewportSize({ width: 1190, height: 740 })
  await site.waitForFunction(() => innerWidth < 1000)
  assert.deepEqual(await arrow.boundingBox(), pin)
  await target.evaluate(el => el.hidden = true)
  await tether.waitFor({ state: 'hidden' })
  await target.evaluate(el => el.hidden = false)
  await tip.waitFor()
  await target.click()
  await site.locator('dialog[data-component=message]').waitFor()
  assert.ok(await tether.isHidden())
  assert.ok(await card.locator('#tip').evaluate((el, old) => el === old, original))
  assert.ok(await tip.isHidden())
  await grab()
  await page.mouse.move(frame.x + 100, frame.y + 150)
  await page.mouse.up()
  assert.ok(await tether.isHidden())
  await site.click('#quit')
  console.log('PASS moving tip, fixed arrow, dashed curve, scrolling, click-through and step reset')
}

;(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PW, headless: true })
  try {
    const p = await browser.newPage({ viewport: { width: 1160, height: 800 }, colorScheme: 'light' })
    p.setDefaultTimeout(3800)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    await p.addInitScript(() => {
      const attach = Element.prototype.attachShadow
      Element.prototype.attachShadow = function (opts) {
        return attach.call(this, this.hasAttribute('data-hostess') ? { mode: 'open' } : opts)
      }
    })
    await p.goto(process.env.STEPS_URL || pathToFileURL(resolve('examples/steps.html')).href)
    const site = p.frames()[1]
    const card = site.locator('dialog'),
      ring = site.locator('#outline')
    const select = (n) => p.locator('nav button').nth(n).click()
    const scene = site.locator('#image .hostess-scene')
    const diagram = await site.evaluate(() => {
      const slot = document.createElement('div')
      slot.hidden = true
      document.body.append(slot)
      const step = HostessSteps.normalize({
        target: 'Review',
        event: 'manual',
        challenge: 'relationship',
        visual: 'flow',
        connections: { center: 'Review', incoming: ['Source'], outgoing: ['Report', 'Log'] },
      })
      HostessSteps.renderImage(slot, step)
      const item = slot.querySelector('.hostess-scene')
      const result = [
        item.getAttribute('aria-label'),
        [...item.querySelectorAll('text')].map((n) => n.textContent),
        item.querySelectorAll('[data-run]').length,
      ]
      slot.remove()
      return result
    })
    assert.match(diagram[0], /Source.*Review.*Report, Log/)
    assert.deepEqual(diagram[1], ['Review', 'Source', 'Report', 'Log'])
    assert.equal(diagram[2], 3)
    console.log('PASS observed fork with three directed connections and four named nodes')
    await scene.waitFor()
    assert.match(await scene.getAttribute('aria-label'), /одно письмо/)
    assert.equal(await scene.locator('text').count(), 0)
    const animations = () =>
      scene.evaluate((svg) =>
        svg
          .getAnimations({ subtree: true })
          .map((a) => ({ loop: a.effect.getTiming().iterations === Infinity, state: a.playState })),
      )
    assert.ok((await animations()).length >= 3)
    assert.ok((await animations()).every((a) => a.loop && a.state === 'running'))
    await site.click('.hv-toggle')
    assert.ok((await animations()).every((a) => a.state === 'paused'))
    await site.click('.hv-toggle')
    assert.ok((await animations()).every((a) => a.state === 'running'))
    const palette = () =>
      scene.evaluate((el) => ['--primary', '--secondary'].map((name) => el.style.getPropertyValue(name)))
    const originalGeometry = await scene.innerHTML()
    assert.equal(await scene.locator('linearGradient, radialGradient, filter, image, script').count(), 0)
    await p.uncheck('#colorize')
    assert.deepEqual(await palette(), ['#202020', '#858585'])
    await p.check('#colorize')
    await p.locator('#primary').fill('#007b56')
    await p.locator('#secondary').fill('#eb6829')
    assert.deepEqual(await palette(), ['#007b56', '#eb6829'])
    assert.equal(await scene.innerHTML(), originalGeometry)
    assert.equal(await card.evaluate((el) => getComputedStyle(el).getPropertyValue('--primary')), '')
    assert.deepEqual(
      await site.evaluate(() => {
        const html = document.documentElement
        const style = html.style.cssText
        html.style.cssText = '--primary: 210 100% 40%;--accent: rgb(143 45 240)'
        const pair = HostessVisuals.readPalette()
        html.style.cssText = style
        return pair
      }),
      ['#0066cc', '#8f2df0'],
    )
    assert.equal(await card.count(), 1)
    assert.equal(await card.locator('header').innerText(), '')
    assert.equal(await card.locator('#progress i').count(), 6)
    assert.equal(await card.locator('#progress').getAttribute('aria-valuenow'), '3')
    assert.equal(await card.locator('aside').count(), 0)
    assert.deepEqual(
      await card.evaluate(async (el) =>
        Promise.all(
          ['h2', 'p'].map(async (q) => {
            const node = el.querySelector(q)
            const css = getComputedStyle(node)
            const fonts = await document.fonts.load(css.font, node.textContent)
            return [css.fontSize, css.lineHeight, css.fontWeight, fonts[0]?.family]
          }),
        ),
      ),
      [
        ['14px', '20px', '550', 'Hostess Geist'],
        ['14px', '20px', '400', 'Hostess Geist'],
      ],
    )
    assert.equal(await card.getAttribute('data-side'), 'left')
    await p.selectOption('#theme', 'dark')
    assert.equal(await card.evaluate((el) => el.classList.contains('dark')), true)
    assert.deepEqual(
      await card.evaluate((el) => [
        getComputedStyle(el.querySelector('h2')).color,
        getComputedStyle(el.querySelector('p')).color,
        getComputedStyle(el.querySelector('#back')).backgroundColor,
        getComputedStyle(el.querySelector('#next')).backgroundColor,
      ]),
      ['rgb(255, 255, 255)', 'rgb(205, 205, 205)', 'rgb(65, 65, 65)', 'rgb(255, 255, 255)'],
    )
    await p.uncheck('#media')
    assert.ok(await site.locator('#image').isHidden())
    await p.selectOption('#highlight', 'spotlight')
    assert.equal(await ring.getAttribute('data-highlight'), 'spotlight')
    const ringEffect = () => ring.evaluate((el) => {
      const style = getComputedStyle(el, '::after')
      return [style.borderTopColor, style.animationName, style.boxShadow]
    })
    assert.deepEqual(await ringEffect(), ['rgb(0, 0, 0)', 'none', 'none'])
    await select(5)
    const [stroke, pulse, glow] = await ringEffect()
    assert.notEqual(stroke, 'rgb(255, 255, 255)')
    assert.equal(pulse, 'breathe')
    assert.notEqual(glow, 'none')
    await p.emulateMedia({ reducedMotion: 'reduce' })
    assert.equal(await ring.evaluate((el) => getComputedStyle(el, '::after').animationName), 'none')
    await select(2)
    await p.selectOption('#state', 'missing')
    assert.ok(await ring.isHidden())
    assert.match(await card.locator('p').innerText(), /Пока не вижу «Дайджест».*Если вы уже выполнили действие/)
    await p.selectOption('#state', 'duplicate')
    assert.ok(await ring.isHidden())
    assert.match(await card.locator('p').innerText(), /несколько/)
    await p.selectOption('#state', 'ready')
    await ring.waitFor()
    await p.click('#restart')
    assert.ok(await card.evaluate((el) => el.matches(':modal')))
    await site.click('#next')
    assert.ok(await card.evaluate((el) => !el.matches(':modal')))
    assert.ok(await site.locator('#tip').isHidden())
    await site.click('#next')
    await site.locator('#image').waitFor()
    assert.equal(await scene.evaluate((svg) => svg.getAnimations({ subtree: true }).length), 0)
    assert.ok(await site.locator('.hv-toggle').isHidden())
    await site.click('#digest')
    await site.locator('#progress[aria-valuenow="4"]').waitFor()
    assert.ok(await site.locator('#image').isHidden())
    assert.ok(await ring.isHidden())
    assert.ok(await site.locator('#tip').isVisible())
    // Playwright dispatches an untrusted change for selectOption. Confirm manually.
    await site.selectOption('#frequency', { index: 1 })
    assert.equal(await card.locator('#progress').getAttribute('aria-valuenow'), '4')
    await site.click('#next')
    await ring.waitFor()
    assert.equal(await ring.getAttribute('data-highlight'), 'spotlight')
    const region = await site.locator('section').last().boundingBox()
    assert.equal((await ring.boundingBox()).width, region.width + 10)
    await site.locator('input[aria-label="Задачи"]').check()
    assert.equal(await card.locator('#progress').getAttribute('aria-valuenow'), '5')
    await site.click('#next')
    await site.click('main button')
    await site.locator('#again').waitFor()
    assert.ok(await ring.isHidden())
    await site.click('#again')
    await p.keyboard.press('Escape')
    await site.locator('[data-hostess]').waitFor({ state: 'detached' })
    console.log('PASS steps, image slot, themes, spotlight, manual and automatic transitions, replay, Escape')

    await select(5)
    await p.selectOption('#state', 'missing')
    assert.ok(await site.locator('main button').isHidden())
    assert.match(await card.locator('p').innerText(), /Пока не вижу «Сохранить».*«Я сделал»/)
    assert.ok(await ring.isHidden())
    await p.selectOption('#state', 'duplicate')
    assert.equal(await site.locator('main button').count(), 2)
    assert.match(await card.locator('p').innerText(), /несколько/)
    await site.click('#back')
    assert.equal(await p.inputValue('#state'), 'ready')
    assert.equal(await site.locator('main button').count(), 1)
    await ring.waitFor()
    await select(7)
    assert.ok(
      await card.evaluate((el) => {
        const r = el.getBoundingClientRect()
        return (
          el.matches(':modal') &&
          r.width > 520 &&
          Math.abs(r.left + r.width / 2 - innerWidth / 2) < 1 &&
          Math.abs(r.top + r.height / 2 - innerHeight / 2) < 1
        )
      }),
    )
    assert.equal(await card.locator('#next').innerText(), 'Начать')
    assert.ok(await site.locator('#image').isHidden())
    await site.click('#next')
    assert.equal(await card.getAttribute('data-component'), 'context')
    assert.ok(await card.evaluate((el) => !el.matches(':modal')))
    assert.equal(await card.locator('#reading').innerText(), await p.evaluate(() => sorting.steps[1].details))
    for (const label of [/фильтр/, /Удерживайте/, /объединяются/]) {
      await site.click('#next')
      assert.match(await scene.getAttribute('aria-label'), label)
      assert.equal(await scene.locator('text').count(), 0)
      assert.ok(await card.locator('#reading').isHidden())
    }
    console.log('PASS contextual visuals, site palette, reduced motion, centered intro and long text')
    for (const details of ['', 'Сначала выберите нужную папку.']) {
      await site.evaluate(details => {
        HostessCoach.start({ title:'Почта', steps:[{
          target:'Сохранить', event:'click', instruction:'Нажмите «Сохранить»',
          why:'Настройки применятся к следующему письму.', menuCheck:'replay', details,
        }] })
      }, details)
      const reading = card.locator('#reading')
      assert.equal(await reading.locator('summary').innerText(), details ? 'Подробнее' : 'Как это проверили')
      assert.equal(await card.locator('#why').innerText(), 'Настройки применятся к следующему письму.')
      assert.doesNotMatch(await reading.innerText(), /копии/)
      await reading.locator('summary').click()
      assert.match(await reading.innerText(), /обезличенной копии меню/)
      if (details) assert.ok((await reading.innerText()).includes(details))
    }
    console.log('PASS menu verification stays in accessible details, with and without authored text')
    await select(2)
    await p.setViewportSize({ width: 390, height: 760 })
    await p.evaluate(() => (document.querySelector('#appearance').open = false))
    await site.locator('dialog[data-side=bottom]').waitFor()
    const target = await site.locator('#digest').boundingBox(),
      box = await card.boundingBox()
    assert.ok(box.y >= target.y + target.height && box.x >= 12 && box.x + box.width <= 378)
    assert.ok(await site.locator('#tip').isVisible())
    await p.selectOption('#presets', '7')
    await site.evaluate(() => {
      HostessCoach.start({
        title: 'Урок',
        steps: [
          {
            component: 'intro',
            event: 'manual',
            instruction: 'Начало',
            why: 'Пояснение',
            details: '<img src=x>\\n\\n' + 'Абзац текста. '.repeat(200),
          },
        ],
      })
    })
    assert.ok(
      await card.evaluate((el) => {
        const body = el.querySelector('#content'),
          footer = el.querySelector('footer')
        return (
          body.scrollHeight > body.clientHeight &&
          !body.querySelector('img') &&
          footer.getBoundingClientRect().bottom < innerHeight &&
          el.getBoundingClientRect().top >= 12
        )
      }),
    )
    await site.evaluate(() => {
      HostessCoach.start(
        {
          steps: [
            {
              component: 'intro',
              event: 'manual',
              instruction: 'Познакомьтесь с Kestra',
              why: 'Здесь видны запуски.',
              details: 'Справка. '.repeat(250),
            },
          ],
        },
        { compact: true },
      )
    })
    assert.equal(await card.getAttribute('data-component'), 'message')
    assert.equal(await card.evaluate((el) => el.matches(':modal')), false)
    assert.ok(await card.locator('#reading details div').isHidden())
    await card.locator('#reading summary').click()
    assert.ok(await card.locator('#reading details div').isVisible())
    await p.selectOption('#presets', '2')
    await site.evaluate(() => {
      document.querySelector('#digest').closest('section').remove()
    })
    await ring.waitFor({ state: 'hidden' })
    assert.ok(await site.locator('#tip').isHidden())
    await site.evaluate(() => {
      const lesson = {
        title: 'Тест',
        steps: [
          {
            event: 'manual',
            component: 'tooltip',
            target: 'Панель',
            highlight: 'spotlight',
            instruction: '<script>Проверка</script>',
            why: 'а'.repeat(320),
            image: { id: 'broken', src: 'data:image/png;base64,AAAA', alt: 'broken' },
          },
        ],
      }
      HostessCoach.start(lesson)
    })
    assert.equal(await card.locator('script').count(), 0)
    await site.locator('#image img').waitFor({ state: 'detached' })
    await site.evaluate(() =>
      document.body.insertAdjacentHTML(
        'beforeend',
        '<div role="toolbar" aria-label="Панель" style="margin-top:900px;height:46px"></div>',
      ),
    )
    await site.click('#find')
    await ring.waitFor()
    assert.ok(await card.evaluate((d) => d.offsetTop + d.offsetHeight <= innerHeight - 11))
    assert.ok(await site.locator('article').evaluate((a) => a.scrollWidth === a.clientWidth))
    await site.evaluate(() => document.body.append(document.querySelector('[role="toolbar"]').cloneNode()))
    await ring.waitFor({ state: 'hidden' })
    await site.click('#quit')
    assert.equal(await site.locator('[data-hostess]').count(), 0)
    await checkTether(p, site)
    const art = await site.evaluate(() => {
      const drawing = [
        ['round',[10,20,60,36,14],'tint'],
        ['band',[43,52,60,95,99,80,118,60,7],'primary'],
        ['ring',[140,60,27,4],'shade'],
        ['oval',[140,60,16,12],'paper'],
        ['contour',[184,44,195,18,239,20,250,44,268,88,192,85,184,44],'primary'],
        ['area',[154,75,190,82,168,98],'ink'],
      ].map(([shape,points,tone]) => ({shape,points,tone,text:'',motion:'still'}))
      const slot = document.createElement('div')
      const step = HostessSteps.normalize({visual:'vector',challenge:'result',drawing,imageBrief:'Сцена'})
      HostessSteps.renderImage(slot,step,['#6366f1','#64748b'])
      const svg = slot.querySelector('.hostess-scene')
      return [...svg.querySelectorAll('g > *')].map(el => [
        el.localName,el.getAttribute('rx') || el.getAttribute('stroke-width') || el.getAttribute('d'),
      ])
    })
    assert.deepEqual(art.slice(0,4),[['rect','14'],['path','7'],['circle','4'],['ellipse','16']])
    assert.match(art[4][1],/^M.*C.*Z$/)
    assert.match(art[5][1],/^M.*Q.*Z$/)
    assert.deepEqual(errors, [])
    console.log('PASS narrow window, scrolling, dynamic and ambiguous regions, malformed image, text safety')
    await p.goto(pathToFileURL(resolve('Extension/ui/ring.html')).href)
    const nativeStroke = () => p.locator('div').evaluate(el => getComputedStyle(el).borderTopColor)
    for (const colorScheme of ['dark', 'light']) {
      await p.emulateMedia({colorScheme})
      assert.equal(await nativeStroke(), colorScheme === 'dark' ? 'rgb(255, 255, 255)' : 'rgb(0, 0, 0)')
      await p.evaluate(() => document.documentElement.toggleAttribute('data-click', true))
      assert.equal(await nativeStroke(), 'rgb(99, 91, 255)')
      await p.evaluate(() => document.documentElement.toggleAttribute('data-click', false))
    }
    console.log('PASS native outline follows the system appearance and keeps the action color')
  } finally {
    await browser.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
