import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'esbuild'
import { run } from './harness.mjs'
import { bookOnline, clinic, slots } from './clinic.mjs'
import { hostingProfile, hostingFixture, patientMode, readinessFixture } from './readiness-fixture.mjs'
import { authorizeTestSession } from './staff-second-step.mjs'

const company = 'Northern Coast Centre for Occupational Therapy, Hand Rehabilitation and Sports Physiotherapy'

test('a mail-off trial refuses email and admits its owner with a one-use rer signin grant', { timeout: 120_000 }, () => run(async h => {
  const ip = { 'cf-connecting-ip': '192.0.2.40' }
  const signin = await h.send('/signin')
  assert.equal(signin.status, 200)
  assert.ok(signin.text.includes(company))
  assert.doesNotMatch(signin.text, /action="\/auth\/magic-link"/)
  const email = await h.send('/auth/magic-link', { email: h.auth.OWNER_EMAIL }, '', ip)
  assert.equal(email.status, 503)
  assert.deepEqual(email.value, { error: 'mail_off' })

  // At the Cloudflare D1 edge, seed the same grant rer signin mints.
  const token = randomBytes(32).toString('base64url')
  const digest = createHash('sha256').update('owner-signin\0' + token).digest('hex')
  const now = Date.now()
  await h.db.prepare(`INSERT INTO oa_owner_signins(id,token_hash,operator_id,operator_version,created_at,expires_at)
    SELECT ?,?,id,version,?,? FROM oa_operators WHERE email=? AND role='owner' AND status='active'`)
    .bind(randomUUID(), digest, now, now + 60_000, h.auth.OWNER_EMAIL).run()
  const grant = await h.send('/auth/owner-signin?token=' + token)
  assert.equal(grant.status, 200)
  assert.ok(grant.text.includes(company))
  const portal = await h.send('/portal')
  assert.equal(portal.status, 200)
  assert.ok(portal.text.includes(company))
  const entered = await h.send('/auth/owner-signin', { token }, '', ip)
  assert.equal(entered.status, 303)
  assert.ok(entered.cookie)
  assert.equal((await h.send('/auth/owner-signin', { token }, '', ip)).status, 400)

  await authorizeTestSession(h.send, entered.cookie, h.auth.OWNER_EMAIL, h.auth.SESSION_SECRET + ':memory')
  assert.equal((await h.send('/setup', undefined, entered.cookie)).status, 200)
  assert.equal((await h.form('/setup', { confirm: 'yes' }, entered.cookie)).status, 303)
  await h.cmd('settings.save', { clinicName: 'Mail-Off Clinic', timeZone: 'America/New_York' }, entered.cookie)
  const invited = await h.cmd('staff.save', { name: 'Pat Staff', email: 'pat@clinic.example', role: 'practitioner', active: true }, entered.cookie)
  const apiInvite = await h.cmd('staff.invite', { id: invited.id }, entered.cookie)
  assert.equal(apiInvite.delivery, 'failed')
  const inviteUrl = new URL(apiInvite.inviteUrl)
  const invite = await h.send(inviteUrl.pathname + inviteUrl.search)
  assert.equal(invite.status, 200)
  assert.ok(invite.text.includes(company))
  assert.match(apiInvite.inviteUrl, /^https?:\/\/[^/]+\/auth\/confirm\?token=/)
  const formInvite = await h.form('/app/action?name=staff.invite&returnTo=%2Fapp%2Fclinic', { id: invited.id }, entered.cookie)
  assert.equal(formInvite.status, 200)
  assert.match(formInvite.text, /no email was sent/i)
  assert.doesNotMatch(formInvite.text, /emailed a sign-in link/i)
  assert.match(formInvite.text, /Single-use sign-in link \(shown once\)/)
  assert.match(formInvite.text, /\/auth\/confirm\?token=/)
  assert.deepEqual(h.outboundRequests, [])
}, { auth: { MAIL_PROVIDER: 'none', MAIL_FROM: '', MAIL_API_KEY: '' }, autoMfa: false,
  branding: { businessName: company } }))

const zone = 'America/Chicago'
const localDate = t => new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t))
const localClock = t => new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(t))
const unescape = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
const hiddenValue = (html, name) => unescape(html.match(new RegExp(`name="${name}" value="([^"]*)"`))[1])

test('US-001: US clinic setup, availability, booking and immutable USD invoices', () => run(async h => {
  await h.finishSetup()
  // No zone is assumed: the owner's first page asks for it (US zones first), and booking waits for it.
  const first = await h.send('/app/clinic', undefined, h.owner)
  assert.match(first.text, /<h1>Your clinic’s time zone<\/h1>/); assert.doesNotMatch(first.text, /Australia\/Brisbane" selected|Times are in/)
  assert.match(first.text, /<option value="">Choose your clinic’s time zone<\/option><optgroup label="United States"><option value="America\/New_York">/)
  // Setup's application name is the clinic's until the owner names it.
  assert.match(first.text, /name="clinicName" type="text" value="Pend Oreille Hand Therapy"/)
  const unopened = (await h.send('/book')).text
  assert.match(unopened, /Online booking is not open yet/); assert.match(unopened, /<title>Book online · Pend Oreille Hand Therapy<\/title>/)
  assert.equal((await h.cmd('appointment.book', { clientId: 'none', practitionerId: 'none', serviceId: 'none', date: '2030-01-07', time: '09:00' }, h.owner, 409)).code, 'clinic_time_zone_not_set')
  const chosen = await h.form('/app/action?name=settings.save&returnTo=%2Fapp', { clinicName: 'Lakeside Therapy', timeZone: zone, taxId: '12-3456789', taxIdType: 'EIN', practiceNpi: '1234567893', streetAddress: '100 Lake Street', city: 'Chicago', state: 'IL', postalCode: '60601-1234', bookingOpen: 'true' }, h.owner)
  assert.equal(chosen.status, 303); assert.equal(chosen.location, '/app')
  assert.match((await h.send('/app', undefined, h.owner)).text, /Times are in Central time \(America\/Chicago\)\./)
  const service = await h.cmd('service.save', { name: 'Evaluation', durationMinutes: 45, priceCents: 15000 })
  const sarah = await h.staff('Sarah', 'practitioner', { profession: 'Physical Therapist' })
  const hours = { practitionerId: sarah.id, hoursForm: 'on', d1_open: 'on', d1_start: '09:00', d1_end: '17:00', d1_break0_start: '12:00', d1_break0_end: '13:00', d3_open: 'on', d3_start: '08:00', d3_end: '12:00' }
  const outside = await h.form('/app/action?name=hours.save&returnTo=/app/clinic', { ...hours, d1_break0_end: '18:00' }, h.owner)
  assert.equal(outside.status, 400); assert.match(outside.text, /Monday: a break must fall inside the working hours/)
  assert.equal((await h.form('/app/action?name=hours.save&returnTo=/app/clinic', hours, h.owner)).status, 303)
  const clinicPage = await h.send('/app/clinic', undefined, h.owner)
  assert.match(clinicPage.text, /value="1234567893"/); assert.match(clinicPage.text, /value="60601-1234"/)
  assert.match(clinicPage.text, /Monday 9:00 AM–12:00 PM, 1:00 PM–5:00 PM/); assert.match(clinicPage.text, /Wednesday 8:00 AM–12:00 PM/)
  assert.doesNotMatch(clinicPage.text, /Weekly hours \(JSON\)/)
  // The installer chose a rehearsal at install: the owner sees who chose it and is the only one who can change it.
  assert.match(clinicPage.text, /Patient mode: demo\. Patient creation is permitted/)
  assert.match(clinicPage.text, /Set by the installer for a rehearsal: synthetic patients only\. Only you can change it/)
  assert.match((await h.send('/app/clients', undefined, h.owner)).text, /Rehearsal, set by the installer: online booking takes synthetic patients only/)
  assert.equal((await h.cmd('client.save', { firstName: 'Desk', lastName: 'Entry', dateOfBirth: '1980-01-01' }, h.owner, 409)).code, 'hosting_readiness_required', 'desk entry waits for the owner')

  let monday = Date.now() + 3 * 86400_000
  while (new Date(localDate(monday) + 'T00:00:00Z').getUTCDay() !== 1) monday += 86400_000
  const day = localDate(monday), page = await h.send(`/book?serviceId=${service.id}&practitionerId=${sarah.id}&from=${day}`)
  assert.equal(page.status, 200)
  const starts = [...page.text.matchAll(/start=([0-9T%A-Z.-]+Z)/g)].map(m => decodeURIComponent(m[1]))
  const on = date => starts.filter(s => localDate(s) === date).map(localClock)
  const next = n => localDate(Date.parse(day + 'T12:00:00Z') + n * 86400_000)
  assert.deepEqual(on(day), ['09:00', '09:15', '09:30', '09:45', '10:00', '10:15', '10:30', '10:45', '11:00', '11:15', '13:00', '13:15', '13:30', '13:45', '14:00', '14:15', '14:30', '14:45', '15:00', '15:15', '15:30', '15:45', '16:00', '16:15'])
  assert.deepEqual(on(next(1)), [], 'Tuesday is not worked')
  assert.equal(on(next(2))[0], '08:00')
  const one = starts.find(s => localDate(s) === day && localClock(s) === '13:00')
  assert.match(page.text, /Rehearsal: Lakeside Therapy is not taking real patients yet\. Use made-up details only\./)
  const booked = await bookOnline(h, service.id, sarah.id, one, { email: 'ana@patient.example', firstName: 'Ana' })
  assert.equal(booked.status, 303, booked.text)
  assert.match(booked.location, /^\/intake\//)
  assert.equal((await h.send(booked.location)).status, 200)
  const chosenBy = await h.db.prepare("SELECT actor_role,detail FROM bm_audit WHERE action='hosting.mode_changed'").all()
  assert.deepEqual(chosenBy.results.map(r => r.actor_role), ['installer']); assert.match(chosenBy.results[0].detail, /^demo:/)
  const patient = (await h.state()).clients.find(c => c.first_name === 'Ana')
  const file = await h.send('/api/balm/clients/' + patient.id, undefined, h.owner)
  assert.equal(file.value.client.phone, '+13125550100')
  const details = { clinicName: 'Lakeside Therapy', timeZone: zone }
  for (const invalid of [{ taxId: '123' }, { practiceNpi: '1234567890' }, { state: 'ZZ' }, { postalCode: '6060' }]) await h.cmd('settings.save', { ...details, ...invalid }, h.owner, 400)
  await h.cmd('hours.save', { practitionerId: sarah.id, hours: [0,1,2,3,4,5,6].map(weekday => ({ weekday, start: '00:00', end: '24:00' })) })
  let past = Date.now() - 3 * 3600_000
  if (localClock(past) > '22:00') past -= 3 * 3600_000
  const visit = await h.cmd('appointment.book', { clientId: patient.id, practitionerId: sarah.id, serviceId: service.id, date: localDate(past), time: localClock(past) })
  await h.cmd('appointment.attend', { id: visit.appointmentId }, sarah.cookie)
  const invoice = await h.cmd('invoice.prepare', { appointmentId: visit.appointmentId })
  await h.cmd('invoice.approve', { id: invoice.id })
  const download = await h.send(`/api/balm/invoices/${invoice.id}.html`, undefined, h.owner)
  assert.equal(download.status, 200)
  for (const fact of ['USD', '$150.00', '12-3456789', '1234567893', '100 Lake Street, Chicago, IL 60601-1234', 'Apr 2, 1988']) assert.ok(download.text.includes(fact), fact)
  await h.cmd('settings.save', { ...details, taxIdType: 'SSN', taxId: '123-45-6789' })
  assert.equal((await h.state()).settings.tax_id_type, 'SSN')
  assert.equal((await h.send(`/api/balm/invoices/${invoice.id}.html`, undefined, h.owner)).text, download.text, 'issued invoice keeps its original identity')
  // The owner's choice ends the installer's rehearsal for good; the install setting never re-applies it.
  await h.cmd('hosting.mode', patientMode('blocked'))
  const later = starts.find(s => localDate(s) === day && localClock(s) === '15:00')
  const refused = await bookOnline(h, service.id, sarah.id, later, { email: 'ben@patient.example', firstName: 'Ben' })
  assert.equal(refused.status, 409); assert.match(refused.text, /The owner must review Hosting and patient mode/)
  assert.doesNotMatch((await h.send('/app/clinic', undefined, h.owner)).text, /Set by the installer/)
  assert.match((await h.send('/book')).text, /<title>Book online · Lakeside Therapy<\/title>/, "the owner's name wins over setup's")
}, { patientMode: false, auth: { BALM_INSTALL_PATIENT_MODE: 'demo' }, branding: { name: 'Pend Oreille Hand Therapy' } }))

test('US-001: a Cliniko patient export is uploaded as a file, read with US dates, flagged where ambiguous, and imported from a readable preview', () => run(async h => {
  await h.finishSetup()
  // The clinic setup named (BUSINESS_NAME, WORKSPACE_TIMEZONE) opens online booking under its name and zone until the owner saves his own.
  assert.match((await h.send('/book')).text, /<title>Book online · Pend Oreille Hand Therapy<\/title>[\s\S]*Online booking is not set up yet/)
  assert.deepEqual({ ...await h.db.prepare('SELECT clinic_name,time_zone,time_zone_chosen FROM bm_settings').first() }, { clinic_name: 'Pend Oreille Hand Therapy', time_zone: 'America/Los_Angeles', time_zone_chosen: 1 })
  await h.cmd('settings.save', { clinicName: 'Lakeside Therapy', timeZone: zone })
  const upload = async (name, text, dateFormat) => {
    // The multipart body a browser sends for the page's file field.
    const boundary = 'balm-test-boundary', part = (field, value, file) => `--${boundary}\r\nContent-Disposition: form-data; name="${field}"${file ? `; filename="${file}"\r\nContent-Type: text/csv` : ''}\r\n\r\n${value}\r\n`
    const body = part('file', text, name) + (dateFormat ? part('dateFormat', dateFormat) : '') + `--${boundary}--\r\n`
    const response = await h.mf.dispatchFetch(h.origin + '/app/action?name=import.preview&returnTo=%2Fapp%2Fimport', { method: 'POST', headers: { origin: h.origin, cookie: h.owner, 'content-type': `multipart/form-data; boundary=${boundary}` }, body, redirect: 'manual' })
    return { status: response.status, text: await response.text() }
  }
  const file = await readFile('tests/fixtures/cliniko-export-us.csv', 'utf8')
  const preview = await upload('Patients-Cliniko-20261017.csv', file)
  assert.equal(preview.status, 200, preview.text.match(/role="alert">([^<]*)/)?.[1])
  assert.match(preview.text, /Preview: Patients-Cliniko-20261017\.csv · 3 patients/)
  assert.match(preview.text, /MM\/DD\/YYYY/)
  assert.match(preview.text, /<td>Ana Lopez<\/td><td>Apr 12, 1988<\/td>/); assert.match(preview.text, /<td>Ben Okafor<\/td><td>Dec 25, 1990<\/td>/)
  assert.match(preview.text, /04\/12\/1988 is read as April 12, 1988\. Written the other way round it would be December 4, 1988/)
  assert.doesNotMatch(preview.text, /<pre>|byKind|erased_at|created_via/)

  const dayFirst = await upload('day-first.csv', file.replace('12/25/1990', '25/12/1990'))
  assert.equal(dayFirst.status, 422); assert.match(dayFirst.text, /25\/12\/1990 is not a real MM\/DD\/YYYY date\. If your file writes dates as DD\/MM\/YYYY/)

  // Browsers send every field's line breaks as CRLF, so the posted fields are normalized the same way.
  const posted = Object.fromEntries(['csvBase64', 'dateFormat', 'fingerprint'].map(name => [name, hiddenValue(preview.text, name).replace(/\r?\n/g, '\r\n')]))
  const apply = await h.form('/app/action?name=import.apply&returnTo=/app/import', posted, h.owner)
  assert.equal(apply.status, 303, apply.text)
  const s = await h.state()
  assert.deepEqual(s.clients.map(c => [c.first_name, c.date_of_birth]).sort(), [['Ana', '1988-04-12'], ['Ben', '1990-12-25'], ['Cara', '1975-06-30']])
  const job = s.importJobs[0]
  assert.equal(job.state, 'completed')
  const journal = await h.form('/app/action?name=import.journal&returnTo=/app/import', { jobId: job.id }, h.owner)
  assert.equal(journal.status, 200); assert.match(journal.text, /Imported: 3 of 3 patients/); assert.match(journal.text, /Download the original file/)
  const original = await h.send(`/api/balm/imports/${job.id}/original.csv`, undefined, h.owner)
  assert.equal(original.status, 200); assert.equal(original.text, file)
}, { branding: { name: 'Hand Desk', businessName: 'Pend Oreille Hand Therapy', timeZone: 'America/Los_Angeles' } }))

test('HIPAA-001: owner records readiness facts and BAAs; SMS stays off without an active agreement', () => run(async h => {
  const { readinessFacts, recordTestBaa } = await import('./readiness-fixture.mjs')
  await h.finishSetup()
  await h.cmd('settings.save',{clinicName:'Synthetic readiness clinic',timeZone:'America/Chicago'})
  let readiness=(await h.send('/api/balm/readiness.json',undefined,h.owner)).value
  assert.equal(readiness.ready,false)
  assert.deepEqual(readiness.missing,['privacy_officer','security_officer','risk_analysis','risk_reviewed_on','encryption_at_rest','encryption_in_transit','mail_baa','sms_baa'])
  assert.deepEqual(readiness.subprocessors.map(p=>p.key),['mail','sms','fax','clearinghouse','video','scribe','backups','hosting'])
  await h.cmd('reminders.settings',{leadMinutes:'1440',sms:true},h.owner,409)
  assert.equal((await h.state()).reminders.reminder_sms,0)
  assert.equal(h.outboundRequests.length,0)
  await h.cmd('scribe.save',{provider:'anthropic',key:'synthetic-balm-907'},h.owner,409)
  await h.cmd('backup.save',{},h.owner,409)
  const incomplete={...readinessFacts,riskAnalysis:''}
  await h.cmd('readiness.save',incomplete,h.owner,400)
  assert.equal((await h.send('/api/balm/readiness.json',undefined,h.owner)).value.record,null)
  await h.cmd('readiness.save',readinessFacts)
  await h.cmd('readiness.baa.record',{processor:'sms',provider:'synthetic-balm-914',plan:'Free',reference:'synthetic-balm-915',signedOn:'2026-09-01',attest:true},h.owner,400)
  const mail=await recordTestBaa(h,'mail'),sms=await recordTestBaa(h,'sms')
  await h.cmd('reminders.settings',{leadMinutes:'1440',sms:true})
  readiness=(await h.send('/api/balm/readiness.json',undefined,h.owner)).value
  assert.equal(readiness.ready,true)
  assert.deepEqual(readiness.missing,[])
  assert.equal(readiness.record.privacy_officer,readinessFacts.privacyOfficer)
  assert.equal(readiness.record.security_officer,readinessFacts.securityOfficer)
  assert.equal(readiness.record.risk_analysis,readinessFacts.riskAnalysis)
  assert.equal(readiness.record.encryption_at_rest,readinessFacts.encryptionAtRest)
  assert.equal(readiness.record.encryption_in_transit,readinessFacts.encryptionInTransit)
  assert.deepEqual(readiness.baas.map(b=>b.id).sort(),[mail.id,sms.id].sort())
  assert.deepEqual(readiness.baas.map(b=>[b.processor,b.provider,b.plan,b.reference,b.signed_on,b.recorded_by]).sort((a,b)=>a[0].localeCompare(b[0])),[
    ['mail','synthetic-balm-904 mail','synthetic-balm-905 covered plan','synthetic-balm-906 signed agreement','2026-09-01','owner@clinic.example'],
    ['sms','synthetic-balm-904 sms','Twilio Security','synthetic-balm-906 signed agreement','2026-09-01','owner@clinic.example'],
  ])
  const response=await h.send('/api/balm/readiness.json',undefined,h.owner)
  assert.equal(response.headers.get('content-disposition'),'attachment; filename=balm-readiness.json')
  await h.cmd('client.save',{firstName:'Synthetic',lastName:'Readiness',phone:'+15125550199'})
  await h.form('/portal/sms',{phone:'+15125550199'})
  assert.equal(h.outboundRequests.filter(r=>r.origin==='https://api.twilio.com').length,1,'recorded BAA permits the configured SMS edge')
  await h.cmd('readiness.baa.revoke',{id:sms.id})
  await h.form('/portal/sms',{phone:'+15125550199'})
  assert.equal(h.outboundRequests.filter(r=>r.origin==='https://api.twilio.com').length,1,'revocation fences send even while reminders remain enabled')
  await h.cmd('reminders.settings',{leadMinutes:'1440',sms:true},h.owner,409)
  readiness=(await h.send('/api/balm/readiness.json',undefined,h.owner)).value
  assert.equal(readiness.ready,false)
  assert.deepEqual(readiness.missing,['sms_baa'])
  assert.ok(readiness.baas.find(b=>b.id===sms.id).revoked_at)
  const desk=await h.staff('ReadinessDesk','reception')
  await h.cmd('readiness.save',readinessFacts,desk.cookie,403)
  await h.cmd('readiness.baa.record',{processor:'sms'},desk.cookie,403)
  await h.cmd('readiness.baa.revoke',{id:mail.id},desk.cookie,403)
  assert.equal((await h.send('/api/balm/readiness.json',undefined,desk.cookie)).status,403)
  assert.equal((await h.state(desk.cookie)).readiness,null)
  const audits=(await h.db.prepare("SELECT action FROM bm_audit WHERE action LIKE 'readiness.%'").all()).results.map(r=>r.action)
  for(const action of ['readiness.recorded','readiness.baa_recorded','readiness.baa_revoked','readiness.exported'])assert.ok(audits.includes(action),action)
  assert.equal(h.outboundRequests.filter(r=>r.origin==='https://api.twilio.com').length,1)
}, { outbound:async request=>{assert.equal(new URL(request.url).hostname,'api.twilio.com');return Response.json({sid:'synthetic-balm-913',status:'queued'},{status:201})},readiness:false,auth:{SMS_PROVIDER:'twilio',TWILIO_ACCOUNT_SID:'synthetic-balm-908',TWILIO_AUTH_TOKEN:'synthetic-balm-909',TWILIO_FROM:'+15125550100'} }))


test('HIPAA-005: hosting qualification fences patient creation, incomplete R2 coverage, revocation and inactive authority', () => run(async h => {
 const {service,practitioners:[practitioner]}=await clinic(h)
 const slot=(await slots(h,service.id,practitioner.id))[0]
 const patient={firstName:'Synthetic',lastName:'Hosting',dateOfBirth:'1980-01-01'}
 const before=()=>h.db.prepare('SELECT (SELECT COUNT(*) FROM bm_clients) AS patients,(SELECT COUNT(*) FROM bm_booking_payments) AS reservations,(SELECT COUNT(*) FROM bm_card_payments) AS payments').first()
 const empty=await before(),egress=h.outboundRequests.length
 const refuse=async()=>{
  assert.equal((await h.cmd('client.save',patient,h.owner,409)).code,'hosting_readiness_required')
  const booking=await bookOnline(h,service.id,practitioner.id,slot)
  assert.equal(booking.status,409); assert.match(booking.text,/The owner must review Hosting and patient mode under Clinic settings/)
  assert.deepEqual(await before(),empty)
  assert.equal(h.outboundRequests.length,egress,'refusal has no provider effect')
 }
 await refuse()
 const incomplete=await hostingFixture(h,{coveredServices:['workers','d1']})
 await h.cmd('hosting.mode',patientMode('real',incomplete.id),h.owner,409)
 await readinessFixture(h)
 await h.cmd('hosting.mode',patientMode('real',incomplete.id),h.owner,409)
 for(const change of [{account:'synthetic-balm-other'},{deployment:'synthetic-balm-other'}, {services:['workers','d1']},{serviceEvidence:{workers:'synthetic-balm-928',d1:'synthetic-balm-929'}},{provider:'aws'}]){
  const wrong=await hostingFixture(h,change)
  await h.cmd('hosting.mode',patientMode('real',wrong.id),h.owner,409)
 }
 const valid=await hostingFixture(h)
 // A complete hosting record still cannot substitute for the practice readiness review.
 await h.db.prepare("UPDATE bm_readiness SET risk_analysis='' WHERE id=1").run()
 await h.cmd('hosting.mode',patientMode('real',valid.id),h.owner,409)
 await readinessFixture(h)
 const desk=await h.staff('HostingDesk','reception')
 for(const name of ['hosting.record','hosting.mode','hosting.revoke'])await h.cmd(name,{...valid.facts,...patientMode('real',valid.id)},desk.cookie,403)
 await h.cmd('hosting.mode',patientMode('real',valid.id))
 const created=await h.cmd('client.save',patient)
 assert.ok((await h.state()).clients.some(c=>c.id===created.id))
 const modeAudit=await h.db.prepare("SELECT detail,subject_id,actor_role FROM bm_audit WHERE action='hosting.mode_changed' AND subject_id=?").bind(valid.id).first()
 assert.equal(modeAudit.actor_role,'owner');assert.equal(modeAudit.subject_id,valid.id);assert.match(modeAudit.detail,/^real:/)
 // Force revocation after the authority read but before the patient transaction's hosting fence.
 await h.db.prepare("CREATE TRIGGER synthetic_hosting_race BEFORE INSERT ON bm_assert BEGIN UPDATE bm_baa_records SET revoked_at='2026-10-01T00:00:00Z' WHERE id='"+valid.baaId+"'; END").run()
 const count=(await before()).patients
 await h.cmd('client.save',{...patient,lastName:'Race'},h.owner,409)
 assert.equal((await before()).patients,count)
 await h.db.prepare('DROP TRIGGER synthetic_hosting_race').run()
 const kit=await hostingFixture(h)
 await h.cmd('hosting.mode',patientMode('real',kit.id))
 const csv='ID,First Name,Last Name,Date of Birth,Email,Mobile\nsynthetic-balm-931,Synthetic,KitRace,1980-01-01,,'
 const preview=await h.cmd('import.preview',{csv})
 await h.db.prepare("CREATE TRIGGER synthetic_hosting_kit_race BEFORE INSERT ON ik_d1_assertions BEGIN UPDATE bm_baa_records SET revoked_at='2026-10-01T00:00:00Z' WHERE id='"+kit.baaId+"'; END").run()
 await h.cmd('import.apply',{csv,fingerprint:preview.fingerprint},h.owner,409)
 assert.equal((await before()).patients,count,'kit transaction refuses revocation after preview and preflight')
 await h.db.prepare('DROP TRIGGER synthetic_hosting_kit_race').run()
 await h.cmd('hosting.mode',patientMode('real',valid.id))
 await h.cmd('readiness.baa.revoke',{id:valid.baaId})
 await h.cmd('client.save',{...patient,lastName:'Revoked'},h.owner,409)
 assert.equal((await bookOnline(h,service.id,practitioner.id,slot)).status,409)
 const fresh=await hostingFixture(h)
 await h.cmd('hosting.mode',patientMode('real',fresh.id))
 await h.cmd('hosting.revoke',{id:fresh.id})
 await h.cmd('client.save',{...patient,lastName:'RevokedHosting'},h.owner,409)
 const current=await hostingFixture(h)
 await h.cmd('hosting.mode',patientMode('real',current.id))
 const operator=await h.db.prepare("SELECT id FROM oa_operators WHERE role='owner'").first()
 await h.db.prepare("INSERT INTO oa_operators(id,email,display_name,role,status,created_at) SELECT 'synthetic-balm-930',replace(email,'owner','synthetic-balm-930'),display_name,role,status,created_at FROM oa_operators WHERE id=?").bind(operator.id).run()
 await h.db.prepare("UPDATE oa_operators SET status='inactive' WHERE id=?").bind(operator.id).run()
 assert.equal((await h.send('/api/balm/command',{name:'hosting.mode',input:patientMode('demo')},h.owner)).status,401)
 assert.equal((await bookOnline(h,service.id,practitioner.id,slot)).status,409,'inactive activation owner cannot admit patients')
 await h.db.prepare("UPDATE oa_operators SET status='active' WHERE id=?").bind(operator.id).run()
 const renewed=await h.signIn(h.auth.OWNER_EMAIL)
 await h.cmd('hosting.mode',patientMode('demo'),renewed)
 assert.ok((await h.cmd('client.save',{...patient,lastName:'Demo'},renewed)).id,'explicit demo mode remains usable for synthetic data')
 await h.cmd('hosting.mode',patientMode('blocked'),renewed)
 const now=await before()
 await h.cmd('client.save',{...patient,lastName:'Blocked'},renewed,409)
 assert.deepEqual(await before(),now)
}, {patientMode:false,readiness:false,auth:{BALM_HOSTING_PROFILE:JSON.stringify(hostingProfile)}}))

async function firstRunHook() {
  const { outputFiles } = await build({ entryPoints: ['src/balm/first-run.ts'], bundle: true, write: false, format: 'esm', platform: 'node' })
  return (await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))).applyFirstRun
}

test('company setup carries only supported offer and practitioner fields into the tracked source', async () => {
  const { adapter } = await import('../scripts/installer/local.mjs')
  const root = await mkdtemp(join(tmpdir(), 'balm-company-prepare-'))
  try {
    const source = join(root, 'src')
    await mkdir(source)
    await writeFile(join(source, 'branding.json'), JSON.stringify({ name: 'Balm', locale: 'en-US' }))
    const content = {
      name: 'Synthetic Clinic',
      offers: [{ name: 'Evaluation', minutes: 45, price: 95, discipline: 'ot', internalReference: 'private offer annotation' }],
      people: [{ name: 'Taylor Reed', email: 'taylor@clinic.example', role: 'OT', hours: { mon: ['09:00-12:00'] }, internalReference: 'private staff annotation' }],
    }
    const path = join(source, 'first-run.json')
    await writeFile(path, JSON.stringify({ content }))
    await adapter.hooks.prepare({ root, input: { APP_NAME: content.name, PRIMARY_COLOR: '#356c60' }, store: { async step() {} } })
    const saved = JSON.parse(await readFile(path, 'utf8')).content
    const [{ internalReference: offerNote, ...offer }] = content.offers
    const [{ internalReference: staffNote, ...person }] = content.people
    assert.deepEqual(saved, { name: content.name, offers: [offer], people: [person] })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('company first run refuses fractional-cent fees without partially applying the setup', () => run(async h => {
  const applyFirstRun = await firstRunHook()
  const content = {
    name: 'Synthetic Clinic', timeZone: zone, currency: 'USD',
    offers: [{ name: 'Exact fee', minutes: 45, price: 95.29 }, { name: 'Entrusted fee', minutes: 45, price: 1.005 }],
  }
  await assert.rejects(applyFirstRun({ DB: h.db }, content), /enter_the_price_in_dollars/)
  assert.equal((await h.db.prepare('SELECT clinic_name FROM bm_settings WHERE id=1').first()).clinic_name, 'My clinic')
  assert.equal((await h.db.prepare('SELECT count(*) n FROM bm_services').first()).n, 0)
  assert.equal((await h.db.prepare("SELECT count(*) n FROM bm_audit WHERE action LIKE 'first_run.%'").first()).n, 0)
}, { unclaimed: true }))

test('company first run cannot populate a previously claimed clinic with an empty catalog', () => run(async h => {
  const applyFirstRun = await firstRunHook()
  const before = await h.state()
  await applyFirstRun({ DB: h.db }, {
    name: 'Another Installation', timeZone: zone, currency: 'USD',
    people: [{ name: 'Outside Practitioner', email: 'outside@clinic.example', role: 'PT' }],
    offers: [{ name: 'Outside Evaluation', minutes: 45, price: 95, discipline: 'pt' }],
    hours: { mon: ['09:00-17:00'] },
  })
  const after = await h.state()
  assert.deepEqual(after.settings, before.settings)
  assert.deepEqual(after.staff, before.staff)
  assert.deepEqual(after.services, before.services)
  assert.deepEqual(after.hours, before.hours)
}, { readiness: false, codeSets: false }))

test('company first run records the offered and imported counts when a catalog entry is omitted', () => run(async h => {
  const applyFirstRun = await firstRunHook()
  await applyFirstRun({ DB: h.db }, {
    currency: 'CAD',
    people: [{ name: 'Desk Staff', email: 'desk@clinic.example', role: 'Receptionist' }],
    offers: [{ name: 'Evaluation', minutes: 45, price: 95 }],
  })
  assert.equal((await h.db.prepare('SELECT count(*) n FROM bm_services').first()).n, 0)
  assert.equal((await h.db.prepare('SELECT count(*) n FROM bm_staff').first()).n, 0)
  const report = await h.db.prepare("SELECT detail FROM bm_audit WHERE action='first_run.omissions'").first()
  assert.equal(report?.detail, 'Added 0 of 1 supplied practitioners and 0 of 1 supplied services')
}, { unclaimed: true }))

test('company first run fills empty clinic configuration once and preserves owner edits', async () => {
  const applyFirstRun = await firstRunHook()
  const content = {
    name: 'Synthetic Creek Therapy', address: '100 Example Lane', timeZone: zone, currency: 'USD',
    people: [
      { name: 'Jordan Clinic', email: 'owner@clinic.example', role: 'Physical therapist' },
      { name: 'Avery Desk', email: 'desk@clinic.example', role: 'Receptionist' },
      { name: 'Casey Therapist', role: 'Occupational therapist' },
    ],
    hours: { mon: ['09:00-12:00', '13:00-17:00'], wed: 'closed' },
    offers: [
      { name: 'Evaluation', minutes: 45, price: 125.29, discipline: 'pt' },
      { name: 'Unpriced service', minutes: 45 },
    ],
  }
  const beforeBootstrap = db => Promise.all([applyFirstRun({ DB: db }, content), applyFirstRun({ DB: db }, content)])
  await run(async h => {
    await h.finishSetup()
    const initial = await h.state()
    assert.equal(initial.settings.address, content.address)
    assert.equal(initial.settings.time_zone, zone)
    assert.deepEqual(initial.staff.map(p => [p.name, p.discipline]), [['Jordan Clinic', 'pt']])
    assert.deepEqual(initial.services.map(s => [s.name, s.price_cents]), [['Evaluation', 12529]])
    assert.deepEqual(JSON.parse(initial.services[0].practitioner_ids), [initial.staff[0].id])
    assert.deepEqual(initial.hours.map(w => [w.weekday, w.start_minute, w.end_minute]), [[1, 540, 720], [1, 780, 1020]])
    assert.equal(initial.settings.clinic_name, content.name)
    assert.equal((await h.send('/app/clinic', undefined, h.owner)).status, 200)
    const [{ id: serviceId }] = initial.services
    const [{ id: practitionerId }] = initial.staff
    const [start] = await slots(h, serviceId, practitionerId)
    assert.ok(start, 'the supplied hours yield a public appointment time')
    const detailsPath = '/book?' + new URLSearchParams({ serviceId, practitionerId, start })
    assert.doesNotMatch((await h.send(detailsPath)).text, /name="dateOfBirth"/)
    assert.equal((await bookOnline(h, serviceId, practitionerId, start)).status, 409)
    assert.equal((await h.db.prepare('SELECT count(*) n FROM bm_clients').first()).n, 0)
    await h.cmd('hosting.mode', { mode: 'demo', reason: 'Synthetic booking exercise', attest: true })
    assert.match((await h.send(detailsPath)).text, /name="dateOfBirth"/)
    const booking = await bookOnline(h, serviceId, practitionerId, start)
    assert.equal(booking.status, 303)
    assert.ok(booking.location?.startsWith('/intake/'))
    assert.equal((await h.send(booking.location)).status, 200)
    const [appointment] = (await h.state()).appointments
    assert.deepEqual([appointment.service_id, appointment.practitioner_id, appointment.start_at], [serviceId, practitionerId, start])
    assert.equal((await h.db.prepare("SELECT COUNT(*) AS n FROM oa_operators WHERE role<>'owner'").first()).n, 0)

    await h.cmd('settings.save', { clinicName: 'Owner’s Clinic', timeZone: 'America/Denver', address: 'Updated address', bookingOpen: false, confirmTimeZone: true })
    await h.cmd('hours.save', { practitionerId: initial.staff[0].id, hours: [] })
    await h.cmd('service.save', { id: initial.services[0].id, priceCents: 13500 })
    await applyFirstRun({ DB: h.db }, { ...content, name: 'Changed installation input', offers: [{ name: 'New offer', minutes: 30, price: 50 }] })
    const edited = await h.state()
    assert.equal(edited.settings.clinic_name, 'Owner’s Clinic')
    assert.equal(edited.settings.address, 'Updated address')
    assert.equal(edited.settings.time_zone, 'America/Denver')
    assert.equal(edited.settings.booking_open, 0)
    assert.deepEqual(edited.hours, [])
    assert.deepEqual(edited.services.map(s => [s.name, s.price_cents]), [['Evaluation', 13500]])
    const audit = await h.db.prepare("SELECT action, actor_role FROM bm_audit WHERE action LIKE 'first_run.%' ORDER BY sequence").all()
    assert.deepEqual(audit.results.map(r => [r.action, r.actor_role]), ['settings', 'practitioners', 'hours', 'services', 'omissions'].map(action => ['first_run.' + action, 'installer']))
    assert.deepEqual(h.outboundRequests, [])
  }, { beforeBootstrap, patientMode: false, readiness: false, codeSets: false, auth: { MAIL_PROVIDER: 'development' } })
})
