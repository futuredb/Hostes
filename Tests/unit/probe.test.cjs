const { test } = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const { createHash } = require('node:crypto')
const vm = require('node:vm')
const script = readFileSync('src/probe.cjs', 'utf8')
const helpers = script.slice(script.indexOf('function permittedAsset'), script.indexOf('async function run'))
const env = vm.createContext({ createHash, URL })
vm.runInContext(helpers, env)
vm.runInContext(readFileSync('Extension/observe.js', 'utf8'), env)
test('one section redirect rechecks origin, view name, credentials, path and parameters', () => {
  const source = new URL('https://example.org/docs')
  for (const path of ['/guide', '/fr/guide/', '/docs/quick-start.html', '/help.aspx']) {
    assert.equal(env.canonical(source, path, true), source.origin + path)
    assert(!env.canonical(source, path, false))
  }
  for (const path of ['/docs', '/logout', '/account/delete', '/rest/pages', '/api/guide', '/other.php',
    '/guide?tab=settings', '/guide#account', '/download/file', '/%73end', '/%ff', 'https://example.org:81/help',
    'http://example.org/guide', 'https://me@example.org/guide', '//example.net/guide']) {
    assert(!env.canonical(source, path, true), path)
  }
  assert(!env.canonical(new URL(source.href + '?lang=en'), '/guide', true))
  assert.equal(env.canonical(source, '/docs/', false), source.href + '/')
})

test('missing Playwright and failed Chromium startup do not leak paths or stderr', () => {
  const {execFileSync} = require('node:child_process')
  const body = JSON.stringify({url:'http://127.0.0.1:9/studio',steps:[],width:1000,height:700})
  const call = lib => JSON.parse(execFileSync(process.execPath, ['-e',
    readFileSync('Extension/observe.js', 'utf8') + '\n' + script, '-', lib],
    {input:body, env:{...process.env, HOSTESS_CHROMIUM:process.execPath}}))
  assert.deepEqual(call('/no-such-directory/missing-library'), {reason:'browserUnavailable'})
  assert.deepEqual(call(require.resolve('playwright-core')), {reason:'browserLaunch'})
})

test('guide and start-here URLs still enforce action, authentication and origin restrictions', () => {
  const origin = 'https://example.org'
  for (const path of ['/guide', '/docs/installation', '/guide/start-here', '/help/quick-start.html']) {
    assert(env.hostessRoute(path, origin), path)
  }
  for (const path of [
    '/start',
    '/install',
    '/docs/start-flow',
    '/guide/install',
    '/start-here/logout',
    '/quick-start?token=a',
    'https://other.org/guide',
  ]) {
    assert(!env.hostessRoute(path, origin), path)
  }
})
test('dev modules need a live script digest, same origin and a read-only route', () => {
  const origin = 'http://localhost:5173'
  for (const path of [
    '/@vite/client',
    '/@react-refresh',
    '/src/main.tsx',
    '/app/screen',
    '/src/menu.vue?t=1734567890123',
    '/node_modules/.vite/deps/react-dom_client.js?v=a0b1c2d3',
    '/@fs/local/file.ts',
    '/src/logout.ts',
    '/src/deleteAccount.jsx',
    '/api/menu.ts',
    '/src/main.ts?secret=foo',
    '/src/panel.ts?raw',
    '/src/panel.ts?url',
    '/logout',
  ]) {
    const url = new URL(path, origin)
    const assets = [
      createHash('sha256')
        .update('module:' + url.href)
        .digest('hex'),
    ]
    const allowed = !/fs|logout|delete|api|secret|raw|url/.test(path)
    assert.equal(env.permittedModule(url, 'script', origin, assets), allowed, path)
    assert(!env.permittedModule(url, 'script', origin, []))
    assert(!env.permittedModule(url, 'fetch', origin, assets))
    assert(!env.permittedModule(url, 'script', 'https://example.org', assets))
  }
})
test('lazy dev imports accept source files but never action routes or raw files', () => {
  const origin = 'http://localhost:5173'
  const allow = (path, type = 'script') => env.permittedModule(new URL(path, origin), type, origin, [], true)
  assert(allow('/src/navigation/panel.tsx'))
  assert(!allow('/src/navigation/panel.tsx', 'fetch'))
  for (const path of [
    '/src/api/nav.ts',
    '/src/logout.ts',
    '/src/delete.ts',
    '/src/panel.ts?raw',
    '/src/panel.ts?token=foo',
    '/assets/api.ts',
    '/@fs/app/src/module.ts',
    'http://localhost:4455/src/panel.ts',
  ])
    assert(!allow(path), path)
})
test('only an already observed HTTPS script or stylesheet can be loaded from another site', () => {
  const js = 'https://cdn.example.org/menu.js?v=2'
  const css = 'https://cdn.example.org/app.css'
  const blocked = [
    'http://example.org/widget.js',
    'https://127.0.0.1/other.js',
    'https://cdn.example.org/app.js?token=test',
    'https://cdn.example.org/list.json',
    'https://user:pass@site.example.org/test.js',
  ]
  const digests = [js, css, ...blocked].map((u) => createHash('sha256').update(u).digest('hex'))
  assert(env.permittedAsset(new URL(js), 'script', digests))
  assert(env.permittedAsset(new URL(css), 'stylesheet', digests))
  assert(!env.permittedAsset(new URL(js), 'xhr', digests))
  for (const url of [...blocked, 'https://cdn.example.org/other.js'])
    assert(!env.permittedAsset(new URL(url), 'script', digests))
})
