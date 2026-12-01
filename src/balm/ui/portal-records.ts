import { form, h, hidden, stamp } from './shared'
import { patientForm } from './portal-content'
import { pt } from './portal-language'

export function patientRecordPanel(d:any) {
 const requests=(d.recordRequests??[]).map((r:any)=>{
  const status=r.delivered_on?'Request fulfilled':r.released_at?'Partial copy available':'Requested'
  const remaining=r.delivered_on?`${pt(d,'The clinic recorded delivery of the remaining records on')} ${h(r.delivered_on)}.`:pt(d,'Your request is still open. Contact the clinic for the remaining records.')
  const copy=r.released_at?`<p>${pt(d,'A partial copy was released')} ${h(r.released_at.slice(0,10))}. ${remaining}</p><p><a href="/portal/records/${h(r.id)}.pdf">${pt(d,'Download record PDF')}</a> · <a href="/portal/records/${h(r.id)}.json">${pt(d,'Download FHIR record')}</a></p>`:`<p>${pt(d,'The clinic is preparing your copy. Contact the clinic if you need help.')}</p>`
  return `<article><h3>${pt(d,status)}</h3><p>${pt(d,'Requested')} ${h(r.requested_at.slice(0,10))} · ${pt(d,'Due')} ${h(r.due_at.slice(0,10))}</p>${copy}</article>`
 }).join('')
 return `<section class="card portal-section" id="records"><h2>${pt(d,'Your patient record')}</h2><p>${pt(d,'Ask for a copy of your record. The clinic reviews and releases a readable PDF and a machine-readable FHIR file here within 30 days. No record is sent by email.')}</p>${patientForm('record.request','',pt(d,'Request my record'))}${requests}</section>`
}
export function recordQueue(s:any) {
 if(s.actor.role!=='owner')return ''
 const requests=s.recordRequests??[]
 if(!requests.length)return ''
 const items=requests.map((r:any)=>{
  const dates=`<h3>${h(r.patient)}</h3><p>${r.overdue?'<strong>Due date passed</strong> · ':''}Due ${stamp(s,r.due_at)} · Requested ${stamp(s,r.requested_at)}</p><p><a href="/app/clients/${h(r.client_id)}">Open patient file</a></p>`
  if(r.completed_at)return `<article class="entry">${dates}<p><strong>Request fulfilled.</strong> Remaining records delivered ${h(r.delivered_on)}.</p><p>${h(r.completion_details)}</p><p>Recorded ${stamp(s,r.completed_at)} by ${h(r.completed_by)}</p></article>`
  if(r.released_at){
   const completion=form('record.complete','/app#record-requests',hidden('id',r.id)+
    '<label>Delivery date<input type="date" name="deliveredOn" required></label><label>Delivery details<textarea name="details" maxlength="500" required></textarea></label><p class="help">Describe which records were delivered and how, or enter a delivery reference.</p><label class="check"><input type="checkbox" name="confirm" required><span>I confirm that all remaining records have been delivered.</span></label>','Record delivery and fulfill request')
   return `<article class="entry">${dates}<p><strong>Partial copy delivered ${stamp(s,r.released_at)}.</strong> This request stays open until the remaining records are delivered. Record that delivery here after using the clinic’s complete-record process.</p>${completion}</article>`
  }
  const review=r.prepared_id?`<p>Review both fixed originals: <a href="/api/balm/records/${h(r.prepared_id)}.pdf">Preview PDF</a> · <a href="/api/balm/records/${h(r.prepared_id)}.json">Preview FHIR</a>.</p><p class="help">The partial copy includes notes, intake, plans, diagnoses, exercises, coverage, billing facts and messages, with available image and document originals attached in FHIR. Shared multi-patient transport batches, some original categories and complete structured clinical mappings are not included.</p>${form('record.release','/app#record-requests',hidden('id',r.id)+hidden('packageId',r.prepared_id)+hidden('sha256',r.prepared_sha256)+'<label class="check"><input type="checkbox" name="confirm" required><span>I reviewed both copies and approve this exact partial delivery. I will fulfill the remaining record categories through the clinic’s complete-record process.</span></label>','Release partial record copy')}`:''
  return `<article class="entry">${dates}${form('record.prepare','/app#record-requests',hidden('id',r.id),'Prepare record copy')}${review}</article>`
 }).join('')
 return `<section class="panel full" id="record-requests"><h2>Patient record requests</h2>${items}</section>`
}
