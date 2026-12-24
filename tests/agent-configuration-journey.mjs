import assert from 'node:assert/strict'
import {randomUUID,webcrypto} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {request as httpRequest} from 'node:http'
import {harness} from './harness.mjs'
import {authorizeTestSession} from './staff-second-step.mjs'
import {opaqueToken} from '../src/modules/operator-auth/crypto.mjs'
import {ownerSigninDigest} from '../src/modules/operator-auth/owner-signin-grant.mjs'
import {createProtocol,errorCode} from '../src/modules/agent-door/conformance/protocol.mjs'
import {signJws,seconds,heldPolicy} from '../src/modules/agent-door/conformance/crypto.mjs'

/** The Business's side of an Open: its one-time grant, its signed statement and the owner's two form posts. */
async function openFromBusiness(h,{issuer,installationId,kid,privateKey,sub}) {
 const id='business_open:'+randomUUID(),token=opaqueToken(),at=Date.now(),iat=Math.floor(at/1000)
 await h.db.prepare("INSERT INTO oa_business_opens(id,token_hash,operator_id,operator_version,created_at,expires_at,issuer_origin,tool_origin) SELECT ?,?,o.id,o.version,?,?,?,? FROM oa_operators o JOIN oa_bootstrap b ON b.claim_id=o.id").bind(id,await ownerSigninDigest(token),at-1000,at+59000,issuer,h.origin).run()
 const signed=await signJws(privateKey,kid,'rer-business-open+jwt',{v:1,iss:issuer,aud:h.origin,installationId,sub,jti:id,iat,exp:iat+60})
 // A real socket: fetch() may not say that a browser navigates.
 const socket=await h.mf.unsafeGetDirectURL()
 const post=(path,fields,origin,cookie='')=>new Promise((resolve,reject)=>{
  const request=httpRequest(socket,{method:'POST',path:h.origin+path,headers:{host:new URL(h.origin).host,origin,cookie,'CF-Connecting-IP':'198.51.100.7','content-type':'application/x-www-form-urlencoded','sec-fetch-mode':'navigate','sec-fetch-dest':'document'}},response=>{
   response.resume();response.on('end',()=>resolve({status:response.statusCode,cookie:(response.headers['set-cookie']??[]).map(value=>value.split(';')[0]).join('; ')}))
  })
  request.on('error',reject);request.end(new URLSearchParams(fields).toString())
 })
 const page=await post('/auth/business-open',{token,signed},issuer);assert.equal(page.status,200)
 const {status,cookie}=await post('/auth/owner-signin',{businessOpen:id,signed},h.origin,page.cookie);assert.equal(status,303)
 await authorizeTestSession(h.send,cookie,h.auth.OWNER_EMAIL,h.auth.SESSION_SECRET+':memory')
 return cookie
}

/** Real native sessions, signed company policy and public MCP/person doors. */
export default async function configurationDoorJourney(report=()=>{}) {
const origin='https://127.0.0.1:43121',issuer='https://native-door-probe.invalid',installationId=randomUUID(),kid=randomUUID(),business='native-door-probe',sub='native-door-owner',email='owner@clinic.example'
const pair=await webcrypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify'])
const publicKeys={[kid]:{...await webcrypto.subtle.exportKey('jwk',pair.publicKey),kid,alg:'ES256',use:'sig'}}
const h=await harness({direct:true,entry:'tests/agent-door-worker.ts',origin,auth:{RER_OWNER_CLAIM_ISSUER:issuer,RER_OWNER_CLAIM_INSTALLATION_ID:installationId,RER_OWNER_CLAIM_PUBLIC_KEYS:JSON.stringify(publicKeys),RER_BUSINESS_TRUST:JSON.stringify({v:1,issuer,audience:origin,subject:installationId,email,keys:publicKeys})}})
try {
 await h.cmd('settings.save',{clinicName:'Native Receipt Clinic',timeZone:'America/New_York',taxId:'98-7654321',taxIdType:'EIN',bookingOpen:false})
 await h.finishSetup()
 const iat=seconds(),settings=await signJws(pair.privateKey,kid,'rer-business-settings+jwt',{v:1,iss:issuer,aud:origin,sub:installationId,business,email,owner_id:sub,jti:randomUUID(),iat,exp:iat+300,rev:1,values:{},logo:null,team:null})
 assert.equal((await h.send('/api/rer/business-settings',{settings})).status,200)
 const c=createProtocol({fetch:(url,init)=>h.mf.dispatchFetch(url,init),origin,surface:JSON.parse(await readFile('agent-surface.json','utf8')),signer:{issuer,installationId,kid,privateKey:pair.privateKey},person:{email,sub,cookie:h.owner},business,consent:randomUUID(),points:[],agentId:randomUUID(),seq:0,revision:0,listed:new Map()})
 await c.adopt(heldPolicy())
 // Balm 0.2.10 compares this whole row. Any field beside the signed claims makes it refuse each renewal after going back.
 const claims=['v','iss','aud','sub','business','seq','revision','paused','catalogue','document','revision_signature','iat','exp','revoked']
 assert.deepEqual(Object.keys(JSON.parse(await h.db.prepare('SELECT envelope FROM agent_door_state WHERE id=1').first('envelope'))).filter(key=>!claims.includes(key)),[])
 // Who claims the installation holds the deployment. They read and pause, and decide only after showing who they are.
 const first=await c.tool('balm.clinic.update',{clinicName:'Native Receipt Clinic',taxId:'987-65-4321',taxIdType:'SSN',idempotency_key:randomUUID()})
 const undecided=await c.decideApproval(first)
 assert.equal(undecided.status,403);assert.equal(undecided.body.code,'person_proof_required')
 // Their Business opens Balm for them and signs that it did. No mail goes out.
 const mailed=h.mail.length
 c.person.cookie=await openFromBusiness(h,{issuer,installationId,kid,privateKey:pair.privateKey,sub})
 assert.equal((await c.decideApproval(first,'reject')).status,200)
 assert.equal(h.mail.length,mailed)
 const complete=async args=>{
  const pending=await c.tool('balm.clinic.update',args)
  assert.equal(pending.decision.disposition,'approval')
  assert.equal(pending.result.resultType,'input_required')
  // The agent carries this to the owner's Business, which then puts the question in front of them.
  const ask=pending.result._meta['com.runeditrun/business-request']
  assert.equal(ask.tool,'native_approval.reference')
  assert.deepEqual([ask.arguments.business,ask.arguments.owner,ask.arguments.installation,ask.arguments.tool,ask.arguments.url],[business,sub,installationId,'balm.clinic.update',origin+'/agents/approvals/'+ask.arguments.id])
  assert.doesNotMatch(JSON.stringify(ask),/987-65-4321|98-7654321/)
  const decision=await c.decideApproval(pending)
  assert.equal(decision.status,200)
  assert.equal(decision.body.approval.state,'executed',String(decision.body.approval.code))
  const done=await c.tool('balm.clinic.update',args,{requestState:pending.result.requestState})
  assert.equal(done.result.isError,false)
  assert.equal(done.decision.disposition,'approval')
  assert.ok(done.result._meta['com.runeditrun/receipt'])
  assert.deepEqual(done.decision.classes.map(x=>x.class).sort(),['sensitive','standard'])
  return {pending,done}
 }
 await complete({clinicName:'Native Receipt Clinic',taxId:'987-65-4321',taxIdType:'SSN',idempotency_key:randomUUID()})
 const clear={clinicName:'Native Receipt Clinic',taxId:'98-7654321',taxIdType:'EIN',idempotency_key:randomUUID()}
 const {pending,done}=await complete(clear)
 const snapshot=await h.state(),version=snapshot.settings.version
 const repeat=await c.tool('balm.clinic.update',clear)
 assert.deepEqual(repeat.result.structuredContent,done.result.structuredContent)
 assert.ok(repeat.result._meta['com.runeditrun/receipt'])
 assert.deepEqual(repeat.decision.classes,done.decision.classes)
 assert.equal((await h.state()).settings.version,version)
 report('PROBE held-tax-clear: /mcp balm.clinic.update -> pending; native approval HTTP 200 executed; retry approval standard+sensitive receipt=present; repeated retry unchanged version')
 const fresh=await c.tool('balm.clinic.update',{...clear,idempotency_key:randomUUID()})
 assert.equal(fresh.decision.disposition,'review')
 assert.deepEqual(fresh.decision.classes.map(x=>x.class),['standard'])
 assert.equal(fresh.result.isError,false)
 assert.ok(fresh.result._meta['com.runeditrun/review'])
 const reviewId=fresh.result._meta['com.runeditrun/review'].id
 const reviews=await c.personJson('/agents/api/reviews')
 assert.ok(reviews.reviews.some(x=>x.id===reviewId&&x.state==='open'))
 const marked=await c.personRequest('/agents/api/reviews/'+reviewId+'/reviewed',{method:'POST',body:'{}'})
 assert.equal(marked.status,200)
 assert.equal((await marked.json()).review.state,'reviewed')
 const audit=[],loadAudit=async()=>{let after;for(let i=0;i<100;i++){const page=await c.personJson('/agents/api/audit'+(after?'?after='+encodeURIComponent(after):''));assert.equal(page.differs_from_policy,0);audit.push(...page.rows);if(!page.rows.length||page.cursor===after)return;after=page.cursor}throw new Error('Audit pagination exceeded 100 pages')}
 await loadAudit()
 const retryRow=audit.find(x=>x.id===done.decision.id)
 assert.equal(retryRow.decision,'approval');assert.equal(retryRow.outcome,'replayed');assert.ok(retryRow.approval.by.length)
 const freshRow=audit.find(x=>x.id===fresh.decision.id)
 assert.equal(freshRow.decision,'review');assert.equal(freshRow.review.id,reviewId)
 assert.equal(audit.filter(x=>x.code==='review_required').length,0)
 report('PROBE review-115-path: held tax-clear replay audit -> approval/replayed with named approver, no review_required; fresh EIN write -> standard/review with real review row; native reviewed action HTTP 200')
 const conflict=await c.tool('balm.clinic.update',{...clear,clinicName:'Changed replay arguments'})
 assert.equal(errorCode(conflict),'idempotency_conflict')
 const events=await c.tool('balm.events.list',{limit:200})
 const changes=events.result.structuredContent.events.filter(x=>x.type==='balm.clinic.update')
 assert.equal(changes.length,3)
 assert.ok(changes.every(x=>x.actor.kind==='agent'&&x.uri==='balm://clinic/1'))
 // An agent the owner runs themselves, let in with a key made here.
 const make=async access=>{const made=await c.personRequest('/agents/api/keys',{method:'POST',body:JSON.stringify({name:'My '+access+' agent',access,days:7})});assert.equal(made.status,201);return (await made.json()).key}
 const as=(key,name,args={})=>c.mcp('tools/call',{name,arguments:args},{token:key.token,track:false})
 const look=await make('look'),work=await make('work'),room={kind:'room',name:'Gym',active:true,idempotency_key:randomUUID()}
 assert.equal((await as(look,'balm.services.list')).result.isError,false)
 assert.equal((await as(look,'balm.facilities.save',room)).status,403)
 const prepared=await as(work,'balm.forms.prepare',{title:'Own agent form',questions:[{id:'goal',label:'Your goal',type:'short',required:true}],idempotency_key:randomUUID()})
 assert.equal(prepared.result.isError,false)
 assert.equal((await as(work,'balm.facilities.save',room)).result.resultType,'input_required')
 assert.equal((await as(work,'balm.staff.update',{name:'New',email:'new@clinic.example',role:'reception',active:true,idempotency_key:randomUUID()})).status,403)
 const pause=paused=>c.personRequest('/agents/api/pause',{method:'POST',body:JSON.stringify({paused})})
 assert.equal((await pause(true)).status,200);assert.equal(errorCode(await as(look,'balm.services.list')),'agents_paused')
 assert.equal((await pause(false)).status,200);assert.equal((await as(look,'balm.services.list')).result.isError,false)
 assert.equal((await c.personRequest('/agents/api/agents/'+encodeURIComponent(work.agent)+'/revoke',{method:'POST',body:'{}'})).status,200)
 assert.equal((await as(work,'balm.services.list')).status,401)
 assert.equal((await as(look,'balm.services.list')).result.isError,false)
 // The signed link opens imports by agents. The owner turns them off and on again under Agents.
 const mover=await h.cmd('agent.create',{label:'Move in',scopes:['migration.prepare']})
 const propose=()=>h.send('/api/balm/agent/command',{name:'movein.prepare',input:{provider:'cliniko',files:[{kind:'patients',name:'patients.csv',csv:'Id,First Name,Last Name,Date Of Birth\ncli-1,Ana,Example,1990-01-01\n'}]}},'',{authorization:'Bearer '+mover.token})
 const turn=to=>c.personRequest('/agents/api/imports/'+to,{method:'POST',body:'{}'})
 const open=await propose();assert.equal(open.status,200,open.text)
 assert.equal((await turn('off')).status,200)
 const closed=await propose();assert.equal(closed.status,403);assert.match(closed.text,/The owner turned imports off in Balm/)
 assert.equal((await turn('on')).status,200);assert.equal((await propose()).status,open.status)
 const policy={...heldPolicy(),rules:[{id:'block',class:'*',do:'blocked'}]}
 await c.adopt(policy)
 const refused=await c.tool('balm.clinic.update',clear)
 assert.equal(errorCode(refused),'policy_blocked')
 assert.equal((await h.state()).settings.version,version+1)
 report('PROBE effects: /mcp balm.events.list -> 3 agent-attributed balm.clinic.update events for 3 actual writes at balm://clinic/1; saved retry and conflicting retry add none; changed-policy replay refused policy_blocked with unchanged state')
} finally {await h.close()}

}
