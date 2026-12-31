# `sovrium secret` — Generate & Adopt Cryptographic Secrets

> **Feature Area**: CLI - Secrets
> **Commands**:
>
> - `sovrium secret generate [auth|encryption|signatures|all]`
> - `sovrium secret adopt`
> - `sovrium secret set <NAME> [--project <dir>]` (value on standard input), `sovrium secret list [--project <dir>] [--json]`, `sovrium secret remove <NAME> [--project <dir>]`
>
> **Source**: `src/cli/commands/secret.ts`
> **E2E Specs**: `specs/cli/commands/secret.spec.ts`

---

## US-CLI-COMMANDS-SECRET: `sovrium secret` Command Surface

**As a** platform operator setting up a Sovrium deployment,
**I want to** run `sovrium secret generate` to get strong, ready-to-paste secrets — and `sovrium secret adopt` to hand the key I already have over to the install,
**so that** I can populate `AUTH_SECRET` and `SOVRIUM_ENCRYPTION_KEY` without hunting for an `openssl` incantation, and later stop supplying `SOVRIUM_ENCRYPTION_KEY` at all without rotating anything.

### Behavior

#### Output

Each secret is a 256-bit (64 hex character) cryptographically random value, printed as a paste-ready env line (`AUTH_SECRET=<value>`). Secrets are written to **stdout only** — never to a file — so the operator decides where (and whether) they are stored. The "not stored" reminder is written to **stderr**, keeping stdout clean for `>> .env` redirects.

#### Scope

| Invocation                           | Output                                                                 |
| ------------------------------------ | ---------------------------------------------------------------------- |
| `sovrium secret generate`            | `AUTH_SECRET`, `SOVRIUM_ENCRYPTION_KEY`, then `SIGNATURE_OTP_SECRET`   |
| `sovrium secret generate all`        | the same three (explicit)                                              |
| `sovrium secret generate auth`       | `AUTH_SECRET` only                                                     |
| `sovrium secret generate encryption` | `SOVRIUM_ENCRYPTION_KEY` only                                          |
| `sovrium secret generate signatures` | `SIGNATURE_OTP_SECRET` only, the secret a verifying signing flow needs |

The `signatures` scope is the command a server names when it refuses to start
because a signing flow declares `verify` and `SIGNATURE_OTP_SECRET` is unset (DEC-1305).

### Example Invocations

```bash
# Generate both secrets
$ sovrium secret generate
AUTH_SECRET=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
SOVRIUM_ENCRYPTION_KEY=fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210

# Append one secret to .env (hint goes to stderr, not the file)
$ sovrium secret generate auth >> .env
```

### `sovrium secret set`, `list`, `remove`: an app's own passwords and keys

An app that takes card payments or sends email needs a key it must not keep in its configuration,
and the person giving it, often through the desktop app's "Passwords and keys", must never put it
in a conversation. `secret set <NAME>` reads the value from standard input and keeps it for the
project, where the app started from its config (`sovrium start`, `sovrium dev`) finds it, whatever
the working directory, and where git never keeps it. The value is never printed, never written in
the configuration, and never taken from the command line, where anyone on the machine reads it in
the process list: a value given there is refused, saying to pass it on standard input. Only a name
the app declares under `env:` is accepted; any other is refused naming the declared ones.

`secret list` names each variable the app declares, the service it serves (its `description`) and
whether it is set (`--json`: `[{ name, service, isSet }]`); never a value. `secret remove <NAME>`
removes one, and the app reads it as unset again.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                            | Status |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-SECRET-GENERATE-001        | `secret generate` prints both secrets and exits 0                                                                                                                                                                                                    | ✅     |
| CLI-SECRET-GENERATE-002        | Each secret is a 256-bit (64 hex char) value                                                                                                                                                                                                         | ✅     |
| CLI-SECRET-GENERATE-003        | Scope `auth` prints only `AUTH_SECRET`                                                                                                                                                                                                               | ✅     |
| CLI-SECRET-GENERATE-004        | Scope `encryption` prints only `SOVRIUM_ENCRYPTION_KEY`                                                                                                                                                                                              | ✅     |
| CLI-SECRET-GENERATE-005        | Two runs produce different secrets (randomness)                                                                                                                                                                                                      | ✅     |
| CLI-SECRET-GENERATE-006        | An unknown scope exits 1 with guidance                                                                                                                                                                                                               | ✅     |
| CLI-SECRET-GENERATE-007        | An unknown subcommand exits 1                                                                                                                                                                                                                        | ✅     |
| CLI-SECRET-GENERATE-008        | Secrets go to stdout; the safety hint goes to stderr (redirect-safe)                                                                                                                                                                                 | ✅     |
| CLI-SECRET-GENERATE-009        | Scope `signatures` prints only `SIGNATURE_OTP_SECRET`, a 256-bit (64 hex char) value                                                                                                                                                                 | ✅     |
| CLI-SECRET-GENERATE-010        | With no scope or `all`, `SIGNATURE_OTP_SECRET` is printed after the other two secrets, and an unknown scope names `signatures` among the valid ones                                                                                                  | ✅     |
| CLI-SECRET-ADOPT-001           | `secret adopt` persists the current env key verbatim (0600), idempotently, refusing to clobber a different persisted key or to invent one                                                                                                            | ✅     |
| CLI-SECRET-SET-001             | GIVEN an app that needs its Stripe key to start, WHEN the key is given to `secret set` on standard input, THEN it is never printed, neither the configuration nor any file git would keep holds it, and the app started from its config serves       | ✅     |
| CLI-SECRET-SET-002             | GIVEN an app declaring its Stripe key, WHEN `secret list --json` is read before and after the key is set, THEN it names the key with the service it serves, unset then set, and never prints a value                                                 | ✅     |
| CLI-SECRET-SET-003             | GIVEN the Stripe key set, WHEN `secret remove` removes it, THEN it reads as unset and the app started from its config refuses again, naming it                                                                                                       | ✅     |
| CLI-SECRET-SET-004             | GIVEN an app declaring its Stripe key, WHEN the key is given on the command line, or a name the app does not declare is set, THEN each is refused (the first saying to use standard input, the second naming the declared key) and nothing is stored | ✅     |
| CLI-SECRET-GENERATE-REGRESSION | Full `sovrium secret generate` workflow                                                                                                                                                                                                              | ✅     |

### `sovrium secret adopt`

`SOVRIUM_ENCRYPTION_KEY` is the root secret, and a fresh install provisions its own at `<dataDir>/encryption-key` rather than demanding one
(CLI-ZEROCONF-005..009). On a deployment that supplies the variable, simply deleting it would make the next boot generate a NEW key, and every connection token encrypted under the old one would become permanently unreadable. `adopt` is the way to stop supplying it.

```bash
# On the host, with the current key still in the environment:
sovrium secret adopt          # writes $SOVRIUM_ENCRYPTION_KEY to <dataDir>/encryption-key, 0600
# then remove SOVRIUM_ENCRYPTION_KEY from the environment and restart
```

Four behaviours make it safe to run from a deploy script:

| Situation                                  | Behaviour                                           |
| ------------------------------------------ | --------------------------------------------------- |
| Env key set, no key file                   | Write it **verbatim** at `0600`, report the path    |
| Run again with the same key                | Idempotent — exit 0, file unchanged                 |
| Key file already holds a **different** key | **Refuse**, exit non-zero, leave the file untouched |
| No `SOVRIUM_ENCRYPTION_KEY` in the env     | **Refuse**, naming the variable it expected         |

"Verbatim" is the whole point: a freshly-generated value here would look like
success and destroy exactly the data the command exists to preserve. Likewise the
refusal on conflict — silently overwriting a persisted key is the same data loss
arriving from the other direction, and only the operator knows which key is
authoritative.

This command deliberately breaks the rule stated above that secrets go to stdout
and are never persisted. That rule protects the operator from a CLI writing a
credential somewhere it might be committed; `adopt`'s entire purpose is to write
one to a known, gitignored, owner-only location. It reports the path it wrote so
the exception is visible rather than quiet.

### Implementation References

- Command handler: `src/cli/commands/secret.ts` (`generate`, `adopt`, `set`, `list`, `remove`)
- Root-secret resolution: `src/infrastructure/crypto/root-secret.ts`
- Data directory: `src/domain/models/process-env/data-dir.ts` (`parseDataDir`)
- Dispatch wiring: `src/cli/index.ts` (`exitCommands.secret`) + `src/cli/runtime/dispatch.ts` (noun-verb)
- E2E spec: `specs/cli/commands/secret.spec.ts`
