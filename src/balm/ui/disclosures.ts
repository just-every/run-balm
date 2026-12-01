import { hostDateAt } from '../availability/timezone'
import { empty, entry, field, form, h, hidden, owner, panel, stamp, textarea } from './shared'

export const disclosureAnchor = (id: string) => `disclosure-${id}`

function disclosureFields(s: any, d?: any) {
  const required = d ? '' : 'required'
  return field('recipient', 'Recipient name and contact details', d?.recipient, 'text', 'required maxlength="300"')
    + textarea('records', 'Records released', d?.records, 'required maxlength="2000"')
    + '<p class="help">Enter a purpose, a legal basis, or both.</p>'
    + textarea('purpose', 'Purpose of release', d?.purpose, 'maxlength="1000"')
    + textarea('basis', 'Authority or basis for release', d?.basis, 'maxlength="1000"')
    + `<p class="help">Actual release date and time in ${h(s.settings.time_zone)}.${d ? ' Leave both blank to keep the original release date and time.' : ''}</p>`
    + `<div class="pair">${field('releasedDate', 'Release date', '', 'date', required)}${field('releasedTime', 'Release time', '', 'time', required)}</div>`
}

/** Records completed external releases; no email or fax is sent by this form. */
export function disclosuresPanel(s: any, f: any, path: string) {
  if (!owner(s)) return ''
  const disclosures = f.disclosures ?? [], corrections = new Map<string, any[]>()
  for (const d of disclosures) {
    if (!d.corrects_id) continue
    const linked = corrections.get(d.corrects_id)
    if (linked) linked.push(d)
    else corrections.set(d.corrects_id, [d])
  }
  const records = disclosures.map((d: any) => {
    const links = d.corrects_id ? `<p><a href="#${h(disclosureAnchor(d.corrects_id))}">View original disclosure</a></p>`
      : (corrections.get(d.id) ?? []).map(c => `<p><a href="#${h(disclosureAnchor(c.id))}">View correction recorded ${stamp(s, c.recorded_at)}</a></p>`).join('')
    const correctionForm = d.corrects_id ? '' : `<details><summary>Correct this disclosure</summary><p>Save corrected details as a new entry. The original stays in the chart.</p>${form('disclosure.correct', path,
      hidden('clientId', f.client.id) + hidden('correctsId', d.id) + disclosureFields(s, d), 'Record correction')}</details>`
    return entry(d.corrects_id ? `Correction: ${d.recipient}` : d.recipient,
      `<p>Released ${stamp(s, d.released_at)}</p><p><strong>Records:</strong> ${h(d.records)}</p>`
      + (d.purpose ? `<p><strong>Purpose:</strong> ${h(d.purpose)}</p>` : '')
      + (d.basis ? `<p><strong>Authority or basis:</strong> ${h(d.basis)}</p>` : '')
      + `<p class="help">Recorded ${stamp(s, d.recorded_at)} by ${h(d.recorded_by)}.</p>`
      + links + correctionForm, disclosureAnchor(d.id))
  }).join('')
  const date = hostDateAt(new Date(), s.settings.time_zone), endpoint = `/api/balm/clients/${encodeURIComponent(f.client.id)}`
  const report = (suffix: string, label: string) => `<form method="get" action="${h(endpoint + suffix)}">`
    + `<div class="pair">${field('from', 'From', '1900-01-01', 'date', 'required')}${field('to', 'Through', date, 'date', 'required')}</div>`
    + hidden('format', 'csv') + `<button type="submit" class="secondary">${h(label)}</button></form>`
  return panel('Record disclosures', '<p>Record a release of records already completed outside Balm. This form does not send records. Corrections appear as separate entries.</p>'
    + `<details><summary>Record a completed disclosure</summary>${form('disclosure.record', path,
      hidden('clientId', f.client.id) + disclosureFields(s), 'Record completed disclosure')}</details>`
    + (records || empty('No external releases recorded.'))
    + `<details><summary>Patient reports</summary><p>Dates include the whole day in ${h(s.settings.time_zone)}. The access report lists individual recorded reads and downloads, together with recorded disclosures.</p>`
    + report('/disclosures', 'Download disclosure accounting') + report('/access-report', 'Download access report') + '</details>', 'full')
}
