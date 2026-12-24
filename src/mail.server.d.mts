import type { MailSender } from './modules/operator-auth/index.mjs'
import type { Bindings } from './auth.server'
export function operatorMail(env: Bindings): MailSender | undefined
export function ownerOnlyMail(env: Bindings): boolean
export function operatorMailHooks(env: Bindings): { beforeMagicLink?: (input: { email: string }) => boolean; mailReaches?: (input: { email: string }) => boolean }
export function teamMail(env: Bindings): boolean
