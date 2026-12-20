import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { syncMirror } from './sync-mirror.mjs'

// npm skips postpublish for .tgz inputs. Keep publication and its verification together.
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
if (process.argv.length !== 3 || !process.argv[2].endsWith('.tgz')) throw Error('Pass one .tgz archive')
const artifact = resolve(process.argv[2])
const manifest = JSON.parse(execFileSync('tar', ['-xOf', artifact, 'package/package.json'], { encoding: 'utf8' }))
if (manifest.name !== pkg.name || manifest.version !== pkg.version || !/^\d+\.\d+\.\d+$/.test(pkg.version)) {
  throw Error('Archive must match the local package name and stable version')
}
if (['true', '1'].includes(process.env.npm_config_dry_run)) process.exit(0)
if (process.env.npm_config_registry && !/^https:\/\/registry\.npmjs\.org\/?$/.test(process.env.npm_config_registry)) {
  throw Error('Use the official npm registry to publish this archive')
}
execFileSync(process.execPath, [process.env.npm_execpath, 'publish', artifact, '--access', 'public',
  '--registry', 'https://registry.npmjs.org'], { stdio: 'inherit' })
try {
  await syncMirror(pkg, { artifact })
} catch (error) {
  console.error('Already published. Retry only: npm run sync:mirror --', pkg.version, artifact)
  throw error
}
