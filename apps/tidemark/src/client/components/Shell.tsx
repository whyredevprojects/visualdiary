import type { ReactNode } from "react";
import { Link, NavLink, Outlet, useNavigate } from "react-router";
import { paths } from "../paths";

const NAV = [
  { to: paths.today(), label: "Today", icon: "house", variant: "regular" },
  { to: paths.journal(), label: "Journal", icon: "book-open", variant: "solid" },
  { to: paths.insights(), label: "Insights", icon: "chart-line", variant: "solid" },
  { to: paths.settings(), label: "Settings", icon: "gear", variant: "solid" },
] as const;

export function Wordmark({ to = "/" }: { to?: string }) {
  return (
    <Link to={to} className="tm-wordmark">
      <img src="/favicon.svg" alt="" width="28" height="28" />
      <span>Tidemark</span>
    </Link>
  );
}

/**
 * The signed-in shell: one nav that is a bottom tab bar on phones and a
 * left rail from 960px, around a single centred column.
 */
export function Shell() {
  return (
    <div className="tm-app">
      <a className="tm-skip" href="#main">
        Skip to content
      </a>
      <nav className="tm-nav" aria-label="Main">
        <div className="tm-nav-brand">
          <Wordmark to={paths.today()} />
        </div>
        <ul className="tm-nav-list wa-list-plain">
          {NAV.map((item) => (
            <li key={item.to}>
              <NavLink to={item.to} className="tm-nav-link">
                <wa-icon name={item.icon} variant={item.variant}></wa-icon>
                <span>{item.label}</span>
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <main id="main" className="tm-main" tabIndex={-1}>
        <div className="tm-column">
          <Outlet />
        </div>
      </main>
    </div>
  );
}

/**
 * Full-screen layout for writing, reviews and onboarding: no nav, just a
 * label on the left and a close control on the right.
 */
export function FocusLayout({
  label,
  closeTo,
  onClose,
  actions,
  children,
  wide = false,
}: {
  label: ReactNode;
  closeTo?: string;
  onClose?: () => void;
  actions?: ReactNode;
  children: ReactNode;
  wide?: boolean;
}) {
  const navigate = useNavigate();
  const close = () => {
    if (onClose) onClose();
    else navigate(closeTo ?? paths.today());
  };
  return (
    <div className="tm-focus">
      <header className="tm-focus-bar">
        <div className="tm-focus-label">{label}</div>
        <div className="wa-cluster wa-gap-xs">
          {actions}
          {closeTo !== undefined || onClose ? (
            <wa-button appearance="plain" size="l" onClick={close} className="tm-close">
              <wa-icon name="xmark" label="Close"></wa-icon>
            </wa-button>
          ) : null}
        </div>
      </header>
      <main id="main" className={wide ? "tm-focus-main tm-focus-main-wide" : "tm-focus-main"}>
        {children}
      </main>
    </div>
  );
}
