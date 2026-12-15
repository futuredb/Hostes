const { test } = require('node:test')
const assert = require('node:assert/strict')
const { context, event } = require('./helpers.cjs')

test('SPA defaults are local, preserving explicit filters, route and origin across unrelated products', () => {
  const env = context()
  env.load('observe.js')
  env.load('visit.js')
  const site = 'https://studio.test'
  const same = (requested, actual) => env.hostessStudyDestination(site+actual,site+requested,site)
  assert(same('/reports','/reports?time_range=past30days&size=100&height=small&logsType=threads'))
  assert(same('/tickets?lane=assigned','/tickets/?density=compact&lane=assigned&olderThan=2026-04-01'))
  assert(same('/#/boards?sortBy=due','/#/boards?batch=50&sortBy=due&facets=%7B%22flags%22%3A%5B%22newest%22%5D%7D'))
  assert(same('/library','/library?columns%5B0%5D=priority&displayHints=%5B%5D'))
  for (const descriptor of [{id:'start_time',desc:true},{field:'lastUpdate',direction:'DESC'},
    {column:'ticket.order_date',order:'ascending'}]) {
    const dest = '/ledger?sortModel='+encodeURIComponent(JSON.stringify([descriptor]))
    assert(same('/ledger',dest))
  }
  assert(same('/books','/books?sortBy=order_date&order=asc'))
  for (const descriptor of [{id:'start_time'},{field:'delete',direction:'asc'},
    {id:'start_time',desc:true,action:'delete'},{id:'authToken',desc:true}])
    assert(!same('/books','/books?sortModel='+encodeURIComponent(JSON.stringify([descriptor]))))
  for (const dest of ['/tickets?lane=other','/tickets','/other?lane=assigned',
    '/tickets?lane=assigned&lane=other','/tickets?lane=assigned&action=delete',
    '/tickets?lane=assigned&redirect=https%3A%2F%2Foutside.test','/tickets?lane=assigned&tab=logout',
    '/tickets?lane=assigned&params=%7B%22token%22%3A%22secret%22%7D',
    '/tickets?lane=assigned&recordId=123','/tickets?lane=assigned&authToken=abc'])
    assert(!same('/tickets?lane=assigned',dest),dest)
  assert(!same('/#/boards?sortBy=due','/#/cards?sortBy=due'))
  assert(!env.hostessStudyDestination('https://other.test/orders',site+'/orders',site))
  assert(!env.hostessRoute(site+'/orders?displayHints=[]',site))
})

test('only a pinned study can tolerate additional display settings in the same route', () => {
  const env = context()
  env.load('observe.js')
  env.load('visit.js')
  const page = 'https://studio.test/workspace/boards?filter=mine'
  const keep = (url, id = 5) => env.hostessStudyReflow(id, page, url)
  const reflow = page + '&cards_height=small&density=compact'
  assert(!keep(reflow))
  require('node:vm').runInContext('hostessStudySources.set(5,{})', env)
  assert(keep(reflow))
  assert(!keep(reflow, 6))
  assert(!keep(page.replace('mine', 'open') + '&size=100'))
  assert(!keep(page + '&project=other'))
  assert(!keep(page + '&density=compact#settings'))
  assert(!keep(page.replace('studio.test', 'studio.test:8000') + '&theme=dark'))
})

test('a selected page does not hide a verified tab, and an isolated destination waits until last', () => {
  const env = context({location:{protocol:'https:'}})
  env.load('ui/panel.js')
  function check(goal, same = true) {
    const e = env.HostessEvidence()
    const entry = (label, role = 'a', open = true) => ({
      role, label, localRoute:label, target: open ? label : undefined, visit:true,
    })
    const current = {role:'a', label:'Reports', active:true}
    e.add({op:'inspect',tab:0},{tab:0,items:[current,entry('Daily','tab'),entry('Monthly','tab'),
      entry('Editor'),entry('Library')]})
    let tab = 32
    const record = (target,items) => e.add({op:'open',target,tab:0},
      {tab:tab++,navigation:'browser',items})
    record('Daily',[current,{role:'tab',label:'Daily',active:true},entry('Monthly','tab',false)])
    record('Monthly',[current,{role:'tab',label:'Monthly',active:true},
      {role:'button',label:'Period'},entry('Editor','a',false),entry('Library','a',false)])
    record('Editor',[{role:'h2',label:'Choose template'}, {role:'button',label:'Close'}])
    record('Library',[{role:'h1',label:'Collections'},
      {...entry('Editor','a',false),localRoute:same ? 'Editor':'another'}])
    const click = target => ({event:'click',target})
    const explain = target => ({event:'manual',target,details:target})
    const plan = e.check({steps:[click('Daily'),click('Monthly'),explain('Period'),
      click('Editor'),explain('Choose template'),click('Library'),explain('Collections')]},goal,true)
    return {labels:Array.from(plan.steps,s=>s.target), retry:e.needsVerification(plan)}
  }
  const tour = check('Подробный тур')
  assert.equal(tour.retry,false)
  assert.deepEqual(tour.labels,['Daily','Monthly','Period','Library','Collections','Editor','Choose template'])
  assert(check('Сначала Editor, затем Library').retry)
  assert(check('Подробный тур',false).retry)
})

test('a dialog is dismissed only for a matching link verified behind it', () => {
  const env = context({ location:{protocol:'https:'} })
  env.load('ui/panel.js')
  for (const same of [true,false]) {
    const e = env.HostessEvidence()
    const links = ['Editor','Library'].map(label => ({role:'a',label,target:label,visit:true,localRoute:label}))
    e.add({op:'inspect',tab:0},{tab:0,items:links})
    const modal = {tab:32,navigation:'browser',items:[
      {role:'h2',label:'Setup'},{role:'button',label:'Close',target:'dismiss',visit:true}],
      localDismiss:{label:'Close',items:[{role:'a',label:'Library',localRoute:same?'Library':'other'}]}}
    e.add({op:'open',tab:0,target:'Editor'},modal)
    assert(!modal.localDismiss)
    e.add({op:'open',tab:0,target:'Library'},{tab:33,navigation:'browser',
      items:[{role:'h1',label:'Catalog'}]})
    const plan = e.check({steps:['Editor','Setup','Library','Catalog'].map((target,i)=>
      ({target,event:i%2?'manual':'click'}))})
    assert.equal(e.needsVerification(plan), !same)
    assert.equal(plan.steps.length, same ? 5 : 4)
    if (same) {
      assert.equal(plan.steps[2].target,'Close')
      assert.equal(plan.steps[2].check,'Library')
    }
  }
})

test('a tour requires an inspected section even on a final slide and inside free text', () => {
  const env = context({location:{protocol:'https:'}})
  env.load('ui/panel.js')
  const e = env.HostessEvidence()
  const link = {role:'a', label:'Prompt playground',target:'open',localRoute:'editor',visit:true}
  e.add({op:'inspect',tab:0},{tab:0,items:[
    {role:'h2',label:'Connect your agent'}, {role:'tab',label:'Python',active:true,panel:'code'},
    {role:'tab',label:'TypeScript',visit:true,target:'ts'},link,
  ]})
  const lesson = (step, extras={}) => e.lesson({steps:[{
    event:'manual',target:'Connect your agent',instruction:'Подключение',...step,
  }],...extras},'Подробный тур',true)
  const report = 'На проверенном экране открыта инструкция Python. Содержимое вкладки TypeScript и экран после подключения подтвердить не удалось.'
  const why = 'На экране есть вкладки Python и TypeScript.'
  const problem = 'Пункт виден в боковом меню. Экран не подтвердился при проверке перехода, поэтому его элементы остаются за рамками тура.'
  for (const step of [{why,details:report},{why:problem},{target:link.label},
      {target:link.label,event:'click'}, {relatedTargets:['TypeScript']},
      {instruction:'Откройте Prompt playground'},{imageBrief:'TypeScript в редакторе'}]) {
    assert(e.needsVerification(lesson(step)),JSON.stringify(step))
  }
  const extras = {nextTopics:[{target:link.label,question:'Как сравнить два запроса?'}]}
  const limited = lesson({details:'TypeScript показывает пример подключения.'},extras)
  assert(!limited.nextTopics)
  assert(!limited.steps[0].details)
  const automatic = e.lesson({steps:[{event:'manual',target:'Python',details:report}]},
    'Покажи подключение',false)
  assert(!automatic.steps[0].details)
  assert(!e.needsVerification(automatic))
  e.add({op:'open',tab:0,target:'ts'},{tab:32,navigation:'browser',
    items:[{role:'tab',label:'TypeScript',active:true,panel:'code'}]})
  const ready = lesson({why,details:report})
  assert(!e.needsVerification(ready))
  assert.equal(ready.steps[0].why,why)
  assert(!ready.steps[0].details)
  const details = 'Для TypeScript показан пример кода.'
  assert.equal(lesson({why,details}).steps[0].details,details)
  e.add({op:'open',tab:0,target:'open'},{tab:33,navigation:'browser',items:[{role:'h1',label:'Editor'}]})
  assert(e.needsVerification(lesson({target:link.label,why:problem})))
  const verified = lesson({target:link.label},extras)
  assert(!e.needsVerification(verified))
  assert.equal(verified.nextTopics[0].target,link.label)
})

test('a previously selected language is evidence only on the same tab strip', () => {
  const env = context({location:{protocol:'https:'}})
  env.load('ui/panel.js')
  for (const same of [true,false]) {
    const e = env.HostessEvidence()
    e.add({op:'inspect',tab:0},{tab:0,items:[
      {role:'tab',label:'Python',active:true,localRoute:'initial'},
      {role:'tab',label:'TypeScript',target:'ts',visit:true,localRoute:'second'},
    ]})
    e.add({op:'open',tab:0,target:'ts'},{navigation:'browser',tab:32,items:[
      {role:'tab',label:'TypeScript',active:true,localRoute:'second'},
      {role:'tab',label:'Python',visit:true,localRoute:same?'initial':'other'},
      {role:'h2',label:'Examples'},
    ]})
    const plan = e.lesson({steps:[
      {event:'click',target:'TypeScript'},
      {event:'manual',target:'Examples',why:'Сравните с примером Python.'},
    ]},'Подробный обзор',true)
    assert.equal(e.needsVerification(plan),!same)
  }
})

test('a stale view, a guest-only help article or a preview cannot stand in for a tour', () => {
  const env = context({location:{protocol:'https:'}})
  env.load('ui/panel.js')
  const lesson = e => e.lesson({steps:[{event:'manual',target:'Library'}],
    source:'https://example.com/docs'},'Проведи обзор',true)
  const e = env.HostessEvidence()
  assert(!lesson(e).steps)
  const item = {role:'a',label:'Library',localNavigation:true}
  e.add({op:'inspect',tab:0},{tab:0,items:[item]})
  assert(!item.localNavigation)
  assert(e.needsVerification(lesson(e)))
  e.add({op:'inspect',tab:0},{error:'changed',reason:'changed'})
  assert(!lesson(e).steps)
})

test('only complete independent sections survive a broken optional action in a broad tour', () => {
  const env = context({location:{protocol:'https:'}})
  env.load('ui/panel.js')
  const e = env.HostessEvidence()
  const names = ['Reports','Overview','Library','Settings']
  const link = label => ({role:'a', label, target:label, localRoute:label, visit:true})
  e.add({op:'inspect',tab:0},{tab:0,items:names.map(link)})
  const steps = []
  for (const [i,name] of names.entries()) {
    const label = name + ' panel'
    e.add({op:'open',tab:0,target:name},{tab:i+32,navigation:'browser',items:[
      {role:'h1',label},...names.filter(n=>n!==name).map(n=>({...link(n),target:undefined}))]})
    steps.push({event:'click',target:name}, {event:'manual',target:label,why:'Explanation'})
    if (i===1) steps.push({event:'manual',target:'Imaginary control',why:'Unverified'})
  }
  const direct = e.lesson({steps:structuredClone(steps)},'Где эта кнопка?',true)
  assert(e.needsVerification(direct))
  const ordered = e.lesson({steps:structuredClone(steps)},'Обзор, сначала Reports, затем Library',true)
  assert(e.needsVerification(ordered))
  const tour = e.lesson({steps:structuredClone(steps)},'Подробный тур по сервису',true)
  assert(tour.routeWarning)
  assert(!e.needsVerification(tour))
  assert.equal(tour.steps.length,8)
  assert(!tour.steps.some(s=>s.unverified || s.target==='Imaginary control'))
})

test('record IDs are local to the selected site, never guest routes', () => {
  const env = context()
  env.load('observe.js')
  env.load('visit.js')
  const origin = 'https://studio.test'
  const page = origin + '/projects/reports/traces'
  for (const query of ['?traceId=1234','?span_id=b6c33ba0-8ff2-4679-919b-892d88b89ae9']) {
    assert(env.hostessStudyUrl(page+query,origin))
    assert(!env.hostessRoute(page+query,origin))
  }
  for (const url of [page+'/delete',page+'?token=xyz',page+'?id=abc',page+'?id=13&email=xyz',
    'https://other.test/traces','https://user@studio.test/traces',origin+'/account/logout'])
    assert(!env.hostessStudyUrl(url,origin),url)
})

test('temporary choices stay local and taking over the page restores the original storage', () => {
  const events = new Map()
  const store = { getItem: key => key === 'view' ? 'table' : null }
  const document = {
    hidden:true, hasFocus:() => !document.hidden,
    addEventListener: (name, fn) => events.set(name, fn),
    removeEventListener: name => events.delete(name),
  }
  const env = context({ document, localStorage: store })
  env.top = env.window
  env.load('visit.js')
  assert(env.hostessStudyPreferences())
  assert.equal(env.localStorage.getItem('view'), 'table')
  env.localStorage.setItem('view', 'list')
  assert.equal(env.localStorage.view, 'list')
  env.localStorage.pane = 'left'
  assert.equal(env.localStorage.getItem('pane'), 'left')
  env.localStorage.removeItem('view')
  assert.equal(env.localStorage.getItem('view'), null)
  document.hidden = false
  events.get('visibilitychange')()
  assert.equal(events.size, 0)
  assert.equal(env.localStorage, store)
  assert.equal(store.getItem('view'), 'table')
  assert.equal(store.pane, undefined)
  assert(!env.hostessStudyPreferences())
})

test('selection alone or a previously visible panel cannot prove a content-only switch', async () => {
  for (const mode of ['empty','stale','transient','ready']) {
    let time = 0, selected = false, observations = 0
    const tab = {id:42,windowId:1,url:'https://studio.test/examples'}
    const action = {role:'tab',label:'TypeScript',visit:true,disclosure:true}
    const env = context({
      Date:{now:()=>time},setTimeout(fn,ms){time+=ms; fn()},
      chrome:{
        tabs:{onActivated:event(),onRemoved:event(),async create(){return tab},
          async get(){return tab},async update(){},async remove(){}},
        declarativeNetRequest:{async updateSessionRules(){}},
        scripting:{async executeScript({world,args}){
          const frame = result => [{documentId:'doc',result}]
          if (world==='MAIN') return frame(true)
          if (args[2]) {selected=true; return frame(true)}
          const rendered = mode==='stale' || (selected && (mode==='ready' ||
            (mode==='transient' && ++observations===1)))
          return frame({controls:[{...action,active:selected,panel:rendered?'code':undefined}]})
        }},
      },
    })
    env.load('observe.js')
    env.load('visit.js')
    const study = env.HostessVisit('https://studio.test',1,async()=>{})
    const result = await study.visit({id:1,url:tab.url},null,action)
    assert(selected)
    assert.equal(!!result,mode==='ready',mode)
    study.close()
  }
})

test('taking over the background tab stops the study and releases only its rule', async () => {
  const onActivated = event(), onRemoved = event()
  const released = [], removed = []
  const source = { id:10, url:'https://studio.test/reports' }
  const tab = { id:11, active:false, windowId:1, url:'about:blank' }
  let actions = 0
  const env = context({chrome:{
    tabs:{onActivated,onRemoved,
      async create(options) { assert.equal(options.active,false); return tab },
      async get(id) { assert.equal(id,tab.id); return tab },
      async update(id,opts) {
        assert.equal(id,tab.id)
        tab.url = opts.url
        tab.active = true
        await onActivated.fire({tabId:id})
      },
      async remove(id) { removed.push(id) },
    },
    scripting:{async executeScript(){ actions++ }},
    declarativeNetRequest:{ async updateSessionRules({addRules,removeRuleIds}) {
      if (addRules) assert.deepEqual([...addRules[0].condition.tabIds],[tab.id])
      if (removeRuleIds) released.push(...removeRuleIds)
    } },
  }})
  env.load('observe.js')
  env.load('visit.js')
  const study = env.HostessVisit('https://studio.test',1,async()=>{})
  assert.equal(await study.visit(source,null,{role:'tab',label:'Traces'}),undefined)
  study.close()
  assert.equal(actions,0)
  assert.deepEqual(removed,[])
  assert.deepEqual(released,[tab.id])
  assert.equal(onActivated.count()+onRemoved.count(),0)
})

test('the lesson uses a verified new control for the check and drops an already active tab', () => {
  const env = context({location:{protocol:'https:'}})
  env.load('ui/panel.js')
  const evidence = env.HostessEvidence()
  const row = 'Первая строка ⟦Название · Статус⟧'
  evidence.add({op:'inspect',tab:0},{tab:0,items:[
    {role:'tab',label:'Traces',active:true},{role:'row',label:row,target:'handle',visit:true},
  ]})
  const plan = () => ({steps:[
    {event:'click',target:'Traces'}, {event:'click',target:row,check:'Old button'}, {event:'manual',target:'Spans'},
  ]})
  assert(evidence.needsVerification(evidence.check(plan())))
  evidence.add({op:'open',tab:0,target:'handle'},{tab:32,navigation:'browser',
    items:[{role:'tab',label:'Spans',appeared:true}]})
  const ready = evidence.check(plan())
  assert(!evidence.needsVerification(ready))
  assert.equal(ready.steps.length,2)
  assert.equal(ready.steps[0].check,'Spans')
  assert(!ready.steps[1].unverified)
})
