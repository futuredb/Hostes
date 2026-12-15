// Offline simulation of the real side panel. Separate origin, no planner or browser API.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'

const port = 4176
const types = { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml' }
const ui = ['styles.css', 'font.js', 'theme.js', 'codex.js', 'models.js', 'access.js', 'picker.js', 'chat.js', 'send-light.js', 'visuals.js', 'steps.js', 'tab-light.js', 'panel.js', 'main.js', 'logo.svg', 'chevron.svg']
const files = new Map([
  ['/', 'chat/index.html'], ['/demo.css', 'chat/demo.css'], ['/demo.js', 'chat/demo.js'],
  ['/fixture.js', 'chat/fixture.js'], ['/panel', '../Extension/ui/index.html'],
  ...ui.map(name => ['/' + name, '../Extension/ui/' + name]),
])
createServer(async (req, res) => {
  const path = req.url.split('?')[0]
  const file = files.get(path)
  if (!file || !['GET', 'HEAD'].includes(req.method) ||
      !['127.0.0.1:' + port, 'localhost:' + port].includes(req.headers.host)) {
    return res.writeHead(404).end()
  }
  try {
    let data = await readFile(new URL(file, import.meta.url), 'utf8')
    if (path === '/panel') data = data
      .replace(/<script src="(?:dot|speaker|narration)\.js"><\/script>/g, '')
      .replace('<script src="panel.js">', '<script src="/fixture.js"></script><script src="panel.js">')
    res.writeHead(200, {
      'Content-Type': types[file.split('.').pop()] + '; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'self'; connect-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'self'; form-action 'none'; base-uri 'none'",
    })
    res.end(data)
  } catch {
    res.writeHead(500).end('Не удалось прочитать файлы панели.')
  }
}).listen(port, '127.0.0.1', () => console.log('Симуляция Хостес · http://127.0.0.1:' + port + '/'))
