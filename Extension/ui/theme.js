;(() => {
  const root = document.documentElement,
    media = matchMedia('(prefers-color-scheme: dark)')
  const extension = location.protocol === 'chrome-extension:'
  let mode = 'system'
  function render() {
    const dark = mode === 'dark' || (mode === 'system' && media.matches)
    root.dataset.theme = dark ? 'dark' : 'light'
    document
      .querySelectorAll('[data-mode]')
      .forEach((b) => b.setAttribute('aria-pressed', b.dataset.mode === mode))
  }
  function set(value) {
    mode = value
    render()
    try {
      localStorage.setItem('hostess-theme', mode)
    } catch {}
    if (extension) chrome.storage.local.set({ theme: mode })
  }
  document.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => set(b.dataset.mode)))
  try {
    mode = localStorage.getItem('hostess-theme') || 'system'
  } catch {}
  render()
  media.addEventListener('change', render)
  if (extension) {
    chrome.storage.local.get('theme').then((v) => {
      mode = v.theme || mode
      render()
    })
    chrome.storage.onChanged.addListener((v, area) => {
      if (area === 'local' && v.theme) {
        mode = v.theme.newValue || 'system'
        render()
      }
    })
  }
})()

// Recover if a panel was loaded mid-update and the main script never initialized.
;(() => {
  const account = document.getElementById('account')
  const retry = document.getElementById('checkAccount')
  if (!account || !retry) return
  setTimeout(() => {
    if (account.hidden || !retry.hidden) return
    document.getElementById('accountTitle').textContent = 'Не удалось открыть Хостес'
    document.getElementById('accountHint').textContent = 'Обновите панель, чтобы повторить проверку.'
    retry.hidden = retry.disabled = false
    retry.textContent = 'Обновить панель'
    retry.onclick = () => location.reload()
  }, 8500)
})()
