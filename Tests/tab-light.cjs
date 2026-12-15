// Test the composited pixels, including any filters applied above the WebGL canvas.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')

async function pixels(page, selector = '.orbitItem[aria-current=true]') {
  const card = page.locator(selector)
  const png = await card.screenshot()
  return page.evaluate(async (base64) => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + base64
    await img.decode()
    const c = document.createElement('canvas')
    c.width = img.width
    c.height = img.height
    const ctx = c.getContext('2d')
    ctx.drawImage(img, 0, 0)
    const sample = (x, y) => [...ctx.getImageData(c.width * x, c.height * y, 1, 1).data].slice(0, 3)
    const lip = Math.max(...ctx.getImageData(c.width / 2, 0, 1, 3).data.filter((_, i) => i % 4 === 0))
    return { top: sample(.45, .18), body: sample(.48, .76), core: sample(.58, .95), lip }
  }, png.toString('base64'))
}

async function checkNeighbour(page, dark) {
  const selector = '.orbitItem[data-distance="1"]'
  const { lip, ...samples } = await pixels(page, selector)
  const fill = Object.values(samples).flat()
  assert.ok(Math.max(...fill) - Math.min(...fill) <= 1, 'Unselected cards have a solid fill')
  assert.ok(dark ? fill[0] >= 18 && fill[0] <= 25 : fill[0] >= 254, JSON.stringify(fill))
  const shadow = await page.locator(selector).evaluate((el) => getComputedStyle(el).boxShadow)
  assert.notEqual(shadow, 'none')
  if (dark) assert.ok(lip > fill[0] + 12, 'Dark glass has a reflective top edge')
  else assert.match(shadow, /0\.03\) 0px 0px 0px 1px/, 'The light stroke stays at 3% opacity')
}

async function run(browser, fallback) {
  const page = await browser.newPage({ viewport: { width: 376, height: 720 }, reducedMotion: 'reduce' })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.setDefaultTimeout(4000)
  try {
    await page.setContent('<html data-theme="dark"><body class="panel"><select id="tab" hidden></select></body></html>')
    await page.addStyleTag({ path: 'Extension/ui/styles.css' })
    await page.evaluate((fallback) => {
      window.hostessPanel = {}
      if (fallback) {
        const context = HTMLCanvasElement.prototype.getContext
        HTMLCanvasElement.prototype.getContext = function (type, ...options) {
          return type === 'webgl2' ? null : context.call(this, type, ...options)
        }
      }
    }, fallback)
    for (const file of ['tab-light', 'panel']) await page.addScriptTag({ path: 'Extension/ui/' + file + '.js' })
    await page.evaluate(() => {
      hostessPanel.mount(() => {})
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 32
      const ctx = canvas.getContext('2d')
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, 32, 32)
      ctx.fillStyle = '#f00'
      ctx.fillRect(7, 5, 18, 22)
      window.show = (fields) => {
        const item = { id: 1, title: 'A', host: 'a.example', ...fields }
        hostessPanel.drawTabs([item, { id: 2, title: 'B', host: 'b.example' }], item)
      }
      show({ icon: canvas.toDataURL() })
    })
    await page.waitForSelector('.orbitItem img.raster')
    if (!fallback) await page.waitForSelector('.orbitLight.ready')
    const red = await pixels(page)
    assert.ok(red.top.every((v) => v < 60), JSON.stringify(red))
    assert.ok(red.body[0] > red.body[1] + 70 && red.body[0] > red.body[2] + 70, JSON.stringify(red))
    await checkNeighbour(page, true)
    await page.evaluate(() => {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
        '<path fill="blue" d="M3 3h17v26H3z"/><path fill="lime" d="M20 3h9v26h-9z"/></svg>'
      show({ vector: 'data:image/svg+xml,' + encodeURIComponent(svg) })
    })
    await page.waitForSelector('.orbitItem img.vector')
    const blue = await pixels(page)
    assert.ok(blue.body[2] > blue.body[0] + 75, JSON.stringify(blue))
    assert.ok(blue.core[1] > blue.core[0] + 55, JSON.stringify(blue))
    assert.deepEqual(await pixels(page), blue, 'Reduced motion keeps the glass still')
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
    const milk = await pixels(page)
    assert.ok(milk.top.every((v) => v > 215), JSON.stringify(milk))
    assert.ok(milk.body[2] > milk.body[0] + 60, JSON.stringify(milk))
    assert.ok(milk.core[1] > milk.core[0] + 45, JSON.stringify(milk))
    assert.deepEqual(await pixels(page), milk, 'Theme changes repaint the still frame')
    assert.equal(await page.evaluate(() => getComputedStyle(document.body).backgroundColor), 'rgb(250, 250, 250)')
    await checkNeighbour(page, false)
    // Five colours plus a transparent area. The four broad stripes should
    // beat the tiny magenta detail, even after replacing a two-tone SVG.
    await page.evaluate(() => {
      const c = document.createElement('canvas')
      c.width = c.height = 32
      const ctx = c.getContext('2d')
      for (const [color, x, width] of [['red', 0, 10], ['lime', 10, 9], ['blue', 19, 7], ['yellow', 26, 6]]) {
        ctx.fillStyle = color
        ctx.fillRect(x, 4, width, 24)
      }
      ctx.fillStyle = 'magenta'
      ctx.fillRect(0, 0, 2, 2)
      show({ icon: c.toDataURL() })
    })
    const selected = page.locator('.orbitItem[aria-current=true]')
    await selected.locator('img.raster').waitFor()
    await page.waitForFunction(() => document.querySelector('.orbitItem[aria-current=true]').palette.length === 4)
    assert.deepEqual(await selected.evaluate(el => el.palette), [[1,0,0],[0,1,0],[0,0,1],[1,1,0]])
    const icon = await pixels(page, '.orbitItem[aria-current=true] img.raster')
    assert.deepEqual(icon.top, [0,255,0], 'Original green pixels are preserved')
    const multi = await pixels(page)
    assert.ok(multi.body[0] > multi.body[2]+35 && multi.core[1] > multi.core[2]+40, JSON.stringify(multi))
    if (!fallback) {
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await page.waitForTimeout(270)
      assert.notDeepEqual(await pixels(page), multi)
    }
    await page.evaluate(() => show({ icon: 'data:image/png;base64,YQ==' }))
    await page.waitForSelector('.orbitItem[aria-current=true].letter')
    const { core } = await pixels(page)
    assert.ok(Math.max(...core) - Math.min(...core) <= 1 && core[0] > 65, JSON.stringify(core))
    assert.deepEqual(errors, [])
    console.log('PASS favicon colours, SVG replacement, reduced motion and letter fallback', fallback ? 'CSS' : 'WebGL')
  } finally {
    await page.close()
  }
}

;(async () => {
  const browser = await chromium.launch({ executablePath: process.env.PW, headless: true })
  try {
    await run(browser, false)
    await run(browser, true)
  } finally {
    await browser.close()
  }
})()
