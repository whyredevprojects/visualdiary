/**
 * A software WebAuthn authenticator for the API tests: a P-256 key made with
 * WebCrypto, `none` attestation, and the CBOR/authenticatorData encoding a
 * real one produces. It answers the options the Worker hands out, so a full
 * registration and sign-in run against the real passkey plugin in workerd.
 * docs/accounts/passkeys-research.md, section 5.
 */

const enc = new TextEncoder();

export function b64url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

async function sha256(data: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", data));
}

/* ── The little CBOR a `none` attestation needs ─────────────────────────── */

type Cbor = number | string | Uint8Array | Map<number | string, Cbor>;

function head(major: number, length: number): Uint8Array {
  if (length < 24) return Uint8Array.of((major << 5) | length);
  if (length < 0x100) return Uint8Array.of((major << 5) | 24, length);
  return Uint8Array.of((major << 5) | 25, length >> 8, length & 0xff);
}

function cbor(value: Cbor): Uint8Array {
  if (typeof value === "number") return value >= 0 ? head(0, value) : head(1, -1 - value);
  if (typeof value === "string") {
    const bytes = enc.encode(value);
    return concat(head(3, bytes.length), bytes);
  }
  if (value instanceof Uint8Array) return concat(head(2, value.length), value);
  return concat(head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v)]));
}

/* ── ECDSA: WebCrypto's raw r|s signature as the DER WebAuthn uses ─────── */

function derInteger(bytes: Uint8Array): Uint8Array {
  let i = 0;
  while (i < bytes.length - 1 && bytes[i] === 0) i++;
  let trimmed: Uint8Array = bytes.slice(i);
  if ((trimmed[0] ?? 0) & 0x80) trimmed = concat(Uint8Array.of(0), trimmed);
  return concat(Uint8Array.of(0x02, trimmed.length), trimmed);
}

function derSignature(raw: Uint8Array): Uint8Array {
  const body = concat(derInteger(raw.slice(0, 32)), derInteger(raw.slice(32)));
  return concat(Uint8Array.of(0x30, body.length), body);
}

/* ── The authenticator ──────────────────────────────────────────────────── */

const UP = 0x01;
const UV = 0x04;
const BE = 0x08;
const BS = 0x10;
const AT = 0x40;

export interface CeremonyOptions {
  /** The page's origin as the browser would report it. */
  origin?: string;
  /** Set the user-verified flag (a fingerprint, face or PIN was checked). */
  userVerified?: boolean;
  /** Use this RP ID instead of the one in the options. */
  rpId?: string;
}

interface CreationOptions {
  challenge: string;
  rp: { id: string };
  user: { id: string };
}

interface RequestOptions {
  challenge: string;
  rpId: string;
}

export class SoftAuthenticator {
  private keys!: CryptoKeyPair;
  readonly credentialId = crypto.getRandomValues(new Uint8Array(16));
  userHandle = "";

  constructor(
    private readonly defaults: { origin: string; aaguid?: Uint8Array } = {
      origin: "https://accounts.deskdrawer.work",
    },
  ) {}

  get id(): string {
    return b64url(this.credentialId);
  }

  private flags(userVerified: boolean): number {
    return UP | BE | BS | (userVerified ? UV : 0);
  }

  private clientData(type: string, challenge: string, origin: string): Uint8Array {
    return enc.encode(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  }

  /** navigator.credentials.create: a RegistrationResponseJSON. */
  async create(options: CreationOptions, ceremony: CeremonyOptions = {}) {
    this.keys = (await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, [
      "sign",
      "verify",
    ])) as CryptoKeyPair;
    this.userHandle = options.user.id;
    const jwk = (await crypto.subtle.exportKey("jwk", this.keys.publicKey)) as JsonWebKey;
    const fromB64url = (s: string) =>
      Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));
    const coseKey = cbor(
      new Map<number, Cbor>([
        [1, 2], // kty: EC2
        [3, -7], // alg: ES256
        [-1, 1], // crv: P-256
        [-2, fromB64url(jwk.x ?? "")],
        [-3, fromB64url(jwk.y ?? "")],
      ]),
    );
    const rpIdHash = await sha256(enc.encode(ceremony.rpId ?? options.rp.id));
    const authData = concat(
      rpIdHash,
      Uint8Array.of(this.flags(ceremony.userVerified ?? true) | AT),
      Uint8Array.of(0, 0, 0, 0),
      this.defaults.aaguid ?? new Uint8Array(16),
      Uint8Array.of(this.credentialId.length >> 8, this.credentialId.length & 0xff),
      this.credentialId,
      coseKey,
    );
    const attestationObject = cbor(
      new Map<string, Cbor>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", authData],
      ]),
    );
    const clientDataJSON = this.clientData(
      "webauthn.create",
      options.challenge,
      ceremony.origin ?? this.defaults.origin,
    );
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64url(clientDataJSON),
        attestationObject: b64url(attestationObject),
        transports: ["internal"],
      },
    };
  }

  /** navigator.credentials.get: an AuthenticationResponseJSON. */
  async get(options: RequestOptions, ceremony: CeremonyOptions = {}) {
    const rpIdHash = await sha256(enc.encode(ceremony.rpId ?? options.rpId));
    const authData = concat(
      rpIdHash,
      Uint8Array.of(this.flags(ceremony.userVerified ?? true)),
      // Synced passkeys report 0; the counter is decorative.
      Uint8Array.of(0, 0, 0, 0),
    );
    const clientDataJSON = this.clientData(
      "webauthn.get",
      options.challenge,
      ceremony.origin ?? this.defaults.origin,
    );
    const signed = concat(authData, await sha256(clientDataJSON));
    const raw = new Uint8Array(
      await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, this.keys.privateKey, signed),
    );
    return {
      id: this.id,
      rawId: this.id,
      type: "public-key",
      authenticatorAttachment: "platform",
      clientExtensionResults: {},
      response: {
        clientDataJSON: b64url(clientDataJSON),
        authenticatorData: b64url(authData),
        signature: b64url(derSignature(raw)),
        userHandle: this.userHandle,
      },
    };
  }
}
