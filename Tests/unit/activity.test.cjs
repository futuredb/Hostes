const { test } = require('node:test')
const assert = require('node:assert/strict')
const { context } = require('./helpers.cjs')

// The chat writes only nodes and text. A small in-memory tree lets us feed
// interleaved events without a browser, clock, network, CLI or extension.
class Node {
  children = []
  dataset = {}
  className = ''
  scrollHeight = 0
  scrollTop = 0
  clientHeight = 0
  setAttribute(name, value) {
    this[name] = value
  }
  set textContent(text) {
    this.replaceChildren(text)
  }
  get textContent() {
    return this.children.map((c) => c.textContent ?? c).join('')
  }
  get isConnected() {
    return this.root || !!this.parent?.isConnected
  }
  append(...nodes) {
    for (const n of nodes) {
      if (typeof n !== 'string') n.parent = this
      this.children.push(n)
    }
  }
  replaceChildren(...nodes) {
    for (const c of this.children) if (c instanceof Node) c.parent = null
    this.children = []
    this.append(...nodes)
  }
  before(n) {
    n.parent = this.parent
    this.parent.children.splice(this.parent.children.indexOf(this), 0, n)
  }
  remove() {
    this.parent.children.splice(this.parent.children.indexOf(this), 1)
    this.parent = null
  }
  all(cls) {
    return this.children
      .filter((n) => n instanceof Node)
      .flatMap((n) => (n.className === cls ? [n] : n.all(cls)))
  }
  querySelector(q) {
    return this.all(q.slice(1))[0]
  }
}
function chat() {
  const env = context({ document: { createElement: () => new Node(), createElementNS: () => new Node() } })
  env.load('ui/chat.js')
  const log = new Node()
  log.root = true
  const timeline = env.HostessChat(log)
  const turn = timeline.begin('Вопрос')
  return { log, timeline, ...turn }
}
test('open-ended onboarding gets an immediate depth picker, scoped tasks go straight to the planner', () => {
  const { timeline } = chat()
  for (const goal of [
    'Познакомь меня с интерфейсом', 'Проведи экскурсию', 'Обзор раздела Traces',
    'Сделай онборд', 'Погрузи меня в новый инструмент',
    'Хочу познакомиться с сервисом', 'Покажи мне раздел отчётов', 'Проведи меня по сервису',
  ]) assert.equal(timeline.needsDepth(goal), true, goal)
  for (const goal of [
    'Краткий обзор', 'Проведи подробную экскурсию', 'Что это за сервис?',
    'Покажи где кнопка «Обзор»', 'Познакомь меня с разделом Traces за три шага',
    'Познакомь меня с интерфейсом и покажи фильтры', 'Познакомь меня с сервисом подробно',
    'Покажи мне раздел Logs, затем открой Traces', 'Как устроен этот раздел?',
    'Дай полный разбор сервиса', 'Проведи мини-обзор в трёх шагах', 'А второй подробнее?',
  ]) assert.equal(timeline.needsDepth(goal), false, goal)
})
const tools = {
  search: ['docs', 'Поиск в справке'],
  open: ['docs', 'Открытие страницы'],
  find: ['docs', 'Поиск на странице'],
  tabs: ['screen', 'Просмотр вкладок'],
  computer: ['screen', 'Computer Use'],
  screenshot: ['screen', 'Просмотр снимка'],
}
for (const [kind, [family, label]] of Object.entries(tools)) {
  test(kind + ' trace keeps one row and rejects late updates after completion', () => {
    const { log, feed, finish } = chat()
    const send = (state) => feed({ id: 'one', kind, state, detail: 'detail' })
    send('running')
    const row = log.all('activity-row')[0]
    assert.equal(row.dataset.state, 'running')
    assert(log.all('chat-status')[0].hidden)
    send('running')
    send('done')
    send('failed')
    send('running')
    assert.equal(log.all('activity')[0].dataset.family, family)
    assert.equal(log.all('activity-row').length, 1)
    assert.equal(row.dataset.state, 'done')
    assert.equal(row.textContent, label + ' · detail')
    assert.equal(log.all('chat-status')[0].hidden, false)
    finish()
    assert.equal(log.all('chat-status').length, 0)
  })
}

test('failures give a fixed reason, unknown reasons cannot inject raw errors', () => {
  const { log, feed, finish } = chat()
  const reasons = {
    access: 'доступ',
    timeout: 'вовремя',
    browser: 'браузер',
    disconnected: 'связь',
    image: 'снимок',
    changed: 'изменились',
    expiredTarget: 'устарела',
    wrongView: 'другом экране',
    unchanged: 'не видны',
    browserUnavailable: 'компоненты',
    browserLaunch: 'Chromium',
    unavailable: 'данные',
    private: 'не удалось',
  }
  for (const [reason, text] of Object.entries(reasons)) {
    feed({
      id: reason,
      kind: 'computer',
      state: 'failed',
      detail: 'Элементы страницы',
      reason,
      error: 'private',
    })
    assert(log.all('activity-row').at(-1).textContent.includes(text))
  }
  finish()
  assert.equal(log.all('activity-warning')[0].textContent, 'Ошибка')
  assert.doesNotMatch(log.textContent, /private/)
})

test('interleaved calls, updates, messages, group boundaries and interruption', () => {
  const { log, feed, status, finish } = chat()
  status('Готовлю ответ…')
  feed({ id: '1', kind: 'search', state: 'running' })
  feed({ id: '2', kind: 'tabs', state: 'running' })
  for (let i = 0; i < 2; i++) feed({ id: '3', kind: 'message', state: 'done', detail: 'Проверяю' })
  feed({ id: '4', kind: 'computer', state: 'done' })
  feed({ id: '1', kind: 'screenshot', state: 'done' })
  feed({ id: '1', kind: 'find', state: 'done', detail: 'example.org' })
  assert(log.all('chat-status')[0].hidden)
  finish()
  finish()
  feed({ id: '5', kind: 'search', state: 'running' })
  assert.equal(log.all('assistant').length, 1)
  assert.deepEqual(
    log.all('activity').map((n) => n.dataset.family),
    ['docs', 'screen', 'screen'],
  )
  assert.deepEqual(
    log.all('activity-row').map((n) => n.dataset.state),
    ['done', 'interrupted', 'done'],
  )
  assert.match(log.all('activity-row')[0].textContent, /Поиск на странице · example.org/)
  assert.equal(log.all('activity-warning')[0].textContent, 'Прервано')
})

test('malformed events, private CLI events and spoofed lesson steps do not render', () => {
  const { log, feed } = chat()
  feed({})
  for (const e of [
    null,
    { id: '' },
    { id: 3 },
    { kind: 'reasoning' },
    { kind: 'step' },
    { kind: '__proto__' },
    { kind: 'agent_message' },
    { state: 'unknown' },
    { kind: 'message', state: 'running' },
    { kind: ['find'] },
  ]) {
    feed(e && { id: '1', kind: 'search', state: 'done', detail: 'private', ...e })
  }
  assert.doesNotMatch(log.textContent, /private/)
  assert.equal(log.all('activity').length, 0)
})

test('turn IDs, retry, clearing a chat and lesson history stay isolated', () => {
  const { log, timeline, feed, fail } = chat()
  let retry = 0
  const row = { id: 'same', kind: 'tabs', state: 'running' }
  feed(row)
  fail('Ошибка', () => retry++)
  log.all('chat-retry')[0].onclick()
  assert.equal(retry, 1)
  const next = timeline.begin('Повтор')
  assert.equal(log.all('chat-retry').length, 0)
  next.feed({ ...row, state: 'done' })
  next.finish()
  assert.deepEqual(
    log.all('activity-row').map((n) => n.dataset.state),
    ['interrupted', 'done'],
  )
  const record = timeline.lessonHistory()
  for (const action of ['Шаг 1', 'Назад', 'Повтор', 'Урок завершён']) record(action)
  assert.equal(log.all('activity-summary').at(-1).textContent, 'Урок завершён')
  assert.equal(log.all('activity-row').length, 6)
  const pending = timeline.begin('Новый чат')
  log.replaceChildren()
  pending.feed(row)
  assert.equal(log.children.length, 0)
})
