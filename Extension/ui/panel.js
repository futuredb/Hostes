// Adapter for the Chromium side panel. The same page is served by Tauri and the local preview.
// Evidence lives for a single turn. A label in a different tab or a different
// branch of the menu is not evidence for this step.
function HostessEvidence() {
  const key = (s) => (s || '').trim().replace(/\s+/g, ' ').replace(/(?:…|\.\.\.)$/, '').toLowerCase()
  const root = new Map()
  const tabs = new Map([[0, root]])
  const handles = new Map()
  const diagrams = new Map()
  const boards = new Map()
  const sections = new Map()
  const destinations = new Map()
  const selectedPanels = new Map()
  const dismissals = new Map()
  const pages = new Map()
  const parent = new Map()
  // A timeout can still leave a verified prefix. Keep only a contiguous
  // route from the selected tab, never a mixture of sibling explorations.
  const paths = new Map([[root, []]])
  let longest = []
  let changed = false
  let accessDenied = false
  let partialFlow = false
  let hasVisits = false
  let missingTransition = false
  // A navigation label proves the link exists, not access to its view.
  // Reuse a separate visit only for the identical, scoped destination.
  function unseen(node) {
    if (!node?.sectionControl || node.active || node.opened) return false
    if (!node.tab && !node.navigation && !node.visit && !node.route) return false
    if (node.tab && node.route && selectedPanels.get(node.route) === node.label) return false
    const dest = node.route && destinations.get(node.route)
    return !dest?.opened || dest.preview || dest.label !== node.label
  }
  // A heading can be valid while its explanation describes another panel.
  const words = value => ' ' + key(value).replace(/[^\p{L}\p{N}]+/gu,' ').trim() + ' '
  const reports = [
    /(?:не удалось|не получилось|не смог(?:ла|ли)?|не уда[её]тся) (?:\S+ ){0,3}(?:проверить|подтвердить|изучить|открыть раздел)/u,
    /(?:подтвердить|проверить|изучить) (?:\S+ ){0,3}не (?:удалось|получилось|смог)/u,
    /(?:экран|переход|раздел|маршрут|содержимое|открытие|вкладка) (?:\S+ ){0,3}не (?:подтверд|провер)/u,
    /за рамками тура|(?:could not|couldn t|unable to) (?:verify|confirm|inspect)/u,
    /(?:screen|section|page|tab) (?:was |is )?(?:not verified|unverified)/u,
  ]
  function unsupported(text, branch) {
    if (!text) return false
    const normalized = words(text)
    if (reports.some(report => report.test(normalized))) return true
    for (const node of branch?.values() || []) {
      if (!unseen(node)) continue
      const name = node.label.split(' ⟦')[0]
      if (name.length >= 3 && /[\p{L}\p{N}]/u.test(name) && normalized.includes(words(name))) return true
    }
    return false
  }
  // The native tool caps text at 48 kB after removing image attachments.
  // Keep the controls and an explicit partial result on unusually dense
  // graphs instead of losing the whole observation to that transport limit.
  function fitWorkflow(observation) {
    const flow = observation.workflow
    const encoder = new TextEncoder()
    const bytes = () => encoder.encode(JSON.stringify({ ...observation, icons: undefined, screen: undefined })).length
    if (bytes() < 47500) return
    flow.truncated = true
    flow.limits = [...new Set([...(flow.limits || []), 'size'])]
    for (const key of ['icons', 'edges', 'tasks', 'triggers']) {
      const list = flow[key]
      while (list?.length && bytes() >= 47500) list.length = Math.floor(list.length / 2)
    }
  }
  // The guest copy can lack the signed-in navigation. A browser Back
  // instruction has no DOM target, so it would strand the next step on
  // the guest branch. Recover only an explicit return along the observed
  // path, with the next control already seen in the named section.
  function returnSection(branch, home, step, next, tab) {
    if (!branch || branch === home || !next?.target || (next.browserTab ?? 0) !== tab ||
        step.event !== 'manual' || step.target || step.also || step.check) return
    const instruction = key(step.instruction)
    if (!/^(вернитесь|возвратитесь|перейдите обратно)\s/u.test(instruction) ||
        !/назад|браузер/u.test(instruction)) return
    const candidates = []
    for (let b = parent.get(branch); b; b = parent.get(b)) {
      if (sections.get(b)?.size !== 1) continue
      const [label] = sections.get(b)
      const section = b.get(key(label))
      const goal = b.get(key(next.target))
      if (!section?.sectionControl || section.preview || !goal || goal.preview || goal.sectionControl) continue
      const name = key(label)
      const at = instruction.indexOf(name)
      if (at < 1 || /[\p{L}\p{N}_-]/u.test(instruction[at - 1]) ||
          /[\p{L}\p{N}_-]/u.test(instruction[at + name.length] || '')) continue
      candidates.push({ label, branch: b })
    }
    if (candidates.length === 1) return candidates[0]
  }
  // Only draw connections actually observed in the selected diagram.
  // Repeated node names cannot identify a unique endpoint.
  function connections(target, workflow) {
    if (!workflow?.edges?.length || !target) return
    const names = new Map()
    for (const name of workflow.nodes || []) {
      const id = key(name)
      names.set(id, names.has(id) ? null : name)
    }
    const center = names.get(key(target))
    if (!center) return
    const incoming = new Set(), outgoing = new Set()
    for (const { from, to } of workflow.edges) {
      if (from === to || !names.get(key(from)) || !names.get(key(to))) continue
      if (from === center) outgoing.add(to)
      if (to === center) incoming.add(from)
    }
    if (incoming.size || outgoing.size) return { center, incoming: [...incoming], outgoing: [...outgoing] }
  }
  // A topic is only a suggestion. Resolve its public label against this
  // lesson's observations, never carry a handle or a URL into another turn.
  function nextTopics(result, tour) {
    if (changed || accessDenied || !result.steps?.length) return []
    const safe = (s, max) => typeof s === 'string' && s.trim() && s.length <= max &&
      !/[<>@⟦⟧\p{Cc}\p{Cf}]|https?:|www\.|\d{4,}|[\w-]{32,}|password|secret|token|passcode|парол|секрет|код подтверждения|значок [a-p]{8}/iu.test(s)
    const seen = new Map()
    for (const branch of tabs.values()) {
      for (const [id, node] of branch) {
        if (!node.preview && (!tour || !unseen(node)) && safe(node.label, 85)) seen.set(id, node.label)
      }
    }
    const topics = []
    const add = (target, question) => {
      if (topics.length >= 3 || !safe(target, 85) || !safe(question, 105)) return
      if (tour && unsupported(question, root)) return
      const label = seen.get(key(target))
      if (!label || topics.some(t => key(t.target) === key(label) || key(t.question) === key(question))) return
      topics.push({ target: label, question: question.trim() })
    }
    for (const item of result.nextTopics || []) add(item?.target, item?.question)
    // If the model couldn't ground its ideas, offer a closer look at a
    // section actually covered in the walkthrough. Skip generic one-click help.
    if (!topics.length && result.steps.length > 1) {
      for (const step of result.steps) {
        if (step.unverified || !step.section || !step.target || step.event !== 'manual') continue
        if (!seen.has(key(step.target)) || key(step.target) === key(step.section)) continue
        add(step.section, 'Как использовать «' + step.target + '» на практике?')
      }
    }
    return topics
  }
  function record(items, branch, preview, replay) {
    if (!Array.isArray(items)) return
    for (const item of items) {
      if (!item?.label) continue
      const label = key(item.label)
      const node = branch.get(label) || { children: new Map(), preview, replay, label: item.label }
      if (item.visit && !preview) {
        hasVisits = true
        node.visit = true
      }
      if (item.localAnchor) {
        // Keep local hints out of the model's observations and other branches.
        if (!preview) {
          node.anchors ||= new Map()
          node.anchors.set(JSON.stringify(item.localAnchor), item.localAnchor)
        }
        delete item.localAnchor
      }
      if (['h1', 'heading'].includes(item.role)) node.headingLabel = true
      if (item.role === 'h1') node.pageHeading = true
      if (item.localSibling) {
        if (branch === root && !preview) node.sibling = item.localSibling
        delete item.localSibling
      }
      if (item.role === 'columnheaders') node.columns = true
      if (item.localFrame) {
        node.embedded = item.localFrame
        delete item.localFrame
      }
      if (item.role === 'tab' || item.role === 'a' || item.role === 'link') {
        node.sectionControl = true
        if (item.localNavigation) node.navigation = true
        delete item.localNavigation
        if (branch === root && item.returnLink && item.active) node.returnLink = true
        if (item.localRoute) {
          node.route = item.localRoute
          delete item.localRoute
        }
        if (item.role === 'tab') node.tab = true
        if (item.active) {
          if (!preview) {
            node.active = true
            if (node.tab && node.route && !replay) selectedPanels.set(node.route, node.label)
          }
          if (!sections.has(branch)) sections.set(branch, new Set())
          sections.get(branch).add(item.label)
        }
      }
      parent.set(node.children, branch)
      if (!preview) {
        node.replay = Boolean(replay && (node.preview || node.replay))
        node.preview = false
      }
      branch.set(label, node)
      if (item.target) handles.set(item.target, node)
      if (item.menu) {
        if (node.tab) sections.set(node.children, new Set([node.label]))
        record(item.menu, node.children, true)
      }
    }
  }
  return {
    lesson(raw, goal, tour) {
      if (!raw.steps?.length) return this.check(raw, goal)
      // A free-form request can produce a detailed explanation without
      // ever showing the depth picker. Audit these disclosures too.
      if (!tour && !raw.steps.some(s => s.details || unsupported(s.instruction) || unsupported(s.why)))
        return this.check(raw, goal)
      if (changed || accessDenied || !root.size) {
        if (accessDenied) throw Object.assign(Error('Нет доступа к сайту'), {reason:'siteAccess'})
        return {text:changed ? 'Страница изменилась. Запустите тур заново.' :
          'Я не нашёл в этой вкладке элементы, по которым можно провести урок.'}
      }
      const draft = structuredClone(raw)
      const originalOrder = draft.steps.slice()
      const plan = this.check(draft, goal, true)
      if (!this.needsVerification(plan) || plan.guides ||
          !/(?:тур(?:а|у|ом)?(?=$|[^\p{L}])|экскурси|обзор|онборд|tour\b|overview\b|walkthrough\b)/iu.test(goal) ||
          /(?:сначала|затем|после|перед|порядк|в конце|верни|назад|first|then|before|after|finally)/iu.test(goal) ||
          raw.steps.some(s => s.browserTab || !['manual','click'].includes(s.event))) return plan
      // A tour can contain several independent stops. One invented control
      // must not invalidate the next section. Retain only complete visits
      // with a real explanation, then prove the entire route again.
      const stops = [[]]
      let scope = root
      for (const [index, s] of raw.steps.entries()) {
        const rejected = originalOrder[index].unverified
        if (s.event === 'click') {
          const node = root.get(key(s.target))
          const verified = node?.route && destinations.get(node.route)
          scope = !rejected && node?.sectionControl && node.visit && verified?.opened &&
            verified.label === node.label && !verified.preview ? verified.children : null
          stops.push(scope ? [s] : [])
        } else if (!rejected && scope && (!s.target || scope.has(key(s.target))) &&
            (!s.also || scope.has(key(s.also))) && !s.check) {
          stops.at(-1).push(s)
        }
      }
      const usable = stops.slice(1).filter(group => group.length > 1 &&
        group.slice(1).some(s => s.target && (s.why || s.details)))
      if (usable.length < 3 || usable.length < (stops.length - 1) * 0.75) return plan
      const steps = stops[0].concat(...usable)
      if (steps.length === raw.steps.length) return plan
      const originalMissing = missingTransition
      const candidate = this.check(structuredClone({...raw,steps}), goal, true)
      if (!this.needsVerification(candidate)) {
        candidate.routeWarning = 'В тур вошли только шаги, которые удалось проверить в интерфейсе.'
        return candidate
      }
      missingTransition = originalMissing
      return plan
    },
    needsVerification(result) {
      if (changed || accessDenied || !root.size || !result.steps?.length) return false
      if (missingTransition) return true
      // With only a temporary tab grant or a private query there may be
      // nothing we can reopen. Do not repeat the same read-only inspection.
      if (!hasVisits && !(result.source && handles.size)) return false
      return result.steps.some(s => s.unverified) || !result.steps.some(s => s.target || s.also)
    },
    timeout() {
      if (!longest.length || changed) return
      return 'Поиск не завершён. Удалось проверить путь ' +
        longest.map(name => '«' + name + '»').join(' → ') +
        '. Конечная цель не подтверждена. Можно повторить поиск.'
    },
    add(command, value) {
      if (command.op === 'inspect' && command.tab === 0) {
        if (value?.needsAccess || value?.reason === 'access') accessDenied = true
        else if (Array.isArray(value?.items)) accessDenied = false
      }
      if (value?.reason === 'changed') changed = true
      if (!value || value.error) return
      const local = value.localPage
      delete value.localPage
      const dismissal = value.localDismiss
      delete value.localDismiss
      if (local && command.op === 'inspect' && value.tab === command.tab) {
        if (!tabs.has(value.tab)) tabs.set(value.tab, new Map())
        pages.set(value.tab, local)
      }
      const trigger = command.op === 'open' && handles.get(command.target)
      const branch = command.op === 'inspect' || value.navigation === 'canvas' ? tabs.get(command.tab) : trigger?.children
      if (!branch) return
      if (trigger && ['isolated','browser'].includes(value.navigation) && !command.filter && !value.simplified &&
          !/^значок [a-p]{8}$/i.test(trigger.label) && !/парол|секрет|passcode|token|password|secret|otp/i.test(trigger.label)) {
        const from = paths.get(tabs.get(command.tab))
        if (from && parent.get(branch) === tabs.get(command.tab)) {
          const path = [...from, trigger.label.replace(/ ⟦(.+)⟧$/, ' ($1)')]
          paths.set(branch, path)
          if (path.length > longest.length) longest = path
        }
      }
      if (value.navigation === 'canvas' && value.board) {
        boards.set(branch, value.board)
        delete value.board
      }
      if (value.workflow) {
        fitWorkflow(value)
        diagrams.set(branch, value.workflow)
        if (value.workflow.truncated) partialFlow = true
      }
      if (trigger && value.gesture === 'filter' && command.filter) trigger.filter = command.filter
      if (trigger && value.simplified) trigger.simplified = true
      if (trigger && value.gesture === 'hover') trigger.hover = true
      if (trigger && value.gesture === 'scroll') trigger.scroll = true
      if (trigger && value.gesture === 'arrowDown') trigger.arrowDown = true
      if (trigger && value.navigation === 'isolated' && value.destination) trigger.destination = value.destination
      if (trigger?.returnLink && command.tab === 0 && value.navigation === 'isolated')
        trigger.returnVerified = value.returnVerified === true
      // The same toolbar actions may be visible on both pages. A section
      // link that opened a unique, matching page title gives a better check.
      if (trigger?.sectionControl && !trigger.tab && !value.gesture &&
          ['isolated', 'existing', 'browser'].includes(value.navigation)) {
        const headings = value.items?.filter(item => item.role === 'h1') || []
        trigger.heading = headings.length === 1 && key(headings[0].label) === key(trigger.label)
      }
      const preview = ['menuPreview', 'sessionMenu'].includes(value.navigation)
      if (trigger && !preview && value.items?.length) trigger.opened = true
      if (!preview && command.op === 'open') tabs.set(value.tab, branch)
      record(value.items, branch, preview, value.navigation === 'sessionReplay')
      if (dismissal && trigger?.visit && value.navigation === 'browser') {
        const exit = branch.get(key(dismissal.label))
        if (exit?.visit && !exit.preview && dismissal.items.length) {
          record(dismissal.items, exit.children, false, false)
          exit.opened = true
          dismissals.set(branch, exit)
        }
      }
      const pageMenu = trigger && value.navigation === 'isolated' && value.pageMenu?.length
      if (pageMenu) {
        record(value.pageMenu, branch, true)
        // A persistent item in the guest toolbar does not verify the
        // identically named entry in a signed-in menu.
        const revealed = new Set(value.items.filter(i => i.appeared).map(i => key(i.label)))
        for (const entry of value.pageMenu) {
          const label = key(entry.label)
          if (!revealed.has(label) && branch.has(label)) branch.get(label).preview = true
        }
      }
      if (trigger?.tab && (preview || pageMenu)) sections.set(branch, new Set([trigger.label]))
      // A public SPA can render a section title and controls before the
      // signed-in navigation. A matching heading verifies the destination
      // even if the guest layout has no selected sidebar item.
      if (trigger?.sectionControl && !preview && !sections.has(branch) &&
          value.items?.some(i => ['h1','heading'].includes(i.role) && key(i.label) === key(trigger.label)))
        sections.set(branch, new Set([trigger.label]))
      // A selected top-level page and a selected inner tab can coexist.
      // Verify the actual switch separately, keeping route identity scoped
      // to this tab strip instead of treating the sidebar as a second tab.
      const selectedTabs = value.items?.filter(i => i.role === 'tab' && i.active) || []
      const verifiedTab = value.navigation === 'browser' && selectedTabs.length === 1 &&
        selectedTabs[0].label === trigger?.label
      if (trigger?.route && ['isolated', 'existing', 'browser'].includes(value.navigation) && !value.gesture &&
          (!trigger.tab || verifiedTab || (sections.get(branch)?.size === 1 && sections.get(branch).has(trigger.label))))
        destinations.set(trigger.route, trigger)
      if (trigger?.visit && trigger.sectionControl && !trigger.tab && value.navigation === 'browser')
        trigger.terminal = !dismissals.has(branch) && !value.next && !value.truncated && value.items?.length &&
          !value.items.some(i => ['tab','a','link'].includes(i.role))
    },
    check(result, goal = '', tour = false) {
      missingTransition = false
      // An independent full-screen destination can hide the common menu.
      // Move the entire stop, including its illustrations, only if we saw a
      // real link there from the final section. Validate the new order below.
      if (tour && !changed && !accessDenied && result.steps?.length &&
          !/(?:сначала|затем|после|перед|порядк|в конце|верни|назад|first|then|before|after|finally)/iu.test(goal) &&
          result.steps.every(s => !s.browserTab && ['manual','click'].includes(s.event))) {
        const steps = result.steps
        const stops = steps.flatMap((s,i) => s.event === 'click' ? [{i, node:root.get(key(s.target))}] : [])
        const exits = stops.filter(stop => stop.node?.terminal)
        const exit = exits[0], last = stops.at(-1)
        if (exits.length === 1 && last !== exit && stops.every(({node}) => node?.opened &&
            node.visit && node.route && destinations.get(node.route) === node) &&
            last.node.children.get(key(exit.node.label))?.route === exit.node.route) {
          const next = stops[stops.indexOf(exit)+1]
          const block = steps.slice(exit.i, next.i)
          if (block.slice(1).every(s => s.target && exit.node.children.has(key(s.target))))
            result.steps = [...steps.slice(0,exit.i), ...steps.slice(next.i), ...block]
        }
      }
      function contextual(step, nodes) {
        for (const hint of [step.instruction, goal]) {
          const text = words(hint)
          const relevant = nodes.filter(({ anchor }) => [...anchor.blocks, ...anchor.peers].some(
            name => name.length >= 3 && text.includes(words(name))))
          if (relevant.length === 1) return relevant[0]
          if (relevant.length > 1) nodes = relevant
        }
      }
      function qualify(step, scope) {
        if (changed || !scope || !step.target || step.target.includes('⟦') || scope.has(key(step.target))) return
        const prefix = key(step.target) + ' ⟦'
        const choices = [...scope.values()].filter(n => key(n.label).startsWith(prefix) && n.anchors)
          .flatMap(node => [...node.anchors.values()].map(anchor => ({node,anchor})))
        const chosen = contextual(step, choices)
        if (chosen) {
          step.target = chosen.node.label
          step.also = ''
        }
      }
      // A page title can still answer a question, but an access instruction
      // cannot be presented as a verified lesson on an inaccessible page.
      // The bridge retains only URLs actually opened by web search. A
      // sourced walkthrough remains readable without permission to inject.
      const documented = result.source?.startsWith('https://') &&
        result.steps?.some(step => step.target || step.also)
      if (accessDenied && result.steps?.length && !documented) {
        throw Object.assign(Error('Нет доступа к сайту'), { reason: 'siteAccess' })
      }
      if (accessDenied && documented) result.fromHelp = true
      let branch = root
      delete result.guides
      delete result.startSection
      if (!changed && sections.get(root)?.size === 1 && result.steps?.length) {
        const [label] = sections.get(root)
        const entry = root.get(key(label))
        if (entry?.returnLink && !entry.preview && label.length <= 85) result.startSection = label
      }
      const tabBranches = new Map()
      const guides = []
      const redundant = new Set()
      const beforeStep = new Map()
      // A requested final return or "don't go back" should not force
      // additional visits to the starting section between unrelated stops.
      const returnIntent = goal
        .replace(/(?:^|[^\p{L}])(?:в (?:самом )?конце|напоследок|в финале|не(?: надо| нужно)?(?: каждый раз)?|без)\s+(?:верн[а-яё]*|возвра[а-яё]*)(?: меня| нас)?(?: назад| обратно)?/giu, '')
        .replace(/\b(?:finally|at the end|do not|don't)\s+(?:(?:go |come )?back|return)\b/gi, '')
      const keepReturns = /(?:^|[^\p{L}])(?:верни|верну[тл]|возвращай|обратно|назад|return|back to)/iu.test(returnIntent)
      // A control observed on the first page can be a direct sibling in a
      // persistent sidebar. Require the verified destination and, if the
      // guest omitted that sidebar, check the live link again in the overlay.
      function sibling(branch, next) {
        if (changed || !branch || branch === root || parent.get(branch) !== root ||
            next?.event !== 'click' || next.browserTab || !next.target) return
        const dest = root.get(key(next.target))
        if (!dest?.route || dest.preview || dest.children === branch ||
            destinations.get(dest.route) !== dest) return
        const current = branch.get(key(next.target))
        if (current) return current.route === dest.route && !current.preview ? dest : undefined
        if (dest.sibling && sections.get(root)?.size === 1 &&
            [...root.values()].some(n => n.sibling && n.children === branch && destinations.get(n.route) === n))
          return dest
      }
      let previousTab = 0
      let explainedCopy = false
      for (const [index, step] of (result.steps || []).entries()) {
        const number = step.browserTab ?? 0
        delete step.browserTab
        const other = number && pages.get(number)
        if (other) qualify(step, tabs.get(number))
        const related = other && pages.get(0) && other.windowId === pages.get(0).windowId &&
          step.event === 'manual' && tabs.get(number)?.has(key(step.target))
        // Never resolve an explicit, unverified sibling against a namesake
        // in the selected page. Keep the user on the last verified page.
        if (number !== 0 && !related) {
          guides.push(pages.get(previousTab))
          const label = step.target?.split(' ⟦')[0]?.trim()
          result.steps[index] = {
            event: 'manual', component: 'message', highlight: 'none',
            instruction: 'Не удалось проверить вкладку для этого шага',
            why: 'Пропустите шаг или выберите нужную вкладку в новом чате, чтобы найти ' + (label ? '«' + label + '»' : 'элемент') + '.',
          }
          continue
        }
        const realTab = number
        if (realTab !== previousTab) {
          tabBranches.set(previousTab, branch)
          branch = tabBranches.has(realTab) ? tabBranches.get(realTab) : tabs.get(realTab)
        }
        previousTab = realTab
        delete step.anchor
        delete step.section
        delete step.connections
        delete step.destination
        delete step.board
        delete step.embedded
        delete step.returnLink
        delete step.checkHeading
        delete step.routeKey
        delete step.via
        delete step.unverified
        delete step.menuCheck
        const home = tabs.get(realTab)
        // An active tab is already open. Keep its current subtree when
        // the following control was seen there, even if the plan says click.
        const following = result.steps[index + 1]
        if (!changed && !realTab && !index && step.event === 'click' && !step.details &&
            root.get(key(step.target))?.tab && sections.get(root)?.has(step.target) &&
            !following?.browserTab && root.has(key(following?.target))) {
          redundant.add(index)
          continue
        }
        const back = returnSection(branch, home, step, result.steps[index + 1], realTab)
        const homeClick = step.event === 'click' && sections.get(home)?.size === 1 &&
          sections.get(home).has(step.target) && home.get(key(step.target))?.sectionControl
        if (!realTab && (homeClick || back?.branch === home) && !step.details &&
            !keepReturns && sibling(branch, result.steps[index + 1])) {
          redundant.add(index)
          continue
        }
        guides.push(pages.get(realTab))
        if (back) {
          result.steps[index] = {
            event: 'click', component: 'tooltip', highlight: 'outline', target: back.label,
            instruction: 'Вернитесь в раздел «' + back.label + '»',
            why: 'Если меню скрыто, вернитесь на предыдущую страницу.',
          }
          branch = back.branch
          continue
        }
        const find = b => b?.get(key(step.target)) || b?.get(key(step.also))
        qualify(step, branch)
        let match = find(branch)
        const exit = dismissals.get(branch)
        if (!match && exit && !changed && !realTab && step.event === 'click' && step.target) {
          const next = exit.children.get(key(step.target))
          const dest = next?.route && destinations.get(next.route)
          if (dest?.opened && dest.label === next.label && !dest.preview) {
            guides.push(pages.get(realTab))
            beforeStep.set(step, {event:'click',target:exit.label,component:'tooltip',highlight:'outline',
              instruction:'Закройте окно',why:'Под ним находится меню разделов.',check:next.label})
            branch = exit.children
            match = dest
          }
        }
        if (!match && !realTab) {
          const direct = sibling(branch, step)
          if (direct?.sibling) {
            match = direct
            step.routeKey = direct.sibling
            step.via = [...sections.get(root)][0]
            step.also = ''
          }
        }
        // A context step in the middle of a tour needs a visible reference.
        // Use a single observed section, never a guessed button or click.
        if (!step.target && !step.also && step.event === 'manual' && !step.check && branch &&
            (step.component === 'context' || step.details)) {
          const label = sections.get(branch)?.size === 1 && [...sections.get(branch)][0]
          const headings = [...branch.values()].filter(node => node.pageHeading && !node.preview)
          const anchor = label ? branch.get(key(label)) : headings.length === 1 && headings[0]
          if (anchor && !anchor.preview && (anchor.sectionControl || anchor.headingLabel)) {
            match = anchor
            step.target = anchor.label
            step.component = 'tooltip'
            step.highlight = 'outline'
          }
        }
        // A generic table overview is read-only. Prefer the actual row
        // label even if the planner shortened it. When only the section
        // was visible to the guest, resolve the row in the live document.
        if (!match && branch && step.event === 'manual' && !step.check && !step.also &&
            !/⟦(?!Столбцы⟧)/i.test(step.target || '') &&
            /^(?:(?:посмотрите на|обратите внимание на|изучите|прочитайте|найдите) )?(?:заголовки (?:столбцов|таблицы)|шапку таблицы|строку заголовков)(?: таблицы)?[.!]?$/i.test(key(step.instruction))) {
          const rows = [...branch.values()].filter(n => n.columns && !n.preview)
          if (rows.length === 1) match = rows[0]
          else if (!tour && !rows.length && sections.get(branch)?.size === 1 &&
              !/подтвержден|подтверждён|проверено|я (?:проверил|наш[её]л)/i.test(step.why || '')) {
            step.target = 'Заголовки таблицы ⟦Столбцы⟧'
            step.section = [...sections.get(branch)][0]
            step.highlight = 'outline'
            continue
          }
        }
        if (tour) {
          // An optional disclosure can be discarded as a whole. Never
          // turn a negative statement into a positive one by trimming it.
          if (unsupported(step.details, branch)) step.details = ''
          const copy = [step.instruction, step.why, step.imageBrief, ...(step.imageLabels || [])]
          if (unseen(match) || match?.preview || copy.some(text => unsupported(text, branch)) ||
              step.relatedTargets?.some(name => unseen(branch?.get(key(name))))) step.unverified = true
        }
        if (!match && !step.target && !step.also) continue
        // A guest copy of a section may omit the signed-in sidebar. A
        // return gesture can still lead back to the original observed
        // section. Keep the gesture unverified, but check subsequent steps
        // against the actual original page instead of an empty branch.
        if (!match && step.event === 'click' && branch !== home &&
            sections.get(home)?.size === 1 && sections.get(home).has(step.target) &&
            find(home)?.sectionControl) {
          branch = home
          if (find(home).returnVerified && !changed) {
            step.returnLink = true
            step.also = ''
            if (step.check && find(home).heading) {
              step.checkHeading = true
              step.check = step.target
            }
            const next = result.steps[index + 1]
            const goal = next?.event === 'manual' && (next.browserTab ?? 0) === realTab &&
              home.get(key(next.target))
            const label = goal && !goal.preview && !goal.sectionControl && goal.label.split(' ⟦')[0]
            if (!step.why?.trim() && label && !/^значок [a-p]{8}$/i.test(label))
              step.why = 'Там вы найдёте «' + label + '».'
          } else if (!/не (?:удалось|провер|подтверж)/i.test(step.why || ''))
            step.why = ['Не удалось проверить путь обратно.', step.why].filter(Boolean).join(' ')
          continue
        }
        // A tour can leave a tab, explain a control there, then refer to the
        // original panel again. Only recover a section observed on this path.
        if (!match && branch) {
          for (let b = parent.get(branch); b; b = parent.get(b)) {
            if (!find(b) || sections.get(b)?.size !== 1) continue
            const [label] = sections.get(b)
            const link = branch.get(key(label))
            if (!link?.sectionControl) continue
            branch = b
            match = find(b)
            break
          }
        }
        // From B, a click on the same navigation target C can use the
        // destination checked from A. Never join branches by label alone.
        if (step.event === 'click' && match?.route && !match.preview && !match.children.size) {
          const verified = destinations.get(match.route)
          if (verified?.label === match.label) match = verified
        }
        if (step.event === 'click' && match?.visit && !match.opened && index + 1 < result.steps.length)
          missingTransition = true
        if (step.event === 'click' && match?.visit && match.opened) {
          const next = result.steps[index + 1]?.target
          const appeared = name => name && !branch.has(key(name)) && match.children.has(key(name))
          if (!appeared(step.check)) step.check = appeared(next) ? next : ''
        }
        if (step.relatedTargets?.length && step.event === 'manual') {
          // A group must have been observed together on this branch. Never
          // combine controls from different visits, tabs or menu previews.
          const group = [step.target, ...step.relatedTargets].map(name => branch?.get(key(name)))
          if (changed || group.some(node => !node || node.preview || node.embedded || node.columns)) {
            if (tour) step.unverified = true
            step.target = step.also = ''
            step.component = 'message'
            step.highlight = 'none'
            delete step.relatedTargets
            continue
          }
          step.also = ''
        }
        if (match?.anchors && !changed && !match.preview && !step.routeKey && !step.returnLink &&
            key(step.target) === key(match.label)) {
          const anchors = [...match.anchors.values()]
          if (anchors.length === 1) step.anchor = anchors[0]
          else {
            const choice = contextual(step, anchors.map(anchor => ({anchor})))
            if (choice) step.anchor = { ...choice.anchor, distinguish:true }
          }
        }
        if (match?.embedded) step.embedded = match.embedded
        if (match?.columns || match?.embedded) {
          step.event = 'manual'
          step.target = match.label
          step.also = ''
        }
        if (match && !match.sectionControl && sections.get(branch)?.size === 1) {
          step.section = [...sections.get(branch)][0]
        }
        const board = boards.get(branch)
        const boxes = board?.nodes.filter((n) => key(n.label) === key(step.target))
        if (boxes?.length === 1 && match && step.event === 'manual') {
          step.board = { hash: board.hash, box: boxes[0].box }
        }
        if (match && step.event === 'manual' && step.visual === 'flow') {
          step.connections = connections(step.target, diagrams.get(branch))
        }
        const explainCopy = match?.simplified && !match.preview && !explainedCopy
        // Planning evidence and the currently rendered DOM can disagree.
        // Keep that state out of the explanation. The overlay reports a
        // missing or ambiguous target only while it actually cannot find it.
        if (!match) {
          step.unverified = true
          if (/подтвержден|подтверждён|проверено|точно (?:видн|есть)|я (?:проверил|наш[её]л)/i.test(step.why || ''))
            step.why = ''
        }
        const caption = step.target?.split(' ⟦')[0]
        if (match?.hover && step.event === 'click') {
          step.event = 'hover'
          step.instruction = !caption || /^значок [a-p]{8}$/i.test(caption) ? 'Наведите указатель на выделенный значок' :
            'Наведите указатель на «' + caption + '»'
        }
        if (match?.scroll && step.event !== 'scroll') {
          step.event = 'scroll'
          step.instruction = !caption || caption === 'Прокрутка страницы' ? 'Прокрутите страницу вниз' :
            'Прокрутите вниз список «' + caption + '»'
        }
        if (match?.destination && step.event === 'click') step.destination = match.destination
        if (match?.heading && !changed && step.event === 'click' && !match.preview && !match.replay &&
            (step.check || [...match.children.values()].some(n => n.columns))) {
          step.checkHeading = true
          step.check = match.label
        }
        if (match?.arrowDown && step.event !== 'arrowDown') {
          step.event = 'arrowDown'
          step.instruction = 'Перейдите к ' + (caption ? '«' + caption + '»' : 'списку') + ' клавишей Tab и нажмите стрелку вниз'
        }
        if (match?.filter && step !== result.steps.at(-1)) {
          step.event = 'manual'
          step.instruction = 'Введите «' + match.filter + '» в поле поиска'
          step.why = 'Когда появятся результаты, нажмите «Далее». Отправлять форму не нужно.'
          branch = match.children
        } else if (['click','hover','scroll','arrowDown'].includes(step.event)) {
          let previous = parent.get(branch)
          while (previous && !sections.get(previous)?.has(step.target)) previous = parent.get(previous)
          branch = match?.sectionControl && previous ? previous : match?.children
        }
        // Keep practical limitations visible even if the filter or gesture
        // above changed the instruction. The method lives in the disclosure.
        if (match?.preview) {
          step.menuCheck = 'preview'
          if (!/открытие не проверено|не удалось проверить, открывается/i.test(step.why || ''))
            step.why = ['Не удалось проверить, открывается ли этот пункт.', step.why].filter(Boolean).join(' ')
        } else if (explainCopy) {
          explainedCopy = true
          step.menuCheck = 'simplified'
          step.why = ['В вашем меню пункты могут отличаться.', step.why].filter(Boolean).join(' ')
        } else if (match?.replay) step.menuCheck = 'replay'
      }
      if (redundant.size) result.steps = result.steps.filter((_, i) => !redundant.has(i))
      if (beforeStep.size) result.steps = result.steps.flatMap(step => beforeStep.has(step) ? [beforeStep.get(step), step] : [step])
      if (guides.some(g => g && g !== pages.get(0))) result.guides = guides
      // Also check text inserted by route recovery (missing tabs,
      // preview-only menus and unverified returns). Even a terminal
      // slide needs evidence when the browser offered no live handles.
      if (tour && (unsupported(result.title, root) ||
          result.steps?.some(s => s.unverified || unsupported(s.instruction) || unsupported(s.why)) ||
          !result.steps?.some(s => s.target || s.also))) missingTransition = true
      const topics = nextTopics(result, tour)
      if (topics.length) result.nextTopics = topics
      else delete result.nextTopics
      // A later page of controls cannot complete a partial graph. Keep this
      // qualification even if the generated answer omits it.
      if (partialFlow) {
        const warn = text => /только часть процесса|видна часть (схемы|процесса)/i.test(text || '')
          ? text : ['Вижу только часть процесса.', text].filter(Boolean).join(' ')
        if (result.steps?.length) result.steps[0].why = warn(result.steps[0].why)
        else if (result.text) result.text = warn(result.text)
      }
      return result
    },
  }
}
;(() => {
  if (location.protocol !== 'chrome-extension:') return
  document.body.classList.add('panel')
  const heading = document.getElementById?.('accountTitle')
  if (heading) heading.textContent = 'Открываю Хостес…'
  const send = (message) => chrome.runtime.sendMessage(message)
  const panel = (window.hostessPanel = {
    async self() {
      const profile = await send({ kind: 'connect' })
      const notice = document.getElementById('updateWorker')
      panel.stale = profile?.computerProtocol !== 27 ||
        chrome.runtime.getManifest().permissions.includes('declarativeNetRequest')
      if (notice) {
        notice.hidden = !panel.stale
        document.getElementById('reloadWorker').onclick = () => chrome.runtime.reload()
      }
      return profile
    },
    local: (path, data) => send({ kind: 'local', path, data }),
    permitted: HostessAccess.listed,
    complete: HostessAccess.complete,
    grant: HostessAccess.grant,
    revoke: HostessAccess.revoke,
    access: HostessAccess.site,
    requestSite: (site) => chrome.permissions.request(site),
    async current() {
      const [t] = await chrome.tabs.query({ active: true, currentWindow: true })
      return t?.id
    },
    setup: () => chrome.runtime.openOptionsPage(),
    async siteAccess(tab) {
      const box = document.getElementById('siteSettings')
      const access = await HostessAccess.site(tab)
      if (!access || access.shared || access.required) {
        box.hidden = true
        return
      }
      const { site, granted } = access
      const notice = document.getElementById('siteNotice')
      const button = document.getElementById('siteGrant')
      document.getElementById('siteHost').textContent = tab.host
      button.setAttribute('aria-checked', granted)
      button.onclick = async () => {
        if (button.ariaBusy === 'true') return
        button.ariaBusy = 'true'
        notice.textContent = ''
        try {
          const ok = await (granted ? chrome.permissions.remove(site) : chrome.permissions.request(site))
          if (!ok) notice.textContent = 'Доступ к сайту не изменился.'
          await panel.siteAccess(tab)
        } catch {
          notice.textContent = 'Проверьте разрешения в браузере.'
        } finally {
          button.ariaBusy = 'false'
        }
      }
      box.hidden = false
    },
  })
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const timedOut = () => ({ error: 'Вкладка не ответила вовремя.', reason: 'timeout' })
  function observe(port, selected, command, signal, remaining) {
    return new Promise((resolve) => {
      const failed = () => {
        // Chrome reports a missing receiver via lastError only in this callback.
        void chrome.runtime.lastError
        done({ error: 'Связь с расширением прервалась.', reason: 'disconnected' })
      }
      const timer = setTimeout(() => done(timedOut()), remaining)
      function done(value) {
        clearTimeout(timer)
        port.onMessage.removeListener(done)
        port.onDisconnect.removeListener(failed)
        signal?.removeEventListener('abort', failed)
        resolve(value)
      }
      port.onMessage.addListener(done)
      port.onDisconnect.addListener(failed)
      signal?.addEventListener('abort', failed, { once: true })
      try { port.postMessage({ selected, command }) } catch { failed() }
    })
  }
  async function observeMessage(message, signal, remaining) {
    let timer, interrupt
    try {
      return await Promise.race([
        send(message).catch(() => null),
        new Promise(resolve => {
          interrupt = () => resolve(timedOut())
          timer = setTimeout(interrupt, remaining)
          signal?.addEventListener('abort', interrupt, { once: true })
        }),
      ]) ?? { reason: 'disconnected', error: 'Заново откройте панель Хостес.' }
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', interrupt)
    }
  }
  window.__TAURI__ = {
    core: {
      async invoke(cmd, args) {
        if (cmd === 'plan') {
          if (panel.stale) throw Error('Перезагрузите расширение, чтобы подключить модуль Codex.')
          const evidence = HostessEvidence()
          // The native host advertises support on each command. Older hosts
          // would otherwise count the image against their limit for text.
          const tour = ['quick', 'guided', 'deep', 'custom'].includes(args.request.depth) ||
            /(?:^|[^\p{L}])(?:тур(?:а|у|ом)?(?=$|[^\p{L}])|экскурси|обзор|онборд|по шагам|пошаг|разбор|проведи|tour\b|overview\b|walkthrough\b|step[ -]by[ -]step)/iu.test(args.request.goal)
          const { id, timeoutSeconds = 155 } = await broker('lesson', { ...args.request, computer: !!args.target && !panel.stale })
          let after = 0
          let port, session
          const close = () => {
            port?.disconnect()
            if (session) send({ kind: 'computer', session, end: true }).catch(() => {})
            port = session = null
          }
          let cancelled = false
          const cancel = () => {
            if (cancelled) return
            cancelled = true
            close()
            broker('cancel', { id }).catch(() => {})
          }
          if (args.signal?.aborted) {
            cancel()
            args.signal.throwIfAborted()
          }
          args.signal?.addEventListener('abort', cancel, { once: true })
          const deadline = Date.now() + (timeoutSeconds + 35) * 1000
          // Only the selected document can survive a worker restart. A long
          // search must keep one-time Computer Use handles in worker memory.
          const heartbeat = args.target && setInterval(() => {
            send(session ? { kind: 'computer', session, keep: true } : { kind: 'planning' }).catch(() => {})
          }, 20000)
          window.addEventListener?.('pagehide', cancel, { once: true })
          try {
            while (!cancelled && Date.now() < deadline) {
              await delay(550)
              args.signal?.throwIfAborted()
              if (cancelled) break
              const result = await broker('result', { id, after }, (event) => {
                args.onActivity?.(event)
                after++
              })
              args.signal?.throwIfAborted()
              if (cancelled) break
              if (result.state !== 'waiting') {
                if (!args.target) return result
                const plan = evidence.lesson(result, args.request.goal, tour)
                if (!evidence.needsVerification(plan)) return plan
                // Discard the speculative route and its handles. Give the
                // planner one fresh pass, then stop before any guessed step.
                if (!args.request.verifyRoute)
                  return window.__TAURI__.core.invoke('plan', {
                    ...args, request:{...args.request, verifyRoute:true},
                  })
                return {text:evidence.timeout() ||
                  'Я не нашёл в этой вкладке элементы, по которым можно провести урок.'}
              }
              if (result.computer && args.target) {
                const command = result.computer
                if (command.withPreview) command.withPreview = tour
                // Port retries and the message fallback share the same budget.
                const limit = Date.now() + (command.op === 'open' ? 30800 : 9500)
                const remaining = () => Math.max(0, limit - Date.now())
                let value
                if (!session) {
                  // Only tab 0 is stable across ports. Never replay a click,
                  // a screenshot or a handle issued by the previous session.
                  const root = command.op === 'inspect' && command.tab === 0
                  for (let attempt = 0; attempt < (root ? 2 : 1); attempt++) {
                    try {
                      port ??= chrome.runtime.connect({ name: 'hostess-computer' })
                      value = await observe(port, args.target, command, args.signal, remaining())
                    } catch {
                      value = { reason: 'disconnected', error: 'Не удалось связаться с расширением.' }
                    }
                    args.signal?.throwIfAborted()
                    if (cancelled || value?.reason !== 'disconnected') break
                    port = null
                  }
                  if (cancelled) break
                  if (root && value?.reason === 'disconnected') session = crypto.randomUUID()
                }
                if (session) {
                  value = await observeMessage({ kind: 'computer', session, selected: args.target, command },
                    args.signal, remaining())
                  args.signal?.throwIfAborted()
                }
                if (cancelled) break
                if (value?.reason === 'disconnected' || value?.reason === 'timeout') close()
                evidence.add(command, value)
                // Destination digests bind the local lesson only.
                if (value) {
                  for (const item of value.items || []) {
                    delete item.localFrame
                    delete item.localAnchor
                    delete item.localRoute
                    delete item.localSibling
                    delete item.localNavigation
                  }
                  delete value.destination
                  delete value.board
                  delete value.localPage
                }
                await broker('observation', { id, token: command.token, value })
              }
            }
          } catch (error) {
            const partial = error?.reason === 'planTimeout' && !cancelled && evidence.timeout()
            cancel()
            if (partial) throw Object.assign(Error(partial), { reason: 'partialRoute' })
            throw error
          } finally {
            clearInterval(heartbeat)
            args.signal?.removeEventListener('abort', cancel)
            window.removeEventListener?.('pagehide', cancel)
            close()
          }
          cancel()
          const partial = !args.signal?.aborted && evidence.timeout()
          if (partial) throw Object.assign(Error(partial), { reason: 'partialRoute' })
          throw Error('Codex не успел ответить. Попробуйте ещё раз.')
        }
        if (cmd === 'open_item' && args.kind === 'docs' && /^https:\/\//.test(args.url)) {
          await chrome.tabs.create({ url: args.url })
        }
      },
    },
  }
})()
;(() => {
  const panel = window.hostessPanel
  if (!panel) return
  let rows = [],
    center = 0,
    hasSelection = false,
    drag = null,
    track,
    light,
    pinnedCard,
    onPalette,
    carousel,
    select,
    requestedStep = 0,
    sum = 0,
    last = 0,
    locked = 0
  const mod = (i, n) => ((i % n) + n) % n
  const visibleSpan = () => (rows.length > 3 ? 2 : rows.length > 1 ? 1 : 0)
  const shorten = (t) => t.title.replace(/^\(\d+\)\s+/, '') || t.title
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  function move(by) {
    if (!rows.length || select.disabled || select.matches(':disabled')) return
    const to = mod(center + by, rows.length)
    if (hasSelection && center === to) return
    select.value = String(rows[to].id)
    requestedStep = by
    select.dispatchEvent(new Event('change', { bubbles: true }))
    requestedStep = 0
  }
  // Keep the arc shallow at the edges. Only the sides of the panel clip the icons.
  function orbit(i) {
    const span = visibleSpan()
    const slot = Math.abs(i) > span ? 3 : Math.abs(i)
    const x = slot === 3 ? '50vw + 32px' : [0, 1, 1.81][slot] + ' * var(--step, clamp(70px, 27vw, 118px))'
    const y = Math.min(span, slot) ** 2
    const scale = [1, 0.77, 0.56, 0.42][slot]
    return {
      transform: `translate(-50%, -50%) translate(calc(${Math.sign(i)} * (${x})), calc(${y} * var(--rise, min(3.3vw, 14px)))) scale(${scale})`,
      opacity: slot === 3 ? 0 : 1,
    }
  }
  function travel(tabs, next) {
    const previous = rows[center]
    // Reuse the loaded card and its palette even when slides are disabled.
    if (!previous || next < 0 || previous.id === tabs[next].id) return 0
    if (requestedStep) return requestedStep
    // Tab IDs survive navigation, insertions and title/icon updates. Page tokens do not.
    const from = tabs.findIndex((tab) => tab.id === previous.id)
    const oldIndex = rows.findIndex((tab) => tab.id === tabs[next].id)
    if (from < 0 && oldIndex < 0) return 1
    const count = from < 0 ? rows.length : tabs.length
    let delta = from < 0 ? oldIndex - center : next - from
    if (Math.abs(delta) > count / 2) delta -= Math.sign(delta) * count
    // A long jump scrolls one full set of icons, independent of the total tab count.
    return Math.sign(delta) * Math.min(5, Math.abs(delta))
  }
  function slide(button, from, to) {
    let start = orbit(from)
    const motion = button.motion
    if (motion) {
      // On reversal, retrace just the distance already travelled.
      const progress = motion.effect.getComputedTiming().progress ?? 1
      const style = getComputedStyle(button)
      start = { transform: style.transform, opacity: style.opacity }
      from = button.start + (from - button.start) * progress
      motion.onfinish = null
      motion.cancel()
    }
    const frames = [start]
    const direction = Math.sign(to - from)
    const first = direction > 0 ? Math.floor(from) + 1 : Math.ceil(from) - 1
    for (let i = first; (to - i) * direction > 0; i += direction)
      frames.push({ ...orbit(i), offset: (i - from) / (to - from) })
    frames.push(orbit(to))
    button.start = from
    button.motion = button.animate(frames, {
      duration: Math.min(295, 265 + 10 * (frames.length - 2)),
      easing: 'cubic-bezier(.25,.69,.28,1)',
      fill: 'backwards',
    })
    button.motion.onfinish = () => {
      button.motion = null
      if (button.inert) button.remove()
      light?.update()
    }
  }
  const unavailableIcons = new Set()
  const vectors = new Map()
  async function imageData(src) {
    if (src.startsWith('data:image/svg+xml')) return src
    const r = await fetch(src, {
      credentials: 'omit',
      mode: 'cors',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      cache: 'force-cache',
      signal: AbortSignal.timeout(2500),
    })
    if (!r.ok || !/^image\/svg\+xml(?:;|$)/i.test(r.headers.get('Content-Type') || ''))
      throw Error('No SVG')
    const stream = r.body.getReader()
    const pieces = []
    let size = 0
    while (true) {
      const { value, done } = await stream.read()
      if (done) break
      size += value.byteLength
      if (size > 96000) {
        await stream.cancel()
        throw Error('Large icon')
      }
      pieces.push(value)
    }
    const blob = new Blob(pieces, { type: 'image/svg+xml' })
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result)
      reader.onerror = reject
      reader.readAsDataURL(blob)
    })
  }
  function drawIcon(b, t) {
    const old = b.iconTab
    if (old && old.host === t.host && old.icon === t.icon && old.vector === t.vector) return
    b.iconTab = t
    b.classList.remove('letter')
    const tint = (img) => {
      if (b.parentElement === track) light?.tint(b, img)
      // The full-size SVG can finish loading after the user picked the tab.
      if (b === pinnedCard) onPalette?.(b.palette)
    }
    tint(null)
    const letter = () => {
      if (b.iconTab !== t) return
      b.textContent = t.host
        .replace(/^www\./, '')
        .charAt(0)
        .toUpperCase()
      b.classList.add('letter')
    }
    function raster() {
      if (!/^data:image\/png;base64,/.test(t.icon)) {
        letter()
        return
      }
      const img = document.createElement('img')
      img.alt = ''
      img.draggable = false
      img.className = 'raster'
      img.onerror = () => {
        if (img.parentNode === b) letter()
      }
      img.onload = () => {
        if (b.iconTab !== t || img.parentNode !== b) return
        const size = Math.min(32, img.naturalWidth, img.naturalHeight)
        img.style.width = size + 'px'
        img.style.height = size + 'px'
        tint(img)
      }
      img.src = t.icon
      b.replaceChildren(img)
    }
    raster()
    if (t.vector && !unavailableIcons.has(t.vector)) {
      const img = new Image()
      img.className = 'vector'
      img.alt = ''
      img.referrerPolicy = 'no-referrer'
      img.crossOrigin = 'anonymous'
      img.draggable = false
      img.onload = () => {
        if (b.iconTab !== t || !img.naturalWidth || !img.naturalHeight) return
        b.classList.remove('letter')
        b.replaceChildren(img)
        tint(img)
      }
      // Only the original SVG reported by the browser, with no site credentials.
      img.onerror = () => {
        if (unavailableIcons.size > 100) unavailableIcons.clear()
        unavailableIcons.add(t.vector)
      }
      if (!vectors.has(t.vector)) {
        if (vectors.size >= 48) vectors.delete(vectors.keys().next().value)
        vectors.set(t.vector, imageData(t.vector))
      }
      vectors.get(t.vector).then((data) => {
        img.src = data
      }, img.onerror)
    }
  }
  function makeButton() {
    const b = document.createElement('button')
    b.className = 'orbitItem'
    b.type = 'button'
    b.tabIndex = -1
    b.onclick = () => {
      const i = Number(b.dataset.distance)
      if (select.matches(':disabled')) return
      if (i || !hasSelection) move(i)
      panel.choose(b)
    }
    track.append(b)
    return b
  }
  function paint(offset) {
    const n = rows.length
    if (!n) return track.replaceChildren()
    const previous = new Map()
    const span = visibleSpan()
    for (const b of [...track.children]) {
      const from = Number(b.dataset.distance)
      if (!b.inert) previous.set(from, b)
      else if (reduced.matches) b.remove()
      else if (offset) {
        // An icon leaving the panel can come back before its exit has finished.
        const to = from - offset
        if (Math.abs(to) <= span && rows[mod(center + to, n)].id === b.iconTab.id) previous.set(from, b)
        else b.dataset.distance = to
      }
    }
    for (let i = -span; i <= span; i++) {
      const t = rows[mod(center + i, n)]
      const from = i + offset
      // Keep moving buttons mounted when a background tab updates its metadata.
      let b = previous.get(from)
      if (b?.iconTab.id === t.id) previous.delete(from)
      else b = makeButton()
      b.inert = false
      b.dataset.distance = i
      b.title = t.title + ' · ' + t.host
      b.setAttribute('aria-label', b.title)
      b.setAttribute('aria-current', String(i === 0 && hasSelection))
      drawIcon(b, t)
      if (offset && !reduced.matches) slide(b, from, i)
      else if (reduced.matches && b.motion) {
        b.motion.cancel()
        b.motion = null
      }
      Object.assign(b.style, orbit(i), { zIndex: 3 - Math.abs(i) })
    }
    for (const [from, b] of previous) {
      if (!offset) {
        b.remove()
        continue
      }
      b.inert = true
      b.removeAttribute('aria-current')
      const to = from - offset
      const end = Math.abs(to) > span ? to : -Math.sign(offset) * (span + 1)
      b.dataset.distance = end
      slide(b, from, end)
      Object.assign(b.style, orbit(end))
    }
  }
  panel.drawTabs = (tabs, chosen) => {
    if (!track) return
    const n = tabs.length
    carousel.hidden = !n
    const next = chosen ? tabs.findIndex((t) => t.id === chosen.id) : -1
    const offset = travel(tabs, next)
    // A loading or restricted tab may temporarily be absent from the list.
    // Keep the carousel in place until the new selection is known.
    hasSelection = next >= 0
    center = hasSelection
      ? next
      : Math.max(
          0,
          tabs.findIndex((t) => t.id === rows[center]?.id),
        )
    rows = tabs
    paint(offset)
    light?.update()
    const title = carousel.querySelector('.orbitTitle')
    const caption = chosen ? shorten(chosen) : 'Выберите вкладку'
    if (title.textContent !== caption) title.textContent = caption
    title.title = chosen?.title || ''
    for (const b of carousel.querySelectorAll('.orbitArrow')) b.hidden = n < 2
    if (offset && !reduced.matches)
      title.animate(
        [
          { opacity: 0.3, transform: 'translateX(' + Math.sign(offset) * 10 + 'px)' },
          { opacity: 1, transform: 'none' },
        ],
        { duration: 220, easing: 'ease-out' },
      )
  }
  panel.pin = (tab, applyPalette) => {
    pinnedCard = tab && track.querySelector('[aria-current=true]')
    onPalette = applyPalette
    onPalette?.(pinnedCard?.palette)
    const context = document.getElementById('chatContext')
    context.hidden = !tab
    document.body.classList.toggle('pinned', !!tab)
    carousel.inert = !!tab
    const icon = document.getElementById('contextIcon')
    if (tab) drawIcon(icon, tab)
    else {
      icon.iconTab = null
      icon.replaceChildren()
    }
    document.getElementById('contextTitle').textContent = tab ? shorten(tab) : ''
    context.title = tab ? tab.title + ' · ' + tab.host : ''
  }
  panel.mount = (choose) => {
    panel.choose = choose
    select = document.getElementById('tab')
    carousel = document.createElement('section')
    carousel.id = 'carousel'
    carousel.tabIndex = 0
    carousel.hidden = true
    carousel.setAttribute('aria-label', 'Вкладки. Прокрутите или нажмите стрелки для выбора.')
    carousel.setAttribute('aria-roledescription', 'Карусель')
    const arrow =
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"><path d="m14.5 6-6 6 6 6"/></svg>'
    carousel.innerHTML =
      '<div class="orbitTrack"></div><div class="orbitCaption"><button type="button" aria-label="Предыдущая вкладка" class="orbitArrow">' +
      arrow +
      '</button><div aria-live="polite" aria-atomic="true"><div class="orbitTitle" dir="auto"></div></div><button type="button" aria-label="Следующая вкладка" class="orbitArrow">' +
      arrow +
      '</button></div>'
    track = carousel.querySelector('.orbitTrack')
    // A previous stylesheet may still be cached during an unpacked extension reload.
    // This layout computes translation from the row itself, without a circle-center offset.
    track.style.setProperty('--radius', '0px')
    select.after(carousel)
    light = window.installTabLight?.(track, reduced)
    reduced.addEventListener('change', () => {
      if (reduced.matches) {
        for (const animation of carousel.getAnimations({ subtree: true })) animation.finish()
      }
    })
    carousel.querySelectorAll('.orbitArrow').forEach((b, i) => (b.onclick = () => move(i ? 1 : -1)))
    carousel.onkeydown = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (e.key === 'Enter' && e.target === carousel && hasSelection) {
        e.preventDefault()
        choose(track.querySelector('[aria-current=true]'))
      }
      if (['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'].includes(e.key)) {
        e.preventDefault()
        move(e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 1)
      }
    }
    carousel.addEventListener(
      'wheel',
      (e) => {
        if (e.ctrlKey || e.metaKey || rows.length < 2) return
        e.preventDefault()
        const ms = performance.now(),
          delta =
            (Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX) * (e.deltaMode ? 32 : 1)
        if (ms - last > 140 || Math.sign(delta) !== Math.sign(sum)) sum = 0
        last = ms
        if (ms < locked) return
        sum += delta
        if (Math.abs(sum) >= 30) {
          move(Math.sign(sum))
          sum = 0
          locked = ms + 245
        }
      },
      { passive: false },
    )
    track.onpointerdown = (e) => {
      if (e.button === 0) drag = { x: e.clientX, y: e.clientY }
    }
    track.onpointercancel = () => (drag = null)
    track.onpointerup = (e) => {
      if (!drag) return
      const dx = drag.x - e.clientX,
        dy = drag.y - e.clientY
      drag = null
      if (Math.max(Math.abs(dx), Math.abs(dy)) > 26) {
        track.addEventListener(
          'click',
          (evt) => {
            evt.preventDefault()
            evt.stopPropagation()
          },
          { capture: true, once: true, signal: AbortSignal.timeout(120) },
        )
        move(Math.sign(Math.abs(dx) > Math.abs(dy) ? dx : dy))
      }
    }
  }
})()
