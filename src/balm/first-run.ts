import type { Bindings } from '../auth.server'
import { validTimeZone, weeklyWindows } from './domain/clinic'
import { email, id, insist, integer, now, optional, sha256, stmt, text } from './domain/model'

const weekdays = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']
const disciplines: Readonly<Record<string, string>> = {
  pt: 'pt', 'physical therapist': 'pt',
  ot: 'ot', 'occupational therapist': 'ot',
  slp: 'slp', 'speech therapist': 'slp', 'speech-language pathologist': 'slp', 'speech language pathologist': 'slp',
}
type Hours = Record<string, string[]>
type Person = { name: string, email?: string, role?: unknown, hours?: Hours }
type Offer = { name: string, minutes?: number, price?: number, discipline?: string }

function hoursFor(hours: Hours | undefined) {
  return weeklyWindows(Object.entries(hours ?? {}).flatMap(([day, ranges]) => ranges.map(range => {
    const [start, end] = range.split('-')
    return { weekday: weekdays.indexOf(day), start, end }
  })))
}

export async function applyFirstRun({ DB: db }: Bindings, content: Record<string, unknown>) {
  const people = new Map<string, { id: string, email: string, name: string, profession: string, discipline: string, identity: string, hours: ReturnType<typeof hoursFor> }>()
  for (const person of (content.people ?? []) as Person[]) {
    if (typeof person.role !== 'string' || !person.email) continue
    const discipline = disciplines[person.role.trim().toLowerCase()]
    if (!Object.hasOwn(disciplines, person.role.trim().toLowerCase())) continue
    const address = email(person.email)
    insist(!people.has(address), 'duplicate_company_practitioner_email')
    people.set(address, { id: id(), email: address, name: text(person.name, 'practitioner_name', 160), profession: text(person.role, 'profession', 80),
      discipline, identity: await sha256('staff:' + address), hours: hoursFor(person.hours ?? content.hours as Hours | undefined) })
  }
  const offers = ((content.offers ?? []) as Offer[]).filter(offer => offer.minutes !== undefined && offer.price !== undefined && content.currency === 'USD').map(offer => {
    const discipline = offer.discipline ?? ''
    insist(['', 'pt', 'ot', 'slp'].includes(discipline), 'invalid_company_service_discipline')
    return { id: id(), name: text(offer.name, 'service_name', 120), minutes: integer(offer.minutes, 'duration_minutes', 5, 480),
      cents: integer(Math.round(offer.price! * 100), 'price_cents'), discipline }
  })

  const name = optional(content.name, 'clinic_name', 120)
  const address = optional(content.address, 'address', 300)
  const zone = content.timeZone === undefined ? null : validTimeZone(content.timeZone)
  const roster = JSON.stringify([...people.values()])
  const audit = (action: string, detail: string) => stmt(db, `INSERT INTO bm_audit(at,actor_email,actor_role,action,detail)
    SELECT ?,'installer','installer',?,? WHERE changes()>0`, now(), 'first_run.' + action, detail)

  // The tests for untouched rows, their writes and their audit entries share one
  // transaction. The audit also protects previously initialized empty catalogs.
  await db.batch([
    stmt(db, `UPDATE bm_settings SET clinic_name=CASE WHEN clinic_name='My clinic' THEN coalesce(?1,clinic_name) ELSE clinic_name END,
      address=CASE WHEN address='' THEN coalesce(?2,address) ELSE address END,
      time_zone=CASE WHEN time_zone_chosen=0 THEN coalesce(?3,time_zone) ELSE time_zone END,
      time_zone_chosen=CASE WHEN ?3 IS NOT NULL THEN 1 ELSE time_zone_chosen END,version=version+1
      WHERE id=1 AND version=1 AND NOT EXISTS(SELECT 1 FROM bm_appointments)
        AND ((?1 IS NOT NULL AND clinic_name='My clinic') OR (?2 IS NOT NULL AND address='') OR (?3 IS NOT NULL AND time_zone_chosen=0))`,
    name, address, zone),
    audit('settings', 'Filled unset clinic name, address or time zone from setup answers'),
    stmt(db, `INSERT INTO bm_staff(id,name,email,role,profession,discipline)
      SELECT p.value->>'id',p.value->>'name',p.value->>'email','practitioner',p.value->>'profession',p.value->>'discipline'
      FROM json_each(?) p WHERE NOT EXISTS(SELECT 1 FROM bm_staff)
        AND NOT EXISTS(SELECT 1 FROM bm_audit WHERE action='first_run.practitioners')
        AND NOT EXISTS(SELECT 1 FROM bm_erasure_journal e WHERE e.identity_hash=p.value->>'identity')
        AND NOT EXISTS(SELECT 1 FROM oa_operators o WHERE lower(o.email)=p.value->>'email' AND o.role<>'owner')`, roster),
    audit('practitioners', 'Added practitioners from setup answers; staff invitations are separate'),
    stmt(db, `INSERT INTO bm_hours(practitioner_id,weekday,start_minute,end_minute)
      SELECT s.id,w.value->>'weekday',w.value->>'start',w.value->>'end'
      FROM json_each(?) p JOIN bm_staff s ON s.id=p.value->>'id' JOIN json_each(p.value,'$.hours') w`, roster),
    audit('hours', 'Added supplied weekly hours for newly added practitioners'),
    stmt(db, `INSERT INTO bm_services(id,name,duration_minutes,price_cents,practitioner_ids)
      SELECT o.value->>'id',o.value->>'name',o.value->>'minutes',o.value->>'cents',
        CASE WHEN o.value->>'discipline'='' THEN '[]' ELSE (
          SELECT json_group_array(s.id) FROM bm_staff s
          WHERE s.discipline=o.value->>'discipline' AND s.role='practitioner' AND s.active=1 AND s.erased_at IS NULL
        ) END
      FROM json_each(?) o WHERE NOT EXISTS(SELECT 1 FROM bm_services)
        AND NOT EXISTS(SELECT 1 FROM bm_audit WHERE action='first_run.services')
        AND (o.value->>'discipline'='' OR EXISTS(SELECT 1 FROM bm_staff s
          WHERE s.discipline=o.value->>'discipline' AND s.role='practitioner' AND s.active=1 AND s.erased_at IS NULL))`, JSON.stringify(offers)),
    audit('services', 'Added services with supplied lengths and USD fees from setup answers'),
  ])
}
