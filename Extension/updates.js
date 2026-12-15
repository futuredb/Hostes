// Only signed releases get a build number. A developer's unpacked checkout
// never requests writes or reloads, even if it has the same extension ID.
;(() => {
  const { version_name, version } = chrome.runtime.getManifest()
  const build = Number(version_name?.match(/\(stable (\d+)\)$/)?.[1])
  if (!build || version_name !== version + ' (stable ' + build + ')') return
  const name = 'hostess-update'
  let running = false

  async function idle() {
    const views = await chrome.runtime.getContexts({})
    if (views.some(view => view.contextType === 'SIDE_PANEL' ||
      view.documentUrl?.split(/[?#]/, 1)[0] === chrome.runtime.getURL('ui/index.html'))) return false
    const records = await chrome.storage.session.get(null)
    return !Object.entries(records).some(([key, value]) =>
      key.startsWith('lesson:') && value?.lesson && Date.now() - value.updated < 900000)
  }

  async function check() {
    if (running) return
    running = true
    let port, timer
    function finish() {
      clearTimeout(timer)
      port?.disconnect()
      running = false
    }
    try {
      if (!await idle()) return finish()
      port = chrome.runtime.connectNative('app.hostess.codex')
      timer = setTimeout(finish, 170000)
      port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError
        finish()
      })
      port.onMessage.addListener(async frame => {
        try {
          if (frame.seq !== 0 || frame.more !== false) return finish()
          const result = JSON.parse(frame.chunk)
          if (!Number.isSafeInteger(result.build) || result.build <= build || !await idle()) return finish()
          if (result.status === 'ready') {
            port.postMessage({seq:0, path:'update/apply', data:{build:result.build}})
            return
          }
          if (result.status === 'reload') chrome.runtime.reload()
        } catch { /* retry on the next alarm */ }
        finish()
      })
      port.postMessage({seq:0, path:'update/check', data:{build}})
    } catch { finish() }
  }

  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === name) return check()
  })
  chrome.runtime.onStartup.addListener(check)
  // Alarms may be cleared on restart. Don't reset the countdown on every wake.
  chrome.alarms.get(name).then(alarm => {
    if (!alarm) return chrome.alarms.create(name, {periodInMinutes:15})
  })
})()
