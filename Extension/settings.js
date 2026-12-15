// Only the settings route can resume a pending transition. Never start
// automatically just because someone visited their Pinterest settings.
;(() => {
  if (!HostessPinterest.isSettings(location)) return
  chrome.runtime
    .sendMessage({ kind: 'settings-ready' })
    .then((record) => {
      if (!record || !record.lesson?.steps?.[record.index] || document.querySelector('[data-hostess]'))
        return
      HostessCoach.start(record.lesson, {
        index: record.index,
        run: record.run,
        checked: record.checked,
      })
    })
    .catch(() => {})
})()
