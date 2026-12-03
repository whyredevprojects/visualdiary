import { homeUrl } from "@workspace/accounts/apps";
import type { ReactNode, Ref } from "react";
import { isDevOrigin } from "../lib/destination";

export function homeHref(path = ""): string {
  return `${homeUrl({ dev: isDevOrigin() }).replace(/\/$/, "")}${path || "/"}`;
}

/** The Desk Drawer mark (design 4.7), inline so it needs no request. */
export function DrawerMark({
  size = 28,
  className = "dd-mark",
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={className}
      viewBox="0 0 64 64"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
    >
      <rect width="64" height="64" rx="14" fill="#1f1b16" />
      <rect x="14" y="20" width="7" height="14" rx="2" fill="#4f46e5" />
      <rect x="24" y="16" width="7" height="18" rx="2" fill="#487a5a" />
      <rect x="33" y="22" width="7" height="12" rx="2" fill="#f86505" />
      <rect x="43" y="18" width="7" height="16" rx="2" fill="#1f9e8c" />
      <rect x="9" y="30" width="46" height="22" rx="4" fill="#f6f1e7" />
      <rect x="25" y="39" width="14" height="4" rx="2" fill="#b5832a" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <a className="dd-wordmark" href={homeHref()} aria-label="Desk Drawer, home">
      <DrawerMark />
      <span aria-hidden="true">
        <span>Desk</span> <strong>Drawer</strong>
      </span>
    </a>
  );
}

function Footer() {
  return (
    <footer className="dd-footer">
      <a href={homeHref("/about")}>About</a>
      <span aria-hidden="true">·</span>
      <a href={homeHref("/privacy")}>Privacy</a>
      <span aria-hidden="true">·</span>
      <a href={homeHref("/terms")}>Terms</a>
    </footer>
  );
}

/** Auth pages: wordmark centred, one card, minimal footer (design 6.3). */
export function AuthLayout({
  children,
  notice,
  below,
}: {
  children: ReactNode;
  /** A notice strip above the card ("Your session ended…"). */
  notice?: ReactNode;
  /** Under the card ("← Back to Planning Poker"). */
  below?: ReactNode;
}) {
  return (
    <div className="dd-page">
      <a className="dd-skip" href="#main">
        Skip to content
      </a>
      <header className="dd-header">
        <Wordmark />
      </header>
      <main id="main" className="dd-main dd-main--auth">
        {notice}
        {children}
        {below ? <div className="dd-below">{below}</div> : null}
      </main>
      <Footer />
    </div>
  );
}

/** Account page: wordmark left, a single 640 px column. */
export function PageLayout({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="dd-page">
      <a className="dd-skip" href="#main">
        Skip to content
      </a>
      <header className="dd-header dd-header--start">
        <Wordmark />
        {aside}
      </header>
      <main id="main" className="dd-main">
        {children}
      </main>
      <Footer />
    </div>
  );
}

/** The raised card with the brass pull at its top edge (5.4). */
export function AuthCard({
  children,
  pull = true,
  labelledBy,
}: {
  children: ReactNode;
  pull?: boolean;
  labelledBy?: string;
}) {
  return (
    <section className={`dd-card${pull ? "" : " dd-card--plain"}`} aria-labelledby={labelledBy}>
      {pull ? <span className="dd-pull" aria-hidden="true" /> : null}
      {children}
    </section>
  );
}

export function CardTitle({
  id,
  children,
  ref,
}: {
  id?: string;
  children: ReactNode;
  ref?: Ref<HTMLHeadingElement>;
}) {
  return (
    <h1 id={id} className="dd-title" tabIndex={-1} ref={ref}>
      {children}
    </h1>
  );
}
