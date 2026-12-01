import type { ReactNode } from 'react'
import { patient, therapist } from '../episode'
import { Avatar, Copy, Icon, Stage } from '../parts'

type Line = { icon: string; tone: 'sky' | 'sage' | 'lilac'; text: ReactNode; cite?: string; done?: true; avatar?: string }
const ITEMS: { date: string; title: ReactNode; lines: Line[] }[] = [
  { date: 'Apr 9', title: <>Claim #10511 denied · CO-4 modifier missing</>, lines: [
    { icon: 'doc', tone: 'sky', text: <>Note of Apr 2 shows 97140 manual therapy</>, cite: 'Daily note · Apr 2' },
    { icon: 'pencil', tone: 'sage', text: <>GP modifier added · sent Apr 9 · Maria G., billing</> },
    { icon: 'dollar', tone: 'sage', text: <>Paid $142.18 · ERA Apr 16</>, done: true },
  ] },
  { date: 'Apr 7', title: <>3 visits left on the authorization, 7 in the plan</>, lines: [
    { icon: 'doc', tone: 'sky', text: <>Re-auth drafted from progress note · flexion <span className="keep">0–118°</span>, LEFS 58/80</>, cite: 'Progress note · Apr 7' },
    { icon: 'user', tone: 'lilac', text: <>Progress note signed · {therapist} · packet reviewed by owner</>, avatar: 'SL' },
    { icon: 'send', tone: 'sage', text: <>Availity submission recorded · Apr 7 · Maria G., billing</> },
    { icon: 'shieldCheck', tone: 'sage', text: <>Aetna approved 4 visits · Apr 13</>, done: true },
  ] },
  { date: 'Mar 24', title: <>Payment plan draft for $86.40</>, lines: [
    { icon: 'doc', tone: 'sky', text: <>Two monthly installments of $43.20</>, cite: 'Posted patient balance' },
    { icon: 'user', tone: 'lilac', text: <>Ready for staff to review with the patient</> },
  ] },
]

/** The case agent's log on Ana's case, newest first. */
export function CaseAgent() {
  return <Stage id="agent" ground="06">
    <Copy id="agent" eyebrow="The case agent" title={<>The case agent <br />keeps it moving.</>}>
      It follows every case and cites the records behind each next step. For re‑authorization, billing prepares the packet from the signed progress note, the owner reviews it, and billing records the submission and payer decision. The case agent also drafts payment plans from posted balances for staff to review with each patient and record their authorization.
    </Copy>
    <article className="card agent-card">
      <header className="agent-head"><span className="chip-icon tone-sage"><Icon name="sparkle" /></span><h3 className="card-title">Case agent · {patient.name}</h3><p>3 items on this case</p></header>
      {ITEMS.map((item, i) => <section key={i} className="agent-item">
        <h4><span className="dot" aria-hidden="true" /><span className="agent-date">{item.date}</span><span className="agent-sep"> · </span>{item.title}</h4>
        <ul>{item.lines.map((line, j) => <li key={j}>
          <span className={`chip-icon tone-${line.tone}`}><Icon name={line.icon} /></span>
          <p><span>{line.text}</span>{line.cite && <span className="cite"><Icon name="form" />{line.cite}</span>}{line.avatar && <Avatar initials={line.avatar} tone="lilac" />}{line.done && <svg className="tick" viewBox="0 0 24 24" aria-label="done"><circle cx="12" cy="12" r="12" /><path d="m7.4 12.3 3.1 3.1 6.1-6.6" /></svg>}</p>
        </li>)}</ul>
      </section>)}
    </article>
  </Stage>
}
