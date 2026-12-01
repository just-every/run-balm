import assert from 'node:assert/strict'
import { chartFixture } from './chart-template-journey.mjs'
import { clinic, pastVisit } from './clinic.mjs'
import { portalLogin } from './portal-billing.mjs'
import { viewportProof } from './viewport-proof.mjs'

async function bytes(h, path, cookie) {
 const response = await h.mf.dispatchFetch(h.origin + path, { headers: { cookie } })
 assert.equal(response.status, 200)
 return Buffer.from(await response.arrayBuffer())
}

export async function letterFixture(h) {
 await h.finishSetup()
 const {service,practitioners:[priya,other]}=await clinic(h,['Priya','Other'])
 const patient=await h.cmd('client.save',{firstName:'Letter',lastName:'Patient',email:'letter@patient.example',dateOfBirth:'1980-01-02'})
 const episode=await h.cmd('episode.open',{clientId:patient.id,title:'Right knee progress',start:'direct_access'})
 const visit=await pastVisit(h,patient.id,priya,service.id,h.owner,2,{episodeId:episode.id})
 const note=await h.cmd('note.write',{clientId:patient.id,appointmentId:visit,body:'Knee flexion improved to 110 degrees. Continue graded exercise.'},priya.cookie)
 await h.cmd('note.sign',{id:note.id,revision:1,signature:'Priya',credentials:'PT',attest:true},priya.cookie)
 return {priya,other,patient,episode,note}
}
export async function letterJourney(h) {
 const {priya,other,patient,episode,note}=await letterFixture(h)
 const desk=await h.staff('Letterdesk','reception')
 const biller=await h.staff('Letterbiller','biller')
 await h.cmd('letter.prepare',{noteId:note.id},biller.cookie,403)
 const agent=await h.cmd('agent.create',{label:'Letter access refused'})
 assert.equal((await h.send('/api/balm/agent/command',{name:'letter.prepare',input:{noteId:note.id}},'',{authorization:'Bearer '+agent.token})).status,403)
 await h.cmd('letter.prepare',{noteId:note.id},desk.cookie,403)
 await h.cmd('letter.prepare',{noteId:note.id},other.cookie,404)
 await h.cmd('letter.prepare',{noteId:note.id,kind:'discharge'},priya.cookie,400)
 const unsigned=await h.cmd('note.write',{clientId:patient.id,body:'Unreviewed private draft.'},priya.cookie)
 await h.cmd('letter.prepare',{noteId:unsigned.id},priya.cookie,404)
 const pageBefore=await h.send('/app/clients/'+patient.id,undefined,priya.cookie)
 const prepareAction=pageBefore.text.match(/action="([^"]*name=letter.prepare[^"]*)"/)[1].replaceAll('&amp;','&')
 assert.equal((await h.form(prepareAction,{noteId:note.id},priya.cookie)).status,303)
 const getFile=async()=> (await h.send('/api/balm/clients/'+patient.id,undefined,priya.cookie)).value
 const draft=(await getFile()).letters[0]
 const letter={id:draft.id,sha256:draft.sha256}
 assert.equal(draft.body,'Knee flexion improved to 110 degrees. Continue graded exercise.')
 assert.equal(draft.episode_id,episode.id);assert.equal(draft.author_id,priya.id)
 assert.equal((await h.send('/api/balm/letters/'+letter.id+'.pdf',undefined,other.cookie)).status,404)
 assert.equal((await h.send('/api/balm/letters/'+letter.id+'.pdf',undefined,desk.cookie)).status,403)
 const cookie=await portalLogin(h,'letter@patient.example')
 assert.ok(!(await h.send('/portal/home',undefined,cookie)).text.includes('/portal/letters/'+letter.id))
 await h.cmd('letter.deliver',{...letter,attest:true},other.cookie,404)
 await h.cmd('letter.deliver',letter,priya.cookie,400)
 const changed=await h.cmd('letter.edit',{...letter,body:draft.body+'\nReviewed: walking tolerance is improving.'},priya.cookie)
 await h.cmd('letter.deliver',{...letter,attest:true},priya.cookie,409)
 const reviewed=await h.send('/api/balm/letters/'+letter.id+'.pdf',undefined,priya.cookie)
 assert.equal(reviewed.status,200);assert.match(reviewed.text,/walking tolerance/)
 const reviewedBytes=await bytes(h,'/api/balm/letters/'+letter.id+'.pdf',priya.cookie)
 await viewportProof(h,[{name:'CHART-011-review',path:'/app/clients/'+patient.id,cookie:priya.cookie,selector:'#clinical-letters',open:'Review and edit letter'}])
 const reviewPage=await h.send('/app/clients/'+patient.id,undefined,priya.cookie)
 const deliverAction=reviewPage.text.match(/action="([^"]*name=letter.deliver[^"]*)"/)[1].replaceAll('&amp;','&')
 assert.equal((await h.form(deliverAction,{...changed,attest:'on'},priya.cookie)).status,303)
 const delivered=(await getFile()).letters[0]
 const sent={...changed,documentId:delivered.document_id}
 assert.equal(delivered.channel,'portal');assert.equal(delivered.author_email,priya.email)
 const deliveryAudit=(await h.send('/api/balm/clients/'+patient.id,undefined,h.owner)).value.audit
 assert.ok(deliveryAudit.some(a=>a.action==='letter.portal_delivered'&&a.subject_id===letter.id))
 const original=await h.send('/api/balm/chart-documents/'+sent.documentId,undefined,priya.cookie)
 assert.equal(original.text,reviewed.text)
 assert.deepEqual(await bytes(h,'/api/balm/chart-documents/'+sent.documentId,priya.cookie),reviewedBytes)
 await h.cmd('letter.edit',{...changed,body:'Replace the original'},priya.cookie,409)
 await h.cmd('letter.deliver',{...changed,attest:true},priya.cookie,409)
 await h.cmd('note.addendum',{id:note.id,body:'Later chart change: flexion is now 120 degrees.'},priya.cookie)
 assert.equal((await h.send('/api/balm/chart-documents/'+sent.documentId,undefined,priya.cookie)).text,original.text)
 assert.deepEqual(await bytes(h,'/api/balm/chart-documents/'+sent.documentId,priya.cookie),reviewedBytes)
 const history=await h.send('/api/balm/clients/'+patient.id+'/history?historyType=progress_letter&historyEpisode='+episode.id+'&historyText=walking',undefined,priya.cookie)
 assert.deepEqual(history.value.entries.map(e=>e.id),[sent.documentId]);assert.equal(history.value.entries[0].episodeId,episode.id)
 const another=await h.cmd('episode.open',{clientId:patient.id,title:'Unrelated shoulder',start:'direct_access'})
 assert.equal((await h.send('/api/balm/clients/'+patient.id+'/history?historyType=progress_letter&historyEpisode='+another.id,undefined,priya.cookie)).value.total,0)
 await h.cmd('episode.assign',{kind:'document',recordId:sent.documentId,episodeId:another.id},h.owner,409)
 assert.equal((await h.send('/api/balm/clients/'+patient.id+'/history?historyType=progress_letter',undefined,desk.cookie)).status,403)
 assert.equal((await h.send('/api/balm/chart-documents/'+sent.documentId,undefined,other.cookie)).status,404)
 await h.cmd('chart.break_glass',{clientId:patient.id,reason:'short'},other.cookie,400)
 const reason='Urgent covering clinician review of patient progress'
 const glass=await h.cmd('chart.break_glass',{clientId:patient.id,reason},other.cookie)
 assert.equal((await h.send('/api/balm/chart-documents/'+sent.documentId,undefined,other.cookie)).text,original.text)
 const audit=(await h.send('/api/balm/clients/'+patient.id,undefined,h.owner)).value.audit
 assert.ok(audit.some(a=>a.action==='chart.document_downloaded'&&a.subject_id===sent.documentId&&a.detail.includes(reason)))
 await h.cmd('chart.break_glass.end',{id:glass.id})
 assert.equal((await h.send('/api/balm/chart-documents/'+sent.documentId,undefined,other.cookie)).status,404)
 const download='/portal/letters/'+sent.documentId+'.pdf'
 assert.equal((await h.send(download,undefined,cookie)).text,original.text)
 assert.deepEqual(await bytes(h,download,cookie),reviewedBytes)
 const foreign=await h.cmd('client.save',{firstName:'Other',lastName:'Patient',email:'foreign-letter@patient.example'})
 const foreignCookie=await portalLogin(h,'foreign-letter@patient.example')
 assert.equal((await h.send(download,undefined,foreignCookie)).status,404)
 assert.ok(!(await h.send('/portal/home',undefined,foreignCookie)).text.includes(sent.documentId))
 assert.equal((await h.send(download,undefined,h.owner)).status,303)
 await viewportProof(h,[{name:'CHART-011-portal',path:'/portal/home',cookie,selector:'#letters'}])
 assert.ok((await h.send('/portal/home',undefined,cookie)).text.includes(download))
 await h.db.prepare('UPDATE bm_portal_sessions SET revoked_at=? WHERE client_id=?').bind(new Date().toISOString(),patient.id).run()
 assert.equal((await h.send(download,undefined,cookie)).status,303)
 const unfiled=await h.cmd('client.save',{firstName:'Legacy',lastName:'Letter'})
 const legacyVisit=await pastVisit(h,unfiled.id,priya,(await h.state()).services[0].id,h.owner,8)
 const legacyNote=await h.cmd('note.write',{clientId:unfiled.id,appointmentId:legacyVisit,body:'Unassigned historical source'},priya.cookie)
 await h.cmd('note.sign',{id:legacyNote.id,revision:1,signature:'Priya',credentials:'PT',attest:true},priya.cookie)
 await h.cmd('episode.open',{clientId:unfiled.id,title:'New unrelated episode',start:'direct_access'})
 const legacyLetter=await h.cmd('letter.prepare',{noteId:legacyNote.id},priya.cookie)
 const legacySent=await h.cmd('letter.deliver',{...legacyLetter,attest:true},priya.cookie)
 const legacyHistory=await h.send('/api/balm/clients/'+unfiled.id+'/history?historyType=progress_letter&historyEpisode=none',undefined,priya.cookie)
 assert.deepEqual(legacyHistory.value.entries.map(e=>e.id),[legacySent.documentId])
 const pending=await h.cmd('letter.prepare',{noteId:note.id},priya.cookie)
 await h.cmd('staff.save',{id:priya.id,name:'Priya',email:priya.email,role:'practitioner',active:false})
 await h.cmd('letter.deliver',{...pending,attest:true},priya.cookie,403)
 assert.equal((await h.send('/api/balm/letters/'+pending.id+'.pdf',undefined,priya.cookie)).status,403)
 return {patient,letter,sent,original:original.text}
}

export async function dischargeFixture(h, priya, service, signature) {
 const patient = await h.cmd('client.save', { firstName: 'Discharge', lastName: 'Patient', email: 'discharge@patient.example' })
 const referral = await h.cmd('case.open', {
  clientId: patient.id, receivedOn: '2026-01-01', source: 'physician', referringFirst: 'Avery', referringLast: 'Reed',
  referringNpi: '1609000009', episodeTitle: 'Right knee rehabilitation',
 })
 const visit = await pastVisit(h, patient.id, priya, service.id, h.owner, 3, { episodeId: referral.episodeId })
 await h.cmd('appointment.attend', { id: visit }, priya.cookie)
 const clinical = chartFixture('discharge')
 clinical.sections.final_measures = 'Climbs stairs independently and without a rail.'
 clinical.clinical.goals[0].status = 'met'
 const note = await h.cmd('note.write', { clientId: patient.id, appointmentId: visit, template: 'pt.discharge', ...clinical }, priya.cookie)
 await h.cmd('note.measure', { noteId: note.id, kind: 'score', name: 'LEFS', value: '74', unit: 'points' }, priya.cookie)
 await h.cmd('note.sign', { id: note.id, revision: 1, signature, credentials: 'PT', attest: true }, priya.cookie)
 await h.cmd('episode.close', { id: referral.episodeId, reason: 'Goals met' }, priya.cookie)
 return { patient, referral, note }
}

export async function dischargeJourney(h) {
 await h.finishSetup()
 const { service, practitioners: [priya, other] } = await clinic(h, ['Priya', 'Other'])
 const desk = await h.staff('Dischargedesk', 'reception')
 const { patient, referral, note } = await dischargeFixture(h, priya, service, 'Priya')
 const decoy = await h.cmd('case.open', {
  clientId: patient.id, receivedOn: '2026-02-01', source: 'other_provider', referringFirst: 'Decoy', referringLast: 'Provider',
  episodeTitle: 'Unrelated open episode',
 })
 const pagePath = '/app/clients/' + patient.id
 const filePath = '/api/balm/clients/' + patient.id
 const prepare = { noteId: note.id, kind: 'discharge' }
 await h.cmd('letter.prepare', prepare, desk.cookie, 403)
 await h.cmd('letter.prepare', prepare, other.cookie, 404)
 const action = (html, name) => html.match(new RegExp('action="([^"]*name=' + name.replace('.', '\\.') + '[^"]*)"'))[1].replaceAll('&amp;', '&')
 const before = await h.send(pagePath, undefined, priya.cookie)
 const dischargeForm = before.text.match(/<summary>Prepare discharge summary<\/summary>(.*?)<\/details>/)[1]
 assert.match(dischargeForm, /name="kind" value="discharge"/)
 assert.ok(dischargeForm.includes(note.id))
 const stale = await h.cmd('letter.prepare', prepare, priya.cookie)
 const stalePreview = '/api/balm/letters/' + stale.id + '.pdf'
 assert.match((await h.send(stalePreview, undefined, priya.cookie)).text, /Avery Reed/)
 const correctProvider = (referringFirst, referringLast) => h.cmd('case.open', {
  id: referral.id, clientId: patient.id, receivedOn: '2026-01-01', source: 'physician', referringFirst, referringLast, referringNpi: '1609000009',
 })
 await correctProvider('Avery', 'Martinez')
 assert.equal((await h.send(stalePreview, undefined, priya.cookie)).status, 409)
 await h.cmd('letter.handoff', { ...stale, attest: true }, priya.cookie, 409)
 await h.cmd('letter.edit', { ...stale, body: 'Edited stale summary' }, priya.cookie, 409)
 const stalePage = (await h.send(pagePath, undefined, priya.cookie)).text
 assert.match(stalePage, /The source episode or referring provider changed/)
 assert.ok(!stalePage.includes(stalePreview) && !stalePage.includes('Record print handoff'))
 assert.equal((await h.form(action(dischargeForm, 'letter.prepare'), prepare, priya.cookie)).status, 303)
 const file = async (cookie = priya.cookie) => (await h.send(filePath, undefined, cookie)).value
 const draft = (await file()).letters.find(l => l.id !== stale.id)
 const letter = { id: draft.id, sha256: draft.sha256 }
 const preview = '/api/balm/letters/' + letter.id + '.pdf'
 const recipient = 'Avery Martinez (NPI 1609000009)'
 assert.equal(JSON.parse(draft.snapshot).recipient, recipient)
 assert.equal(draft.episode_id, referral.episodeId)
 assert.equal(draft.document_id, null)
 const review = await h.send(preview, undefined, priya.cookie)
 assert.equal(review.status, 200)
 assert.equal(review.headers.get('content-type'), 'application/pdf')
 assert.match(review.text, /Discharge summary/)
 assert.match(review.text, /Avery Martinez.*1609000009/)
 assert.match(review.text, /Climbs stairs independently/)
 assert.match(review.text, /LEFS: 74 points/)
 assert.match(review.text, /Goal status/)
 assert.doesNotMatch(review.text, /Decoy Provider/)
 const attest = { ...letter, attest: true }
 assert.equal((await h.send(preview, undefined, desk.cookie)).status, 403)
 await h.cmd('letter.handoff', attest, desk.cookie, 403)
 await h.cmd('letter.handoff', attest, other.cookie, 404)
 await h.cmd('letter.handoff', letter, priya.cookie, 400)
 await h.cmd('letter.deliver', attest, priya.cookie, 400)
 const revised = await h.cmd('letter.edit', { ...letter, body: draft.body + '\nHome program reviewed at discharge.' }, priya.cookie)
 await h.cmd('letter.handoff', attest, priya.cookie, 409)
 const reviewedBytes = await bytes(h, preview, priya.cookie)
 assert.match(reviewedBytes.toString(), /Home program reviewed at discharge/)
 const handoffPage = await h.send(pagePath, undefined, priya.cookie)
 assert.ok(handoffPage.text.includes('Download PDF to review and print'))
 assert.ok(handoffPage.text.includes('handed a printed copy to ' + recipient))
 assert.equal((await h.form(action(handoffPage.text, 'letter.handoff'), { ...revised, attest: 'on' }, priya.cookie)).status, 303)
 const handed = (await file()).letters.find(l => l.id === letter.id)
 assert.equal(handed.channel, 'print')
 assert.equal(handed.delivered_by, priya.email)
 assert.ok(Number.isFinite(Date.parse(handed.delivered_at)))
 assert.equal(handed.sha256, revised.sha256)
 const receipt = (await h.send(pagePath, undefined, priya.cookie)).text
 assert.ok(receipt.includes('Print handoff recorded') && receipt.includes(recipient) && receipt.includes(priya.email))
 assert.ok((await file(h.owner)).audit.some(a => a.action === 'letter.print_handoff' && a.subject_id === draft.id && a.actor_email === priya.email))
 await h.cmd('letter.handoff', { ...revised, attest: true }, priya.cookie, 409)
 await h.cmd('letter.edit', { ...revised, body: 'Replace the reviewed original' }, priya.cookie, 409)
 const historyPath = filePath + '/history?historyType=discharge_summary'
 const history = await h.send(historyPath + '&historyEpisode=' + referral.episodeId + '&historyText=Avery+Martinez', undefined, priya.cookie)
 assert.equal(history.status, 200)
 assert.equal(history.value.total, 1)
 const [entry] = history.value.entries
 assert.deepEqual([entry.id, entry.title, entry.episodeId], [handed.document_id, 'Discharge summary', referral.episodeId])
 assert.equal((await h.send(historyPath + '&historyEpisode=' + decoy.episodeId, undefined, priya.cookie)).value.total, 0)
 assert.deepEqual(await bytes(h, entry.url, priya.cookie), reviewedBytes)
 await h.cmd('note.addendum', { id: note.id, body: 'Later chart update: reviewed the home program by phone.' }, priya.cookie)
 await correctProvider('Avery', 'Howard')
 assert.deepEqual(await bytes(h, entry.url, priya.cookie), reviewedBytes)
 assert.deepEqual(await bytes(h, preview, priya.cookie), reviewedBytes)
 assert.deepEqual(await bytes(h, entry.url, h.owner), reviewedBytes)
 assert.equal((await h.send(historyPath, undefined, desk.cookie)).status, 403)
 assert.equal((await h.send(entry.url, undefined, desk.cookie)).status, 403)
 assert.ok(!(await h.send(pagePath, undefined, desk.cookie)).text.includes('Record print handoff'))
 const portal = await portalLogin(h, 'discharge@patient.example')
 const portalCopy = '/portal/letters/' + handed.document_id + '.pdf'
 assert.ok(!(await h.send('/portal/home', undefined, portal)).text.includes(portalCopy))
 assert.equal((await h.send(portalCopy, undefined, portal)).status, 404)
 const reason = 'Urgent review of prior discharge during coverage'
 await h.cmd('chart.break_glass', { clientId: patient.id, reason }, other.cookie)
 assert.deepEqual(await bytes(h, entry.url, other.cookie), reviewedBytes)
 assert.ok((await file(h.owner)).audit.some(a => a.action === 'chart.document_downloaded' && a.subject_id === entry.id && a.detail.includes(reason)))
 await viewportProof(h, [{ name: 'CHART-011-discharge-handoff', path: pagePath, cookie: priya.cookie, selector: '#clinical-letters' }])
}
