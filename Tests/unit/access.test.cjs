const { test } = require('node:test')
const assert = require('node:assert/strict')
const { context, event } = require('./helpers.cjs')
const manifest = require('../../Extension/manifest.json')

function setup(listed, origins = []) {
  const elements = {},
    requests = [],
    removed = []
  const onAdded = event(),
    onRemoved = event()
  const chrome = {
    runtime: { getManifest: () => manifest, sendMessage: async () => ({ name: 'Dia' }) },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    permissions: {
      onAdded,
      onRemoved,
      contains: async (v) =>
        (!v.permissions || listed) &&
        (!v.origins ||
          v.origins.every((o) => origins.includes(o) || origins.includes(o.split('//')[0] + '//*/*'))),
      request: async (v) => {
        requests.push(structuredClone(v))
        return false
      },
      getAll: async () => ({ origins }),
      remove: async (v) => {
        removed.push(structuredClone(v))
        return true
      },
    },
    tabs: { get: async () => ({ url: 'http://localhost:8080/ui/flows?private=1' }) },
  }
  const env = context({
    chrome,
    Option: class {},
    document: {
      getElementById: (id) =>
        (elements[id] ??= {
          removeAttribute() {},
          setAttribute() {},
          replaceChildren() {},
        }),
    },
  })
  env.load('ui/access.js')
  env.load('setup.js')
  return { elements, requests, removed, chrome, access: env.HostessAccess, ready: env.update }
}

for (const listed of [false, true]) {
  test('onboarding requests tabs plus HTTP and HTTPS, existing tabs grant = ' + listed, async () => {
    const { elements, requests, ready } = setup(listed)
    await ready()
    assert.equal(elements.finish.hidden, true)
    assert.equal(elements.connectTabs.hidden, false)
    assert.equal(elements.revoke.hidden, !listed)
    if (listed) assert.match(elements.intro.textContent, /уже доступен/)
    await elements.connectTabs.onclick()
    assert.deepEqual(requests, [{ permissions: ['tabs'], origins: ['http://*/*', 'https://*/*'] }])
    assert.deepEqual(requests[0].origins.sort(), [...manifest.optional_host_permissions].sort())
    assert.deepEqual(requests[0].permissions, manifest.optional_permissions)
    assert.match(elements.accessStatus.textContent, /не изменились/)
    assert.equal(elements.finish.hidden, true)
  })
}

test('no mandatory loopback access, revoke removes granted origins', async () => {
  assert.deepEqual(manifest.host_permissions, [])
  const { elements, removed, ready, access } = setup(true, [
    ...manifest.host_permissions,
    'http://*/*',
    'https://*/*',
    'https://example.org/*',
  ])
  await ready()
  assert.equal(elements.finish.hidden, false)
  assert.equal(elements.connectTabs.hidden, true)
  await elements.revoke.onclick()
  assert.deepEqual(removed, [
    { permissions: ['tabs'], origins: ['http://*/*', 'https://*/*', 'https://example.org/*'] },
  ])
  const local = await access.site({ id: 4, host: 'localhost' })
  assert.equal(local.shared, true)
  assert.equal(local.site.origins[0], 'http://localhost/*')
})

test('per-site recovery binds to a live non-private tab and exposes only its origin pattern', async () => {
  const { access, chrome } = setup(true)
  const tab = { id: 4, host: 'localhost' }
  const site = await access.site(tab)
  assert.deepEqual(structuredClone(site.site), { origins: ['http://localhost/*'] })
  assert.equal(site.granted, false)
  for (const row of [
    null,
    { url: 'https://other.org/' },
    { url: 'file://localhost/file' },
    { url: 'http://localhost/', pendingUrl: 'http://localhost/path' },
    { url: 'http://localhost/', incognito: true },
    { url: 'http://user@localhost/' },
  ]) {
    chrome.tabs.get = async () => row
    assert.equal(await access.site(tab), undefined)
  }
})

test('the setup step follows real permission state after granting and revoking on an upgrade', async () => {
  const origins = []
  const { elements, ready, chrome } = setup(true, origins)
  await ready()
  chrome.permissions.request = async (grant) => {
    origins.push(...grant.origins)
    await chrome.permissions.onAdded.fire(grant)
    return true
  }
  await elements.connectTabs.onclick()
  assert.equal(elements.finish.hidden, false)
  assert.equal(elements.skip.hidden, true)
  origins.length = 0
  await chrome.permissions.onRemoved.fire()
  assert.equal(elements.finish.hidden, true)
  assert.equal(elements.connectTabs.hidden, false)
})
