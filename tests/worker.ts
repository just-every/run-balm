// The same production auth and product HTTP handlers, on real workerd and D1.
import { authResponse, runtimeBindings, type Bindings } from '../src/auth.server'
import { lobbyResponse } from '../src/base/lobby'
import { setupStateResponse } from '../src/base/setup-state'
import { identity } from '../src/identity'
import { balmResponse } from '../src/balm/http'
import { sendDueReminders } from '../src/balm/reminders/scheduler'
import { runDueBackup } from '../src/balm/backup'
import { expireVideoRooms } from '../src/balm/video/rooms'
import { progressWaitlistOffers } from '../src/balm/scheduling/patient-effects'
import { queueDueEligibilityCohorts } from '../src/balm/insurance/eligibility-batches'
export default { async scheduled(controller: ScheduledController, env: Bindings) {
  await expireVideoRooms(env.DB, controller.scheduledTime)
  await progressWaitlistOffers(env)
  await sendDueReminders(env, controller.scheduledTime)
  await runDueBackup(env, controller.scheduledTime)
  await queueDueEligibilityCohorts(env.DB, controller.scheduledTime)
}, async fetch(request: Request, env: Bindings) {
  return await authResponse(request, env) ?? await balmResponse(request, env)
    ?? await setupStateResponse(request, runtimeBindings(env))
    ?? await lobbyResponse(request, runtimeBindings(env), identity)
    ?? new Response('Not found', { status: 404 })
} }
