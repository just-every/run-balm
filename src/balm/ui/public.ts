import { cardEntryPanel } from './card-entry'
import { coverageFields, publicEstimateNotice } from './estimates'
import { localTime } from '../domain/invoices'
import { h, hidden, money, usDate } from './shared'
import { frequency } from './plans'
import { zoneLabel } from './time-zone'
import { intakePatientEnhancement, patientSignature, patientQuestionLabel } from './intake-patient'
import { publicLanguageLinks, publicText } from './public-language'
import type { PatientLanguage } from '../patient-language'
import { customization } from '../customization'

const option = (value: unknown, label: unknown, current: unknown) => `<option value="${h(value)}" ${value === current ? 'selected' : ''}>${h(label)}</option>`

export function bookPage(d: any) {
  const t = publicText(d.language), p = d.params ?? {}
  // Keep the selected visit when switching languages. The link contains no patient fields.
  const selection = Object.fromEntries(['serviceId', 'practitionerId', 'roomId', 'from', 'start', 'booked', 'intake'].filter(key => p[key]).map(key => [key, p[key]]))
  const languageLinks = publicLanguageLinks('/book', selection, d.language)
  const lang: Record<string, string> = d.languageChoice ? { lang: d.languageChoice } : {}
  const bookPath = d.languageChoice ? '/book?lang=' + d.languageChoice : '/book'
  const contact = t('Please contact the clinic to make an appointment.', 'Comuníquese con la clínica para pedir una cita.')
  if (!d.clinic?.time_zone) return `${languageLinks}<h1>${t('Online booking is not open yet', 'Las citas en línea aún no están disponibles')}</h1><p>${t('The clinic is still setting up online booking.', 'La clínica todavía está configurando las citas en línea.')} ${contact}</p>`
  if (!d.clinic?.booking_open) return `${languageLinks}<h1>${t('Online booking is closed', 'Las citas en línea están cerradas')}</h1><p>${contact}</p>`
  if (!d.services.length || !d.practitioners.length) return `${languageLinks}<h1>${t('Online booking is not set up yet', 'Las citas en línea aún no están configuradas')}</h1><p>${t('The clinic has not published services and practitioners for online booking. Please contact the clinic.', 'La clínica aún no ha publicado los servicios y profesionales disponibles. Comuníquese con la clínica.')}</p>`
  if (p.booked === '1') return `${languageLinks}<h1>${t("You're booked.", 'Su cita está reservada.')}</h1><p>${p.intake === 'link_open' ? t('Please use your existing private intake link before your visit.', 'Antes de su visita, use el enlace privado que ya recibió para completar su formulario de admisión.') : t('Your current intake form is already on file. No new intake form is needed.', 'Su formulario de admisión ya está en su expediente.')}</p><p><a href="${bookPath}">${t('Book another appointment', 'Reservar otra cita')}</a></p>`

  const zone = d.slots?.timeZone ?? d.clinic.time_zone
  const locale = t('en-US', 'es-US')
  const visitTime = (start: string) => localTime(start, zone, locale)
  const chooser = `<section class="panel"><h2>${t('1. Choose a service and practitioner', '1. Elija un servicio y un profesional')}</h2><form method="get" action="/book">
    ${d.languageChoice ? hidden('lang', d.languageChoice) : ''}
    <label>${t('Service', 'Servicio')}<select name="serviceId" required><option value="">${t('Choose a service', 'Elija un servicio')}</option>${d.services.map((s: any) => option(s.id, `${s.name} · ${s.duration_minutes} min · ${money(s.price_cents)}`, p.serviceId)).join('')}</select></label>
    <label>${t('Practitioner', 'Profesional')}<select name="practitionerId" required><option value="">${t('Choose a practitioner', 'Elija un profesional')}</option>${d.practitioners.map((s: any) => option(s.id, s.profession ? `${s.name} (${s.profession})` : s.name, p.practitionerId)).join('')}</select></label>
    ${d.rooms?.length ? `<label>${t('Location / room', 'Ubicación o sala')}<select name="roomId"><option value="">${t('No location selected', 'Sin ubicación seleccionada')}</option>${d.rooms.map((r: any) => option(r.id, r.location + ' · ' + r.name, p.roomId)).join('')}</select></label>` : ''}
    <label>${t('From date', 'A partir del')}<input type="date" name="from" value="${h(p.from ?? '')}"></label><button type="submit">${t('Show available times', 'Mostrar horarios disponibles')}</button></form></section>`
  let times = ''
  if (d.slots && !d.retime) {
    const byDay = new Map<string, any[]>()
    for (const slot of d.slots.slots) byDay.set(slot.hostDate, [...(byDay.get(slot.hostDate) ?? []), slot])
    const link = (from: string, start?: string) => '/book?' + new URLSearchParams({ ...lang, serviceId: p.serviceId, practitionerId: p.practitionerId, roomId: p.roomId ?? '', from, ...(start ? { start } : {}) })
    const dateFormat = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })
    const timeFormat = new Intl.DateTimeFormat(locale, { timeZone: zone, hour: 'numeric', minute: '2-digit' })
    times = `<section class="panel"><h2>${t('2. Choose a time', '2. Elija un horario')}</h2><p>${t('Times are in the appointment location’s time zone:', 'Los horarios corresponden a la zona horaria del lugar de la cita:')} ${h(d.language === 'es' ? zone : zoneLabel(zone))}.</p>${byDay.size ? [...byDay].map(([day, slots]) => `<h3>${h(dateFormat.format(new Date(day + 'T00:00:00Z')))}</h3><div class="slots">${slots.map(s => `<a class="slot${s.startAt === p.start ? ' chosen' : ''}" href="${h(link(d.slots.from, s.startAt))}#details">${h(timeFormat.format(new Date(s.startAt)))}</a>`).join('')}</div>`).join('') : `<p class="empty">${t('No times are available this week.', 'No hay horarios disponibles esta semana.')}</p>`}
      <p><a href="${h(link(d.slots.next))}">${t('Show the next week', 'Mostrar la semana siguiente')}</a></p></section>`
  }
  // After a refusal the patient's typed details come back filled in; a taken time is swapped for a list of open times.
  const typed = d.typed ?? {}, value = (name: string) => h(typed[name] ?? '')
  const retime = d.retime && d.slots
  const timeChoice = retime ? (d.slots.slots.length
    ? `<label>${t('Time', 'Horario')}<select name="start" required><option value="">${t('Choose another time', 'Elija otro horario')}</option>${d.slots.slots.map((s: any) => option(s.startAt, visitTime(s.startAt), '')).join('')}</select></label>`
    : `<p class="empty">${t('No other times are open this week. Choose another week above; your details stay here.', 'No hay otros horarios disponibles esta semana. Elija otra semana arriba. Sus datos permanecen aquí.')}</p>`)
    : hidden('start', p.start)
  const hasStart = p.start && Number.isFinite(Date.parse(p.start))
  const service = d.slots?.service
  const heading = `<p>${t('Booking', 'Reserva de')} <strong>${h(service?.name)}</strong> ${t('with', 'con')} <strong>${h(d.slots?.practitioner.name)}</strong>${!retime && hasStart ? ` ${t('on', 'el')} <strong>${h(visitTime(p.start))}</strong>` : ''}.</p>`
  const fullPayment = service?.prepay_mode === 'full'
  const amount = fullPayment ? service?.price_cents : service?.deposit_cents
  const prepayment = service && service.prepay_mode !== 'none'
    ? hidden('serviceVersion', service.version) + hidden('confirmedAmountCents', amount) + `<label class="check"><input type="checkbox" name="confirmPayment" value="on"><span>${t(
      `If I choose cash payment, I confirm a ${fullPayment ? 'full prepayment' : 'deposit'} of ${money(amount)} toward the ${money(service.price_cents)} visit. My appointment is confirmed only after payment.`,
      `Si elijo pagar por mi cuenta, confirmo ${fullPayment ? 'un pago anticipado completo' : 'un depósito'} de ${money(amount)} para la visita de ${money(service.price_cents)}. Mi cita se confirma después del pago.`
    )}</span></label>` : ''
  const details = (hasStart || retime) && d.slots ? `<section class="panel" id="details"><h2>${t('3. Your details', '3. Sus datos')}</h2>${heading}
    <form method="post" action="${bookPath}#details" target="_top">${hidden('roomId', p.roomId ?? '')}${hidden('serviceId', p.serviceId)}${hidden('practitionerId', p.practitionerId)}${timeChoice}
    <div class="pair"><label>${t('First name', 'Nombre')}<input name="firstName" required maxlength="80" autocomplete="given-name" value="${value('firstName')}"></label><label>${t('Last name', 'Apellido')}<input name="lastName" required maxlength="80" autocomplete="family-name" value="${value('lastName')}"></label></div>
    <div class="pair"><label>${t('Date of birth', 'Fecha de nacimiento')}<input type="date" name="dateOfBirth" required autocomplete="bday" value="${value('dateOfBirth')}"></label><label>${t('Mobile (optional)', 'Celular (opcional)')}<input name="phone" type="tel" placeholder="+1 (312) 555-0100" maxlength="40" autocomplete="tel" value="${value('phone')}"></label></div>
    <label>${t('Email', 'Correo electrónico')}<input type="email" name="email" required maxlength="254" autocomplete="email" value="${value('email')}"></label>
    ${coverageFields(typed, d.language)}
    ${prepayment}
    <label class="trap" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>
    <label class="check"><input type="checkbox" name="privacy" value="on" required${typed.privacy === 'on' ? ' checked' : ''}><span>${t(
      `I agree that ${h(d.clinic.clinic_name)} keeps my details and health information in its own clinic records to provide my care.`,
      `Acepto que ${h(d.clinic.clinic_name)} guarde mis datos personales y de salud en su expediente clínico para brindarme atención.`
    )}</span></label>
    <button type="submit">${t('Book this appointment', 'Reservar esta cita')}</button></form><p class="help">${t('Next you will get a private link to your intake form.', 'A continuación recibirá un enlace privado a su formulario de admisión.')}</p></section>` : ''
  const copy = d.language === 'es' ? null : customization.publicBooking
  return `${languageLinks}${publicEstimateNotice(d.language)}<h1>${copy ? h(copy.heading) : t('Book an appointment', 'Reservar una cita')}</h1><p>${copy ? h(copy.introduction) + ' Use the same name, date of birth and email to continue your existing patient file. New clients complete intake before their first visit.' : t(
    'New and returning clients can book online. Use the same name, date of birth and email to continue your existing patient file. New clients complete intake before their first visit.',
    'Los pacientes nuevos y los que ya tienen expediente pueden reservar en línea. Use el mismo nombre, fecha de nacimiento y correo electrónico para seguir usando su expediente. Los pacientes nuevos completan el formulario de admisión antes de su primera visita.'
  )}</p>${chooser}${times}${details}`
}

function question(q: any, language: PatientLanguage) {
  const t = publicText(language)
  const name = 'q_' + q.id, req = q.required ? ' required' : ''
  const label = h(patientQuestionLabel(q, language)) + (q.required ? '' : ` <span class="help">${t('(optional)', '(opcional)')}</span>`)
  if (q.type === 'number') return `<label>${label}<input name="${h(name)}" type="number" min="${q.min}" max="${q.max}" step="1"${req}><span class="help">${t('Whole number', 'Número entero entre')} ${q.min}–${q.max} ${t('from the questionnaire supplied by your clinic.', 'según el cuestionario de la clínica.')}</span></label>`
  if (q.type === 'yes') return `<label class="check"><input type="checkbox" name="${h(name)}" value="yes"${req}><span>${label}</span></label>`
  if (q.type === 'long') return `<label>${label}<textarea name="${h(name)}" maxlength="5000"${req}></textarea></label>`
  return `<label>${label}<input name="${h(name)}" type="${q.type === 'date' ? 'date' : 'text'}" maxlength="300"${req}></label>`
}

export function intakePage(d: any) {
  const { appointment: a, language, path, params } = d
  const t = publicText(language), locale = t('en-US', 'es-US')
  const links = publicLanguageLinks(path, params, language)
  const when = h(localTime(a.start_at, a.time_zone, locale))
  const service = h(a.service_name), practitioner = h(a.practitioner_name)
  const visit = t(`${service} with ${practitioner} on ${when}`, `${service} con ${practitioner} el ${when}`)
  const booked = d.booked ? `<div class="notice" role="status"><strong>${t("You're booked.", 'Su cita está reservada.')}</strong> ${visit}. ${d.mail === 'sent' ? t('We emailed you this private link.', 'Le enviamos este enlace privado por correo electrónico.') : t('Keep this page’s address: it is your private link to the form.', 'Guarde la dirección de esta página. Es su enlace privado al formulario.')}</div>` : ''
  const lang: Record<string, string> = d.languageChoice ? { lang: d.languageChoice } : {}
  const query = new URLSearchParams({ ...params, ...lang })
  const action = query.size ? path + '?' + query : path
  const paymentCard = cardEntryPanel(d.cardEntry, '?' + new URLSearchParams({ do: 'card', ...lang }), false, language)
  if (d.submittedAt) return `${links}${paymentCard}${booked}<h1>${t('Thank you', 'Gracias')}, ${h(a.first_name)}</h1><p>${t(
    `${h(a.clinic_name)} received your intake form on ${h(localTime(d.submittedAt, a.time_zone, locale))}. Your practitioner will read it before your visit.`,
    `${h(a.clinic_name)} recibió su formulario de admisión el ${h(localTime(d.submittedAt, a.time_zone, locale))}. Su profesional lo leerá antes de su visita.`
  )}</p><p>${t('Appointment:', 'Cita:')} ${visit}.</p>`
  const title = d.form.id === 'intake-v1' ? t(d.form.title, 'Admisión de pacientes nuevos') : d.form.title
  return `${links}${booked}<h1>${t('Intake form', 'Formulario de admisión')}</h1><p>${t(
    `Hello ${h(a.first_name)}. Please complete this before your ${service} appointment with ${practitioner} on ${when}. Only your treating practitioner and the clinic owner can read your answers.`,
    `Hola, ${h(a.first_name)}. Complete el formulario antes de su cita de ${visit}. Solo el profesional que le atiende y el titular de la clínica pueden leer sus respuestas.`
  )}</p>
    <section class="panel"><h2>${h(title)}</h2><form method="post" enctype="multipart/form-data" action="${h(action)}">${hidden('formId', d.form.id)}${d.form.questions.map((q: any) => question(q, language)).join('')}${intakePatientEnhancement(d)}<button type="submit">${t('Send my intake form', 'Enviar mi formulario de admisión')}</button></form></section>${paymentCard}`
}

export function offerPage(d: any) {
  const o = d.offer, when = localTime(o.start_at, o.time_zone), what = `${h(o.service)} with ${h(o.practitioner)} on ${h(when)}`
  if (d.state === 'yours') return `<h1>You're booked, ${h(o.first_name)}</h1><p>${what}.</p><p>${o.intake_on_file ? 'Your intake form is already on file. No new form is needed.' : o.intake_requested ? 'Please complete your intake form using your private intake link before the visit.' : 'You already have an open intake link. Please complete that form before the visit.'}</p>`
  if (d.state === 'taken') return `<h1>This time has been taken</h1><p>Sorry, ${h(o.first_name)}: someone else on the waitlist accepted ${what} first. You are still on ${h(o.clinic_name)}'s waitlist, and we will email you when another time opens up.</p>`
  if (d.state === 'expired') return `<h1>Your hold has expired</h1><p>${what} is no longer held for you. The next matching patient gets a turn. You stay on the waitlist.</p>`
  if (d.state === 'past') return `<h1>This offer has closed</h1><p>${what} is too close to book from the waitlist now. You are still on the waitlist.</p>`
  return `<h1>A time opened up</h1><p>Hello ${h(o.first_name)}. ${h(o.clinic_name)} has a time for you: <strong>${what}</strong>.</p><p>${o.ordered ? 'This is your turn to accept. After your hold expires, the next matching patient gets a turn.' : 'It was offered to everyone waiting for it, and the first person to accept gets it.'}</p>
    ${o.expires_at ? `<p>Held for you until ${h(localTime(o.expires_at, o.time_zone))}.</p>` : ''}<form method="post" action=""><button type="submit">Book this time</button></form>`
}

/** Balm on this computer: a sign-in or invitation link opens only in a browser that already opened Balm with rer's link. */
export const localLinkPage = () => `<h1>Open this link in a browser that already has Balm open</h1><p>This copy of Balm runs on this computer only. To keep other programs out, a sign-in or invitation link works only in a browser that first opened Balm with the link <code>rer dev</code> prints. The link itself is fine.</p>
  <h2>To sign in as the invited person</h2><ol class="steps"><li>In the Balm folder, run <code>rer dev --as person@example.com</code>, with the email the invitation went to in place of person@example.com.</li><li>Open the <code>RER_OPEN</code> link it prints, in this browser. Balm opens signed in as that person.</li></ol>
  <p>To use this invitation link instead, open the owner’s <code>RER_OPEN</code> link in this browser once, sign out, then open the invitation link again. Once Balm is hosted, invitation emails open in any browser.</p>`

/** A signed-in person Balm refuses outright, such as staff the owner set inactive. */
export const refusedPage = (d: any) => `<h1>You can’t open Balm right now</h1><p>${h(d.reason)}</p>`
export const missingPage = (language: PatientLanguage) => publicText(language)(
  '<h1>This link is not available</h1><p>The link may be mistyped, or the appointment was canceled. Please contact the clinic.</p>',
  '<h1>Este enlace no está disponible</h1><p>Es posible que el enlace sea incorrecto o que se haya cancelado la cita. Comuníquese con la clínica.</p>',
)

/** The referring physician's page: read the plan of care and sign it, no account needed. */
export function planPage(d: any) {
  if (d.scanFiled) return '<h1>Plan of care signed</h1><p>The clinic has the certification. You can close this page.</p>'
  if (d.status === 'certified') return `<h1>Plan of care signed</h1><p>Thank you, ${h(d.certifierName)}. You signed this plan of care on ${h(usDate(d.certifiedAt, d.timeZone))}. The clinic has your certification; you can close this page.</p>`
  const c = d.content
  return `<h1>Plan of care to sign</h1><p>${h(c.clinic.name)} asks you, ${h(d.physicianName)}, to review and certify this therapy plan of care.</p>
    <section class="panel"><h2>${h(c.patient.name)}</h2><p>${c.patient.dateOfBirth ? `Date of birth ${h(usDate(c.patient.dateOfBirth, d.timeZone))}<br>` : ''}${h(c.clinic.name)}${c.clinic.address ? ` · ${h(c.clinic.address)}` : ''}</p>
    <dl class="answers"><dt>Diagnoses</dt><dd>${h(c.diagnoses)}</dd><dt>Short-term goals</dt><dd>${h(c.shortTermGoals)}</dd><dt>Long-term goals</dt><dd>${h(c.longTermGoals)}</dd>
    <dt>Frequency and duration</dt><dd>${h(frequency(c))}, starting ${h(usDate(c.startDate, d.timeZone))}</dd><dt>Certification period</dt><dd>${h(usDate(c.startDate, d.timeZone))} to ${h(usDate(c.certifiedThrough, d.timeZone))}</dd><dt>Planned interventions</dt><dd>${h(c.interventions)}</dd></dl>
    <p>Signed by the treating therapist <strong>${h(c.therapist.name)}, ${h(c.therapist.credentials)}</strong>.</p></section>
    <section class="panel"><h2>Sign</h2><form method="post" action=""><div class="pair"><label>Your full name<input name="name" required maxlength="160" autocomplete="name"></label><label>Credentials<input name="credentials" required maxlength="40" placeholder="MD, DO, NP or PA-C"></label></div>
    <label>NPI (optional)<input name="npi" inputmode="numeric" pattern="[0-9]{10}" maxlength="10"></label>
    <label class="check"><input type="checkbox" name="attest" value="on" required><span>I certify that these services are needed and are furnished under this plan of care while the patient is under my care.</span></label>
    <button type="submit">Sign plan of care</button></form><p class="help">Your name, credentials and the time are recorded on the patient's chart. To ask for changes, contact the clinic instead of signing.</p></section>`
}

export function consentPage(d: any) {
  return `<h1>${d.policies.length ? 'Documents to review' : 'Your documents are up to date'}</h1><p>Hello ${h(d.appointment.first_name)}. ${h(d.appointment.clinic_name)} ${d.policies.length ? 'asks you to review only the new or updated documents below.' : 'has your decisions. Thank you.'}</p>`
    + (d.policies.length ? `<section class="panel"><form method="post">${patientSignature(d.policies)}<button type="submit">Sign accepted documents</button></form></section>` : '')
}
