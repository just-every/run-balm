import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { cloudflare } from '@cloudflare/vite-plugin'
import { archiveOutputGuard } from '@runeditrun/rer/archive-output'
import { firstRunInput } from '@runeditrun/rer/first-run-input'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, normalizePath, type Plugin } from 'vite'
import branding from './src/branding.json'
import { demoSockets } from './src/modules/demo/vite.mjs'

// Only `vite dev` loads the local-only entry and the checkout's dev key; a build
// keeps src/server.ts and never sees either (rer build checks its output).
const local = (name: string) => process.env[name] ? { [name]: process.env[name] } : {}
const serve = { main: './src/server.dev.ts', vars: { ...local('RER_DEV_ORIGIN'), ...local('RER_DEV_KEY'), ...local('RER_DEV_IDENTITY'), ...local('RER_MODELS_SERVICE'), ...local('RER_MODELS_KEY'), ...local('RER_DEMO'), ...local('RER_DEMO_EXPIRES') } }

// Setup writes company details to these two JSON files. The Worker can import
// them internally. The client only needs the public name for its document title.
const server = {
  fs: {
    allow: ['src', 'public', 'node_modules', 'deploy-site.json'],
    deny: [
      '.env', '.env.*', '*.{crt,pem}', '**/.git/**',
      '**/.rer/**', '**/.seed/**', '**/exports/**', '**/*.rer',
      '**/src/first-run.json', '**/src/branding.json',
    ],
  },
}

function workerBranding(): Plugin {
  let file: string
  return {
    name: 'balm:worker-branding',
    apply: 'serve',
    configResolved(config) {
      file = normalizePath(join(config.root, 'src/branding.json'))
    },
    applyToEnvironment: environment => environment.config.consumer === 'server',
    load: {
      order: 'post',
      handler(id) {
        if (id === file) return readFile(file, 'utf8')
      },
    },
  }
}

export default defineConfig(({ command, isPreview }) => ({
  server,
  define: { __BALM_NAME__: JSON.stringify(branding.name) },
  plugins: [
    demoSockets(),
    firstRunInput(),
    workerBranding(),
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
