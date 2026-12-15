// A saved lesson binds to the observed control in a particular block, not a DOM position.
const { chromium } = require('playwright-core')
const assert = require('node:assert/strict')

;(async () => {
  const browser = await chromium.launch({ executablePath:process.env.PW, headless:true })
  try {
    const p = await browser.newPage()
    p.setDefaultTimeout(3500)
    await p.setContent(`<!doctype html>
      <style>main{padding:60px}button{margin:12px;padding:12px}</style>
      <main>
        <div><header><h3>Профиль</h3></header><div><button>Сохранить</button></div></div>
        <div><header><h3>Рассылка</h3></header><div>
          <button id="generated-111" aria-label="Сохранить">Сохранить настройки</button>
          <button>Предпросмотр</button><input value="personal@example.org"></div></div>
      </main>`)
    await p.evaluate(() => {
      const original = Element.prototype.attachShadow
      Element.prototype.attachShadow = function(options) {
        return original.call(this,this.hasAttribute('data-hostess') ? {mode:'open'} : options)
      }
    })
    for (const file of ['ui/font','ui/steps','ui/visuals','ui/panel','step-view','observe','overlay'])
      await p.addScriptTag({path:'Extension/'+file+'.js'})
    const ring = p.locator('[data-hostess] #outline')
    const next = p.locator('[data-hostess] #next')
    async function pointsAt(selector) {
      await p.waitForFunction(selector => {
        const el = document.querySelector(selector)
        const ring = document.querySelector('[data-hostess]').shadowRoot.querySelector('#outline')
        if (!el || ring.hidden) return false
        const a = el.getBoundingClientRect(), b = ring.getBoundingClientRect()
        return Math.abs(a.x-b.x-5)<1 && Math.abs(a.y-b.y-5)<1 && Math.abs(a.width+10-b.width)<1
      },selector)
    }
    const lesson = await p.evaluate(() => {
      const items = observe(location.href,0,null,false).controls
      if (JSON.stringify(items).includes('personal@')) throw Error('Private text')
      const evidence = HostessEvidence()
      evidence.add({op:'inspect',tab:0},{tab:0,items:[{role:'button',label:'Начать',target:'route'}]})
      evidence.add({op:'open',tab:0,target:'route'},{tab:32,navigation:'isolated',items})
      if (items.some(i => i.localAnchor)) throw Error('Local anchor exposed')
      return evidence.check({steps:[
        {event:'click',target:'Начать',instruction:'Подготовьте настройки'},
        {event:'click',target:'Сохранить',instruction:'Сохраните изменения'},
      ]},'Как сохранить изменения в блоке «Рассылка»?')
    })
    assert.equal(lesson.steps[1].target,'Сохранить ⟦Рассылка⟧')
    assert.deepEqual(lesson.steps[1].anchor.blocks,['Рассылка'])
    assert.deepEqual(lesson.steps[1].anchor.peers,['Предпросмотр'])
    await p.evaluate(data => HostessCoach.start(data),lesson)
    await p.evaluate(() => {
      const main = document.querySelector('main')
      const block = main.lastElementChild.cloneNode(true)
      main.lastElementChild.remove()
      const button = block.querySelector('button')
      button.id = 'generated-222'
      button.className = 'item-32bc7'
      button.ariaLabel = 'Применить'
      main.prepend(block)
    })
    await next.click()
    await pointsAt('#generated-222')
    await p.locator('main > div:last-child button').click()
    await p.waitForTimeout(200)
    assert.equal(await p.locator('[data-hostess] h2').innerText(),'Сохраните изменения')
    await p.locator('#generated-222').evaluate(el => el.closest('main > div').remove())
    await ring.waitFor({state:'hidden'})
    console.log('PASS manual next after DOM replacement, new ID, class, accessible name and order, no fallback to wrong block')
    await p.evaluate(() => {
      HostessCoach.stop()
      document.querySelector('main').innerHTML = '<div><button>Сохранить</button><button>Сброс</button></div>' +
        '<div><button id="wanted">Сохранить</button><button>Отмена</button></div>'
      const items = observe(location.href,0,null,false).controls
      const evidence = HostessEvidence()
      evidence.add({op:'inspect',tab:0},{tab:0,items})
      HostessCoach.start(evidence.check({steps:[{event:'click',target:'Сохранить',instruction:'Нажмите «Сохранить» рядом с «Отмена»'}]}))
    })
    await pointsAt('#wanted')
    await p.locator('#wanted').evaluate(el => el.parentElement.before(el.parentElement.cloneNode(true)))
    await ring.waitFor({state:'hidden'})
    console.log('PASS peer control disambiguation, no position tie-break on exact clones')
    await p.evaluate(() => {
      HostessCoach.stop()
      document.querySelector('main').innerHTML = '<section aria-label="Почта"><button id="mail">Письма (3)</button></section>'
      HostessCoach.start({steps:[{event:'click',target:'Письма (3)',instruction:'Откройте письма'}]})
    })
    await pointsAt('#mail')
    await p.locator('#mail').evaluate(el => {
      el.outerHTML = '<a href="#wrong">Письма (3)</a> <button id="updated">Письма (18)</button>'
    })
    await pointsAt('#updated')
    await p.locator('#updated').click()
    await p.locator('[data-hostess] #again').waitFor()
    console.log('PASS dynamic badge, role and live block, trusted click completes step')
    await p.evaluate(() => {
      HostessCoach.stop()
      document.querySelector('main').replaceChildren()
      HostessCoach.start({steps:[{event:'click',target:'Сохранить',instruction:'Сохраните изменения в блоке «Доставка»'}]})
      document.querySelector('main').innerHTML = '<div aria-label="Контакты"><button>Сохранить</button></div>' +
        '<div aria-label="Доставка"><button id="delivery">Сохранить</button></div>'
    })
    await pointsAt('#delivery')
    console.log('PASS late controls matched by the block named in the instruction')
    await p.evaluate(() => {
      HostessCoach.stop()
      document.querySelector('main').innerHTML = `
        <style>button{margin:0;padding:6px 12px} [role=toolbar]{display:flex;gap:8px;margin-bottom:56px}</style>
        <div role="toolbar"><button>Columns</button><button id="env">All environments</button>
          <button id="period">Past 30 days</button></div>
        <div role="toolbar"><button id="errors">With errors</button><button id="tags">Tags</button>
          <button id="meta">Metadata</button><button id="filters">All filters</button></div>`
      window.startGroup = data => {
        HostessCoach.stop()
        const evidence = HostessEvidence()
        evidence.add({op:'inspect',tab:0},{tab:0,items:observe(location.href,0,null,false).controls})
        const lesson = evidence.check({steps:[{event:'manual',...data}]})
        HostessCoach.start(lesson)
        return lesson.steps[0]
      }
    })
    const covers = async (first,last) => p.waitForFunction(([a,b]) => {
      const outline = document.querySelector('[data-hostess]').shadowRoot.querySelector('#outline')
      const ring = outline.getBoundingClientRect()
      const start = document.querySelector(a).getBoundingClientRect()
      const end = document.querySelector(b).getBoundingClientRect()
      return !outline.hidden && Math.abs(start.left - ring.left - 5) < 1 &&
        Math.abs(end.right - ring.right + 5) < 1 && Math.abs(start.top - ring.top - 5) < 1 &&
        Math.abs(end.bottom - ring.bottom + 5) < 1
    }, [first,last])
    const pair = {instruction:'Окружение и период задают охват',target:'Past 30 days',
      why:'All environments охватывает все окружения, а Past 30 days ограничивает выборку последними 30 днями.'}
    const filters = {instruction:'With errors сужает список до ошибок',target:'With errors',
      why:'Tags отбирает записи по меткам, Metadata — по свойствам. Остальные условия собраны в All filters.'}
    const start = data => p.evaluate(data => startGroup(data),data)
    await start(pair)
    await covers('#env','#period')
    await start(filters)
    await covers('#errors','#filters')
    await p.locator('#tags').evaluate(el => el.hidden = true)
    await ring.waitFor({state:'hidden'})
    await p.locator('#tags').evaluate(el => el.hidden = false)
    await covers('#errors','#filters')
    console.log('PASS saved single-target explanations recover two and four named neighbours')
    const combined = {instruction:'Выберите охват',why:'Эти фильтры работают вместе.',
      target:'All environments',relatedTargets:['Past 30 days']}
    assert.deepEqual((await start(combined)).relatedTargets,combined.relatedTargets)
    await covers('#env','#period')
    await p.locator('#period').evaluate(el => el.style.width = '275px')
    await covers('#env','#period')
    await p.locator('#period').evaluate(el => el.before(el.cloneNode(true)))
    await ring.waitFor({state:'hidden'})
    await p.locator('#period').first().evaluate(el => el.remove())
    await covers('#env','#period')
    await p.locator('#period').evaluate(el => el.style.marginLeft = '180px')
    await ring.waitFor({state:'hidden'})
    await p.locator('#period').evaluate(el => el.style.marginLeft = '')
    await covers('#env','#period')
    await start({...combined,relatedTargets:['Metadata']})
    await ring.waitFor({state:'hidden'})
    assert.equal((await start({...combined,relatedTargets:['Absent']})).target,'')
    await ring.waitFor({state:'hidden'})
    await start({...filters,event:'click',relatedTargets:['Tags','Metadata','All filters']})
    await pointsAt('#errors')
    await start({target:'Tags',instruction:'Tags отбирает записи по меткам',also:'Metadata'})
    await pointsAt('#tags')
    console.log('PASS verified group geometry, resize, duplicates, spacing, panels, missing labels and single action')
  } finally { await browser.close() }
})().catch(e => { console.error(e); process.exitCode = 1 })
