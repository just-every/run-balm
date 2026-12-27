import assert from 'node:assert/strict'
import {clinic,bookOnline} from './clinic.mjs'
import {portalLogin} from './portal-billing.mjs'
import {viewportProof} from './viewport-proof.mjs'

const plus=(date,n)=>new Date(Date.parse(date+'T12:00:00Z')+n*86400000).toISOString().slice(0,10)
const local=(at,zone)=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(new Date(at))
const starts=page=>[...page.text.matchAll(/start=([0-9T%A-Z.-]+Z)/g)].map(m=>decodeURIComponent(m[1]))

// Exercise the slot engine and both calendar displays without submitting a booking.
export async function roomAvailabilityJourney() {
  const { build } = await import('esbuild')
  const { outputFiles } = await build({
    stdin: { resolveDir: process.cwd(), contents: `
      export { onlineRules } from './src/balm/domain/booking'
      export { listAvailableSlots } from './src/balm/availability/engine'
      export { bookPage } from './src/balm/ui/public'
      export { calendarGrid } from './src/balm/ui/calendar'
      export { calendarAgenda } from './src/balm/ui/agenda'
      export { schedule } from './src/balm/ui/schedule'
      export { daySheetCsv } from './src/balm/ui/day-sheet'
    ` }, bundle: true, write: false, format: 'esm', platform: 'node',
  })
  const { onlineRules, listAvailableSlots, bookPage, calendarGrid, calendarAgenda, schedule, daySheetCsv } =
    await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'))
  const date = '2030-01-07', at = time => `${date}T${time}:00.000Z`
  const room = { id: 'room', name: 'Room A', location: 'Demo' }, practitioner = { id: 'column', name: 'Calendar' }
  const service = { id: 'slot', name: 'Slot A', duration_minutes: 45 }
  const visitor = (start, calendarBusy = []) => {
    const slots = listAvailableSlots({
      now: new Date(at('06:00')), fromHostDate: date, days: 7, hostTimeZone: 'UTC',
      recurringWindows: [{ weekday: 1, startMinute: 540, endMinute: 720 }], overrides: [], internalClaims: [], calendarBusy,
      constraints: { ...onlineRules, durationMinutes: service.duration_minutes },
    })
    return { text: bookPage({
      clinic: { time_zone: 'UTC', booking_open: 1 }, rooms: [room], services: [service], practitioners: [practitioner],
      params: { serviceId: service.id, practitionerId: practitioner.id, roomId: room.id, from: date, start },
      slots: { slots, practitioner, service, timeZone: 'UTC', from: date, next: plus(date, 7) },
    }) }
  }
  // Older times can omit the fractional seconds. The adjacent start is still exactly 10:30.
  const original = { startAt: at('09:45'), endAt: `${date}T10:30:00Z` }
  const moved = { startAt: at('10:30'), endAt: at('11:15') }
  const first = visitor(original.startAt), second = visitor(original.startAt)
  assert.equal(starts(first).length, 10)
  for (const page of [first, second]) assert.match(page.text, /class="slot chosen"/)
  const stale = visitor(original.startAt, [original])
  assert.match(stale.text, /no longer available/)
  assert.doesNotMatch(stale.text, /class="slot chosen"|id="details"/)
  assert.deepEqual(starts(stale), ['09:00', '10:30', '10:45', '11:00', '11:15'].map(at))
  const reopened = visitor(original.startAt, [moved])
  assert.match(reopened.text, /class="slot chosen"/)
  assert.deepEqual(starts(reopened), ['09:00', '09:15', '09:30', '09:45', '11:15'].map(at))
  const released = visitor(moved.startAt)
  assert.match(released.text, /class="slot chosen"/)
  assert.deepEqual(starts(released), starts(first))

  const display = { actor: { role: 'owner' } }

  // Read each printed endpoint back as a 24-hour diary entry, independently of Balm's clock.
  const agendaClocks = html => [...html.matchAll(/class="t-(?:from|to)">([^<]+)/g)].map(([, text]) => {
    const clock = /^[^\d]*(1[0-2]|[1-9]):([0-5]\d)\s+(AM|PM)$/.exec(text)
    assert.ok(clock, 'an agenda endpoint must identify its half of the day')
    const hour = Number(clock[1]) % 12 + (clock[3] === 'PM' ? 12 : 0)
    return String(hour).padStart(2, '0') + ':' + clock[2]
  })

  for (const [slot, status, occupied] of [
    [original, 'booked', ['09:45', '10:00', '10:15']],
    [moved, 'booked', ['10:30', '10:45', '11:00']],
    [moved, 'cancelled', []],
  ]) {
    const calendar = { date, zone: 'UTC', by: 'room', view: 'day', columns: [{ subject: room.id, date, label: room.name }],
      appointments: [{ id: 'A', room_id: room.id, start_at: slot.startAt, end_at: slot.endAt, status, service: service.name }] }
    const grid = calendarGrid(display, calendar), agenda = calendarAgenda(display, calendar)
    const times = [...grid.matchAll(/class="t-from">([^<]+)/g)].map(m => m[1])
    assert.deepEqual(times, occupied.length ? [occupied[0].replace(/^0/, '')] : [])
    assert.deepEqual(agendaClocks(agenda), occupied.length ? [occupied[0], local(slot.endAt, calendar.zone)] : [])
    const cells = [...grid.matchAll(/data-time="([^"]+)"([^>]*)>/g)]
    assert.ok(cells.some(m => m[1] === '11:15' && m[2].includes('data-book=')))
    assert.deepEqual(cells.filter(m => !m[2].includes('data-book=')).map(m => m[1]), occupied)
  }

  // The evening block is already on the next UTC date. Both belong on Monday in Chicago.
  const diary = ['07:20', '07:55', '19:20', '19:55']
  const column = { subject: room.id, date, label: room.name }
  const week = Array.from({ length: 7 }, (_, i) => ({ ...column, date: plus(date, i - 1) }))
  const block = { room_id: room.id, status: 'booked', service: service.name }
  const appointments = [
    { ...block, id: 'A', start_at: at('13:20'), end_at: at('13:55') },
    { ...block, id: 'B', start_at: '2030-01-08T01:20:00Z', end_at: '2030-01-08T01:55:00Z' },
  ]
  for (const [view, columns] of [['day', [column]], ['week', week]]) {
    const agenda = calendarAgenda(display, { date, zone: 'America/Chicago', by: 'room', subject: room.id, view, columns, appointments })
    assert.deepEqual(agendaClocks(agenda), diary)
  }

  // Saturday night in the Denver paper diary crosses both the month and the schedule week.
  const sunday = '2030-09-01', tide = { id: 'tide', name: 'Tide' }, other = { id: 'other', name: 'Tide' }
  const marbling = { ...block, room_id: tide.id, room: tide.name, id: 'marble', client: 'Indigo paper', service: 'Marbling',
    start_at: '2030-09-01T05:35:00Z', end_at: '2030-09-01T06:35:00Z' }
  const folding = { ...marbling, id: 'fold', client: 'Paper fan', service: 'Folding', start_at: '2030-09-01T06:50:00Z', end_at: '2030-09-01T07:20:00Z' }
  const simultaneous = { ...marbling, room_id: other.id, id: 'second' }
  const roomCalendar = (date, appointments, view = 'day', zone = 'America/Denver') => {
    const dates = Array.from({ length: view === 'day' ? 1 : 7 }, (_, i) => plus(date, i))
    return { date, dates, view, zone, by: 'room', subject: tide.id, subjects: [tide, other], appointments,
      columns: dates.map(date => ({ date, subject: tide.id, label: tide.name })) }
  }
  const destinations = html => [...html.matchAll(/href="([^"]+#visit)"/g)].map(([, link]) =>
    new URL(link.replaceAll('&amp;', '&'), 'https://example.invalid').searchParams.get('appt'))
  const list = c => schedule({ ...display, settings: { clinic_name: 'Paper' }, calendar: c }).split('class="panel day-list full"').at(-1)
  const instants = html => [...html.matchAll(/<time datetime="([^"]+)"/g)].map(([, at]) => Date.parse(at))
  const originalTimes = [marbling.start_at, marbling.end_at].map(Date.parse)
  const saturday = roomCalendar(plus(sunday, -1), [marbling])
  assert.deepEqual(instants(calendarAgenda(display, saturday)), originalTimes)
  for (const view of ['day', 'week']) {
    const c = roomCalendar(sunday, [marbling, simultaneous, folding], view)
    const agenda = calendarAgenda(display, c)
    for (const html of [agenda, calendarGrid(display, c), list(c)]) {
      assert.deepEqual(destinations(html), [marbling.id, folding.id])
      assert.deepEqual(instants(html).slice(0, 2), originalTimes)
    }
    assert.deepEqual(agendaClocks(agenda), ['23:35', '00:35', '00:50', '01:20'])
  }
  const midnight = { ...marbling, end_at: '2030-09-01T06:00:00Z' }
  const minute = { ...marbling, end_at: '2030-09-01T06:01:00.000Z' }
  for (const [entry, expected] of [[midnight, []], [minute, [minute.id]], [{ ...marbling, room_id: other.id }, []]]) {
    const c = roomCalendar(sunday, [entry])
    assert.deepEqual(destinations(calendarAgenda(display, c)), expected)
    assert.deepEqual(destinations(calendarGrid(display, c)), expected)
    assert.equal(daySheetCsv(c).trim().split('\r\n').length - 1, expected.length)
  }
  // Both dates are visible in this week. Each date has a card, but only one list entry.
  const paper = { ...marbling, start_at: '2030-09-01T17:50:00Z', end_at: '2030-09-01T18:50:00Z' }
  const weekInside = roomCalendar(sunday, [paper], 'week', 'Asia/Kathmandu')
  const bothDays = calendarAgenda(display, weekInside)
  assert.deepEqual(destinations(bothDays), [paper.id, paper.id])
  assert.deepEqual(agendaClocks(bothDays), ['23:35', '00:35', '23:35', '00:35'])
  assert.deepEqual(destinations(list(weekInside)), [paper.id])
}

export async function serviceAvailabilityJourney(h){
 await h.finishSetup()
 const {practitioners:[priya,sam]}=await clinic(h,['Priya','Sam'])
 await h.cmd('settings.save',{clinicName:'Synthetic Balm Clinic',timeZone:'America/Chicago',taxId:'12-3456789',address:'100 Main St, Austin TX 78701'})
 const hours=[0,1,2,3,4,5,6].map(weekday=>({weekday,start:'09:00',end:'17:00'}))
 for(const p of [priya,sam])await h.cmd('hours.save',{practitionerId:p.id,hours})
 const north=await h.cmd('location.save',{name:'North clinic',timeZone:'America/Chicago',hours:hours.map(w=>({...w,end:'12:00'}))})
 const south=await h.cmd('location.save',{name:'South clinic',timeZone:'America/Los_Angeles',hours:hours.map(w=>({...w,start:'13:00'}))})
 const nr=await h.cmd('room.save',{name:'North treatment room'}),sr=await h.cmd('room.save',{name:'South treatment room'})
 await h.cmd('room.location',{roomId:nr.id,locationId:north.id});await h.cmd('room.location',{roomId:sr.id,locationId:south.id})
 const evaluation=await h.cmd('service.save',{name:'Evaluation',durationMinutes:60,priceCents:15000,practitionerIds:[priya.id],locationIds:[north.id],cptDefaults:['97161'],beforeBuffer:15,afterBuffer:15})
 const follow=await h.cmd('service.save',{name:'Follow-up',durationMinutes:45,priceCents:9500,practitionerIds:[priya.id,sam.id],locationIds:[north.id,south.id],cptDefaults:['97110'],beforeBuffer:5,afterBuffer:10})
 const from=new Date(Date.now()+3*86400000).toISOString().slice(0,10),off=plus(from,1),override=plus(from,2),holiday=plus(from,3)
 const state=await h.state()
 assert.deepEqual(state.services.filter(s=>[evaluation.id,follow.id].includes(s.id)).map(s=>[s.duration_minutes,s.price_cents,JSON.parse(s.cpt_defaults)]),[[60,15000,['97161']],[45,9500,['97110']]])
 await h.cmd('schedule.exception',{locationId:north.id,date:off,mode:'closed',name:'Synthetic location day off'},priya.cookie,403)
 await h.cmd('schedule.exception',{locationId:north.id,date:off,mode:'closed',name:'Synthetic location day off'})
 await h.cmd('schedule.exception',{locationId:north.id,date:override,mode:'open',name:'Late opening',windows:[{start:'10:00',end:'11:00'}]})
 await h.cmd('schedule.exception',{practitionerId:sam.id,date:from,mode:'closed',name:'Synthetic practitioner leave'})
 await h.cmd('holiday.save',{date:holiday,name:'Synthetic clinic holiday'})
 const query=(serviceId,practitionerId,roomId,extra={})=>'/book?'+new URLSearchParams({serviceId,practitionerId,roomId,from,...extra})
 const get=async(serviceId,practitionerId,roomId)=>{const p=await h.send(query(serviceId,practitionerId,roomId));assert.equal(p.status,200);return starts(p)}
 const e=await get(evaluation.id,priya.id,nr.id),f=await get(follow.id,priya.id,nr.id),s=await get(follow.id,sam.id,sr.id)
 assert.ok(e.length&&f.length&&s.length)
 assert.deepEqual([...new Set(e.filter(t=>t.slice(0,10)===from).map(t=>local(t,'America/Chicago')))],['09:00','09:15','09:30','09:45','10:00','10:15','10:30','10:45','11:00'])
 assert.ok(e.every(t=>t.slice(0,10)!==off&&t.slice(0,10)!==holiday),'day off and clinic holiday are never offered')
 assert.deepEqual(e.filter(t=>t.slice(0,10)===override).map(t=>local(t,'America/Chicago')),['10:00'],'one-day replacement hours apply service duration')
 assert.ok(f.some(t=>t.slice(0,10)===from&&local(t,'America/Chicago')==='11:15'),'45-minute follow-up fits where the hour-long evaluation does not')
 assert.ok(s.every(t=>t.slice(0,10)!==from),'practitioner time off applies at another location')
 assert.ok(s.every(t=>local(t,'America/Los_Angeles')>='13:00'&&local(t,'America/Los_Angeles')<='16:15'),'location-local hours are enforced')
 assert.deepEqual(await get(evaluation.id,sam.id,nr.id),[])
 assert.deepEqual(await get(evaluation.id,priya.id,sr.id),[])
 assert.deepEqual(await get(evaluation.id,priya.id,''),[])
 const before=state.clients.length
 const malicious=await bookOnline(h,evaluation.id,sam.id,e[0],{roomId:nr.id,email:'synthetic-balm-1@patient.example'})
 assert.equal(malicious.status,409)
 assert.equal((await h.state()).clients.length,before,'a forged practitioner cannot create a patient or visit')
 const first=e.find(t=>t.slice(0,10)===from&&local(t,'America/Chicago')==='09:00')
 const booked=await bookOnline(h,evaluation.id,priya.id,first,{roomId:nr.id,firstName:'Synthetic',lastName:'Availability',email:'synthetic-balm-2@patient.example'})
 assert.equal(booked.status,303)
 const patient=(await h.state()).clients.find(c=>c.first_name==='Synthetic'&&c.last_name==='Availability')
 const visit=(await h.state()).appointments.find(a=>a.client_id===patient.id)
 assert.equal(visit.room_id,nr.id);assert.equal((Date.parse(visit.end_at)-Date.parse(visit.start_at))/60000,60)
 const next=await get(follow.id,priya.id,nr.id)
 for(const time of ['10:00','10:15'])assert.ok(!next.some(t=>t.slice(0,10)===from&&local(t,'America/Chicago')===time),'buffers from both adjacent services combine')
 assert.ok(next.some(t=>t.slice(0,10)===from&&local(t,'America/Chicago')==='10:30'))
 const staff={clientId:patient.id,serviceId:follow.id,practitionerId:priya.id,roomId:nr.id,date:from,time:'10:15'}
 await h.cmd('appointment.book',staff,h.owner,409)
 await h.cmd('appointment.move',{id:visit.id,date:off,time:'09:00'},h.owner,409)
 const preview=await h.cmd('series.preview',{...staff,firstDate:off,weekdays:[new Date(off+'T12:00Z').getUTCDay()],weeks:1,time:'09:00'})
 assert.equal(preview.occurrences[0].problem,'time_off_or_date_override')
 const portal=await portalLogin(h,'synthetic-balm-2@patient.example')
 const portalPage=await h.send('/portal/schedule?'+new URLSearchParams({serviceId:follow.id,practitionerId:priya.id,roomId:nr.id,from}),undefined,portal)
 assert.equal(portalPage.status,200);assert.ok(portalPage.text.includes('America/Chicago'));assert.ok(portalPage.text.includes('name="roomId"'))
 const refused=await h.form('/portal/action',{name:'appointment.book',...staff,start:new Date(Date.parse(first)+3600000).toISOString()},portal)
 assert.equal(refused.status,409)
 const safe=next.find(t=>t.slice(0,10)===from&&local(t,'America/Chicago')==='10:30')
 assert.equal((await h.form('/portal/action',{name:'appointment.book',serviceId:follow.id,practitionerId:priya.id,roomId:nr.id,start:safe},portal)).status,303)
 const movePage=await h.send('/portal/appointments/'+visit.id+'/move?'+new URLSearchParams({from:off,roomId:sr.id}),undefined,portal)
 assert.equal(movePage.status,200);assert.ok(!movePage.text.includes('value="'+first.slice(0,10)+'T'))
 const draft=await h.send('/app/clients/'+patient.id+'?compose='+visit.id,undefined,priya.cookie)
 assert.equal(draft.status,200);assert.match(draft.text,/<option value="97161" selected>/,'service CPT defaults prefill a reviewed draft, with no treatment recorded')
 const patientFile=(await h.send('/api/balm/clients/'+patient.id,undefined,priya.cookie)).value
 assert.equal(patientFile.notes.length,0)
 // Race two placements separated by less than the buffers, through the real command door.
 const raceDate=plus(from,5),race=await Promise.all(['09:00','09:45'].map(time=>h.send('/api/balm/command',{name:'appointment.book',input:{...staff,date:raceDate,time}},h.owner)))
 assert.deepEqual(race.map(r=>r.status).sort(),[200,409],'the same-batch guard prevents two padded visits racing')
 // Replacing a closed weekday with a one-day opening works, but a second scope's leave still wins.
 await h.cmd('hours.save',{practitionerId:priya.id,hours:[]})
 await h.cmd('schedule.exception',{practitionerId:priya.id,locationId:north.id,date:plus(from,6),mode:'open',name:'Extra clinic',windows:[{start:'10:00',end:'11:00'}]})
 const extra=await get(evaluation.id,priya.id,nr.id)
 assert.deepEqual(extra.map(t=>[t.slice(0,10),local(t,'America/Chicago')]),[[plus(from,6),'10:00']])
 await h.cmd('schedule.exception',{practitionerId:priya.id,date:plus(from,6),mode:'closed',name:'Personal leave'})
 assert.deepEqual(await get(evaluation.id,priya.id,nr.id),[])
 await h.cmd('schedule.exception',{practitionerId:priya.id,date:plus(from,6),mode:'remove'})
 await h.cmd('hours.save',{practitionerId:priya.id,hours})
 // A location day can cross the clinic's insurance date. Eligibility keeps clinic dates,
 // while the available week and booking confirmation keep the chosen location date.
 const night=await h.staff('NightTherapist','practitioner',{discipline:'pt'})
 await h.cmd('hours.save',{practitionerId:night.id,hours:[0,1,2,3,4,5,6].map(weekday=>({weekday,start:'00:00',end:'24:00'}))})
 const nightLocation=await h.cmd('location.save',{name:'Evening clinic',timeZone:'America/Los_Angeles',hours:hours.map(w=>({...w,start:'21:00',end:'24:00'}))})
 const nightRoom=await h.cmd('room.save',{name:'Evening treatment room'})
 await h.cmd('room.location',{roomId:nightRoom.id,locationId:nightLocation.id})
 const nightService=await h.cmd('service.save',{name:'Evening follow-up',durationMinutes:45,priceCents:9500,practitionerIds:[night.id],locationIds:[nightLocation.id],selfBookAuthRequired:true})
 const nightDate=plus(from,8),clinicNextDate=plus(nightDate,1)
 const payer=await h.cmd('insurance.payer.save',{name:'Synthetic date-boundary payer',payerId:'SYNTHETICNIGHT',unitMethod:'cms'})
 const policy=await h.cmd('insurance.policy.save',{clientId:patient.id,payerId:payer.id,memberId:'synthetic-balm-7',relationship:'18',patientSex:'F',address:'100 Main St',city:'Austin',state:'TX',postalCode:'78701',startsOn:from})
 await h.cmd('insurance.authorization.save',{policyId:policy.id,practitionerId:night.id,number:'synthetic-balm-8',startsOn:clinicNextDate,endsOn:plus(nightDate,10),visits:12})
 const nightQuery='/portal/schedule?'+new URLSearchParams({serviceId:nightService.id,practitionerId:night.id,roomId:nightRoom.id,from:nightDate})
 const nightPage=await h.send(nightQuery,undefined,portal)
 assert.equal(nightPage.status,200)
 const nightOptions=[...nightPage.text.matchAll(/<option value="(\d{4}-[^"]+Z)">/g)].map(m=>m[1])
 const dateAt=(at,zone)=>new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(at))
 const thatNight=nightOptions.filter(t=>dateAt(t,'America/Los_Angeles')===nightDate)
 assert.ok(thatNight.length,'an authorized late location-local time is offered')
 assert.ok(thatNight.every(t=>dateAt(t,'America/Chicago')>=clinicNextDate),'clinic-date authorization is rechecked across one location day')
 const late=thatNight.at(-1)
 assert.equal(dateAt(late,'America/Chicago'),clinicNextDate)
 assert.equal((await h.form('/portal/action',{name:'appointment.book',serviceId:nightService.id,practitionerId:night.id,roomId:nightRoom.id,start:late},portal)).status,303,'a location-local time is bookable even when its clinic date is tomorrow')
 const serviceForm='form[action*="name=service.save"]:has(input[name="id"][value="'+follow.id+'"])'
 const saveServiceInBrowser=async({page})=>{
  let form=page.locator(serviceForm)
  if(!await form.isVisible())await form.locator('..').locator('summary').click()
  for(const key of [priya.id,sam.id])await form.locator('input[name="practitionerIds_item"][value="'+key+'"]').check()
  for(const key of [north.id,south.id])await form.locator('input[name="locationIds_item"][value="'+key+'"]').check()
  await form.getByRole('button',{name:'Save service',exact:true}).click()
  await page.waitForLoadState('networkidle')
  const saved=(await h.state()).services.find(s=>s.id===follow.id)
  assert.deepEqual(JSON.parse(saved.practitioner_ids).sort(),[priya.id,sam.id].sort(),'all checked practitioners survive the actual browser form')
  assert.deepEqual(JSON.parse(saved.location_ids).sort(),[north.id,south.id].sort(),'all checked locations survive the actual browser form')
  form=page.locator(serviceForm);await form.locator('..').locator('summary').click()
 }
 const evaluationForm='form[action*="name=service.save"]:has(input[name="id"][value="'+evaluation.id+'"])'
 const evaluationSummary='details:has(> '+evaluationForm+') > summary'
 const scenes=[{name:'SCHED-007-date-boundary',path:nightQuery,cookie:portal,selector:'select[name="start"]',interact:async({page})=>{await page.locator('select[name="start"]').selectOption(thatNight[0])}},{name:'SCHED-007-service-form',path:'/app/clinic',cookie:h.owner,selector:serviceForm+' fieldset',interact:saveServiceInBrowser},{name:'SCHED-007-schedule',path:'/app?date='+from,cookie:h.owner,tooltips:['Previous day','Next day']},{name:'SCHED-007-clinic',path:'/app/clinic',cookie:h.owner,selector:'#locations',openSelector:'#locations details:has(> summary:text-is("North clinic")) > summary'},{name:'SCHED-007-service-assignment',path:'/app/clinic',cookie:h.owner,openSelector:evaluationSummary,selector:evaluationForm+' fieldset'},{name:'SCHED-007-service',path:'/app/clinic',cookie:h.owner,openSelector:evaluationSummary,selector:evaluationForm+' input[name="beforeBuffer"]'},{name:'SCHED-007-time-off',path:'/app/clinic',cookie:h.owner,selector:'#date-rules'},{name:'SCHED-007-book-north',path:query(evaluation.id,priya.id,nr.id)},{name:'SCHED-007-book-south',path:query(follow.id,sam.id,sr.id)},{name:'SCHED-007-portal',path:'/portal/schedule?'+new URLSearchParams({serviceId:follow.id,practitionerId:priya.id,roomId:nr.id,from}),cookie:portal},{name:'SCHED-007-draft',path:'/app/clients/'+patient.id+'?compose='+visit.id,cookie:priya.cookie,selector:'.charges'}]
 await viewportProof(h,scenes)
 return {north,south,nr,sr,evaluation,follow,priya,sam,patient,visit,from,scenes}
}
