// Panel and offscreen audio share one on-demand Native Messaging port.
// Only the worker can submit probes. A page overlay cannot start a job.
;(() => {
  if (location.protocol !== 'chrome-extension:') return
  const missing = 'Браузер не видит модуль Codex. Подключите Хостес и повторите запрос.'
  const lost = 'Связь с модулем Codex прервалась. Повторите запрос.'
  const failure = (message = lost) => ({ error: message, reason: 'module', unavailable: message === missing })
  if (typeof document !== 'undefined') {
    globalThis.HostessCodex = {
      async request(path, data) {
        try {
          return await chrome.runtime.sendMessage({ kind: 'codex', path, data }) || failure()
        } catch {
          return failure('Перезагрузите расширение и снова откройте панель Хостес.')
        }
      },
    }
    return
  }

  const pending = new Map()
  let port, idle, counter = 0
  function complete(seq, result) {
    const task = pending.get(seq)
    if (!task) return
    pending.delete(seq)
    clearTimeout(task.timer)
    task.signal?.removeEventListener('abort', task.abort)
    task.resolve(result)
    if (!pending.size && port) {
      // Polling keeps a lesson alive. Closing the panel also bounds the
      // lifetime of an abandoned CLI job, even if pagehide never fired.
      idle = setTimeout(() => {
        const previous = port
        port = null
        previous?.disconnect()
      }, 35000)
    }
  }
  function disconnect(connection, error) {
    if (connection !== port) return
    port = null
    clearTimeout(idle)
    for (const seq of pending.keys()) complete(seq, error)
  }
  function connect() {
    const connection = chrome.runtime.connectNative('app.hostess.codex')
    let ready = false
    connection.onDisconnect.addListener(() => {
      void chrome.runtime.lastError
      disconnect(connection, failure(ready ? lost : missing))
    })
    connection.onMessage.addListener(({ seq, chunk, more }) => {
      if (connection !== port) return
      const task = pending.get(seq)
      if (!task) return
      ready = true
      if (typeof chunk !== 'string' || typeof more !== 'boolean' ||
          task.body.length + chunk.length > 8 * 1024 * 1024) return complete(seq, failure())
      task.body += chunk
      if (!more) {
        try { complete(seq, JSON.parse(task.body)) } catch { complete(seq, failure()) }
      }
    })
    return connection
  }
  async function request(path, data, signal) {
    if (signal?.aborted) return failure()
    if (pending.size >= 64) return failure('Модуль занят. Повторите запрос чуть позже.')
    clearTimeout(idle)
    try { port ??= connect() } catch { return failure(missing) }
    const seq = counter = (counter + 1) >>> 0
    return new Promise(resolve => {
      const abort = () => complete(seq, failure())
      const ms = path === 'probe' ? 31000 : path.startsWith('voice/') ? 22000 : 8500
      const timer = setTimeout(() => complete(seq, failure('Модуль Codex не ответил вовремя. Повторите запрос.')), ms)
      pending.set(seq, { resolve, timer, body: '', signal, abort })
      signal?.addEventListener('abort', abort, { once: true })
      try { port.postMessage({ seq, path, data }) } catch {
        const previous = port
        disconnect(previous, failure())
        previous.disconnect()
      }
    })
  }
  globalThis.HostessCodex = { request }
  const panel = chrome.runtime.getURL('ui/index.html')
  const audio = chrome.runtime.getURL('voice.html')
  const setup = chrome.runtime.getURL('setup.html')
  const lesson = new Set(['account', 'lesson', 'result', 'cancel', 'observation'])
  const speech = new Set(['voice/start', 'voice/read', 'voice/stop'])
  chrome.runtime.onMessage.addListener((message, sender, reply) => {
    if (message?.kind !== 'codex' || sender.id !== chrome.runtime.id) return
    const url = sender.url?.split(/[?#]/, 1)[0]
    const { path, data } = message
    if (!(url === setup && path === 'account' || url === panel && lesson.has(path) || (url === panel || url === audio) && speech.has(path))) return
    request(path, data).then(reply, () => reply(failure()))
    return true
  })
})()
