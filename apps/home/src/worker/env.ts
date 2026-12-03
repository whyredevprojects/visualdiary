export interface Env {
  /** The built client: prerendered pages, the SPA shell, fonts, icons. */
  ASSETS: Fetcher;
  /** This app's public origin, no trailing slash: "https://deskdrawer.work". */
  APP_ORIGIN: string;
  /** The central login Worker's origin: "https://accounts.deskdrawer.work". */
  ACCOUNTS_URL: string;
  /**
   * Local development and tests only: "1" lets a `dd_stub_viewer` cookie
   * stand in for a signed-in session until the real accounts contract is
   * wired in (see viewer.ts). Ignored in production builds.
   */
  STUB_VIEWER?: string;
}

export type AppEnv = { Bindings: Env };
