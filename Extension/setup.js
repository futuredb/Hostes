const $ = (id) => document.getElementById(id)
let revision = 0
async function update() {
  const rev = ++revision
  const [listed, enabled] = await Promise.all([HostessAccess.listed(), HostessAccess.complete()])
  if (rev !== revision) return
  $('accessTitle').textContent = enabled ? 'Вкладки и сайты подключены' : 'Вкладки и сайты'
  $('intro').textContent = enabled
    ? 'Нажмите значок Хостес и выберите вкладку для урока.'
    : listed
      ? 'Список вкладок уже доступен. Разрешите подсказки на самих сайтах.'
      : 'Выберите вкладку в чате. Хостес откроет её и покажет, куда нажать.'
  $('connectTabs').textContent = listed
    ? 'Разрешить доступ ко всем сайтам'
    : 'Разрешить доступ к вкладкам и сайтам'
  $('connectTabs').hidden = $('skip').hidden = enabled
  $('skip').textContent = listed ? 'Оставить текущие разрешения' : 'Пока только текущая вкладка'
  $('finish').hidden = !enabled
  $('revoke').hidden = !listed
  for (const id of ['accessStep', 'finishStep']) $(id).removeAttribute('aria-current')
  $(enabled ? 'finishStep' : 'accessStep').setAttribute('aria-current', 'step')
  const { desktopCatalog } = await chrome.storage.local.get('desktopCatalog')
  const catalog = desktopCatalog === true &&
    await chrome.permissions.contains({ origins: ['http://127.0.0.1/*'] })
  if (rev !== revision) return
  $('catalog').setAttribute('aria-checked', String(catalog))
  $('profileOptions').hidden = !catalog
}
async function init() {
  const { name } = await chrome.runtime.sendMessage({ kind: 'connect' })
  const { browser } = await chrome.storage.local.get('browser')
  const labels = [
    'Dia',
    'Google Chrome',
    'Arc',
    'Microsoft Edge',
    'Brave Browser',
    'Opera',
    'Vivaldi',
    'Yandex',
    'Chromium',
  ]
  $('profile').replaceChildren(
    new Option('Автоматически · ' + name, ''),
    ...labels.map((x) => new Option(x, x)),
  )
  $('profile').value = browser || ''
  await update()
}
$('catalog').onclick = async () => {
  const button = $('catalog')
  const enabled = button.getAttribute('aria-checked') !== 'true'
  button.disabled = true
  try {
    if (enabled && !(await chrome.permissions.request({ origins: ['http://127.0.0.1/*'] })))
      throw Error()
    await chrome.storage.local.set({ desktopCatalog: enabled })
    $('accessStatus').textContent = ''
  } catch {
    $('accessStatus').textContent = 'Не удалось изменить доступ приложения к вкладкам.'
  } finally {
    button.disabled = false
    await update()
  }
}
$('profile').onchange = async () => {
  await chrome.storage.local.set({ browser: $('profile').value })
  $('accessStatus').textContent = 'Название сохранено.'
}
$('connectTabs').onclick = async () => {
  try {
    const enabled = await HostessAccess.grant()
    $('accessStatus').textContent = enabled
      ? ''
      : 'Разрешения не изменились. Можно продолжить без полного доступа.'
    await update()
  } catch {
    $('accessStatus').textContent = 'Откройте настройки расширения и разрешите доступ к вкладкам.'
  }
}
$('revoke').onclick = async () => {
  const removed = await HostessAccess.revoke().catch(() => false)
  $('accessStatus').textContent = removed ? 'Доступ отключён.' : 'Проверьте разрешения в браузере.'
  await update()
}
$('finish').onclick = $('skip').onclick = async () => {
  await chrome.storage.local.set({ configured: true })
  window.close()
}
chrome.permissions.onAdded.addListener(update)
chrome.permissions.onRemoved.addListener(update)
init()
