import { SiteSearch } from "../components/SiteSearch";
import { MobileNav } from "../components/MobileNav";
import { Link, type LayoutProps } from "spacepress/app";
import wapuuLogo from "../art/wapuu-logo.webp";
import "./site.css";

export const template = "blank";

export const metadata = {
  title: { default: "SpacePress · Build WordPress apps in TypeScript", template: "%s · SpacePress" },
  description: "Full-stack TypeScript & React framework that compiles to WordPress. Runs everywhere PHP runs with no server-side JavaScript.",
  scripts: ["/site.js"],
  links: [
    { rel: "preconnect", href: "https://fonts-api.wp.com" },
    { rel: "preconnect", href: "https://fonts.wp.com" },
    { rel: "stylesheet", href: "https://fonts-api.wp.com/css2?family=Strichpunkt+Sans:wght@400..900&display=optional" },
    { rel: "stylesheet", href: "https://fonts-api.wp.com/css2?family=Space+Grotesk:wght@700&display=swap" },
    { rel: "ai-catalog", type: "application/ai-catalog+json", href: "/.well-known/ai-catalog.json" },
  ],
};

function Brand() {
  return (
    <Link href="/" className="sp-brand">
      <img src={wapuuLogo} width={36} height={36} sizes="(max-width: 700px) 40px, 48px" alt="" />
      SpacePress
    </Link>
  );
}

export default function RootLayout({ children }: LayoutProps) {
  return (
    <div className="sp-shell">
      <a href="#main-content" className="sp-skip-link">Skip to content</a>
      <header className="sp-header">
        <div className="sp-container sp-header-inner">
          <Brand />

          <nav className="sp-nav" aria-label="Primary">
            <a className="sp-feature-link" href="#features">Features</a>
            <Link href="/quick-start">Quick Start</Link>
            <Link href="/handbook">Handbook</Link>
            <Link href="/examples">Examples</Link>
            <Link href="/docs">Reference</Link>
            <Link href="/blog">Blog</Link>
            <Link href="/play">Playground</Link>
          </nav>

          <div className="sp-nav-actions">
            <SiteSearch />
            <a className="sp-btn sp-btn-ghost sp-btn-sm sp-hide-sm sp-gh-btn"
              href="https://github.com/spacefast/spacepress" target="_blank" rel="noopener noreferrer">
              GitHub <span aria-hidden="true">↗</span>
            </a>
            <MobileNav>
              <a className="sp-feature-link" href="#features">Features</a>
              <Link href="/quick-start">Quick Start</Link>
              <Link href="/handbook">Handbook</Link>
              <Link href="/examples">Examples</Link>
              <Link href="/docs">Reference</Link>
              <Link href="/blog">Blog</Link>
              <Link href="/changelog">Changelog</Link>
              <Link href="/play">Playground</Link>
              <a href="https://github.com/spacefast/spacepress/discussions" target="_blank" rel="noopener noreferrer">
                Discussions ↗
              </a>
              <a href="https://github.com/spacefast/spacepress" target="_blank" rel="noopener noreferrer">
                GitHub ↗
              </a>
            </MobileNav>
          </div>
        </div>
      </header>

      <main id="main-content">{children}</main>

      <footer className="sp-footer">
        <div className="sp-container">
          <div className="sp-footer-grid">
            <div>
              <Brand />
              <p style={{ marginTop: "12px", maxWidth: "320px" }}>
                A WordPress toolkit for full-stack apps, content sites and online stores.
              </p>
            </div>

            <div>
              <h4>Learn</h4>
              <ul>
                <li><Link href="/quick-start">Quick Start</Link></li>
                <li><Link href="/handbook">Handbook</Link></li>
                <li><Link href="/docs">Reference</Link></li>
                <li><Link href="/examples">Examples</Link></li>
              </ul>
            </div>

            <div>
              <h4>Explore</h4>
              <ul>
                <li><Link href="/play">Browser Playground</Link></li>
                <li><Link href="/blog">Blog</Link></li>
                <li><a href="/start.md">start.md (Agent Playbook)</a></li>
                <li><a href="/rules.md">rules.md (Compiler Rules)</a></li>
                <li><a href="/docs-index.txt">Documentation index</a></li>
                <li><a href="/llms-full.txt">llms-full.txt</a></li>
                <li><a href="/api/examples.json">Examples JSON API</a></li>
                <li><a href="/third-party-licenses.txt">Third-Party Licenses</a></li>
              </ul>
            </div>

            <div>
              <h4>Project</h4>
              <ul>
                <li><Link href="/changelog">Changelog</Link></li>
                <li><a href="https://github.com/spacefast/spacepress" target="_blank" rel="noopener noreferrer">GitHub Repository</a></li>
                <li><a href="https://github.com/spacefast/spacepress/discussions" target="_blank" rel="noopener noreferrer">GitHub Discussions</a></li>
                <li><a href="https://github.com/spacefast/spacepress/issues" target="_blank" rel="noopener noreferrer">Issues</a></li>
              </ul>
            </div>
          </div>

          <div className="sp-footer-bottom">
            <span>
              Built with <Link href="/">SpacePress</Link> on{" "}
              <a href="https://wordpress.org" target="_blank" rel="noopener noreferrer">WordPress</a>.
            </span>
            <span>Compiler MIT · WordPress runtime GPL-2.0-or-later.</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
