const scenarios = {
  computer: ['Проверка во вкладке', 'M3 4h18v13H3zM8 21h8m-4-4v4'],
  short: ['Короткий ответ', 'M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2Zm2 5h10M7 13h6'],
  clarify: ['Уточнение', 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Zm-12-2a3 3 0 1 1 4 2.8q-1 .5-1 1.4m0 3v.1'],
  learning: ['Выбор и продолжение', 'M3 6h10m-4-4 4 4-4 4m12 8H11m4 4-4-4 4-4M3 6v12h3M21 18V6h-3'],
  lesson: ['Пошаговый урок', 'M3 6l2 2 4-5M3 16l2 2 4-5M12 6h9m-9 10h9'],
  access: ['Нет доступа к вкладке', 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 5v2'],
  docs: ['Справка недоступна', 'M12 6Q7 2 2 4v15q5-2 10 2 5-4 10-2V4Q17 2 12 6v15'],
  error: ['Ошибка и повтор', 'M3 10a9 9 0 1 1 2 8M3 4v6h6'],
  timeout: ['Долгое ожидание', 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0Zm-9-5v5l4 2'],
  stale: ['Вкладка изменилась', 'M7 7V3h14v13h-4M3 8h13v13H3zM3 12h13'],
  empty: ['Новый чат', 'M12 4v16M4 12h16'],
}
const el = (s) => document.querySelector(s)
const frame = el('iframe')
const controls = ['#pause', '#next', '#skip'].map(el)
let paused = false
function state(text, running) {
  el('.playback').dataset.playing = String(running)
  el('output').textContent = text
  for (const c of controls) c.disabled = !running
  if (!running) paused = false
  el('#pause span').textContent = paused ? 'Продолжить' : 'Пауза'
  el('#pause path').setAttribute('d', paused ? 'M7 5v14l11-7Z' : 'M8 5v14M16 5v14')
}
window.demoState = state
function load(replay = false) {
  const id = Object.hasOwn(scenarios, location.hash.slice(1)) ? location.hash.slice(1) : 'computer'
  for (const b of document.querySelectorAll('nav button')) b.setAttribute('aria-current', String(b.dataset.scenario === id))
  el('select').value = id
  state('Загружаю панель…', false)
  frame.src = '/panel?case=' + id + (replay ? '&replay=1' : '')
}
for (const [id, [title, d]] of Object.entries(scenarios)) {
  const b = document.createElement('button')
  b.dataset.scenario = id
  b.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="' + d + '"/></svg>'
  b.append(title)
  b.onclick = () => {
    if (b.getAttribute('aria-current') === 'true') load(true)
    else location.hash = id
  }
  el('nav').append(b)
  el('select').add(new Option(title, id))
}
el('select').onchange = (e) => { location.hash = e.target.value }
el('#replay').onclick = () => load(true)
el('#pause').onclick = () => {
  paused = !paused
  frame.contentWindow.playback(paused ? 'pause' : 'play')
}
el('#next').onclick = () => {
  paused = true
  frame.contentWindow.playback('step')
}
el('#skip').onclick = () => frame.contentWindow.playback('skip')
window.onhashchange = () => load(true)
load()
