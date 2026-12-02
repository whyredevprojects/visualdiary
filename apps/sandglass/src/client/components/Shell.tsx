import { Link, NavLink, Outlet } from "react-router";
import { ShellBanners } from "../features/settings/ShellBanners";
import { useMe } from "../lib/queries";
import { paths } from "../paths";

/** The four tabs (concept §3); Settings sits behind the avatar. */
const TABS = [
  { to: paths.now(), label: "Now", icon: "hourglass-half" },
  { to: paths.timesheet(), label: "Timesheet", icon: "table-list" },
  { to: paths.history(), label: "History", icon: "calendar-days" },
  { to: paths.stats(), label: "Stats", icon: "chart-simple" },
] as const;

export function Wordmark({ to = "/" }: { to?: string }) {
  return (
    <Link to={to} className="sg-wordmark">
      <img src="/favicon.svg" alt="" width="28" height="28" />
      <span>Sandglass</span>
    </Link>
  );
}

function initialsOf(name: string, email: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 0 ? words.slice(0, 2).map((w) => w[0]) : [email[0]];
  return letters.join("").toUpperCase();
}

/** The avatar in the top bar: opens Settings. */
function AccountButton() {
  const me = useMe();
  const user = me.data?.user;
  return (
    <Link to={paths.settings()} className="sg-account" aria-label="Settings">
      <wa-avatar
        initials={user ? initialsOf(user.name, user.email) : ""}
        label="Settings"
        className="sg-avatar"
      ></wa-avatar>
    </Link>
  );
}

/**
 * The signed-in shell: a slim top bar (wordmark, avatar → Settings), one
 * nav that is a bottom tab bar on phones and a left rail from 960px, and a
 * single centred column. Pages render inside the column.
 */
export function Shell() {
  return (
    <div className="sg-app">
      <a className="sg-skip" href="#main">
        Skip to content
      </a>
      <header className="sg-topbar">
        <Wordmark to={paths.now()} />
        <AccountButton />
      </header>
      <nav className="sg-nav" aria-label="Main">
        <div className="sg-nav-brand">
          <Wordmark to={paths.now()} />
        </div>
        <ul className="sg-nav-list wa-list-plain">
          {TABS.map((item) => (
            <li key={item.to}>
              <NavLink to={item.to} className="sg-nav-link">
                <wa-icon name={item.icon}></wa-icon>
                <span>{item.label}</span>
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      <main id="main" className="sg-main" tabIndex={-1}>
        <div className="sg-column wa-stack wa-gap-l">
          <ShellBanners />
          <Outlet />
        </div>
      </main>
    </div>
  );
}
