/**
 * Sign in with Google (central-login plan, M6): better-auth's Google provider
 * as the accounts Worker runs it. src/central/google.ts has the HTTP routes.
 *
 * - On only when both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set.
 *   Otherwise the provider isn't registered and every Google route is 404.
 * - One redirect URI: `${BETTER_AUTH_URL}/api/auth/callback/google`.
 * - PKCE and state are better-auth's (state row in `verifications`, plus a
 *   signed state cookie).
 * - The profile comes from Google's OpenID Connect userinfo endpoint, called
 *   with the access token straight after the code exchange. Only `sub`,
 *   `email`, `email_verified` and `name` are used; no picture.
 * - Tokens are never stored: nothing here calls Google's APIs afterwards, so
 *   the account hooks blank them (see `blankProviderTokens`).
 */

import type { BetterAuthPlugin } from "better-auth";
import {
  type OAuth2Tokens,
  type OAuth2UserInfo,
  validateAuthorizationCode,
} from "better-auth/oauth2";
import type { GoogleProfile as BetterAuthGoogleProfile } from "better-auth/social-providers";

export const GOOGLE_PROVIDER_ID = "google";

export interface GoogleEndpoints {
  authorization: string;
  token: string;
  userinfo: string;
}

/** Google's endpoints (the authorization and token ones are better-auth's own). */
export const GOOGLE_ENDPOINTS: GoogleEndpoints = {
  authorization: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  userinfo: "https://openidconnect.googleapis.com/v1/userinfo",
};

export interface GoogleBindings {
  /** The login origin; the redirect URI is built from it. */
  BETTER_AUTH_URL?: string;
  /** Secret: the OAuth web client's ID. */
  GOOGLE_CLIENT_ID?: string;
  /** Secret: the OAuth web client's secret. */
  GOOGLE_CLIENT_SECRET?: string;
  /**
   * Local end-to-end tests only: the origin of a fake Google
   * (apps/accounts/e2e/fake-google.ts). Ignored unless both it and
   * BETTER_AUTH_URL are plain-http localhost origins, so it can never apply
   * to a deployed Worker.
   */
  GOOGLE_OAUTH_ORIGIN?: string;
}

/** Google is on only with both halves of the OAuth client. */
export function googleConfigured(env: GoogleBindings): boolean {
  return !!env.GOOGLE_CLIENT_ID?.trim() && !!env.GOOGLE_CLIENT_SECRET?.trim();
}

function isLocalHttp(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const url = new URL(value);
    return url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
  } catch {
    return false;
  }
}

/** Google's endpoints, or the e2e fake's on a local plain-http login origin. */
export function googleEndpoints(env: GoogleBindings): GoogleEndpoints {
  if (!isLocalHttp(env.GOOGLE_OAUTH_ORIGIN) || !isLocalHttp(env.BETTER_AUTH_URL)) {
    return GOOGLE_ENDPOINTS;
  }
  const origin = new URL(env.GOOGLE_OAUTH_ORIGIN as string).origin;
  return {
    authorization: `${origin}/o/oauth2/v2/auth`,
    token: `${origin}/token`,
    userinfo: `${origin}/v1/userinfo`,
  };
}

/** The claims of Google's userinfo response this code reads. */
export interface GoogleProfile {
  sub: string;
  email?: string;
  /** A boolean, though some Google responses have used the string "true". */
  email_verified?: boolean | string;
  name?: string;
  [claim: string]: unknown;
}

/** Google's userinfo for an access token, or null when Google won't say. */
export async function fetchGoogleProfile(
  accessToken: string | undefined,
  endpoint: string,
): Promise<GoogleProfile | null> {
  if (!accessToken) return null;
  const res = await fetch(endpoint, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: "application/json" },
    redirect: "manual",
  });
  if (!res.ok) return null;
  const profile = (await res.json().catch(() => null)) as GoogleProfile | null;
  return profile && typeof profile.sub === "string" && profile.sub ? profile : null;
}

/** `email_verified` as Google means it: only a literal true counts. */
export function googleEmailVerified(profile: {
  email_verified?: boolean | string | undefined;
}): boolean {
  return profile.email_verified === true || profile.email_verified === "true";
}

/** better-auth's `socialProviders.google` for this env (call only when configured). */
export function googleProviderOptions(env: GoogleBindings) {
  const endpoints = googleEndpoints(env);
  return {
    clientId: env.GOOGLE_CLIENT_ID?.trim() ?? "",
    clientSecret: env.GOOGLE_CLIENT_SECRET?.trim() ?? "",
    // Always show Google's account chooser: people often have several.
    prompt: "select_account" as const,
    async getUserInfo(tokens: OAuth2Tokens) {
      const profile = await fetchGoogleProfile(tokens.accessToken, endpoints.userinfo);
      if (!profile) return null;
      return {
        // The provider identity is `sub` in `data` (better-auth's accountSubject).
        user: {
          name: typeof profile.name === "string" ? profile.name : "",
          email: typeof profile.email === "string" ? profile.email.toLowerCase() : null,
          emailVerified: googleEmailVerified(profile),
        },
        // Typed by better-auth as ID-token claims; userinfo carries the
        // ones read here (sub, email, email_verified, name).
        data: profile as unknown as BetterAuthGoogleProfile,
      };
    },
    // The address Google reported, kept on the account row (accounts.email)
    // for the account page. Refreshed at every Google sign-in.
    getAccountFields: (_tokens: OAuth2Tokens, user: OAuth2UserInfo) => ({
      email: user.email ?? null,
    }),
  };
}

/**
 * Points better-auth's Google provider at the e2e fake (authorization and
 * token endpoints; the userinfo call is ours). Null with the real Google.
 */
export function googleEndpointsPlugin(env: GoogleBindings): BetterAuthPlugin | null {
  const endpoints = googleEndpoints(env);
  if (endpoints === GOOGLE_ENDPOINTS) return null;
  return {
    id: "google-endpoints",
    init(ctx) {
      const provider = ctx.socialProviders.find((p) => p.id === GOOGLE_PROVIDER_ID);
      if (!provider) return;
      const createAuthorizationURL = provider.createAuthorizationURL.bind(provider);
      provider.createAuthorizationURL = async (data) => {
        const url = await createAuthorizationURL(data);
        return new URL(`${url.search}`, endpoints.authorization);
      };
      provider.validateAuthorizationCode = (data) =>
        validateAuthorizationCode({
          ...data,
          options: provider.options ?? {},
          tokenEndpoint: endpoints.token,
        });
    },
  };
}

/** Provider tokens never reach the database (plan 5.5). */
export function blankProviderTokens<T extends Record<string, unknown>>(account: T): T {
  return {
    ...account,
    accessToken: null,
    refreshToken: null,
    idToken: null,
    accessTokenExpiresAt: null,
    refreshTokenExpiresAt: null,
  };
}

/** What a refused Google sign-in reports (`?error=` on the login page). */
export const GOOGLE_EMAIL_NOT_VERIFIED_CODE = "email_not_verified";
