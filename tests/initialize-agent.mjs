import assert from 'node:assert/strict'
import { recovery } from './initialize-agent-owner.mjs'

/** The owner opens Balm from the Business in a new session, so Balm asks for the second step again before anything else. */
export default async function ({request}) {
  const asked=await request('/agents/api/agents');await asked.body?.cancel()
  if(asked.status===200)return
  assert.equal(asked.status,401,'a session without its second step reads nothing')
  const verified=await request('/auth/security/verify',{method:'POST',body:JSON.stringify({code:recovery.shift()})});await verified.body?.cancel()
  assert.equal(verified.status,200,'the owner completes the second step')
}
