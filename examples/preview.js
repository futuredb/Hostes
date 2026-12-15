window.hostessPreview = true
window.__TAURI__ = {
  core: {
    async invoke(cmd, args) {
      if (cmd === 'info' || cmd === 'apps' || cmd === 'plan') {
        const res = await fetch('/api/' + cmd, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(args?.request || {}),
        })
        if (!res.ok) throw Error('Сервер Хостес недоступен.')
        const value = await res.json()
        if (value.error) throw Error(value.error)
        return value
      }
      if (cmd === 'open_item' && args.kind === 'docs' && /^https:\/\//.test(args.url))
        window.open(args.url, '_blank', 'noopener,noreferrer')
    },
  },
}
