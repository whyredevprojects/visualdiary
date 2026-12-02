# @workspace/push

Web Push for the apps' Workers and browsers, on WebCrypto with no
dependencies (lifted from Tidemark; Sandglass is the second consumer).

| Entry                    | What                                                                                                                                                               | Runs in                    |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------- |
| `@workspace/push/server` | VAPID JWT signing (RFC 8292), aes128gcm payload encryption (RFC 8291), `sendOne`, and `deviceUpdateFor` (what a push service's answer means for the stored device) | Worker                     |
| `@workspace/push/shared` | `PushPayload`, the push-service host allowlist (`isAllowedPushEndpoint`)                                                                                           | anywhere                   |
| `@workspace/push/client` | `detectPushSupport`, `deviceLabel`, `urlBase64ToUint8Array`                                                                                                        | browser (pure, injectable) |

Storage stays in each app: it owns its `push_subscriptions` table and
applies the `DeviceUpdate` returned for each send (see
`apps/tidemark/src/worker/push/send.ts`). Product copy ("add to Home Screen
first") also stays in the app.

Consumed as TypeScript source. An app adds the `src/server`, `src/shared`
or `src/client` directory it imports to the `include` of the tsconfig
project that reaches it.
