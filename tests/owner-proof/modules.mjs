// Synchronous, read-only observations in each actual Node loader, including
// worker threads. No argv, environment, URLs, response bodies or substitutions.
import { registerHooks } from 'node:module'
import { createHash } from 'node:crypto'
import { appendFileSync, readlinkSync } from 'node:fs'
import { threadId } from 'node:worker_threads'
import { basename } from 'node:path'
import { fileURLToPath } from 'node:url'
const output = process.env.PROOF + '/loads'
const tid = basename(readlinkSync('/proc/thread-self'))
registerHooks({
  load(url, context, next) {
    const result = next(url, context)
    const match = /\/node_modules\/@runeditrun\/rer\/((?:global|bin)\/rer\.mjs|cli\/owner-(?:entry-probe|loopback)\.mjs)$/.exec(url)
    if (match) {
      const which =
        fileURLToPath(url).includes('/checkout/node_modules/') ? 'inner' : 'launcher'
      const digest = createHash('sha256').update(result.source).digest('hex')
      appendFileSync(output, [which, match[1], digest, process.pid, tid, threadId].join(' ') + '\n')
    }
    return result
  },
})
