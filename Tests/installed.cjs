// A fresh profile opens the onInstalled page asynchronously. Let it finish
// taking the active tab before choosing the fixture that stands in for a site.
module.exports = async function installed(browser) {
  const worker = browser.serviceWorkers()[0] || (await browser.waitForEvent('serviceworker'))
  const setup = new URL('/setup.html', worker.url()).href
  const deadline = Date.now() + 9000
  while (Date.now() < deadline) {
    const page = browser.pages().find((tab) => tab.url() === setup)
    if (page) {
      await page.waitForLoadState('domcontentloaded')
      return worker
    }
    await new Promise((resolve) => setTimeout(resolve, 40))
  }
  throw Error('The new profile did not open the Hostess setup page')
}
