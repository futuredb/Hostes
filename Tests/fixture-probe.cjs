// Run the same isolated browser as the packaged native service for fixtures.
const { execFile } = require('node:child_process')
const fs = require('node:fs')
const { resolve } = require('node:path')
const js = ['Extension/observe.js', 'Extension/workflow.js', 'src/probe.cjs']
  .map((file) => fs.readFileSync(file, 'utf8'))
  .join('\n')
module.exports = (input, origin) =>
  new Promise((done, reject) => {
    if (new URL(input.url).origin !== origin) return reject(Error('unexpected probe origin'))
    const child = execFile(
      process.execPath,
      ['-e', js, '-', resolve('node_modules/playwright-core')],
      { timeout: 13000 + Math.max(0, input.steps.length - 1) * 2400, maxBuffer: 2490000 },
      (err, out) => {
        if (err) return reject(err)
        try {
          done(JSON.parse(out))
        } catch (e) {
          reject(e)
        }
      },
    )
    child.stdin.end(JSON.stringify(input))
  })
