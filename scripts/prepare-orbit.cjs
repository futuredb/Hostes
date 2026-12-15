// Local integration with the user's installed copy of ChatGPT. Keep the
// generated runtime out of source control. No account or profile data.
const fs = require('node:fs')
const path = require('node:path')
const {createHash} = require('node:crypto')
const archive = process.env.HOSTESS_WEBVIEW_ASAR || '/Applications/ChatGPT.app/Contents/Resources/webview.asar'
const target = path.resolve(__dirname, '../Extension/orbit')
const resources = {
  'runtime/orbit-characters.mjs': '389162b235c40e2b6f350eb564f356e168ef823b0848c3e1489316a6b80dd6bd',
  'runtime/orbit-characters.wasm': '35ba8dd4ec3a0d682fb33329fab876c1c41fa244694a7b5dd796c62dfeaf5a4d',
  'runtime/orbit-characters.data': 'b0c8e5cd46036005caeb910fb296863b7f9d79761438d95e0828e06522dcc614',
  'runtime/orbit-enums.mjs': '813f56aacf77bbd8e688dc37213c225239608891e8a2d16e1418290a571859bd',
  'player/activity.mjs': '03aab476dbfe0136aaebc1b58068e431021e7e7c347bb33b4f4bb16ea9020463',
  'THIRD_PARTY_NOTICES.txt': '710e5c97d4fbee0c6006df27225d1872979100e0004778c3341645801e774606',
}
function matches(bytes, name) {
  return createHash('sha256').update(bytes).digest('hex') === resources[name]
}
function prepare() {
  const names = Object.keys(resources)
  if (names.every(name => fs.existsSync(path.join(target,name)) &&
      matches(fs.readFileSync(path.join(target,name)),name))) return
  const fd = fs.openSync(archive, 'r')
  function read(offset, size) {
    if (!Number.isSafeInteger(size) || size <= 0 || size > 32 * 1024 * 1024) throw Error('Invalid asset size')
    const data = Buffer.alloc(size)
    if (fs.readSync(fd, data, 0, size, offset) !== size) throw Error('Incomplete asset')
    return data
  }
  try {
    const header = read(0,16)
    const base = 8 + header.readUInt32LE(4)
    const assets = JSON.parse(read(16,header.readUInt32LE(12))).files.webview.files.assets.files
    const orbit = assets['orbit-character-97341a6ccd8f9b7c']?.files
    if (!orbit) throw Error('Unsupported Orbit version')
    const files = names.map(name => {
      const folder = name.startsWith('runtime/') ? 'runtime' : 'e1e86f43f60ceec9'
      const entry = orbit[folder].files[path.basename(name)]
      const bytes = read(base + Number(entry.offset),entry.size)
      if (!matches(bytes,name)) throw Error('Orbit checksum mismatch for ' + name)
      return [path.join(target,name),bytes]
    })
    for (const [name, bytes] of files) {
      fs.mkdirSync(path.dirname(name),{recursive:true})
      fs.writeFileSync(name,bytes)
    }
  } finally {
    fs.closeSync(fd)
  }
}
try {
  prepare()
} catch (error) {
  if (!process.argv.includes('--optional') || fs.existsSync(target)) throw error
  console.warn('Orbit недоступен. В тултипах останется портрет Дота.', error.message)
}
