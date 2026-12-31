# ADR 066: LDAP Sign-In on `ldapts`, Wallet Sign-In on `@noble/curves` and WebCrypto, in the Engine's Own Auth Plugins

**Status**: Accepted
**Date**: 2026-11-12
**Decision Makers**: Architecture Review
**Related**: DEC-1541 (the product shape) · [ADR-061](./061-parity-wave-1-runtime-dependency-intake.md) (D6 graded both packages in advance; D7 is the intake procedure) · [ADR-064](./064-outside-table-sources-behind-one-port.md) D4 (dial the judged address, verify the declared name) · [ADR-031](./031-vendor-foundational-dependencies-as-squashed-subtrees.md) · `docs/architecture/patterns/pre-launch-security-checklist.md`

---

## Context

DEC-1541 adds LDAP as an SSO provider kind and wallet sign-in for Ethereum and Solana. It asks
whether `ldapts`, `@noble/curves` and `@noble/hashes` may enter the binary as server-only runtime
dependencies, for their licence rows, and whether the vendored Better Auth `siwe` plugin is used as
is or only its message parser.

What was verified:

- **Packages** (npm registry, 2026-11-12): `ldapts` 9.2.0, MIT, ESM, 580,601 bytes unpacked, one
  dependency (`strict-event-emitter-types` 2.0.0, ISC, types only), published 2026-09-15. `@noble/curves`
  2.4.0, MIT, ESM, 1,590,210 bytes unpacked, depends on `@noble/hashes` **2.4.0 exactly**, published
  2026-08-27. `@noble/hashes` 2.4.0 is **already in the production closure**: Better Auth 1.7.14
  depends on it (`bun.lock`), as does `@better-auth/utils`. So the intake adds two packages:
  `ldapts` (with its types-only dependency) and `@noble/curves`.
- **`ldapts` is pure TypeScript over Node built-ins**: its bundle imports `node:assert`,
  `node:util`, `node:crypto`, `node:net`, `node:tls` and `node:events`, no native add-on, no
  install script (119,457 bytes, `dist/index.mjs`). It accepts `createConnection` and
  `createSecureConnection` hooks (`dist/index.mjs` lines 3185 to 3192) and passes
  `startTLS(options)` to `tls.connect`. That is the seam for dialling a judged address.
- **Bun's `node:tls` verifies the servername, not the dialled address** (measured under Bun 1.4.4,
  a server certificate for `ldap.test` dialled at `127.0.0.1`): `servername: 'ldap.test'` is
  authorised, `servername: 'evil.test'` and no servername are refused.
- **WebCrypto Ed25519** in Bun 1.4.4: generate, raw import of a 32-byte public key, sign and verify
  all succeed. The engine already verifies Ed25519 without a dependency
  (`src/domain/kernel/identity/ed25519.ts`, through `node:crypto`).
- **No secp256k1 and no Keccak in Bun**: `crypto.getCurves()` has four curves and no
  `secp256k1`; `createECDH('secp256k1')` fails; WebCrypto refuses `K-256`; the hashes list holds
  `sha3-*` (NIST padding), not Keccak-256.
- **`@noble/curves` works under Bun and is small once shaken**: an entry importing only
  `@noble/curves/secp256k1.js` and `keccak_256` from `@noble/hashes/sha3.js` recovered an
  Ethereum `personal_sign` address round trip correctly and bundles to 46,405 bytes minified.
- **The vendored `siwe` plugin** (`vendor/better-auth/packages/better-auth/src/plugins/siwe/index.ts`):
  it consumes the nonce atomically from Better Auth's verification table (good), checks the
  message's domain, address, chain id `> 0`, `expirationTime` and `notBefore`, then calls the
  integrator's `verifyMessage`. Its nonce lives 15 minutes (line 82). It always creates a user for
  an unknown address (line 339 onward): there is no option to refuse sign-up. It checks no chain-id
  allow list, no `uri`, no `issuedAt`. Only the plugin is exported (`better-auth/plugins/siwe`); its
  message parser is not.
- **A user's email is required**: `email: text('email').notNull().unique()`
  (`src/infrastructure/auth/better-auth/schema-tables.ts:35`).

## Decision

### D1 — `ldapts`: accepted, confined to one adapter

`ldapts` 9.2.0 enters as a runtime dependency, imported only by
`src/infrastructure/auth/ldap/`, the adapter behind an `LdapDirectory` port that the LDAP provider
of the engine's auth plugin calls. Rules of the adapter:

- **Dial the judged address.** The host is resolved and judged once by `judgeSocketAddress`
  (ADR-064 D4). `createSecureConnection` dials that address with `servername` set to the declared
  host; for `ldap://` with StartTLS, `createConnection` dials the address and `startTLS` receives
  the same `servername` and `ca`. `rejectUnauthorized` is always true. Plain LDAP (no TLS before the
  first bind) is refused by the config decoder and asserted again by the adapter, which binds only
  on a TLS socket.
- **Scope per attempt.** One sign-in attempt is one scoped client: acquired with
  `Effect.acquireRelease` in the request's scope, released by `unbind()` and a socket destroy on
  every exit, timeout and interruption included. No pool, no `autoRebind`, no reconnect: a
  directory sign-in is rare, and a pooled connection would carry a previous user's bind state.
- **Timeouts that close the socket**: `connectTimeout` 5 s and `timeout` 10 s in `ldapts`, and an
  Effect timeout around the whole attempt whose release destroys the socket (standing rule E6).
- **Order**: refuse an empty password (DEC-1541 point 2) before any connection; bind as the service
  account; search with the escaped filter, size limit 2 (zero or several entries refuse); bind as
  the entry's DN with the typed password; read groups; unbind.
- **Escaping as kernel helpers**: `src/domain/kernel/sanitize/ldap-escape.ts` with
  `escapeLdapFilterValue` (RFC 4515: `*`, `(`, `)`, `\`, NUL, and every non-ASCII byte as `\XX`) and
  `escapeLdapDnValue` (RFC 4514: leading `#` and space, trailing space, `,+"\<>;=` and NUL), unit
  tested against the RFCs' examples and an injection corpus. A DN read from the directory and placed
  in a group filter is filter-escaped too. The typed username is never placed in a DN.
- **Answers**: every failure (no entry, several entries, wrong password, directory down, timeout)
  answers the same refusal, counts in the sign-in address budget, and is logged with its cause
  (rule E6), without the password and with the username redacted as the auth logs already do.

### D2 — `@noble/curves`: accepted for secp256k1 only; Solana needs nothing

`@noble/curves` 2.4.0 enters as a runtime dependency, imported only as
`@noble/curves/secp256k1.js`, with `keccak_256` from `@noble/hashes/sha3.js`, and only by
`src/infrastructure/auth/wallet/ethereum-signature.ts`. Signature recovery: the EIP-191 prefix,
Keccak-256, `recoverPublicKey` with the recovery byte (27/28 or 0/1 normalised), the address as the
last 20 bytes of the Keccak of the uncompressed key, compared in checksum form. The adapter refuses a
high-`s` signature itself rather than relying on a library default. Solana uses the existing Ed25519 verifier and a base58
decoder in `src/domain/kernel/format/` (pure, tested against the Bitcoin alphabet vectors). Neither
package can reach an island: islands may not import infrastructure, and an ESLint
`no-restricted-imports` entry names both packages for every path but the wallet adapter.

The library is audited (its README cites a 2024-09 Cure53 audit and a 2023-09 Kudelski one), has no dependency beyond `@noble/hashes`,
and is the same author and release train as the `@noble/hashes` and `@noble/ciphers` Better Auth
already ships.

### D3 — Better Auth integration: one engine plugin per sign-in kind

Better Auth 1.7.14 has no LDAP plugin, and the engine adds sign-in kinds as its own plugins in
`src/infrastructure/auth/better-auth/plugins/`: `ldap` (endpoint, the provider's role mapping,
session through the internal adapter) and `wallet` (both chains).

### D4 — The vendored `siwe` plugin is not used; its design is followed

The request offered "as is" or "only its message parser". Neither works: the parser is not
exported, and the plugin as is cannot honour three rules of DEC-1541. It creates a user for every
unknown address (no way to refuse sign-up without checking the address before the signature, which
would tell a stranger which addresses hold accounts), it has no chain-id allow list, and it checks
neither `uri` nor `issuedAt`. The engine's `wallet` plugin therefore:

- issues and consumes nonces exactly as `siwe` does, through `internalAdapter`'s verification
  values, so a nonce is single-use and atomic across processes (it lives in the database, ADR-065);
- parses EIP-4361 messages and Sign-In With Solana messages with a parser in
  `src/domain/kernel/identity/` (pure, tested against the EIP's examples);
- verifies the signature FIRST, then checks domain, `uri`, chain id in the declared list, nonce,
  `issuedAt` within five minutes, `expirationTime` and `notBefore`, then looks the address up, and
  refuses an unknown address when `signUp: false` with the same answer as a bad signature;
- never calls a chain node: no EIP-1271, no ENS (DEC-1541 point 4);
- stores wallet addresses in its own table (`wallet_address`: user, chain, address, chain id,
  created at), added by a Drizzle migration on both dialects.

### D5 — Amendments required of the product owner

1. **DEC-1541 point 3**, "Ethereum rides on the vendored `siwe` plugin": the engine's own `wallet`
   plugin serves both chains, following `siwe`'s nonce design; the vendored plugin is not used
   (D4).
2. **DEC-1541 point 4**, "an account created by wallet sign-in has no email": the user model
   requires one. Such an account carries a placeholder under the reserved `.invalid` domain
   (`<address>@wallet.invalid`), never shown as an email, never sent to (the mailer refuses
   `.invalid` recipients), and replaced through the ordinary verification when the person adds a
   real one. The nonce's five minutes are enforced on the message's `issuedAt`, which must be
   present; the stored nonce itself may live longer and stays single-use.

## Gates

| Gate                                                                                                                                                                     | Enforces                                                      | Exists?            | Built in                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- | ------------------ | ------------------------------------- |
| ESLint `no-restricted-imports`: `ldapts` only in `infrastructure/auth/ldap/**`; `@noble/curves` and `@noble/hashes` only in `infrastructure/auth/wallet/**`              | D1, D2                                                        | must be built      | `SSOX-1`, `AUTHX-4`                   |
| `Outbound Socket Census` (ADR-064)                                                                                                                                       | D1: the LDAP dial takes its address from `judgeSocketAddress` | built by `EXTDB-1` | the earlier of `EXTDB-1` and `SSOX-1` |
| Kernel unit tests: LDAP escaping, base58, EIP-4361 and SIWS parsing                                                                                                      | D1, D2, D4                                                    | must be built      | `SSOX-1`, `AUTHX-4`                   |
| A unit test that the mailer refuses `.invalid`                                                                                                                           | D5.2                                                          | must be built      | `AUTHX-4`                             |
| `Third-Party License Drift`, `Dependency Audit`, Knip                                                                                                                    | the intake                                                    | exist              | both                                  |
| E2E: LDAP against a directory container (TLS by IP with a name, StartTLS, empty password refused, injection refused); wallet sign-in with fixed test keys on both chains | D1 to D4                                                      | must be built      | `SSOX-1`, `AUTHX-4`                   |

## Intake (one `build(deps):` commit each, by the toolchain owner, first in its slice)

**`AUTHX-4`** (first, as DEC-1541 orders): `bun add --exact @noble/curves@2.4.0`. `@noble/hashes`
stays at 2.4.0 through the exact pin `@noble/curves` declares, deduplicated with Better Auth's;
it becomes a direct dependency too (`bun add --exact @noble/hashes@2.4.0`), since the adapter imports
it. Then `bun run build:licenses` and commit `embedded-licenses.generated.json` alone (one new row,
`@noble/curves`, MIT); the licence and audit drift checks; a row in the Utilities table of
`docs/infrastructure/dependency-sustainability.md`.

**`SSOX-1`**: `bun add --exact ldapts@9.2.0`; the same steps (two rows: `ldapts`, MIT, and
`strict-event-emitter-types`, ISC, a types-only package that bundles to nothing). A smoke of `ldaps://` and StartTLS through
`bun run build:binary` and the compiled binary, reported in the hand-back, as ADR-061 D6 asked.

Neither is vendored (ADR-031 vendors foundational dependencies only), neither has an install
script, so `"trustedDependencies": []` stays empty. No Core Stack row: neither is a library several
features build on.

## Consequences

- LDAP sign-in and wallet sign-in are both offered.
- The engine owns one more sign-in protocol parser (EIP-4361 and SIWS) instead of using Better
  Auth's; it is small, pure and tested against the specifications' examples.
- One production package (`@noble/curves`) and two (`ldapts`, a types-only dependency) enter.

## Alternatives refused

- **An LDAP client and secp256k1 recovery written in house** (DEC-1541 option 2): BER encoding,
  StartTLS, referrals and paged results for LDAP, and constant-time elliptic-curve arithmetic,
  are where an in-house implementation fails quietly. Audited libraries are the safer choice.
- **Refusing both** (option 3): neither sign-in would be offered.
- **The `siwe` plugin with an after-hook deleting unwanted sign-ups**: creates and deletes accounts
  (audit noise, races); D4.

## Order of the first slice

D5's amendments to DEC-1541 come before its criteria. Then the intake commit, the kernel helpers with
their vectors, the adapter, and the plugin. `AUTHX-4` comes before `SSOX-1`.

## Review

**Review date**: 2027-05-12, or at the next major version of either package, whichever comes first.
