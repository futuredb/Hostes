// The native select stores the form value only. Both surfaces use the same searchable list.
function installPickers(describe) {
  const create = (tag, cls, text) => {
    const node = document.createElement(tag)
    node.className = cls
    if (text != null) node.textContent = text
    return node
  }
  const labels = { client: 'Браузер', tab: 'Вкладка', app: 'Приложение' }
  const placeholders = {
    client: 'Найти браузер',
    tab: 'Поиск по названию или сайту',
    app: 'Найти приложение',
  }
  const dialog = create('dialog', 'picker')
  dialog.id = 'picker'
  dialog.setAttribute('aria-label', 'Выбор')
  dialog.innerHTML = `<div class="search"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="10" cy="10" r="6.8"/><path d="m15 15 5 5"/></svg>
 <input id="filter" autocomplete="off" type="search" spellcheck="false" role="combobox" aria-autocomplete="list" aria-controls="choices" aria-expanded="true">
 <button type="button" id="closeList" aria-label="Закрыть список"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m6 6 12 12m0-12L6 18"/></svg></button></div>
 <div role="listbox" id="choices"></div><p class="empty" hidden>Совпадений нет</p>`
  document.body.append(dialog)
  const search = dialog.querySelector('input'),
    list = dialog.querySelector('#choices')
  const controls = []
  let field,
    results = [],
    cursor = -1,
    options = []
  function favicon(row) {
    const icon = create('span', 'fav')
    icon.setAttribute('aria-hidden', 'true')
    const letter = (row.host || row.title || '')
      .replace(/^www\./, '')
      .charAt(0)
      .toUpperCase()
    icon.textContent = letter
    if (/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(row.icon)) {
      const img = document.createElement('img')
      img.alt = ''
      img.onerror = () => {
        icon.textContent = letter
        icon.classList.remove('loaded')
      }
      img.src = row.icon
      icon.classList.add('loaded')
      icon.replaceChildren(img)
    }
    return icon
  }
  function focusRow(i) {
    if (cursor >= 0) list.children[cursor]?.classList.remove('highlight')
    cursor = i
    const item = list.children[cursor]
    if (!item) {
      search.removeAttribute('aria-activedescendant')
      return
    }
    item.classList.add('highlight')
    search.setAttribute('aria-activedescendant', item.id)
    item.scrollIntoView({ block: 'nearest' })
  }
  function choose(i) {
    const row = results[i]
    if (!row || !Array.from(field.options).some((o) => o.value === row.value)) return
    dialog.close()
    field.value = row.value
    field.dispatchEvent(new Event('change', { bubbles: true }))
    sync()
  }
  function draw() {
    const parts = search.value.toLocaleLowerCase().trim().split(/\s+/)
    results = options.filter((r) => parts.every((q) => r.searchable.includes(q)))
    const rows = results.map((r, i) => {
      const row = create('div', 'pick-item')
      row.id = 'option-' + i
      row.setAttribute('role', 'option')
      row.setAttribute('aria-selected', String(r.value === field.value))
      const text = create('span', 'item-text')
      const title = create('span', 'item-name', r.title)
      title.dir = 'auto'
      text.append(title)
      if (r.subtitle) text.append(create('span', 'item-detail', r.subtitle))
      if (field.id !== 'client') row.append(favicon(r))
      row.append(text)
      row.title = [r.title, r.subtitle].filter(Boolean).join(' · ')
      if (r.value === field.value) row.append(create('span', 'check', '✓'))
      else if (r.active) row.append(create('span', 'active-tab', 'Открыта'))
      row.onpointerdown = (e) => {
        if (e.pointerType === 'mouse') e.preventDefault()
      }
      row.onclick = () => choose(i)
      return row
    })
    list.replaceChildren(...rows)
    dialog.querySelector('.empty').hidden = rows.length > 0
    focusRow(
      search.value
        ? 0
        : Math.max(
            0,
            results.findIndex((r) => r.value === field.value),
          ),
    )
  }
  function open(select) {
    field = select
    options = Array.from(field.options).map((o) => {
      const r = describe(field.id, o.value, o.text)
      return { ...r, value: o.value, searchable: [r.title, r.subtitle].join(' ').toLocaleLowerCase() }
    })
    search.placeholder = placeholders[field.id]
    search.setAttribute('aria-label', search.placeholder)
    dialog.setAttribute('aria-label', labels[field.id])
    list.setAttribute('aria-label', labels[field.id])
    search.value = ''
    dialog.showModal()
    draw()
    search.focus()
  }
  dialog.querySelector('#closeList').onclick = () => dialog.close()
  dialog.onclick = (e) => {
    if (e.target === dialog) dialog.close()
  }
  search.oninput = draw
  search.onkeydown = (e) => {
    if (e.isComposing) return
    if (e.key === 'Escape') {
      e.preventDefault()
      dialog.close()
      return
    }
    if (!results.length) return
    if (e.key === 'Enter') {
      e.preventDefault()
      choose(cursor)
    }
    if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
      e.preventDefault()
      focusRow((cursor + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length)
    }
  }
  for (const id of Object.keys(labels)) {
    const field = document.getElementById(id)
    const button = create('button', 'pick-trigger')
    button.id = id + 'Picker'
    button.type = 'button'
    button.setAttribute('aria-haspopup', 'dialog')
    button.setAttribute('aria-controls', 'picker')
    field.hidden = true
    const label = document.querySelector('label[for="' + id + '"]')
    if (label) label.htmlFor = button.id
    field.after(button)
    button.onclick = () => open(field)
    button.onkeydown = (e) => {
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        open(field)
      }
    }
    const update = () => {
      const option = field.selectedOptions[0]
      const r = describe(id, field.value, option?.text || 'Выберите из списка')
      button.disabled = field.disabled
      button.replaceChildren()
      if (id !== 'client' && option?.value) button.append(favicon(r))
      button.append(create('span', 'trigger-label', r.title))
      button.title = [r.title, r.subtitle].filter(Boolean).join(' · ')
      button.setAttribute('aria-label', labels[id] + ', ' + button.title)
    }
    new MutationObserver(update).observe(field, {
      childList: true,
      attributes: true,
      attributeFilter: ['disabled'],
    })
    field.addEventListener('change', update)
    controls.push(update)
  }
  function sync() {
    for (const f of controls) f()
  }
  sync()
  return sync
}
