# ADR 061: Runtime Dependency Intake for Tool Parity

**Status**: Accepted
**Date**: 2026-11-10
**Decision Makers**: Architecture Review
**Related**: [ADR-040](./040-document-rendering-engines.md) D7 (licence rules for document engines) · `docs/infrastructure/dependency-sustainability.md` (Utilities table) · `scripts/drift/check-third-party-licenses.ts` · `knip.config.ts` (`ignoreDependencies`)

---

## Context

New features need new runtime dependencies. The toolchain owner accepts or refuses each one, pins it
and checks its licence before the work that needs it starts. Four
packages and one ruling (PGP) are decided here, and a further list is graded in advance so that work can
be planned around a refusal.

Criteria, applied to every candidate: the licence against the project's (BSL 1.1 today, Apache 2.0
at the change date, a move to open source under evaluation), maintenance, size, Bun and
compiled-binary compatibility, whether Bun or the current stack already covers the need, and
supply-chain exposure (dependency count, install scripts, published advisories).

## Decision

### D1 — Verdicts

| Slice                 | Package           | Verdict                        | Pin (exact)                              | Reason                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------- | ----------------- | ------------------------------ | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GATE-4`              | `mmdb-lib`        | **Accept, installed**          | `3.0.5`                                  | MIT, zero dependencies, no install script, 36 KB. Pure JS over a `Buffer`; nothing in Bun reads the MaxMind format. 3.0.5 is one day old at intake but was diffed against 3.0.3: it adds decode budgets (values, depth, payload size) and refuses pointer-to-pointer, which is the hardening a file read at boot should have. MaxMind's own `maxmind` wraps this same library |
| `STEPX-5`, `STEPX-11` | `fast-xml-parser` | **Accept, installed**          | `5.11.2`                                 | MIT. Already in the production closure at exactly 5.11.2 through `@better-auth/sso`, so the direct pin adds no package and dedupes. 5.12.0 (7 days old) is skipped for that reason, not for a defect                                                                                                                                                                          |
| `STEPX-8`             | `ssh2`            | **Accept, installed, with D3** | `1.17.0` (+ `@types/ssh2` `1.15.6`, dev) | MIT, two runtime dependencies. Already in the lockfile at 1.17.0 (dev, through `testcontainers`), so no new version enters the tree. Single maintainer, last release 2025-08: a mature protocol library, not an abandoned one. Works under Bun and in the compiled binary on its pure-JS path (D3)                                                                            |
| `STEPX-8`             | `basic-ftp`       | **Accept, installed**          | `6.2.6`                                  | MIT, zero dependencies, 158 KB. 6.2.6 is pinned although it is six days old, because 6.2.1 to 6.2.6 each fix a published advisory (the last, GHSA-2w5v-vj22-jp27, is a path traversal in `downloadToDir()`), and releases carry npm provenance since 6.2.5. The advisory rate is a maintenance signal in both directions: see D4                                              |
| `STEPX-6`             | AES               | **No dependency**              | —                                        | WebCrypto `AES-GCM` / `AES-CBC` / `AES-CTR` in Bun covers it                                                                                                                                                                                                                                                                                                                  |
| `STEPX-6`             | `openpgp`         | **Refuse**                     | —                                        | D2                                                                                                                                                                                                                                                                                                                                                                            |

No version installed here has a published advisory (npm bulk advisory API and `bun audit`,
2026-11-10). None adds an install script beyond what the lockfile already ran: `ssh2` and its
optional `cpu-features` are on Bun's default trusted list and were already built for
`testcontainers`.

### D2 — openpgp is refused: `STEPX-6` ships AES only

`openpgp` is LGPL-3.0-or-later. The LGPL lets a proprietary or source-available program link the
library only on condition that the user can replace the library with a modified version and run
the program against it (LGPL-3.0 §4: "Combined Works", with the corresponding application code or
a shared-library mechanism). Sovrium ships as one `bun build --compile` executable whose JavaScript
is a single minified bundle: there is no separate library file to swap, and providing relinkable
object code means shipping and maintaining a second, unbundled distribution for every target. One
feature is not worth that obligation.

This is the same line the project already holds. ADR-040 D7 skips HEIC because "the free decoder
is LGPL", and the `Third-Party License Drift` gate treats any (L)GPL package in the production
closure as needing review rather than attribution alone.

Consequence: `STEPX-6` ships AES encrypt and decrypt only. Reopen only if a permissively licensed OpenPGP implementation of
comparable maturity appears; none does today.

### D3 — ssh2 in the compiled binary: what was measured, and what `STEPX-8` must do

> **Amended by [A2](#a2-2026-11-11--the-native-add-on-guard-lands-ahead-of-the-import-amends-d3)** (2026-11-11): the
> guard landed before the import, `--external` with a wildcard does keep both add-ons out, and
> no install builds them any more.

Measured on darwin-arm64, Bun 1.4.4, 2026-11-10, with an in-process `ssh2` `Server` and a `Client`
writing a file over SFTP (curve25519-sha256 key exchange, `aes128-gcm@openssh.com`, ed25519 host
key):

- **Under Bun, ssh2 always runs its pure-JS crypto.** Its two native addons never load:
  `sshcrypto.node` is a `nan` module ("symbol `napi_register_module_v1` not found"), and
  `cpufeatures.node` is built against Node's ABI 127 where Bun requires 147. `bindingAvailable`
  is `false` in `bun` and in the compiled binary alike. The SFTP round trip succeeds in both.
- **`bun build --compile` embeds whatever `.node` files exist at build time**, for the HOST
  platform, into every target it builds. They are dead weight (about 175 KB) and, for a
  cross-compiled target, the wrong architecture. `ssh2` loads both inside `try { } catch {}`, so a
  failed load is harmless at runtime.
- **`--external` does not stop it.** `--external=cpu-features` and `--external=*.node` produced
  byte-identical binaries: the flags are not honoured for these requires under `--compile`.
- **One state breaks the build**: `cpu-features` installed but its `build/Release/cpufeatures.node`
  absent (a build machine where the native compile failed but the package stayed). Its own
  `require('../build/Release/cpufeatures.node')` is not wrapped, and the bundler stops with
  `Could not resolve`. With `cpu-features` absent altogether, or present and built, the compile
  succeeds and the binary works.

`STEPX-8`'s implementer therefore lands, in the slice's commit series:

1. A static `import { Client } from 'ssh2'` in the infrastructure adapter only (never in a layer
   the island bundle can reach), and the removal of `ssh2` and `@types/ssh2` from Knip's
   `ignoreDependencies`.
2. A test double built on `ssh2`'s own `Server` class (it needs no external SSH server and no
   container), which is how the measurement above ran.
3. A proof run of `bun run build:binary` and one SFTP transfer through the built binary, reported
   in the slice's hand-back.

The toolchain owner adds, when that import lands, a build-time guard in
`scripts/build/build-binary.ts` that names the `cpu-features`-without-addon state instead of
letting the bundler's `Could not resolve` surface minutes into a release build. It is not added
now: it would guard a graph that does not import `ssh2` yet.

### D4 — Constraints the slices inherit

- **basic-ftp**: never call `downloadToDir()` / `uploadFromDir()` with a path that the remote side
  or the record controls; transfer one named file per step. The host goes through the same outbound
  egress guard as every other connection step.
- **fast-xml-parser**: parse with `processEntities: false` unless a slice needs entities, and cap
  the input size before parsing. An RSS feed and an XML step's input are untrusted.
- **mmdb-lib**: the database file is the operator's, named in the environment like every other
  infrastructure input, and read at boot and on change. A file that fails to open disables the
  country block with a logged cause; it does not crash the server.
- Each package is imported only from `src/infrastructure/`; none of them may reach a client island.

### D5 — Installed ahead of their consumers

The four packages are installed now, with exact pins, rather than recorded for each slice to add.
Four parallel lanes each adding a dependency would edit
`package.json`, `bun.lock` and the embedded licence payload at the same time: those are the merge
conflicts this record exists to take off the lanes. The repository already has the pattern for a
dependency landing ahead of its import (the Geist faces in `knip.config.ts`): each package sits in
`ignoreDependencies` with its slice and an exit condition, and the entry leaves in the commit that
adds the first static import.

### D6 — Advisory verdicts (nothing installed)

| Slice(s)                              | Candidate                              | Advisory verdict                                       | Why                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------- | -------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SSOX-1`                              | `ldapts`                               | Accept                                                 | MIT, one dependency, active (2026-09). Pure TS over `node:net`/`node:tls`. Needs a Bun TLS (`ldaps://` and StartTLS) smoke in the compiled binary                                                                                                                                                                                                     |
| `AUTHX-4`                             | `@noble/curves`                        | Accept only for a curve WebCrypto lacks                | MIT, audited, one dependency. Bun's WebCrypto and `node:crypto` already verify Ed25519, ECDSA P-256/P-384 and RSA: use them first. Take `@noble/curves` only for secp256k1 or another curve outside WebCrypto                                                                                                                                         |
| `SECRETS-1`, `STORAGEX-4`, `EXTDB-7`  | `aws4fetch`                            | Prefer in house                                        | MIT, zero dependencies, 64 KB, but last released 2024-08. `STORAGEX-4` already writes SigV4 verification in house, and signing is the same canonical-request and HMAC chain. One in-house SigV4 module serving both directions beats a stale dependency for one; `aws4fetch` stays an acceptable fallback                                             |
| `FORMULA-1`, `SHEETGRID-1`            | `@formulajs/formulajs`                 | Accept                                                 | MIT; its two dependencies (`jstat`, `bessel`) are permissive. 2.3 MB unpacked, server-side only. Its results are not Excel-exact for every function: the specs pin the expected values, not the library. HyperFormula stays refused (GPL-3.0)                                                                                                         |
| `EXPORTX-1`, `SUITE-1`, `SHEETGRID-6` | `exceljs`                              | Refuse; hand-write the XLSX writer                     | 21 MB unpacked, nine dependencies (`archiver`, `unzipper`, `tmp`, `uuid`…), last release 2024-12. An XLSX file is a zip of XML parts: `fast-xml-parser` (D1) builds and reads the parts and `fflate` (MIT, zero dependencies, already in the production closure through `@cantoo/pdf-lib`) zips them. `fflate` then takes its own exact top-level pin |
| `MATH-1`                              | `temml` vs `katex`                     | `temml`                                                | Both MIT. `temml` emits MathML Core with no fonts and no stylesheet, which every current browser renders; `katex` ships fonts and CSS that would join the page weight (ADR-059). Zero dependencies                                                                                                                                                    |
| `AICHAT-2`                            | `postal-mime`                          | Accept                                                 | MIT-0, zero dependencies, same author as `nodemailer`. Confirm the licence gate's vocabulary reads `MIT-0` as permissive when it lands                                                                                                                                                                                                                |
| `AICHAT-2`                            | `imapflow`                             | Accept, measure first                                  | MIT, active (2026-11), same author. Eight dependencies including `pino` and `iconv-lite`: pass `logger: false` and report the binary-size delta in the slice                                                                                                                                                                                          |
| `STORAGEX-8`                          | `parquet-wasm` vs `apache-arrow`       | Defer to a measurement                                 | `apache-arrow` (Apache-2.0) does Arrow, not Parquet; Parquet export needs `parquet-wasm` (MIT OR Apache-2.0, ~16 MB unpacked, a WASM payload). Embed it the ADR-040 way (`with { type: 'file' }`), measure the binary delta, and load it lazily; if the delta is several MB, ship Arrow IPC and CSV first                                             |
| `EXTDB-4`                             | `@grpc/grpc-js` + `@grpc/proto-loader` | Accept, conditional on an http2 smoke                  | Apache-2.0, already in the dev tree (1.14.7, 0.8.1, through `testcontainers`). It runs on `node:http2`: a unary and a streaming call through the compiled binary must pass before the slice is sized                                                                                                                                                  |
| `EXTDB-7`                             | `kafkajs`                              | Refuse; use `@platformatic/kafka`                      | `kafkajs` has not released since 2023-02 and its maintainers stepped back. `@platformatic/kafka` (Apache-2.0, pure JS, active) is the replacement to grade at that slice; its nine dependencies are the cost                                                                                                                                          |
| `EXTDB-7`                             | `nats`                                 | Refuse the package name; use `@nats-io/transport-node` | `nats` is deprecated upstream ("Package moved"). `@nats-io/transport-node` 3.x (Apache-2.0) is the maintained client                                                                                                                                                                                                                                  |
| `PGX-6`                               | `graphql`                              | Accept                                                 | MIT, zero dependencies, the reference implementation. 17.x is days old at this writing: pin whichever line is at least two weeks old when the slice starts                                                                                                                                                                                            |

These verdicts are advisory: each becomes an intake (exact pin, licence payload, Knip,
sustainability row) when its slice is cut, by the same procedure as D7.

### D7 — How an accepted package that is not installed gets added

1. The slice's brief names the package and this record. The toolchain owner (or the slice's lane,
   when its brief says so) runs `bun add --exact <pkg>@<version>`, choosing the newest release at
   least two weeks old unless a newer one fixes a published advisory.
2. `bun run build:licenses`, and commit `src/infrastructure/assets/embedded-licenses.generated.json`
   in its own commit: it is a product path, and `package.json` / `bun.lock` are not.
3. `bun run scripts/drift/check-third-party-licenses.ts` and
   `bun run scripts/quality/check-dependency-audit.ts` must pass; a package that ships no licence
   file gets a supplement (`docs/architecture/claude-md/how-to-change.md` § 11).
4. A row in the Utilities table of `docs/infrastructure/dependency-sustainability.md`. A
   `docs/infrastructure/` page and a CLAUDE.md Core Stack row only for a library several features
   build on, which none of these is.
5. If the import lands in a later commit, an `ignoreDependencies` entry in `knip.config.ts` naming
   the slice and the exit condition, removed with the first import.

## Consequences

- `ssh2` moves from a dev-only transitive to a production dependency, which brings `asn1`,
  `bcrypt-pbkdf`, `tweetnacl`, `safer-buffer` and (optionally) `cpu-features`, `nan` and
  `buildcheck` into the attributed licence payload. No code imports them yet, so the binary does
  not change until `STEPX-8` lands.
- The PGP operations are not offered (D2).
- `kafkajs`, `nats` and `exceljs` are out; the slices that named them re-plan on the replacements
  in D6.

## Amendments

### A1 (2026-11-11) — `fast-xml-parser` moves to `5.12.0` (amends D1)

D1 pinned `5.11.2` and skipped `5.12.0` only for its age. `5.12.0` is the release that answers the
upstream advisory GHSA-474x-hrwr-fgx4, so the exact pin moves there and the Dependency Audit gate
reads clean without an `.audit-ignore` entry. The engine passes no `stopNodes` option, and neither
does `@better-auth/sso`, which asks for `^5.8.0`: the lockfile still holds one copy and
needs no `overrides` entry. `5.12.0` keeps the same six dependencies; only `is-unsafe` moves (to
`2.0.3`) in the lockfile.

### A2 (2026-11-11) — the native add-on guard lands ahead of the import (amends D3)

D3 deferred the guard until `STEPX-8` imports `ssh2`. It lands now, because it is correct on
both sides of that import: on a graph that does not reach `ssh2` the externals match nothing. Two
of D3's measurements were re-taken on darwin-arm64, Bun 1.4.4, with the production flags
(`--compile --minify --sourcemap --bytecode --format=esm`), and one does not hold:

- **A wildcard `--external` does keep the add-ons out.** `--external=*/sshcrypto.node
--external=*/cpufeatures.node` produced the same 93,188,834-byte probe whether both add-ons
  were built, `cpu-features` was installed unbuilt, or neither was present; without them the
  built case embeds both (93,370,466 bytes, both files found byte for byte inside the binary)
  and the unbuilt case stops on `Could not resolve`. An exact relative pattern
  (`--external=./crypto/build/Release/sshcrypto.node`) matches nothing: the built probe keeps
  its 93,370,466 bytes. Cross-compiled to `bun-linux-arm64` and `bun-windows-x64` from macOS, the
  unguarded probe carried the host's Mach-O add-ons and the guarded one carried none.
- **Both packages are on Bun's default trusted list** (`vendor/bun/src/install/default-trusted-dependencies.txt`),
  so with no `trustedDependencies` in `package.json`, `bun install` ran their node-gyp builds on
  every machine that had a compiler. Of the 128 installed packages that declare an install
  script, they were the only two that ran one.

What is built (`scripts/build/binary-native-addons.ts`):

1. `build-binary.ts` passes `NATIVE_ADDON_EXTERNALS` (one wildcard per add-on) to every compile,
   so neither the built nor the unbuilt state reaches the bundler, on any target. The `require`
   then fails at run time inside `ssh2`'s `try`, and the binary runs its pure-JS crypto
   everywhere, which it did already (`bindingAvailable` is `false` under Bun).
2. After each compile, `verifyCompiledBinary` fails the build if any `.node` file installed under
   `ssh2` or `cpu-features` appears, byte for byte, inside the artefact.
3. `package.json` declares `"trustedDependencies": []`, recorded in `bun.lock`. No install builds
   either add-on now, so every machine, CI included, builds from the unbuilt state that (1) makes
   safe, and a regression in (1) fails every build at once rather than only on a runner whose
   native compile happened to fail. The list is empty because no other installed package needs
   an install script: a future dependency that does is named there explicitly.

Held by `scripts/build/binary-native-addons.test.ts` in the unit suite, not a drift row: the
invariants are the build's own configuration, which is how `build-binary.test.ts` already holds
the rest of it. It fails if the externals stop covering a `.node` require found in the installed
`ssh2` or `cpu-features` sources, if `build-binary.ts` stops passing them or verifying the
artefact, if `trustedDependencies` is removed or names either package, or if `bun.lock` disagrees
with it; and it compiles a two-package fixture with and without the externals, each with a
canary, so a Bun upgrade that changes wildcard matching fails there first.

D3's three items for `STEPX-8`'s implementer stand. The guard asks nothing more of that slice:
its `bun run build:binary` proof run now exercises the guard too.

### A3 (2026-11-12) — two D6 rows superseded

- `@formulajs/formulajs`: no longer accepted at run time. [ADR-062](./062-one-formula-language-in-the-domain.md)
  D8 takes it as a development-only test oracle for the `FORMULA-6` families.
- `@grpc/grpc-js` + `@grpc/proto-loader`: refused. [ADR-064](./064-outside-table-sources-behind-one-port.md)
  D8: `protobufjs` generates encoders with `Function(source)` from the loaded schema.

The `ldapts` and `@noble/curves` rows stand, confirmed by
[ADR-066](./066-ldap-and-wallet-sign-in-dependencies.md).

## Review

**Review date**: 2027-05-10.
