// Exercise the native UI bindings without touching system windows or sending a Codex job.
const { chromium } = require('playwright-core'),
  assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url'),
  { resolve } = require('node:path')
;(async () => {
  const b = await chromium.launch({ headless: true, executablePath: process.env.PW })
  try {
    const p = await b.newPage({ viewport: { width: 510, height: 657 }, colorScheme: 'light' }),
      errors = []
    p.setDefaultTimeout(5000)
    p.on('pageerror', (e) => errors.push(e.message))
    await p.addInitScript(() => {
      const apps = [
        { name: 'Finder', pid: 1 },
        { name: 'Заметки', pid: 2 },
        { name: 'Dia', browser: true, pid: 3 },
      ]
      window.signedIn = false
      window.requests = []
      window.fetch = async (url) => {
        window.requests.push(url)
        return { ok: true, json: async () => ({ browsers: [] }) }
      }
      window.__TAURI__ = {
        core: {
          invoke: async (cmd, args) => {
            if (cmd === 'info' || cmd === 'apps')
              return { codex: window.signedIn, os: 'macos', apps, ax: false }
            if (cmd === 'plan') {
              window.last = args.request
              if (args.request.goal === 'Что это за программа?')
                return { text: 'Finder помогает работать с файлами.', steps: [] }
              return !args.request.answer
                ? { question: 'Какие именно файлы?' }
                : {
                    title: 'Поиск',
                    source: '',
                    steps: [
                      {
                        instruction: 'Нажмите «Поиск»',
                        why: 'Появится поле',
                        event: 'click',
                        target: 'Поиск',
                        also: 'Search',
                        check: '',
                      },
                    ],
                  }
            }
          },
        },
      }
    })
    await p.goto(pathToFileURL(resolve('Extension/ui/index.html')).href)
    await p.waitForSelector('#checkAccount:enabled')
    assert.equal(await p.isVisible('#home'), false)
    assert.deepEqual(await p.evaluate(() => window.requests), [])
    await p.evaluate(() => {
      window.signedIn = true
      window.dispatchEvent(new Event('focus'))
    })
    await p.waitForSelector('#home')
    await p.click('#macBtn')
    await p.click('#appPicker')
    await p.fill('#filter', 'finder')
    await p.press('#filter', 'Enter')
    assert.equal(await p.inputValue('#app'), '1')
    assert.equal(await p.locator('#app option').count(), 2)
    await p.fill('#goal', 'Что это за программа?')
    await p.click('#go')
    await p.waitForSelector('#reply')
    assert.match(await p.innerText('#reply'), /Finder/)
    assert.equal(await p.isVisible('#tutor'), false)
    await p.fill('#goal', 'Как найти файлы?')
    assert.equal(await p.isVisible('#reply'), false)
    await p.click('#go')
    await p.fill('#answer', 'Недавние файлы')
    await p.click('#go')
    await p.waitForSelector('#action')
    await p.setViewportSize({ width: 376, height: 390 })
    await p.waitForSelector('#lessonDot #voice[aria-pressed=false]')
    const dot = await p.locator('#lessonDot').boundingBox()
    const tutor = await p.locator('#tutor').boundingBox()
    assert.ok(dot.x >= 0 && dot.y >= 0 && dot.x < tutor.x && dot.y < tutor.y)
    assert.ok(await p.locator('#tutor #lessonSurface').evaluate(surface => {
      const circle = getComputedStyle(surface, '::before')
      return circle.borderRadius === '50%' && circle.width === circle.height &&
        circle.backgroundColor === getComputedStyle(surface).backgroundColor
    }))
    assert.equal(await p.locator('#voice').count(), 1)
    const controls = await p.evaluate(() => ['voice','progress','exit'].map(id => {
      const rect = document.getElementById(id).getBoundingClientRect()
      return rect.top + rect.height / 2
    }))
    assert.equal(new Set(controls).size, 1)
    for (const theme of ['light', 'dark', 'light']) {
      await p.emulateMedia({colorScheme:theme})
      await p.waitForFunction(theme => ['voice','next'].every(id =>
        getComputedStyle(document.getElementById(id)).backgroundColor ===
          (theme === 'light' ? 'rgb(0, 0, 0)' : 'rgb(255, 255, 255)')), theme)
    }
    const request = await p.evaluate(() => window.last)
    assert.equal(request.lessonModel, 'gpt-6.2-sol')
    assert.equal(request.visualModel, 'gpt-6.3-astra')
    assert.equal(request.app, 'Finder (macos)')
    assert.equal(request.docs, undefined)
    await p.click('#next')
    assert.equal(await p.innerText('#action'), 'Вы прошли все шаги')
    await p.click('#exit')
    await p.setViewportSize({ width: 510, height: 657 })
    await p.click('#settings')
    await p.click('[data-mode=dark]')
    await p.selectOption('#visualModel', 'gpt-6-astra')
    await p.click('#closePrefs')
    assert.equal(await p.getAttribute('html', 'data-theme'), 'dark')
    await p.click('#settings')
    assert.equal(await p.inputValue('#visualModel'), 'gpt-6-astra')
    await p.click('[data-mode=light]')
    await p.click('#closePrefs')
    assert.equal(await p.getAttribute('html', 'data-theme'), 'light')
    assert.deepEqual(errors, [])
    console.log('PASS desktop application selection, search, clarification, lesson and appearance')
  } finally {
    await b.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
