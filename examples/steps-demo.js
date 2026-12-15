// Synthetic mail settings, using the same assessment and visuals as the extension.
const names = [
  'Вводное окно',
  'Сообщение',
  'Тултип со схемой',
  'Тултип без схемы',
  'Выделение области',
  'Тултип с затемнением',
  'Завершение',
]
const base = {
  target: '',
  also: '',
  event: 'manual',
  check: '',
  component: 'message',
  highlight: 'none',
  challenge: 'direct',
  details: '',
  visual: 'none',
  imageBrief: '',
}
// Offline examples have no agent. Lay out the mock mail data at runtime;
// the real planner supplies a separate drawing per request and per step.
function exampleDrawing(imageBrief, count, {selected = count, rules = false, folder = false, week = false, summary = false} = {}) {
  const drawing = []
  const add = (shape, points, tone, motion = 'still') =>
    drawing.push({shape, points:points.map(Math.round), tone, text:'', motion})
  const row = (i, n, h) => 59 + (i - (n-1)/2) * h
  const envelope = (x, y, size, tone) => {
    const w = size * .8, h = size / 2
    add('box', [x-w,y-h,w*2,size], tone)
    add('line', [x-w+4,y-h+4,x,y+h*.14,x+w-4,y-h+4], tone === 'paper' ? 'muted' : 'paper')
  }
  if (rules && count === 1) {
    // Move the selected row to the first available slot.
    for (let i=0; i<3; i++) add('box',[67,row(i,3,34)-13,130,26],i ? 'paper' : 'soft')
    add('curve',[202,93,251,93,251,25,202,25],'muted','trace')
    add('box',[67,12,130,26,67,80],'primary','slide')
  } else {
    const gap = Math.min(48,104/count)
    const size = Math.min(44,gap-10)
    const end = selected < count ? 155 : 184
    for (let i=0; i<count; i++) {
      const y = row(i,count,gap), active = i < selected
      const tone = active ? i % 2 ? 'primary' : 'secondary' : 'muted'
      if (active) add('curve',[58+size*.8,y,128,y,end-40,59,end,59],'muted','trace')
      if (week) {
        add('box',[12,29,72,60],'paper')
        add('box',[12,29,72,15],tone)
        for (const x of [28,68]) add('box',[x-2,24,4,11],'ink')
        for (let day=0; day<14; day++)
          add('disc',[21+(day%7)*9,57+Math.floor(day/7)*16,day===4 ? 4 : 2],day===4 ? tone : 'muted')
      } else if (rules) {
        add('box',[24,y-size/2,50,size],'paper')
        add('disc',[36,y,4],tone)
        add('line',[47,y,65,y],'muted')
      } else {
        envelope(45,y,size,active ? 'paper' : 'soft')
        if (active) add('disc',[45+size*.68,y-size*.38,5],tone)
      }
    }
    if (selected < count) {
      const h = 14 + selected*10
      add('area',[106,59-h,150,51,164,51,164,67,150,67,106,59+h],'primary')
    }
    if (folder) {
      add('box',[188,31,41,24],'primary')
      add('box',[188,41,78,47],'primary')
      add('box',[196,36,62,38,14,40],'paper','slide')
      add('box',[185,54,84,36],'secondary')
    } else if (rules || summary) {
      const spacing = Math.min(19,68/count)
      const height = count*spacing+16
      add('box',[185,59-height/2,80,height],'paper')
      for (let i=0; i<count; i++) {
        const y = row(i,count,spacing)
        add('disc',[202,y,4],i % 2 ? 'primary' : 'secondary','appear')
        add('line',[213,y,246,y],'ink')
      }
    } else {
      envelope(225,59,54,'primary')
      for (let i=0; i<selected; i++)
        add('disc',[225+(i-(selected-1)/2)*12,73,4],i % 2 ? 'secondary' : 'paper','appear')
    }
  }
  return {visual:'vector',drawing,imageBrief}
}

const lesson = {
  title: 'Настройка дайджеста',
  question: '',
  source: '',
  steps: [
    {
      component: 'dialog',
      instruction: 'Соберём новости в одно письмо',
      why: 'Такое письмо называется дайджестом. Вы решаете, что в него включить и как часто его получать.',
    },
    {
      instruction: 'Это учебная почта',
      why: 'Можете попробовать разные настройки. Они не повлияют на ваши письма.',
    },
    {
      component: 'tooltip',
      highlight: 'outline',
      target: 'Дайджест',
      event: 'change',
      instruction: 'Включите дайджест',
      why: 'Вместо нескольких уведомлений придёт одно письмо с новостями.',
      challenge: 'result',
      example: 'digest',
      ...exampleDrawing('Три уведомления собираются в одно письмо.',3),
    },
    {
      component: 'tooltip',
      target: 'Частота',
      event: 'change',
      instruction: 'Как часто присылать дайджест?',
      why: 'Если хотите одно письмо с новостями за семь дней, выберите «Раз в неделю».',
    },
    {
      target: 'Содержание письма',
      highlight: 'spotlight',
      instruction: 'Выберите, что включить в письмо',
      why: 'Если вам важно следить за сроками, отметьте «Задачи».',
    },
    {
      component: 'tooltip',
      highlight: 'spotlight',
      target: 'Сохранить',
      event: 'click',
      instruction: 'Нажмите «Сохранить»',
      why: 'Рядом с кнопкой появится надпись «Настройки сохранены».',
    },
  ].map((s) => ({ ...base, ...s })),
}

const sorting = {
  title: 'Как работает сортировка писем',
  question: '',
  source: '',
  steps: [
    {
      component: 'intro',
      challenge: 'context',
      instruction: 'Перед настройкой правил для общей почты',
      why: 'В общей папке одни и те же письма видит вся команда. Договоритесь, какие из них должны остаться во входящих.',
      details:
        'Представьте, что на один адрес приходят заявки клиентов и уведомления о доставке. Заявки нужно сразу увидеть и взять в работу. Уведомления можно собрать в отдельной папке и просмотреть в конце дня.\n\nСначала найдите признак, который отличает эти письма. Например, если курьер и клиент пишут с одного адреса, фильтр по отправителю захватит обе группы. Уточните условие по теме письма.\n\nПроверьте правило на трёх примерах. Возьмите обычное уведомление, заявку клиента и ответ на старую переписку о доставке. В отдельную папку должно попасть только уведомление.\n\nДальше разберём, как проверить совпадения, в каком порядке применяются правила и когда несколько условий можно объединить. Всё происходит на учебных примерах. Ваша почта останется без изменений.',
    },
    {
      component: 'context',
      challenge: 'context',
      instruction: 'Почему срочное письмо попало в «Доставку»?',
      why: 'Здесь срабатывает первое подходящее правило. Правило для курьера стоит выше правила для срочных писем.',
      details:
        'Срочное письмо от курьера подходит под оба условия. Как только почта переносит его в «Доставку», проверка заканчивается.\n\nЧтобы такие письма оставались во входящих, поставьте правило для срочных писем выше общего правила для курьера.',
    },
    {
      challenge: 'relationship',
      example: 'filter',
      ...exampleDrawing('Два письма проходят фильтр доставки.',3,{selected:2}),
      instruction: 'Как работает отбор писем',
      why: 'Из трёх писем условию подходят два. Они попадут в папку «Доставка», а третье останется во входящих.',
    },
    {
      challenge: 'gesture',
      example: 'move',
      ...exampleDrawing('Удерживайте правило и перенесите его вверх.',1,{rules:true}),
      instruction: 'Как перенести правило',
      why: 'Зажмите карточку за точки слева и перетащите её. Отпустите, когда появится рамка в нужном месте.',
    },
    {
      challenge: 'result',
      example: 'merge',
      ...exampleDrawing('Три условия объединяются в одно правило.',3,{rules:true}),
      instruction: 'Как объединить условия',
      why: 'Если три правила отправляют письма в одну папку, их можно собрать в одно с условием «подходит хотя бы одно».',
    },
  ].map((s) => ({ ...base, ...s })),
}

const reasons = {
  direct: 'Достаточно короткой инструкции.',
  context: 'Нужно объяснить условия и исключения.',
  result: 'Схема показывает, что изменится после действия.',
  relationship: 'Схема показывает, какие объекты пройдут отбор.',
  gesture: 'Анимация показывает траекторию жеста.',
}
const $ = (selector) => document.querySelector(selector)
const frame = $('iframe')
const presets = $('#presets')
const component = $('#component')
const highlight = $('#highlight')
const state = $('#state')
const media = $('#media')
let current = -1,
  original = lesson,
  preview
$('#appearance').open = matchMedia('(min-width:761px)').matches
const examples = []
function group(data, labels, heading) {
  if (heading) {
    const h = document.createElement('h2')
    h.textContent = heading
    $('nav').append(h)
  }
  const options = document.createElement('optgroup')
  options.label = heading || 'Настройка дайджеста'
  presets.append(options)
  labels.forEach((name, index) => {
    options.append(new Option(name, examples.length))
    const button = document.createElement('button')
    const number = document.createElement('b')
    if (index === data.steps.length) {
      number.innerHTML =
        '<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8"><path d="m3 10 5 5 9-10"/></svg>'
    } else number.textContent = String(index + 1).padStart(2, '0')
    button.append(number, name)
    button.onclick = () => show(index, data)
    $('nav').append(button)
    examples.push({ button, index, data })
  })
}
group(lesson, names)
group(
  sorting,
  ['Большое окно', 'Длинный текст', 'Отбор писем', 'Перетаскивание', 'Объединение'],
  'Сортировка почты',
)

function openExample() {
  const key = location.hash.slice(1)
  const item = examples.find(({ data, index }) => {
    const step = data.steps[index]
    return step && (step.component === key || step.example === key)
  })
  if (item) show(item.index, item.data)
  else show(2, lesson)
}

function update({ status, index }) {
  if (status === 'close' || current !== index) {
    resetTarget()
    state.value = 'ready'
  }
  current = status === 'close' ? -1 : index
  const selected = examples.findIndex((item) => item.data === original && item.index === current)
  examples.forEach(({ button }, i) => {
    if (i === selected) button.setAttribute('aria-current', 'step')
    else button.removeAttribute('aria-current')
  })
  presets.selectedIndex = selected
  const step = preview.steps[current]
  $('fieldset').hidden = !step
  $('#reason').textContent = step ? reasons[step.challenge] : ''
  if (!step) {
    $('pre').textContent = status === 'done' ? 'Урок завершён' : 'Выберите пример'
    return
  }
  component.value = step.component
  for (const option of component.options) {
    const modal = ['dialog', 'intro'].includes(option.value)
    const long = ['intro', 'context'].includes(option.value)
    option.disabled =
      long !== !!step.details ||
      (modal && (current !== 0 || !!step.target)) ||
      (option.value === 'tooltip' && !step.target)
  }
  component.disabled = [...component.options].filter((el) => !el.disabled).length < 2
  highlight.disabled = state.disabled = !step.target
  highlight.value = step.highlight
  highlight.options[0].disabled = step.component === 'message'
  media.checked = step.visual !== 'none'
  media.disabled = original.steps[current].visual === 'none'
  $('pre').textContent = JSON.stringify(step, null, 2)
}

function resetTarget() {
  const doc = frame.contentDocument
  doc.querySelector('[data-duplicate]')?.remove()
  const hidden = doc.querySelector('[data-missing]')
  if (hidden) {
    hidden.hidden = false
    delete hidden.dataset.missing
  }
}
function render(index) {
  const doc = frame.contentDocument
  resetTarget()
  const target = preview.steps[index]?.target
  const element = target && doc.querySelector('[aria-label="' + target + '"]')
  if (element && state.value === 'duplicate') {
    const clone = element.cloneNode(true)
    clone.removeAttribute('id')
    clone.dataset.duplicate = ''
    element.after(clone)
  } else if (element && state.value === 'missing') {
    element.dataset.missing = ''
    element.hidden = true
  }
  frame.contentWindow.HostessCoach.start(preview, {
    index,
    theme: $('#theme').value,
    onProgress: update,
  })
}
function show(index, data = original) {
  original = data
  const doc = frame.contentDocument
  doc.querySelector('#digest').checked = index > 2
  doc.querySelector('#frequency').selectedIndex = index > 3 ? 1 : 0
  doc.querySelector('output').textContent = ''
  state.value = 'ready'
  preview = structuredClone(original)
  render(index)
}
$('#appearance').onchange = () => {
  if (current < 0) return
  const step = preview.steps[current]
  if (step) {
    step.component = component.value
    step.highlight = highlight.value
    step.drawing = media.checked ? original.steps[current].drawing : undefined
    step.visual = media.checked ? original.steps[current].visual : 'none'
    preview.steps[current] = frame.contentWindow.HostessSteps.normalize(step, current)
  }
  render(current)
}
$('#restart').onclick = () => show(0)
presets.onchange = () => examples[presets.selectedIndex]?.button.click()
function setColors() {
  const style = frame.contentDocument.documentElement.style
  for (const name of ['primary', 'secondary']) {
    const swatch = $('#' + name)
    swatch.disabled = !$('#colorize').checked
    style.setProperty('--color-' + name, swatch.disabled ? '' : swatch.value)
  }
}
$('#palette').onchange = () => {
  setColors()
  if (preview.steps[current]?.visual && preview.steps[current].visual !== 'none') render(current)
}
frame.onload = () => {
  const doc = frame.contentDocument
  doc.querySelector('button').onclick = () => {
    doc.querySelector('output').textContent = 'Настройки сохранены'
  }
  setColors()
  window.onhashchange = openExample
  openExample()
}
if (new URLSearchParams(location.search).has('states')) stateGallery()
else frame.srcdoc = $('#workspace').innerHTML

// The gallery runs a separate local lesson per specimen. No site permissions,
// model calls or real recordings are needed to operate a preview.
function stateGallery() {
  const source = $('#state-frame').innerHTML
  const page = $('#states').content.cloneNode(true)
  document.head.querySelector('style').remove()
  document.body.replaceChildren(page)
  document.title = 'Состояния подсказок · Хостес'

  const icons = {
    reset: 'M3 4v6h6M3 10a9 9 0 1 1 .7 6',
    expand: 'M4 9V4h5M15 4h5v5m0 6v5h-5M9 20H4v-5',
    close: 'M6 6l12 12M6 18 18 6', next: 'm9 6 6 6-6 6', prev: 'm15 6-6 6 6 6',
    folder: 'M3 7V5a1 1 0 0 1 1-1h6l2 3h8a1 1 0 0 1 1 1v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zm0 3h18',
    mail: 'M3 6a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zm0 1 9 7 9-7',
  }
  const icon = name => '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="' + icons[name] + '"/></svg>'
  const targets = {
    save: '<button class="primary" aria-label="Сохранить">Сохранить</button>',
    folder: '<button class="menu" aria-label="Входящие">' + icon('folder') + 'Входящие</button>',
    report: '<section class="block" aria-label="Статистика"><small>За неделю</small><strong>128 писем</strong><div class="bars">' +
      [32,60,38,78,55,70,94].map(n => '<i style="height:' + n + '%"></i>').join('') + '</div></section>',
    letter: '<button class="menu" aria-label="Дайджест">' + icon('mail') + 'Дайджест</button>',
    toggle: '<input type="checkbox" aria-label="Рассылка">',
    field: '<input type="text" aria-label="Название" placeholder="Название">',
    menu: '<select aria-label="Частота"><option>Ежедневно</option><option>По пятницам</option></select>',
    scroll: '<div tabindex="0" class="list block" aria-label="Папки">' +
      ['Входящие','Избранное','Личное','Команда','Дайджесты','Архив'].map(t => '<div>' + t + '</div>').join('') + '</div>',
    disabled: '<button disabled aria-label="Сохранить">Сохранить</button>',
    offscreen: '<button class="offscreen" aria-label="Сохранить">Сохранить</button><div class="spacer"></div>',
    spot: '<button class="spot" aria-label="Письма">' + icon('mail') + '</button>',
  }
  targets.duplicate = '<div class="pair">' + targets.save.repeat(2) + '</div>'
  targets.blocks = '<div class="pair">' + ['Профиль','Рассылка'].map(name =>
    '<div><header><h4>'+name+'</h4></header><div>'+targets.save+'</div></div>').join('') + '</div>'
  targets.chart = targets.report.replace('<section ', '<button ').replace('</section>', '</button>')

  // A real local PNG goes through the renderer's image slot and grayscale filter.
  function chartImage() {
    const canvas = document.createElement('canvas')
    canvas.width = 864
    canvas.height = 354
    const ctx = canvas.getContext('2d')
    ctx.scale(3, 3)
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, 288, 118)
    ctx.font = '500 12px system-ui'
    ctx.fillStyle = '#222'
    ctx.fillText('Письма за неделю', 14, 22)
    ctx.fillText('128', 252, 22)
    const days = ['Пн','Вт','Ср','Чт','Пт','Сб','Вс']
    ctx.font = '10px system-ui'
    ctx.textAlign = 'center'
    ;[22,36,28,51,33,42,59].forEach((height,i) => {
      ctx.fillStyle = i === 6 ? '#222' : '#d2d2d2'
      ctx.beginPath()
      ctx.roundRect(14 + i * 38, 92 - height, 31, height, 4)
      ctx.fill()
      ctx.fillStyle = '#666'
      ctx.fillText(days[i], 29 + i * 38, 107)
    })
    return {id:'week',alt:'Столбчатая диаграмма писем за неделю',src:canvas.toDataURL()}
  }
  const groups = []
  function group(id, title, caption) {
    const items = []
    groups.push({ id, title, caption, items })
    return (name, target, instruction, why, step = {}, options = {}) =>
      items.push({ name, target, step: { event:'manual', highlight:'outline', instruction, why, ...step }, ...options })
  }
  const read = 'В этом блоке видно, сколько писем пришло за неделю.'
  const detail = 'Каждая полоска соответствует одному дню. Последняя показывает, сколько писем пришло сегодня.'
  const more = {details:detail}
  const click = {event:'click'}
  const plain = {highlight:'none'}
  const action = group('actions', 'Действия', 'Нажимайте на элементы и двигайте подсказки за шапку. У каждого примера свой сброс.')
  action('Без картинки', 'letter', 'Откройте дайджест', 'В нём собраны новости из всех папок.', click)
  action('С картинкой', 'report', 'Сравните дни недели', 'Самый высокий столбец показывает самый активный день.',
    {challenge:'result',image:chartImage()}, {height:358, reverse:true})
  action('Нажатие на кнопку', 'save', 'Сохраните настройки', 'Расписание начнёт действовать со следующего письма.', click)
  action('Просмотр блока', 'report', 'Статистика писем', read, {}, {reverse:true})
  action('Наведение на блок', 'chart', 'Наведите курсор на график', 'Посмотрите, сколько писем пришло сегодня.', {event:'hover'})
  action('После перетаскивания', 'spot', 'Откройте письма', 'Потяните подсказку за шапку. Носик будет следовать за конвертом.', click,
    {position:['left',0],height:310, free:true})
  action('Нажатие на блок', 'chart', 'Нажмите на график', 'Откроется статистика по дням.', click)
  action('Наведение на кнопку', 'folder', 'Наведите на «Входящие»', 'Шаг сменится, когда курсор окажется над папкой.', {event:'hover'}, {reverse:true})
  action('Изменение значения', 'toggle', 'Включите рассылку', 'Вы будете получать одно письмо в неделю.', {event:'change'})
  action('Фокус в поле', 'field', 'Поставьте курсор в поле', 'Здесь можно дать рассылке название.', {event:'focus'}, {reverse:true})
  action('Стрелка вниз', 'menu', 'Раскройте список', 'Выберите поле «Частота» и нажмите ↓.', {event:'arrowDown'})
  action('Прокрутка блока', 'scroll', 'Прокрутите список папок', 'Внизу находится архив.', {event:'scroll'}, {reverse:true})
  action('Выбор в списке', 'menu', 'Выберите «По пятницам»', 'Рассылка будет приходить раз в неделю.', {event:'change'})

  const point = group('positions','Носик','Четыре стороны, по три положения на каждой. Потяните карточку вокруг конверта.')
  for (const [edge, label, slots] of [
    ['left','Слева',['сверху','по центру','снизу']],['right','Справа',['сверху','по центру','снизу']],
    ['top','Сверху',['слева','по центру','справа']],['bottom','Снизу',['слева','по центру','справа']],
  ]) slots.forEach((slot,index) => point(label + ' · ' + slot,'spot','Откройте почту','Здесь собраны все входящие письма.',
    click,{position:[edge,index],height:334}))

  const light = group('highlight','Подсветка','На светлом фоне рамка чёрная, на тёмном — белая. Только место нажатия пульсирует.')
  light('Светлый фон сайта', 'report', 'Статистика писем', read, {}, {surface:'light'})
  light('Тёмный фон сайта', 'report', 'Статистика писем', read, {}, {surface:'dark'})
  light('Только указатель', 'letter', 'Еженедельная сводка', 'Дайджест приходит по пятницам.', plain)
  light('Просмотр при смене темы', 'report', 'В какие дни приходит больше писем?', read)
  light('Затемнение для просмотра', 'report', 'Статистика писем', read, {highlight:'spotlight'})
  light('Затемнение для нажатия', 'save', 'Нажмите «Сохранить»', '', {...click,highlight:'spotlight'})
  light('Выделение группы без носика', 'report', 'Сравните дни', read, {component:'message',highlight:'spotlight'},{far:true})
  light('Подсветка без затемнения', 'report', 'Входящие письма', read, {component:'message'},{far:true})

  const content = group('content','Содержимое')
  content('Одна строка', 'folder', 'Откройте «Входящие»', '',click)
  content('Подробности свёрнуты', 'report', 'Как читать график',read,more)
  content('Подробности раскрыты', 'report','Как читать график',read,more,{open:true,height:332})
  content('Длинные подробности', 'report', 'Статистика писем',read,
    {details:[detail,sorting.steps[0].details,sorting.steps[1].details].join('\n\n')},{open:true,height:358})
  content('Дайджест', 'toggle','Включите дайджест','Уведомления придут одним письмом.',
    {challenge:'result',event:'change',...exampleDrawing('Три темы собраны в еженедельное письмо.',3)},{height:350})
  content('Объединение', 'letter','Соберите письма в сводку','Письма из разных папок попадут в один выпуск.',
    {challenge:'result',...exampleDrawing('Письма образуют один выпуск.',4,{summary:true})},{height:350})
  content('Фильтр', 'folder','Проверьте условие','В сводку попадут только отмеченные письма.',
    {challenge:'relationship',...exampleDrawing('Отмеченные письма попадут в сводку.',2,{selected:1})},{height:350})
  content('Жест перетаскивания', 'folder','Перенесите письмо','Перетащите письмо в нужную папку.',
    {challenge:'gesture',...exampleDrawing('Письмо перемещается в архив.',1,{folder:true})},{height:350})
  content('Связи между блоками', 'letter','Посмотрите путь письма','Из дайджеста можно перейти к письму или отправить его в архив.',
    {challenge:'relationship',visual:'flow',connections:{center:'Дайджест',incoming:['Почта'],outgoing:['Читать','Архив']}},{height:368})
  content('Анимация на паузе', 'toggle','Включите дайджест','Нажмите ▶ на схеме, чтобы продолжить показ.',
    {challenge:'result',event:'change',...exampleDrawing('По пятницам приходит сводка.',1,{week:true})},{paused:true,height:350})
  content('Картинка недоступна', 'letter','Откройте сводку','Если картинка не загрузилась, остаётся текст.',
    {challenge:'result',image:{id:'bad',alt:'Сводка',src:'data:image/png;base64,AAAA'}})
  content('Схема вместо картинки', 'letter','Соберите письма в сводку','Вместо недоступной картинки показана схема.',
    {challenge:'result',...exampleDrawing('Отчёты по дням собраны в сводку.',2),
      image:{id:'bad',alt:'Сводка',src:'data:image/png;base64,AAAA'}},{height:350})

  const goal = group('target','Цель и проверка','В примерах с двумя кнопками проверьте, какая из них относится к рассылке.')
  goal('Элемент не найден', null, 'Нажмите «Сохранить»','',{...click,target:'Сохранить'})
  goal('Две кнопки в разных блоках', 'blocks','Сохраните рассылку','Настройки профиля останутся прежними.',click,{far:true})
  goal('Блоки поменялись местами', 'blocks','Сохраните рассылку','Кнопка теперь сверху. Ориентиром служит заголовок блока.',click,{far:true,redraw:true})
  goal('Две неразличимые кнопки', 'duplicate','Нажмите «Сохранить»','', {...click,target:'Сохранить'},{far:true})
  goal('Вне экрана', 'offscreen', 'Сохраните настройки','Кнопка находится ниже на странице.',click)
  goal('Недоступная кнопка', 'disabled','Сохранение настроек','Сначала укажите название рассылки.')
  goal('Ожидание результата',null,'Сохраните изменения','',{...click,target:'Сохранить',check:'Готово'},{verifying:'waiting'})
  goal('Результат уже виден','report','Откройте статистику','',{...click,target:'Письма',check:'Статистика'},{verifying:'existing',far:true})
  goal('Ожидание таблицы',null,'Проверьте колонки','',{target:'Заголовки таблицы ⟦Столбцы⟧'})
  goal('Возврат в раздел',null,'Откройте папку','',{}, {restart:true,index:0})

  const tour = group('lesson','Ход урока')
  tour('Короткое вступление', null,lesson.steps[0].instruction,lesson.steps[0].why,{component:'dialog'},{index:0})
  tour('Развёрнутое вступление', null,sorting.steps[0].instruction,sorting.steps[0].why,
    {component:'intro',details:sorting.steps[0].details},{index:0,height:400})
  tour('Текст без привязки',null,'Настройки сохранены','Сводка придёт в пятницу.', {component:'message'})
  tour('Пояснение с абзацами',null,sorting.steps[1].instruction,sorting.steps[1].why,
    {component:'context',details:sorting.steps[1].details},{height:364})
  tour('Первый шаг', 'folder','Откройте «Входящие»','Здесь хранятся новые письма.',click,{index:0})
  tour('Длинный урок', 'letter','Откройте дайджест','Сегменты в шапке показывают общий прогресс.',click,{index:34,total:86})
  tour('Смена вкладки', null,'Перейдите в календарь','В следующей вкладке можно проверить расписание.',{switchTab:true})
  tour('Последний шаг', 'report','Проверьте график',read, {},{index:2})
  tour('Завершение',null,'','',{},{done:true})
  tour('Завершение со справкой',null,'','',{},{done:true,help:true})

  const audio = group('voice','Озвучка','В этой галерее показаны состояния кнопки и уведомлений. Аудио не воспроизводится.')
  for (const [name, voice] of [
    ['Выключена','off'],['Подготовка урока','prepare'],['Загрузка записи','loading'],['Воспроизведение','playing'],
    ['Нет записи','missing'],['Ошибка воспроизведения','error'],['Нужен вход','login'],
  ]) audio(name, 'letter', 'Откройте дайджест', 'В нём собраны письма за неделю.', click, { voice })

  let theme = 'light', shown, selected
  const modal = $('dialog')
  const all = groups.flatMap(g => g.items)
  const actions = new WeakMap()
  function tool(parent, name, title, run) {
    const btn = document.createElement('button')
    btn.className = 'icon'
    btn.title = title
    btn.setAttribute('aria-label',title)
    btn.innerHTML = icon(name)
    btn.onclick = run
    parent.append(btn)
    return btn
  }

  function positionCard(w, view, item) {
    const [edge, index] = item.position
    const { width, height } = view.card.getBoundingClientRect()
    const el = w.document.querySelector('.spot')
    const { innerWidth: W, innerHeight: H } = w
    const horizontal = edge === 'left' || edge === 'right'
    const low = edge === 'left' || edge === 'top'
    // The drawing is the real drag path. Only the initial placement is preset.
    const left = horizontal ? (low ? W - width - 22 : 22) : (W - width) / 2
    const top = horizontal ? (H - height) / 2 : (low ? H - height - 20 : 22)
    const slots = size => [low ? 54 : 32, size / 2, size - 32][index]
    const center = item.free && W >= 920
    el.style.left = (center ? W / 2 : horizontal ? (low ? 54 : W - 54) : left + slots(width)) + 'px'
    el.style.top = (center ? H / 2 : horizontal ? top + slots(height) : (low ? 45 : H - 45)) + 'px'
    view.layout(el.getBoundingClientRect(),13,true)
    view.dragTo(left,center ? H - height - 48 : top)
  }

  function boot(frame, item) {
    const w = frame.contentWindow
    const doc = w.document
    const main = doc.querySelector('main')
    if (!main || !w.HostessCoach) return
    doc.body.className = theme
    if (item.surface) main.dataset.surface = item.surface
    main.className = item.position ? '' : item.far ? 'far' : item.reverse ? 'reverse' : 'near'
    main.innerHTML = targets[item.target] || ''
    const el = main.querySelector('[aria-label]')
    const step = { target:el?.getAttribute('aria-label') || '', ...item.step }
    if (item.target === 'blocks') {
      const seen = w.observe(w.location.href,0,null,false).controls.find(c => c.label === 'Сохранить ⟦Рассылка⟧')
      if (seen) {
        step.target = seen.label
        step.anchor = seen.localAnchor
      }
      if (item.redraw) {
        const pair = main.querySelector('.pair')
        const fresh = pair.lastElementChild.cloneNode(true)
        fresh.querySelector('button').setAttribute('aria-label','Сохранить параметры')
        pair.lastElementChild.remove()
        pair.prepend(fresh)
      }
    }
    const total = item.total || 3, index = item.done ? total : item.index ?? 1
    const data = {
      title:'Настройка дайджеста',
      source:item.help ? 'https://support.google.com/mail/' : '',
      startSection:item.restart ? 'Входящие' : '',
      steps:Array.from({ length:total }, (_,i) => i === index ? step : {
        event:'manual',instruction:i === 0 ? 'Настройте дайджест' : 'Проверьте настройки',
        why:i === 0 ? 'Выберите, какие письма получать.' : 'Можно вернуться к предыдущему шагу.',
      }),
    }
    // Isolate sound and preferences from both the extension and the lesson tab.
    let enabled = !!item.voice && item.voice !== 'off'
    Object.defineProperty(w,'localStorage',{configurable:true,value:{
      getItem:() => String(enabled), setItem:(_,value) => { enabled = value === 'true' },
    }})
    w.HostessSpeaker = {
      prepare:async () => 'ready',
      play(_,report) {
        const state = item.voice || 'playing'
        if (state === 'prepare') {
          const notice = view.$('#voiceNotice')
          notice.hidden = false
          notice.textContent = 'Готовлю озвучку урока…'
          return () => { notice.hidden = true }
        }
        const timer = w.setTimeout(() => report(state === 'off' ? 'playing' : state), 0)
        return () => w.clearTimeout(timer)
      },
    }
    // Access only this example's view. The overlay's shadow stays closed.
    const renderer = w.HostessStepView
    let view
    w.HostessStepView = { get current() { return view }, mount(...args) { view = renderer.mount(...args); return view } }
    const replay = () => {
      const again = document.createElement('button')
      again.textContent = 'Показать снова'
      again.onclick = () => load(frame.parentNode,item)
      frame.parentNode?.append(again)
    }
    const options = {index, theme, verifying:item.verifying, restart:item.restart,
      onProgress: ({status}) => { if (status === 'close') replay() }}
    if (item.position) {
      // Let the controller choose the target-facing side before the first draw.
      const [edge] = item.position
      el.style.left = edge === 'left' ? '54px' : edge === 'right' ? 'calc(100% - 54px)' : '50%'
      el.style.top = edge === 'top' ? '45px' : edge === 'bottom' ? 'calc(100% - 45px)' : '50%'
    }
    w.HostessCoach.start(data,options)
    if (item.open) view.$('#reading details').open = true
    if (item.paused) view.$('.hv-toggle')?.click()
    if (step.switchTab) view.$('#next').onclick = () => w.HostessCoach.start(data,{...options,index:index + 1})
    if (item.position) {
      let moved = false
      view.$('header').addEventListener('pointerdown',() => { moved = true })
      const place = () => {
        if (moved || !el.isConnected || !view.card.isConnected || view.card.dataset.component !== 'tooltip') return
        positionCard(w,view,item)
      }
      place()
      w.addEventListener('resize',place)
      doc.fonts.ready.then(place)
    }
    frame.dataset.ready = 'true'
  }
  // Fit the entire reference viewport when the card and target cannot fit
  // side by side on a phone. Keep normal responsive layout for other demos.
  function fitPosition(f) {
    const scale = Math.min(1, f.parentElement.clientWidth / 540)
    f.style.width = f.style.height = (100 / scale) + '%'
    f.style.transformOrigin = 'top left'
    f.style.transform = 'scale(' + scale + ')'
  }
  window.addEventListener('resize', () => document.querySelectorAll('iframe[data-position]').forEach(fitPosition))
  function load(stage,item) {
    const f = document.createElement('iframe')
    f.title = item.name
    f.onload = () => boot(f,item)
    f.srcdoc = source
    stage.replaceChildren(f)
    if (item.position) {
      f.dataset.position = item.position.join('-')
      fitPosition(f)
    }
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting && entry.target.isConnected) {
        observer.unobserve(entry.target)
        load(entry.target,actions.get(entry.target))
      }
    }
  },{rootMargin:'700px 0px'})

  function focusItem(index) {
    selected = (index + shown.length) % shown.length
    const item = shown[selected]
    $('#zoom-name').textContent = item.name
    $('.zoom-head span').textContent = (selected + 1) + ' / ' + shown.length
    if (!modal.open) modal.showModal()
    load(modal.querySelector('.stage'),item)
  }
  function playground() {
    selected = null
    $('#zoom-name').textContent = 'Перетаскивание подсказки'
    $('.zoom-head span').textContent = 'Потяните за шапку'
    if (!modal.open) modal.showModal()
    load(modal.querySelector('.stage'),all.find(item => item.free))
  }
  tool($('.zoom-head'),'prev','Предыдущий пример',() => focusItem((selected ?? 0)-1))
  tool($('.zoom-head'),'next','Следующий пример',() => focusItem((selected ?? -1)+1))
  tool($('.zoom-head'),'reset','Сбросить пример',() => selected == null ? playground() : focusItem(selected))
  tool($('.zoom-head'),'close','Закрыть просмотр',() => modal.close())
  modal.onclose = () => modal.querySelector('.stage').replaceChildren()
  function generator(section) {
    const form = document.createElement('form')
    form.className = 'generate'
    form.innerHTML = '<input required maxlength="330" aria-label="Что показать на рисунке" placeholder="Например, как письма от курьера попадают в папку заказов"><button>Нарисовать в Codex</button>'
    const message = document.createElement('p')
    message.setAttribute('role','status')
    const result = document.createElement('div')
    result.className = 'grid'
    const input = form.querySelector('input'), submit = form.querySelector('button')
    message.textContent = 'Каждый запрос создаёт новый рисунок. Ниже — учебные примеры без вызова Codex.'
    section.querySelector('h2').after(form,message,result)
    form.onsubmit = async e => {
      e.preventDefault()
      if (!input.value.trim() || submit.disabled) return
      submit.disabled = true
      result.replaceChildren()
      message.textContent = 'Codex рисует…'
      try {
        const reply = await fetch('/api/plan', {method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({...window.HostessModels?.current(),app:'Предпросмотр схем',labels:[],answer:'',
            goal:'Покажи наглядно на учебном примере в 1–2 шагах. В каждом шаге нарисуй отдельную визуализацию. Без поиска, без привязки к кнопкам. Тема — ' + input.value.trim()})})
        const plan = await reply.json()
        if (!form.isConnected) return
        for (const step of plan.steps || []) {
          if (step.visual !== 'vector' || !step.drawing?.length) continue
          const stage = document.createElement('div')
          stage.className = 'stage'
          result.append(stage)
          load(stage,{name:step.instruction,step:{...step,event:'manual',target:'',also:'',component:'dialog'},index:0,total:1})
        }
        message.textContent = plan.visualWarning || (result.childElementCount
          ? 'Рисунок доступен до следующего запроса или ухода с этой страницы.'
          : plan.error || plan.question || 'Рисунок не получен. Уточните, что нужно показать.')
      } catch {
        message.textContent = 'Не удалось получить рисунок. Проверьте подключение к Хостес.'
      } finally { submit.disabled = false }
    }
  }
  function render() {
    const id = location.hash.slice(1)
    const current = groups.find(g => g.id === id)
    shown = current?.items || all
    for (const tab of document.querySelectorAll('.tabs a')) {
      if (tab.hash === '#' + (current?.id || 'all')) tab.setAttribute('aria-current','page')
      else tab.removeAttribute('aria-current')
    }
    observer.disconnect()
    const content = $('main')
    content.replaceChildren()
    for (const g of current ? [current] : groups) {
      const section = document.createElement('section')
      section.innerHTML = '<h2></h2>' + (g.caption ? '<p></p>' : '') + '<div class="grid"></div>'
      section.querySelector('h2').textContent = g.title
      if (g.caption) section.querySelector('p').textContent = g.caption
      if (g.id === 'content' && current && location.protocol === 'http:') generator(section)
      if (g.id === 'positions' || g.id === 'actions') {
        const play = document.createElement('button')
        play.className = 'play'
        play.innerHTML = icon('expand') + 'Попробовать перетаскивание'
        play.onclick = playground
        section.prepend(play)
      }
      for (const item of g.items) {
        const tile = document.createElement('article')
        tile.className = 'tile'
        tile.innerHTML = '<div class="caption"><span class="index"></span><h3></h3></div><div class="stage"></div>'
        tile.querySelector('.index').textContent = String(all.indexOf(item)+1).padStart(2,'0')
        tile.querySelector('h3').textContent = item.name
        const cap = tile.querySelector('.caption'), stage = tile.querySelector('.stage')
        if (item.height) stage.style.setProperty('--height',item.height + 'px')
        if (item.position) stage.classList.add('position')
        tool(cap,'reset','Сбросить пример',() => load(stage,item))
        tool(cap,'expand','Открыть крупно',() => focusItem(shown.indexOf(item)))
        section.querySelector('.grid').append(tile)
        actions.set(stage,item)
        observer.observe(stage)
      }
      content.append(section)
    }
  }
  for (const g of [{id:'all',title:'Все',items:all},...groups]) {
    const link = document.createElement('a')
    link.href = '#' + g.id
    link.innerHTML = g.title + ' <small>' + g.items.length + '</small>'
    $('.tabs').append(link)
  }
  for (const button of document.querySelectorAll('.mode button')) {
    button.onclick = () => {
      theme = button.value
      document.documentElement.classList.toggle('dark', theme === 'dark')
      for (const el of document.querySelectorAll('.mode button')) el.setAttribute('aria-pressed', String(button === el))
      for (const f of document.querySelectorAll('iframe[data-ready]')) {
        const w = f.contentWindow
        w.document.body.className = theme
        const view = w.HostessStepView.current
        view?.card.classList.toggle('dark',theme === 'dark')
      }
    }
  }
  window.onhashchange = () => { render(); scrollTo(0,0) }
  render()
}
