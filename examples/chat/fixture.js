// Only injected by examples/chat.mjs. Use the normal submit, chat, lesson,
// tab and theme handlers. All data, including browser events, stays in memory.
;(() => {
  document.body.classList.add('panel')
  if (!localStorage.getItem('hostess-theme')) document.querySelector('[data-mode="dark"]').click()
  const params = new URLSearchParams(location.search)
  const scenario = params.get('case')
  const state = (text, running = false) => parent.demoState?.(text, running)
  const glyph = (...paths) => 'data:image/svg+xml,' + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 44 44" fill="none" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round">' +
    paths.map(([color, d]) => '<path stroke="' + color + '" d="' + d + '"/>').join('') + '</svg>')
  const pages = [
    ['Flows | Kestra', 'kestra.io', glyph(['#9470fc', 'M9 10v24m25-24L20 22l14 12M15 17l6-7m-6 17 6 7'])],
    ['Документация', 'docs.example.org', glyph(
      ['#3483fa', 'M22 12Q15 6 5 9v24q9-3 17 2V12'],
      ['#18bccf', 'M22 12q7-6 17-3v24q-9-3-17 2'])],
    ['Календарь', 'calendar.example.org', glyph(
      ['#ffb12b', 'M8 17v20h14'], ['#19b779', 'M36 17v20H22'],
      ['#377dff', 'M18 24h7l-5 8M15 6v7M29 6v7'], ['#fa524e', 'M8 10h28v7H8z'])],
    ['Заметки', 'notes.example.org', glyph(
      ['#faab2e', 'M9 7h26v30H9z'], ['#f36e41', 'M9 15h26'], ['#cd52a4', 'M15 22h14M15 29h8'])],
    ['Проекты', 'projects.example.org', glyph(['#30b89c', 'M6 10h12l4 5h16v20H6zM7 20h31'])],
  ].map(([title, host, vector], id) => ({ title, host, vector, id: id + 1, page: 'page-' + id, window: 1, position: id + 1 }))
  if (scenario === 'learning') Object.assign(pages[0], {title:'Traces | Маяк', host:'mayak.example.org'})
  const ignore = { addListener() {} }
  let progress
  let reads = 0
  let step = 0
  let total = 0
  let attempt = 0
  const extension = {
    runtime: { id: 'sim', onMessage: { addListener(cb) { progress = cb } } },
    storage: { onChanged: ignore }, permissions: { onAdded: ignore, onRemoved: ignore },
    tabs: {
      onActivated: ignore, onUpdated: ignore, onRemoved: ignore, onMoved: ignore,
      async sendMessage(tab, { action, run }) {
        if (scenario === 'learning' && action === 'exit') {
          clearTimeout(timer)
          advance?.()
          studyRun++
        }
        if (action === 'next') step = step === total ? 0 : step + 1
        if (action === 'back') step = Math.max(0, step - 1)
        const status = action === 'exit' ? 'close' : step === total ? 'done' : 'step'
        progress({ kind: 'progress', run, index: step, status }, { tab: { id: tab }, frameId: 0, id: 'sim' })
        if (action === 'exit') state('Урок закрыт. История осталась в чате.')
        else if (step === total) state('Можно повторить урок или закрыть его.')
        return true
      },
    },
  }
  let permitted = true
  window.hostessPanel = {
    extension,
    self: async () => ({ device: 'local', name: 'Демо' }),
    current: async () => 1,
    setup: () => state('В демо используются только учебные вкладки.'),
    permitted: async () => permitted,
    grant: async () => (permitted = true),
    revoke: async () => { permitted = false },
    local: async (path, data) => {
      if (path === 'present') {
        step = 0
        total = data.lesson.steps.length
        if (scenario === 'learning') {
          const run = 'study-' + ++studyRun
          showStudy(data.lesson.steps, run)
          return { started:true, run }
        }
        return { started: scenario !== 'access', run: 'demo' }
      }
      if (scenario === 'stale' && ++reads === 2) {
        state('Чтобы выбрать вкладку заново, нажмите «+».')
        return { permission: true, tabs: [] }
      }
      return { permission: permitted, tabs: permitted ? pages : pages.slice(0, 1) }
    },
  }

  let timer, advance, studyRun = 0
  // The demo has no page overlay. Simulate the page's progression in the
  // playback caption and deliver the normal progress messages to the chat.
  async function showStudy(steps, run) {
    for (const [i,s] of steps.entries()) {
      const tick = wait()
      state('Шаг ' + (i + 1) + ' из ' + steps.length + '. ' + s.instruction, true)
      await tick
      if (run !== 'study-' + studyRun) return
      await extension.tabs.sendMessage(1, {run, action:'next'})
    }
    mode = 'play'
    state('Урок пройден. Выберите следующую тему в чате.')
  }
  function study(request) {
    const topics = [
      {target:'Logs',question:'Как найти сообщения об ошибке для этого запроса?'},
      {target:'Metrics',question:'Как проверить, замедлился ли весь сервис?'},
      {target:'Traces',question:'На каком этапе запрос задержался дольше всего?'},
    ]
    const current = topics.find(t=>request.goal.includes('«'+t.target+'»'))?.target || 'Traces'
    const lines = {
      Traces:['Выберите медленный запрос', 'Сравните длительность этапов', 'Найдите самый долгий этап', 'Проверьте его статус', 'Сопоставьте время начала и окончания', 'Проверьте, какие этапы шли параллельно'],
      Logs:['Откройте журнал событий', 'Отберите записи по запросу', 'Покажите только ошибки', 'Сверьте время события'],
      Metrics:['Откройте метрики сервиса', 'Выберите тот же интервал', 'Сравните время ответа', 'Проверьте долю ошибок'],
    }
    const size = request.depth === 'quick' ? 2 : request.depth === 'deep' ? 6 : 4
    return {
      title: {Traces:'Как читать трассировку запроса', Logs:'Поиск ошибки в журнале', Metrics:'Время ответа сервиса'}[current],
      steps:lines[current].slice(0,size).map(instruction=>({instruction,event:'manual'})),
      nextTopics:topics.filter(t=>t.target !== current),
    }
  }
  let mode = scenario === 'computer' && !params.has('replay') ? 'skip' : 'play'
  let count = 0
  function wait() {
    count++
    return new Promise(resolve => {
      advance = resolve
      schedule()
    })
  }
  function schedule() {
    clearTimeout(timer)
    state((mode === 'pause' ? 'Пауза' : 'Воспроизведение') + ' · событие ' + count, true)
    if (mode !== 'pause') timer = setTimeout(advance, mode === 'skip' ? 0 : scenario === 'timeout' ? 1450 : 760)
  }
  window.playback = (action) => {
    mode = action === 'step' ? 'pause' : action
    schedule()
    if (action === 'step') advance()
  }
  const lesson = {
    title: 'Как найти последний запуск потока',
    source: '', steps: [
      { instruction: 'Выберите нужный поток в «Flows»', why: 'У каждого потока своя история запусков.', event: 'click', target: 'Flows' },
      { instruction: 'Откройте «Executions»', why: 'Каждая строка — один запуск. В ней видно, когда он начался и какой у него статус.', event: 'click', target: 'Executions' },
      { instruction: 'Найдите самое позднее время старта', why: 'Статус в той же строке покажет, чем закончился запуск или идёт ли он ещё.', event: 'manual' },
    ],
  }
  const brief = 'Kestra может каждое утро собирать данные и отправлять команде отчёт. Вся такая последовательность задач называется потоком. Ваши потоки собраны в «Flows».'
  const descriptions = {
    'Документация': 'Здесь собраны инструкции по работе с сервисом. Найти нужный раздел можно через поиск или оглавление.',
    'Календарь': 'Здесь можно планировать встречи, приглашать участников и настраивать напоминания.',
    'Заметки': 'Здесь можно записывать идеи и собирать заметки по темам.',
    'Проекты': 'Здесь можно распределять задачи между участниками проекта и следить за сроками.',
  }
  async function plan({ request, onActivity, signal }) {
    if (scenario === 'learning') return study(request)
    attempt++
    count = 0
    const cancel = () => {
      clearTimeout(timer)
      advance?.()
      state('Новый чат. Выберите вкладку.')
    }
    signal.addEventListener('abort', cancel, { once: true })
    const pause = async () => {
      await wait()
      signal.throwIfAborted()
    }
    const say = (id, detail) => onActivity({ id, kind: 'message', state: 'done', detail })
    const tool = async (id, kind, detail, end = 'done') => {
      onActivity({ id, kind, detail, state: 'running' })
      await pause()
      onActivity({ id, kind, detail, state: end })
    }
    try {
      await pause()
      if (Object.hasOwn(descriptions, request.pageTitle)) {
        state('Пример ответа для выбранной вкладки.')
        return { text: request.pageTitle + '. ' + descriptions[request.pageTitle] }
      }
      if (scenario === 'clarify' && !request.answer) {
        state('Введите ответ в чат. Например, «Последний запуск».')
        return { question: 'Хотите посмотреть последний запуск или всю историю потока?' }
      }
      if (scenario === 'timeout' && attempt === 1) {
        await tool('1', 'search', 'Kestra Flows')
        onActivity({ id: '2', kind: 'open', state: 'running', detail: 'kestra.io' })
        await pause()
        await pause()
        state('Запрос прерван. Можно повторить.')
        throw Error('Codex не успел ответить. Попробуйте ещё раз.')
      }
      if (scenario === 'short' || scenario === 'empty') {
        state('Короткий ответ без вызова инструментов.')
        return { text: brief }
      }
      await tool('1', 'search', 'Kestra Flows')
      if (scenario === 'error' && attempt === 1) {
        await tool('2', 'open', 'kestra.io', 'failed')
        state('Нажмите «Повторить» в ленте.')
        throw Error('Связь с Хостес прервалась. Ваш вопрос сохранён в чате.')
      }
      await tool('2', 'open', 'kestra.io', scenario === 'docs' ? 'failed' : 'done')
      if (scenario === 'docs') {
        state('Группа содержит неудачный вызов.')
        return { text: 'Справка не открылась. Могу объяснить общий принцип работы потоков, но расположение кнопок в этой версии пока не проверила.' }
      }
      if (scenario === 'computer') {
        say('m1', 'Сверю описание потоков с вашей вкладкой.')
        await pause()
        await tool('3', 'tabs', 'Flows | Kestra')
        await tool('4', 'screenshot', 'Список потоков')
        await tool('5', 'computer', 'Проверка раздела Flows')
        await pause()
        state('Нажмите на строку, чтобы увидеть действия.')
        if (!params.has('replay') && attempt === 1) {
          // Start with an expanded group only if the whole exchange fits.
          requestAnimationFrame(() => {
            const log = document.getElementById('chat')
            const group = log.querySelector('[data-family=screen]')
            if (!group) return
            group.open = true
            if (log.scrollHeight > log.clientHeight) group.open = false
            log.scrollTop = 0
          })
        }
        return { text: brief }
      }
      if (['access', 'lesson', 'clarify'].includes(scenario)) {
        await tool('3', 'find', 'Executions')
        state('Пройдите шаги в панели или закройте урок.')
        if (scenario === 'clarify' && /вс[юе]|истори/i.test(request.answer.split('?').at(-1))) {
          return { ...lesson, title: 'Как посмотреть историю запусков', steps: lesson.steps.slice(0, 2) }
        }
        return lesson
      }
      state('Ответ получен. Предыдущая попытка осталась в ленте.')
      return { text: brief }
    } finally {
      signal.removeEventListener('abort', cancel)
      mode = 'play'
    }
  }
  window.__TAURI__ = { core: { invoke: async (cmd, args) => {
    if (cmd === 'info') return { codex: true, apps: [], os: 'macos', ax: false }
    if (cmd === 'plan') return plan(args)
  } } }
  window.addEventListener('load', () => {
    if (scenario === 'empty') return state('Введите вопрос или выберите другую вкладку.')
    if (scenario === 'learning') state('Выберите формат. Шаги учебного тура появятся здесь.')
    const field = document.getElementById('goal')
    field.value = scenario === 'learning' ? 'Познакомь меня с разделом Traces'
      : scenario === 'clarify' ? 'Как посмотреть запуски?'
      : ['lesson', 'access'].includes(scenario) ? 'Покажи последний запуск потока'
      : 'Объясни мне, что это за инструмент, вкратце'
    document.getElementById('form').requestSubmit()
  })
})()
