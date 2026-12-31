# `sovrium admin` — Manage Admin Users

> **Feature Area**: CLI - Admin Management
> **Commands**:
>
> - `sovrium admin create <email> [config] [--password <value>] [--name <name>]`
> - `sovrium admin reset-password <email> [config]`
>
> **Source**: `src/cli/commands/admin.ts`
> **E2E Specs**: `specs/cli/commands/admin.spec.ts`

---

## US-CLI-COMMANDS-ADMIN: `sovrium admin create` Command Surface

**As a** platform operator deploying a Sovrium app,
**I want to** run `sovrium admin create me@example.com` to provision an admin account on demand,
**so that** I can bootstrap access without pre-setting `AUTH_ADMIN_*` environment variables before the server's first boot.

### Behavior

#### Config resolution

The target app config (which supplies the `auth` block) is resolved exactly like `sovrium start` — all three commands share the `parseAppSchema` seam: an explicit config path argument first, then the `APP_SCHEMA_FILE` / `APP_SCHEMA` env vars, then auto-discovery in the current working directory of the first existing file among `app.yaml` → `app.yml` → `app.ts`, and finally refusal. `app.json` is deliberately not a candidate — it is the Heroku/Scalingo/Render deploy-manifest filename; see [start.md](./start.md).

The auto-discovery step is covered by `CLI-COMMANDS-START-006`..`-009` and `-011` in [start.md](./start.md); because `admin create` reaches it through the same shared loader, it is not duplicated here.

#### Password input

- `--password <value>` is used when supplied (scripting / CI).
- Otherwise the operator is prompted interactively with **echo disabled**, so the secret never lands in shell history.
- A non-interactive shell (no TTY) without `--password` is an error.

#### Display name

- `--name <name>` sets the new account's display name.
- Without it, the name is `AUTH_ADMIN_NAME` when that variable is set and not blank, else `Administrator` — the same name the first-start bootstrap gives, so a script that provisions the admin with the command produces the account the bootstrap would have produced.
- A `--name` holding nothing but spaces is refused, exit 1, naming `--name`, and nothing is created.
- An address that already has an account is left as it is, name included: the command reports "already exists". Renaming an existing account is out of scope (DEC-942).

#### Account creation

Runs database migrations (so the `auth_user` table exists), then creates the user via Better Auth with the `admin` role. The operation is **idempotent**: re-running for an existing email reports "already exists" and exits 0 rather than failing.

#### Resetting a password (`reset-password`)

`sovrium admin reset-password <email> [config]` is the recovery for a lost password, and the
one `init --from-bundle --with-demo-data` points to: that import prints its random admin
password once and keeps it nowhere ([init.md](./init.md)). `admin create` cannot stand in,
because it leaves an existing account untouched.

- It resolves the config and the data directory exactly as `admin create` does
  (`SOVRIUM_DATA_DIR`), runs the migrations, and finds the account by email, whatever its role.
- It sets a new random password and prints it **once**, as one JSON line on stdout:
  `{"email":"…","password":"…"}`. The engine stores only its hash; nothing else is written.
- Every session the account had is revoked, so a device signed in with the lost password is
  signed out. That is the point of a reset: whoever else held the old password loses it too.
- An email that has no account exits 1, names the email, prints no password, and creates no
  account.

#### Preconditions and validation

- The app must declare an `auth` block; without it, admin creation is refused.
- The email must be well-formed.
- The password must be at least 8 characters.

### Example Invocations

```bash
# Create an admin (prompts for password)
$ sovrium admin create founder@example.com
Admin password: ********
Created admin user "founder@example.com".

# Scriptable form with an explicit config + password
$ sovrium admin create founder@example.com app.yaml --password 'correct horse battery'
Created admin user "founder@example.com".

# Name the account the way the bootstrap would
$ sovrium admin create ines@example.com app.yaml --password 'correct horse battery' --name 'Ines Moreau'
Created admin user ines@example.com.

# Recover a lost password (prints a new one, once)
$ sovrium admin reset-password admin@localhost.sovrium app.yaml
{"email":"admin@localhost.sovrium","password":"…"}

# Idempotent re-run
$ sovrium admin create founder@example.com app.yaml --password 'correct horse battery'
Admin user "founder@example.com" already exists — no changes made.
$ echo $?
0
```

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                                                            | Status |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-ADMIN-CREATE-001         | `admin create <email> --password` creates an admin and exits 0                                                                                                                                                                                                       | ✅     |
| CLI-ADMIN-CREATE-002         | Re-running for the same email is idempotent (reports "already exists", exits 0)                                                                                                                                                                                      | ✅     |
| CLI-ADMIN-CREATE-003         | An invalid email is rejected with a clear message and exit 1                                                                                                                                                                                                         | ✅     |
| CLI-ADMIN-CREATE-004         | A password shorter than 8 characters is rejected with exit 1                                                                                                                                                                                                         | ✅     |
| CLI-ADMIN-CREATE-005         | Errors with exit 1 when the target app has no `auth` configured                                                                                                                                                                                                      | ✅     |
| CLI-ADMIN-CREATE-006         | Errors with exit 1 when no email argument is given                                                                                                                                                                                                                   | ✅     |
| CLI-ADMIN-CREATE-007         | Errors with exit 1 on an unknown `admin` subcommand                                                                                                                                                                                                                  | ✅     |
| CLI-ADMIN-CREATE-008         | `--name` gives the new admin its display name, even when `AUTH_ADMIN_NAME` names another, and `sovrium admin --help` lists `--name`                                                                                                                                  | ✅     |
| CLI-ADMIN-CREATE-009         | Without `--name` the admin is named after `AUTH_ADMIN_NAME` when set, else `Administrator`                                                                                                                                                                           | ✅     |
| CLI-ADMIN-CREATE-010         | A blank `--name` is refused with exit 1 naming the option, and no account is created                                                                                                                                                                                 | ✅     |
| CLI-ADMIN-CREATE-011         | `--password-stdin` reads the password from standard input, a trailing newline dropped, so it never appears on a command line; the admin signs in with it, and an empty input or `--password` given too is refused with exit 1 naming the option, creating no account | ✅     |
| CLI-ADMIN-CREATE-REGRESSION  | Full `sovrium admin create` workflow                                                                                                                                                                                                                                 | ✅     |
| CLI-ADMIN-RESET-PASSWORD-001 | `admin reset-password <email>` sets a new random password printed once as JSON; the old password no longer signs in, the new one does, and that account's existing sessions alone are revoked, another account's staying signed in                                   | ✅     |
| CLI-ADMIN-RESET-PASSWORD-002 | `admin reset-password` for an email with no account exits 1 naming the email, prints no password and creates no account                                                                                                                                              | ✅     |

### Implementation References

- Command handler: `src/cli/commands/admin.ts`
- Use case: `createAdminAccount` in `src/application/use-cases/auth/bootstrap-admin.ts`
- Runtime entry: `createAdmin` in `src/index.ts`
- Dispatch wiring: `src/cli/index.ts` (`exitCommands.admin`) + `src/cli/runtime/dispatch.ts` (noun-verb)
- E2E spec: `specs/cli/commands/admin.spec.ts`
- `reset-password`: no HTTP endpoint fits, since Better Auth's admin `setUserPassword` requires an admin session. It uses the primitives of `auth.$context`: `internalAdapter.findUserByEmail`, `password.hash`, then `internalAdapter.updatePassword` (or `createAccount` with `providerId: "credential"` when the account has no credential yet), then `internalAdapter.deleteUserSessions(userId)`. The minimum length is the one `admin create` enforces.
