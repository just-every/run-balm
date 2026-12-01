import { audit, commit, guard, insist, type Actor } from '../domain/model'
import { biller } from '../domain/role-access'
import { h } from '../ui/shared'
import { claimFor, clientGuard, insuranceActor } from './access'
import { refreshClaimFacts } from './claims'
import { claimFactGuards } from './fences'
import { ub04Reviewed } from './institutional-facts'
import { payerAuthority } from './manual-payers'
import type { ClaimSnapshot } from './types'
import { money } from './x12'

const paperDate = (iso: string) => iso.slice(5, 7) + iso.slice(8, 10) + iso.slice(2, 4)

/** Point offsets are measured on the Letter-size CMS-1450 PRA reference form.
 * Field instructions are in the Medicare Claims Processing Manual, ch. 25, §75. */
function overlay(claim: ClaimSnapshot, facts: NonNullable<ClaimSnapshot['institutional']>, claimId: string, createdAt: string) {
  const fields: string[] = []
  const handEntry: string[] = []
  const put = (locator: string, left: number, top: number, width: number, value: string | number, align = 'left') => {
    if (value === '') return
    // Courier uses 4.5pt per character at 7.5pt. Allow room for wider fallback glyphs.
    const printedWidth = Array.from(String(value)).reduce((size, glyph) => size + (/^[\x20-\x7e]$/.test(glyph) ? 4.5 : 7.5), 0)
    if (printedWidth > width) {
      handEntry.push(`<li>Field ${h(locator)}: ${h(value)}</li>`)
      return
    }
    fields.push(`<span data-fl="${locator}" style="left:${left}pt;top:${top}pt;width:${width}pt;text-align:${align}">${h(value)}</span>`)
  }
  const { billing, patient, address, subscriber } = claim
  const serviceDate = paperDate(claim.serviceDate)
  put('1-name', 52, 54, 148, billing.name)
  put('1-street', 44, 65, 156, billing.address)
  put('1-city', 44, 76, 156, `${billing.city}, ${billing.state} ${billing.postal}`)
  put('1-phone', 44, 86, 156, billing.phone)
  put('3a', 385, 54, 150, claimId.replaceAll('-', '').slice(0, 24))
  put('4', 545, 65, 23, '0' + facts.billType)
  put('5', 366, 86, 60, billing.taxId)
  put('6-from', 431, 86, 40, serviceDate)
  put('6-through', 476, 86, 40, serviceDate)
  put('8b', 51, 108, 181, `${patient.last}, ${patient.first}`)
  put('9a', 308, 97, 260, address.street)
  put('9b', 244, 108, 201, address.city)
  put('9c', 455, 108, 16, address.state)
  put('9d', 482, 108, 60, address.postal)
  put('10', 44, 129, 53, patient.dob.slice(5, 7) + patient.dob.slice(8, 10) + patient.dob.slice(0, 4))
  put('11', 105, 129, 12, patient.sex)
  put('17', 239, 129, 13, facts.patientStatus)

  facts.occurrences.forEach(({ code, date }, index) => {
    const column = index % 4, row = index < 4 ? 'a' : 'b'
    const left = [44, 109, 173, 238][column], top = row === 'a' ? 150 : 161
    put(`${31 + column}${row}-code`, left, top, 16, code)
    put(`${31 + column}${row}-date`, left + 19, top, 42, paperDate(date))
  })
  put('35a-code', 302, 150, 16, facts.planSpanCode)
  put('35a-from', 321, 150, 41, paperDate(facts.plan.startDate))
  put('35a-through', 366, 150, 41, paperDate(facts.plan.throughDate))

  const lines = claim.lines.map(line => {
    const mapping = facts.mappings.find(m => m.code === line.code)
    insist(mapping, 'institutional_revenue_mapping_missing', 409)
    const coverage = claim.medicareServices?.[line.code]?.coverage ?? 'covered'
    return { ...line, revenueCode: mapping.revenueCode, noncoveredCents: coverage === 'covered' ? 0 : line.amountCents }
  }).sort((a, b) => Number(a.revenueCode) - Number(b.revenueCode))
  insist(lines.length > 0 && lines.length < 22, 'UB04_requires_one_to_21_service_lines', 409)
  const lineTop = (index: number) => Number((236 + 10.736 * index).toFixed(2))
  const charge = (locator: number, row: number, top: number, cents: number, left: number) => {
    const [dollars, fraction] = money(cents).split('.')
    put(`${locator}-${row}-dollars`, left, top, 44, dollars, 'right')
    put(`${locator}-${row}-cents`, left + 48, top, 12, fraction, 'right')
  }
  lines.forEach((line, index) => {
    const row = index + 1, top = lineTop(index)
    put(`42-${row}`, 44, top, 26, line.revenueCode)
    put(`44-${row}`, 235, top, 91, line.code + line.modifiers.join(''))
    put(`45-${row}`, 332, top, 40, serviceDate)
    put(`46-${row}`, 377, top, 46, line.units, 'right')
    charge(47, row, top, line.amountCents, 428)
    if (line.noncoveredCents) charge(48, row, top, line.noncoveredCents, 492)
  })
  const totalRow = lines.length + 1, totalTop = lineTop(lines.length)
  put(`42-${totalRow}`, 44, totalTop, 26, '0001')
  charge(47, totalRow, totalTop, lines.reduce((sum, line) => sum + line.amountCents, 0), 428)
  const noncoveredTotal = lines.reduce((sum, line) => sum + line.noncoveredCents, 0)
  if (noncoveredTotal) charge(48, totalRow, totalTop, noncoveredTotal, 492)
  put('page', 102, 472, 17, 1)
  put('page-count', 141, 472, 17, 1)
  put('creation-date', 332, 472, 40, paperDate(createdAt))

  put('50a', 44, 494, 143, 'Medicare')
  put('56', 476, 483, 92, billing.npi)
  put('58a', 44, 537, 162, `${subscriber.last}, ${subscriber.first}`)
  put('59a', 211, 537, 15, subscriber.relationship)
  put('60a', 231, 537, 123, subscriber.memberId)
  put('62a', 457, 537, 111, subscriber.group)
  if (claim.authorization) put('63a', 44, 580, 194, claim.authorization)

  put('66', 43, 623, 5, '0')
  claim.diagnoses.forEach((code, index) => {
    const locator = index ? '67' + String.fromCharCode(64 + index) : '67'
    put(locator, 51 + 51.56 * (index % 9), index < 9 ? 612 : 623, 41, code.replace('.', ''))
  })
  put('76-npi', 426, 645, 57, facts.attending.npi)
  put('76-last', 384, 655, 94, facts.attending.last)
  put('76-first', 502, 655, 66, facts.attending.first)
  if (claim.referring && claim.referring.npi !== facts.attending.npi) {
    put('78-npi', 412, 688, 72, claim.referring.npi)
    put('78-qualifier', 488, 688, 12, 'DN')
    put('78-last', 384, 698, 94, claim.referring.last)
    put('78-first', 502, 698, 66, claim.referring.first)
  }
  const handEntryList = handEntry.length ? `<p>These claim values exceed the space on the form. Review and enter them by hand before filing.</p><ul>${handEntry.join('')}</ul>` : ''
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>UB-04 · ${h(claimId)}</title>
<style>@page{size:letter;margin:0}body{margin:0}.instructions{font:16px system-ui;padding:20px;max-width:44rem}.sheet{position:relative;width:612pt;height:792pt;font:7.5pt/10pt "Courier New",monospace}.sheet span{position:absolute;white-space:nowrap;overflow:hidden}@media print{.instructions{display:none}}</style></head>
<body><div class="instructions"><h1>UB-04 (CMS-1450)</h1><p>Use your browser’s Print command. Choose US Letter and 100% scale, and turn off headers and footers. Check alignment on plain paper before printing on an approved preprinted UB-04 form.</p><p>Before filing, complete the revenue descriptions, paper health plan ID, release and assignment indicators, and any other fields your payer requires. Printing does not record a submission.</p>${handEntryList}</div><div class="sheet">${fields.join('')}</div></body></html>`
}

export async function ub04Download(db: D1Database, initial: Actor, claimId: string) {
  const who = await insuranceActor(db, initial, true)
  insist(who.role === 'owner' || biller(who), 'UB04_requires_biller_or_owner', 403)
  const row = await claimFor(db, who, claimId)
  const claim = JSON.parse(row.snapshot) as ClaimSnapshot
  const facts = claim.institutional
  insist(facts, 'institutional_claim_not_found', 404)
  insist(ub04Reviewed(row.status), 'review_the_institutional_claim_before_printing', 409)

  // Unbatched claims need a current review. Batched claims reprint the frozen original.
  const unbatched = row.status === 'ready'
  if (unbatched) {
    const fresh = await refreshClaimFacts(db, who, row)
    insist(JSON.stringify(fresh) === JSON.stringify(claim), 'Claim details changed. Select Check the claim again in the patient file before printing.', 409)
  }
  const body = overlay(claim, facts, row.id, row.created_at)
  await commit(db, who, [
    payerAuthority(db, who), clientGuard(db, who, row.client_id),
    ...(unbatched ? claimFactGuards(db, row, claim) : []),
    guard(db, 'EXISTS(SELECT 1 FROM bm_claims WHERE id=? AND version=?)', row.id, row.version),
    audit(db, who, 'insurance.ub04_opened', row.client_id, row.id),
  ])
  return body
}
