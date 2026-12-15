// Site-specific names and selectors only. The planner supplies the actions and their order.
;(() => {
  if (globalThis.HostessPinterest) return
  const isSite = (url) => url.protocol === 'https:' && /(^|\.)pinterest\.com$/i.test(url.hostname)
  const isSettings = (url) => isSite(url) && /^\/settings(?:\/|$)/.test(url.pathname)
  const actions =
    'button,a[href],[role="button"],[role="menuitem"],[role="link"],[role="tab"],label[for]'
  const normalized = (s) => (s || '').trim().replace(/\s+/g, ' ').toLowerCase()
  // Restrict each lookup to navigation, settings or a dialog. A feed of pins
  // should never compete with a profile action named "Change".
  const rules = {
    support: {
      selector:
        '[aria-label="Настройки и поддержка"],[aria-label="Settings and support" i],[aria-label="Settings & support" i],[title="Настройки и поддержка"],[data-test-id="settings-button"],[data-test-id="settings-and-support"],[data-test-id="bottom-nav-settings-button"],[data-test-id="footer-more-button"],[aria-label="Настройки и поддержка"] svg, [alt="Настройки и поддержка"],[alt="Settings and support" i]',
      scope: 'nav, [role="navigation"], [data-test-id="vertical-navigation"], [data-test-id="left-nav"]',
      words: [
        'Настройки и поддержка',
        'Settings and support',
        'Settings & support',
        'Settings and Support menu',
      ],
    },
    settings: {
      selector:
        'a[href="/settings"],a[href="/settings/"],a[href$=".pinterest.com/settings"],a[href$=".pinterest.com/settings/"],a[href$="//pinterest.com/settings"],a[href$="//pinterest.com/settings/"],[aria-label="Настройки"],[aria-label="Settings" i]',
      scope: '[role="menu"],[role="dialog"],[data-test-id*="popover"],[data-test-id*="dropdown"]',
      words: ['Настройки', 'Settings'],
    },
    edit: {
      selector:
        'a[href*="/settings/edit-profile"],[aria-label="Изменение профиля"],[aria-label="Изменить профиль"],[aria-label="Edit profile" i]',
      words: ['Изменение профиля', 'Изменить профиль', 'Редактировать профиль', 'Edit profile'],
    },
    photo: {
      selector:
        '[aria-label="Изменить изображение профиля"],[aria-label="Изменить фото профиля"],[aria-label="Change profile picture" i],[aria-label="Change profile photo" i],[aria-label="Edit profile picture" i],[data-test-id="change-profile-picture-button"],[data-test-id="profile-image-edit-button"]',
      words: [
        'Изменить изображение профиля',
        'Изменить фото профиля',
        'Change profile picture',
        'Change profile photo',
        'Edit profile picture',
        'Изменить',
        'Change',
      ],
    },
    choose: {
      selector:
        '[aria-label="Выбрать фото"],[aria-label="Choose photo" i],[aria-label="Select photo" i],[data-test-id="choose-photo-button"]',
      words: [
        'Выбрать фото',
        'Выберите фото',
        'Выбрать фотографию',
        'Choose photo',
        'Choose a photo',
        'Select photo',
        'Choose image',
        'Upload photo',
      ],
    },
  }
  function match(name, visible) {
    if (!isSite(location) || !rules[name]) return []
    const rule = rules[name]
    if (['edit', 'photo', 'choose'].includes(name) && !isSettings(location)) return []
    const words = rule.words.map(normalized)
    const unique = (values) => [...new Set(values)].filter(Boolean).filter(visible)
    const actionable = (node) => node.closest(actions) || node.querySelector(actions) || node
    const rightLink = (e) => {
      const link = e.closest('a[href]')
      if (!link) return true
      try {
        const url = new URL(link.href, location.href)
        return isSite(url) && (name !== 'settings' || isSettings(url))
      } catch {
        return false
      }
    }
    const direct = unique(
      [...document.querySelectorAll(rule.selector)].map(actionable).filter(rightLink),
    )
    if (direct.length) return direct
    const matches = (el) =>
      rightLink(el) &&
      [
        el.getAttribute('aria-label'),
        el.getAttribute('title'),
        el.querySelector('img[alt]')?.alt,
        el.querySelector('svg title')?.textContent,
        el.childElementCount < 12 ? el.textContent : '',
      ].some((s) => s && s.length < 100 && words.includes(normalized(s)))
    function find(root) {
      return unique([...root.querySelectorAll(actions)].filter(matches))
    }
    if (rule.scope) {
      for (const area of document.querySelectorAll(rule.scope)) {
        const found = find(area)
        if (found.length) return found
      }
      if (name === 'support') {
        const buttons = document.querySelectorAll(
          'button[aria-haspopup],[role="button"][aria-haspopup], [aria-haspopup] button',
        )
        return unique([...buttons].filter(matches))
      }
      return unique(
        [...document.querySelectorAll('[role="menuitem"],a[href*="/settings"],button')].filter(matches),
      )
    }
    if (name === 'photo') {
      const avatar = document.querySelector(
        'img[alt*="профиля"],img[alt*="profile picture" i],img[alt*="profile image" i],[data-test-id="profile-image"]',
      )
      let row = avatar?.parentElement
      for (let depth = 0; row && depth < 5; depth++, row = row.parentElement) {
        const buttons = find(row)
        if (buttons.length) return buttons
      }
    }
    if (name === 'choose') {
      for (const dialog of document.querySelectorAll('dialog,[role="dialog"],[aria-modal="true"]')) {
        const found = find(dialog)
        if (found.length) return found
      }
    }
    return find(document)
  }

  function key(step) {
    if (step.event !== 'click') return ''
    const names = [step.target, step.also].map(normalized).filter(Boolean)
    if (
      names.some((x) => ['меню', 'menu'].includes(x)) &&
      /нижн|слева|левом|bottom|account|настройк/i.test(step.instruction + ' ' + step.check)
    )
      return 'support'
    for (const [key, rule] of Object.entries(rules)) {
      if (rule.words.some((word) => names.includes(normalized(word)))) {
        if (
          key === 'photo' &&
          !/фото|изображен|аватар|photo|picture|image/i.test([...names, step.instruction].join(' '))
        )
          continue
        return key
      }
    }
    return ''
  }
  globalThis.HostessPinterest = { key, isSite, isSettings, match }
})()
