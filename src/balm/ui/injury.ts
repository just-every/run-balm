import {check, field, form, h, owner, panel, select, textarea, usDate, zoneOf} from './shared'
import {insurancePath} from './insurance-shared'

const kinds: [string,string][] = [['workers_comp','Workers’ compensation'],['auto_no_fault','Auto / no-fault'],['personal_injury','Personal injury']]

export function injuryPanel(s:any) {
 if (!owner(s)) return ''
 const {injuryCases:cases,injuryPolicies:policies} = s.insurance
 if (!cases?.length && !policies?.length) return ''
 const day = (value:string) => usDate(value,zoneOf(s))
 const record = policies.length ? `<details><summary>Record a carrier’s report requirement</summary>${form('insurance.injury.save',insurancePath,
  select('policyId','Patient policy',[['','Choose a policy'],...policies.map((p:any)=>[p.id,[p.patient,p.payer,p.plan_name,day(p.starts_on)+(p.ends_on?' to '+day(p.ends_on):'')].filter(Boolean).join(' · ')])])
  +select('kind','Case type',kinds,'workers_comp')
  +field('claimNumber','Carrier claim number','','text','required maxlength="50"')
  +field('adjuster','Adjuster name','','text','required maxlength="150"')
  +field('adjusterEmail','Adjuster email','','email','required')
  +field('employerAttorney','Employer or attorney','','text','required maxlength="200"')
  +textarea('billingRequirements','Billing instructions','','required maxlength="2000"')
  +textarea('authorizationRequirements','Authorization instructions','','required maxlength="2000"')
  +textarea('reportRequirements','Required progress report instructions','','required maxlength="2000"')
  +field('source','Carrier instruction source','','text','required maxlength="1000"')
  +'<p>Balm holds claims billed under this policy until the owner approves and links a report to the billed visit.</p>',
  'Save carrier report requirement')}</details>` : ''
 const history = cases.map((c:any)=>`<article class="entry"><h3>${h(c.patient)} · ${h(kinds.find(k=>k[0]===c.kind)?.[1])}</h3><p>${h(c.payer)} · claim ${h(c.claim_number)} · adjuster ${h(c.adjuster)} (${h(c.adjuster_email)}) · employer or attorney ${h(c.employer_attorney)}</p><dl><dt>Billing</dt><dd>${h(c.billing_requirements)}</dd><dt>Authorization</dt><dd>${h(c.authorization_requirements)}</dd><dt>Required reports</dt><dd>${h(c.report_requirements)}</dd><dt>Instruction source</dt><dd>${h(c.source)}</dd></dl><a href="/app/clients/${h(c.client_id)}#injury-reports">Review visit reports</a></article>`).join('')
 return panel('Workers’ comp, auto and injury cases',record+history+'<p>Injury claims can be downloaded locally. Sending requires a configured BAA-backed carrier attachment channel.</p>','','injury-cases')
}

export function injuryReportPanel(s:any,f:any,path:string) {
 const injury = f.insurance.injury
 if (!injury) return ''
 const {cases,reports,links} = injury
 const visitLabel = (a:any) => `${usDate(a.start_at,zoneOf(s))} · ${a.service} · ${a.practitioner}`
 const visits = f.appointments.filter((a:any)=>a.status==='attended'&&!links.some((v:any)=>v.appointment_id===a.id))
 const approved = f.appointments.filter((a:any)=>links.some((v:any)=>v.appointment_id===a.id))
 const formBody = visits.length && reports.length ? form('insurance.injury.attach',path,
  select('id','Injury case',[['','Choose a case'],...cases.map((c:any)=>[c.id,`${c.payer} · ${c.claim_number}`])])
  +select('appointmentId','Attended visit',[['','Choose a visit'],...visits.map((a:any)=>[a.id,visitLabel(a)])])
  +select('documentId','Progress report PDF',[['','Choose a report'],...reports.map((d:any)=>[d.id,`${d.title} · ${usDate(d.document_date,zoneOf(s))}`])])
  +field('attachmentControl','Attachment reference','','text','required maxlength="50"')
  +check('attest','I reviewed the original PDF and confirmed it meets the carrier’s requirement for this patient and visit.'),
  'Approve and link report') : ''
 return panel('Injury progress reports',
  '<p>Review or <a href="#chart-history">file the original PDF in chart history</a>, then approve it for the attended visit. Check the claim again after linking the report.</p>'
  + approved.map((a:any)=>`<p>Report approved for ${h(visitLabel(a))}.</p>`).join('')
  + formBody,'','injury-reports')
}
