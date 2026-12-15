// Simulate a hung native login check and a failed UI update independently.
const { chromium } = require('playwright-core')
const { pathToFileURL } = require('node:url')
const { resolve } = require('node:path')
const assert = require('node:assert/strict')
;(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PW })
  const url = pathToFileURL(resolve('Extension/ui/index.html')).href
  try {
    await Promise.all(
      [false, true].map(async (missingMain) => {
        const page = await browser.newPage()
        await page.addInitScript(() => {
          window.fetch = async () => ({ ok: true, json: async () => ({ browsers: [] }) })
          window.__TAURI__ = {
            core: {
              invoke: async (cmd) => {
                if (cmd === 'info' && !window.available) return new Promise(() => {})
                return { codex: true, os: 'macos', apps: [], ax: false }
              },
            },
          }
        })
        if (missingMain) await page.route('**/main.js', (r) => r.abort(), { times: 1 })
        await page.goto(url)
        assert.ok(await page.isVisible('#accountTitle'))
        await page.waitForSelector('#checkAccount:visible:enabled', { timeout: 11000 })
        assert.doesNotMatch(await page.innerText('#accountTitle'), /Проверяю вход/)
        await page.evaluate(() => (window.available = true))
        if (missingMain) await page.addInitScript(() => (window.available = true))
        await page.click('#checkAccount')
        await page.waitForSelector('#home:visible', { timeout: 3000 })
        assert.ok(!(await page.isVisible('#account')))
        console.log('PASS retry after ' + (missingMain ? 'incomplete update' : 'stalled authentication'))
      }),
    )
  } finally {
    await browser.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
