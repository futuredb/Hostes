const { test } = require('node:test')
const assert = require('node:assert/strict')
const { context } = require('./helpers.cjs')
const schema = require('../../src/lesson.json').properties.steps.items
const env = context()
for (const file of ['pinterest.js', 'ui/steps.js', 'ui/visuals.js']) env.load(file)
const rules = env.HostessPinterest,
  steps = env.HostessSteps
test('a long tour fits the header and retains exact progress through the last step and replay', () => {
  const view = context({ document: { createElement: () => ({}) } })
  view.load('ui/steps.js')
  const progress = {
    clientWidth: 210,
    getAttribute: () => 'progressbar',
    setAttribute(name, value) { this[name] = value },
    replaceChildren(...marks) { this.marks = marks },
  }
  for (const i of [0, 86, 174, 175, 0]) {
    view.HostessSteps.progress(progress, i, 175)
    assert.equal(progress['aria-valuemax'], 175)
    assert.equal(progress['aria-valuenow'], Math.min(i + 1, 175))
    assert.equal(progress.marks.length, 21)
    assert.equal(progress.marks.findIndex(m => m.className === 'current'),
      i === 175 ? -1 : Math.floor(i * 21 / 175))
  }
  view.HostessSteps.progress(progress, 7, 14)
  assert.equal(progress.marks.length, 14)
  assert.equal(progress['aria-valuetext'], 'Шаг 8 из 14')
})

test('planner enums exactly match the renderer', () => {
  for (const k of ['component', 'highlight', 'visual', 'challenge']) {
    assert.deepEqual(schema.properties[k].enum, Array.from(steps[k + 's']))
  }
  assert.deepEqual([...schema.required].sort(), Object.keys(schema.properties).sort())
  assert.equal(schema.additionalProperties, false)
})

test('only a first manual untargeted step can be modal', () => {
  for (const component of steps.components) {
    const s = { component, event: 'manual', details: 'Объяснение' }
    const first = steps.normalize(s)
    assert.equal(first.component, steps.isModal(s) ? 'intro' : 'context')
    assert.equal(steps.normalize(s, 1).component, 'context')
    assert.equal(steps.normalize({ ...s, event: 'click' }).component, 'context')
    assert.equal(
      steps.normalize({ ...s, target: 'Flows' }).component,
      component === 'message' ? 'message' : 'tooltip',
    )
    assert.equal(first.highlight, 'none')
  }
})

test('bounded Unicode fields, safe events and manual fallback', () => {
  for (const event of ['click', 'hover', 'change', 'focus', 'submit', 'manual']) {
    const fields = {
      instruction: '🔥'.repeat(300),
      why: 'я'.repeat(401),
      event,
      target: ' X ',
      also: 'Y',
      check: 'с'.repeat(111),
      details: 'я'.repeat(4000),
      style: 'private',
      html: 'private',
      selector: 'private',
    }
    const step = steps.normalize(fields)
    assert.equal(step.target, 'X')
    assert.equal(step.event, event === 'submit' ? 'manual' : event)
    assert.equal(steps.normalize({ event }).event, 'manual')
    assert.equal(Array.from(step.instruction).length, 240)
    assert.equal(step.why.length, 400)
    assert.equal(step.details.length, 3200)
    assert.equal(step.check.length, 100)
    assert.doesNotMatch(JSON.stringify(step), /private/)
  }
})

test('instructions, modal, last step and replay use the corresponding control', () => {
  assert.equal(steps.nextLabel(null, 3, 3), 'Повторить')
  assert.equal(steps.nextLabel({ component: 'intro' }, 0, 3), 'Начать')
  assert.equal(steps.nextLabel({ event: 'click' }, 0, 3), 'Я сделал')
  assert.equal(steps.nextLabel({ event: 'manual' }, 1, 3), 'Далее')
  assert.equal(steps.nextLabel({ event: 'manual' }, 2, 3), 'Готово')
})

test('illustrations and palette inputs remain data only', () => {
  const img = { id: 'test', alt: 'example', src: 'data:image/png;base64,AA==' }
  assert(steps.validImage(img))
  for (const src of [
    'javascript:x',
    'https://example.org/image.png',
    'data:image/svg+xml;base64,AAAA',
    'data:image/png;base64,' + 'a'.repeat(262144),
  ])
    assert(!steps.validImage({ ...img, src }))
  const drawing = [{shape:'disc',points:[40,30,12],tone:'primary',motion:'appear',text:'1'}]
  for (const challenge of steps.challenges) {
    for (const visual of steps.visuals) {
      const step = steps.normalize({ challenge, visual, drawing, image: img, imageBrief: 'rough' })
      if (challenge === 'direct' || challenge === 'context') {
        assert.equal(step.visual, 'none')
        assert.equal(step.image, undefined)
        assert.equal(step.imageBrief, '')
      } else assert.equal(step.visual, visual === 'flow' && challenge !== 'relationship' ? 'none' : visual)
    }
  }
  const valid = {challenge:'result',visual:'vector',drawing}
  const first = steps.normalize(valid)
  drawing[0].points[0] = 70
  assert.equal(first.drawing[0].points[0],40)
  assert.equal(steps.normalize(valid).drawing[0].points[0],70)
  for (const bad of [{tone:'url(red)'},{shape:'script'},{motion:'spin'},{text:'<img>'},
      {points:[30,200,5]},{points:[30,30,50]},{points:[0,NaN,2]}]) {
    assert.equal(steps.normalize({...valid,drawing:[{...drawing[0],...bad}]}).visual,'none')
  }
  assert.equal(steps.normalize({...valid,drawing:Array(41).fill(drawing[0])}).visual,'none')
  const pair = ['#234567', '#abcdef']
  assert.deepEqual(env.HostessVisuals.normalize(pair), pair)
  assert.deepEqual(Array.from(env.HostessVisuals.normalize(['red', 'url(private)'])), ['#202020', '#858585'])
})

test('only read-only instructions can have a bounded set of additional targets', () => {
  const base = {target:'With errors',also:'С ошибками',event:'manual',relatedTargets:['Tags','Metadata','All filters']}
  const step = steps.normalize(base)
  assert.deepEqual(Array.from(steps.normalize(step).relatedTargets),base.relatedTargets)
  assert.equal(step.also,'')
  for (const bad of [{event:'click'}, {event:'hover'}, {check:'Done'}, {target:''},
      {relatedTargets:['Tags','tags']}, {relatedTargets:['With errors']},
      {relatedTargets:['A','B','C','D']}, {relatedTargets:[null]}])
    assert.equal(steps.normalize({...base,...bad}).relatedTargets,undefined)
})

test('only bounded curves, bands, rings, ovals and rounded rectangles reach the renderer', () => {
  const valid = (shape,points,tone='shade') => steps.normalize({challenge:'relationship',visual:'vector',
    drawing:[{shape,points,tone,motion:'still',text:''}]}).visual === 'vector'
  assert(valid('contour',Array(50).fill(38),'tint'))
  assert(valid('oval',[112,59,60,41]))
  assert(valid('ring',[112,59,32,5]))
  assert(valid('round',[12,32,44,24,8]))
  assert(valid('band',[20,16,40,48,5]))
  assert(valid('band',[20,16,50,18,22,60,40,48,5]))
  assert(!valid('contour',Array(48).fill(1)))
  assert(!valid('contour',Array(56).fill(1)))
  assert(!valid('area',Array(50).fill(1)))
  assert(!valid('band',[20,16,40,48,25]))
  assert(!valid('ring',[112,59,32,32]))
  assert(!valid('oval',[112,59,60,62]))
  assert(!valid('round',[12,32,44,88,8]))
})

test('Pinterest handoff is HTTPS-only and route and action specific', () => {
  for (const url of [
    'http://pinterest.com/settings',
    'https://pinterest.com.example.org/settings',
    'https://notpinterest.com/settings',
    'https://pinterest.com/settings-fake',
  ])
    assert.equal(rules.isSettings(new URL(url)), false)
  assert(rules.isSettings(new URL('https://ru.pinterest.com/settings/edit-profile')))
  const key = (target, instruction = '', event = 'click') => rules.key({ target, instruction, event })
  assert.equal(key('Настройки и поддержка'), 'support')
  assert.equal(key('Меню', 'Слева'), 'support')
  assert.equal(key(' Settings '), 'settings')
  assert.equal(key('Edit profile'), 'edit')
  assert.equal(key('Изменить'), '')
  assert.equal(key('Изменить', 'Изменить аватар'), 'photo')
  assert.equal(key('Choose photo'), 'choose')
  assert.equal(key('Choose photo', '', 'manual'), '')
})

test('guided explanations can highlight without asking the user to perform an action', () => {
  const step = steps.normalize({target:'Executions', event:'manual', challenge:'relationship', visual:'flow'})
  assert.equal(step.component, 'tooltip')
  assert.equal(step.visual, 'flow')
  assert.equal(steps.nextLabel(step,0,2),'Далее')
  assert.equal(steps.nextLabel(step,1,2),'Готово')
})
