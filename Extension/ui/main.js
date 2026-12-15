const $ = (id) => document.getElementById(id)
const panel = window.hostessPanel
const narration = panel ? null : window.HostessNarration?.mount($('voice'), $('reading'), $('voiceNotice'))
if (panel && globalThis.chrome?.runtime?.onConnect) window.HostessSpeaker?.listen('hostess-panel-voice')
const timeline = panel && window.HostessChat($('chat'))
// Only completed, user-visible turns from this pinned chat. Never include
// observations, links, tool output, hidden reasoning or form contents.
let recentTurns = []
function rememberTurn(goal, result) {
  if (!panel || !pinned) return
  const reply = result.text || result.steps?.map(s => s.instruction).join(' · ')
  if (!reply || /https?:\/\/|@|\d{4,}|[\w-]{32,}|password|secret|token|passcode|парол|секрет|код подтверждения/i.test(goal + ' ' + reply)) return
  const turn = { goal: goal.slice(0, 300), reply: reply.slice(0, 520) }
  recentTurns = [...recentTurns.slice(-2), turn]
  return turn
}
let pinned, chatScope, currentTurn, sendLight, activeTile
let requestedDepth = 'auto'
let optionDraft = ''
let own,
  hasAccess = false,
  skipped = false,
  conversation = ''
const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args)
let info,
  accountCheck,
  web = true,
  busy = false,
  previous = '',
  apps = [],
  clients = [],
  tabs = []
let generation = 0,
  revision = 0,
  index = 0,
  timer = 0,
  lesson = null,
  activeApp,
  destination
const report = (e) => {
  $('error').textContent = String(e?.message || e || '')
}
const openItem = (kind, url) => invoke('open_item', { kind, url }).catch(report)
const choice = () => pinned || tabs.find((t) => String(t.id) === $('tab').value)
const selectedApp = () => apps.find((a) => String(a.pid) === $('app').value)
function resetQuestion() {
  requestedDepth = 'auto'
  $('reply').hidden = true
  $('goal').hidden = false
  $('goal').required = true
  $('clarify').hidden = true
  $('answer').value = ''
  previous = ''
}
// Submit through the same pinned-tab checks and retry path as a typed turn.
function pickLessonOption(option) {
  if (busy || !pinned || !info || $('go').disabled) return
  const field = $('clarify').hidden ? $('goal') : $('answer')
  requestedDepth = option.depth
  optionDraft = field.value
  field.value = option.message || option.label
  $('form').requestSubmit()
  optionDraft = ''
}
function selectionChanged() {
  const tab = choice()
  $('domain').textContent = tab?.host || ''
  window.syncPickers?.()
  panel?.drawTabs(tabs, tab)
  $('go').disabled = !info || busy || (!panel && !!lesson) || !(web ? tab : selectedApp())
}
function fill(id, rows, empty, wanted, initial) {
  const field = $(id)
  field.replaceChildren(
    ...(rows.length ? rows.map(([name, value]) => new Option(name, value)) : [new Option(empty, '')]),
  )
  field.disabled = !rows.length
  if (rows.some(([, v]) => String(v) === String(wanted))) field.value = String(wanted)
  else if (initial !== undefined && rows.some(([, v]) => String(v) === String(initial)))
    field.value = String(initial)
}
async function bridge(path, data = {}) {
  if (own && data.device === own.device && ['tabs', 'present'].includes(path)) {
    const v = await panel.local(path, data)
    if (v?.error) throw Object.assign(Error(v.error), { reason: v.reason })
    return v
  }
  return broker(path, data)
}
async function broker(path, data = {}, onActivity) {
  let v
  if (panel) {
    v = await HostessCodex.request(path, data)
  } else {
    const resp = await fetch('http://127.0.0.1:41687/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(8500),
    })
    if (!resp.ok) throw Error('Нет связи с Хостес. Запустите приложение и попробуйте ещё раз.')
    v = await resp.json()
  }
  if (onActivity && Array.isArray(v.activity)) {
    v.activity.forEach(onActivity)
    delete v.activity // Never forward the transcript to the site overlay.
  }
  if (v.error) throw Object.assign(Error(v.error), { reason: v.reason })
  return v
}
function selectedHere() {
  return !!info && !!panel && own?.device === $('client').value
}
function requireLogin(offline) {
  generation++ // Ignore any tab list still arriving from the previous session.
  info = own = null
  clients = []
  tabs = []
  apps = []
  hasAccess = skipped = false
  $('home').hidden = $('tabSettings').hidden = $('access').hidden = true
  $('picker')?.close()
  for (const id of ['client', 'tab', 'app']) fill(id, [], '')
  clearChat()
  $('newChat').hidden = true
  selectionChanged()
  resetQuestion()
  report('')
  $('accountTitle').textContent = offline
    ? 'Не удалось проверить вход'
    : 'Авторизуйте аккаунт ChatGPT'
  $('accountHint').textContent = offline
    ? 'Повторите проверку через несколько секунд.'
    : 'Войдите в Codex через ChatGPT и вернитесь в Хостес.'
  $('checkAccount').textContent = 'Проверить вход'
  $('checkAccount').hidden = $('account').hidden = false
}
async function accountState() {
  let timeout
  try {
    return await Promise.race([
      invoke('info'),
      new Promise((resolve) => {
        timeout = setTimeout(() => resolve({ offline: true }), 6500)
      }),
    ])
  } finally {
    clearTimeout(timeout)
  }
}
function verifyAccount() {
  // The extension lists tabs locally. Codex checks the actual login at
  // generation time, so switching tabs never starts a process or clears a draft.
  if (panel) {
    info ??= { apps: [], os: '', ax: false }
    return true
  }
  // Focus and tab events often arrive together. Share only the check in progress.
  accountCheck ??= accountState()
    .catch(() => ({ offline: true }))
    .then((state) => {
      if (state?.codex !== true || state.offline) {
        requireLogin(state?.offline)
        return false
      }
      info = state
      return true
    })
    .finally(() => (accountCheck = null))
  return accountCheck
}
function connection(message) {
  $('connect').hidden = !message
  $('connectText').textContent = message || ''
  $('pages').hidden = !!message
  $('folder').hidden = !!(window.hostessPreview || panel)
}
function offline() {
  const name = $('client').selectedOptions[0]?.textContent.split(' · ')[0] || 'браузере'
  connection(
    'Установите и откройте расширение Хостес в ' +
      (name === 'Нет подключённых браузеров' ? 'нужном браузере' : name) +
      '. Затем обновите список. Поддерживаются браузеры на Chromium.',
  )
}
function clearTabs() {
  hasAccess = false
  $('access').hidden = true
  tabs = []
  fill('tab', [], 'Ищу вкладки…')
  selectionChanged()
}
async function loadTabs(preserve = false, quiet = false) {
  if (!info || busy || lesson || pinned) return
  const rev = ++generation,
    device = $('client').value
  const prior = preserve ? choice() : null
  if (!quiet) clearTabs()
  if (!clients.some((c) => c.id === device)) {
    offline()
    return
  }
  connection('')
  try {
    const v = await bridge('tabs', { device })
    if (rev !== generation || (quiet && (busy || lesson))) return
    hasAccess = !!v.permission
    $('access').hidden = hasAccess || (skipped && selectedHere())
    $('later').hidden = !selectedHere()
    $('grant').textContent = selectedHere() ? 'Разрешить доступ к вкладкам и сайтам' : 'Настроить доступ в браузере'
    $('pages').hidden = !hasAccess && !v.tabs?.length
    if (!hasAccess && !selectedHere()) return
    const current = selectedHere() ? await panel.current() : null
    if (rev !== generation || (quiet && (busy || lesson))) return
    tabs = v.tabs || []
    const winCount = new Set(tabs.map((t) => t.window)).size
    const duplicateTitles = new Map()
    for (const t of tabs) duplicateTitles.set(t.title, 1 + (duplicateTitles.get(t.title) || 0))
    fill(
      'tab',
      tabs.map((t) => [
        (t.id === current ? 'Сейчас · ' : '') +
          (winCount > 1 ? 'Окно ' + t.window + ' · ' : '') +
          t.title +
          (duplicateTitles.get(t.title) > 1 ? ' · ' + t.host + ' · ' + t.position : ''),
        t.id,
      ]),
      'Нет доступных вкладок',
      prior?.id,
      current || tabs.find((t) => t.active)?.id || tabs[0]?.id,
    )
    if (current && !prior && !tabs.some((t) => t.id === current)) $('tab').selectedIndex = -1
    if (
      prior &&
      (choice()?.id !== prior.id || choice()?.host !== prior.host || choice()?.page !== prior.page)
    ) {
      resetQuestion()
      $('tab').selectedIndex = -1
      report('Вкладка изменилась или закрылась. Выберите вкладку ещё раз.')
    }
  } catch (e) {
    if (rev !== generation) return
    connection(
      panel
        ? 'Не удалось прочитать вкладки. Откройте панель Хостес ещё раз.'
        : 'Не удалось прочитать вкладки. Откройте расширение и обновите список.',
    )
  }
  selectionChanged()
  if (!choice())
    $('domain').textContent = tabs.length
      ? 'Выберите обычную веб-страницу.'
      : 'Откройте сайт и нажмите значок Хостес.'
  greeting()
}
async function refresh(follow = false) {
  if (busy || lesson || pinned) return
  const rev = ++generation
  const prior = $('client').value,
    priorApp = $('app').value
  $('refresh').disabled = $('checkAccount').disabled = true
  $('go').disabled = true
  try {
    if (!(await verifyAccount()) || rev !== generation) return
    $('account').hidden = true
    $('home').hidden = false
    $('newChat').hidden = !panel
    const profile = panel ? await panel.self() : null
    const profiles = web && !panel ? await bridge('clients').catch(() => ({ browsers: [] })) : null
    if (rev !== generation) return
    own = profile
    apps = info.apps.filter((a) => !a.browser)
    fill(
      'app',
      apps.map((a) => [a.name, a.pid]),
      'Откройте приложение и обновите список',
      priorApp,
    )
    if (!web && priorApp && priorApp !== $('app').value) {
      $('app').selectedIndex = -1
      resetQuestion()
      report('Приложение закрылось. Выберите другое.')
    }
    $('permission').replaceChildren()
    if (!panel && !web && info.os === 'macos' && !info.ax && !window.hostessPreview) {
      const link = document.createElement('button')
      link.className = 'link'
      link.type = 'button'
      link.textContent = 'Включить подсветку'
      link.onclick = () => openItem('access')
      $('permission').append('Шаги подтверждаете вы. ', link)
    }
    if (web) {
      const discovered = info.apps.filter((a) => a.browser)
      clients = profiles?.browsers || []
      if (own)
        clients = [{ id: own.device, name: own.name }, ...clients.filter((c) => c.id !== own.device)]

      const name = (b) =>
        ['Chromium', 'Google Chrome'].includes(b.name) &&
        clients.length === 1 &&
        discovered.length === 1 &&
        !/Safari|Firefox/i.test(discovered[0].name)
          ? discovered[0].name
          : b.name
      const counts = new Map()
      const rows = clients.map((b) => {
        const text = name(b)
        const num = (counts.get(text) || 0) + 1
        counts.set(text, num)
        return [
          text + (clients.filter((c) => name(c) === text).length > 1 ? ' · профиль ' + num : ''),
          b.id,
        ]
      })
      for (const a of discovered) {
        if (!clients.some((c) => name(c).toLowerCase() === a.name.toLowerCase()))
          rows.push([a.name + ' · не подключён', 'offline-' + a.pid])
      }
      fill(
        'client',
        rows,
        'Нет подключённых браузеров',
        prior.startsWith('offline-') ? undefined : prior,
      )
      if (prior && prior !== $('client').value) resetQuestion()
      await loadTabs(!follow && prior === $('client').value, !!panel && tabs.length > 0)
    } else {
      selectionChanged()
      greeting()
    }
  } catch (e) {
    report(e)
  } finally {
    $('refresh').disabled = $('checkAccount').disabled = false
  }
}
function selectMode(onWeb) {
  if (busy || (panel && !onWeb)) return
  web = onWeb
  clearChat()
  $('webBtn')?.setAttribute('aria-pressed', web)
  $('macBtn')?.setAttribute('aria-pressed', !web)
  $('browser').hidden = !web
  $('desktop').hidden = web
  if (!panel) $('goal').placeholder = web
    ? 'Что хотите сделать на этой странице?'
    : 'Что хотите сделать в приложении?'
  resetQuestion()
  report('')
  refresh()
}
$('webBtn').onclick = () => selectMode(true)
$('macBtn').onclick = () => selectMode(false)
$('checkAccount').onclick = $('refresh').onclick = () => {
  report('')
  refresh()
}
$('client').onchange = async () => {
  const rev = ++generation
  clearTabs()
  resetQuestion()
  clearChat()
  report('')
  if ((await verifyAccount()) && rev === generation) loadTabs(false, true)
}
for (const id of ['tab', 'app'])
  $(id).onchange = () => {
    report('')
    if (!panel) resetQuestion()
    selectionChanged()
    greeting()
    // Changing the question's context must not activate a browser tab.
  }
$('goal').oninput = resetQuestion
$('folder').onclick = () => openItem('extension')
window.addEventListener('focus', () => {
  if (busy || lesson || $('refresh').disabled || $('prefs').open) return
  if (!panel || !info) refresh()
})
function pinService() {
  if (!panel || pinned || !choice() || !info) return
  pinned = choice()
  generation++ // Drop any tab refresh that started while the carousel was open.
  $('inputs').disabled = true
  panel.pin(pinned, sendLight?.setPalette)
  const heading = $('chat').querySelector('.intro')
  if (heading) {
    const title = $('contextTitle').textContent || pinned.host
    const russian = /[А-Яа-яЁё]/.test(title)
    const line = document.createElement('span')
    const name = document.createElement('bdi')
    name.title = title
    name.textContent = title.replace(/\?+$/, '')
    line.append(russian ? '«' : '', name, russian ? '»?' : '?')
    heading.replaceChildren(russian ? 'Чем помочь в сервисе ' : 'Чем помочь в ', line)
  }
}
function setBusy(value) {
  busy = value
  document.body.toggleAttribute('data-planning', value)
  for (const id of ['inputs', 'webBtn', 'macBtn', 'refresh', 'go']) {
    $(id).disabled = value || (id === 'inputs' && !!pinned) || (id === 'macBtn' && !!panel)
  }
  if (panel) $('goal').readOnly = $('answer').readOnly = value
  else $('go').textContent = value ? 'Ищу справку и составляю урок…' : 'Составить урок'
}
async function offerSiteAccess(tab, pageTitle, field, submitted, controller) {
  const grant = await panel.access(tab).catch(() => null)
  if (currentTurn !== controller || controller.signal.aborted) return
  const note = timeline.message('Откройте вкладку «' + (pageTitle || tab.host) +
    '» и нажмите значок Хостес для разового доступа. Затем нажмите «Повторить».')
  if (!grant || grant.granted || grant.required) return
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'link'
  button.id = 'retryWithAccess'
  button.textContent = 'Разрешить доступ к ' + tab.host + ' на всех портах и повторить'
  button.onclick = async () => {
    const ready = () => button.isConnected && !busy && !lesson &&
      pinned?.id === tab.id && pinned.page === tab.page && field.value.trim() === submitted
    if (!ready()) return
    button.disabled = true
    const granted = await panel.requestSite(grant.site).catch(() => false)
    button.disabled = false
    if (!granted || !ready()) return
    $('form').requestSubmit()
  }
  timeline.change(() => note.append(document.createElement('br'), button))
}
function pageIdentity(tab) {
  return { tab: tab.id, page: tab.page, siteKey: tab.siteKey }
}
function sameDocument(tab, fresh) {
  return tab.id === fresh?.id && !!tab.siteKey && tab.siteKey === fresh.siteKey &&
    !!tab.document && tab.document === fresh.document
}
function updatePinned(fresh, updated) {
  pinned = fresh
  tabs = updated.tabs
  chatScope = updated.scope
  panel.pin(pinned, sendLight?.setPalette)
}
$('form').onsubmit = async (e) => {
  e.preventDefault()
  if (busy || (!panel && lesson) || !info) return
  let tab = choice()
  const app = selectedApp(), device = $('client').value
  const goal = ($('clarify').hidden ? $('goal').value : conversation).trim()
  if (!goal || !(web ? tab : app)) {
    report('Выберите цель и задайте вопрос.')
    return
  }
  if (!$('clarify').hidden && !$('answer').value.trim()) {
    $('answer').focus()
    return
  }
  const answer = (previous + ' ' + $('answer').value.trim()).trim().slice(-790)
  const depth = requestedDepth
  const draft = optionDraft
  let pageTitle = ''
  conversation = goal
  const field = $('clarify').hidden ? $('goal') : $('answer')
  const submitted = field.value.trim()
  const confirmed = $('retryWithPage')?.dataset.confirmed === 'true'
  $('retryWithPage')?.parentElement.remove()
  pinService()
  const controller = new AbortController()
  $('retryWithAccess')?.remove()
  currentTurn = controller
  const { signal } = controller
  const turn = timeline?.begin(submitted, confirmed)
  lateVoice?.controller.abort()
  lateVoice = null
  if (panel) field.value = ''
  sendLight?.send()
  setBusy(true)
  report('')
  try {
    // A new question pauses the on-page lesson without losing the saved card.
    if (panel && lesson) {
      const prior = destination
      await quit(true)
      requestedDepth = depth
      if (prior?.live) await sendControl(prior, 'exit').catch(() => {})
      if (signal.aborted) return
    }
    if (!(await verifyAccount()) || signal.aborted) return
    if (web) {
      const updated = await bridge('tabs', {
        device, ...(panel && { selected: pageIdentity(tab) }),
      })
      if (signal.aborted) return
      const fresh = updated.tabs?.find(t => t.id === tab.id && t.host === tab.host)
      const local = panel && selectedHere() && pinned === tab
      const sameSite = local && !!tab.siteKey && fresh?.siteKey === tab.siteKey
      // Before the first turn there is no chat history to transfer. Later
      // route changes may follow the same live document, never a replacement.
      const follow = sameSite && (!chatScope || sameDocument(tab, fresh))
      const selected = fresh && (follow || (fresh.page === tab.page && (!tab.siteKey || sameSite))) ? fresh : null
      if (!selected && local && chatScope && updated.scope === chatScope) {
        if (fresh) {
          // Keep the chat, never the previous lesson's handles. The explicit
          // retry below still checks the fresh page token before planning.
          field.value = submitted
          turn.finish()
          const note = timeline.message('Вкладка перезагрузилась. Отправить вопрос с историей этого чата?')
          const button = document.createElement('button')
          button.type = 'button'
          button.id = 'retryWithPage'
          button.className = 'link'
          button.textContent = 'Продолжить чат'
          button.onclick = () => {
            if (!button.isConnected || busy || lesson || pinned !== tab || !selectedHere()) return
            pinned = fresh
            tabs = updated.tabs
            panel.pin(pinned, sendLight?.setPalette)
            if (field.value.trim() !== submitted) return note.remove()
            button.dataset.confirmed = 'true'
            $('form').requestSubmit()
            note.remove()
          }
          timeline.change(() => note.append(document.createElement('br'), button))
          return
        }
      }
      if (!selected) {
        const message = panel ? 'Вкладка изменилась. Выберите её через «+».' : 'Вкладка изменилась. Выберите её снова.'
        throw Object.assign(Error(message), { reason: 'tabChanged' })
      }
      if (local) {
        tab = selected
        updatePinned(tab, updated)
      }
      pageTitle = selected.title
    } else {
      const current = await invoke('apps')
      if (!current.apps.some((a) => a.pid === app.pid && a.name === app.name))
        throw Error('Приложение закрыто. Обновите список.')
    }
    turn?.status('Готовлю ответ…')
    const askLocally = panel && depth === 'auto' && !answer && timeline.needsDepth(goal)
    const result = askLocally ? { askDepth: true } : await invoke('plan', {
      ...(turn && { onActivity: turn.feed, signal }),
      target: panel && web ? { tab: tab.id, page: tab.page } : null,
      request: {
        ...window.HostessModels?.current(),
        ...(panel && { depth }),
        goal,
        app: web ? 'Сайт ' + tab.host : app.name + ' (' + info.os + ')',
        ...(web && { pageTitle }),
        ...(panel && web && recentTurns.length && { history: recentTurns }),
        labels: [],
        answer,
      },
    })
    if (signal.aborted) return
    const choosing = panel && result.askDepth && depth === 'auto' && !answer
    if (choosing || result.question) {
      turn?.finish()
      const composing = document.hasFocus() && document.activeElement === field
      const question = choosing ? 'Какой формат вам подойдёт?' : result.question
      if (panel) {
        if (choosing) {
          requestedDepth = 'custom'
          timeline.choices('depth', question, timeline.depths, pickLessonOption)
        } else timeline.message(question, 'assistant question')
        $('answer').placeholder = choosing ? 'Или опишите свою задачу…' : 'Ваш ответ…'
        $('goal').hidden = true
        $('goal').required = false
      }
      $('clarify').hidden = false
      $('ask').textContent = question
      previous = (answer + ' ' + question).slice(-365)
      $('answer').value = ''
      // A delayed reply must never reclaim focus from the page or another app.
      if (composing && document.hasFocus()) $('answer').focus({ preventScroll: true })
    } else if (result.text && !result.steps?.length) {
      turn?.finish()
      rememberTurn(goal, result)
      resetQuestion()
      if (panel) timeline.message(result.text)
      else {
        $('reply').textContent = result.text
        $('reply').hidden = false
      }
    } else {
      if (!result.steps?.length) throw Error('Ответ не получен. Попробуйте ещё раз.')
      destination = web ? { device, tab: tab.id, page: tab.page, host: tab.host } : null
      if (panel && destination && result.guides) {
        destination.guides = result.guides
        destination.home = tab.id
        delete result.guides
      }
      if (panel) {
        $('goal').value = ''
        resetQuestion()
      }
      // Recommendations belong only to this card in the chat. Neither the
      // site overlay nor the narration provider receives them.
      const { nextTopics = [], routeWarning, ...content } = result
      const plan = { ...content, steps: content.steps.map(HostessSteps.normalize) }
      const voice = await recordLesson(plan, destination, turn, signal)
      if (signal.aborted) return
      turn?.finish()
      if (turn && routeWarning) timeline.message(routeWarning)
      if (turn && result.visualWarning) timeline.message(result.visualWarning)
      if (turn && voice === 'login') timeline.message('Для озвучки войдите в Codex через ChatGPT. Урок доступен по тексту.')
      else if (turn && voice === 'error') timeline.message('Часть записей недоступна. Урок можно пройти по тексту.')
      await start(plan, web ? { pid: 0, name: tab.host } : app, null, 0, { nextTopics, depth })
      if (!panel && result.visualWarning) $('notice').textContent = result.visualWarning
      if (!signal.aborted && activeTile) activeTile.turn = rememberTurn(goal, result)
      if (panel && web && selectedHere() && !signal.aborted) await presentLesson()
    }
  } catch (e) {
    if (signal.aborted) return
    if (turn && info && !lesson) {
      field.value = submitted
      let message = String(e.message || e)
      if (e.reason === 'partialRoute') {
        timeline.message(message)
        message = 'Время поиска истекло'
      } else if (e.reason === 'siteAccess') {
        await offerSiteAccess(tab, pageTitle, field, submitted, controller)
        if (signal.aborted) return
      }
      turn.fail(message, () => {
        if (field.value.trim() !== submitted) return field.focus()
        $('form').requestSubmit()
      }, e.reason === 'tabChanged')
    } else report(e)
  } finally {
    if (currentTurn === controller) {
      currentTurn = null
      turn?.finish()
      setBusy(false)
      if (draft && !$('goal').value && !signal.aborted) $('goal').value = draft
      selectionChanged()
    }
  }
}
// Losing visibility is not a request to activate a tab or start over.
// The current overlay is the authority for this run, even with duplicate titles.
let tabCheck = 0
function plannedPage(d = destination) {
  const page = d?.guides?.[index]
  return page && page.tab !== d.tab ? page : null
}
function tabPrompt(d, page) {
  const verb = page.tab === d.home ? 'Вернитесь' : 'Перейдите'
  return { switchTab: true, component: 'message', event: 'manual',
    instruction: verb + ' во вкладку «' + page.title + '»',
    why: 'Там продолжим с этого шага.' }
}
function narrationSteps(plan, d) {
  const steps = [...plan.steps]
  let previous = d?.home
  for (const page of d?.guides || []) {
    if (!page || page.tab === previous) continue
    steps.push(HostessSteps.normalize(tabPrompt(d, page)))
    previous = page.tab
  }
  return steps
}
async function recordLesson(plan, d, turn, signal) {
  if (!window.HostessSpeaker || !window.HostessNarration) return
  const mute = () => chrome.storage.local.set({ narration: false })
  const skip = $('skipVoice')
  const progress = (ready, total, cancel) => {
    if (signal.aborted) return
    const label = 'Озвучка · ' + ready + ' из ' + total
    if (turn) turn.recording(label, mute)
    else {
      $('go').textContent = label
      skip.hidden = false
      skip.onclick = () => {
        narration.mute()
        cancel()
      }
    }
  }
  try {
    return await HostessNarration.prepare(narrationSteps(plan, d), signal, progress)
  } finally {
    if (skip) {
      skip.hidden = true
      skip.onclick = null
    }
  }
}
function lessonForTab(d, id) {
  if (!d.guides) return lesson
  // Send only this tab's controls to its overlay. The panel retains the
  // document IDs and decides which verified tab a human can switch to.
  const steps = lesson.steps.map((step, i) => {
    const page = d.guides[i]
    if (!page || page.tab === id) return step
    return tabPrompt(d, page)
  })
  return { title: lesson.title, source: lesson.source, steps,
    ...(id === d.home && lesson.startSection && { startSection: lesson.startSection }) }
}
async function switchLessonPage(d, page) {
  if (d.presenting || !d.live || plannedPage(d) !== page) return
  d.presenting = true
  $('showTab').disabled = true
  const prior = { tab: d.tab, run: d.run }
  const at = index
  try {
    const chrome = panel.extension || window.chrome
    const [active] = await chrome.tabs.query({active: true, currentWindow: true})
    if (d !== destination || d.run !== prior.run || index !== at || active?.windowId !== page.windowId)
      throw Error()
    const result = await bridge('present', { device: d.device, tab: page.tab, page: page.page,
      resume: { document: page.document, windowId: page.windowId, index: at },
      ...(page.tab === d.home && { returnKey: d.returnKey }),
      lesson: lessonForTab(d, page.tab), activate: true })
    if (!result?.started) throw Error()
    if (destination !== d || d.run !== prior.run || index !== at) {
      await sendControl({ tab: page.tab, run: result.run }, 'exit').catch(() => {})
      return
    }
    Object.assign(d, { tab: page.tab, page: page.page, run: result.run, palette: result.palette, away: false })
    await sendControl(prior, 'exit').catch(() => {})
    if (d === destination) draw()
  } catch {
    if (d !== destination || index !== at || d.run !== prior.run) return
    d.live = d.away = false
    d.run = null
    $('showTab').hidden = true
    $('notice').textContent = 'Не удалось открыть проверенную вкладку. Выберите её в новом чате.'
    await sendControl(prior, 'exit').catch(() => {})
  } finally {
    d.presenting = false
    if (d === destination) $('showTab').disabled = false
  }
}
async function checkLessonTab() {
  const d = destination
  const stamp = ++tabCheck
  if (!panel || !d?.live || !d.run || !lesson?.steps[index] || !panel.current) return
  const page = plannedPage(d)
  if (page) {
    $('showTab').title = (page.tab === d.home ? 'Вернуться во вкладку «' : 'Перейти во вкладку «') + page.title + '»'
    $('showTab').textContent = 'Продолжить'
    $('showTab').hidden = false
    return
  }
  const current = await panel.current().catch(() => undefined)
  if (stamp !== tabCheck || d !== destination || !d.live || current == null) return
  if (current === d.tab) {
    d.away = false
    $('showTab').hidden = true
    $('notice').textContent = ''
    return
  }
  d.away = true
  $('showTab').title = 'Вернуться во вкладку «' + (d.guides?.[index]?.title || pinned?.title || d.host) + '»'
  $('showTab').textContent = 'Продолжить'
  $('showTab').hidden = false
}
async function returnToLesson(d) {
  const chrome = panel.extension || window.chrome
  const { tab, run } = d
  $('showTab').disabled = true
  try {
    const [visible] = await chrome.tabs.query({ active: true, currentWindow: true })
    const t = await chrome.tabs.get(tab)
    if (!visible || t.windowId !== visible.windowId || t.pendingUrl ||
        !(await sendControl({tab, run}, 'locate'))) throw Error()
    if (destination !== d || !d.away || d.tab !== tab || d.run !== run) return
    await chrome.tabs.update(tab, { active: true })
    await checkLessonTab()
  } catch {
    if (destination !== d || d.tab !== tab || d.run !== run) return
    $('notice').textContent = 'Вкладка с подсказкой изменилась или закрыта. Выберите её в новом чате.'
    d.away = d.live = false
    $('showTab').hidden = true
  } finally {
    if (destination === d) $('showTab').disabled = false
  }
}
$('showTab').onclick = () => {
  if (panel && lesson && index === lesson.steps.length) return replayLesson()
  if (destination?.live && plannedPage()) return switchLessonPage(destination, plannedPage())
  return destination?.away ? returnToLesson(destination) : presentLesson(true)
}
// Navigation may finish between inspection and delivery, or while the
// ready card waits in the background. Only rematch plain labels in the
// original document. Frame, canvas and cross-tab proofs stay page-bound.
async function refreshLessonPage(target) {
  const prior = pinned
  if (!panel || !selectedHere() || !prior?.document || prior.id !== target.tab ||
      prior.page !== target.page || target.guides || target.run || target.verifying != null ||
      lesson.steps.some(step => step.embedded || step.board || step.routeKey || step.returnLink)) return false
  const updated = await bridge('tabs', { device: target.device, selected: pageIdentity(prior) }).catch(() => null)
  const fresh = updated?.tabs?.find(t => t.id === prior.id)
  if (target !== destination || prior !== pinned || !sameDocument(prior, fresh) || prior.page === fresh.page) return false
  updatePinned(fresh, updated)
  target.page = fresh.page
  return true
}
async function presentLesson(activate = false) {
  const target = destination
  if (!target || !lesson || target.presenting) return
  target.presenting = true
  $('showTab').disabled = true
  try {
    if (target.permission) {
      const granted = await panel.requestSite(target.permission).catch(() => false)
      if (destination !== target) return
      if (!granted) {
        $('notice').textContent = 'Чтобы открыть подсказки на странице, разрешите доступ к сайту.'
        return
      }
      target.permission = null
    }
    const { device, tab, page, host } = target
    const present = page => bridge('present', { device, tab, page, host, lesson: lessonForTab(target, tab),
      ...(panel && { activate, startAt: index, returnKey: target.returnKey,
        ...(target.verifying === index && { checking: target.existingResult ? 'existing' : 'waiting' }) }) })
    const v = await present(page).catch(async error => {
      if (error.reason === 'tabChanged' && destination === target && await refreshLessonPage(target))
        return present(target.page)
      throw error
    })
    if (destination !== target) {
      if (v.started && panel && v.run) await sendControl({ tab, run: v.run }, 'exit').catch(() => {})
      return
    }
    if (v.palette) {
      target.palette = HostessVisuals.normalize(v.palette)
      activeTile?.paint(target.palette)
      if (!panel) HostessSteps.renderImage($('stepImage'), lesson.steps[index], target.palette)
    }
    if (panel && selectedHere()) {
      if (v.returnKey) target.returnKey = v.returnKey
      target.run = v.run
      target.live = v.started
      if (v.started) activeTile.started = true
      $('notice').textContent = ''
      $('showTab').textContent = activeTile.started ? 'Продолжить' : 'Открыть'
      $('showTab').title = ''
      $('showTab').hidden = v.started
      if (v.background) return
      const grant = !v.started && await panel.access?.(pinned)
      if (destination !== target) return
      target.permission = grant && !grant.granted ? grant.site : null
      if (v.started) checkLessonTab()
      else $('notice').textContent = target.permission
        ? 'Для показа подсказок нужен доступ к сайту.'
        : 'Нажмите значок Хостес на выбранной вкладке.'
      return
    }
    if (v.started) narration?.show(undefined)
    $('notice').textContent = v.started
      ? 'Подсказки готовы. Перейдите на вкладку ' + host + '.'
      : 'Для подсветки нажмите значок Хостес на вкладке ' + host + '.'
  } catch (e) {
    if (destination === target) {
      $('notice').textContent = String(e.message || e)
      $('showTab').hidden = false
      $('showTab').textContent = panel ? (activeTile.started ? 'Продолжить' : 'Открыть') : 'Повторить'
    }
  } finally {
    target.presenting = false
    if (destination === target) {
      $('showTab').disabled = false
      activeTile?.update()
    }
  }
}
// One card per completed plan in this chat. Only the active card owns the
// shared controls. Saved cards never retain a live run or computer handles.
function lessonTile(plan, app, { nextTopics, depth }) {
  const card = $('lessonTile').content.firstElementChild.cloneNode(true)
  const head = card.querySelector('.lesson-head')
  const actions = head.querySelector('.lesson-actions')
  const count = plan.steps.length
  const form = new Intl.PluralRules('ru').select(count)
  head.querySelector('.lesson-meta').textContent = count + ' ' +
    (form === 'one' ? 'шаг' : form === 'few' ? 'шага' : 'шагов')
  const title = head.querySelector('strong')
  title.textContent = plan.title || 'Онбординг'
  title.title = title.textContent
  const tile = { card, started: false }
  tile.paint = palette => {
    if (palette) card.style.setProperty('--site-color', HostessVisuals.actionStroke(palette))
  }
  tile.mount = () => {
    timeline.change(() => {
      timeline.clearChoices()
      tile.completed = false
      if (!card.isConnected) $('chat').append(card)
      // The chat owns the launch button only. The page owns the steps.
      actions.replaceChildren($('showTab'))
      card.append($('notice'))
      tile.update()
    })
  }
  tile.update = () => {
    const done = index >= plan.steps.length
    card.dataset.state = done ? 'finished' : tile.started ? 'playing' : 'active'
    if (done) {
      $('showTab').title = ''
      $('showTab').textContent = 'Начать сначала'
      $('showTab').hidden = false
      if (tile.completed) return
      tile.completed = true
      if (tile.turn) tile.turn.completed = true
      const options = nextTopics.map(({ target, question }) => ({
        label: target, hint: question, message: 'Разберём «' + target + '». ' + question,
        depth: depth === 'guided' || depth === 'deep' ? 'deep' : 'guided',
      })).filter(option => !recentTurns.some(turn => turn.goal === option.message))
      if (options.length) timeline.choices('next', 'Что разберём дальше?', options, pickLessonOption)
    }
  }
  tile.release = () => {
    const at = index
    const done = at >= plan.steps.length
    const { device, tab, page, host, home, guides, palette, returnKey } = destination
    const saved = { device, tab, page, host, home, guides, palette, returnKey }
    const savedScope = chatScope
    const checking = destination.verifying === at && { verifying: at, existingResult: destination.existingResult }
    const resume = async (from, continuing) => {
      if (!card.isConnected || busy || lesson || !info || !pinned || !selectedHere()) return
      if (!$('clarify').hidden) resetQuestion()
      const guide = guides?.[from]
      const target = { ...saved, ...(continuing && checking) }
      if (guide && guide.tab !== saved.tab) Object.assign(target, { tab: guide.tab, page: guide.page })
      // A confirmed reload can replay label-based guidance on the newly
      // pinned page. Never transplant subframe, canvas or other tab proofs.
      if (!guides && savedScope && savedScope === chatScope && pinned.id === tab &&
          !plan.steps.some(step => step.embedded || step.board)) target.page = pinned.page
      destination = target
      await start(plan, app, tile, from)
      if (destination !== target || !card.isConnected) return
      card.scrollIntoView({ block: 'nearest' })
      await presentLesson(true)
    }
    tile.replay = () => resume(0, false)
    const button = (text, from, primary) => {
      const el = document.createElement('button')
      el.type = 'button'
      el.textContent = text
      el.className = primary ? 'primary' : 'lesson-restart'
      el.onclick = () => resume(from, primary && !done && (tile.started || at > 0))
      return el
    }
    timeline.change(() => {
      $('showTab').hidden = true
      $('showTab').textContent = ''
      $('showTab').title = ''
      $('notice').textContent = ''
      $('stepBody').before($('notice'), $('showTab'))
      const paused = !done && (tile.started || at > 0)
      card.dataset.state = done ? 'done' : paused ? 'paused' : 'ready'
      if (paused) actions.replaceChildren(button('Начать сначала', 0, false), button('Продолжить', at, true))
      else actions.replaceChildren(button(done ? 'Начать сначала' : 'Открыть', 0, true))
    })
  }
  return tile
}
let savedVoice, lateVoice
function prepareSaved() {
  if (!savedVoice || busy) return
  if (lateVoice) return lateVoice.promise
  const controller = new AbortController()
  lateVoice = { controller, promise: HostessNarration.prepare(savedVoice, controller.signal).finally(() => {
    if (lateVoice?.controller === controller) lateVoice = null
  }) }
  return lateVoice.promise
}
async function start(result, app, saved, from = 0, learning) {
  if (saved && lateVoice) await lateVoice.promise
  await invoke('compact', { lesson: true })
  if (panel && (!pinned || (saved && (!saved.card.isConnected || lesson)))) return
  lesson = result
  index = from
  activeApp = app
  if (panel) {
    savedVoice = narrationSteps(lesson, destination)
    activeTile = saved || lessonTile(lesson, app, learning)
    $('showTab').textContent = activeTile.started ? 'Продолжить' : 'Открыть'
    $('showTab').title = ''
    $('showTab').hidden = true
    $('notice').textContent = ''
    activeTile.mount()
    return
  }
  document.body.classList.add('lesson')
  $('tutor').hidden = false
  $('settings').hidden = true
  $('step').hidden = false
  $('showTab').textContent = 'Показать во вкладке'
  $('showTab').disabled = false
  draw()
}
async function quit(reset = false) {
  revision++
  clearTimeout(timer)
  activeTile?.release()
  if (!panel) narration?.show(undefined)
  activeTile = null
  lesson = null
  destination = null
  document.body.classList.remove('lesson')
  $('tutor').hidden = true
  $('settings').hidden = false
  $('step').hidden = true
  resetQuestion()
  $('answer').value = ''
  previous = ''
  await invoke('compact', { lesson: false })
  if (reset) return
  if (panel) selectionChanged()
  refresh()
}
function draw() {
  if (panel) {
    activeTile?.update()
    tabCheck++
    $('notice').textContent = ''
    if (index === lesson.steps.length) destination.away = false
    else if (destination?.live) checkLessonTab()
    return
  }
  const rev = ++revision
  clearTimeout(timer)
  invoke('ring', { rect: null }).catch(() => {})
  const steps = lesson.steps
  const s = steps[index]
  $('step').textContent = HostessSteps.progress($('progress'), index, steps.length)
  HostessSteps.renderImage($('stepImage'), s, destination?.palette)
  HostessSteps.renderDetails($('reading'), s, false)
  narration?.show(s, index, lesson)
  $('reading').scrollTop = 0
  $('action').textContent = s ? s.instruction : 'Вы прошли все шаги'
  $('why').textContent = s ? s.why : lesson.title
  $('back').disabled = !index
  $('next').textContent = HostessSteps.nextLabel(s, index, steps.length)
  $('showTab').hidden = !destination || index !== 0 || !!destination.live
  $('source').hidden = !lesson.source
  if (!$('source').hidden) {
    $('source').textContent = 'Справка · ' + new URL(lesson.source).hostname
    $('source').onclick = () => openItem('docs', lesson.source)
  }
  $('notice').textContent = ''
  if (destination && index === 0 && !destination.live)
    $('notice').textContent = 'Откройте подсказки на ' + destination.host + ' или пройдите шаги здесь.'
  if (!s || !activeApp.pid || !info?.ax) return
  let armed = false,
    seen = 0
  const poll = async () => {
    if (rev !== revision) return
    try {
      const v = await invoke('scan', { pid: activeApp.pid, names: [s.target, s.also], check: s.check })
      if (rev !== revision) return
      await invoke('ring', { rect: v.rect, click: s.event === 'click' })
      if (rev !== revision) return
      const auto = !!s.check && s.event !== 'manual'
      if (v.state === 'found' && !v.check && auto) armed = true
      if (armed && v.check && (v.state === 'found' || v.state === 'absent')) seen++
      else seen = 0
      if (seen >= 2) {
        index++
        draw()
        return
      }
      $('notice').textContent =
        v.state === 'inactive'
          ? 'Перейдите в ' + activeApp.name + '.'
          : v.state === 'found'
            ? auto && armed
              ? 'Жду появления «' + s.check + '».'
              : s.event === 'manual' ? '' : 'Когда закончите, нажмите «Я сделал».'
            : !s.target && !s.also ? '' : s.event === 'manual'
              ? 'Пока не вижу нужный элемент. Проверьте, какой раздел открыт.'
              : 'Не могу проверить результат. Если вы уже выполнили действие, нажмите «Я сделал».'
    } catch {
      if (rev === revision) invoke('ring', { rect: null }).catch(() => {})
    }
    if (rev === revision) timer = setTimeout(poll, 800)
  }
  poll()
}
function sendControl(d, action) {
  return (panel.extension || window.chrome).tabs.sendMessage(d.tab, { kind: 'coach-control', action, run: d.run })
}
async function control(action) {
  const d = destination
  if (!d?.live || !panel) return false
  try {
    const handled = await sendControl(d, action)
    if (!handled) $('notice').textContent = 'Эта команда недоступна на текущем шаге.'
    return true
  } catch {
    d.live = false
    return false
  }
}
$('exit').onclick = async () => {
  await control('exit')
  if (lesson) await quit()
}
$('back').onclick = async () => {
  if (await control('back')) return
  if (index) {
    index--
    draw()
  }
}
// Completion retires the worker record. Every replay must present the
// saved plan again, whether the click came from the page or from the chat.
async function replayLesson() {
  const tile = activeTile
  const prior = destination
  if (!tile || !lesson || index !== lesson.steps.length) return
  await quit(true)
  if (prior?.live) await sendControl(prior, 'exit').catch(() => {})
  await tile.replay()
}
$('next').onclick = async () => {
  if (panel && lesson && index === lesson.steps.length) return replayLesson()
  if (destination?.live && plannedPage()) return switchLessonPage(destination, plannedPage())
  if (await control('next')) return
  index = index < lesson.steps.length ? index + 1 : 0
  draw()
}

function clearChat() {
  lateVoice?.controller.abort()
  savedVoice = lateVoice = null
  // Return the shared controls to the panel before removing a live card,
  // including when rights are revoked from settings while a lesson is open.
  if (activeTile) {
    if (destination?.live) sendControl(destination, 'exit').catch(() => {})
    quit(true)
  }
  recentTurns = []
  sendLight?.stop()
  $('chat').replaceChildren()
  conversation = ''
  if (!panel) return
  currentTurn?.abort()
  currentTurn = null
  pinned = null
  chatScope = null
  panel.pin(null)
  $('goal').value = ''
  setBusy(false)
}
function greeting() {
  if (!panel || pinned || $('chat').querySelector('.user')) return
  const selected = choice()
  const title = selected ? 'Чем помочь?' : tabs.length ? 'Выберите вкладку' : 'Откройте сайт'
  if ($('chat').querySelector('.intro')?.textContent === title) return
  const heading = document.createElement('h1')
  heading.className = 'intro'
  heading.textContent = title
  $('chat').replaceChildren(heading)
  if (!selected) {
    timeline.message(
      tabs.length
        ? 'Прокрутите значки или выберите нужную страницу.'
        : 'На обычной странице нажмите значок Хостес.',
      'intro-hint',
    )
  }
}
async function manage() {
  if (selectedHere() || (panel && !web)) {
    if ($('manage').dataset.complete === 'true') return panel.setup()
    return grantHere()
  }
  const device = $('client').value
  if (!clients.some((c) => c.id === device))
    throw Error('Установите расширение Хостес в выбранном браузере и обновите список.')
  await bridge('setup', { device })
  $('prefsNotice').textContent = 'Подтвердите доступ на открывшейся странице браузера.'
}
async function grantHere() {
  const ok = await panel.grant()
  if (!ok) throw Error('Разрешения не изменились.')
  $('prefs').close()
  skipped = false
  resetQuestion()
  report('')
  await refresh(true)
}
$('grant').onclick = () => (selectedHere() ? grantHere() : manage()).catch(report)
$('later').onclick = () => {
  skipped = true
  $('access').hidden = true
  greeting()
}
$('settings').onclick = async () => {
  $('tabSettings').hidden = !info
  if (!info) return $('prefs').showModal()
  for (const section of $('tabSettings').querySelectorAll('details')) section.open = false
  const local = panel && (!web || selectedHere())
  const allowed = local ? await panel.permitted() : hasAccess
  const complete = local && panel.complete ? await panel.complete() : allowed
  $('manage').dataset.complete = String(complete)
  const connected = local || clients.some((c) => c.id === $('client').value)
  const title = $('client').selectedOptions[0]?.textContent
  const status = local && complete ? 'Полный доступ'
    : allowed ? 'Список вкладок доступен' : 'Нет доступа к списку вкладок'
  $('prefsText').textContent = local ? status
    : connected ? title + ' · ' + status : title || 'Выберите браузер'
  $('manage').disabled = !connected
  $('manage').textContent = local && !complete ? 'Дать полный доступ' : 'Настроить расширение'
  $('disconnect').hidden = !local || !allowed
  $('siteSettings').hidden = true
  $('siteNotice').textContent = ''
  if (local) await panel.siteAccess?.(choice())
  $('prefsNotice').textContent = ''
  $('prefs').showModal()
}
$('closePrefs').onclick = () => {
  $('prefs').close()
  if (info && !panel) refresh()
}
$('manage').onclick = () => manage().catch((e) => ($('prefsNotice').textContent = e.message))
$('disconnect').onclick = async () => {
  if (await panel.revoke().catch(() => false) === false) {
    $('prefsNotice').textContent = 'Проверьте разрешения в браузере.'
    return
  }
  $('prefs').close()
  clearChat()
  skipped = false
  refresh(true)
}
if (panel) {
  const chrome = panel.extension || window.chrome
  if (window.HostessCodex) {
    $('moduleCheck').hidden = false
    $('testModule').onclick = async () => {
      const button = $('testModule')
      button.disabled = true
      $('moduleStatus').textContent = 'Проверяю вход…'
      try {
        const account = await broker('account')
        $('moduleStatus').textContent = account.codex
          ? 'Codex подключён' : 'Войдите в Codex через ChatGPT.'
      } catch (error) {
        $('moduleStatus').textContent = error.message
      } finally {
        button.disabled = false
      }
    }
  }
  window.HostessNarration?.mountPanel($('panelVoice'), $('voiceSetting'), $('panelVoiceStatus'),
    () => destination?.live && !destination.away && !!lesson?.steps[index], prepareSaved)
  document.querySelector('#home nav').hidden = true
  $('macBtn').disabled = true
  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg.kind === 'voice-lesson' && sender.id === chrome.runtime.id && !sender.tab &&
        msg.run && msg.run === destination?.run && lesson) {
      const job = prepareSaved()
      if (!job) return
      job.then(reply)
      return true
    }
    if (msg.kind === 'lesson-repeat') {
      if (lesson && activeTile && index === lesson.steps.length && destination?.run &&
          sender.id === chrome.runtime.id && sender.frameId === 0 && sender.tab?.id === destination.tab &&
          msg.run === destination.run) {
        reply(true)
        replayLesson()
      }
      return
    }
    if (msg.kind === 'lesson-page') {
      if (lesson && pinned && destination?.run && destination.run === msg.run &&
          sender.id === chrome.runtime.id && !sender.tab && msg.selected?.host === pinned.host) {
        // Only the primary page can carry navigation gestures in a multi-tab
        // lesson. Update all its steps after a verified document handoff,
        // retaining the original document proofs on the other tabs.
        if (destination.guides) {
          const home = destination.guides.find(g => g?.tab === destination.home)
          if (!home || !msg.document || msg.windowId !== home.windowId) return
          const current = { tab: msg.selected.id, page: msg.selected.page, title: msg.selected.title,
            document: msg.document, windowId: msg.windowId }
          destination.guides = destination.guides.map(g => g?.tab === destination.home ? current : g)
          destination.home = current.tab
        }
        pinned = { ...pinned, ...msg.selected }
        chatScope = msg.scope
        destination.tab = pinned.id
        destination.page = pinned.page
        if (tabs.some(t => t.id === pinned.id)) tabs = tabs.map(t => t.id === pinned.id ? pinned : t)
        else tabs = [...tabs, pinned]
        panel.pin(pinned, sendLight?.setPalette)
        checkLessonTab()
      }
      return
    }
    if (
      !lesson ||
      !destination?.run ||
      msg.kind !== 'progress' ||
      msg.run !== destination.run ||
      sender.id !== chrome.runtime.id ||
      !sender.tab ||
      sender.frameId !== 0
    )
      return
    if (msg.status === 'request-tab') {
      if (msg.index === index && sender.tab.id === destination.tab && plannedPage())
        switchLessonPage(destination, plannedPage())
      return
    }
    if (msg.status === 'close') {
      quit()
      return
    }
    if (!Number.isInteger(msg.index) || msg.index < 0 || msg.index > lesson.steps.length) return
    destination.live = true
    destination.tab = sender.tab.id
    destination.verifying = msg.verifying ? msg.index : undefined
    destination.existingResult = !!msg.existingResult
    if (msg.palette) destination.palette = HostessVisuals.normalize(msg.palette)
    index = msg.index
    draw()
  })
  panel.mount((card) => {
    const reveal = sendLight?.prepareSelection(card)
    pinService()
    reveal?.()
    $('goal').focus({ preventScroll: true })
  })
  $('newChat').onclick = async () => {
    $('newChat').disabled = true
    try {
      if (lesson) await $('exit').onclick()
      clearChat()
      resetQuestion()
      report('')
      greeting()
      await refresh(true)
    } finally {
      $('newChat').disabled = false
    }
  }
  $('chat').hidden = false
  $('go').setAttribute('aria-label', 'Отправить вопрос')
  $('go').title = 'Отправить вопрос'
  $('go').innerHTML =
    '<svg width="20" height="20" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V4m-7 7 7-7 7 7"/></svg>'
  $('composer').append($('go'))
  $('goal').rows = 1
  timeline.installHints($('goal'), $('go'), $('prefs'))
  sendLight = window.installSendLight?.($('composer'))
  $('answer').placeholder = 'Ваш ответ…'
  $('goal').onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault()
      if (!$('go').disabled) $('form').requestSubmit()
    }
  }
  // Activation is authoritative. Updates to other tabs (loading, titles, icons)
  // must not undo a manual choice in the carousel.
  let activeChange = 0,
    changes
  const updateActive = async (id) => {
    if (!web || !selectedHere() || busy || lesson) return
    if (pinned || (await panel.current()) !== id || !selectedHere()) return
    activeChange++
    if (pinned || busy || lesson) return
    report('')
    await loadTabs(false, true)
  }
  chrome.tabs.onActivated.addListener((t) => lesson ? checkLessonTab() : updateActive(t.tabId))
  function tabChanged() {
    if (!selectedHere() || busy || lesson || pinned) return
    const stamp = activeChange
    clearTimeout(changes)
    changes = setTimeout(async () => {
      if (busy || lesson || pinned || stamp !== activeChange || !selectedHere()) return
      const current = await panel.current()
      const chosen = choice()
      if (stamp !== activeChange || busy || lesson) return
      // Preserve another chosen tab during background reloads.
      const follow = !chosen || chosen.id === current
      await loadTabs(!follow, true)
    }, 200)
  }
  chrome.tabs.onUpdated.addListener((id, change) => {
    if (change.status === 'complete' || change.url || change.favIconUrl || change.title)
      tabChanged(id, change)
  })
  chrome.tabs.onRemoved.addListener((id) => {
    if (lesson && destination?.live && destination.tab === id) {
      tabCheck++
      destination.away = destination.live = false
      $('showTab').hidden = true
      $('notice').textContent = 'Вкладка с подсказкой закрыта. Выберите другую в новом чате.'
    } else tabChanged(id)
  })
  chrome.tabs.onMoved.addListener((id) => tabChanged(id))
  const changed = (change) => {
    if (change?.origins?.length && !change.permissions?.length) return
    skipped = false
    if (!busy && !lesson) refresh(true)
  }
  chrome.permissions.onAdded.addListener(changed)
  chrome.permissions.onRemoved.addListener(changed)
  chrome.storage.onChanged.addListener((v, area) => {
    if (area === 'local' && v.browser) changed()
  })
}
window.syncPickers = installPickers((id, value, caption) => {
  if (id !== 'tab') return { title: caption }
  const t = tabs.find((x) => String(x.id) === value)
  if (!t) return { title: caption }
  const same = tabs.filter((x) => x.title === t.title && x.host === t.host)
  return {
    title: t.title,
    subtitle:
      t.host +
      (new Set(tabs.map((x) => x.window)).size > 1 ? ' · Окно ' + t.window : '') +
      (same.length > 1 ? ' · № ' + t.position : ''),
    icon: t.icon,
    active: t.active,
    host: t.host,
  }
})
selectMode(true)
if (!window.hostessPreview && !panel) invoke('client_ready').catch(() => {})
