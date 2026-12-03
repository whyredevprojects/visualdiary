import type { ReactNode } from "react";
import type { BootData } from "../../shared/viewer";
import { SiteFooter } from "./SiteFooter";
import { SiteHeader } from "./SiteHeader";

/** Skip link, header, the page's main content, footer. */
export function Layout({
  boot,
  className,
  children,
}: {
  boot: BootData | null;
  className?: string;
  children: ReactNode;
}) {
  return (
    <>
      <a className="dd-skip" href="#main">
        Skip to content
      </a>
      <SiteHeader boot={boot} />
      <main id="main" tabIndex={-1} className={className ? `dd-main ${className}` : "dd-main"}>
        {children}
      </main>
      <SiteFooter />
    </>
  );
}

/** A plain link styled as a button. */
export function ButtonLink({
  href,
  variant = "primary",
  children,
}: {
  href: string;
  variant?: "primary" | "outlined";
  children: ReactNode;
}) {
  return (
    <a className={`dd-button dd-button--${variant}`} href={href}>
      {children}
    </a>
  );
}

/** "← Home" above a prose page's title. */
export function BackLink({ href = "/", children }: { href?: string; children: ReactNode }) {
  return (
    <a className="dd-back" href={href}>
      <wa-icon name="arrow-left"></wa-icon>
      {children}
    </a>
  );
}
