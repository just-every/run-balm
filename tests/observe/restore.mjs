import assert from 'node:assert/strict'
import { readFileSync, readdirSync, cpSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { unstable_splitSqlQuery } from 'wrangler'
const work = process.argv[2]
const old = work+'/old', next = work+'/next', empty = work+'/empty'
const cli = (root, args, expected=0) => {
  const rer = root+'/node_modules/@runeditrun/rer'
  const version = JSON.parse(readFileSync(rer+'/package.json')).version
  assert.equal(version,root===old?'0.2.208':'0.2.245')
  const r = spawnSync(process.execPath,[rer+'/global/rer.mjs',...args,'--no-queue'],{cwd:root,encoding:'utf8',maxBuffer:4e6})
  console.log('rer',version,args[0],r.status)
  if (r.status!==expected) console.log((r.stderr+r.stdout).match(/schema_mismatch[:a-z_0-9.]*|ERR_[A-Z_]+|[A-Za-z]+Error|[\w-]+\.mjs:\d+:\d+/g))
  assert.equal(r.status,expected)
}
const sqlFiles = root => readdirSync(root+'/migrations/core').filter(s=>s.endsWith('.sql')).sort()
const existing = sqlFiles(old), full = sqlFiles(next)
assert.deepEqual(full.slice(0,existing.length),existing)
for(const file of existing) assert.ok(readFileSync(old+'/migrations/core/'+file).equals(readFileSync(next+'/migrations/core/'+file)))
const added = full.slice(existing.length)
assert.deepEqual(added,JSON.parse(readFileSync(next+'/RELEASE.json')).migrations)
console.log('Signed SQL prefix',existing.length,'pending',added)
process.chdir(old)
const source = await (await import(old+'/tests/harness.mjs')).harness({root:old,migrate:true,codeSets:false,readiness:false})
let patient
try {
  await source.finishSetup()
  patient = await source.cmd('client.save',{firstName:'Synthetic',lastName:'Upgrade',email:'upgrade@clinic.example'})
  assert.ok(patient.id)
} finally { await source.close() }
const original = work+'/prior.rer'
cli(old,['export','--output',original])
cpSync(old+'/.wrangler',next+'/.wrangler',{recursive:true})
process.chdir(next)
const {harness} = await import(next+'/tests/harness.mjs')
const readClinic = async (root,upgrade=false) => {
  const clinic = await harness({root,unclaimed:true})
  const {db} = clinic
  try {
    if (upgrade) for (const file of added) {
      const sql = readFileSync(next+'/migrations/core/'+file,'utf8')
      await db.batch([...unstable_splitSqlQuery(sql).map(s=>db.prepare(s)),db.prepare('INSERT INTO d1_migrations(name) VALUES(?)').bind(file)])
    }
    const ledger = (await db.prepare('SELECT name FROM d1_migrations ORDER BY id').all()).results.map(r=>r.name)
    assert.deepEqual(ledger,full)
    const row = await db.prepare('SELECT first_name, last_name FROM bm_clients WHERE id=?').bind(patient.id).first()
    assert.ok(row?.first_name==='Synthetic' && row.last_name==='Upgrade')
    for(const table of ['oa_owner_mailboxes','oa_local_mail_authority','agent_door_installer_grants']) {
      assert.equal((await db.prepare('SELECT count(*) AS n FROM '+table).first()).n,0)
    }
    if(upgrade) {
      await db.prepare('INSERT INTO agent_door_access_revocations VALUES (?,?,?,?,?,?)')
        .bind('https://issuer.example','https://clinic.example','synthetic','fixture','denied',expiry).run()
      await db.prepare('INSERT INTO agent_door_installer_grants VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .bind('fixture','synthetic','synthetic','local','test','Test','review','[]','owner',expiry-3600,expiry,null,null,null).run()
      await db.prepare('INSERT INTO oa_owner_mailboxes SELECT id,version,email FROM oa_mail_proof_owner').run()
      await db.prepare('INSERT INTO oa_local_mail_authority SELECT operator_id,operator_version FROM oa_owner_mailboxes').run()
      assert.equal((await db.prepare('SELECT count(*) AS n FROM oa_local_mail_authority').first()).n,1)
    }
    return (await db.prepare('SELECT token_exp FROM agent_door_access_revocations WHERE token_id=?').bind('denied').first())?.token_exp
  } finally { await clinic.close() }
}
const expiry = Math.floor(Date.now()/1000)+3600
assert.equal(await readClinic(next,true),expiry)
console.log('In-place upgrade retained patient and ledger without backfilling grants or owner proof')
const forward = work+'/forward.rer'
cli(next,['export','--output',forward])
cli(empty,['import','--input',forward,'--yes'])
assert.equal(await readClinic(empty),expiry)
cli(empty,['import','--input',original,'--yes'],4)
assert.equal(await readClinic(empty),expiry)
console.log('Forward restore retained patient and denial with original expiry, excluded grants and proofs, refused occupied restore')
const clean = work+'/clean'
cpSync(next,clean,{recursive:true,verbatimSymlinks:true,filter:path=>!path.endsWith('/.wrangler') && !path.endsWith('/.seed')})
cli(clean,['import','--input',original,'--yes'])
assert.equal(await readClinic(clean),undefined)
console.log('Signed previous release export recovered on candidate with full ledger and synthetic patient')
