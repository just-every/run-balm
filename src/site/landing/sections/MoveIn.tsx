import { Check, Copy, Icon, Stage } from '../parts'

const IMPORT = [['Rows in CSV', '1,284'], ['New patients', '1,284'], ['Rows needing review', '0']]
// The one start line every Run Edit Run page shows, and the alternative for people who already have Node.
const START = 'curl -fsSL https://runeditrun.com/install.sh | sh -s -- dev just-every/run-balm'
const ALTERNATIVE = 'Already have Node 22 or later? npx -y @runeditrun/rer dev just-every/run-balm'

/** A command that wraps only between words, keeping the installer's `install.sh | sh` together. */
function words(line: string) {
  return line.split(/(\S*install\.sh \| sh|\S+)/).map((part, index) => {
    const pipe = /^(.*\/)(install\.sh \| sh)$/.exec(part)
    if (pipe) return <span key={index}><span className="keep">{pipe[1]}</span><wbr /><span className="keep">{pipe[2]}</span></span>
    return part.trim() ? <span key={index} className="keep">{part}</span> : part
  })
}

/** 09: the short close, a Jane import with its totals, the one line that runs Balm at your clinic, and who it is
 * built for. */
export function MoveIn() {
  return <Stage id="move-in" ground="09">
    <div className="move-left">
      <Copy id="move-in" eyebrow="Moving in" title="Bring your clinic over.">
        Bring patient lists from WebPT, Jane, SimplePractice or Cliniko. Move in shows what will carry over and lets you check totals before you switch.
      </Copy>
      <article className="card import-card">
        <h3 className="card-title">Import from Jane</h3>
        <p>Example Patient List CSV preview</p>
        <dl>{IMPORT.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd><Check className="check" /></div>)}</dl>
        <p className="import-merged">Review the column mapping and omitted fields before approval.</p>
      </article>
    </div>
    <div className="move-right">
      <p className="eyebrow">Run it at your clinic</p>
      <div className="terminal" role="group" aria-label="Terminal">
        <p className="terminal-dots" aria-hidden="true"><span /><span /><span /></p>
        <pre><code><span className="terminal-line"><b aria-hidden="true">$</b> {words(START)}</span><span className="terminal-line terminal-comment"><b aria-hidden="true">#</b> {words(ALTERNATIVE)}</span></code></pre>
      </div>
      <article className="card scope-card">
        <span className="chip-icon tone-sage"><Icon name="leaf" /></span>
        <div><h3 className="card-title">Built for outpatient therapy.</h3><p>PT, OT and speech clinics with 1 to 10 clinicians, billing Medicare, commercial payers and cash‑pay patients.</p></div>
      </article>
    </div>
  </Stage>
}
