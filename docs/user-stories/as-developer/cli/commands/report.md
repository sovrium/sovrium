# `sovrium report` — Turn a Problem Into a Well-Formed Issue

> **Feature Area**: CLI - Reporting a problem with Sovrium
> **Command**: `sovrium report [--config <path>] [--feature <config-option|engine-primitive|recipe>] [--security] [--last-error] [--request-id <id>] [--open]`
> **Source**: `src/cli/commands/report.ts`
> **E2E Specs**: `specs/cli/commands/report.spec.ts`
> **Decision**: DEC-770 in [decisions.md](../../../decisions.md)
> **Companion Stories**: [version.md](./version.md) (`US-CLI-COMMANDS-VERSION` — the version the report carries) · [validate.md](./validate.md) (`US-CLI-004` — the check that tells a configuration error from a bug) · [error-response-contract.md](../../api/error-response-contract.md) (`US-API-ERROR-RESPONSE-CONTRACT` — the request id a server error answers with) · [async-state.md](../../../as-business-admin/admin/console/dashboard/async-state.md) (`US-ADMIN-CONSOLE-DASHBOARD-ASYNC-STATE` — the console's « Report this problem » action)

---

## US-CLI-COMMANDS-REPORT: `sovrium report` Prefills an Issue, or Points a Vulnerability at the Private Form

**As a** person who runs Sovrium — or the AI that edits my config —
**I want to** turn a problem I hit into an issue the maintainers can act on, with the facts they always ask for already filled in, and nothing secret in it,
**so that** a real bug reaches them in one step, a configuration mistake never becomes a bug report, and a vulnerability never becomes a public issue.

### What the verb does, and what it never does

`sovrium report` prints one address: the **new issue** page of the public Sovrium repository,
with the matching issue form selected and its fields filled in through the address itself. The
person reads the form in their browser, completes it and submits it there, or closes the tab.

The verb **never submits anything and never makes a network request.** It reads the binary it
runs, the environment it is given and, when asked, one configuration file; it builds a string; it
prints it. Sovrium never sends anything about your app, its users or its configuration, and
reporting a problem is no exception. `--open` hands the address to the browser and stops there.

The address is the only thing printed on **stdout**, on one line, so `$(sovrium report)` works in
a script. Everything meant for a person — what was filled in, what was left out and why — goes
to stderr.

The address never carries `labels`, `assignees`, `milestone` or `projects`. The form labels the
issue itself, and GitHub answers `404` to a person without triage rights who opens an address that
sets one.

### The forms

| Invocation                                  | Form                           | Filled in                                                                                                   |
| ------------------------------------------- | ------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| `sovrium report`                            | `bug.yml`                      | `version`, `os`, `install-channel`, `database`, the environment in `steps`, the validation result in `logs` |
| `sovrium report --config app.yaml`          | `bug.yml`                      | the same, plus the redacted configuration in `repro-config`                                                 |
| `sovrium report --feature config-option`    | `feature-config-option.yml`    | nothing — the form asks about the idea, not the installation                                                |
| `sovrium report --feature engine-primitive` | `feature-engine-primitive.yml` | nothing                                                                                                     |
| `sovrium report --feature recipe`           | `feature-recipe.yml`           | nothing                                                                                                     |
| `sovrium report --security`                 | the private advisory form      | nothing, ever                                                                                               |

**`version`** is what `sovrium --version` prints. **`os`** is the platform and the processor
architecture, `linux x64` or `darwin arm64`. **`install-channel`** names how this binary was
installed, with the values the form offers: `Binary`, `Desktop app`, `Docker`, `Homebrew`,
`Scoop`, or `Built from source` when Sovrium runs from its source tree. **`database`** is `SQLite` when no
`DATABASE_URL` is set and `PostgreSQL` when it names a Postgres server — read from the variable's
scheme, without connecting, and without ever copying the address.

`install-channel` and `database` are dropdowns on the form, and GitHub documents filling a form
from its address for text fields only. So the same facts also open the `steps` text field, as an
`Environment:` block — `Environment:`, then one `- <field id>: <value>` line per dropdown set,
`- install-channel: Docker`, `- database: PostgreSQL` — and the report stays complete whether or
not the browser shows the dropdowns selected. The block heads `steps` rather than `logs` because
`logs` is the first field cut when the address grows too long.

### A configuration error is not a bug

Before it builds a bug report, the verb validates the project's configuration exactly as
`sovrium validate` does. A configuration that does not validate produces **no address**: the verb
prints what is wrong, says that a configuration error is something to fix in the configuration,
names `sovrium validate` and `sovrium docs`, and exits 1. A configuration that validates is
recorded in `logs` — `sovrium validate: passed` — and a directory with no
configuration says `sovrium validate: no configuration found`.

### `--config`: attach the configuration, without its secrets

Without `--config`, no configuration content leaves the machine — the verb only reports whether
it validates. `--config <path>` attaches that file in `repro-config`, after redaction:

- a literal string at a credential-shaped key — a key naming a secret, a password, a token or an
  API key — is replaced by `[redacted]`;
- an `$env.NAME` reference is kept as written: it names a variable, not its value;
- the `default` of an `env` entry is replaced by `[redacted]` unless that entry says `secret: false`,
  the same rule the operator console follows when it shows the configuration as booted;
- any value equal to the value of a set environment variable whose name marks it as secret (a name
  containing `SECRET`, `PASSWORD` or `TOKEN`, ending in `_KEY`, or `DATABASE_URL`) is replaced by
  `[redacted]`, wherever it appears.

Record data never comes along. The verb reads neither the database nor the project's `seed/`
directory.

The whole address stays within **6,000 characters**, short enough that terminals, mail clients
and proxies pass it intact. When it would be longer, `logs` is cut first, then the longest field
that remains — usually the attached configuration — and each cut field ends with `…[truncated]`.
The short fields and the `Environment:` block at the head of `steps` are kept whole.

### `--security`: a vulnerability goes to the private form

`sovrium report --security` prints
`https://github.com/sovrium/sovrium/security/advisories/new` and nothing else: no query, no
version, no configuration, no error text. A vulnerability is reported privately, to the
maintainers only, and the person writes the report themselves. `--security` wins over every other
flag: given beside `--config` or `--last-error`, it still attaches nothing, and says so on stderr.

### When Sovrium itself fails

Three places print a failure Sovrium has no specific handling for: `sovrium start` failing to
start, `sovrium build` failing to build, and any command that crashes. Each keeps its headline —
`Sovrium failed to start`, `Sovrium failed to build`, `Unexpected failure — Sovrium changed
nothing.` — and gives a **prefilled
`bug.yml` address**:

- `version`, `os`, `install-channel` and `database` are filled in as above;
- `steps` opens with the `Environment:` block, and `logs` holds the error text, redacted as above,
  with the project's absolute path and the home directory removed, and cut first to keep the
  address within 6,000 characters;
- the **title** is `<command>: <error class> [sig:<8 hex>]`, for instance
  `build: DatabaseConnectionError [sig:3f9a1c07]`.

The **signature** is a hash of the error class and the top frames inside Sovrium's own code,
without line numbers or paths. The same failure gives the same signature on every machine and in
every release where that code did not move, so two people hitting one bug land on one issue.

The output then names `sovrium report --last-error`. Sovrium keeps that last failure, already
redacted, in the project's `.sovrium/` directory, and `sovrium report --last-error` prints the same
address again — useful once the terminal has scrolled away.

**A refusal never offers a report.** A configuration Sovrium refuses — an unknown key, a type
error in a code action, a port already in use — is the author's to fix, and its message says how.
It prints no issue address, no `--last-error` hint, and records nothing.

### `--request-id`: a server error, found by its id

A server error a person sees — the `requestId` of a `500` answer, or the request id the operator
console shows — names a failure the server recorded, redacted, in the same `.sovrium/` directory.
`sovrium report --request-id <id>`, run where that server runs, prints the prefilled address for
it: the title is `request: <error class> [sig:<8 hex>]`, with the signature the server log printed
for the same request, and `logs` names the request id. An id the server did not record exits 1.
A server error the operator can fix (a table missing from its database, an unreachable database)
prints no address: the command prints that fix on stderr and exits 1, since a bug report would send
the operator's own problem to a public tracker. A start the operator can fix (a missing or invalid
environment variable, an unreachable database) is treated like a refused configuration.

### What a crash report chooses for you

The bug form asks two required questions — the **Domain** the problem is in and the **Kind of
bug** — and ends with an optional brief whose **Verification** field says how to check a fix. A
person filling the form in by hand picks them; a report built from a failure Sovrium caught
already knows them, so it sets them:

- `bug-kind` is `crash-or-data-loss`: a failure with a signature is Sovrium stopping on an error
  it has no handling for;
- `domain` follows from where it failed, the first word of the title:

  | Where it failed                                     | Domain        |
  | --------------------------------------------------- | ------------- |
  | `automation`                                        | `automations` |
  | `migrate`                                           | `migrations`  |
  | `table`, `record`                                   | `tables`      |
  | `page`                                              | `pages`       |
  | `request`                                           | `api`         |
  | any other command (`start`, `build`, `validate`, …) | `cli`         |

- `verification` names the check: ``Re-run `sovrium <command>`; the `[sig:<8 hex>]` failure no
longer appears.`` for a command, ``Repeat the request; the server no longer answers an internal
error with `[sig:<8 hex>]`.`` for a server error, and ``Run the automation again; the run no
longer stops with `[sig:<8 hex>]`.`` for a run.

Both choices are dropdowns, and GitHub documents filling a form from its address for text fields
only. So, like the install channel and the database, they are sent as their own fields AND
repeated in the `Environment:` block, and the terminal says, on stderr, which Domain and which
Kind of bug to check on the page before submitting. The choice is a starting point the person can
change; the maintainers can move it too.

A plain `sovrium report`, with nothing failed, knows neither and sets neither.

**Search first.** Beside every failure report — the failure's own output, `--last-error` and
`--request-id` — stderr names the address that searches the repository's issues for the
signature, open and closed alike, `https://github.com/sovrium/sovrium/issues?q=` followed by
`is:issue "sig:<8 hex>"`, encoded. A closed match fixed in an earlier release means the bug is
back, which is a `regression`.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                      | Status |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-COMMANDS-REPORT-001        | `sovrium report` in a project whose configuration validates prints one line on stdout, the `bug.yml` new-issue address, with `version`, `os`, `install-channel` and `database` filled in and no `labels`, `assignees`, `milestone` or `projects`, and exits 0                                                                                                                                                                                  | ✅     |
| CLI-COMMANDS-REPORT-002        | The install channel names how the binary was installed: `Docker`, `Homebrew`, `Scoop` and `Desktop app` for those installs, and `Built from source` when Sovrium runs from its source tree                                                                                                                                                                                                                                                     | ✅     |
| CLI-COMMANDS-REPORT-003        | With a Postgres `DATABASE_URL` the database reads `PostgreSQL` without connecting to the server, and neither the address nor the output carries the database password; with none set it reads `SQLite`                                                                                                                                                                                                                                         | ✅     |
| CLI-COMMANDS-REPORT-004        | A configuration that validates puts `sovrium validate: passed` in `logs`; one that does not prints no address, names what is wrong, `sovrium validate` and `sovrium docs`, and exits 1                                                                                                                                                                                                                                                         | ✅     |
| CLI-COMMANDS-REPORT-005        | `--config` attaches the configuration in `repro-config` with credential literals and secret environment values replaced by `[redacted]`, `$env` references kept, and nothing from the project's seed data                                                                                                                                                                                                                                      | ✅     |
| CLI-COMMANDS-REPORT-006        | A report too long for the address cuts `logs` first, then the attachment, each ending with `…[truncated]`, and stays within 6,000 characters with the short fields and the `Environment:` block whole                                                                                                                                                                                                                                          | ✅     |
| CLI-COMMANDS-REPORT-007        | `--feature config-option`, `--feature engine-primitive` and `--feature recipe` each select their own form and fill nothing in; another kind exits 1 naming the three                                                                                                                                                                                                                                                                           | ✅     |
| CLI-COMMANDS-REPORT-008        | `--security` prints the private advisory address with no query and nothing else, even beside `--config` and `--last-error`, and says on stderr that nothing was attached                                                                                                                                                                                                                                                                       | ✅     |
| CLI-COMMANDS-REPORT-009        | `--open` hands the browser the same address it prints, and with no browser to open it prints the address and still exits 0                                                                                                                                                                                                                                                                                                                     | ✅     |
| CLI-COMMANDS-REPORT-010        | No form of the verb opens a network connection, even with a proxy configured for every request                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| CLI-COMMANDS-REPORT-011        | A build Sovrium cannot complete keeps its headline and prints a prefilled `bug.yml` address titled `build: <error class> [sig:<8 hex>]`, whose `logs` holds the error without the project's absolute path, and names `sovrium report --last-error`                                                                                                                                                                                             | ✅     |
| CLI-COMMANDS-REPORT-012        | The same failure in two different project directories gives the same signature, and a different failure gives a different one                                                                                                                                                                                                                                                                                                                  | ✅     |
| CLI-COMMANDS-REPORT-013        | A start Sovrium cannot complete keeps the `Sovrium failed to start` headline and prints a prefilled address titled `start: <error class> [sig:<8 hex>]`                                                                                                                                                                                                                                                                                        | ✅     |
| CLI-COMMANDS-REPORT-014        | A command that crashes keeps the `Unexpected failure` headline and prints a prefilled address titled with that command, whose error text carries no secret environment value and no absolute path                                                                                                                                                                                                                                              | ✅     |
| CLI-COMMANDS-REPORT-015        | A configuration that `start` or `build` refuses prints no issue address and no `--last-error` hint, and leaves no failure for `--last-error` to find                                                                                                                                                                                                                                                                                           | ✅     |
| CLI-COMMANDS-REPORT-016        | `--last-error` prints the very address the last failure printed, the failure it keeps holds no secret, and with no failure kept it exits 1                                                                                                                                                                                                                                                                                                     | ✅     |
| CLI-COMMANDS-REPORT-017        | `--request-id` with the id of a server error prints a prefilled address titled with the error class and its signature that names the request id, and an unknown id exits 1                                                                                                                                                                                                                                                                     | ✅     |
| CLI-COMMANDS-REPORT-018        | `sovrium report --help` prints its usage naming every flag and exits 0, and `sovrium --help` lists `report`                                                                                                                                                                                                                                                                                                                                    | ✅     |
| CLI-COMMANDS-REPORT-019        | A start missing a required environment variable names the variable and prints no issue address and no `--last-error` hint, and leaves no failure for `--last-error` to find: it is the operator's to fix, not a bug                                                                                                                                                                                                                            | ✅     |
| CLI-COMMANDS-REPORT-020        | `--request-id` with the id of a server error the operator can fix, such as a read that met a table missing from its database, prints that fix on stderr naming the request id, prints no address, and exits 1                                                                                                                                                                                                                                  | ✅     |
| CLI-COMMANDS-REPORT-021        | A start refused for an environment variable whose value is invalid names the variable, prints no issue address and no `--last-error` hint, and leaves no failure for `--last-error` to find                                                                                                                                                                                                                                                    | ✅     |
| CLI-COMMANDS-REPORT-022        | A start that cannot reach its PostgreSQL database names `DATABASE_URL`, prints no issue address and no `--last-error` hint, and leaves no failure for `--last-error` to find                                                                                                                                                                                                                                                                   | ✅     |
| CLI-COMMANDS-REPORT-023        | A failure report sets the bug form's `domain` from where it failed (`cli` for a command with no domain of its own) and its `bug-kind` to `crash-or-data-loss`, repeats both in the `Environment:` block, fills `verification` with the command to re-run and the signature that should no longer appear, and the failure output names the address that searches the issues for that signature; a plain `sovrium report` sets none of the three | ✅     |
| CLI-COMMANDS-REPORT-024        | `--last-error` still prints the same address alone on stdout, and on stderr names the address that searches every issue, open or closed, for its signature, and the Domain and Kind of bug to check on the page                                                                                                                                                                                                                                | ✅     |
| CLI-COMMANDS-REPORT-025        | `--request-id` reports a server error under the `api` domain as `crash-or-data-loss`, with a verification line that repeats the request and expects no internal error with that signature, and names its signature search and the two choices on stderr                                                                                                                                                                                        | ✅     |
| CLI-COMMANDS-REPORT-026        | A start whose public origin is not loopback refuses `SOVRIUM_FAULT_INJECTION`, naming the variable and `BASE_URL`, and offers no issue address                                                                                                                                                                                                                                                                                                 | ✅     |
| CLI-COMMANDS-REPORT-REGRESSION | A person checks their configuration, reports a bug with it attached, finds the private form for a vulnerability, and reports a failed build from its stored copy                                                                                                                                                                                                                                                                               | ✅     |

### Test seam

Three failures have no ordinary trigger that is guaranteed to stay a failure: a start
that fails for a reason Sovrium does not handle, a command that crashes, and an automation action
handler that dies. The specs reach them
through `SOVRIUM_FAULT_INJECTION`, honoured only outside production — the same posture as the `GET /test/error` page route, which throws on every request outside production and is
how the server-side criteria reach a genuine internal error:

- `SOVRIUM_FAULT_INJECTION=start` makes `sovrium start` fail inside its startup, after the
  configuration validated, with an `InjectedFaultError`;
- `SOVRIUM_FAULT_INJECTION=action:<automation>` makes the first action of that automation die with
  an `InjectedFaultError` instead of failing, so its run is closed as stopped with an internal error
  — the console's « Report this problem » on a run page is measured on it;
- `SOVRIUM_FAULT_INJECTION=crash` makes the dispatcher throw an `InjectedFaultError` before the
  named command runs, so the failure reaches the crash handler;
- the error's message reads `Injected fault (<value>) while running "<command>" in <absolute working directory>`, followed by the value of `SOVRIUM_FAULT_INJECTION_DETAIL` when it is set —
  which is how a spec puts a secret into an error text and proves it is redacted.

The build failure needs no seam: a `DATABASE_URL` naming a file that is not a SQLite database makes
`sovrium build` fail with `DatabaseConnectionError`, while `sovrium start` on the same file starts
degraded and keeps retrying.

### Implementation References

```text
src/cli/commands/report.ts            the verb
src/cli/commands/report.docs.md       the manual fragment
src/cli/index.ts                      registration, HELP_TEXT, the crash catch
src/index.ts                          the start and build failure wrappers
specs/cli/commands/report.spec.ts     E2E spec
```
