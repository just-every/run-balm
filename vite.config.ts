import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cloudflare } from '@cloudflare/vite-plugin'
import { archiveOutputGuard } from '@runeditrun/rer/archive-output'
import { firstRunInput } from '@runeditrun/rer/first-run-input'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, normalizePath, type Plugin } from 'vite'
import { demoSockets } from './src/modules/demo/vite.mjs'

// Only `vite dev` loads the local-only entry and the checkout's dev key; a build
// keeps src/server.ts and never sees either (rer build checks its output).
const local = (name: string) => process.env[name] ? { [name]: process.env[name] } : {}
const serve = { main: './src/server.dev.ts', vars: { ...local('RER_DEV_ORIGIN'), ...local('RER_DEV_KEY'), ...local('RER_DEV_IDENTITY'), ...local('RER_MODELS_SERVICE'), ...local('RER_MODELS_KEY'), ...local('RER_DEMO'), ...local('RER_DEMO_EXPIRES') } }
const brandingFile = 'src/branding.json'

// Setup writes company details to these two JSON files. The Worker can import
// them internally. The client only needs the public name for its document title.
const server = {
  fs: {
    allow: ['src', 'public', 'node_modules', 'deploy-site.json'],
    deny: [
      '.env', '.env.*', '*.{crt,pem}', '**/.git/**',
      '**/.rer/**', '**/.seed/**', '**/exports/**', '**/*.rer',
      '**/src/first-run.json',
    ],
  },
}

function privateBranding(): Plugin {
  let file: string
  return {
    name: 'balm:private-branding',
    apply: 'serve',
    configResolved(config) {
      file = normalizePath(join(config.root, brandingFile)).toLowerCase()
    },
    // Protect the raw file before Vite's static and transform middleware.
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        let pathname: string
        try {
          pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname)
        } catch {
          return next()
        }
        if (!pathname.split(/[/\\]/).some(segment => segment.toLowerCase() === 'branding.json')) return next()
        res.statusCode = 404
        res.end()
      })
    },
    applyToEnvironment: environment => environment.config.consumer === 'client',
    load: {
      order: 'pre',
      handler(id) {
        if (id.split(/[?#]/, 1)[0].toLowerCase() === file) {
          throw Object.assign(new Error('Balm branding input is server-only.'), { code: 'ERR_DENIED_ID', id })
        }
      },
    },
  }
}

export default defineConfig(({ command, isPreview }) => ({
  server,
  define: { __BALM_NAME__: JSON.stringify(JSON.parse(readFileSync(new URL(brandingFile, import.meta.url), 'utf8')).name) },
  plugins: [
    demoSockets(),
    firstRunInput(),
    privateBranding(),
    cloudflare({
      inspectorPort: false,
      viteEnvironment: { name: 'ssr' },
      persistState: { path: process.env.RER_STATE_DIR ?? '.wrangler/state' },
      ...(command === 'serve' && !isPreview
        ? { config: serve }
        : process.env.RER_DEV_ORIGIN ? { config: { vars: local('RER_DEV_ORIGIN') } } : {}),
    }),
    tanstackStart(),
    react(),
    archiveOutputGuard(),
  ],
}))
