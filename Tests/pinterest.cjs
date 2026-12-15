// All page requests are fulfilled by this in-memory fixture, never by Pinterest.
// Only in the temporary test profile, allow scripted start without a toolbar click.
const { chromium } = require('playwright-core')
const fs = require('node:fs'),
  path = require('node:path'),
  os = require('node:os'),
  assert = require('node:assert/strict')
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hostess-pin-test-'))
const ext = path.join(root, 'Extension')
fs.cpSync(path.resolve('Extension'), ext, { recursive: true })
const file = path.join(ext, 'manifest.json'),
  m = require(file)
m.host_permissions.push('https://*.pinterest.com/*')
fs.writeFileSync(file, JSON.stringify(m))
const feed = `<!doctype html><meta charset="utf-8"><style>button,a{display:block;font-size:18px;margin:25px;padding:14px}nav{position:absolute;bottom:0}</style>
<button id="wrong">Изменить</button><nav><button aria-label="Настройки и поддержка" id="settings"><span>Меню</span></button></nav>
<script>let n=0;settings.onclick=()=>{n++;setTimeout(()=>{const a=document.createElement("a");a.id='link';a.href='https://ru.pinterest.com/settings/';a.textContent='Настройки';if(location.search.includes("newtab"))a.target="_blank";document.body.prepend(a)},180)}</script>`
const settings = `<!doctype html><meta charset="utf-8"><style>button{display:block;font-size:18px;margin:30px;padding:14px}</style>
<a href="/settings/edit-profile/">Изменение профиля</a><h1>Изменение профиля</h1><button id="wrong">Изменить</button>
<div><h2>Фотография</h2><button id="photo" aria-label="Изменить изображение профиля"><span>Изменить</span></button></div>
<script>let changed=0;photo.onclick=()=>{document.body.insertAdjacentHTML("afterbegin",'<div role="dialog"><h2>Поменять изображение</h2><button id="choose">Выбрать фото</button></div>');choose.onclick=()=>changed++}</script>`
;(async () => {
  const context = await chromium.launchPersistentContext('', {
    headless: true,
    executablePath: process.env.CHROME,
    args: ['--disable-extensions-except=' + ext, '--load-extension=' + ext, '--no-first-run'],
  })
  try {
    context.setDefaultTimeout(5200)
    await context.route('https://*.pinterest.com/**', (r) =>
      r.fulfill({
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: r.request().url().includes('/settings/') ? settings : feed,
      }),
    )
    const worker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'))
    const id = worker.url().split('/')[2]
    const state = () =>
      worker.evaluate(async () =>
        Object.values(await chrome.storage.session.get(null))
          .filter((x) => x.lesson)
          .map((x) => [x.index, x.checked]),
      )
    const wait = async (i, c) => {
      for (let j = 0; j < 45; j++) {
        if ((await state()).some((v) => v[0] === i && v[1] === c)) return
        await new Promise((r) => setTimeout(r, 80))
      }
      throw Error('expected ' + i + ' ' + c + ' got ' + JSON.stringify(await state()))
    }
    for (const mode of ['same', 'newtab']) {
      const tab = await context.newPage()
      await tab.goto('https://se.pinterest.com/?' + mode)
      await tab.bringToFront()
      await worker.evaluate(async () => {
        const [active] = await chrome.tabs.query({ url: 'https://se.pinterest.com/*' })
        const target = { tabId: active.id }
        const lesson = {
          title: 'Проверка навигации',
          question: '',
          source: '',
          steps: [
            'Настройки и поддержка',
            'Настройки',
            'Изменить фото профиля',
            'Выбрать фото',
            'Проверить',
          ].map((target, i) => ({
            target,
            also: '',
            instruction: target,
            why: '',
            event: i === 4 ? 'manual' : 'click',
            check: '',
          })),
        }
        const run = crypto.randomUUID()
        await chrome.storage.session.set({
          ['lesson:' + active.id]: {
            run,
            origin: 'https://se.pinterest.com',
            lesson,
            index: 0,
            updated: Date.now(),
          },
        })
        const files = chrome.runtime.getManifest().content_scripts[0].js.filter((f) => f !== 'settings.js')
        await chrome.scripting.executeScript({ target, files })
        await chrome.scripting.executeScript({
          target,
          func: (l, run) => HostessCoach.start(l, { run }),
          args: [lesson, run],
        })
      })
      await tab.waitForSelector('[data-hostess]')
      await tab.click('#wrong')
      await tab.dispatchEvent('#settings span', 'click')
      await tab.waitForTimeout(280)
      await wait(0, 0)
      await tab.evaluate(() => {
        document.querySelector('#link')?.remove()
      })
      await tab.click('#settings span')
      await wait(1, 1)
      await tab.waitForSelector('#link')
      await tab.waitForTimeout(240)
      const next = mode === 'newtab' ? context.waitForEvent('page') : Promise.resolve(tab)
      await tab.click('#link')
      const page = await next
      await page.waitForURL('https://ru.pinterest.com/settings/')
      await page.waitForSelector('[data-hostess]')
      await wait(2, 2)
      await page.click('#wrong')
      await wait(2, 2)
      await page.click('#photo span')
      await wait(3, 3)
      await page.click('#choose')
      await wait(4, 4)
      assert.equal(await page.evaluate(() => changed), 1)
      console.log(
        'PASS ' +
          mode +
          ', real trusted event, dynamic menu, redirect, decoy ignored, one chooser action, manual confirmation pending.',
      )
      if (page !== tab) await page.close()
      await tab.close()
    }
  } finally {
    await context.close()
    fs.rmSync(root, { recursive: true, force: true })
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
