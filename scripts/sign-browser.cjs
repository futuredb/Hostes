// The signing key is available only to this release step.
const fs = require('node:fs')
const crypto = require('node:crypto')
const { execFileSync } = require('node:child_process')
const dir = 'dist/stable/'
const build = Number(process.argv[2])
const key = crypto.createPrivateKey({
  key: Buffer.from(process.env.HOSTES_SIGNING_KEY || '', 'base64'), format:'der', type:'pkcs8',
})
const pub = crypto.createPublicKey(key).export({format:'jwk'})
if (pub.crv !== 'Ed25519' || Buffer.from(pub.x,'base64url').toString('hex') !==
    fs.readFileSync('scripts/update-public-key.hex','utf8').trim()) throw Error('Wrong signing key')
for (const [file, meta] of [['Hostes.zip','install.json'], ['browser.zip','browser.json']]) {
  const zip = dir + file
  const {version, version_name} = JSON.parse(execFileSync('/usr/bin/unzip', ['-p', zip, 'Extension/manifest.json']))
  if (version_name !== version + ' (stable ' + build + ')' || !version.endsWith('.' + build)) {
    throw Error('Unexpected browser version')
  }
  const sha256 = crypto.createHash('sha256').update(fs.readFileSync(zip)).digest('hex')
  const payload = Buffer.from('Hostes/stable/v1\n' + build + '\n' + version + '\n' + sha256 + '\n')
  const signature = crypto.sign(null, payload, key).toString('hex')
  fs.writeFileSync(dir + meta, JSON.stringify({build, version, sha256, signature}) + '\n')
}
