import { defineConfig, type Plugin } from 'vite'
import preact from '@preact/preset-vite'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { execSync } from 'node:child_process'

/**
 * The app's version: the commit it was built from ("a1b2c3d", or "a1b2c3d-dirty-<time>" with uncommitted changes), or
 * SPICE_VERSION if set (e.g. by CI). The built app knows it, and `version.json` publishes it, so an installed
 * app can tell when a newer build is up.
 */
function appVersion(): string {
  if (process.env.SPICE_VERSION) return process.env.SPICE_VERSION
  try {
    const sha = execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    const dirty = execSync('git status --porcelain -- .', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
    // A build with uncommitted changes gets a timestamp too, so each one is a new version (and installed copies
    // pick it up while testing). A clean commit's build is just the commit, so rebuilding it changes nothing.
    return dirty ? `${sha}-dirty-${new Date().toISOString().replace(/[-:]/g, '').slice(0, 15)}` : sha
  } catch {
    return 'dev'
  }
}
const VERSION = appVersion()

/**
 * Writes sw.js at build time with the full list of built files, so the service worker can cache the whole app on
 * install and run it offline, and version.json, which an installed app checks on opening (src/update.ts).
 * The cache is named after the version plus a hash of the files, so each build replaces the last.
 */
function serviceWorker(): Plugin {
  return {
    name: 'spice-service-worker',
    apply: 'build',
    generateBundle(_, bundle) {
      const files = new Set<string>(['./', 'index.html'])
      const hash = createHash('sha256')
      for (const [name, chunk] of Object.entries(bundle)) {
        files.add(name)
        hash.update(name)
        hash.update(chunk.type === 'chunk' ? chunk.code : typeof chunk.source === 'string' ? chunk.source : Buffer.from(chunk.source))
      }
      const walk = (dir: string, prefix = ''): void => {
        for (const f of readdirSync(dir)) {
          const p = join(dir, f)
          if (statSync(p).isDirectory()) walk(p, prefix + f + '/')
          else {
            files.add(prefix + f)
            hash.update(prefix + f)
            hash.update(readFileSync(p))
          }
        }
      }
      walk('public')
      hash.update(readFileSync('src/sw.js'))
      const cacheId = `${VERSION}-${hash.digest('hex').slice(0, 8)}`
      const source = readFileSync('src/sw.js', 'utf8')
        .replace('__VERSION__', cacheId)
        .replace('__FILES__', JSON.stringify([...files].sort()))
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ version: VERSION }) + '\n' })
    },
  }
}

// `base: './'` keeps every URL relative, so the built `dist/` works from any static host or sub-path
// (GitHub Pages at /<repo>/ included).
export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(VERSION) },
  plugins: [preact(), serviceWorker()],
  server: { host: true, port: 5173 },
  preview: { host: true, port: 4173 },
  build: { target: 'es2022', sourcemap: true },
  test: { environment: 'node', setupFiles: ['fake-indexeddb/auto'] },
})
