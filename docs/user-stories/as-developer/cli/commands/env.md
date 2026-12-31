# `sovrium env` — Set a Hosted App's Variables from the Terminal

> **Feature Area**: CLI - Operations
> **Commands**: `sovrium env push <file> [config] [--app <slug>] [--overwrite] [--plain <NAME>…] [--redeploy] [--yes]`, `sovrium env list [config] [--app <slug>] [--json]`, `sovrium env unset <NAME…> [config] [--app <slug>] [--yes]`, `sovrium env declared [config] --json`
> **Source**: shared sign-in file and transport `src/cli/commands/cloud-session.ts`, help `src/cli/runtime/cloud-help.ts`, flags `src/cli/runtime/flag-vocabulary.ts`
> **API Routes** (on the host): `POST /api/automations/app-address/webhook`, `POST /api/automations/app-env/webhook?app=<id>` (a batch `{ vars, overwrite? }` or a removal `{ unset }`), `POST /api/automations/deployment-rollback/webhook`
> **Wire contract**: `appEnvBatchRequestSchema`, `appEnvUnsetRequestSchema`, `appEnvResultsResponseSchema`, `redeployRequestSchema`, `redeployResponseSchema`, `PLATFORM_ENV_NAME_PATTERN`, `envValueProblem` in `src/domain/models/api/automations/cloud/app-env.ts`; the app lookup and its `env` list (names and kinds) in `src/domain/models/api/automations/cloud/app-address.ts`
> **E2E Specs**: `specs/cli/commands/env.spec.ts` (stub cloud: `specs/cli/commands/fixtures/cloud-intake.ts`)
> **Status**: `[x]` Complete

---

## US-CLI-COMMANDS-ENV: Set my hosted app's variables without opening the cloud's page

**As a** developer whose app is hosted on a Sovrium Cloud,
**I want to** push the variables my config needs from a file I name, see which are set and which are missing, and remove one,
**so that** my app starts on its first deployment, and no value ever lands in my terminal's scrollback, a bundle, or a shared screen.

### Behavior

1. **Which app.** The same as `sovrium deploy` (`US-CLI-COMMANDS-DEPLOY`): `--app`, else the project's link file `.sovrium/cloud.json` for this cloud, else the address derived from the config `name`; the app must be one of yours — the lookup's `yours` answer gives its id, its variables by name and kind, and its live deployment. The same sign-in and network rules apply.
2. **A file is read only when it is named.** `push` takes the file as its argument; no command ever reads a `.env` or `.env.production` on its own, and `push` with no file is refused before anything is read or sent.
3. **Only what the config declares.** `push` reads the names the config declares under `env`. A name the platform sets itself — `PORT`, `BASE_URL`, `AUTH_SECRET`, `NODE_ENV`, every `SOVRIUM_*`, and the rest of the platform list — is dropped with a note. A name the config does not declare is ignored and listed. Neither is sent.
4. **Values are checked here first.** An empty value, a value on more than one line, holding a backslash, starting with a quote, or starting or ending with a blank would reach the app altered; the run is refused before anything is sent, naming each such variable — never its value.
5. **Names only.** Before it sends anything, `push` shows each name with what will happen to it — `add`, `unchanged (use --overwrite)`, `replace` with `--overwrite`, `skipped (platform)` — and asks for confirmation in a terminal. Without a terminal it is refused unless `--yes` is given. After sending it prints the cloud's result per name: `added`, `unchanged`, `replaced`, or `refused` with the reason (`reserved-name`, `invalid-name`, `empty-value`, `invalid-value`, `duplicate`).
6. **Add only, unless told.** By default a variable already set is left as it is; `--overwrite` replaces it.
7. **Secret by default.** Every value is sent as a secret — once saved, only the operator can read it. `--plain <NAME>` marks one plain; it may be repeated.
8. **When it takes effect.** Values reach the app on its next deployment. `--redeploy` queues one at once through the cloud's rollback path — the app's live deployment, its bundle reused, nothing uploaded — and prints the new deployment's id.
9. **`list`** reads the lookup's `env` and prints every variable set on the app with its kind (`plain` or `secret`) and its source (`set`), the platform names the config declares with source `platform`, then the required names that are **missing**. It never prints a value, a plain one included. `--json` prints the same as JSON.
10. **`unset`** removes the named variables after confirmation (`--yes` without a terminal), prints which were `removed` and which were `absent`, and warns when a removed name is still required by the config.
11. **`declared`** reads only the configuration, on this computer: no sign-in, no network, no cloud. With `--json` it prints `[{ name, service }]`, one entry per variable declared under `env`, in declaration order, the names the platform sets itself left out. `service` is the declaration's `description`, else the name made readable (`HELLOASSO_CLIENT_ID` → "Helloasso client id"). It never prints a value or a default. The desktop app lists an app's passwords and keys from it (DEC-1955 point 4, DEC-1957 point 7).

- **Never a value.** No command prints, logs or bundles a value; the only place one travels is the body of the `push` request.

The host side is the stub cloud's `app_env` table, its `app-env` webhook and the address lookup — an ordinary Sovrium app, scoped to the caller's own app and answering 404 otherwise.

### Acceptance Criteria

| Spec ID            | Criterion                                                                                                                                                                                             | Status |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-ENV-001        | `sovrium env push <file> --yes` sets the variables the config declares on the app, as secrets, printing names and never a value                                                                       | ✅     |
| CLI-ENV-002        | A push leaves a variable already set unchanged and says so, and `--overwrite` replaces it                                                                                                             | ✅     |
| CLI-ENV-003        | `--plain <NAME>` sends that variable as a plain value and the others as secrets                                                                                                                       | ✅     |
| CLI-ENV-004        | A push drops the names the platform sets with a note, ignores and lists the names the config does not declare, and sends neither                                                                      | ✅     |
| CLI-ENV-005        | A value that would reach the app altered is refused before anything is sent, naming the variable and not the value                                                                                    | ✅     |
| CLI-ENV-006        | Without a terminal, a push is refused unless `--yes` is given, and nothing is sent                                                                                                                    | ✅     |
| CLI-ENV-007        | `--redeploy` queues a new deployment of the app's live bundle, with nothing uploaded                                                                                                                  | ✅     |
| CLI-ENV-008        | `sovrium env list` prints each variable's name, kind and source, then the required names that are missing, and never a value                                                                          | ✅     |
| CLI-ENV-009        | `sovrium env unset` removes a variable with `--yes`, and warns when the config still requires it                                                                                                      | ✅     |
| CLI-ENV-010        | No command reads a file it was not given: `push` with no file is refused, and a `.env` in the project is never read                                                                                   | ✅     |
| CLI-ENV-011        | `--app=<slug>` sets the variables on that app, and a bare `--app` is refused instead of falling back to the config name                                                                               | ✅     |
| CLI-ENV-012        | `sovrium env declared --json` lists, with no sign-in and no network, each variable the config declares by name and the service it serves, the platform names left out, and never a value or a default | ✅     |
| CLI-ENV-REGRESSION | A developer pushes, lists, overwrites, redeploys and unsets their app's variables, and every refusal holds                                                                                            | ✅     |

### Implementation References

- Sign-in and transport: `src/cli/commands/cloud-session.ts`, as `sovrium deploy` uses them; the app resolution and lookup are `sovrium deploy`'s.
- Declared names: the config's `env` entries (`src/domain/models/app/env/env.ts`); a required name is `isEnvVarRequired` with no `default` (`src/application/use-cases/config/validate-required-env-vars.ts`).
- The platform names and the value rules: `PLATFORM_ENV_NAME_PATTERN` and `envValueProblem` in `src/domain/models/api/automations/cloud/app-env.ts`, the same list and rules the cloud applies.
- Bun loads `.env` into the process on its own, and the engine only writes env files (`envFileContent` in `src/infrastructure/process/instance-releases.ts`). The `push` reader is a small strict one — `NAME=value` per line, `#` comments, blank lines — that never expands a variable.
