import { field, form, h, hidden, panel, result, select, status } from './shared'
import { insurancePath, x12Link, x12Upload } from './insurance-shared'

/** Native owner preparation, using the existing form and disclosure components. */
export function eligibilityCohortPanel(s:any,notice:any) {
  const state=s.insurance?.eligibilityCohorts
  if(!state)return ''
  const r=result(notice),preview=r?.members&&r?.digest?r:null
  const review=preview?`<section id="eligibility-cohort-preview"><h3>Review ${h(preview.serviceDate)} · ${h(preview.timeZone)}</h3><p>${preview.members.length} ${preview.members.length===1?'policy':'policies'}. ${preview.kind==='monthly'?'First business day of the selected month.':'Next business day after '+h(preview.asOfDate)+'.'} Recorded holidays and weekends are excluded.</p><ul>${preview.members.map((p:any)=>`<li>${h(p.patient)} · ${h(p.payer)} · ${h(p.memberId)}${preview.kind==='next_business_day'?' · '+p.visits.length+' scheduled visits':''}</li>`).join('')}</ul>${form('insurance.eligibility.cohort.prepare',insurancePath,hidden('kind',preview.kind)+hidden('asOfDate',preview.asOfDate)+hidden('digest',preview.digest),'Prepare reviewed inquiries')}</section>`:''
  const batches=state.batches.map((b:any)=>{
    const scheduled=b.source==='scheduled',pending=scheduled?b.items.filter((i:any)=>i.status==='prepared').length:0
    const blocked=b.items.filter((i:any)=>i.status==='needs_birth_date').length
    const kind=b.kind==='monthly'?'Monthly active policies':'Next business day schedule'
    return `<details id="eligibility-cohort-${h(b.id)}"${r?.id===b.id?' open':''}><summary>${h(b.service_date)} · ${kind} · ${b.items.length} ${b.items.length===1?'policy':'policies'}${pending?' · '+pending+' pending review':''}${blocked?' · '+blocked+' missing patient birth '+(blocked===1?'date':'dates'):''}</summary>
      <p>${scheduled?'Queued automatically':'Prepared locally'} in ${h(b.time_zone)}.</p>
      ${b.items.map((i:any)=>{
        const blocked=i.status==='needs_birth_date'
        const label=blocked?'Needs patient birth date':scheduled&&i.status==='prepared'?'Pending review':i.status
        const download=i.eligibility_id?`<p><a href="${x12Link('270',i.eligibility_id)}">Download 270 inquiry</a></p>`:'<p>Add the patient’s date of birth to prepare the inquiry.</p>'
        const upload=['prepared','exported','submitted','uncertain'].includes(i.status)?x12Upload('insurance.eligibility.import',insurancePath,hidden('id',i.eligibility_id),'Matched 271 response','Import eligibility response'):''
        return `<article id="cohort-request-${h(b.id)}-${h(i.eligibility_id??i.policy_id)}"><h3><a href="/app/clients/${h(i.client_id)}#insurance">${h(i.patient)}</a> · ${h(i.payer)}</h3><p>Member ${h(i.member_id)} · ${status(label)} · service date ${h(i.service_date)}</p>${download}${upload}</article>`
      }).join('')}</details>`
  }).join('')
  return panel('Eligibility cohorts','<p>Balm queues inquiries for the next business day’s booked visits and for active policies on the first business day of each month. Business days are Monday through Friday, excluding recorded clinic holidays. Review the pending inquiries here. Nothing is sent automatically.</p><details><summary>Prepare a cohort</summary>'+form('insurance.eligibility.cohort.preview',insurancePath,select('kind','Cohort',[['next_business_day','Next business day schedule'],['monthly','Monthly active policies']])+field('asOfDate','Clinic date (monthly uses this month)',state.today,'date','required'),'Preview policies')+'</details>'+review+batches,'','eligibility-cohorts')
}
