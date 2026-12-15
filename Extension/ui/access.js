// Listing tabs and running a lesson on a site are separate browser grants.
;(() => {
  const tabs = { permissions: ['tabs'] }
  const full = { ...tabs, origins: ['http://*/*', 'https://*/*'] }
  globalThis.HostessAccess = {
    listed: () => chrome.permissions.contains(tabs),
    complete: () => chrome.permissions.contains(full),
    grant: () => chrome.permissions.request(full),
    async revoke() {
      const { origins } = await chrome.permissions.getAll()
      const required = chrome.runtime.getManifest().host_permissions || []
      return chrome.permissions.remove({
        ...tabs,
        origins: origins.filter((o) => /^https?:\/\//.test(o) && !required.includes(o)),
      })
    },
    async site(tab) {
      if (!tab) return
      const live = await chrome.tabs.get(tab.id).catch(() => null)
      if (!live?.url || live.incognito || live.pendingUrl) return
      const u = new URL(live.url)
      if (u.hostname !== tab.host || !/^https?:$/.test(u.protocol) || u.username || u.password) return
      const pattern = u.protocol + '//' + u.hostname + '/*'
      const site = { origins: [pattern] }
      const required = chrome.runtime.getManifest().host_permissions?.includes(pattern)
      const granted = await chrome.permissions.contains(site)
      const shared = granted && (await chrome.permissions.contains({ origins: [u.protocol + '//*/*'] }))
      return { site, granted, shared, required }
    },
  }
})()
