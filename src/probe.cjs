// Loaded after the same read/click policy as the extension. This process can
// only create a new browser. There is no attach-to-browser or profile input.
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
let chromium, chromiumRequest
function executable() {
  const home = require('node:os').homedir()
  const cache =
    process.platform === 'darwin'
      ? path.join(home, 'Library/Caches/ms-playwright')
      : path.join(home, '.cache/ms-playwright')
  const candidates = [process.env.HOSTESS_CHROMIUM, chromium.executablePath()]
  if (fs.existsSync(cache)) {
    for (const name of fs
      .readdirSync(cache)
      .filter((n) => /^chromium_headless_shell-\d+$/.test(n))
      .sort()
      .reverse()) {
      for (const arch of ['mac-arm64', 'mac-x64', 'linux64']) {
        candidates.push(path.join(cache, name, 'chrome-headless-shell-' + arch, 'chrome-headless-shell'))
      }
    }
  }
  candidates.push('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/chromium')
  return candidates.find((p) => p && fs.existsSync(p))
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let browser, protectedMenu, startupMenu
function permittedAsset(dest, type, assets) {
  if (
    !['script', 'stylesheet'].includes(type) ||
    dest.protocol !== 'https:' ||
    dest.port ||
    dest.username ||
    dest.password ||
    dest.hash ||
    dest.href.length > 512 ||
    !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(dest.hostname) ||
    /\.(internal|local|test|lan|home|localhost)$/i.test(dest.hostname) ||
    !/\.(?:[cm]?js|css)$/i.test(dest.pathname) ||
    (dest.search && !/^\?v(?:er(?:sion)?)?=[\w.-]{1,20}$/.test(dest.search))
  )
    return false
  return assets.includes(createHash('sha256').update(dest.href).digest('hex'))
}
// A word in the name of a deployed, content-hashed UI chunk is not a
// navigation. Only allow the exact JS/CSS URL previously loaded by the site.
function observedBundle(dest, type, origin, assets) {
  if (
    dest.origin !== origin ||
    dest.search ||
    dest.hash ||
    !(
      (type === 'script' && /\.m?js$/.test(dest.pathname)) ||
      (type === 'stylesheet' && /\.css$/.test(dest.pathname))
    )
  )
    return false
  const prefix = dest.pathname.split('/assets/')[0]
  return (
    /^\/(?:[\w-]{1,32}\/){0,3}assets\/[\w.~-]{1,154}-[\w-]{8,12}\.(?:m?js|css)$/.test(dest.pathname) &&
    !/\/(?:api|rest|auth|rpc|cgi|graphql)\//i.test(dest.pathname) &&
    !hostessActionPath(prefix) &&
    assets.includes(
      createHash('sha256')
        .update('bundle:' + dest.href)
        .digest('hex'),
    )
  )
}
// Dev servers compile source modules on demand. Prove the runtime and
// entry point before allowing a lazy import. No virtual file system, API or raw
// source imports. A library name like react is not an action in .vite/deps.
function permittedModule(dest, type, origin, assets, lazy = false) {
  const path = dest.pathname
  const source = lazy && /^\/src\/(?:[\w-]{1,60}\/){0,8}[\w-]{1,60}\.(?:[jt]sx?|vue|svelte|css)$/.test(path)
  if (
    type !== 'script' ||
    dest.origin !== origin ||
    dest.href.length > 512 ||
    dest.hash ||
    !(
      source ||
      assets.includes(
        createHash('sha256')
          .update('module:' + dest.href)
          .digest('hex'),
      )
    )
  )
    return false
  if (dest.searchParams.size > 3) return false
  for (const [key, value] of dest.searchParams) {
    if (key === 'import' && !value) continue
    if (key === 't' && /^\d{10,14}$/.test(value)) continue
    if (key === 'v' && /^[\da-f]{6,20}$/i.test(value)) continue
    return false
  }
  if (path === '/@vite/client' || path === '/@react-refresh') return true
  if (!/^\/[\w./-]+$/.test(path) || /\/(?:api|rest|graphql|rpc|cgi|auth)(?:\/|$)/i.test(path)) return false
  if (/^\/node_modules\/\.vite\/deps\/[\w.-]+\.m?js$/.test(path))
    return !hostessActionPath(path.replace(/\breact(?=[_.-])/g, 'library'))
  return (
    !hostessActionPath(path) &&
    (/\.(?:[cm]?[jt]sx?|vue|svelte|css)$/i.test(path) || /^\/(?:src|app|modules)\/[\w/-]+$/.test(path))
  )
}
function sectionDestination(dest, origin) {
  if (!hostessRoute(dest.href, origin)) return false
  const path = decodeURIComponent(dest.pathname)
  return !/(?:^|\/)rest(?:\/|$)/i.test(path) &&
    /^\/(?:[\p{L}\p{N}_-]{1,48}\/){0,7}[\p{L}_][\p{L}\p{N}_-]{0,47}(?:\.(?:html?|php|aspx?|jspx?|shtml|xhtml))?\/?$/iu.test(path)
}
function canonical(source, location, allowSection) {
  if (!location || source.pathname.endsWith('//')) return
  const next = new URL(location, source)
  if (next.href === source.href) return
  // Only a document GET may resolve a section alias. Do not carry any
  // parameters, credentials, fragments or request headers to another path.
  if (allowSection && !source.search && !next.search && !next.hash &&
      sectionDestination(next, source.origin)) return next.href
  if (source.pathname === '/') return
  const expected = new URL(source)
  expected.pathname = source.pathname.endsWith('/') ? source.pathname.slice(0, -1) : source.pathname + '/'
  if (next.href === expected.href) return next.href
}
// Counterfactual renderings share the permitted response bodies, never a
// browser context. Each consumes its own ordered stream without network.
async function controlPages(options, compareHover) {
  const slots = new Map(),
    received = new Map()
  async function clone() {
    const context = await browser.newContext({ ...options, offline: true })
    // Keep the same application branch as the interactive copy. This affects
    // the feature flag only. Chromium's network stack stays offline.
    await context.addInitScript(() => Object.defineProperty(navigator, 'onLine', { get: () => true }))
    await context.routeWebSocket('**/*', (socket) => socket.close())
    const page = await context.newPage()
    context.on('page', (other) => {
      if (other !== page) other.close().catch(() => {})
    })
    const requested = new Map()
    await context.route('**/*', async (route) => {
      const response = await slot(route.request(), requested)?.result
      if (response) return route.fulfill(response).catch(() => {})
      return route.abort().catch(() => {})
    })
    return page
  }
  let bytes = 0
  function slot(req, counters) {
    if (req.method() !== 'GET') return
    const id = req.resourceType() + '\n' + req.url()
    const index = counters.get(id) || 0
    counters.set(id, index + 1)
    const key = index + '\n' + id
    if (!slots.has(key)) {
      if (slots.size >= 512) return
      let send
      const result = new Promise((resolve) => {
        send = resolve
      })
      slots.set(key, { result, send })
    }
    return slots.get(key)
  }
  const pages = await Promise.all(compareHover ? [clone(), clone()] : [clone()])
  return {
    pages,
    async respond(req, response) {
      const entry = slot(req, received)
      if (!entry) return
      if (response?.response) {
        const body = await response.response.body()
        bytes += body.byteLength
        if (bytes > 32 * 1024 * 1024) return entry.send()
        const headers = { ...response.headers }
        delete headers['content-encoding']
        delete headers['content-length']
        delete headers['transfer-encoding']
        entry.send({ status: response.response.status(), headers, body })
      } else entry.send(response)
    },
  }
}
async function run({ url, width, height, locale, steps, assets = [], menu, workflow = false }) {
  const started = Date.now()
  const base = new URL(url)
  if (
    (locale !== undefined &&
      (typeof locale !== 'string' || !/^[a-z]{2,3}(?:-[a-z]{4})?(?:-[a-z]{2}|-\d{3})?$/i.test(locale))) ||
    !/^https?:$/.test(base.protocol) ||
    base.username ||
    base.password ||
    !hostessViewQuery(base) ||
    hostessActionPath(decodeURIComponent(base.pathname + base.hash))
  )
    return
  let executablePath
  try {
    ;({ chromium, request: chromiumRequest } = require(process.argv[2]))
    executablePath = executable()
  } catch {
    return { reason: 'browserUnavailable' }
  }
  if (!executablePath) return { reason: 'browserUnavailable' }
  try {
    browser = await chromium.launch({
      headless: true,
      chromiumSandbox: true,
      executablePath,
      timeout: 2500,
      args: ['--disable-background-networking', '--disable-extensions', '--disable-sync'],
    })
  } catch {
    return { reason: 'browserLaunch' }
  }
  const options = {
    viewport: { width, height },
    locale,
    acceptDownloads: false,
    serviceWorkers: 'block',
    permissions: [],
  }
  const context = await browser.newContext(options)
  const compareHover = !['scroll', 'search'].includes(steps.at(-1)?.role)
  const control = steps.length ? await controlPages(options, compareHover) : null
  const copies = control?.pages || []
  const [idle, hoveredOnly] = copies
  if (workflow && !steps.length && !menu) await context.addInitScript(hostessRecordNodes)
  if (steps.length)
    await context.addInitScript(() => {
      // Only in the disposable browser. A JS flyout need not have ARIA
      // attributes and may stay open after the pointer moves away.
      const listeners = new WeakSet()
      const add = EventTarget.prototype.addEventListener
      EventTarget.prototype.addEventListener = function (type, ...rest) {
        if (this instanceof Element && /^(mouse|pointer)(enter|over)$/.test(type) && rest[0])
          listeners.add(this)
        return Reflect.apply(add, this, [type, ...rest])
      }
      window.__hostessHover = (element) => {
        for (let el = element; el && el !== document.body; el = el.parentElement) {
          if (listeners.has(el) || el.onmouseenter || el.onmouseover || el.onpointerenter || el.onpointerover)
            return true
          if (el.matches('nav,[role=navigation],header,main')) break
        }
        return false
      }
    })
  const page = await context.newPage()
  // A read-only view may arrive through a slow localhost tunnel. Spend
  // more of the existing process budget on the same navigation, never
  // retry a gesture or a GET. Keep third-party assets on the short limit.
  const documentTimeout = steps.length ? 5000 : 7600
  context.on('page', (other) => {
    if (other !== page) other.close().catch(() => {})
  })
  await context.routeWebSocket('**/*', (socket) => socket.close())
  let devClient = false,
    devSource = false
  const frames = new Set()
  function allowedAncestors(frame) {
    let depth = 0
    for (let p = frame; p !== page.mainFrame(); p = p.parentFrame()) {
      if (!p || ++depth > 8 || !(frames.has(p) || p.url() === 'about:srcdoc')) return false
    }
    return true
  }
  let initial = true,
    gesturing = false,
    opening = false
  let pending = 0,
    offline = false,
    navigationOnly = false,
    replayed = false,
    allowSection = false,
    landing,
    destination,
    redirect
  await context.route('**/*', async (handler) => {
    const req = handler.request()
    const dest = new URL(req.url())
    const type = req.resourceType()
    // The only off-origin reads allowed are exact, previously loaded
    // static assets. No cross-origin API, document, cookie or redirect.
    const reject = () => {
      control?.respond(req)
      return handler.abort().catch(() => {})
    }
    const fulfill = async (response) => {
      await control?.respond(req, response)
      return handler.fulfill(response)
    }
    let frame
    try {
      frame = req.frame()
    } catch {
      return reject()
    }
    const embedded = frame !== page.mainFrame()
    if (
      req.method() !== 'GET' ||
      offline ||
      (dest.origin !== base.origin && !permittedAsset(dest, type, assets)) ||
      dest.username ||
      dest.password ||
      req.redirectedFrom() ||
      (embedded && (!allowedAncestors(frame.parentFrame()) || dest.origin !== base.origin))
    )
      return reject()
    // A JS button can replace the document. Allow one same-origin section
    // per actual click, never on startup, hover, scroll or form submission.
    const navigating = !initial && !embedded && type === 'document'
    if (navigating) {
      if (
        !allowSection ||
        landing ||
        dest.href === page.url().split('#')[0] ||
        !sectionDestination(dest, base.origin)
      )
        return reject()
      landing = dest.href
      allowSection = false
    }
    // One loopback development server, both bootstrap scripts already
    // verified by their digests. Lazy imports cannot authorize a client.
    const lazy =
      !embedded &&
      devClient &&
      devSource &&
      gesturing &&
      ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname)
    const verified =
      permittedModule(dest, type, base.origin, assets, lazy) ||
      observedBundle(dest, type, base.origin, assets)
    if (
      !navigating &&
      navigationOnly &&
      !verified &&
      (!['xhr', 'fetch'].includes(type) ||
        dest.origin !== base.origin ||
        dest.search ||
        !/^\/(?:api\/|rest\/)?(?:v\d+\/)?(?:navigation|nav|menus?|submenus?|sidebar|toolbar|tabs?|sections?|catalog|view[-_]?models?)(?:\/(?:tree|items|links|children|entries|options|list))?(?:\.json)?\/?$/i.test(
          dest.pathname,
        ))
    )
      return reject()
    if (type === 'document' && embedded) {
      if (
        frames.has(frame) ||
        frames.size >= 8 ||
        !hostessViewQuery(dest) ||
        !assets.includes(
          createHash('sha256')
            .update('frame:' + dest.href.split('#')[0])
            .digest('hex'),
        )
      )
        return reject()
      frames.add(frame)
    } else if (type === 'document') {
      if (!navigating && dest.href.split('#')[0] !== url.split('#')[0]) return reject()
      initial = false
    } else {
      if (embedded && !allowedAncestors(frame)) return reject()
      let pathname
      try {
        pathname = decodeURIComponent(dest.pathname)
      } catch {
        return reject()
      }
      const asset =
        verified ||
        (['script', 'stylesheet', 'font'].includes(type) &&
          /\.(?:[cm]?js|css|woff2?|ttf|json)$/i.test(pathname)) ||
        (type === 'image' &&
          !dest.search &&
          /\.(?:png|webp|svg)$/i.test(pathname) &&
          assets.includes(
            createHash('sha256')
              .update('icon:' + dest.href)
              .digest('hex'),
          ))
      // Allow a collection GET (including versioned REST paths) in addition
      // to dedicated navigation resources. Never forward the page's headers.
      const collection =
        /^\/(?:api|rest)\/(?:v\d+\/)?(?:[a-z][\w-]{0,29}\/\d{1,8}\/){0,2}[a-z][\w-]{0,39}s\/?$/i
      // A site's navigation can have children, translations and different
      // layouts. Match a bounded navigation subtree, not a single final slug.
      const navigation =
        /\/(?:navigation|nav|menus?|submenus?|tabs?|sections?|options|categories|tools|sidebar|toolbar|catalog|routes|translations|view[-_]?models?|layout|sitemap|breadcrumbs|panels?|widgets?)(?:\/[a-z0-9_-]{1,36}){0,4}(?:\.json)?\/?$/i
      const menu = ['xhr', 'fetch'].includes(type) && (collection.test(pathname) || navigation.test(pathname))
      if (!asset && !menu) return reject()
      if (
        (!verified && (!/^\/[\w./-]+$/.test(pathname) || hostessActionPath(pathname))) ||
        /change|payment|callback|credential|password|secret|oauth|session|track|beacon|telemetry|analytics/i.test(
          pathname,
        )
      )
        return reject()
      if (!verified && !hostessViewQuery(dest))
        for (const [k, v] of dest.searchParams)
          if (
            !/^(?:v|ver|version|lang|language|locale|page|limit|size|offset)$/i.test(k) ||
            !/^[\w.-]{1,32}$/.test(v)
          )
            return reject()
    }
    pending++
    try {
      // APIRequestContext attached to a page would share Set-Cookie state.
      // Give each GET a separate jar and only the headers required for reads.
      if (
        menu &&
        dest.origin === base.origin &&
        !dest.search &&
        dest.pathname === menu.path &&
        ['xhr', 'fetch'].includes(type)
      ) {
        // Only alias strings reach this process. Cut off subsequent network
        // activity before site code can process even the anonymised response.
        offline = true
        replayed = true
        return await fulfill({ json: menu.tree })
      }
      const client = await chromiumRequest.newContext()
      try {
        const res = await client.get(dest.href, {
          maxRedirects: 0,
          timeout: type === 'document' && !embedded ? documentTimeout : 5000,
          // Only the primary UI locale, never a browser header map, profile
          // preferences, cookies or auth. Static third parties get no locale.
          headers: {
            accept: '*/*',
            ...(locale && dest.origin === base.origin ? { 'accept-language': locale } : {}),
          },
        })
        if (
          !navigating &&
          !embedded &&
          !redirect &&
          type === 'document' &&
          [301, 302, 303, 307, 308].includes(res.status())
        ) {
          redirect = canonical(dest, res.headers().location, !base.hash && !menu)
          if (!redirect) return reject()
          // Commit a blank response first. Aborting the navigation here would
          // race the next request against Chromium's internal error page.
          return await fulfill({ contentType: 'text/html', body: '<!doctype html>' })
        }
        if (
          (opening || (!menu && steps.length && !gesturing)) &&
          ([401, 403].includes(res.status()) ||
            (!opening &&
              !embedded &&
              res.status() === 200 &&
              /^application\/json\b/i.test(res.headers()['content-type'] || '') &&
              assets.includes(
                createHash('sha256')
                  .update('menu:' + dest.href)
                  .digest('hex'),
              ))) &&
          ['xhr', 'fetch'].includes(type) &&
          !dest.search &&
          /^\/(?:(?:api|rest)\/(?:v\d{1,3}\/)?)?(?:navigation|menus?|sidebar|toolbar)(?:\/(?:tree|items|links|entries|children|sections))?\/?$/.test(
            dest.pathname,
          )
        ) {
          if (opening) protectedMenu = dest.pathname
          else startupMenu = dest.pathname
        }
        if (res.status() >= 300 || res.headers()['content-disposition']?.includes('attachment'))
          return reject()
        const h = res.headers()
        if (
          verified &&
          !embedded &&
          !gesturing &&
          /^(?:text|application)\/(?:javascript|ecmascript)\b/i.test(h['content-type'] || '')
        ) {
          if (dest.pathname === '/@vite/client') devClient = true
          if (dest.pathname.startsWith('/src/')) devSource = true
        }
        delete h['set-cookie']
        if (type === 'document') {
          h['content-security-policy'] = [h['content-security-policy'], "form-action 'none'"]
            .filter(Boolean)
            .join(', ')
          if (navigating) navigationOnly = false
        }
        await fulfill({ response: res, headers: h })
      } finally {
        await client.dispose()
      }
    } catch {
      await reject()
    } finally {
      pending--
    }
  })
  const visit = () => {
    const open = (tab) => tab?.goto(url, { waitUntil: 'domcontentloaded', timeout: documentTimeout + 900 })
    return Promise.all([page, ...copies].map(open))
  }
  await visit()
  if (redirect) {
    // Go to the canonical address in a new intercepted request. This keeps
    // relative links correct and drops all cookies from the first response.
    url = redirect + base.hash
    initial = true
    await visit()
    if (!steps.length && new URL(redirect).pathname.replace(/\/$/, '') !== base.pathname.replace(/\/$/, '')) {
      if (page.url() !== url) return
      destination = Array.from(createHash('sha256').update(url).digest()).join('-')
    }
  }
  // A tab widget may update history synchronously. Document navigations are
  // blocked above, so only a same-origin history or fragment change is valid.
  const snapshot = async (tab, action) => {
    const current = new URL(tab.url())
    // A client-side router can apply a default time range during startup.
    // This exception is for a local read only. Never follow, replay or send
    // a URL containing server-side filters.
    const timeRange =
      !base.search &&
      current.pathname === base.pathname &&
      current.hash === base.hash &&
      hostessDefaultFilters(current)
    if (
      current.origin !== base.origin ||
      (!hostessViewQuery(current) && !timeRange) ||
      current.username ||
      current.password
    )
      return
    const args = [current.href, 0, action, false, true]
    if (action) return tab.evaluateHandle(observe, args)
    const state = await tab.evaluate(observe, args)
    if (state && workflow && !menu) {
      state.graph = await tab.evaluate(hostessWorkflow, current.href)
      for (const label of state.graph?.nodes || []) state.controls.push({ role: 'task', label })
    }
    return state
  }
  const key = (c) => c.role + '\n' + c.label
  let initialItems, initialActive
  const ambient = new Set()
  const read = async (action) => {
    const state = await snapshot(page, action)
    if (action || !state || !opening || landing) return state
    // Anything added without input cannot prove a transition. Keep known
    // background additions out of subsequent snapshots, even if transient.
    if (
      state.controls.some(
        (c) =>
          (!initialItems.has(key(c)) && !ambient.has(key(c))) || (c.active && !initialActive.has(key(c))),
      )
    ) {
      const passive = await Promise.all(comparisons().map((tab) => snapshot(tab, null)))
      if (passive.some((s) => !s)) return
      const active = new Set()
      for (const s of passive)
        for (const c of s.controls) {
          if (!initialItems.has(key(c))) ambient.add(key(c))
          if (c.active) active.add(key(c))
        }
      for (const c of state.controls) {
        if (c.active && !initialActive.has(key(c)) && active.has(key(c))) delete c.active
      }
    }
    state.controls = state.controls.filter((c) => !ambient.has(key(c)))
    return state
  }
  const renderLimit = 5000
  const linkOnly = !steps.length && !menu
  const readBy = started + 9200 // leave time to inspect and return before the browser closes
  const readyAt = Date.now() + renderLimit
  async function settle() {
    if (linkOnly) {
      // A static toolbar can precede the page by several seconds. Without
      // a named target, sample once at the end of the render window.
      const remaining = Math.min(readyAt, readBy) - Date.now()
      if (remaining > 0) await wait(remaining)
      while (pending && Date.now() < readBy) await wait(75)
      const partial = pending || Date.now() < readyAt
      const result = await read(null)
      if (result && (partial || pending)) result.truncated = true
      return result
    }
    await wait(200)
    // Wait for the same slow request without issuing another click.
    for (let i = 0; i < 49 && pending; i++) await wait(100)
    if (pending) return
    await wait(80)
    return read(null)
  }
  let state = await settle()
  // A late module can replace the URL between reading it and evaluating
  // observe(). Retry only the initial read before any input gesture.
  if (!state && page.url() !== url) state = await settle()
  if (!state) return
  // Only the last gesture is new. The other pages repeat all ancestors,
  // including scrolling, filters and real keyboard navigation. For a click
  // we also compare with the page that stopped after hovering the target.
  const comparisons = () => (gesture === 'click' || gesture === 'arrowDown' ? copies : [idle])
  async function element(tab, a) {
    let handle = await snapshot(tab, a)
    if (!handle?.asElement()) return
    const owner = await handle.asElement().ownerFrame()
    if (owner !== tab.mainFrame()) {
      await handle.dispose()
      if (!owner || (tab === page && !allowedAncestors(owner))) return
      handle = await owner.evaluateHandle(observe, [owner.url(), 0, a, false, true])
      if (!handle.asElement()) return
    }
    return handle.asElement()
  }
  const visible = (s, a) =>
    s?.controls?.filter((c) => c.label === a.label && c.role === a.role && c.disclosure)
  let clicked = 0,
    filtered = 0,
    hovered = 0,
    scrolled = 0,
    gesture
  let previous
  const firstRequired = steps.findIndex((s) => !s.optional)
  for (let i = 0; i < steps.length; i++) {
    allowSection = false
    landing = destination = undefined
    const a = menu?.trigger && i === firstRequired ? { ...steps[i], label: menu.trigger } : steps[i]
    if (a.optional) {
      const matches = state.controls.filter((c) => c.label === a.label && c.role === a.role)
      if (matches.length === 1 && matches[0].active) continue
      // A similarly named button can exist in multiple panels. Restore the
      // actual selected tab even when the next control is already visible.
      if (a.role !== 'tab' && steps.slice(i + 1).some((next) => visible(state, next)?.length === 1)) continue
    }
    const readyBy = Date.now() + (a.optional ? 550 : renderLimit)
    while (Date.now() < readyBy && !visible(state, a)?.length) {
      if (
        state.controls.some((c) => c.label === a.label && c.role === a.role && !c.disabled && !c.disclosure)
      )
        return
      await wait(130)
      state = pending ? await settle() : await read(null)
      if (!state || protectedMenu) return
    }
    const candidates = visible(state, a)
    if (startupMenu && !candidates?.length && i === firstRequired && !menu)
      return { protectedMenu: startupMenu, startup: true }
    if (candidates?.length !== 1) return
    gesturing = true
    const fingerprint = (s) => JSON.stringify(s.controls.map((c) => [c.label, c.role, c.active]))
    let before = fingerprint(state)
    const entryURL = page.url()
    opening = i === steps.length - 1
    gesture = undefined
    if (opening) {
      initialItems = new Set(state.controls.map(key))
      initialActive = new Set(state.controls.filter((c) => c.active).map(key))
    }
    previous = new Set(state.controls.map((c) => c.role + '\n' + c.label))
    const newControl = (c) =>
      !(c.role === 'scroll' && c.label === 'Прокрутка страницы') &&
      [
        'button',
        'a',
        'menuitem',
        'link',
        'summary',
        'tab',
        'option',
        'treeitem',
        'combobox',
        'search',
        'task',
        'scroll',
      ].includes(c.role) &&
      !previous.has(c.role + '\n' + c.label)
    const actors = opening ? [page] : [page, ...copies]
    const pointers = opening && hoveredOnly ? [page, hoveredOnly] : actors
    const handles = await Promise.all(pointers.map((tab) => element(tab, a)))
    if (handles.some((h) => !h)) return
    const handle = handles[0]
    const owner = await handle.ownerFrame()
    const apply = (fn, tabs = actors) => Promise.all(tabs.map((tab, n) => fn(handles[n], tab)))
    if (candidates[0].disclosure === 'unmarked') navigationOnly = true
    try {
      if (a.role === 'search') {
        if (
          candidates[0].disclosure !== 'filter' ||
          typeof a.filter !== 'string' ||
          !/^[\p{L}][\p{L} -]{0,39}$/u.test(a.filter) ||
          a.filter.trim() !== a.filter ||
          !(await handle.evaluate(
            (el) =>
              el.matches('input[type=search],input[role=searchbox]:is([type=text],:not([type]))') &&
              !el.matches(':disabled,[readonly]') &&
              !el.closest('[inert],[contenteditable],[aria-disabled=true]'),
          ))
        )
          return
        // Never send search terms to the site. Keep this copy offline even
        // when later gestures replay the filter. No Enter or submit.
        offline = true
        await context.setOffline(true)
        await apply((h) => h.fill(a.filter, { timeout: 1500 }))
        filtered++
        gesture = 'filter'
      } else if (a.role === 'scroll') {
        // A document can load its next items only near the bottom. Advance
        // by bounded viewport increments, stopping as soon as a control
        // appears. Never scroll the original tab during exploration.
        const whole = a.label === 'Прокрутка страницы'
        if (!whole) await apply((h) => h.scrollIntoViewIfNeeded({ timeout: 1300 }))
        let moved = false
        for (let n = 0; n < (whole ? 5 : 1); n++) {
          const changed = await apply((h) =>
            h.evaluate((node) => {
              const before = node.scrollTop
              const h = node === document.scrollingElement ? innerHeight : node.clientHeight
              node.scrollBy({ top: Math.ceil(h * 0.85), behavior: 'instant' })
              return node.scrollTop > before
            }),
          )
          if (!changed[0]) break
          if (!changed.every(Boolean)) return
          moved = true
          if (!whole) break
          const view = await settle()
          if (!view || view.controls.some(newControl)) break
        }
        if (!moved) return
        scrolled++
        gesture = 'scroll'
      } else {
        // Trigger document-wide mouse listeners on the neutral copy too.
        if (opening) await idle.mouse.move(width - 3, height - 3)
        // A real hover can reveal a menu. Do not click through it. Require
        // newly reachable controls, not just a tooltip or an active style.
        await apply((h) => h.hover({ timeout: 1600 }), pointers)
        // Wait through delayed pointer intent handlers. A premature click
        // can cancel the pending reveal or close the flyout.
        const repeatClick = !opening && ['click', 'arrowDown'].includes(a.replay)
        const flyout = await handle.evaluate((node) => window.__hostessHover?.(node))
        const until = Date.now() + (repeatClick ? 0 : flyout || a.replay === 'hover' ? renderLimit : 1450)
        let preview,
          revealed = false
        do {
          await wait(repeatClick ? 45 : 155)
          preview = pending ? await settle() : await read(null)
          if (!preview || protectedMenu) return
          if (!preview.controls.some(newControl)) continue
          // A timer can render a chat widget or a banner while we are
          // hovering. Don't turn an unrelated render into a hover lesson.
          const hasTrigger = await handle.evaluate(
            (node) =>
              node.matches('[aria-expanded=true],[aria-selected=true],details[open] > summary') ||
              (!node.matches('[aria-expanded=false],[aria-selected=false]') && window.__hostessHover?.(node)),
          )
          // Delegated flyouts need not change ARIA or close on mouseout.
          // On first discovery, read() removes the neutral page's changes.
          // On replay all copies perform the already verified parent hover.
          const mirror = opening ? hoveredOnly : a.replay === 'hover' && idle
          const mirrored = !hasTrigger && mirror && (await snapshot(mirror, null))
          if (
            hasTrigger ||
            (mirrored &&
              preview.controls.some(
                (c) => newControl(c) && mirrored.controls.some((other) => key(other) === key(c)),
              ))
          ) {
            revealed = true
            break
          }
          // CSS-only flyouts and delegated handlers can also be verified
          // by checking that the same additions disappear and reappear.
          const additions = preview.controls.filter(newControl)
          await apply((_, tab) => tab.mouse.move(-1, -1), pointers)
          const away = await settle()
          if (!away || protectedMenu) return
          const gone = additions.filter(
            (c) => !away.controls.some((n) => n.role === c.role && n.label === c.label),
          )
          previous = new Set(away.controls.map((c) => c.role + '\n' + c.label))
          before = fingerprint(away)
          if (!gone.length) break
          await apply((h) => h.hover({ timeout: 1600 }), pointers)
          preview = await settle()
          if (!preview || protectedMenu) return
          revealed = preview.controls.some(
            (c) => newControl(c) && gone.some((n) => n.role === c.role && n.label === c.label),
          )
          if (revealed) break
        } while (Date.now() < until)
        if (revealed) {
          if (repeatClick) return
          hovered++
          gesture = 'hover'
        } else {
          if (a.replay === 'hover') return
          // No force, DOM click() or synthetic fallback. Recheck the same
          // control after hover in case the page replaced or relabeled it.
          const unchanged = await apply(async (h, tab) => {
            const fresh = await element(tab, a)
            if (!fresh) return false
            const same = await fresh.evaluate((node, expected) => node === expected, h).catch(() => false)
            await fresh.dispose()
            return same
          })
          if (!unchanged.every(Boolean)) return
          if (candidates[0].disclosure === 'hover') {
            // A navigation group is hover-only. Some actual links double as
            // menu triggers. Only click a safe, explicitly marked disclosure.
            const href = await handle.evaluate((node) =>
              node.matches('a[href]:is([aria-haspopup=menu],[aria-haspopup=true],[aria-expanded=false])') &&
              !node.matches('[download],[ping],[rel~=external],[rel~=payment],[aria-expanded=true]') &&
              (!node.target || node.target === '_self')
                ? node.href
                : null,
            )
            if (!hostessRoute(href, base.origin)) return
          }
          previous = new Set(preview.controls.map((c) => c.role + '\n' + c.label))
          before = fingerprint(preview)
          allowSection = owner === page.mainFrame()
          await apply((h) => h.click({ timeout: 1600 }))
          clicked++
          gesture = 'click'
        }
      }
    } finally {
      await Promise.all(handles.map((h) => h.dispose()))
    }
    // A component may mark itself expanded immediately, then render its
    // items on a timer, after animation or after a network response.
    // Wait for the result of this same gesture. Never click a second time.
    const deadline = Date.now() + (a.replay === 'arrowDown' ? 0 : renderLimit)
    do {
      await wait(125)
      state = pending ? await settle() : await read(null)
      if (!state || protectedMenu) return
      if (
        state.controls.some(newControl) ||
        (steps[i + 1] && visible(state, steps[i + 1])?.length === 1 && fingerprint(state) !== before)
      )
        break
    } while (Date.now() < deadline)
    allowSection = false
    state = await settle()
    if (
      state &&
      (!a.replay || a.replay === 'arrowDown') &&
      !landing &&
      gesture === 'click' &&
      fingerprint(state) === before &&
      owner === page.mainFrame() &&
      ['button', 'menuitem'].includes(a.role)
    ) {
      // A keyboard-only menu may merely focus on click. Use a fixed
      // navigation key only for that exact, still focused menu trigger.
      const trigger = await read(a)
      const eligible = await trigger
        ?.asElement()
        ?.evaluate(
          (node) =>
            node === node.getRootNode().activeElement &&
            node.matches('[aria-haspopup=menu],[aria-haspopup=true]') &&
            !node.closest('form,input,textarea,select,[contenteditable],[role=textbox]'),
        )
      await trigger?.dispose()
      if (eligible) {
        await Promise.all(actors.map((tab) => tab.keyboard.press('ArrowDown')))
        for (let n = 0; n < 8; n++) {
          state = await settle()
          if (!state || protectedMenu) return
          if (state.controls.some(newControl)) break
        }
        if (!state.controls.some(newControl)) return
        gesture = 'arrowDown'
      }
    }
    if (!state || fingerprint(state) === before || (a.replay && a.replay !== gesture)) return
    if (opening && entryURL !== page.url() && comparisons().some((tab) => tab.url() === page.url())) return
    // Disappearance of an unrelated component (or rearranging controls)
    // does not demonstrate a transition. Accept a new destination, a new
    // control or an explicit activation of this exact trigger.
    if (
      !landing &&
      entryURL === page.url() &&
      !state.controls.some(newControl) &&
      !state.controls.some(
        (c) => c.active && c.role === a.role && c.label === a.label && !candidates[0].active,
      )
    )
      return
    if (landing || (gesture === 'click' && entryURL !== page.url())) {
      if ((landing && page.url().split('#')[0] !== landing) || !hostessRoute(page.url(), base.origin, true))
        return
      destination = Array.from(createHash('sha256').update(page.url()).digest()).join('-')
    }
  }
  let board
  if (workflow && !steps.length && !menu && state) {
    const hash = await page.evaluate(hostessBoard, page.url())
    if (hash) {
      const canvas = await page.evaluateHandle(hostessBoard, [page.url(), true])
      const { nodes, truncated } = await canvas.evaluate((el) => window.__hostessDrawnNodes(el))
      await canvas.dispose()
      const reference = nodes.length && (await page.evaluate(hostessBoard, [page.url(), 'reference']))
      if (reference && (await page.evaluate(hostessBoard, page.url())) === hash) board = { reference, nodes, truncated }
    }
  }
  if (
    (!state?.controls?.length && !board) ||
    (steps.length && !clicked && !hovered && !scrolled && !filtered)
  )
    return
  const last = steps.at(-1)
  const anchors =
    !menu &&
    !destination &&
    last &&
    ['hover', 'click', 'arrowDown'].includes(gesture) &&
    state.controls.filter((c) => c.role === last.role && c.label === last.label)
  function relative(bounds) {
    if (!bounds || anchors?.length !== 1 || !anchors[0].bounds) return
    const [x, y, right, bottom] = anchors[0].bounds
    const [l, t, r, b] = bounds
    if (x < r && l < right) {
      if (t >= bottom && t - bottom < 180) return 'below'
      if (y >= b && y - b < 180) return 'above'
    }
    if (y < b && t < bottom) {
      if (l >= right && l - right < 220) return 'right'
      if (x >= r && x - r < 220) return 'left'
    }
  }
  // Keep a masked image of the confirmed state in this request only.
  // Never capture a protected menu, query, or active editor. The masking
  // canvas runs in a clean offline document that cannot run the site's code.
  async function maskedPreview() {
    if (
      menu ||
      filtered ||
      (!previous && (steps.length || base.search)) ||
      !state.rects?.length ||
      width * height > 4_500_000
    )
      return
    const allowed = new Set(state.controls.map(key))
    // A late banner can move a different row while the compositor takes
    // the screenshot. Only pixels inside the very same checked control,
    // with the same role, text and box on both sides, are eligible.
    function eligible(view) {
      const labels = new Map()
      for (const c of view.controls) {
        if (!c.bounds || !allowed.has(key(c)) || ambient.has(key(c))) continue
        const bounds = c.bounds.join(',')
        labels.set(bounds, labels.has(bounds) ? null : key(c))
      }
      const regions = new Map()
      for (const rect of view.rects) {
        const [x, y, w, h] = rect
        const label = labels.get([x, y, x + w, y + h].join(','))
        if (label) regions.set(JSON.stringify([label, rect]), rect)
      }
      return regions
    }
    const before = eligible(state)
    if (!before.size) return
    const png = await page.screenshot({ type: 'png', timeout: 1200 })
    if (png.length > 4500000) return
    const again = await snapshot(page, null)
    if (!again) return
    const after = eligible(again)
    const rects = Array.from(before, ([id, rect]) => (after.has(id) ? rect : null)).filter(Boolean)
    if (!rects.length) return
    const masking = await browser.newPage({ offline: true, serviceWorkers: 'block' })
    const data = await masking.evaluate(
      async ({ image, width, height, rects }) => {
        const img = await createImageBitmap(
          new Blob([Uint8Array.from(atob(image), (c) => c.charCodeAt(0))], { type: 'image/png' }),
        )
        if (img.width !== width || img.height !== height) return
        const scale = Math.min(1, 1100 / width, 850 / height)
        const output = document.createElement('canvas')
        output.width = Math.round(width * scale)
        output.height = Math.round(height * scale)
        const ctx = output.getContext('2d')
        ctx.fillStyle = '#eee'
        ctx.fillRect(0, 0, output.width, output.height)
        for (const [x, y, w, h] of rects)
          ctx.drawImage(img, x, y, w, h, x * scale, y * scale, w * scale, h * scale)
        img.close()
        return output.toDataURL('image/png').split(',')[1]
      },
      { image: png.toString('base64'), width, height, rects },
    )
    if (data?.length < 640000) return data
  }
  const preview = await maskedPreview().catch(() => undefined)
  const controls = state.controls
    .filter((c) => c.role !== 'task')
    .map(({ role, label, active, disclosure, link, glyph, disabled, bounds }) => ({
      role,
      label,
      disabled,
      active,
      disclosure,
      glyph,
      appeared: (previous && !previous.has(role + '\n' + label)) || undefined,
      relativeToTrigger: previous && !previous.has(role + '\n' + label) ? relative(bounds) : undefined,
      link: !filtered && link?.length <= 1024 && link.startsWith(base.origin + '/') ? link : undefined,
    }))
  // Long documents are paged by the extension after this browser closes.
  // Show the newly revealed menu in the first batch, in its original order.
  if (previous && controls.length > 80) controls.sort((a, b) => Number(!!b.appeared) - Number(!!a.appeared))
  const truncated = state.truncated || controls.length > 1040 || undefined
  return {
    controls: controls.slice(0, 1040),
    preview,
    workflow: state.graph,
    board,
    truncated,
    clicked,
    hovered,
    scrolled,
    filtered,
    destination,
    gesture,
    document: !steps.length,
    replayed,
  }
}
const input = JSON.parse(fs.readFileSync(0, 'utf8'))
// Allow a verified path to replay slowly, with the same cap as the native
// service. A single inert button still has the short investigation window.
const replayTime = Math.max(0, Math.min(6, input.steps.length - 1)) * 2400
const stop = setTimeout(() => {
  browser?.close().catch(() => {})
}, 10800 + replayTime)
run(input)
  .then((v) => process.stdout.write(JSON.stringify(protectedMenu ? { protectedMenu } : v || {})))
  .catch(() => process.stdout.write('{}'))
  .finally(async () => {
    clearTimeout(stop)
    await browser?.close()
  })
