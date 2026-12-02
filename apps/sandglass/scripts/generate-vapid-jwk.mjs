#!/usr/bin/env node
/**
 * Prints a fresh Web Push (VAPID) signing key: a P-256 private JWK as one
 * line of JSON on stdout, and nothing else. CI pipes it straight into
 * `wrangler secret put VAPID_PRIVATE_JWK` so the key is never displayed:
 *
 *   node scripts/generate-vapid-jwk.mjs | wrangler secret put VAPID_PRIVATE_JWK
 *
 * The public key (served at /api/config) is derived from it at runtime.
 */
import { webcrypto } from "node:crypto";

const { privateKey } = await webcrypto.subtle.generateKey(
  { name: "ECDSA", namedCurve: "P-256" },
  true,
  ["sign", "verify"],
);
const { kty, crv, x, y, d } = await webcrypto.subtle.exportKey("jwk", privateKey);
process.stdout.write(`${JSON.stringify({ kty, crv, x, y, d })}\n`);
