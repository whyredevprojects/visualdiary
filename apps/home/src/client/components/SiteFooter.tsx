import { TOOLS } from "../../shared/tools";
import { MarkMono } from "./Mark";
import { SchemeToggle } from "./SchemeToggle";

/** Every page: who makes it, the four tools, About · Privacy · Terms · Appearance. */
export function SiteFooter() {
  return (
    <footer className="dd-footer">
      <div className="dd-footer__inner">
        <div className="dd-footer__brand">
          <MarkMono size={24} />
          <div>
            <p className="dd-footer__name">Desk Drawer</p>
            <p className="dd-footer__maker">Made by Yehudar Development</p>
          </div>
        </div>
        <nav className="dd-footer__tools" aria-label="Tools">
          <ul>
            {TOOLS.map((tool) => (
              <li key={tool.id}>
                <a href={tool.origin}>
                  <span className="dd-dot" style={{ background: tool.color }} aria-hidden="true" />
                  {tool.name}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="dd-footer__site">
          <nav aria-label="Desk Drawer">
            <ul>
              <li>
                <a href="/about">About</a>
              </li>
              <li>
                <a href="/privacy">Privacy</a>
              </li>
              <li>
                <a href="/terms">Terms</a>
              </li>
            </ul>
          </nav>
          <SchemeToggle />
        </div>
      </div>
    </footer>
  );
}
