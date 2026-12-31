# Wallet Sign-In

> **Feature Area**: Authentication: Strategy Configuration
> **Schema**: `src/domain/models/app/auth/strategies/strategy.ts` (`WalletStrategySchema`), wire contracts in `src/domain/models/api/auth/auth.ts`
> **API Routes**: `POST /api/auth/wallet/nonce`, `POST /api/auth/sign-in/wallet`
> **E2E Specs**: `specs/authentication/wallet-sign-in.spec.ts`
> **Decision**: DEC-1541 (amended by A1), DEC-1548 (amended by A1, A2 and A3); ADR-066 D2 to D5
> **Status**: `[x]` Complete — sign-in on both chains.

---

## Overview

Some communities identify their members by the wallet they hold rather than by an address: the collectors of a print studio's editions, the members of a cooperative that keeps its shares on a chain, the contributors to an open project paid in tokens. Supabase, Thirdweb and Privy let such a person sign in by signing a short message with the wallet, as EIP-4361 ("Sign-In with Ethereum") and its Solana counterpart describe. Sovrium offers the same, checked entirely on the server: the signature is verified with the app's own code, the message must name this app and a nonce this app issued, and no chain node is called, so nothing leaves the server and no outside service decides who signs in.

### Competitive Landscape

| Platform     | Implementation                                                            | Strengths                       | Limitations                                                            |
| ------------ | ------------------------------------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------- |
| **Supabase** | Web3 sign-in for Ethereum (EIP-4361) and Solana, through its auth service | Both chains, standard messages  | Runs in Supabase's auth service; a rate limit per project              |
| **Thirdweb** | Wallet connection and Sign-In with Ethereum, many chains                  | Smart-wallet support            | Contract wallets are verified through a chain node the vendor provides |
| **Privy**    | Embedded wallets and external wallets, linked to an account               | Wallet and email on one account | Hosted service; keys and accounts live with the vendor                 |
| **Auth0**    | Sign-In with Ethereum as a marketplace connection                         | Fits an existing Auth0 tenant   | Ethereum only, a third-party connection                                |

### Sovrium Approach

- **One strategy, two chains.** `type: wallet` lists the chains it accepts: `ethereum`, `solana` or both.
- **The message names this app.** Its domain is this app's host, its URI an address of this app, its nonce one this app issued and has not seen used, its Ethereum chain id one the strategy lists, and it was issued in the last five minutes.
- **Checked on the server, with no chain call.** The signature is verified first, then the message, then the address is looked up. A contract wallet, whose signature can only be checked by calling a chain node, is not accepted; neither are name lookups (ENS).
- **No email address.** An account made by a wallet holds the wallet's address and no email; it receives no mail until its owner adds an address through the ordinary confirmation.
- **Free in self-hosted mode**, like every other way in.

---

## US-AUTH-WALLET-SIGN-IN: Sign in with an Ethereum or Solana wallet

**As a** developer of an app whose members are known by the wallet they hold,
**I want to** let them sign in by signing a message with an Ethereum or a Solana wallet, checked on my own server,
**so that** they join and come back without an email address or a password, and no outside service decides who gets in.

### Configuration

```yaml
auth:
  allowSignUp: true
  defaultRole: member
  strategies:
    - type: emailAndPassword
    - type: wallet
      chains: [ethereum, solana] # required: one or both, each once
      ethereumChainIds: [1, 8453] # optional, only with ethereum: 1 by default
      allowSignUp: true # optional: auth.allowSignUp by default
```

### The two requests

1. `POST /api/auth/wallet/nonce` with `{ "chain": "ethereum" }` answers `{ "nonce": "…" }`: letters and digits, usable once.
2. The client writes the message, the wallet signs it, and `POST /api/auth/sign-in/wallet` sends `{ "chain", "message", "signature" }`. A sign-in that succeeds answers as every sign-in does and sets the session cookie.

An Ethereum message, as EIP-4361 writes it:

```text
atelier-lumen.example wants you to sign in with your Ethereum account:
0x2c7536E3605D9C16a7a3D7b1898e529396a65c23

Sign in to the Atelier Lumen collectors' area.

URI: https://atelier-lumen.example/
Version: 1
Chain ID: 1
Nonce: k3Tq9WmZ2xLp7RbA
Issued At: 2026-11-15T10:42:07.000Z
```

A Solana message has the same lines, with `Solana account` in the header, the base58 address, and no `Chain ID` line. The Ethereum signature is the 65-byte `personal_sign` signature in `0x`-prefixed hex; the Solana one is the 64-byte Ed25519 signature of the message's UTF-8 bytes, in base58.

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                                                                                                                                     | Status |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-AUTH-WALLET-001        | Validation refuses a wallet strategy listing no chain, a chain twice, a chain it does not know, or Ethereum chain ids without Ethereum, naming the key                                                                                                                                                                        | ✅     |
| API-AUTH-WALLET-002        | An Ethereum wallet signs a message carrying a nonce the app issued, and the sign-in opens a session on a new account with no email address, named after the wallet, holding the default role, and a second sign-in reaches the same account                                                                                   | ✅     |
| API-AUTH-WALLET-003        | A Solana wallet signs a Sign-In With Solana message, and the sign-in opens a session on a new account holding the base58 address and no email address                                                                                                                                                                         | ✅     |
| API-AUTH-WALLET-004        | A message for another site, a URI on another origin, a chain id the strategy does not list, a spent or never-issued nonce, a message issued more than five minutes ago or past its expiration time, and a signature by another wallet are each refused with the same 401 answer, and none opens a session or makes an account | ✅     |
| API-AUTH-WALLET-005        | With the strategy closed to sign-up, a well-signed message from an address with no account gets exactly the answer a bad signature gets and makes no account, while an address that already has an account signs in                                                                                                           | ✅     |
| API-AUTH-WALLET-006        | The 21st wallet sign-in from one client address within the window is refused with 429 before its signature is read, even a well-signed one, and opens no session                                                                                                                                                              | ✅     |
| API-AUTH-WALLET-007        | An app without the wallet strategy answers 404 to a nonce and to a wallet sign-in, and an app listing only Ethereum answers 404 to a Solana nonce, as to a route that does not exist                                                                                                                                          | ✅     |
| API-AUTH-WALLET-008        | Without BASE_URL, on a server listening on every address, a nonce or a sign-in carrying the host of another site answers 404 and opens no session, and the start log says so once                                                                                                                                             | ✅     |
| API-AUTH-WALLET-009        | A Solana sign-in naming a public key of small order, such as the identity point, is refused with the one 401 whatever its signature, and makes no account                                                                                                                                                                     | ✅     |
| API-AUTH-WALLET-010        | A first sign-in naming a listed chain id above 2^31 opens a session and keeps that chain id, while a message naming an unlisted chain id that large is refused with the one 401, leaves no account behind, and the same address then signs in on chain 1                                                                      | ✅     |
| API-AUTH-WALLET-011        | Five first sign-ins of one address sent at once, each with its own nonce, each answer 200 or the one 401 and never 500, and leave exactly one account holding the address                                                                                                                                                     | ✅     |
| API-AUTH-WALLET-012        | A Solana message whose Chain ID line names a cluster, as mainnet or solana:devnet, signs in, while one naming anything else does not read and answers 400                                                                                                                                                                     | ✅     |
| API-AUTH-WALLET-013        | A message whose header writes a scheme is read only when that scheme is the one the app answers on: another scheme gets the one 401 and opens no session, while its own signs in                                                                                                                                              | ✅     |
| API-AUTH-WALLET-014        | Without BASE_URL, on a server listening beyond this machine, the wallet routes are off whatever host a request carries, its own machine's included, and the start log says wallet sign-in is off until BASE_URL is set                                                                                                        | ✅     |
| API-AUTH-WALLET-015        | In dev mode without BASE_URL, on a server listening on this machine only, a nonce or a sign-in carrying a forwarding header answers 404, while one without is served                                                                                                                                                          | ✅     |
| API-AUTH-WALLET-016        | A sign-up automation fired by a first wallet sign-in reads the account with no email address and the wallet name, and fires once                                                                                                                                                                                              | ✅     |
| API-AUTH-WALLET-017        | A plain start without BASE_URL, listening on this machine, keeps wallet sign-in off: reached through a relay on the same machine that adds no header, a nonce and a sign-in answer 404, and the start log says it is off until BASE_URL is set                                                                                | ✅     |
| API-AUTH-WALLET-018        | On a Unix-socket listener without BASE_URL, dev mode included, a nonce and a sign-in answer 404, and the start log says wallet sign-in is off until BASE_URL is set                                                                                                                                                           | ✅     |
| API-AUTH-WALLET-019        | Without BASE_URL, wallet sign-in answers in dev mode on this machine and says so at start, while the same server started without dev mode answers 404 and says it is off                                                                                                                                                      | ✅     |
| API-AUTH-WALLET-020        | With BASE_URL set, on a server listening on every address, wallet sign-in answers at that origin: a message naming it signs in, and one naming the address the request reached is refused with the one 401                                                                                                                    | ✅     |
| API-AUTH-WALLET-REGRESSION | A collector signs in with her Ethereum wallet and another with his Solana wallet, while messages the app did not prepare, closed sign-up and the rate ceiling refuse alike                                                                                                                                                    | ✅     |

### Behaviour

- **The order of the checks**: the signature first, then the message (domain, URI, chain id, nonce, issue time, expiration and not-before times), then the address. Every refusal past the body's shape answers `401` with one body, so an answer never tells whether an address holds an account.
- **The domain** is the authority of `BASE_URL` (its host and port); **the URI** is an address on that origin; a scheme written before the domain, which the message may leave out, must be the one of that origin. **Wallet sign-in needs `BASE_URL`.** Without it, the two routes answer only in a development session the operator started on purpose: dev mode (`SOVRIUM_DEV_MODE=on`, which `sovrium dev` and the template preview set), on a server listening on its own machine alone (a loopback bind: `localhost`, `127.0.0.0/8` or `::1`, with no Unix-socket listener and no `TRUSTED_PROXY_HOPS`), to a request whose host is `localhost`, `127.0.0.1` or `[::1]` and that carries no forwarding header. A plain `sovrium start`, the desktop app, a container and a Unix-socket listener without `BASE_URL` keep wallet sign-in off. Every request it does not serve answers 404, and the start log says which case applies. The origin a message must name is never taken from a header a caller writes.
- **The nonce** is issued by the app, used once, and stored in the database, so it is spent across processes; the message's `Issued At` must be present and at most five minutes old, whatever the nonce's own lifetime.
- **The account**: a first sign-in from an address with no account makes one while sign-up is open for the strategy, holding `auth.defaultRole`, no email address, and the name `0x1234…abcd` (the first six and last four characters of the address; four and four for Solana). The next sign-in from that address reaches the same account. An Ethereum address is compared in its checksum form and kept in lower case; a Solana address is kept as base58.
- **No mail reaches a wallet account**: every reader reads its address as empty, and no password-reset, sign-in link, invitation or notification is sent to it, until its owner adds an address through the ordinary confirmation.
- **Limits**: the nonce route and the sign-in route each allow 20 requests per client address per window, counted before the signature is read.
- **Chain ids**: an Ethereum message names a decimal chain id, refused unless the strategy lists it (each listed id is a positive whole number up to 9007199254740991, the largest a message can carry exactly). A Solana message may carry a `Chain ID` line naming a cluster: `mainnet`, `devnet`, `testnet` or `localnet`, with or without the `solana:` prefix; a key signs the same way on every cluster, so any of them is read, and anything else does not read.
- **Keys of small order**: a Solana public key of small order, which no wallet holds, is refused before its signature is read, as is a key or a signature not written in its one canonical form.
- **A first sign-in is one step**: the account and its wallet address are written together or not at all, so a refused or failed first sign-in leaves nothing behind, and two first sign-ins of one address at once end on one account.
- **Not supported**: contract wallets (EIP-1271), whose signature only a chain can check, are refused with the one 401; name lookups (ENS), other chains, linking a wallet to an account opened another way, and any read from a chain.

#### Unit-level contracts (covered by unit tests, not E2E)

- The EIP-4361 and Sign-In With Solana parsers (`src/domain/kernel/identity/`) read the EIP's own examples, refuse a missing or repeated line, and refuse an Ethereum address not in its checksum form.
- The base58 decoder (`src/domain/kernel/format/`) passes the Bitcoin alphabet vectors and refuses a character outside it.
- The Ethereum check normalises the recovery byte (27 or 28, 0 or 1), refuses a high-`s` signature, and compares the recovered address in checksum form; a signature that is not 65 bytes is refused before recovery.
- An unknown address under closed sign-up and a bad signature return the same value from one function, so the route cannot answer them differently.
- The placeholder a wallet account carries is under the reserved `.invalid` domain, its local part the lower-case hex of the address bytes; the readable-address function reads it as no address, and the mailer refuses an `.invalid` recipient.
- `/sign-in/wallet` is one of the sign-in paths the audit log and the auth events read, so a wallet sign-in is recorded as a sign-in like any other.
- The Solana check refuses the eight public keys of small order and any public key, `R` or `S` not in canonical form (`S` at or above the group order) before verifying, with the RFC 8032 test vectors accepted and the identity-point forgery refused.
- A first sign-in writes the account and its `wallet_address` row in one transaction; `chain_id` holds any listed id (a `bigint` column) and is written for Ethereum only, empty for Solana; when the placeholder address is already taken, the account holding it is the one signed in, and no account is left without its address.
- A first sign-in writes no warning and no error to the log: the account is created without an id of the caller's choosing.
- The sign-up side effects of a first wallet sign-in (organisation membership, the `signUp` automations and events) run only once the account and its wallet address are both written; a first sign-in that fails fires none of them.
- The compensation that removes an incomplete account deletes it in one statement, and only while no wallet address row holds it, so it never removes an account another first sign-in completed.
- Both wallet routes run the auth library's origin check, as its own sign-in routes do.
- The two routes have rows in the per-address limiter's table, and the limiter census fails on a sign-in route without one.

### Implementation References

- **Schema**: `src/domain/models/app/auth/strategies/strategy.ts` (`WalletStrategySchema`); wire contracts `src/domain/models/api/auth/auth.ts`
- **Dependencies**: ADR-066 D2 (`@noble/curves` for secp256k1 only, `@noble/hashes` for Keccak-256; Solana on WebCrypto Ed25519)
- **Sign-up rules**: `registration-control.md`
- **E2E Spec**: `specs/authentication/wallet-sign-in.spec.ts`
