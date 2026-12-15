// Existing HTTP fixtures exercise the desktop protocol too. Only disposable
// profiles get this adapter. Tests/native.cjs uses the shipped transport.
const fs = require('node:fs')
const path = require('node:path')
module.exports = (folder, { endpoint = 'http://127.0.0.1:41687', probe = endpoint } = {}) => {
  fs.cpSync(path.resolve('Extension'), folder, { recursive: true })
  const file = path.join(folder, 'manifest.json')
  const manifest = JSON.parse(fs.readFileSync(file))
  manifest.host_permissions.push('http://127.0.0.1/*')
  fs.writeFileSync(file, JSON.stringify(manifest))
  fs.writeFileSync(path.join(folder,'ui/codex.js'), `
    globalThis.HostessCodex = {
      async request(path, data, signal) {
        const base = path === 'probe' ? ${JSON.stringify(probe)} : ${JSON.stringify(endpoint)}
        const response = await fetch(base + '/' + path, {
          method: 'POST', credentials:'omit', cache:'no-store', redirect:'error',
          headers: { 'Content-Type':'application/json' }, body:JSON.stringify(data), signal,
        })
        return response.json()
      }
    }
  `)
}
