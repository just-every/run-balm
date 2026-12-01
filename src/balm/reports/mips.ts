import { hostDateAt } from '../availability/timezone'
import { type Charge } from '../charting/cpt'
import { audit, commit, guard, human, insist, one, practitionerId, rows, stmt, text, type Actor, type Data } from '../domain/model'
import { supervised } from '../domain/role-access'
import { validNpi } from '../payments/codes'
import { isMeasure182Outcome, measure182, measure182EncounterCodes, measure182Outcomes } from './measure-182'

export const canReadMips = (who: Actor) => who.role === 'owner' || (!!practitionerId(who) && !supervised(who))

/** Evaluate the reviewed note once. The signature and the result commit together. */
export async function mipsSignature(db: D1Database, who: Actor, note: Data, revision: Data, charges: Charge[]) {
  const provider = practitionerId(who)
  if (!note.appointment_id || !provider || supervised(who) || !charges.some(c => measure182EncounterCodes.has(c.code))) return []
  const context = await one(db, `SELECT a.start_at,a.status,c.date_of_birth,s.time_zone,p.discipline
    FROM bm_appointments a JOIN bm_clients c ON c.id=a.client_id JOIN bm_settings s ON s.id=1
    JOIN bm_staff p ON p.id=? WHERE a.id=? AND c.erased_at IS NULL`, provider, note.appointment_id)
  if (!context || !context.time_zone || !['pt','ot','slp'].includes(context.discipline)) return []
  const date = hostDateAt(new Date(context.start_at), context.time_zone)
  if (date < measure182.start || date > measure182.end) return []

  // This CQM covers all payers. A started visit with a signed, coded note
  // documents care unless the schedule explicitly records a no-show or cancellation.
  const birth = context.date_of_birth
  const adulthood = String(Number(date.slice(0, 4)) - 18) + date.slice(4)
  const eligible = !!birth && birth <= adulthood && ['booked','attended'].includes(context.status)
  const raw = JSON.parse(revision.documentation || '{}').mips182
  const code = isMeasure182Outcome(raw) ? raw : null

  return [
    guard(db, `EXISTS(SELECT 1 FROM bm_appointments a JOIN bm_clients c ON c.id=a.client_id JOIN bm_settings s ON s.id=1
      JOIN bm_staff p ON p.id=? WHERE a.id=? AND a.start_at=? AND a.status=? AND c.date_of_birth IS ? AND c.erased_at IS NULL
      AND s.time_zone=? AND p.discipline=? AND p.active=1 AND p.erased_at IS NULL
      AND COALESCE((SELECT kind FROM bm_staff_access WHERE staff_id=p.id),'practitioner') IN ('practitioner','supervisor'))`,
      provider, note.appointment_id, context.start_at, context.status, birth, context.time_zone, context.discipline),
    ...(eligible ? [stmt(db, `INSERT INTO bm_mips_results
      (note_id,appointment_id,practitioner_id,measure_id,performance_year,service_date,outcome_code,result)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(appointment_id,practitioner_id,measure_id,performance_year) DO NOTHING`,
      note.id, note.appointment_id, provider, measure182.id, measure182.year, date, code, code ? measure182Outcomes[code].result : 'unreported')] : []),
  ]
}

type MeasureCounts = {
  practitionerId: string; practitioner: string; npi: string
  eligiblePopulation: number; performanceMet: number; performanceNotMet: number; eligiblePopulationException: number
}
const percent = (numerator: number, denominator: number) => denominator ? Math.round(numerator * 1000 / denominator) / 10 : null

async function measureCounts(db: D1Database, provider: string | null, through: string) {
  return rows<MeasureCounts>(db, `SELECT p.id AS practitionerId,p.name AS practitioner,p.npi,
    COUNT(*) AS eligiblePopulation,SUM(m.result='met') AS performanceMet,SUM(m.result='not_met') AS performanceNotMet,
    SUM(m.result='exception') AS eligiblePopulationException
    FROM bm_mips_results m JOIN bm_staff p ON p.id=m.practitioner_id
    WHERE m.measure_id=? AND m.performance_year=? AND m.service_date<=? AND (? IS NULL OR p.id=?)
    GROUP BY p.id ORDER BY p.name,p.id`, measure182.id, measure182.year, through, provider, provider)
}

async function reportingPeriod(db: D1Database) {
  const settings = await one(db, 'SELECT time_zone,abn FROM bm_settings WHERE id=1')
  insist(settings?.time_zone, 'clinic_time_zone_not_set', 409)
  const today = hostDateAt(new Date(), settings.time_zone)
  return { through: today < measure182.end ? today : measure182.end, yearToDate: today <= measure182.end, tin: String(settings.abn).replaceAll('-', '') }
}

export async function mipsReport(db: D1Database, who: Actor) {
  human(who)
  insist(canReadMips(who), 'quality_reporting_requires_clinical_access', 403)
  const owner = who.role === 'owner', provider = owner ? null : practitionerId(who)!
  const { through, yearToDate, tin } = await reportingPeriod(db)
  const result = await measureCounts(db, provider, through)
  await commit(db, who, [audit(db, who, 'report.mips_read', null, provider, String(measure182.year))])
  return { through, yearToDate, tinReady: owner && /^\d{9}$/.test(tin), rows: result.map(({ npi, ...r }) => {
    const scored = r.performanceMet + r.performanceNotMet
    const reported = scored + r.eligiblePopulationException
    return { ...r, unreported: r.eligiblePopulation - reported, rate: percent(r.performanceMet, scored),
      completeness: percent(reported, r.eligiblePopulation), npiReady: owner && validNpi(npi) }
  }) }
}

export async function mipsQpp(db: D1Database, who: Actor, input: Data) {
  human(who)
  insist(who.role === 'owner', 'only_the_owner_downloads_quality_measurements', 403)
  insist(String(input.year ?? measure182.year) === String(measure182.year), 'unsupported_mips_performance_year')
  const provider = text(input.practitionerId, 'practitioner', 100)
  const { through, tin } = await reportingPeriod(db)
  const [r] = await measureCounts(db, provider, through)
  insist(r, 'no_eligible_signed_visits_for_this_practitioner', 404)
  insist(/^\d{9}$/.test(tin) && validNpi(r.npi), 'record_the_clinic_tin_and_practitioner_npi_before_exporting', 409)
  await commit(db, who, [audit(db, who, 'report.mips_exported', null, provider, String(measure182.year))])
  return {
    entityType: 'individual', taxpayerIdentificationNumber: tin, nationalProviderIdentifier: r.npi, performanceYear: measure182.year,
    measurementSets: [{
      category: 'quality', submissionMethod: 'registry', programName: 'mips', performanceStart: measure182.start, performanceEnd: through,
      measurements: [{ measureId: measure182.id, value: {
        eligiblePopulation: r.eligiblePopulation, performanceMet: r.performanceMet, performanceNotMet: r.performanceNotMet,
        eligiblePopulationException: r.eligiblePopulationException, eligiblePopulationExclusion: 0, isEndToEndReported: false,
      } }],
    }],
  }
}
