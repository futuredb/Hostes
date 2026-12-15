// One local check on setup / panel open. It must not block the composer,
// reset the selected tab or send observations to Codex.
;(() => {
  if (location.protocol !== 'chrome-extension:' || !window.HostessCodex) return
  const help = document.querySelector('.cli-help')
  const status = document.getElementById('moduleStatus')
  const settings = document.getElementById('testModule')
  const docs = 'https://developers.openai.com/codex/'
  const states = {
    bridge: ['Подключите Хостес к браузеру', 'Браузер пока не может проверить Codex CLI.',
      'Как подключить', 'https://github.com/futuredb/Hostes#install'],
    missing: ['Установите Codex CLI', 'Для ответов и уроков нужен Codex CLI. После установки выполните codex login и войдите через ChatGPT.',
      'Установить Codex CLI', docs + 'cli/'],
    login: ['Войдите в Codex', 'В терминале выполните codex login и выберите вход через ChatGPT.',
      'Как войти', docs + 'auth/'],
    error: ['Не удалось проверить Codex CLI', 'В терминале проверьте команду codex login status.',
      'Помощь со входом', docs + 'auth/'],
  }
  help.innerHTML = `<strong></strong><p></p><div>
    <a target="_blank" rel="noopener noreferrer"><span></span><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M4 12l8-8M4 4h8v8"/></svg></a>
    <button type="button"><svg aria-hidden="true" viewBox="0 0 16 16"><path d="M13 7a5 5 0 1 0-1 4M13 3v4H9"/></svg>Проверить</button>
  </div>`
  const retry = help.querySelector('button')
  async function check() {
    if (retry.disabled) return
    retry.disabled = true
    if (settings) {
      settings.disabled = true
      status.textContent = 'Проверяю вход…'
    }
    let result
    try { result = await HostessCodex.request('account', {}) } catch {}
    const state = result?.codex ? 'ready' : result?.unavailable ? 'bridge'
      : result?.cli === 'missing' ? 'missing'
      : result?.cli === 'login' || (result?.codex === false && !result.cli) ? 'login' : 'error'
    if (status) status.textContent = state === 'ready' ? 'Codex подключён' : states[state][0]
    help.hidden = state === 'ready'
    if (!help.hidden) {
      const [title, hint, action, href] = states[state]
      help.querySelector('strong').textContent = title
      help.querySelector('p').textContent = hint
      help.querySelector('a').href = href
      help.querySelector('span').textContent = action
    }
    retry.disabled = false
    if (settings) settings.disabled = false
  }
  if (settings) {
    document.getElementById('moduleCheck').hidden = false
    settings.onclick = check
  }
  retry.onclick = check
  check()
})()
