import { insist } from '../domain/model'
import type { ClaimSnapshot } from './types'
const escape=(v:unknown)=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))
const maxServiceLines = 6
export function supportsPrimaryPaper(c: ClaimSnapshot) {
 return !c.cob && !c.institutional && !c.injury && c.lines.length <= maxServiceLines
}

/** Inches measured against the NUCC 02/12 grid. Output deliberately has no
 * substitute background: it is printed at 100% on an approved red form. */
export function cms1500(c:ClaimSnapshot,claimId:string,primary?:{control:string;otherCoverage:boolean}) {
 insist(c.lines.length<=maxServiceLines,'CMS1500_supports_six_service_lines_use_electronic_for_longer_claims')
 const fields:string[]=[]
 const put=(left:number,top:number,value:unknown,width=2,font=10,right=false)=>{
  const content=String(value??'')
  // Courier's advance is 0.6 em. Refuse a primary overlay with clipped data.
  insist(!primary || [...content].length*font/120<=width+0.001,'paper_claim_fields_do_not_fit_use_electronic_submission',409)
  fields.push(`<span style="left:${left}in;top:${top}in;width:${width}in;font-size:${font}pt${right?';text-align:right':''}">${escape(content)}</span>`)
 }
 const date=(positions:[number,number,number],top:number,value:string,birth=false)=>{
  if(!value)return
  const [year,month,day]=value.split('-')
  put(positions[0],top,month,.23);put(positions[1],top,day,.23)
  put(positions[2],top,birth ? year : year.slice(-2),birth ? .42 : .23)
 }
 const money=(left:number,centsLeft:number,top:number,value:number)=>{
  put(left,top,Math.floor(value/100),centsLeft-left-.03,10,true)
  put(centsLeft,top,String(value%100).padStart(2,'0'),.2)
 }
 put(5.0,.55,c.payer.name,2.9)
 if(c.payer.medicare||!primary)put(c.payer.medicare ? .35 : 4.95,1.5,'X',.16)
 put(5.25,1.5,c.subscriber.memberId,2.9)
 put(.35,1.84,`${c.patient.last}, ${c.patient.first}`,2.8);date([3.35,3.65,3.95],1.84,c.patient.dob,true)
 if(['M','F'].includes(c.patient.sex))put(c.patient.sex==='M'?4.45:4.95,1.84,'X',.16)
 put(5.25,1.84,`${c.subscriber.last}, ${c.subscriber.first}`,2.9)
 put(.35,2.17,c.address.street,2.8)
 const relation:Record<string,number>={'18':3.6,'01':4.1,'19':4.5};put(relation[c.subscriber.relationship]??5.0,2.17,'X',.16)
 put(.35,2.5,c.address.city,2.4);put(2.85,2.5,c.address.state,.3);put(.35,2.84,c.address.postal,1)
 if(!primary||c.subscriber.relationship==='18'){
  put(5.25,2.17,c.address.street,2.9)
  put(5.25,2.5,c.address.city,2.3);put(7.85,2.5,c.address.state,.3);put(5.25,2.84,c.address.postal,1)
 }
 put(5.25,3.17,c.subscriber.group,2.9);date([5.55,5.85,6.15],3.5,c.subscriber.dob,true)
 if(['M','F'].includes(c.subscriber.sex))put(c.subscriber.sex==='M'?7.1:7.8,3.5,'X',.16)
 put(5.25,4.17,c.payer.name,2.9)
 const prior=c.cob?.prior[0]
 put(prior||primary?.otherCoverage?5.45:5.95,4.5,'X',.16)
 if(prior){put(.35,3.17,`${prior.subscriber.last}, ${prior.subscriber.first}`,2.8);put(.35,3.5,prior.subscriber.group||prior.subscriber.memberId,2.8);put(.35,4.5,prior.payer.name,2.8)}
 if(c.referring){put(.35,5.82,'DN',.2);put(.55,5.82,`${c.referring.first} ${c.referring.last}`,2.6);put(3.45,5.82,c.referring.npi,1.5)}
 put(4.5,6.34,'0',.16)
 c.diagnoses.slice(0,12).forEach((d,n)=>put(.55+(n%4)*1.3,6.5+Math.floor(n/4)*.16,d.replace('.',''),1.1))
 if(c.frequency==='7'){put(5.25,6.5,'7',.25);put(6.45,6.5,c.originalControl,1.75)}
 if(c.authorization)put(5.25,6.83,c.authorization,2.9)
 c.lines.forEach((l,n)=>{
  const y=7.45+n/3
  date([.35,.65,.95],y,c.serviceDate);date([1.25,1.55,1.85],y,c.serviceDate)
  put(2.15,y,c.placeOfService ?? '11',.3);put(2.85,y,l.code,.6)
  l.modifiers.forEach((modifier,slot)=>put([3.55,3.85,4.15,4.45][slot],y,modifier,.2))
  put(4.8,y,l.diagnosisPointers.map(p=>String.fromCharCode(64+p)).join(''),.4)
  money(5.25,5.85,y,l.amountCents);put(6.2,y,l.units,.3);put(7.05,y,c.rendering.npi,1.15)
 })
 put(.35,9.45,c.billing.taxId,1.3)
 if(primary)put(2.55,9.45,primary.control,1.4)
 else put(2.55,9.45,claimId,1.4,4.5)
 money(5.35,6.1,9.45,c.lines.reduce((t,l)=>t+l.amountCents,0))
 if(prior)money(6.5,7.1,9.45,prior.paidCents)
 const phone=String(c.billing.phone??'').replace(/\D/g,'').replace(/^1(?=\d{10}$)/,'')
 if(phone.length===10){put(6.9,9.65,phone.slice(0,3),.25);put(7.25,9.65,phone.slice(3),.9)}
 put(5.25,9.78,c.billing.name,2.9);put(5.25,9.95,c.billing.address,2.9);put(5.25,10.12,`${c.billing.city}, ${c.billing.state} ${c.billing.postal}`,2.9);put(5.4,10.3,c.billing.npi,1.5)
 const review = primary
   ? 'Review each field against your payer’s instructions. Complete any required blanks, including plan type (1), the insured’s address (7), other coverage (9, 9a, 9d), tax ID type (25), any applicable amount paid (29), and billing contact details (33). Mail the signed claim to the payer, then record the mailing reference in Insurance.'
   : 'Review every field against the original EOB and your payer’s instructions. Attach the primary payer’s original EOB downloaded with this packet.'
 return `<!doctype html><html><head><meta charset="utf-8"><title>CMS-1500 · ${escape(claimId)}</title><style>@page{size:letter;margin:0}body{margin:0;font:10pt Courier,monospace}.form{position:relative;width:8.5in;height:11in}.form span{position:absolute;white-space:nowrap;overflow:hidden;line-height:.15in}.instructions{font:16px system-ui;padding:20px}@media screen{.form{zoom:calc(min(100vw, 816px) / 816px)}}@media print{.instructions{display:none}}</style></head><body><div class="instructions"><h1>CMS-1500 (02/12)</h1><p>Print at 100% on an approved preprinted red CMS-1500 form. Disable browser headers and footers and check alignment against your stock.</p><p>Complete patient authorization signatures (12–13), assignment election (27), service-facility details (32) when required, and the provider signature (31) before mailing. ${review} Printing records no submission.</p></div><div class="form">${fields.join('')}</div></body></html>`
}

export function cms1500Response(body: string, etag?: string) {
 return new Response(body, {headers:{
  'content-type':'text/html; charset=utf-8',
  'cache-control':'private, no-store',
  'content-security-policy':"default-src 'none'; style-src 'unsafe-inline'",
  'x-content-type-options':'nosniff',
  'content-disposition':'inline; filename="CMS1500.html"',
  ...(etag ? {etag:'"'+etag+'"'} : {})
 }})
}
