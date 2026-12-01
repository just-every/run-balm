import { measure182 } from '../reports/measure-182'
import { type mipsReport } from '../reports/mips'
import { h, panel } from './shared'

const rate = (value: number | null) => value === null ? '—' : h(value) + '%'

export function qualityPage(report: Awaited<ReturnType<typeof mipsReport>>, owner: boolean) {
  const downloadLabel = report.yearToDate ? 'Download year-to-date JSON' : 'Download JSON'
  const table = report.rows.length ? `<div class="table"><table><thead><tr>
    <th scope="col">Clinician</th><th scope="col">Eligible visits</th><th scope="col">Met</th><th scope="col">Not met</th>
    <th scope="col">Exceptions</th><th scope="col">Unreported</th><th scope="col">Performance rate</th>
    <th scope="col">Data completeness</th>${owner ? '<th scope="col">QPP export</th>' : ''}</tr></thead>
    <tbody>${report.rows.map(r => `<tr><th scope="row">${h(r.practitioner)}</th>
      <td>${h(r.eligiblePopulation)}</td><td>${h(r.performanceMet)}</td><td>${h(r.performanceNotMet)}</td>
      <td>${h(r.eligiblePopulationException)}</td><td>${h(r.unreported)}</td><td>${rate(r.rate)}</td><td>${rate(r.completeness)}</td>
      ${owner ? `<td>${!report.tinReady || !r.npiReady ? 'Add the clinic TIN and clinician NPI in Clinic' :
        `<a href="/api/balm/reports/mips/qpp.json?year=${measure182.year}&amp;practitionerId=${encodeURIComponent(r.practitionerId)}" download aria-label="${downloadLabel} for ${h(r.practitioner)}">${downloadLabel}</a>`}</td>` : ''}
    </tr>`).join('')}</tbody></table></div>` : '<p>No eligible signed visits recorded for this period.</p>'
  return `<h1>MIPS quality</h1>` + panel(`${measure182.year} Measure ${measure182.id} · ${measure182.title}`,
    `<p>${report.through < measure182.start ? 'The performance year has not started.' : `Signed visits through <time datetime="${h(report.through)}">${h(report.through)}</time>.`}</p>`
    + table + (owner && report.yearToDate && report.rows.length ? '<p class="help">The JSON covers the year to date. CMS quality reporting uses the full calendar year.</p>' : '')
    + `<p class="help">Each visit counts once per clinician, using the first qualifying signature. Records signed before this feature was added are outside this report. Performance rate uses visits marked met or not met. Data completeness also counts documented exceptions.</p>
    <p><a href="${h(measure182.specification)}">CMS measure specification</a></p>`, 'full')
}
