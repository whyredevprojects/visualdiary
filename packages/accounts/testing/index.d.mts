export declare const FAKE_ACCOUNTS_WORKER_PATH: string;
export declare const FAKE_ACCOUNTS_WRANGLER_CONFIG: string;
export declare const FAKE_COOKIE_NAME: "deskdrawer-fake.session_token";

export type FakeAccountsWorkerOptions = {
  name: "accounts";
  modules: true;
  scriptPath: string;
  modulesRoot: string;
  compatibilityDate: string;
  compatibilityFlags: string[];
};

export declare function fakeAccountsWorker(): FakeAccountsWorkerOptions;

export declare function fakeAccountsAuxiliaryWorker(): {
  configPath: string;
  config: { name: "accounts" };
};

export declare const ACCOUNTS_SERVICE_BINDING: {
  ACCOUNTS: { name: "accounts"; entrypoint: "AccountsService" };
};
