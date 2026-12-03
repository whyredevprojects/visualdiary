import { lazy, Suspense } from "react";
import { type BootData, firstName, initial } from "../../shared/viewer";
import { Mark } from "./Mark";

const AccountMenu = lazy(() => import("./AccountMenu"));

/** Wordmark left, one action right: Sign in, or the account menu. */
export function SiteHeader({ boot }: { boot: BootData | null }) {
  return (
    <header className="dd-header">
      <div className="dd-header__inner">
        <Wordmark />
        {boot ? (
          <Suspense
            fallback={
              // Same box as the menu's trigger, so nothing moves when it loads.
              <span className="dd-account__trigger" aria-hidden="true">
                <span className="dd-avatar">{initial(boot.viewer)}</span>
                <span className="dd-account__name">{firstName(boot.viewer)}</span>
                <wa-icon name="chevron-down" className="dd-account__caret"></wa-icon>
              </span>
            }
          >
            <AccountMenu viewer={boot.viewer} accountsUrl={boot.accountsUrl} />
          </Suspense>
        ) : (
          <a className="dd-button dd-button--outlined" href="/login">
            Sign in
          </a>
        )}
      </div>
    </header>
  );
}

/** The header lockup: mark + "Desk Drawer" as live text, linking home. */
export function Wordmark() {
  return (
    <a className="dd-wordmark" href="/" aria-label="Desk Drawer, home">
      <Mark size={28} className="dd-wordmark__mark" />
      <span className="dd-wordmark__text" aria-hidden="true">
        <span className="dd-wordmark__desk">Desk</span>
        <span className="dd-wordmark__drawer">Drawer</span>
      </span>
    </a>
  );
}
