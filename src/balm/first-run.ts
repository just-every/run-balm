// Balm's first-run hook: the clinic an installing agent described to `rer setup`
// (src/first-run.json "content", written from the answers file's "company") becomes
// the clinic's first real content: its name, time zone and address, its services,
// its practitioners with their weekly hours, and online booking open.
// @runeditrun/rer/modules/first-run runs it once per content before the Worker
// serves. Every write is the installer's and leaves what the owner already set:
// the name and zone only while they are the untouched defaults, services and
// practitioners only while the clinic has none the owner added, hours only for a
// practitioner who has none. Hosting and patient mode and the authenticator stay
// the owner's (README: Before the owner arrives).
import type { Bindings } from '../auth.server'
import { now, sha256, stmt } from './domain/model'

type Ranges = string | string[] | null
type Hours = Partial<Record<'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun', Ranges>>
interface Content {
  name?: string; timeZone?: string; address?: string; hours?: Hours
  offers?: { name: string; minutes?: number; price?: number }[]
  people?: { name: string; email?: string; role?: string; hours?: Hours }[]
}
const weekday = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 } as const
const minute = (clock: string) => { const [h, m] = clock.split(':').map(Number); return h * 60 + m }
function windows(hours: Hours | undefined) {
  return Object.entries(hours ?? {}).flatMap(([day, ranges]) => (ranges === null || ranges === 'closed' ? [] : Array.isArray(ranges) ? ranges : [ranges])
    .map(range => { const [start, end] = range.split('-'); return { weekday: weekday[day as keyof typeof weekday], start: minute(start), end: minute(end) } }))
}
const ownSql = (table: string) => `NOT EXISTS(SELECT 1 FROM ${table} WHERE id NOT LIKE 'first-run-%')`

export async function applyFirstRun(env: Bindings, given: Record<string, unknown>) {
  const content = given as Content, db = env.DB
  const people = await Promise.all((content.people ?? []).filter(person => person.email).map(async person => ({ ...person, id: 'first-run-' + (await sha256('staff:' + person.email!.toLowerCase())).slice(0, 24) })))
  const withHours = new Set((await db.prepare('SELECT DISTINCT practitioner_id AS id FROM bm_hours').all<{ id: string }>()).results.map(row => row.id))
  const statements = [
    ...(content.name ? [stmt(db, "UPDATE bm_settings SET clinic_name=? WHERE id=1 AND clinic_name='My clinic'", content.name)] : []),
    ...(content.timeZone ? [stmt(db, 'UPDATE bm_settings SET time_zone=?,time_zone_chosen=1 WHERE id=1 AND time_zone_chosen=0 AND NOT EXISTS(SELECT 1 FROM bm_appointments)', content.timeZone)] : []),
    ...(content.address ? [stmt(db, "UPDATE bm_settings SET address=? WHERE id=1 AND address=''", content.address)] : []),
    ...people.map(person => stmt(db, `INSERT INTO bm_staff(id,name,email,role,profession) SELECT ?,?,?,'practitioner',? WHERE ${ownSql('bm_staff')} ON CONFLICT DO NOTHING`,
      person.id, person.name, person.email!.toLowerCase(), person.role ?? '')),
    ...people.filter(person => !withHours.has(person.id)).flatMap(person => windows(person.hours ?? content.hours).map(w =>
      stmt(db, 'INSERT INTO bm_hours(practitioner_id,weekday,start_minute,end_minute) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM bm_staff WHERE id=?) ON CONFLICT DO NOTHING', person.id, w.weekday, w.start, w.end, person.id))),
    ...await Promise.all((content.offers ?? []).map(async offer => stmt(db, `INSERT INTO bm_services(id,name,duration_minutes,price_cents,active) SELECT ?,?,?,?,1 WHERE ${ownSql('bm_services')} ON CONFLICT DO NOTHING`,
      'first-run-' + (await sha256('service:' + offer.name)).slice(0, 24), offer.name, Math.min(480, offer.minutes ?? 60), Math.round((offer.price ?? 0) * 100)))),
    stmt(db, "INSERT INTO bm_audit(at,actor_email,actor_role,action,client_id,subject_id,detail) VALUES(?,'installer','installer','first_run.applied',NULL,NULL,?)", now(),
      `from the installer's company details: ${[content.name && 'clinic name', content.timeZone && 'time zone', content.address && 'address', `${content.offers?.length ?? 0} services`, `${people.length} practitioners`, content.hours && 'weekly hours'].filter(Boolean).join(', ')}`),
  ]
  await db.batch(statements)
}
