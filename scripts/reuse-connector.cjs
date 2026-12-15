// On a browser-only push, retain the previously shipped connector. Trust
// only the binary inside the signed installation archive for that release.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const {execFileSync} = require('node:child_process')

const [folder, tag, output] = process.argv.slice(2)
const zip = path.join(folder, 'Hostes.zip')
const {build, version, sha256, signature} = JSON.parse(fs.readFileSync(path.join(folder, 'install.json')))
assert(Number.isSafeInteger(build) && tag === 'stable-' + build)
assert.equal(crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex'), sha256)
const pub = crypto.createPublicKey({format:'jwk', key:{
  kty:'OKP', crv:'Ed25519',
  x:Buffer.from(fs.readFileSync('scripts/update-public-key.hex','utf8').trim(),'hex').toString('base64url'),
}})
const payload = Buffer.from('Hostes/stable/v1\n' + build + '\n' + version + '\n' + sha256 + '\n')
assert(crypto.verify(null, payload, pub, Buffer.from(signature, 'hex')), 'Invalid connector signature')
const read = name => execFileSync('/usr/bin/unzip', ['-p', zip, name], {maxBuffer:32*1024*1024})
const manifest = JSON.parse(read('Extension/manifest.json'))
assert.equal(manifest.version, version)
assert.equal(manifest.key, require('../Extension/manifest.json').key)
fs.writeFileSync(output, read('bin/hostess-codex'), {mode:0o755})
