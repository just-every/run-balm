import { Lockup } from './SiteHeader'
import { links } from './links'

/** One line under a hairline: the lockup, then Docs, Source, the licence and whose tool it is. */
export function SiteFooter() {
  return <footer className="site-footer">
    <div className="site-wrap"><div>
      <Lockup />
      <nav aria-label="Footer"><a href={links.docs}>Docs</a><a href={links.source}>Source</a><a href={links.licence}>MIT licensed</a><a href={links.family}>Part of JustEvery</a></nav>
    </div></div>
  </footer>
}
