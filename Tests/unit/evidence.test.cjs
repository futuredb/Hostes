const { test } = require('node:test')
const assert = require('node:assert/strict')
const { context } = require('./helpers.cjs')
test('continuations use visible labels only and drop unknown, stale, private or duplicate topics', () => {
  const env = context({location:{protocol:'https:'}})
  env.load('ui/panel.js')
  const evidence = env.HostessEvidence()
  const step = { event:'manual', target:'Запросы', instruction:'Список запросов' }
  const proposal = () => ({ steps:[{...step}], nextTopics:[
    {target:'logs',question:'Как найти сообщение об ошибке?'},
    {target:'Logs',question:'Как найти другую ошибку?'},
    {target:'Secret',question:'Как показать токен?'},
    {target:'Внутри меню',question:'Открыть пункт?'},
    {target:'Обзор',question:'Придуманный раздел?'},
    {target:'Metrics',question:'https://example.com'},
    {target:'Metrics',question:'Как проверить время ответа?'},
  ] })
  evidence.add({op:'inspect',tab:0},{tab:0,items:[
    {role:'tab',label:'Traces',active:true},{role:'tab',label:'Logs'},{role:'tab',label:'Metrics'},
    {role:'button',label:'Запросы'},{role:'button',label:'Secret'},
    {role:'button',label:'Меню',menu:[{role:'button',label:'Внутри меню'}]},
  ]})
  assert.deepEqual(Array.from(evidence.check(proposal()).nextTopics, t=>t.target), ['Logs','Metrics'])
  assert.equal(evidence.check({steps:[{...step},{...step}]}).nextTopics[0].target,'Traces')
  assert.equal(evidence.check({text:'Текст',steps:[],nextTopics:proposal().nextTopics}).nextTopics,undefined)
  evidence.add({op:'inspect',tab:0},{reason:'changed'})
  assert.equal(evidence.check(proposal()).nextTopics,undefined)
})
test('local landmarks stay in their observed tab, away from agent observations and new lessons', () => {
  const env = context({location:{protocol:'https:'}})
  env.load('ui/panel.js')
  env.load('ui/steps.js')
  const e = env.HostessEvidence()
  for (const [tab,name] of ['Profile','Newsletter'].entries()) {
    const data = {tab,localPage:{tab:700+tab,windowId:1,document:'doc'+tab,page:'page'+tab},items:[
      {role:'button',label:'Save',localAnchor:{role:'button',blocks:[name],peers:['Cancel'],names:['Save']}},
    ]}
    e.add({op:'inspect',tab},data)
    assert.ok(!JSON.stringify(data).includes(name))
  }
  const step = browserTab => ({event:'manual',target:'Save',browserTab})
  const result = e.check({steps:[step(0),step(1),step(0)]})
  assert.deepEqual(result.steps.map(s => env.HostessSteps.normalize(s).anchor.blocks[0]),['Profile','Newsletter','Profile'])
  const old = result.steps[0]
  assert.equal(env.HostessEvidence().check({steps:[old]}).steps[0].anchor,undefined)
})

test('a verified section heading can replace a shared action as the transition check', () => {
  const env = context({location:{protocol:'https:'}})
  env.load('ui/panel.js')
  env.load('ui/steps.js')
  for (const variant of ['unique', 'duplicate', 'different', 'preview', 'stale']) {
    const e = env.HostessEvidence()
    e.add({op:'inspect',tab:0}, {tab:0,items:[
      {role:'a',label:'Executions',target:'route'},
      {role:'button',label:'Execute'},
    ]})
    const h1 = {role:'h1',label:variant === 'different' ? 'Login' : 'Executions'}
    e.add({op:'open',target:'route',tab:0}, {tab:32,navigation:variant === 'preview'?'menuPreview':'isolated',
      items:[h1, ...(variant === 'duplicate'?[h1]:[]), {role:'button',label:'Execute'}]})
    if (variant === 'stale') e.add({op:'inspect',tab:0},{reason:'changed',error:'stale'})
    const result = e.check({steps:[{event:'click',target:'Executions',check:'Execute',checkHeading:true}]})
    const step = env.HostessSteps.normalize(result.steps[0])
    assert.equal(step.check, variant === 'unique' ? 'Executions' : 'Execute', variant)
    assert.equal(!!step.checkHeading, variant === 'unique', variant)
  }
})

test('an unverified browser tab never highlights a namesake on the selected page', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  env.load('ui/steps.js')
  const e = env.HostessEvidence()
  function read(tab, label, windowId = 1) {
    e.add(
      { op: 'inspect', tab },
      {
        tab,
        localPage: { tab: 100 + tab, windowId, document: 'doc' + tab, page: 'page' + tab },
        items: [{ role: 'button', label }],
      },
    )
  }
  read(0, 'Notifications')
  read(1, 'Notifications')
  read(2, 'Notifications', 2)
  read(4, 'Log details')
  const step = (browserTab, event = 'manual') => ({
    target: 'Notifications',
    also: 'Уведомления',
    browserTab,
    event,
    why: 'Кнопка найдена.',
  })
  for (const invalid of [step(2), step(3), step(4), step(1, 'click')]) {
    const result = e.check({ steps: [step(0), step(1), invalid, step(0)] })
    assert.deepEqual(
      Array.from(result.guides, (g) => g.tab),
      [100, 101, 101, 100],
    )
    assert.equal(result.steps[1].target, 'Notifications')
    const message = env.HostessSteps.normalize(result.steps[2])
    assert.equal(message.target, '')
    assert.equal(message.also, '')
    assert.equal(message.event, 'manual')
    assert.equal(message.highlight, 'none')
    assert.match(message.instruction, /Не удалось проверить вкладку/)
    assert.match(message.why, /Notifications/)
    assert.doesNotMatch(message.why, /найдена/)
    assert.equal(result.steps[3].target, 'Notifications')
  }
})
test('signed-in tab structure binds the new panel even with a visible namesake', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  for (const inline of [true, false]) {
    const e = env.HostessEvidence()
    const menu = [{ label: 'Notifications' }]
    e.add(
      { op: 'inspect', tab: 0 },
      {
        tab: 0,
        items: [
          { label: 'History', role: 'tab', target: 'h', menu: inline ? menu : undefined },
          { label: 'Flows', role: 'tab', active: true },
          { label: 'Notifications', role: 'button' },
        ],
      },
    )
    if (!inline) e.add({ op: 'open', target: 'h' }, { tab: 0, items: menu, navigation: 'menuPreview' })
    const steps = [
      { target: 'History', event: 'click' },
      { target: 'Notifications', event: 'manual' },
    ]
    e.check({ steps })
    assert.equal(steps[1].section, 'History')
    assert.equal(steps[1].menuCheck, 'preview')
    assert.match(steps[1].why, /Не удалось проверить, открывается ли этот пункт/)
  }
})
test('a guest toolbar is not proof of a signed-in item hidden under the same tab', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  const e = env.HostessEvidence()
  e.add({ op: 'inspect', tab: 0 }, { tab: 0, items: [
    { label: 'History', role: 'tab', target: 'h' }, { label: 'Flows', role: 'tab', active: true },
    { label: 'Notifications', role: 'button' },
  ] })
  e.add({ op: 'open', target: 'h', tab: 0 }, { tab: 32, navigation: 'isolated',
    items: [{ label: 'Notifications' }, { label: 'News', appeared: true }],
    pageMenu: [{ label: 'Notifications' }, { label: 'News' }, { label: 'Team calendar' }],
  })
  for (const target of ['Notifications', 'Team calendar', 'News']) {
    const steps = [{ target: 'History', event: 'click' }, { target, event: 'manual' }]
    e.check({ steps })
    assert.equal(steps[1].section, 'History')
    assert.equal(steps[1].menuCheck === 'preview', target !== 'News')
    assert.equal(/проверить, открывается/.test(steps[1].why), target !== 'News')
  }
})
test('an earlier target is assigned to its own section, including a verified return path', () => {
  for (const explicit of [true, false]) {
    const env = context({ location: { protocol: 'https:' } })
    env.load('ui/panel.js')
    env.load('ui/steps.js')
    const e = env.HostessEvidence()
    e.add(
      { op: 'inspect', tab: 0 },
      {
        tab: 0,
        items: [
          { role: 'tab', label: 'Flows', active: true },
          { role: 'tab', label: 'Executions', target: 'open' },
          { role: 'button', label: 'Notifications' },
        ],
      },
    )
    e.add(
      { op: 'open', target: 'open' },
      {
        tab: 1,
        items: [
          { role: 'tab', label: 'Flows', target: 'back' },
          { role: 'tab', label: 'Executions', active: true },
          { role: 'button', label: 'Log details' },
        ],
      },
    )
    const steps = [
      { target: 'Executions', event: 'click' },
      { target: 'Log details', event: 'manual' },
    ]
    if (explicit) steps.push({ target: 'Flows', event: 'click' })
    steps.push({ target: 'Notifications', event: 'manual', section: 'Fake' })
    e.check({ steps })
    assert.equal(steps[1].section, 'Executions')
    assert.equal(env.HostessSteps.normalize(steps.at(-1)).section, 'Flows')
    assert(!steps.at(-1).why)
  }
})
test('an independently checked section is reused only for the same confirmed navigation target', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  for (const variant of ['verified', 'different', 'inactive', 'preview']) {
    const e = env.HostessEvidence()
    const strip = (prefix, selected) => ['Home', 'Work', 'Reports'].map(label => ({
      role: 'tab', label, active: selected === label, target: prefix + label,
      localRoute: prefix === 'work' && variant === 'different' ? 'other-' + label : label,
    }))
    const start = { tab: 0, items: strip('home', 'Home') }
    e.add({ op: 'inspect', tab: 0 }, start)
    assert(!JSON.stringify(start).includes('localRoute'))
    e.add({ op: 'open', tab: 0, target: 'homeWork' }, {
      tab: 32, items: strip('work', 'Work'), navigation: 'isolated',
    })
    e.add({ op: 'open', tab: 0, target: 'homeReports' }, {
      tab: 33, items: [...strip('reports', variant === 'inactive' ? 'Home' : 'Reports'), { label: 'Summary' }],
      navigation: variant === 'preview' ? 'menuPreview' : 'isolated',
    })
    const steps = [
      { target: 'Work', event: 'click' },
      { target: 'Reports', event: 'click' },
      { target: 'Summary', event: 'manual' },
    ]
    e.check({ steps })
    if (variant === 'verified') {
      assert.equal(steps[2].section, 'Reports')
      assert(!steps[2].why)
    } else assert.equal(steps[2].unverified, true, variant)
  }
})

test('a guest view missing its sidebar keeps the original section proof after an explicit return', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  const e = env.HostessEvidence()
  e.add(
    { op: 'inspect', tab: 0 },
    {
      tab: 0,
      items: [
        { role: 'a', label: 'Flows', active: true },
        { role: 'a', label: 'Executions', target: 'go' },
        { role: 'button', label: 'Notifications' },
      ],
    },
  )
  e.add({ op: 'open', target: 'go' }, { tab: 1, items: [{ role: 'button', label: 'Sort by State' }] })
  const steps = [
    { target: 'Executions', event: 'click' },
    { target: 'Sort by State', event: 'manual' },
    { target: 'Flows', event: 'click' },
    { target: 'Notifications', event: 'manual', why: 'Её наличие в Flows подтверждено.' },
    { target: 'Missing', event: 'manual', why: 'Её наличие подтверждено.' },
  ]
  e.check({ steps })
  assert.match(steps[2].why, /Не удалось проверить путь обратно/)
  assert.equal(steps[3].section, 'Flows')
  assert.equal(steps[3].why, 'Её наличие в Flows подтверждено.')
  assert.equal(steps[4].unverified, true)
  assert.equal(steps[4].why, '')
})
test('return destination proof stays separate from the guest menu and the real destination controls', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  for (const variant of ['verified', 'other', 'unverified', 'stale']) {
    const e = env.HostessEvidence()
    e.add({op:'inspect', tab:0}, {tab:0, items:[
      {role:'a',label:'Flows',active:true,returnLink:true,target:'back'},
      {role:'a',label:'Executions',target:'go'},
      {role:'button',label:'Notifications'},
    ]})
    e.add({op:'open',tab:0,target:'go'}, {navigation:'isolated',tab:32,items:[{role:'h1',label:'Executions'}]})
    e.add({op:'open',tab:variant === 'other' ? 32 : 0,target:'back'}, {navigation:'isolated',tab:33,
      returnVerified:variant !== 'unverified',items:[{role:'h1',label:'Flows'},{role:'button',label:'Guest tools'}]})
    if (variant === 'stale') e.add({op:'inspect',tab:0},{error:'stale',reason:'changed'})
    const steps = [
      {event:'click',target:'Executions'},
      {event:'click',target:'Flows',returnLink:true},
      {event:'manual',target:'Notifications'},
      {event:'manual',target:'Guest tools'},
    ]
    e.check({steps})
    assert.equal(!!steps[1].returnLink, variant === 'verified')
    assert.match(steps[1].why, variant === 'verified' ? /«Notifications»/ : /Не удалось проверить путь обратно/)
    assert.equal(steps[2].section, 'Flows')
    assert.equal(steps[3].unverified, true)
  }
})

test('a partial workflow stays qualified in short answers and lessons after reading more controls', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  env.load('ui/steps.js')
  const e = env.HostessEvidence()
  e.add({op:'inspect', tab:0}, {tab:0, workflow:{ truncated:true, limits:['tasks'] },
    items:[{role:'task',label:'Build report'}],next:80})
  e.add({op:'inspect', tab:0, offset:80}, {tab:0,items:[]})
  const partial = 'Вижу только часть процесса.'
  const text = e.check({ text: 'Здесь создаётся отчёт.' }).text
  assert.equal(text, partial + ' Здесь создаётся отчёт.')
  assert.equal(e.check({ text }).text, text)
  const step = e.check({ steps:[{target:'Build report', event:'manual', instruction:'Отчёт', why:'а'.repeat(400)}] }).steps[0]
  assert(env.HostessSteps.normalize(step).why.startsWith(partial))
  assert.equal(env.HostessEvidence().check({ text:'Обзор' }).text, 'Обзор')
})

test('the same reduced URL is explained once on a nested path', () => {
  const env = context({location:{protocol:'https:'}})
  env.load('ui/panel.js')
  const e = env.HostessEvidence()
  e.add({op:'inspect',tab:0}, {tab:0,items:[{label:'Tools', target:'first'}]})
  e.add({op:'open',tab:0,target:'first'}, {tab:32,navigation:'isolated',simplified:true,
    items:[{label:'Print options',target:'second'}]})
  e.add({op:'open',tab:32,target:'second'}, {tab:33,navigation:'isolated',simplified:true,
    items:[{label:'Proof colors'}]})
  const steps = ['Tools','Print options','Proof colors'].map((target,i) => ({
    target,event:i===2?'manual':'click',why:'Пояснение',
  }))
  e.check({steps})
  assert.equal(steps[0].menuCheck, 'simplified')
  assert.match(steps[0].why, /пункты могут отличаться/)
  assert.equal(steps[1].why,'Пояснение')
  assert.equal(steps[2].why,'Пояснение')
})

test('workflow size is bounded by UTF-8 bytes even for long labels, preserving controls and partial status', () => {
  const env = context({location:{protocol:'https:'}})
  env.load('ui/panel.js')
  const e = env.HostessEvidence()
  const name = 'Длинное название раздела'.repeat(3)
  const value = {tab:0, items:Array.from({length:80}, () => ({role:'button',label:name})),
    workflow:{ nodes:Array(40).fill(name), edges:Array(50).fill({from:name, to:name}),
      tasks:Array(60).fill({id:name,type:name}),icons:Array(40).fill({label:name,type:name}) }}
  assert(Buffer.byteLength(JSON.stringify(value)) > 48000)
  e.add({op:'inspect',tab:0}, value)
  assert(Buffer.byteLength(JSON.stringify(value)) < 48000)
  assert.equal(value.items.length, 80)
  assert(value.workflow.truncated && value.workflow.limits.includes('size'))
  assert.match(e.check({ text:'Разбор' }).text, /^Вижу только часть процесса/)
})

test('a browser Back instruction restores the observed section only for an unambiguous return', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  env.load('ui/steps.js')
  for (const variant of ['return', 'absent', 'sibling', 'ambiguous', 'similar', 'other tab', 'unrelated']) {
    const e = env.HostessEvidence()
    const control = { role: 'button', label: 'Notifications' }
    const items = [
      { role: 'a', label: 'Flows', active: true },
      { role: 'a', label: 'Executions', target: 'go' },
    ]
    if (variant !== 'absent' && variant !== 'sibling') items.push(control)
    if (variant === 'ambiguous') items.push({ role: 'tab', label: 'Other', active: true })
    if (variant === 'sibling') items.push({ role: 'tab', label: 'Logs', target: 'logs' })
    e.add({ op: 'inspect', tab: 0 }, { tab: 0, items })
    if (variant === 'sibling') e.add({ op: 'open', tab: 0, target: 'logs' }, { tab: 33, items: [control] })
    e.add({ op: 'open', tab: 0, target: 'go' }, {
      tab: 32, navigation: 'isolated', items: [{ role: 'h1', label: 'Executions' }, { label: 'Add filters' }],
    })
    const instruction = variant === 'unrelated' ? 'Обратите внимание на кнопку «Назад» в Flows' :
      'Вернитесь в ' + (variant === 'similar' ? 'Workflows' : 'Flows') + ' кнопкой «Назад» браузера'
    const steps = [
      { target: 'Executions', event: 'click' },
      { target: 'Add filters', event: 'manual' },
      { instruction, event: 'manual', target: '', also: '', check: '' },
      { target: 'Notifications', event: 'manual', browserTab: variant === 'other tab' ? 1 : 0 },
    ]
    e.check({ steps })
    const back = env.HostessSteps.normalize(steps[2])
    if (variant === 'return') {
      assert.equal(back.target, 'Flows')
      assert.equal(back.event, 'click')
      assert.equal(back.highlight, 'outline')
      assert.equal(steps[3].section, 'Flows')
      assert(!steps[3].why)
    } else {
      assert.equal(back.event, 'manual', variant)
      assert(!steps[3].section, variant)
    }
  }
})
test('an observed route heading disambiguates shared filters without an anonymous sidebar', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  const e = env.HostessEvidence()
  e.add(
    { op: 'inspect', tab: 0 },
    {
      tab: 0,
      items: [
        { role: 'a', label: 'Flows', active: true },
        { role: 'a', label: 'Executions', target: 'go' },
        { role: 'button', label: 'Add filters' },
        { role: 'button', label: 'Notifications' },
      ],
    },
  )
  e.add(
    { op: 'open', target: 'go' },
    {
      tab: 1,
      items: [
        { role: 'h1', label: 'Executions' },
        { role: 'button', label: 'Add filters' },
      ],
    },
  )
  const steps = [
    { target: 'Executions', event: 'click' },
    { target: 'Add filters', event: 'manual' },
    { target: 'Flows', event: 'click' },
    { target: 'Notifications', event: 'manual' },
  ]
  e.check({ steps })
  assert.equal(steps[1].section, 'Executions')
  assert.equal(steps[3].section, 'Flows')
})
test('flow visual uses only unambiguous observed neighbours from the selected page', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  env.load('ui/steps.js')
  const e = env.HostessEvidence()
  const nodes = ['Source', 'Review', 'Report', 'Log', 'Ambiguous', 'Ambiguous']
  const edges = [
    { from: 'Source', to: 'Review' },
    { from: 'Review', to: 'Report' },
    { from: 'Review', to: 'Log' },
    { from: 'Review', to: 'Private' },
    { from: 'Review', to: 'Ambiguous' },
  ]
  const items = nodes.map((label) => ({ label, role: 'task' }))
  e.add({ op: 'inspect', tab: 0 }, { tab: 0, items, workflow: { nodes, edges } })
  e.add({ op: 'inspect', tab: 1 }, { tab: 1, items, workflow: { nodes, edges: [] } })
  const step = { target: 'Review', event: 'manual', challenge: 'relationship', visual: 'flow' }
  const render = (input) => env.HostessSteps.normalize(e.check({ steps: [input] }).steps[0]).connections
  assert.deepEqual(structuredClone(render({ ...step })), {
    center: 'Review',
    incoming: ['Source'],
    outgoing: ['Report', 'Log'],
  })
  assert.equal(
    render({
      ...step,
      target: 'Ambiguous',
      connections: { center: 'Ambiguous', incoming: ['Other'], outgoing: [] },
    }),
    undefined,
  )
  assert.equal(
    env.HostessSteps.normalize({
      ...step,
      connections: { center: 'Review', incoming: ['<a>'], outgoing: [] },
    }).connections,
    undefined,
  )
})
function session() {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  const e = env.HostessEvidence()
  e.add(
    { op: 'inspect', tab: 0 },
    {
      tab: 0,
      items: [
        { label: 'Menu', target: 'm' },
        { label: 'About', target: 'a' },
        { label: 'Help', menu: [{ label: 'Tutorial' }] },
      ],
    },
  )
  e.add({ op: 'open', target: 'm' }, { tab: 1, items: [{ label: 'Tools', target: 't' }] })
  e.add({ op: 'open', target: 't' }, { tab: 1, items: [{ label: 'Color mixer' }] })
  e.add({ op: 'inspect', tab: 5 }, { tab: 5, items: [{ label: 'Private' }] })
  e.add({ op: 'open', target: 'a' }, { navigation: 'menuPreview', tab: 0, items: [{ label: 'Team' }] })
  return (...labels) =>
    e
      .check({
        steps: labels.map((target, i) => ({
          target,
          why: 'Объяснение',
          event: i === labels.length - 1 ? 'manual' : 'click',
        })),
      })
      .steps.map((step) => step.unverified ? null : step.why)
}
test('the step must be observed along the stated path, not in a sibling or another tab', () => {
  const explain = session()
  assert.deepEqual(explain('Menu', 'Tools', 'Color mixer'), Array(3).fill('Объяснение'))
  for (const labels of [['About', 'Tools'], ['Menu', 'Color mixer'], ['Tools'], ['Private'], ['Imaginary']])
    assert.equal(explain(...labels).at(-1), null)
})
test('a verified hover supersedes an unnecessary click and preserves the child evidence', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  const evidence = env.HostessEvidence()
  evidence.add({ op: 'inspect', tab: 0 }, { tab: 0, items: [{ label: 'Library', target: 'key' }] })
  evidence.add({ op: 'open', target: 'key' }, { tab: 1, gesture: 'hover', items: [{ label: 'Archive' }] })
  for (const event of ['hover', 'click']) {
    const steps = [
      { target: 'Library', event, instruction: 'Наведите указатель на Library' },
      { target: 'Archive', event: 'manual' },
    ]
    evidence.check({ steps })
    assert.equal(steps[0].event, 'hover')
    assert.match(steps[0].instruction, /Наведите/)
    assert(!steps[1].why)
  }
})
test('a structural menu result is distinguished from an observed transition', () => {
  const explain = session()
  for (const labels of [
    ['About', 'Team'],
    ['Help', 'Tutorial'],
  ])
    assert.match(explain(...labels).at(-1), /Не удалось проверить, открывается ли этот пункт/)
})
test('an anonymized replay is identified on the right branch', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  const e = env.HostessEvidence()
  e.add({ op: 'inspect', tab: 0 }, { tab: 0, items: [{ label: 'Help', target: 'a' }] })
  e.add(
    { op: 'open', target: 'a' },
    { tab: 2, navigation: 'sessionReplay', items: [{ label: 'Private', target: 'b' }] },
  )
  e.add({ op: 'open', target: 'b' }, { tab: 3, navigation: 'sessionReplay', items: [{ label: 'Example' }] })
  const steps = ['Help', 'Private', 'Example'].map((target) => ({ target, event: 'click', menuCheck: 'preview' }))
  steps[1].why = 'Здесь хранятся личные заметки.'
  e.check({ steps })
  assert.deepEqual(steps.map(s => s.menuCheck), [undefined, 'replay', 'replay'])
  assert.equal(steps[1].why, 'Здесь хранятся личные заметки.')
  assert(!steps[2].why)
})
test('a local filter advances to its own results, including a newly revealed graph', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  const e = env.HostessEvidence()
  e.add({ op: 'inspect', tab: 0 }, { tab: 0, items: [{ role: 'search', label: 'Filter', target: 'id' }] })
  e.add(
    { op: 'open', tab: 0, target: 'id', filter: 'theme' },
    {
      tab: 1,
      gesture: 'filter',
      items: [{ label: 'Show' }, { label: 'Review' }],
      workflow: { nodes: ['Show', 'Review'], edges: [{ from: 'Show', to: 'Review' }] },
    },
  )
  const result = e.check({
    steps: [
      { target: 'Filter', event: 'click' },
      { target: 'Show', event: 'manual', visual: 'flow', why: 'flow' },
    ],
  })
  assert.equal(result.steps[0].event, 'manual')
  assert.match(result.steps[0].instruction, /theme/)
  assert.equal(result.steps[1].why, 'flow')
  assert.deepEqual([...result.steps[1].connections.outgoing], ['Review'])
})

test('canvas proof stays local, matches a single node and cannot be invented by the planner', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  env.load('ui/steps.js')
  const e = env.HostessEvidence()
  const hash = 'a'.repeat(64),
    box = [0.2, 0.5, 0.3, 0.1]
  const nodes = [
    { label: 'Start', box },
    { label: 'Check', box },
    { label: 'check', box },
  ]
  e.add({ op: 'inspect', tab: 0 }, { tab: 0, items: [{ label: 'Board', target: 'handle', role: 'diagram' }] })
  const data = {
    tab: 0,
    navigation: 'canvas',
    board: { hash, nodes },
    items: nodes.map((n) => ({ role: 'task', label: n.label })),
  }
  e.add({ op: 'open', tab: 0, target: 'handle' }, data)
  assert.equal(data.board, undefined)
  const run = (target, event = 'manual') =>
    env.HostessSteps.normalize(
      e.check({ steps: [{ target, event, board: { hash: 'b'.repeat(64), box } }] }).steps[0],
    ).board
  assert.deepEqual(structuredClone(run('Start')), { hash, box })
  assert.equal(run('Check'), undefined)
  assert.equal(run('Invented'), undefined)
  assert.equal(run('Start', 'click'), undefined)
})

test('timeout retains only one verified path and discards it if the document changed', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  const e = env.HostessEvidence()
  const read = (op, tab, target, next, items, navigation) =>
    e.add({ op, tab, target }, { tab: next, navigation, items })
  read('inspect', 0, null, 0, [
    { label: 'Views', target: 'v' },
    { label: 'Other', target: 'x' },
  ])
  assert.equal(e.timeout(), undefined)
  read('open', 0, 'v', 1, [{ label: 'Palette ⟦Layout⟧', target: 'p' }], 'isolated')
  read('open', 1, 'p', 2, [{ label: 'Secrets', target: 's' }], 'isolated')
  read('open', 2, 's', 3, [], 'menuPreview')
  read('open', 0, 'x', 4, [], 'isolated')
  assert.match(e.timeout(), /«Views» → «Palette \(Layout\)»/)
  assert.doesNotMatch(e.timeout(), /Secrets|Other/)
  e.add({ op: 'inspect', tab: 0 }, { error: 'stale', reason: 'changed' })
  assert.equal(e.timeout(), undefined)
})

test('a table overview is a read-only group rather than a sortable button', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  const e = env.HostessEvidence()
  const label = 'Flow · State · Duration ⟦Столбцы⟧'
  e.add({ op: 'inspect', tab: 0 }, { tab: 0, items: [{ label, role: 'columnheaders' }] })
  const step = { target: label, also: 'Sort by State', event: 'click' }
  e.check({ steps: [step] })
  assert.equal(step.event, 'manual')
  assert.equal(step.also, '')
})

test('a general header hint uses the only observed row, or asks for a local match in the known section', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  function resolve(rows, event = 'manual', target = 'Table headers', section = true) {
    const e = env.HostessEvidence()
    const items = rows.map(label => ({ role: 'columnheaders', label }))
    if (section) items.push({ label: 'Reports', role: 'tab', active: true })
    e.add({ op: 'inspect', tab: 0 }, { tab: 0, items })
    return e.check({ steps: [{ target, event, instruction: 'Посмотрите на заголовки таблицы' }] }).steps[0]
  }
  const a = 'Flow · State ⟦Столбцы⟧'
  assert.equal(resolve([a]).target, a)
  assert.equal(resolve([]).section, 'Reports')
  assert.equal(resolve([]).target, 'Заголовки таблицы ⟦Столбцы⟧')
  assert.equal(resolve([a, 'Type · Date ⟦Столбцы⟧']).target, 'Table headers')
  assert.equal(resolve([a], 'click').target, 'Table headers')
  assert.equal(resolve([], 'manual', 'Headers', false).target, 'Headers')
  assert.equal(resolve([a], 'manual', 'Header ⟦Queue⟧').target, 'Header ⟦Queue⟧')
})

test('a denied inspection keeps text but never starts a false lesson, recovery is explicit', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  const evidence = env.HostessEvidence()
  const read = { op: 'inspect', tab: 0 }
  evidence.add(read, { error: 'no access', needsAccess: true })
  evidence.add({ op: 'inspect', tab: 1 }, { tab: 1, items: [{ label: 'Flows' }] })
  assert.throws(() => evidence.check({ steps: [{ instruction: 'give access' }] }), { reason: 'siteAccess' })
  assert.equal(evidence.check({ text: 'Kestra' }).text, 'Kestra')
  const help = evidence.check({ source: 'https://example.org/help', steps: [{ target: 'Flows', event: 'manual' }] })
  assert.equal(help.fromHelp, true)
  assert.equal(help.steps[0].unverified, true)
  evidence.add(read, { tab: 0, items: [{ label: 'Flows' }] })
  assert.equal(evidence.check({ steps: [{ target: 'Flows', event: 'manual' }] }).steps[0].target, 'Flows')
})

test('section tours use direct verified siblings and keep a return for a local goal', () => {
  const env = context({ location: { protocol: 'https:' } })
  env.load('ui/panel.js')
  env.load('ui/steps.js')
  const goals = {
    explicit: 'Верни меня во Flows',
    final: 'В конце вернись во Flows',
    last: 'А в самом конце верни меня назад во Flows',
    'no-return': 'Не возвращайся во Flows между разделами',
    'no-back': 'Не надо каждый раз возвращаться назад во Flows',
    'no-loop': 'Пройди все разделы без возвратов назад',
    'all-returns': 'После каждого раздела вернись назад во Flows',
  }
  for (const variant of ['guest', ...Object.keys(goals), 'same', 'different', 'unverified', 'not-nav', 'changed']) {
    const e = env.HostessEvidence()
    const digest = Array(32).fill(42).join('-')
    const items = ['Flows', 'Executions', 'Logs'].map((label, i) => ({
      role: 'a', label, active: !i, target: label, returnLink: !i, localRoute: 'link-' + label,
      localSibling: i && variant !== 'not-nav' ? digest : undefined,
    }))
    items.push({role:'button', label:'Notifications'})
    e.add({op:'inspect',tab:0},{tab:0,items})
    assert(!JSON.stringify(items).includes('localSibling'))
    const extras = ['same', 'different'].includes(variant) ?
      [{ role:'a', label:'Logs', localRoute: variant === 'same' ? 'link-Logs' : 'other' }] : []
    e.add({op:'open',tab:0,target:'Executions'}, {navigation:'isolated',tab:32,
      items:[{role:'h1',label:'Executions'},...extras]})
    if (variant !== 'unverified')
      e.add({op:'open',tab:0,target:'Logs'}, {navigation:'isolated',tab:33,
        items:[{role:'h1',label:'Logs'},{role:'button',label:'Level'}]})
    e.add({op:'open',tab:0,target:'Flows'}, {navigation:'isolated',tab:34,
      returnVerified:true,items:[{role:'h1',label:'Flows'}]})
    if (variant === 'changed') e.add({op:'inspect',tab:0},{reason:'changed', error:'changed'})
    const click = target => ({event:'click',target})
    const steps = [click('Executions'),click('Flows'),click('Logs'),{event:'manual',target:'Level'},
      click('Flows'),{event:'manual',target:'Notifications'}]
    const lesson = e.check({steps}, goals[variant] || '')
    const direct = ['guest','same','final','last','no-return','no-back','no-loop'].includes(variant)
    assert.equal(lesson.steps.length, direct ? 5 : 6, variant)
    if (!direct) continue
    assert.deepEqual(lesson.steps.map(step => step.target), ['Executions','Logs','Level','Flows','Notifications'])
    assert.equal(lesson.steps[2].section, 'Logs')
    assert.equal(lesson.steps[4].section, 'Flows')
    assert(!lesson.steps.some(s => s.unverified))
    if (variant === 'guest') {
      const next = env.HostessSteps.normalize(lesson.steps[1])
      assert.equal(next.via, 'Flows')
      assert.equal(next.routeKey, digest)
    }
  }
})

test('an explanatory step anchors to the observed section without inventing a diagram or click', () => {
  const env = context({location:{protocol:'https:'}})
  env.load('ui/panel.js')
  env.load('ui/steps.js')
  const e = env.HostessEvidence()
  e.add({op:'inspect',tab:0},{tab:0,items:[{role:'a',label:'Flows',active:true}]})
  const result = e.check({steps:[
    {event:'manual',component:'context',instruction:'Разберитесь, из чего состоит автоматизация',
      details:'Inputs. Tasks. Outputs.', visual:'none',challenge:'context'},
    {event:'manual',target:'Columns',why:'У каждого запуска есть идентификатор.'},
  ]})
  const [contextStep, row] = result.steps.map(env.HostessSteps.normalize)
  assert.equal(contextStep.visual, 'none')
  assert.equal(contextStep.component, 'tooltip')
  assert.equal(contextStep.target, 'Flows')
  assert.equal(contextStep.event, 'manual')
  assert.equal(contextStep.highlight, 'outline')
  assert.equal(row.unverified, true)
  assert.equal(row.why,'У каждого запуска есть идентификатор.')
  const headings = env.HostessEvidence()
  headings.add({op:'inspect',tab:0},{tab:0,items:[{role:'h1',label:'Автоматизация'}]})
  const [heading] = headings.check({steps:[
    {event:'manual',component:'context',instruction:'Входные данные, задачи и результат'},
  ]}).steps
  assert.equal(heading.target, 'Автоматизация')
  assert.equal(heading.visual, undefined)
})
