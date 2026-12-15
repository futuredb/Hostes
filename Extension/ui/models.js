// These choices are local to this panel (or desktop WebView). The native
// planner independently validates model IDs before invoking the CLI.
;(() => {
  const models = [
    'gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.1-terra',
    'gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-sol', 'gpt-6-luna', 'gpt-5.6-luna',
  ]
  const defaults = { lessonModel: 'gpt-6.2-sol', visualModel: 'gpt-6.3-astra' }
  const values = { ...defaults }
  const name = id => id.replace(/^gpt-(.+)-(\w)(\w+)$/, (_, v, first, rest) =>
    'GPT-' + v + ' ' + first.toUpperCase() + rest)
  for (const field of Object.keys(defaults)) {
    const key = 'hostess.' + field
    const select = document.getElementById(field)
    const set = value => {
      values[field] = models.includes(value) ? value : defaults[field]
      if (select) select.value = values[field]
    }
    if (select) {
      select.replaceChildren(...models.map(id => new Option(name(id), id)))
      select.onchange = () => {
        set(select.value)
        try { localStorage.setItem(key, values[field]) } catch {
          document.getElementById('modelNotice').textContent = 'Выбор действует до закрытия панели.'
        }
      }
    }
    try { set(localStorage.getItem(key)) } catch { set(null) }
    window.addEventListener('storage', e => {
      if (e.key === key || e.key === null) set(e.newValue)
    })
  }
  window.HostessModels = Object.freeze({ current: () => ({...values}) })
})()
