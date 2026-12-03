// Loaded only for signed-in pages (SiteHeader imports this file lazily), so
// public pages don't carry the dropdown and floating-ui.
import "@awesome.me/webawesome/dist/components/divider/divider.js";
import "@awesome.me/webawesome/dist/components/dropdown/dropdown.js";
import "@awesome.me/webawesome/dist/components/dropdown-item/dropdown-item.js";
import type WaDropdownItem from "@awesome.me/webawesome/dist/components/dropdown-item/dropdown-item.js";
import { firstName, initial, type Viewer } from "../../shared/viewer";
import { SCHEMES, type Scheme, useScheme } from "../lib/scheme";

/**
 * The signed-in header action (design.md §5.2): avatar initial + first name,
 * opening a menu with Account, Appearance and Sign out. The account page
 * itself lives on the accounts Worker.
 */
export default function AccountMenu({
  viewer,
  accountsUrl,
}: {
  viewer: Viewer;
  accountsUrl: string;
}) {
  const [scheme, setScheme] = useScheme();

  async function onSelect(event: Event) {
    const item = (event as CustomEvent<{ item: WaDropdownItem }>).detail.item;
    const value = item.value ?? "";
    if (value.startsWith("scheme:")) {
      setScheme(value.slice("scheme:".length) as Scheme);
    } else if (value === "sign-out") {
      await fetch("/api/auth/sign-out", { method: "POST" }).catch(() => undefined);
      window.location.assign("/");
    }
  }

  return (
    <wa-dropdown placement="bottom-end" className="dd-account" onwa-select={onSelect}>
      <button type="button" slot="trigger" className="dd-account__trigger">
        <span className="dd-avatar" aria-hidden="true">
          {initial(viewer)}
        </span>
        <span className="dd-account__name">{firstName(viewer)}</span>
        <span className="dd-visually-hidden">Account menu for {viewer.email}</span>
        <wa-icon name="chevron-down" className="dd-account__caret"></wa-icon>
      </button>
      <wa-dropdown-item value="account" href={new URL("/account", accountsUrl).toString()}>
        <wa-icon slot="icon" name="user" variant="regular"></wa-icon>
        Account
      </wa-dropdown-item>
      <wa-divider></wa-divider>
      <h3>Appearance</h3>
      {SCHEMES.map((s) => (
        <wa-dropdown-item
          key={s.value}
          type="checkbox"
          value={`scheme:${s.value}`}
          checked={scheme === s.value}
        >
          {s.label}
        </wa-dropdown-item>
      ))}
      <wa-divider></wa-divider>
      <wa-dropdown-item value="sign-out">
        <wa-icon slot="icon" name="right-from-bracket"></wa-icon>
        Sign out
      </wa-dropdown-item>
    </wa-dropdown>
  );
}
