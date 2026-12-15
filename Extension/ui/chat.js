// A turn owns its tool IDs. Later polls update the same rows, even when
// another tool or a public message has already appeared in the meantime.
;(() => {
  const paths = {
    illustrate: 'M4 4h16v16H4zM4 16l5-5 4 4 3-3 4 4M15 8a1 1 0 1 1 2 0 1 1 0 1 1-2 0',
    search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
    open: 'M12 6C9 4 6 3 2 4v15c4-1 7 0 10 2 3-2 6-3 10-2V4c-4-1-7 0-10 2Zm0 0v15',
    find: 'M12 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v4M7 8h8M7 12h3m10 4a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Zm-1 2.5 3 3',
    tabs: 'M7 5V4a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2h-1M4 7h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2Zm-2 5h15',
    computer: 'M9 17H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v8M6 21h4m2-11 10 5-4 1 3 5-3 1-3-5-2 3Z',
    screenshot: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm-2 13 6-6 5 5 3-3 4 4M17 9a1 1 0 1 1-2 0 1 1 0 1 1 2 0Z',
    step: 'M3 6l2 2 4-5M3 16l2 2 4-5M12 6h9m-9 10h9',
    arrow: 'm6 9 6 6 6-6',
    running: 'M21 12a9 9 0 1 1-9-9',
    failed: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0ZM12 7v6m0 4v.1',
    retry: 'M3 10a9 9 0 1 1 2 8M3 4v6h6',
  }
  const tools = {
    illustrate: ['visuals', 'Рисую схемы', 'Схемы урока'],
    search: ['docs', 'Ищу в справке', 'Поиск в справке'],
    open: ['docs', 'Открываю страницу', 'Открытие страницы'],
    find: ['docs', 'Ищу на странице', 'Поиск на странице'],
    tabs: ['screen', 'Проверяю вкладки', 'Просмотр вкладок'],
    computer: ['screen', 'Проверяю интерфейс', 'Computer Use'],
    screenshot: ['screen', 'Изучаю снимок', 'Просмотр снимка'],
    step: ['lesson', '', ''],
  }
  const depths = [
    { depth: 'quick', label: 'Быстрый обзор', hint: 'Что здесь есть и с чего начать' },
    { depth: 'guided', label: 'Подробный обзор', hint: 'Основной сценарий шаг за шагом' },
    { depth: 'deep', label: 'Полный разбор', hint: 'Все функции по теме, связи и нюансы' },
  ]
  // Answer common open-ended requests locally. The planner handles less
  // obvious phrasing and mixed requests in context.
  function needsDepth(goal) {
    const s = goal.toLowerCase().trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '')
      .replace(/^(?:пожалуйста,? |давай |можешь |хочу )+/, '')
    if (s.length > 100 || /\d|[,;:]|[.!?] |\b(?:quick|deep|detailed|full|short)\b/.test(s)) return false
    const scope = /(?:^| )(?:крат|быстр|вкратце|корот|мини|общи|подроб|деталь|углуб|глуб|полн|супер|максималь|поверхност|основн|базов|сжат|пошаг|практич|самое|вс[еёюяих]|по шагам|на примере|в двух словах|за |шаг[ао]|минут|только|начн|продолж)/
    const task = / (?:что|где|зачем|как|почему|найти|открыть|сначала|а потом|и|без) /
    if (scope.test(s) || task.test(s)) return false
    return /^(?:познакомь(?:те)? (?:меня |нас )?с |познакомиться с |погрузи(?:те)? (?:меня |нас )?в )/.test(s)
      || /^(?:(?:проведи|сделай|покажи|устрой)(?:те)? )?(?:мне |нам )?(?:экскурси[яю]|онборд(?:инг)?|тур|обзор)(?: |$)/.test(s)
      || /^(?:покажи|объясни)(?:те)? (?:мне )?(?:этот )?(?:интерфейс|сервис|приложение|функционал|раздел)(?: |$)/.test(s)
      || /^проведи(?:те)? (?:меня |нас )?по (?:сервису|приложению|разделу|сайту|интерфейсу)(?: |$)/.test(s)
      || /^(?:give me a |show me a )?(?:tour|walkthrough|overview)(?: |$)/.test(s)
  }
  const reasons = {
    access: 'браузер не дал доступ к сайту',
    changed: 'вкладка или элемент изменились',
    expiredTarget: 'команда для элемента уже использована или устарела',
    wrongView: 'элемент найден на другом экране',
    image: 'снимок выбранной вкладки недоступен',
    unchanged: 'изменения на странице не видны',
    timeout: 'вкладка не ответила вовремя',
    disconnected: 'связь с расширением прервалась',
    browser: 'браузер не выполнил проверку',
    browserUnavailable: 'не найдены компоненты для запуска отдельного браузера',
    browserLaunch: 'не удалось запустить отдельный Chromium',
    unavailable: 'не удалось получить данные страницы',
  }
  function node(tag, cls, text) {
    const el = document.createElement(tag)
    el.className = cls
    if (text) el.textContent = text
    return el
  }
  function icon(name) {
    const ns = 'http://www.w3.org/2000/svg'
    const svg = document.createElementNS(ns, 'svg')
    const path = document.createElementNS(ns, 'path')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('aria-hidden', 'true')
    svg.setAttribute('class', 'activity-icon icon-' + name)
    path.setAttribute('d', paths[name])
    svg.append(path)
    return svg
  }
  function errorText(row, text) {
    const clip = node('span', 'chat-error-text')
    const line = node('span', '', text)
    clip.append(line)
    let motion
    function stop() {
      motion?.cancel()
      motion = null
      clip.classList.remove('scrolling')
      clip.scrollLeft = 0
    }
    function run() {
      if (motion || clip.scrollWidth <= clip.clientWidth) return
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
        clip.title = text
        return
      }
      clip.classList.add('scrolling')
      const distance = line.offsetWidth - clip.clientWidth
      const duration = distance / 42 * 1000 + 1800
      motion = line.animate([
        { transform: 'translateX(0)' },
        { transform: 'translateX(0)', offset: 600 / duration },
        { transform: 'translateX(-' + distance + 'px)', offset: 1 - 1200 / duration },
        { transform: 'translateX(-' + distance + 'px)' },
      ], { duration, iterations: Infinity, direction: 'alternate', easing: 'linear' })
    }
    row.onmouseenter = run
    row.onmouseleave = stop
    clip.tabIndex = 0
    clip.onfocus = () => { if (clip.matches(':focus-visible')) run() }
    clip.onblur = stop
    return clip
  }
  function group(family) {
    const box = node('details', 'activity')
    const summary = node('summary', 'activity-summary')
    const list = node('ol', 'activity-list')
    const calls = []
    box.dataset.family = family
    box.append(summary, list)
    function update() {
      const active = calls.find((c) => c.state === 'running')
      const failed = calls.some((c) => c.state === 'failed')
      const access = failed && calls.every((c) => c.state !== 'failed' || c.reason === 'access')
      const interrupted = calls.some((c) => c.state === 'interrupted')
      const name = active ? tools[active.kind][1] + '…'
        : family === 'lesson' ? calls.at(-1).detail
        : family === 'screen' ? 'Проверка интерфейса'
        : calls.length === 1 ? tools[calls[0].kind][2] : 'Поиск и чтение справки'
      const glyph = active ? 'running' : failed ? 'failed'
        : family === 'screen' ? 'computer' : calls[0].kind
      summary.replaceChildren(icon(glyph), node('span', 'activity-name', name))
      if (calls.length > 1 && family !== 'lesson')
        summary.append(node('span', 'activity-count', '· ' + calls.length))
      if (!active && (failed || interrupted))
        summary.append(node('span', 'activity-warning', access ? 'Нет доступа' : failed ? 'Ошибка' : 'Прервано'))
      summary.append(icon('arrow'))
    }
    function add() {
      const li = node('li', 'activity-row')
      li.title = new Date().toLocaleTimeString('ru-RU')
      list.append(li)
      const call = {
        set({ kind, state, detail, reason }) {
          Object.assign(call, { kind, state, detail, reason })
          li.dataset.state = state
          const label = state === 'running' ? tools[kind][1] + '…' : tools[kind][2]
          const line = node('span', 'activity-description', label)
          if (detail) line.append(node('bdi', 'activity-detail', (label ? ' · ' : '') + detail))
          if (state === 'failed') line.append(' — ' + (Object.hasOwn(reasons, reason) ? reasons[reason] : 'не удалось'))
          if (state === 'interrupted') line.append(' — прервано')
          li.replaceChildren(icon(state === 'done' || state === 'interrupted' ? kind : state), line)
          update()
        },
      }
      calls.push(call)
      return call
    }
    return { box, add, family }
  }
  // Animate the native placeholder only. The draft, caret and field label stay untouched.
  function installHints(field, send, settings) {
    const phrases = ['Покажу, куда нажать...', 'Найду ответ в справке...', 'Объясню по шагам...']
    const reduced = matchMedia('(prefers-reduced-motion: reduce)')
    let index = 0, length = 0, timer
    function type() {
      const phrase = phrases[index]
      field.placeholder = phrase.slice(0, ++length)
      const complete = length === phrase.length
      const delay = complete ? 1700 : length >= phrase.length - 3 ? 230 : 55
      if (complete) {
        index = (index + 1) % phrases.length
        length = 0
      }
      timer = setTimeout(type, delay)
    }
    function sync() {
      if (!document.hidden && !reduced.matches && !field.value && !field.hidden && !send.disabled && !settings.open) {
        if (!timer) type()
        return
      }
      clearTimeout(timer)
      timer = index = length = 0
      field.placeholder = phrases[0]
    }
    const observer = new MutationObserver(sync)
    observer.observe(send, { attributeFilter: ['disabled'] })
    observer.observe(field, { attributeFilter: ['hidden'] })
    observer.observe(settings, { attributeFilter: ['open'] })
    field.addEventListener('input', sync)
    reduced.addEventListener('change', sync)
    document.addEventListener('visibilitychange', sync)
    sync()
  }
  window.HostessChat = function (log) {
    const nearEnd = () => log.scrollHeight - log.scrollTop - log.clientHeight < 36
    function change(fn, follow = nearEnd()) {
      fn()
      if (follow) log.scrollTop = log.scrollHeight
    }
    function message(text, kind = 'assistant') {
      const p = node('p', kind, text)
      p.dir = 'auto'
      change(() => log.append(p), kind === 'user' || nearEnd())
      return p
    }
    function clearChoices(keepQuestion = false) {
      const group = log.querySelector('.chat-choices')
      if (!group) return
      if (keepQuestion) group.before(group.firstElementChild)
      group.remove()
    }
    function choices(kind, title, options, choose) {
      clearChoices()
      const group = node('section', 'chat-choices')
      group.dataset.choices = kind
      group.setAttribute('aria-label', title)
      group.append(node('p', 'assistant question', title))
      const list = node('div', 'choice-list')
      for (const option of options) {
        const button = node('button', 'chat-choice')
        button.type = 'button'
        const copy = node('span', 'choice-copy')
        copy.append(node('bdi', 'choice-label', option.label), node('span', 'choice-hint', option.hint))
        button.append(copy, icon('arrow'))
        button.onclick = () => {
          if (group.isConnected) choose(option)
        }
        list.append(button)
      }
      group.append(list)
      change(() => log.append(group))
    }
    function begin(text, resume = false) {
      clearChoices(true)
      if (log.querySelector('.intro')) log.replaceChildren()
      log.querySelector('.chat-retry')?.remove()
      if (!resume) message(text, 'user')
      const pending = node('div', 'chat-status')
      const label = node('span', '', 'Проверяю вкладку…')
      pending.append(icon('running'), label)
      change(() => log.append(pending))
      const calls = new Map()
      const messages = new Set()
      let current
      function feed(event) {
        if (!pending.isConnected || !event) return
        const { id, kind, state, detail, reason } = event
        if (typeof id !== 'string' || !id || typeof kind !== 'string') return
        if (kind === 'message' && state === 'done' && typeof detail === 'string') {
          if (!detail.trim() || messages.has(id)) return
          messages.add(id)
          current = null
          change(() => pending.before(node('p', 'assistant', detail)))
          return
        }
        if (!Object.hasOwn(tools, kind) || kind === 'step' || !['running', 'done', 'failed'].includes(state)) return
        const prior = calls.get(id)
        if (prior && (prior.state !== 'running' || tools[prior.kind][0] !== tools[kind][0])) return
        change(() => {
          let call = calls.get(id)
          if (!call) {
            const family = tools[kind][0]
            if (current?.family !== family) {
              current = group(family)
              pending.before(current.box)
            }
            call = current.add()
            calls.set(id, call)
          }
          const screen = ['Снимок элементов', 'Расположение элементов'].includes(event.screen) ? event.screen : ''
          call.set({ kind, state, reason, detail: [typeof detail === 'string' ? detail : '', screen].filter(Boolean).join(' · ') })
          pending.hidden = [...calls.values()].some((c) => c.state === 'running')
        })
      }
      function finish() {
        if (!pending.isConnected) return
        change(() => {
          pending.remove()
          for (const c of calls.values())
            if (c.state === 'running') c.set({ ...c, state: 'interrupted' })
        })
      }
      return {
        feed, finish,
        status(text) { label.textContent = text },
        recording(text, mute) {
          label.textContent = text
          pending.hidden = false
          if (pending.querySelector('button')) return
          const button = node('button', 'chat-retry', 'Выключить звук')
          button.type = 'button'
          button.onclick = mute
          change(() => pending.append(button))
        },
        fail(text, retry, wrap = false) {
          finish()
          const row = node('div', 'chat-failure')
          const button = node('button', 'chat-retry')
          button.type = 'button'
          button.append(icon('retry'), 'Повторить')
          button.onclick = retry
          const label = wrap ? node('span', 'chat-error-text wrap', text) : errorText(row, text)
          row.append(icon('failed'), label, button)
          change(() => log.append(row))
        },
      }
    }
    function lessonHistory() {
      const history = group('lesson')
      return (detail) => change(() => {
        if (!history.box.isConnected) log.append(history.box)
        history.add().set({ kind: 'step', state: 'done', detail })
      })
    }
    return { message, begin, lessonHistory, change, installHints, needsDepth, depths, choices, clearChoices }
  }
})()
