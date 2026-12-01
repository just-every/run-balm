import { datePlus, firstInstantOfHostDate, hostDateAt, weekdayForDate } from '../availability/timezone'
import { audit, commit, day, DomainError, guard, id, insist, now, one, rows, sha256, stmt, text, type Actor, type Data } from '../domain/model'
import { clientGuard } from './access'
import { eligibilityBasis, eligibilityRequest, eligibilityStatement } from './eligibility'

const owner = (who: Actor) => insist(who.role === 'owner', 'eligibility_cohorts_require_owner', 403)
const stamps = async (db:D1Database) => Promise.all(['bm_policies','bm_appointments','bm_clients','bm_payers'].map(async table => ({table,...(await one<{count:number;revision:number}>(db,`SELECT COUNT(*) AS count,COALESCE(SUM(version),0) AS revision FROM ${table}`))!})))
const scheduler = {email:'Balm scheduler',role:'system'}
type CohortKind = 'next_business_day' | 'monthly'
type Holiday = {date:string;name:string}
const clinicCalendar = (db:D1Database) => one<{time_zone:string|null;holidays:string;version:number}>(db,'SELECT time_zone,holidays,version FROM bm_settings WHERE id=1')
const billingVersion = (db:D1Database) => one<{version:number}>(db,'SELECT version FROM bm_insurance_settings WHERE id=1')

function cohortDate(kind:CohortKind,asOfDate:string,holidays:Holiday[]) {
  const business=(date:string)=>![0,6].includes(weekdayForDate(date))&&!holidays.some(h=>h.date===date)
  let serviceDate=kind==='monthly'?asOfDate.slice(0,7)+'-01':datePlus(asOfDate,1)
  for(let i=0;!business(serviceDate);i++){insist(i<370,'no_business_date_available',409);serviceDate=datePlus(serviceDate,1)}
  return serviceDate
}

function cohortBounds(serviceDate:string,timeZone:string) {
  const start=firstInstantOfHostDate(serviceDate,timeZone),end=firstInstantOfHostDate(datePlus(serviceDate,1),timeZone)
  insist(start&&end,'cohort_date_unavailable_in_clinic_zone',409)
  return [start.toISOString(),end.toISOString()] as const
}

const bookedInWindow = "a.status='booked' AND a.start_at>=? AND a.start_at<?"
const policySource = 'FROM bm_policies p JOIN bm_payers y ON y.id=p.payer_id JOIN bm_clients c ON c.id=p.client_id'
const policyFields = 'p.*,y.name AS payer_name,y.payer_id AS payer_code,y.receiver_id,y.version AS payer_version,c.version AS client_version'
const currentCoverage = 'p.starts_on<=? AND (p.ends_on IS NULL OR p.ends_on>=?)'
const missingBirthDate = "(p.relationship<>'18' AND c.date_of_birth IS NULL)"

/** Explicit civil dates, recorded clinic holidays, and Monday through Friday.
 * Preparation is local only: it does not enroll, submit, or schedule sending. */
async function cohort(db:D1Database,input:Data) {
  const kind=String(input.kind),asOfDate=day(input.asOfDate,'as_of_date')
  insist(kind==='next_business_day'||kind==='monthly','invalid_eligibility_cohort')
  const settings=await clinicCalendar(db)
  insist(settings?.time_zone,'choose_clinic_time_zone_first',409)
  const holidays=JSON.parse(settings.holidays) as Holiday[]
  const serviceDate=cohortDate(kind,asOfDate,holidays),bounds=cohortBounds(serviceDate,settings.time_zone)
  const before=await stamps(db)
  const visits=kind==='next_business_day'?await rows(db,`SELECT a.id,a.client_id,a.version,a.start_at FROM bm_appointments a WHERE ${bookedInWindow} ORDER BY a.id`,...bounds):[]
  const policies=await rows(db,`SELECT ${policyFields},c.first_name||' '||c.last_name AS patient ${policySource}
    WHERE c.erased_at IS NULL AND (?='next_business_day' OR (${currentCoverage})) ORDER BY p.id`,kind,serviceDate,serviceDate)
  const members=policies.filter(p=>kind==='monthly'||visits.some(v=>v.client_id===p.client_id))
  const config=await billingVersion(db)
  insist(config,'configure_insurance_billing_first',409)
  const source={kind,asOfDate,serviceDate,timeZone:settings.time_zone,holidays,settingsVersion:settings.version,configVersion:config.version,stamps:before,visits,members}
  return {...source,digest:await sha256(JSON.stringify(source))}
}
export async function previewEligibilityCohort(db:D1Database,who:Actor,input:Data) {
  owner(who)
  const c=await cohort(db,input)
  await commit(db,who,[...c.members.flatMap(p=>[clientGuard(db,who,p.client_id),audit(db,who,'insurance.eligibility_cohort_previewed',p.client_id,p.id)])])
  return {kind:c.kind,asOfDate:c.asOfDate,serviceDate:c.serviceDate,timeZone:c.timeZone,holidays:c.holidays,digest:c.digest,
    members:c.members.map(p=>({policyId:p.id,clientId:p.client_id,patient:p.patient,payer:p.payer_name,memberId:p.member_id,visits:c.visits.filter(v=>v.client_id===p.client_id).map(v=>v.id)}))}
}
export async function prepareEligibilityCohort(db:D1Database,who:Actor,input:Data) {
  owner(who)
  const c=await cohort(db,input)
  insist(text(input.digest,'cohort_digest',64)===c.digest,'eligibility_cohort_changed_preview_again',409)
  const previous=await one(db,'SELECT id FROM bm_eligibility_cohorts WHERE digest=?',c.digest)
  if(previous)return {id:previous.id,duplicate:true,status:'prepared'}
  const batchId=id(),statements=[
    guard(db,'EXISTS(SELECT 1 FROM bm_settings WHERE id=1 AND version=?)',c.settingsVersion),
    guard(db,'EXISTS(SELECT 1 FROM bm_insurance_settings WHERE id=1 AND version=?)',c.configVersion),
    ...c.stamps.map(s=>guard(db,`(SELECT COUNT(*) FROM ${s.table})=? AND (SELECT COALESCE(SUM(version),0) FROM ${s.table})=?`,s.count,s.revision)),
    stmt(db,'INSERT INTO bm_eligibility_cohorts(id,kind,as_of_date,service_date,time_zone,holidays,digest,prepared_at) VALUES(?,?,?,?,?,?,?,?)',batchId,c.kind,c.asOfDate,c.serviceDate,c.timeZone,JSON.stringify(c.holidays),c.digest,now())]
  const requests=[]
  for(const policy of c.members) {
    statements.push(clientGuard(db,who,policy.client_id))
    requests.push(await addCohortItem(db,statements,who,batchId,policy,c.serviceDate))
  }
  await commit(db,who,statements)
  return {id:batchId,serviceDate:c.serviceDate,status:'prepared',requests}
}

async function addCohortItem(db:D1Database,statements:D1PreparedStatement[],who:Actor|typeof scheduler,batchId:string,policy:Data,serviceDate:string) {
  const key=policy.id+':'+serviceDate,basis=await eligibilityBasis(policy)
  const old=await one(db,'SELECT id,version,policy_basis,status FROM bm_eligibility WHERE cohort_key=?',key)
  const existing=old?.policy_basis===basis&&old.status!=='superseded'?old:await one(db,"SELECT id,version,status FROM bm_eligibility WHERE policy_id=? AND service_date=? AND policy_basis=? AND status<>'superseded' ORDER BY created_at,id LIMIT 1",policy.id,serviceDate,basis)
  if(old&&old.id!==existing?.id)statements.push(guard(db,'EXISTS(SELECT 1 FROM bm_eligibility WHERE id=? AND version=?)',old.id,old.version),stmt(db,"UPDATE bm_eligibility SET cohort_key=NULL,status=CASE WHEN response IS NULL THEN 'superseded' ELSE status END,version=version+1 WHERE id=?",old.id))
  let requestId:string,status:string
  if(existing){
    requestId=existing.id;status=existing.status
    statements.push(guard(db,'EXISTS(SELECT 1 FROM bm_eligibility WHERE id=? AND version=?)',existing.id,existing.version),stmt(db,'UPDATE bm_eligibility SET cohort_key=? WHERE id=?',key,existing.id))
  }else{
    const request=await eligibilityRequest(db,policy,serviceDate)
    requestId=request.id;status='prepared';statements.push(eligibilityStatement(db,request,key))
  }
  statements.push(stmt(db,'INSERT INTO bm_eligibility_cohort_items(batch_id,policy_id,eligibility_id,client_id) VALUES(?,?,?,?)',batchId,policy.id,requestId,policy.client_id),audit(db,who,'insurance.eligibility_cohort_prepared',policy.client_id,requestId))
  return {id:requestId,policyId:policy.id,status}
}

/** Queue new policies and complete blocked reviews when the missing date is supplied. */
export async function queueDueEligibilityCohorts(db:D1Database,scheduledTime:number) {
  const calendar=await clinicCalendar(db)
  if(!calendar?.time_zone)return
  const config=await billingVersion(db)
  if(!config)return
  const timeZone=calendar.time_zone,holidays=JSON.parse(calendar.holidays) as Holiday[]
  const asOfDate=hostDateAt(new Date(scheduledTime),timeZone)
  const monthlyDate=cohortDate('monthly',asOfDate,holidays)
  const nextDate=cohortDate('next_business_day',asOfDate,holidays)
  const due:{kind:CohortKind;serviceDate:string}[]=[{kind:'next_business_day',serviceDate:nextDate}]
  if(monthlyDate===asOfDate)due.push({kind:'monthly',serviceDate:monthlyDate})
  for(const {kind,serviceDate} of due) {
    const batch=await one<{id:string}>(db,"SELECT id FROM bm_eligibility_cohorts WHERE source='scheduled' AND kind=? AND service_date=?",kind,serviceDate)
    const batchId=batch?.id??id()
    const selection=kind==='monthly'?currentCoverage:`EXISTS(SELECT 1 FROM bm_appointments a WHERE a.client_id=p.client_id AND ${bookedInWindow})`
    const dates=kind==='monthly'?[serviceDate,serviceDate]:cohortBounds(serviceDate,timeZone)
    // Bound each tick on the minute schedule. Remaining policies are considered on the next tick.
    const members=await rows(db,`SELECT ${policyFields},${missingBirthDate} AS missing_birth_date ${policySource}
      WHERE c.erased_at IS NULL AND (${selection})
      AND NOT EXISTS(SELECT 1 FROM bm_eligibility_cohort_items i WHERE i.batch_id=? AND i.policy_id=p.id)
      AND NOT EXISTS(SELECT 1 FROM bm_eligibility_cohort_blockers b WHERE b.batch_id=? AND b.policy_id=p.id AND ${missingBirthDate})
      ORDER BY p.id LIMIT 5`,...dates,batchId,batchId)
    if(!members.length)continue
    const statements=[
      guard(db,'EXISTS(SELECT 1 FROM bm_settings WHERE id=1 AND version=?)',calendar.version),
      guard(db,'EXISTS(SELECT 1 FROM bm_insurance_settings WHERE id=1 AND version=?)',config.version)
    ]
    if(!batch)statements.push(stmt(db,`INSERT INTO bm_eligibility_cohorts(id,kind,as_of_date,service_date,time_zone,holidays,digest,prepared_at,source)
      VALUES(?,?,?,?,?,?,?,?,'scheduled')`,batchId,kind,asOfDate,serviceDate,timeZone,calendar.holidays,await sha256(JSON.stringify(['scheduled',kind,serviceDate])),now()))
    try {
      for(const policy of members) {
        statements.push(guard(db,`EXISTS(SELECT 1 ${policySource}
          WHERE p.id=? AND p.version=? AND y.version=? AND c.version=? AND c.erased_at IS NULL AND (${selection}))`,
          policy.id,policy.version,policy.payer_version,policy.client_version,...dates))
        if(policy.missing_birth_date) {
          statements.push(stmt(db,'INSERT INTO bm_eligibility_cohort_blockers(batch_id,policy_id,client_id) VALUES(?,?,?)',batchId,policy.id,policy.client_id),
            audit(db,scheduler,'insurance.eligibility_cohort_needs_birth_date',policy.client_id,policy.id))
        } else {
          await addCohortItem(db,statements,scheduler,batchId,policy,serviceDate)
          statements.push(stmt(db,'DELETE FROM bm_eligibility_cohort_blockers WHERE batch_id=? AND policy_id=?',batchId,policy.id))
        }
      }
      await commit(db,null,statements)
    } catch(error) {
      // A concurrent scheduler or staff change wins the guarded batch. Re-read on the next tick.
      if(!(error instanceof DomainError && error.code==='changed_refresh_and_retry'))throw error
    }
  }
}
export async function eligibilityCohorts(db:D1Database,who:Actor) {
  if(who.role!=='owner')return null
  const settings=await one(db,'SELECT time_zone FROM bm_settings WHERE id=1')
  if(!settings?.time_zone)return null
  const batches=await rows(db,'SELECT * FROM bm_eligibility_cohorts ORDER BY prepared_at DESC,id DESC LIMIT 100')
  const items=await rows(db,`WITH selected(batch_id) AS (SELECT value FROM json_each(?)), reviews AS (
    SELECT i.batch_id,i.policy_id,i.eligibility_id,i.client_id FROM bm_eligibility_cohort_items i JOIN selected USING (batch_id)
    UNION ALL
    SELECT b.batch_id,b.policy_id,NULL,b.client_id FROM bm_eligibility_cohort_blockers b JOIN selected USING (batch_id)
  )
    SELECT i.*,COALESCE(e.service_date,b.service_date) AS service_date,COALESCE(e.status,'needs_birth_date') AS status,e.checked_at,p.member_id,y.name AS payer,c.first_name||' '||c.last_name AS patient
    FROM reviews i JOIN bm_eligibility_cohorts b ON b.id=i.batch_id LEFT JOIN bm_eligibility e ON e.id=i.eligibility_id
    JOIN bm_policies p ON p.id=i.policy_id JOIN bm_payers y ON y.id=p.payer_id JOIN bm_clients c ON c.id=i.client_id
    WHERE c.erased_at IS NULL ORDER BY p.id`,JSON.stringify(batches.map(b=>b.id)))
  // Check all returned clients and audit each item with a fixed number of D1 statements as cohorts accumulate.
  const auditRows=JSON.stringify(items.map(i=>({clientId:i.client_id,subjectId:i.eligibility_id??i.policy_id})))
  await commit(db,who,[
    guard(db,`NOT EXISTS(SELECT 1 FROM json_each(?) r LEFT JOIN bm_clients c ON c.id=r.value->>'clientId'
      WHERE c.id IS NULL OR c.erased_at IS NOT NULL)`,auditRows),
    stmt(db,`INSERT INTO bm_audit(at,actor_email,actor_role,action,client_id,subject_id,detail)
      SELECT ?,?,'owner','insurance.eligibility_cohort_read',r.value->>'clientId',r.value->>'subjectId','' FROM json_each(?) r`,now(),who.email,auditRows)
  ])
  return {today:hostDateAt(new Date(),settings.time_zone),batches:batches.map(b=>({...b,items:items.filter(i=>i.batch_id===b.id)}))}
}
