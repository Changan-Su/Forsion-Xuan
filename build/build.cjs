const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const esbuild = require('esbuild')
const root = path.resolve(__dirname, '..')
process.chdir(root)
execFileSync(process.execPath, ['build/engine.cjs'], { stdio: 'inherit' })

// The editor and PDF surface must share the host React dispatcher and locale context.
const peers = { react: 'react', 'react-dom': 'reactDOM', 'react-dom/client': 'reactClient', 'react/jsx-runtime': 'jsx', '@xuan/host': null }
const hostModules = {
  name: 'xuan-host',
  setup(build) {
    build.onResolve({ filter: /^(react|react-dom|react-dom\/client|react\/jsx-runtime|@xuan\/host)$/ }, ({ path }) => ({ path, namespace: 'host' }))
    build.onLoad({ filter: /.*/, namespace: 'host' }, ({ path }) => ({ contents: 'module.exports = host' + (peers[path] ? '.' + peers[path] : '') }))
  },
}
async function build() {
  const manifest = require('../manifest.json')
  if (manifest.version !== require('../package.json').version) throw Error('manifest and npm version must match')
  await esbuild.build({
    entryPoints: ['src/entry.ts'], outfile: 'assets/renderer.js', bundle: true, minify: true,
    target: 'es2022', format: 'iife', globalName: 'renderer', jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' }, plugins: [hostModules],
    banner: { js: 'globalThis.ForsionXuanRenderer = { version: ' + JSON.stringify(manifest.version) + ', open: function(host) {' },
    footer: { js: 'return renderer.open() }}' },
  })
  const lib = ['geometry', 'reconcile', 'canvasTypes', 'surfaceTypes']
  await esbuild.build({ entryPoints: lib.map(s => 'src/' + s + '.ts'), outdir: 'lib', format: 'cjs', target: 'es2022' })
  execFileSync(process.execPath, [require.resolve('typescript/bin/tsc'), '--declaration', '--emitDeclarationOnly', '--skipLibCheck', '--target', 'es2022', '--outDir', 'lib', ...lib.map(n => 'src/' + n + '.ts')], { stdio: 'inherit' })
  const files = Object.fromEntries(fs.readdirSync('assets', { recursive: true, withFileTypes: true })
    .filter(f => f.isFile() && f.name !== '.version' && f.name !== 'version.json')
    .map(f => {
      const file = path.join(f.parentPath, f.name)
      return [path.relative('assets', file).split(path.sep).join('/'), fs.statSync(file).size]
    }).sort(([a], [b]) => a.localeCompare(b, 'en')))
  fs.writeFileSync('assets/version.json', JSON.stringify({ version: manifest.version, files }) + '\n')
}
build().catch(error => { console.error(error); process.exitCode = 1 })
