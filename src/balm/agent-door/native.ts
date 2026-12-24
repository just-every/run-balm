import { ToolRefusal, type ToolContext } from '../../modules/agent-door/index.ts'
import { actor, DomainError, type Actor } from '../domain/model.ts'
import { type Bindings } from '../../auth.server.ts'
import { plain } from '../refusals.ts'

export async function sponsor(env: Bindings, ctx: Pick<ToolContext,'person'|'agent'|'operationId'|'actor'|'approvers'|'clientId'|'scopes'|'consent'|'approvalBatch'>): Promise<Actor> {
  const who = await actor(env.DB, ctx.person.id)
  return { ...who, ...(ctx.approvalBatch?{approvalBatch:ctx.approvalBatch}:{}), ...(ctx.clientId?.startsWith('balm-key:')?{keyId:ctx.clientId.slice(9),doorScopes:[...ctx.scopes]}:{}), ...(ctx.clientId?.startsWith('own-key:')?{ownKeyId:ctx.clientId.slice(8)}:{}), agentAttribution: { id: ctx.agent.id, name: ctx.agent.name, sponsorName: ctx.person.name, label: ctx.actor.label, operationId: ctx.operationId, business:!!ctx.consent, approvers: [...ctx.approvers] } }
}
export async function native<T>(action: () => Promise<T>): Promise<T> {
  try { return await action() } catch (error) {
    if (!(error instanceof DomainError)) throw error
    // A missing record and one this person may not see answer alike.
    if (error.status === 404 || error.status === 403) throw new ToolRefusal('resource_unavailable', 'That record does not exist here or this agent cannot see it.')
    throw new ToolRefusal(error.code, plain(error.code))
  }
}
