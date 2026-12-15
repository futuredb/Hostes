const { test } = require('node:test')
const assert = require('node:assert/strict')
const { context } = require('./helpers.cjs')
require('../../Extension/ui/narration.js')

test('only lesson copy is spoken, even after normalizing the same step twice', () => {
  const env = context()
  env.load('ui/steps.js')
  const { normalize } = env.HostessSteps
  const steps = [
    { instruction:'Откройте «Файл»', why:'Откройте   «Файл».', target:'Файл', menuCheck:'replay' },
    { instruction:'Почему письмо в архиве?', why:'Сработало правило.', target:'Архив',
      details:'Правила применяются по порядку.', menuCheck:'simplified' },
    { instruction:'Проверьте меню', why:'Не удалось проверить, открывается ли этот пункт.',
      target:'Меню', menuCheck:'preview' },
  ].map(normalize).map(normalize)
  assert.equal(steps[0].why, '')
  assert.equal(steps[0].menuCheck, 'replay')
  assert.equal(normalize({target:'X', menuCheck:'<b>bad</b>'}).menuCheck, undefined)
  assert.deepEqual(HostessNarration.partsFor(steps), [
    'Откройте «Файл».', 'Почему письмо в архиве? Сработало правило.',
    'Проверьте меню. Не удалось проверить, открывается ли этот пункт.',
    'Правила применяются по порядку.',
  ])
})

test('the recording script keeps details independent from visible copy and ignores page metadata', () => {
  const steps = [
    { instruction:'Проверьте статус', why:'Это результат.', details:'Пояснение. '.repeat(45),
      target:'Строка', imageBrief:'Описание изображения', source:'https://example.org/' },
    { instruction:'Далее!', why:'Готово.', target:'Кнопка', check:'Финал' },
  ]
  const parts = HostessNarration.partsFor(steps)
  assert.deepEqual(parts.slice(0,2),['Проверьте статус. Это результат.', 'Далее! Готово.'])
  assert.ok(parts.length > 3)
  assert.equal(parts.slice(2).join(' '),steps[0].details.trim())
})

test('narration preserves long Unicode content and breaks at sentence boundaries', () => {
  const { passages } = HostessNarration
  const first = 'Откройте раздел. '.repeat(10).trim()
  const second = 'В таблице показано время запуска каждой задачи, '.repeat(6).trim()
  const parts = passages(first + '\n' + second)
  assert.equal(parts[0], first)
  assert.equal(parts.join(' '), first + ' ' + second)
  const text = 'ж' + '🌳'.repeat(3199)
  const long = passages(text)
  assert.ok(long.every(p => p.length <= 300 && p.isWellFormed()))
  assert.equal(long.join(''), text)
  assert.deepEqual(passages('  '), [])
})

test('stale events, repeated redraws, hidden tabs, errors and disposal cannot restart the previous step', () => {
  const calls = []
  const events = new EventTarget()
  const doc = new EventTarget()
  const env = context({
    document:doc,
    addEventListener:events.addEventListener.bind(events),
    HostessSpeaker: { play(parts, report) {
      const job = { parts, report }
      calls.push(job)
      return () => { job.stopped = true }
    } },
  })
  env.load('ui/narration.js')
  const button = { dataset:{}, setAttribute() {} }
  const notice = {}
  const reading = Object.assign(new EventTarget(), { querySelector: () => ({open:false}) })
  const voice = env.HostessNarration.mount(button,reading,notice)
  const first = {instruction:'Шаг',why:'Описание.',details:'Скрыто',target:'Служебное'}
  const next = {instruction:'Дальше!'}
  voice.show(first,0)
  assert.equal(calls.length,0)
  button.onclick({isTrusted:true})
  voice.show({...first},0)
  assert.equal(calls.length,1)
  assert.equal(calls[0].parts.join(' '),'Шаг. Описание.')
  voice.show(next,1)
  assert.ok(calls[0].stopped)
  calls[0].report('error')
  assert.equal(button.dataset.voice,'loading')
  doc.hidden=true
  doc.dispatchEvent(new Event('visibilitychange'))
  assert.ok(calls[1].stopped)
  doc.hidden=false
  doc.dispatchEvent(new Event('visibilitychange'))
  assert.equal(calls[2].parts[0],'Дальше!')
  calls[2].report('login')
  assert.match(notice.textContent,/ChatGPT/)
  button.onclick({isTrusted:true})
  assert.equal(calls.length,4)
  voice.close()
  assert.ok(calls[3].stopped)
  doc.dispatchEvent(new Event('visibilitychange'))
  assert.equal(calls.length,4)
})
