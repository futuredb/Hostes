const { readFileSync } = require('node:fs')
const { resolve } = require('node:path')
const vm = require('node:vm')

function context(overrides = {}) {
  const sandbox = vm.createContext({ URL, URLSearchParams, crypto, AbortController, TextEncoder, structuredClone, ...overrides })
  sandbox.window = sandbox
  if (overrides.fetch) sandbox.HostessCodex = {
    async request(path, data, signal) {
      const r = await overrides.fetch(path, { body: JSON.stringify(data), signal })
      return r.ok ? r.json() : null
    },
  }
  sandbox.load = (file) => {
    const name = resolve(__dirname, '../../Extension', file)
    return vm.runInContext(readFileSync(name, 'utf8'), sandbox, { filename: name })
  }
  return sandbox
}
function event() {
  const handlers = new Set()
  return {
    addListener: (fn) => handlers.add(fn),
    removeListener: (fn) => handlers.delete(fn),
    fire: (...args) => Promise.all([...handlers].map((fn) => fn(...args))),
    count: () => handlers.size,
  }
}
module.exports = { context, event }
