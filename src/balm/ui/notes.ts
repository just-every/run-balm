import {noteProgram} from './portal-chart'
import { distinctServiceFields } from './distinct-services'
import { clinicalCodePicker } from './code-sets'
import { hostDateAt } from '../availability/timezone'
import { clinicalFields, clinicalSummary, composeCarry } from './clinical-fields'
import { evaluationCodes } from '../domain/role-access'
import { defensibility } from './defensibility'
import { alertBadges } from './alerts'
import { visitRecording } from './visit-recording'
import { noteMeasures, progressChanges } from './measures'
// Treatment notes on a client file: start from the visit's template, draft with
// the scribe, edit the draft, review and sign, then add signed addenda.
import { documentationFields, documentationSummary, documentationWarnings } from './documentation'
import { disciplines, template, templates } from '../charting/templates'
import { clinician, empty, entry, field, form, h, hidden, panel, select, stamp, status, textarea, usDate, when, zoneOf } from './shared'

const draftForm = (s: any, command: string, path: string, body: string, button: string) => form(command, path, body, button).replace('<form ', `<form autocomplete="off" data-actor-id="${h(s.actor.id)}" `)

const CHARGE_ROWS = 6
const templateChoices = (current: string, dailyOnly = false, catalog = templates) => ` ${dailyOnly ? '' : '<option value="">Free-text note</option>'}${Object.entries(disciplines).map(([d, label]) => `<optgroup label="${h(label)}">${catalog.filter(t => t.discipline === d && (!dailyOnly || t.kind === 'daily')).map(t => `<option value="${h(t.key)}"${t.key === current ? ' selected' : ''}>${h(t.title)}</option>`).join('')}</optgroup>`).join('')}`
export const templateSelect = (name: string, label: string, current: string, dailyOnly = false, catalog = templates) => `<label>${h(label)}<select name="${h(name)}">${templateChoices(current, dailyOnly, catalog)}</select></label>`

function chargeRows(charges: any[], assistant = false, catalog: any[] = []) {
  const options = (value: string) => `<option value="">No code</option>${catalog.filter(c => !assistant || !evaluationCodes.has(c.code)).map(c => `<option value="${h(c.code)}"${c.code === value ? ' selected' : ''}>${h(c.code)} ${h(c.description)}${c.timed ? '' : ' (untimed)'}</option>`).join('')}`
  const missing = !catalog.length ? '<p class="notice">Load this deployment’s licensed CPT catalog before recording charges.</p>' : ''
  return `${missing}<fieldset class="charges"><legend>CPT codes and minutes</legend><p class="help">Timed units follow the covering primary payer’s method shown below after saving. Cash visits use CMS; untimed codes bill one unit. For each code, optionally select up to four ICD-10 codes already recorded on this visit, separated by commas. If CMS remainders tie for the last units, check the codes you choose, then save before signing.</p>${Array.from({ length: CHARGE_ROWS }, (_, n) => `<div class="pair"><label>Code<select name="charge_code_${n}">${charges[n]?.code && !catalog.some(c=>c.code===charges[n].code) ? `<option value="${h(charges[n].code)}" selected>${h(charges[n].code)} (not in the active licensed catalog)</option>` : ''}${options(charges[n]?.code ?? '')}</select></label><label>Minutes<input name="charge_minutes_${n}" type="number" min="0" max="480" step="1" value="${h(charges[n]?.minutes || '')}"></label></div><label class="check"><input type="checkbox" name="charge_cms_tie_${n}" value="on"${charges[n]?.cmsTieChosen ? ' checked' : ''}><span>Prefer code ${n + 1} for a tied CMS unit</span></label>${field(`charge_diagnoses_${n}`, `ICD-10 diagnoses for code ${n + 1}`, (charges[n]?.diagnosisCodes ?? []).join(', '), 'text', 'maxlength="80" placeholder="M25.561, M54.50"')}${field(`charge_parameters_${n}`, 'Intervention parameters', charges[n]?.parameters ?? '', 'text', 'maxlength="2000"')}`).join('')}</fieldset>`
}

function sectionFields(t: any, values: Record<string, string>) {
  return t.sections.map((s: any) => s.choices?.length ? select('section_' + s.id, s.label, [['','Choose'], ...s.choices.map((v:string)=>[v,v])], values[s.id] ?? '') : `<label>${h(s.label)}${s.required ? '' : ' <span class="help">(optional)</span>'}<textarea name="section_${h(s.id)}" maxlength="8000" placeholder="${h(s.help)}">${h(values[s.id] ?? '')}</textarea></label>`).join('')
}

/** Current primary-payer preview; issued invoices retain their frozen basis. */
export function billing(b: any) {
  if (!b?.lines?.length) return ''
  const method = b.method === 'fixed' ? `Fixed ${b.fixedUnitMinutes}-minute threshold` : b.method === 'ama' ? 'AMA/CPT per-service' : b.method === null ? 'CMS estimate; payer method not selected' : '8-minute rule'
  const tie = b.cmsTie ? `<p class="${b.cmsTie.resolved ? 'help' : 'notice'}">${b.cmsTie.resolved ? 'Recorded CMS tie choice: ' + h(b.cmsTie.selected.join(', ')) : 'Provisional units. Choose exactly ' + b.cmsTie.units + ' of the tied codes (' + h(b.cmsTie.codes.join(', ')) + ') in Edit draft before signing.'}</p>` : ''
  return tie + `<div class="table"><table class="units"><thead><tr><th>CPT</th><th>Procedure</th><th>Minutes</th><th>Units</th></tr></thead><tbody>${b.lines.map((l: any) => `<tr><td>${h(l.code)}</td><td>${h(l.description)}</td><td>${l.timed ? h(l.minutes) : 'untimed'}</td><td>${h(l.units)}</td></tr>`).join('')}</tbody></table></div>`
    + `<p class="billed"><strong>${b.timedMinutes ? `${h(method)} · ${b.timedMinutes} timed min · ${b.timedUnits} ${b.timedUnits === 1 ? 'unit' : 'units'}` : 'No timed minutes'}</strong> · ${b.units} ${b.method === null ? 'estimated' : 'billed'} ${b.units === 1 ? 'unit' : 'units'} in all</p>`
    + `<p class="help">Current primary-payer preview${b.payer ? ' for ' + h(b.payer) : ' for a cash visit'}. Issued invoices keep their original units and payer settings.</p>`
}

function content(r: any) {
  const choice = (r.charges ?? []).filter((c: any) => c.cmsTieChosen).map((c: any) => c.code)
  const diagnosisLinks = (r.charges ?? []).filter((c: any) => c.diagnosisCodes?.length).map((c: any) => `${c.code}: ${c.diagnosisCodes.join(', ')}`)
  const linked = diagnosisLinks.length ? `<p class="help">Selected ICD-10 diagnoses · ${h(diagnosisLinks.join(' · '))}</p>` : ''
  const interventions = (r.charges ?? []).length ? `<h4>Interventions</h4><ul>${r.charges.map((c:any)=>`<li>${h(c.code)} · ${h(c.minutes)} minutes${c.parameters ? ' · '+h(c.parameters) : ''}</li>`).join('')}</ul>` : ''
  const recorded = interventions + linked + (choice.length ? `<p class="help">Recorded CMS tie preference: ${h(choice.join(', '))}. Used only for equal timed remainders.</p>` : '')
  if (!r.sections) return recorded + `<div class="note">${h(r.body)}</div>`
  return recorded + `<dl class="answers">${r.sections.map((s: any) => `<dt>${h(s.label)}</dt><dd>${s.text ? h(s.text) : '<span class="help">Not written</span>'}</dd>`).join('')}</dl>`
}

const me = (s: any) => (s.staff ?? []).find((x: any) => x.id === s.actor.staffId) ?? {}

function noteEntry(s: any, f: any, n: any) {
  const path = `/app/clients/${f.client.id}`, [latest, ...older] = n.revisions, visit = f.appointments.find((a: any) => a.id === n.appointmentId)
  const t = n.templateDefinition ?? template(n.template), values = Object.fromEntries((latest.sections ?? []).map((x: any) => [x.id, x.text]))
  const context = t?.bodyRegion || t?.diagnosisVariant ? `<p class="help">${h(t.bodyRegion ?? '')}${t.diagnosisVariant ? ' · '+h(t.diagnosisVariant) : ''} · template version ${h(t.version)}</p>` : ''
  const head = context + `<p>${n.status === 'signed' ? status('Signed') : status('Draft · not signed')} ${visit ? `${h(visit.service)} · ${when(s, visit.start_at)}` : ''}<br><span class="help">By ${h(n.authorName)} · started ${stamp(s, n.createdAt)} · revision ${latest.number}</span></p>`
  const scribe = n.status !== 'signed' && latest.draftedBy === 'scribe' ? `<div class="notice" role="note"><strong>Drafted by the scribe.</strong> Review and correct every section and code before you sign. The scribe never signs.${latest.reason.length > 21 ? ` <br>${h(latest.reason)}` : ''}</div>` : ''
  const signature = n.signature ? `<p class="signature">Electronically signed by <strong>${h(n.signature.name)}, ${h(n.signature.credentials)}</strong> · ${stamp(s, n.signature.signedAt)} · revision ${h(n.signature.revision)}<br><span class="help">Locked. Signature digest ${h(String(n.signature.sha256).slice(0, 16))}…</span></p>` : ''
  const addenda = n.addenda.length ? `<h4>Addenda</h4>${n.addenda.map((a: any) => `<div class="note">${h(a.body)}</div><p class="help">Addendum signed by ${h(a.name)}, ${h(a.credentials)} · ${stamp(s, a.writtenAt)}</p>`).join('')}` : ''
  const history = older.length ? `<details><summary>Earlier revisions (${older.length})</summary>${older.map((r: any) => `<p class="help">Revision ${r.number} · ${stamp(s, r.writtenAt)}${r.reason ? ' · ' + h(r.reason) : ''}</p>${content(r)}${clinicalSummary(r.clinical)}`).join('')}</details>` : ''
  let actions = ''
  if (n.mine && n.status !== 'signed' && !n.pending) {
    const edit = t ? sectionFields(t, values) : textarea('body', 'Note', latest.body, 'required maxlength="20000"')
    actions += `<details><summary>Edit draft</summary>${draftForm(s, 'note.amend', path, hidden('id', n.id) + hidden('revision', latest.number) + edit + clinicalCodePicker(s,{targetName:t?.sections.some((x:any)=>x.id==='diagnosis')?'section_diagnosis':'body',date:hostDateAt(new Date(n.visitAt),zoneOf(s))}) + distinctServiceFields(latest.clinical?.distinctServices) + ((t?.schemaVersion ?? 0) >= 2 ? clinicalFields(latest.clinical) : '') + chargeRows(latest.number===0&&!latest.charges.length?JSON.parse(visit?.cpt_defaults??'[]').map((code:string)=>({code,minutes:0})):latest.charges, s.actor.staffKind === 'assistant', n.billingCodeCatalog ?? f.billingCodeCatalog ?? s.billingCodeCatalog ?? []) + documentationFields(latest.documentation, s.staff) + field('reason', 'What changed (optional)', '', 'text', 'maxlength="300"'), 'Save draft')}</details>`
    const early = visit && Date.parse(visit.start_at) > Date.now(), canceled = visit?.status === 'cancelled'
    if (canceled) actions += `<p class="help">This visit was canceled, so this draft cannot be signed.</p>`
    else if (early) actions += `<p class="help">You can sign this note once the visit has started (${when(s, visit.start_at)}).</p>`
    else actions += `<details><summary>Review and sign</summary>${form(['assistant','student','fellow'].includes(s.actor.staffKind) ? 'note.submit' : 'note.sign', path, hidden('id', n.id) + hidden('revision', latest.number)
      + `<p>You are signing revision ${latest.number} exactly as shown above. ${['assistant','student','fellow'].includes(s.actor.staffKind) ? 'It stays locked while awaiting your named supervisor. The supervisor can co-sign or return it for correction.' : 'Once signed the note is locked; later changes are addenda.'}</p>`
      + `<div class="pair">${field('signature', 'Type your full name to sign', '', 'text', `required maxlength="160" autocomplete="name" placeholder="${h(me(s).name ?? '')}"`)}${field('credentials', 'Credentials', me(s).credentials ?? '', 'text', 'required maxlength="60" placeholder="PT, DPT"')}</div>`
      + (['assistant','student','fellow'].includes(s.actor.staffKind) ? '<label>Governing plan of care<select name="planId"><option value="">Choose if more than one plan applies</option>'+(f.plans??[]).map((p:any)=>'<option value="'+h(p.id)+'">'+h(p.id)+'</option>').join('')+'</select></label>' : '')
      + '<label class="check"><input type="checkbox" name="attest" value="on" required><span>I reviewed this note and attest that it is accurate and complete.</span></label>', ['assistant','student','fellow'].includes(s.actor.staffKind) ? 'Sign and send to supervisor' : 'Sign note')}</details>`
  }
  const signatureFields = hidden('id',n.id)+hidden('revision',latest.number)+field('signature','Type your full name','','text','required maxlength="160"')+field('credentials','Credentials',me(s).credentials ?? '','text','required maxlength="60"')+'<label class="check"><input name="attest" type="checkbox" value="on" required><span>I reviewed this exact revision and accept responsibility for it.</span></label>'
  if(n.pending) actions += `<p class="notice">Awaiting the named supervisor’s co-signature. This submitted revision is locked.</p>`
  if(n.canCosign && n.status!=='signed') actions += form('note.cosign',path,signatureFields+select('supervisionGiven','Supervision given',[['','Choose the supervision actually given'],['in_room','In the room'],['on_site','On site'],['general','General']]),'Co-sign note') + `<details><summary>Return for correction</summary>${form('note.return',path,hidden('id',n.id)+field('reason','What needs correction?','','text','required maxlength="500"'),'Return to author')}</details>`
  if(n.canRecordSupervision)actions+=form('note.supervision',path,signatureFields+select('supervisionGiven','Actual supervision',[['','Choose the supervision actually given'],['in_room','In the room'],['on_site','On site'],['general','General']]),'Record supervision for billing')
  if(n.mine&&s.actor.staffKind==='assistant'&&n.status!=='signed'&&!n.pending&&(s.assistantDailyRules??[]).length)actions+=`<details><summary>Sign daily note under a recorded rule</summary>${form('note.sign',path,signatureFields+select('ruleId','Owner-approved state and payer rule',s.assistantDailyRules.map((r:any)=>[r.id,r.state+' · '+r.state_source+' · '+r.starts_on+' through '+r.ends_on]))+select('planId','Governing plan of care',[['','Choose if more than one plan applies'],...(f.plans??[]).map((p:any)=>[p.id,p.id])],'','')+'<p class="help">Only daily treatment notes qualify. Evaluation codes remain refused. The named therapist records actual supervision before claiming; this signature does not authorize billing.</p>','Sign my daily note')}</details>`
  if(n.assistantDaily)actions+='<p class="help">Assistant daily signature under owner-recorded '+h(n.assistantDaily.rule.state)+' state/payer rule. '+h(n.assistantDaily.endorsement?'Supervision recorded by '+n.assistantDaily.endorsement.supervisor_name:'Supervision must be recorded by the named therapist before claiming.')+'</p>'
  const authorSignatures=(n.submissions ?? []).map((x:any)=>`<p class="signature">Author signature: <strong>${h(x.author_name)}, ${h(x.author_credentials)}</strong> · ${stamp(s,x.submitted_at)} · revision ${h(x.revision)} · ${h(x.decision ?? 'awaiting supervisor')}<br><span class="help">Digest ${h(String(x.sha256).slice(0,16))}…${x.supervision_given ? '<br>Supervision: '+h(x.supervision_given.replace('_',' ')) : ''}${x.reason ? '<br>Returned: '+h(x.reason) : ''}</span></p>`).join('')
  if (n.mine && n.status === 'signed' && !['assistant','student','fellow'].includes(s.actor.staffKind)) actions += `<details><summary>Add an addendum</summary>${form('note.addendum', path, hidden('id', n.id) + textarea('body', 'Addendum', '', 'required maxlength="8000"') + '<p class="help">The signed note stays as it is. The addendum is signed with your name and the time.</p>', 'Sign and add addendum')}</details>`
  return entry(`${n.title}`, head + documentationWarnings(n.documentationAlerts ?? []) + scribe + content(latest) + clinicalSummary(latest.clinical) + documentationSummary(latest.documentation, s.staff) + billing(n.billing) + noteMeasures(s, f, n) + progressChanges(s, f, n) + authorSignatures + signature + addenda + history + defensibility(s, n, path) + noteProgram(s,f,n) + actions, `note-${n.id}`)
}

function compose(s: any, f: any, ask: any) {
  const path = `/app/clients/${f.client.id}`, mine = f.appointments.filter((a: any) => a.practitioner_id === s.actor.staffId && a.status !== 'cancelled')
  if (!clinician(s) || !mine.length) return ''
  const visit = mine.find((a: any) => a.id === ask?.compose)
  // Today's or the latest visit that has started comes first, then the next one booked.
  const started = mine.filter((a: any) => Date.parse(a.start_at) <= Date.now()), upcoming = mine.filter((a: any) => Date.parse(a.start_at) > Date.now())
  const suggested = visit ?? started[0] ?? upcoming[upcoming.length - 1]
  const visitDate = (a: any) => usDate(a.start_at, zoneOf(s))
  const assistant = s.actor.staffKind === 'assistant'
  const chosen = visit ? (ask.template ?? (assistant && template(visit.note_template)?.kind !== 'daily' ? 'pt.daily' : visit.note_template) ?? '') : ''
  const t = (f.clinicalTemplates ?? templates).find((t:any)=>t.key===chosen)
  const start = `<form method="get" action="${h(path)}"><label>Visit<select name="compose" required>${mine.map((a: any) => `<option value="${h(a.id)}"${a.id === suggested?.id ? ' selected' : ''}>${h(a.service)} · ${h(visitDate(a))} · ${h(a.status)}</option>`).join('')}</select></label>`
    + `${visit ? templateSelect('template', 'Template', chosen, assistant, f.clinicalTemplates ?? templates) : '<p class="help">The note starts from the template set on the visit’s service; you can choose another next.</p>'}<button type="submit" class="secondary">${visit ? 'Use this template' : 'Start a note'}</button></form>`
  if (!visit) return `<details><summary>Write a note</summary>${start}</details>`
  const recording = t && s.scribe?.recording?.ready && !['cancelled', 'no_show'].includes(visit.status) ? visitRecording(f.client.id, visit.id, t.key) : ''
  const scribe = !t || ['assistant','student','fellow'].includes(s.actor.staffKind) ? '' : s.scribe?.ready
    ? `<details open><summary>Draft with the scribe</summary>${recording}${form('note.scribe', path, hidden('clientId', f.client.id) + hidden('appointmentId', visit.id) + hidden('template', t.key) + textarea('dictation', 'Dictation or bullet points for this visit', '', 'required maxlength="20000" placeholder="Pt reports... Ther ex 23 min: ... Manual 10 min: ... Plan: ..."') + '<p class="help">The scribe drafts the sections and CPT minutes from what you write here, using this clinic’s own AI model. You review and sign; it never signs.</p>', 'Draft the note')}</details>`
    : `<p class="help">${h(s.scribe?.line ?? 'Add a key to use the scribe.')}${s.actor.role === 'owner' && !s.scribe?.managed ? ' <a href="/app/clinic#scribe">Add it in Clinic</a>.' : ''}</p>`
  const carry = composeCarry(f, visit, t)
  const body = t ? sectionFields(t, carry.sections) : textarea('body', 'Treatment note', '', 'required maxlength="20000"')
  const write = draftForm(s, 'note.write', path, hidden('clientId', f.client.id) + hidden('appointmentId', visit.id) + hidden('template', t?.key ?? '') + body + clinicalCodePicker(s,{targetName:t?.sections.some((x:any)=>x.id==='diagnosis')?'section_diagnosis':'body',date:hostDateAt(new Date(visit.start_at),zoneOf(s))}) + distinctServiceFields() + ((t?.schemaVersion ?? 0) >= 2 ? clinicalFields(carry.clinical) : '') + (JSON.parse(visit.cpt_defaults??'[]').length?'<p class="help">Service CPT suggestions only. Review or clear them before saving; no treatment has been recorded.</p>':'') + chargeRows(JSON.parse(visit.cpt_defaults??'[]').map((code:string)=>({code,minutes:0})), assistant, f.billingCodeCatalog ?? s.billingCodeCatalog ?? []) + documentationFields({}, s.staff), 'Save draft')
  return `<details open><summary>Write a note: ${h(t?.title ?? 'free text')} for ${h(visit.service)} on ${h(visitDate(visit))}</summary>${start}${scribe}${write}</details>`
}

export function notesPanel(s: any, f: any, ask: any) {
  if (f.notes === null) return panel('Treatment notes', '<p>Treatment notes are readable only by the practitioner who wrote them and the clinic owner.</p>', '', 'notes')
  const list = f.notes.map((n: any) => noteEntry(s, f, n)).join('')
  return panel('Treatment notes', alertBadges(f.alerts) + (list || empty('No notes you can read yet.')) + compose(s, f, ask), 'full', 'notes')
}
