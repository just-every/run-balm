import type { integrationState } from '../portal/integrations'
import {check,copyBox,entry,field,form,h,hidden,panel,select,stamp} from './shared'

export const scopeChoices:[string,string][]=[['migration.prepare','Prepare migration mapping only'],['appointments.read','Read schedule only'],['appointments.read invoice.prepare','Read schedule and prepare invoices'],['patients.read','Read patient contacts only'],['charges.read','Read invoice amounts only'],['payments.read','Read recorded payments only'],['context.read invoice.prepare reminder.prepare intake.prepare','Assistant workspace and all three preparations']]
const webhookLabels = { 'appointment.booked': 'Booking', 'payment.posted': 'Payment posted' }

export function integrationPanel(s:any,created:any){
 const d: Awaited<ReturnType<typeof integrationState>> = s.integrations
 if(!d)return ''
 const path = '/app/agent'
 const registration = form('integration.hook.create',path,
  field('url','Your HTTPS webhook address','','url','required maxlength="1000"')
  + select('eventType','Notification type',Object.entries(webhookLabels),'appointment.booked')
  + check('consent','I control this destination and authorize the selected notification type.'),
  'Add webhook')
 const hooks = d.hooks.map(hook=>{
  const label = hook.event_type === 'payment.posted' ? 'payment' : 'booking'
  const status = hook.revoked_at ? 'Revoked' : 'Active'
  const summary = `<p>${webhookLabels[hook.event_type]} · ${status} · Consent recorded ${stamp(s,hook.consent_at)}</p>`
  if(hook.revoked_at)return entry(hook.url,summary)
  const queue = d.pending.find(queue=>queue.hookId===hook.id)
  const events = queue?.events ?? []
  const review = events.length ? form('integration.hook.deliver',path,hidden('hookId',hook.id)
   + select('eventId',webhookLabels[hook.event_type]+' event',[['','Choose an event'],...events.map(event=>[event.id,`${event.created_at} · ${event.id}`] as [string,string])])
   + check('confirm',`I approve sending this ${label} notification to this destination now.`),
   `Send approved ${label} notification`) : `<p>No ${label} notifications available to send.</p>`
  const anchor = 'webhook-'+hook.id
  const latest = queue?.hasCursor ? `<a href="${path}#${h(anchor)}">Latest notifications</a>` : ''
  const older = queue?.older ? `<a href="${path}?webhook=${encodeURIComponent(hook.id)}&amp;before=${encodeURIComponent(queue.older)}#${h(anchor)}">Older notifications</a>` : ''
  const navigation = latest || older ? `<p>${[latest,older].filter(Boolean).join(' · ')}</p>` : ''
  return entry(hook.url,summary + review + navigation + form('integration.hook.revoke',path,hidden('id',hook.id),'Revoke webhook',true),anchor)
 }).join('')
 const secret = created?.secret ? '<p>Copy the signing secret now. It is shown once.</p>'+copyBox('hook-secret','Webhook signing secret',created.secret) : ''
 const history = d.deliveries.length ? '<h3>Delivery history</h3>'+d.deliveries.map(v=>
  `<p>${h(v.event_id)} · ${h(v.outcome)}${v.response_status?' · HTTP '+h(v.response_status):''} · ${stamp(s,v.approved_at)}</p>`).join('') : ''
 return panel('Webhooks',
  '<p>Send a signed notification with an opaque booking or recorded invoice payment ID to a tool you control. Each send needs your approval. Failed or uncertain sends are never retried automatically. Sending is unavailable on RER Managed hosting.</p>'
  + registration + secret + hooks + history,'full')
}
