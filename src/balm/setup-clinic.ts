// The clinic setup named: rer setup saves BUSINESS_NAME and WORKSPACE_TIMEZONE in
// src/branding.json beside APP_NAME (scripts/installer/local.mjs), so the build
// carries them as it carries the application name. A new clinic takes them once,
// only while its settings are still the untouched defaults ('My clinic', no zone
// chosen, no visits); the owner's later edit in Clinic settings always wins. An
// empty BUSINESS_NAME takes APP_NAME, unless that is still the product's own name.
import branding from '../branding.json'
import type { Bindings } from '../auth.server'

const given = branding as { name: string; businessName?: string; timeZone?: string }
const name = (given.businessName?.trim() || (given.name.trim() === 'Balm' ? '' : given.name.trim())).slice(0, 120)
const zone = given.timeZone?.trim() ?? ''
let applied = false

export async function applySetupClinic(env: Bindings) {
  if (applied || env.RER_DEMO === '1' || (!name && !zone)) return
  await env.DB.batch([
    ...(name ? [env.DB.prepare("UPDATE bm_settings SET clinic_name=? WHERE id=1 AND clinic_name='My clinic'").bind(name)] : []),
    ...(zone ? [env.DB.prepare("UPDATE bm_settings SET time_zone=?,time_zone_chosen=1 WHERE id=1 AND time_zone='' AND time_zone_chosen=0 AND NOT EXISTS(SELECT 1 FROM bm_appointments)").bind(zone)] : []),
  ])
  applied = true
}
