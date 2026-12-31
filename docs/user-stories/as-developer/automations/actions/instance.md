# Action Types: Instance Actions

> **Feature Area**: Automations - Supervising Other Apps on a Host
> **Schema**: `src/domain/models/app/automations/actions/instance/index.ts`

`instance/*` is the family an app uses to supervise **other** Sovrium apps running on the same machine, each as its own systemd unit `sovrium-app@<slug>.service`. It is what lets a fleet agent be an ordinary Sovrium app — a cron trigger that reads the desired state, loops over the apps, compares revisions and applies what changed — instead of a separate daemon. Every other action family acts inside its own app; this one reaches the host, so it sits behind an operator gate no config can open on its own.

> **Decision**: DEC-407 (crash journal), DEC-424 (admin-only copies), DEC-500 (restart race, probe polling, run-scoped crash journal, rollback dates), DEC-501 (per-app engines), DEC-1662 (host resources)

---

## US-AUTOMATIONS-ACTIONS-INSTANCE-GATE: Operator gate

**As a** developer operating a host dedicated to running Sovrium apps,
**I want to** have the instance actions refuse to run unless I switch them on in the environment, and refuse to boot next to anything that could run arbitrary code,
**so that** a config — mine, a template's, or one an attacker managed to write — can never reach the host's process supervisor on a machine that was not set up for it.

### Configuration

```yaml
automations:
  - name: wake-crm
    trigger:
      type: webhook
      method: POST
    actions:
      - name: resume
        type: instance
        operator: start
        props:
          slug: crm
```

```bash
SOVRIUM_HOST_ACTIONS=1 sovrium start
```

### Design Notes

**The gate is layered, and no layer is optional.**

1. **Every handler checks the switch.** A `code/runTypescript` step can call any registered action through `context.actions`, with props that never went through the config decoder, so a boot-time check alone would not cover it. Without `SOVRIUM_HOST_ACTIONS` set to `1` or `true` every instance action fails with: _instance/\* is disabled; set SOVRIUM_HOST_ACTIONS=1 on a host dedicated to supervising other Sovrium apps_. An empty value is off.
2. **The boot checks it too.** An app declaring an instance action anywhere — a step, a branch, a loop body, an action template — does not start without the switch, with the same sentence, so a misconfigured host fails at deploy time rather than at the first tick.
3. **No code on a supervising host.** With the switch on, an app that can run `code/runTypescript` — a step at any depth, an action template, or an agent granted the `code.runTypescript` tool — does not start. That is stricter than "no instance action next to code": a code-only app on a supervising host could still reach the instance handlers through `context.actions`, so the switch itself excludes code.
4. **An AI does what its user may do, no more, no less** (DEC-1741, superseding DEC-1664 point 1 and DEC-1686 point 3). An agent picks its own steps from a prompt, so no instance action is ever in the agent tool list. An AI client connected over MCP is bounded like the account it acts for: it may start a manual automation that reaches an instance step, directly, in a `path` branch or a `loop`, through a `$ref` or an `automation/call`, exactly when that account may start it through `POST /api/automations/:name/trigger` (the trigger's `requiredRole`, an administrator by default), and only on a host where `SOVRIUM_HOST_ACTIONS` is on. Action templates are not MCP tools at all. There is no AI-specific refusal at `sovrium validate` or at start: the host switch and the trigger permission are the gate, for a person and for that person's AI alike.
5. **Only the slug reaches a command line.** It is checked against `^[a-z0-9][a-z0-9-]{0,26}[a-z0-9]$` (2 to 28 characters) when written literally, and its resolved value is checked again by the handler when it is a template — before anything is spawned. Twenty-eight is a ceiling, not a taste: the host runs each app as the system user `sa-<slug>`, and systemd refuses a user name longer than 31 characters.

### Acceptance Criteria

| Spec ID                                 | Criterion                                                                                                                                                                                                                                                                                   | Status |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-INSTANCE-GATE-001 | With the host switch off, an instance action called from code is refused with the gate sentence, nothing spawned                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-GATE-002 | An app declaring an instance action does not boot without SOVRIUM_HOST_ACTIONS                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-GATE-003 | An app declaring an instance action and a code step does not boot, even with the switch on                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-GATE-004 | With the switch on, an app declaring a code step does not boot, even with no instance action                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-GATE-005 | A literal slug that could leave the instances directory or name another unit is refused when the config is read                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-GATE-006 | A templated slug resolving outside the rule fails the step before anything is spawned                                                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-GATE-007 | A slug longer than 28 characters is refused, written literally or resolved from a template                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-GATE-010 | sovrium validate accepts a manual automation that holds an instance step, directly or through a template, with no AI-specific refusal: only the host switch decides whether the app starts                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-GATE-011 | A supervising host with the MCP server on starts an app whose manual automation reaches an instance step; an admin's AI client is offered that automation and starts it, and a member whose role may not start it is not offered it and her call answers as a tool the server does not have | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-GATE-012 | sovrium validate accepts an automation started by a record event on a table any member may write when it reaches an instance step, directly, through a template or through a called automation                                                                                              | ✅     |

The ids `-008`, `-009`, `-013` and `-014` are not used (DEC-1741).

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/instance/instance-slug.ts`
- **Agent tool list**: `src/domain/models/app/agents/tools.ts` (asserted by `tools.test.ts`)
- **Handler gate**: `src/application/use-cases/automations/action-handlers/instance.ts`
- **Boot gate**: `src/domain/models/app/automations/actions/instance/host-actions-gate-validation.ts`, `src/application/use-cases/server/validate-boot-environment.ts`
- **Environment**: `src/domain/models/process-env/host-actions.ts`
- **E2E Spec**: `specs/automations/actions/instance/operator-gate.spec.ts`

---

## US-AUTOMATIONS-ACTIONS-INSTANCE-CONTROL: Unit control

**As a** developer writing a fleet agent,
**I want to** read the state of a supervised app and what it holds, and start, suspend, restart or remove it,
**so that** the agent can reconcile what runs on the host with what the control plane says should run.

### Configuration

```yaml
automations:
  - name: report-crm
    trigger:
      type: cron
      expression: '*/30 * * * * *'
    actions:
      - name: crmState
        type: instance
        operator: status
        props:
          slug: crm
      - name: suspendWhenFailed
        type: path
        operator: branch
        props:
          mode: first-match
          paths:
            - name: failed
              condition:
                conditions:
                  - field: '{{steps.crmState.active}}'
                    operator: equals
                    value: failed
              actions:
                - name: suspend
                  type: instance
                  operator: stop
                  props:
                    slug: crm
```

### Design Notes

**The units each operator touches are fixed.** `status` reads `sovrium-app@<slug>.service`; `start` starts `sovrium-app@<slug>.socket` and lets the first request wake the app; `stop` stops the socket, `sovrium-proxy@<slug>.service` and the app in one call, because stopping the app alone is not a suspend while its socket still listens; `restart` stops the socket, the proxy and the app in one call, then starts the socket and the app in one call; `remove` stops like `stop` and, with `purge: true`, deletes the instance directory — the host half of erasing an app, its database and files living elsewhere. A purge that meets an entry the agent may not remove (a file a unit wrote under its own user, in a folder the agent may not write into) fails the step naming that entry and its owner by user id, which often has no name on the host; the step is never retried by the engine, and the same purge succeeds once the entry is removable. A purge of an app already removed succeeds, so a reconcile pass that repeats it converges. The search for that entry reads at most 10,000 entries of the directory: when the removal fails for a reason no entry shows (a busy mount, a file marked immutable) and the search reaches that bound, the step fails with the removal's own error, followed by "(no entry blocking the removal among the first 10,000 read)", instead of reading the whole tree. This bound has no end-to-end criterion: a removal that fails for a reason no entry shows cannot be produced without root, so a unit test of the search pins it. Removing such an entry with more privilege than the agent's own is the host's (its unit policy), not the engine's.

**A restart is a stop, then a start — never `systemctl restart`** (DEC-500). The proxy `Requires=` the app, so restarting the app restarts the proxy too, and the proxy's `ExecStopPost` — the idle-exit stop of the app — queues a stop of the app that cancels the app's own restart job: systemd answers `Job for sovrium-app@<slug>.service canceled.` and exits 1. That happens on every restart while the proxy runs, which is always for a live app once it has served one request. Stopping the proxy and the app in the SAME call puts both stops in one transaction, into which the proxy's own stop of the app merges instead of cancelling anything. The socket is stopped in that same call, first, because a socket still listening during the stop lets a request wake the proxy, which requires the app, and the start job that follows replaces the app's pending stop: `systemctl stop` then exits 1 with the same `canceled` message. The socket and the app are then started in one call: the socket listens again and holds incoming requests until the app answers, the app is started at once so the restart reports whether the new release boots, and the proxy comes back with the next request through the socket. The start waits up to 150 seconds — longer than the unit's own 60-second start limit plus the old process's stop — so the step reports systemd's verdict rather than its own impatience (held by a unit test of the adapter). `apply` and `rollback` restart the same way.

**`status` is read with `systemctl show --property=…`, parsed by name.** `--value` prints the values in systemd's own order rather than the order asked for, so the answer is read as `Key=Value` lines. `active` is one of `active`, `inactive`, `failed`, `activating`, `deactivating`, `unknown` (any other state); `mainPid` and `memoryBytes` are absent when systemd reports none (`0`, `[not set]`); `memoryBytes` is the unit's `memory.current`; `revision` is the release `current` points at, absent before the first `apply`. How the unit's last run ended comes with it: `unitResult` is systemd's `Result` (`success`, `exit-code`, `signal`, `timeout`, …), `execMainStatus` the main process's exit status, and `invocationId` the 32-hex id systemd gave the unit's current run — absent when systemd names none, on a unit not started since the host booted. The field is `unitResult`, not `result`: `{{steps.<name>.result}}` already names every step's whole output.

**`usage` answers what an app holds, from the app's own side** (DEC-948). A fleet node that sells a database and a files allowance per plan needs the size of each app's database and of its stored files. That is not a fact systemd keeps, so it is not on `status`, which stays one cheap `systemctl show` a reconcile loop calls on every tick; `usage` is a separate step the author schedules (hourly, daily). The supervising agent cannot read an app's data — each app runs as its own system user — so, like `seed` and `backup`, `usage` starts the one-shot unit `sovrium-usage@<slug>.service`, which runs `sovrium usage project/app.json --report <instance dir>/usage/report.json` as the app, with the app's own environment, and the step answers the report and deletes it. A report left by an earlier run is removed before the unit starts, so a unit that leaves none fails the step rather than answering last week's figure. The output is `{ slug, database, databaseBytes, storage, filesBytes, measuredAt, unmeasured }`: SQLite is the database file plus its write-ahead log, PostgreSQL is `pg_database_size` of the database the app was handed, local files are the bytes under the storage directory (no link followed), and files in S3 or in the database are summed from the storage catalogue — no bucket listing, so the figure costs one query whatever the bucket holds. A figure that cannot be measured is `null`, never `0`, and `unmeasured` says which and why; the step still succeeds. The report carries numbers only. The host must define the unit and let the agent start it, as it does for the seed unit.

**A refused command fails the step and says why.** A non-zero exit of `systemctl` — polkit refusing a unit, a unit that does not exist — fails the step with the unit name and the tool's own message.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                         | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-INSTANCE-CONTROL-001 | status reads the unit's state, main process, restart count and memory use                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-CONTROL-002 | status of an app that is not running reports it inactive, with no process and no memory figure                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-CONTROL-003 | start starts only the app's socket                                                                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-CONTROL-004 | stop suspends the app: its socket, its proxy and the app stop in one call                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-CONTROL-005 | restart stops the app's socket, proxy and app in one call, then starts the socket and the app in one call                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-CONTROL-006 | remove stops the app and keeps its directory, and with purge deletes the directory                                                                                                                | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-CONTROL-007 | a command the host refuses fails the step with the unit and the refusal                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-CONTROL-008 | status reports how the unit's last run ended (systemd's result for it, the main process exit status and the invocation id) and omits the invocation of a unit that never ran                      | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-CONTROL-009 | usage runs the app's one-shot usage unit and answers what the app holds (its SQLite database with its write-ahead log, and its stored files), then deletes the report the unit left               | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-CONTROL-010 | when the usage unit is refused the step fails with the unit and the refusal, and when it leaves no report the step fails saying so. A report an earlier run left behind is never answered         | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-CONTROL-011 | a purge that cannot remove an entry of the app's directory fails the step naming that entry and its owner's user id, and once the entry can be removed the same purge removes the whole directory | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-CONTROL-012 | purging an app whose directory is already gone succeeds, so a removal that is repeated converges                                                                                                  | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/instance/status.ts`, `start.ts`, `stop.ts`, `restart.ts`, `remove.ts`
- **Ports**: `src/application/ports/services/instance-supervisor.ts`, `src/application/ports/services/process-runner.ts`
- **Adapters**: `src/infrastructure/process/systemd-supervisor-live.ts`, `src/infrastructure/process/process-runner-live.ts`
- **E2E Spec**: `specs/automations/actions/instance/unit-control.spec.ts`

---

## US-AUTOMATIONS-ACTIONS-INSTANCE-RELEASE: Signed release

**As a** developer writing a fleet agent,
**I want to** write a new release of a supervised app from a signed bundle, and roll it back,
**so that** a deploy reaches the host only when the control plane signed it, and a bad deploy is one step from undone.

### Configuration

```yaml
automations:
  - name: apply-crm
    trigger:
      type: webhook
      method: POST
    actions:
      - name: release
        type: instance
        operator: apply
        props:
          slug: crm
          bundle:
            objectKey: '{{trigger.data.objectKey}}'
          signature:
            keyId: cloud-2026
            algorithm: ed25519
            value: '{{trigger.data.signature}}'
          revision: '{{trigger.data.revision}}'
          env:
            PORT: '5201'
            DATABASE_URL: $env.CRM_DATABASE_URL
```

### Design Notes

**The signature covers the manifest, and the manifest covers every byte.** `signature.value` is a detached Ed25519 signature over the exact bytes of the bundle's `manifest.json`, checked against the key `keyId` names in `SOVRIUM_BUNDLE_PUBLIC_KEYS`; every entry is then checked against the manifest's size and sha256, and an entry the manifest does not list is refused. A bundle that fails any check writes nothing and restarts nothing.

**The release lands whole or not at all.** It is written under a temporary name and renamed to `rev-<revision>/`, then `current` is pointed at it, then `env` (mode 0640) and `status.json` (`revision`, `previousRevision`, `appliedAt`, `previousAppliedAt`, `port` read from the release's `PORT`) are written, then the app's socket is started (`systemctl start sovrium-app@<slug>.socket`) and the app is restarted the way `restart` does it: `systemctl stop sovrium-app@<slug>.socket sovrium-proxy@<slug>.service sovrium-app@<slug>.service`, then `systemctl start sovrium-app@<slug>.socket sovrium-app@<slug>.service`. A plain `systemctl restart` of the app is cancelled by its own proxy on a live host (see Unit control). The host's proxy reaches an app through that socket, not its port, so an app applied without it answers its own health probe while its public address answers 502 — and stays down after a reboot. Starting a socket already listening changes nothing, so a redeploy is unaffected; a rollback only restarts, since the release it returns to was started by its own apply. `revision` names a directory, so it is 1 to 64 letters, digits, `.`, `_` and `-`, never starting with `.` or `-`.

**Applying what is already current is a no-op.** The reconcile loop calls `apply` on every tick; the revision `current` already points at answers `applied: false` and restarts nothing.

**A stored bundle is read from the store, not from this app's catalog.** In a fleet the control plane writes the bundle into the object store it shares with the agent, so the agent's own storage catalog has no row for it. `bundle.objectKey` is therefore read like every other key an automation names: the object's size comes from the store itself (an S3 HEAD, a stat on local storage), the 100 MiB stored cap is checked against that size before a byte is downloaded, and a key with nothing in the store fails the step naming it.

**Rollback swaps, it does not delete — and it keeps each release's date** (DEC-500). `rollback` points `current` at the release `status.json` records as previous, records the swap, and restarts; rolling back twice returns to where it started. `appliedAt` always means when the revision now current was applied: a rollback gives it back the restored release's own time (`previousAppliedAt`, which each apply records), keeps the other one as `previousAppliedAt`, and writes the moment of the swap as `rolledBackAt`, which the step also returns. The next `apply` writes its own `appliedAt` and drops `rolledBackAt`. A `status.json` written before `previousAppliedAt` existed has no time to give back: the rollback then dates the restored release with the swap itself. The crash journal of `health` anchors on `rolledBackAt` when there is one, else on `appliedAt` (held by a unit test).

**Reading why an apply failed.** An `apply` marked `continueOnError: true` lets the run go on, and a later step reads `{{steps.<name>.status}}` (`failed`) and `{{steps.<name>.error.message}}`, the text the run history records (`US-AUTOMATIONS-STEP-METADATA`).

### Acceptance Criteria

| Spec ID                                             | Criterion                                                                                                                                                                                                                                                                                      | Status |
| --------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-INSTANCE-RELEASE-001          | A signed bundle is written as the current release with its env file and status, and the app restarts                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-RELEASE-002          | A bundle signed by another key is refused, and nothing is written or restarted                                                                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-RELEASE-003          | A bundle altered after it was signed is refused, and nothing is written or restarted                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-RELEASE-004          | A signature naming a key the host does not hold is refused                                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-RELEASE-005          | Applying the revision already current changes nothing and restarts nothing                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-RELEASE-006          | rollback points the app back at its previous release and restarts it                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-RELEASE-007          | A bundle stored in the app's own storage is applied by its object key                                                                                                                                                                                                                          | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-RELEASE-008          | A bundle that unpacks past 256 MiB is refused naming the cap, and nothing is written or restarted                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-RELEASE-009          | A bundle another app wrote into the shared object store is applied by its key, though this app never catalogued it                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-RELEASE-010          | On local storage, a bundle written into the storage directory by another process is applied by its key                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-RELEASE-011          | An object key with nothing stored under it fails the step naming the key, and nothing is written or restarted                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-RELEASE-012          | A stored object weighing more than 100 MiB is refused by the size the store reports, though this app never catalogued it                                                                                                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-RELEASE-013          | An applied release starts the app's socket, then stops its proxy and the app in one call and starts the app; a release already current touches nothing                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-RELEASE-014          | A new release of an app whose proxy is serving it is applied, the proxy and the app stopping in one call before the app starts                                                                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-RELEASE-015          | Rollback records when it happened and gives back the release time of the revision it restores, and the next apply clears it                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-RELEASE-016          | A run someone started by hand applies no file a table field stores, by key, and fails with `Resource not found` exactly as for a key nothing holds, and nothing reaches the host; a bundle the control plane stored is still applied, and an admin who started it reads the step's own answers | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-RELEASE-REGRESSION-2 | A member applies a stored bundle by hand, and reaches only what the control plane stored                                                                                                                                                                                                       | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/instance/apply.ts`, `rollback.ts`
- **Bundle format**: `src/application/use-cases/server/bundle-manifest.ts`, `bundle-verification.ts`
- **Signature check**: `src/application/use-cases/server/signed-bundle.ts`, `src/domain/kernel/identity/ed25519.ts`
- **Release layout**: `src/infrastructure/process/instance-releases.ts`
- **E2E Spec**: `specs/automations/actions/instance/signed-release.spec.ts`

---

## US-AUTOMATIONS-ACTIONS-INSTANCE-HEALTH: Health and logs

**As a** developer writing a fleet agent,
**I want to** probe whether a supervised app answers and read its last log lines,
**so that** the agent reports a deploy as healthy only when the app actually serves, and can attach the reason when it does not.

### Configuration

```yaml
automations:
  - name: check-crm
    trigger:
      type: webhook
      method: POST
    actions:
      - name: probe
        type: instance
        operator: health
        props:
          slug: crm
      - name: recentLogs
        type: instance
        operator: logs
        props:
          slug: crm
          lines: 50
          since: '2026-10-08T09:00:00'
      - name: seedLogs
        type: instance
        operator: logs
        props:
          slug: crm
          unit: seed
          lines: 20
```

### Design Notes

**The probe never leaves the host.** `health` sends `GET http://127.0.0.1:<port>/api/health` to the port the last `apply` recorded. The address is built by the engine and is always loopback, so it does not go through the outbound URL checks an `http` step does. An app that does not answer, or answers with an error, is a successful step with `ok: false` that the workflow branches on; a slug with no recorded port fails the step.

**The probe waits for an app that is still booting** (DEC-500). An app restarted onto a release refuses connections until its server listens, which takes tens of seconds for a large app. `health` therefore asks again, at a short interval, until the app answers or the operator's `SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS` (10 seconds by default) runs out; `latencyMs` is the whole wait, from the first attempt to the answer. The probe goes to the app's port, never through its socket, so it never wakes a suspended app: a suspended app is `ok: false`, however long the wait.

**Logs come from the journal, bounded.** `logs` runs `journalctl -u sovrium-app@<slug>.service --no-pager -n <lines>` (100 by default, at most 1000), plus `--since=<since>` when given as an ISO 8601 date or date-time; nothing else reaches the command line.

**Logs name the unit that failed (`-012`..`-016`).** `logs` takes an optional `unit`, one of five words, each naming one fixed unit of the slug — the units the host defines for every supervised app (DEC-503):

| `unit`          | Journal read                     |
| --------------- | -------------------------------- |
| `app` (default) | `sovrium-app@<slug>.service`     |
| `seed`          | `sovrium-seed@<slug>.service`    |
| `backup`        | `sovrium-backup@<slug>.service`  |
| `restore`       | `sovrium-restore@<slug>.service` |
| `proxy`         | `sovrium-proxy@<slug>.service`   |

- **Never a unit name.** Any other value — another word, a unit name such as `sovrium-app@billing.service`, a `{{template}}` — is refused when the config is read. The host lets the engine read the journal of the `sovrium-*@` units only, and a free unit name would let a config read the journal of any unit on the machine; the engine re-checks the value before `journalctl` runs, whatever road the step came by.
- **One shape for every unit.** Without `unit`, the step reads the app. `lines` (100 by default, at most 1000) and `since` apply to every unit the same way, the command is `journalctl -u <unit> --no-pager -n <lines>` plus `--since=<since>`, and the output is `{ slug, lines }`. The lines are admin-only whatever unit they come from.
- **Not run-scoped.** `logs` reads the unit's newest lines; it never narrows to one run. Reading the current run only (`_SYSTEMD_INVOCATION_ID=`) belongs to the journal an unhealthy `health` step carries, and stays the app's. A one-shot unit's newest lines are its last run's; an agent that must exclude an earlier run passes `since` with the moment it started the unit.
- **The gate holds.** With `SOVRIUM_HOST_ACTIONS` off, an app declaring a `logs` step on any unit does not boot, refused by the gate sentence, exactly as one reading the app.

**An unhealthy probe says why (`-005`, `-006`).** `start` and `apply` only start a socket-activated unit, so an app that crashes on its first request leaves both steps successful. When the probe gets no healthy answer, `health` reads the app's journal once — at most 16 KiB kept, newest lines first to survive, 5 seconds at most — and the lines land in its output as `journal` (DEC-407).

**The journal is the current run's, and says when there is none** (DEC-500, amends DEC-407). A time window alone would quote the wrong process when the restart onto a release never happened. So the read starts with `systemctl show --timestamp=unix --property=ActiveState,SubState,Result,ExecMainStatus,InvocationID,ExecMainStartTimestamp sovrium-app@<slug>.service`, and `journal` opens with one line saying what systemd reports, such as `sovrium-app@crm.service is failed (sub-state failed, result exit-code, main process exit status 1)`. Then:

- when systemd names the unit's current run and its process started at or after the release time (compared in whole seconds), the lines are that run's only — `journalctl _SYSTEMD_INVOCATION_ID=<id> + INVOCATION_ID=<id> --no-pager -n 50`: what its process printed and what systemd wrote about it. The id is used only when it is 32 hex digits;
- when that run started before the release, nothing is read and the second line says `no process of sovrium-app@<slug>.service has started since <release time>`;
- when systemd names no run (the unit has not started since the host booted), the lines are the unit's since the release time — `journalctl -u sovrium-app@<slug>.service --no-pager -n 50 --since=<release time>` — or over the last five minutes (`--since=-5min`) when no release time is recorded.

The release time is `rolledBackAt` when a rollback recorded one, else `appliedAt`. A `systemctl show` that fails leaves the summary line out and reads by time, as when no run is named. A healthy probe reads nothing. A journal read that fails leaves `journal` out and never fails the step. There is no option to turn it off: `logs` stays the way to read more.

**Journal lines are for admins only (`-007`).** The `journal` of a `health` step and the `lines` of a `logs` step are shown only to an admin-equivalent reader. Anyone else who may read the run — the person who started it by hand, an approver a request on it names — reads both steps with their status and the rest of their output (`slug`, `ok`, `status`, `latencyMs`), without those lines, on every answer that carries the run. An admin reads the run whole.

**A copy of the journal is still the journal (`-008`).** Admin-only text stays admin-only wherever a run substitutes it (DEC-424, DEC-407). A reader who is not an admin-equivalent never receives the journal or log lines, on any step or answer of the run, whichever step carries them; an admin reads the run whole.

**Two journal edge cases, held by unit tests (DEC-407).** In `src/infrastructure/process/instance-journal.ts` and `systemd-supervisor-live.ts`:

- a newest line longer than 16 KiB on its own is cut to the 16 KiB cap and kept, so `journal` carries the end of the error rather than nothing;
- a `status.json` that cannot be parsed takes the `--since=-5min` window, exactly like one with no `appliedAt`, instead of leaving `journal` out.

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                          | Status |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-INSTANCE-HEALTH-001 | health probes the app on its recorded loopback port and reports it healthy                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HEALTH-002 | health of an app that does not answer is a successful step reporting it unhealthy                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HEALTH-003 | logs returns the app's last journal lines, read with a bounded, checked command line                                                                                               | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HEALTH-004 | asking for more than 1000 log lines is refused when the config is read                                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HEALTH-005 | health of an app that does not answer carries a line saying what systemd reports about its unit, then the journal of the unit's current run only, read with a bounded command line | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HEALTH-006 | health of an app with no recorded release time reads its journal over the last five minutes                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HEALTH-007 | a member who started a check by hand reads its health and logs steps without the journal lines, while an admin reads them                                                          | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HEALTH-008 | journal text a later step copies stays admin-only, so a member who started the check reads the later step without it while an admin reads it                                       | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HEALTH-009 | health of an app still booting waits for it, up to the probe wait the operator sets, and reports it healthy once it answers                                                        | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HEALTH-010 | health of an app whose process has not started since its release says so, instead of quoting the process that ran before it                                                        | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HEALTH-011 | health of an app with no run systemd can name reads its journal since its last release                                                                                             | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HEALTH-012 | logs reads the app's unit when no unit is named and when unit is app, so an existing step is unchanged                                                                             | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HEALTH-013 | logs with unit seed reads the seed unit's journal, with the same lines bound and since window                                                                                      | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HEALTH-014 | logs with unit backup, restore or proxy reads that unit's journal                                                                                                                  | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HEALTH-015 | a unit that is not one of the five words, a unit name or a template included, is refused when the config is read                                                                   | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HEALTH-016 | with the host switch off, an app reading the seed unit's logs does not boot, refused by the gate                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HEALTH-017 | The operator bounds how long a health probe waits with `SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS`, and a value outside 100 to 60000 refuses the boot naming the variable                 | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/instance/health.ts`, `logs.ts` (`unit`)
- **Unit names**: `src/infrastructure/process/systemd-supervisor-live.ts`
- **E2E Spec**: `specs/automations/actions/instance/health-and-logs.spec.ts`

---

## US-AUTOMATIONS-ACTIONS-INSTANCE-BACKUP: Backup and restore

**As a** developer writing a fleet agent,
**I want to** back a supervised app up to storage and restore it from an archive,
**so that** nightly backups and the reset of a demo app run from an automation rather than from shell scripts on the host.

### Configuration

```yaml
automations:
  - name: nightly-crm-backup
    trigger:
      type: cron
      expression: '0 3 * * *'
    actions:
      - name: archive
        type: instance
        operator: backup
        props:
          slug: crm
          destination:
            objectKey: backups/crm/nightly.tar.gz
```

### Design Notes

**The backup runs as the app, not as the agent.** A supervised app runs under its own system user, whose data the agent cannot read, and the host lets the agent start, stop and restart units only. So `backup` starts the one-shot unit `sovrium-backup@<slug>.service`, which runs `sovrium backup` as the app and leaves `<instances>/<slug>/backup/backup.tar.gz`; the step uploads it to `destination.objectKey` in the agent's own storage and deletes the local copy. The app keeps running.

**A restore is stop, restore, start — and stays stopped if the middle fails.** `restore` copies the archive from `source.objectKey` to `<instances>/<slug>/restore/restore.tar.gz`, stops the app as `stop` does, starts `sovrium-restore@<slug>.service` (which runs `sovrium restore` as the app), starts the app's socket again and deletes the local copy. If the restore unit fails, the step fails and the app is left stopped, so a half-restored app is never served.

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                                                                                                                                                                                                                               | Status |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-INSTANCE-BACKUP-001          | backup runs the app's backup unit and stores the archive at the destination key                                                                                                                                                                                                                                                         | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-BACKUP-002          | restore stops the app, runs its restore unit on the archive, and starts the app again                                                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-BACKUP-003          | a failed restore fails the step and leaves the app stopped                                                                                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-BACKUP-004          | restore reads an archive another app wrote into the shared object store, though this app never catalogued it                                                                                                                                                                                                                            | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-BACKUP-005          | A run someone started by hand restores from `source.objectKey` only as its starter may read that key: a file in a table field's bucket and a key nothing holds fail alike with `Resource not found`, and nothing reaches the host; an admin who started it reads the step's own error, and an archive no bucket holds is still restored | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-BACKUP-006          | A run someone started by hand backs up onto no `destination.objectKey` that already holds a file it did not write, a file no bucket holds included: it fails with `Resource not found` before the backup unit runs, and nothing is written; an admin who started it replaces the file                                                   | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-BACKUP-REGRESSION-2 | A member restores and backs up by hand only through keys her run may reach                                                                                                                                                                                                                                                              | ✅     |

> **A backup's destination is checked again when the archive is written (unit level).** `-006` judges `destination.objectKey` before the backup unit runs, and the unit may run for minutes. In a run someone started by hand, the destination is judged again immediately before the archive is stored, and when the first check found it free the archive is written create-only, so a file stored at the key since fails the step with `Resource not found` and keeps its bytes; the archive the unit produced is not kept. Held by a unit test with a fake supervisor that stores a file at the key while its backup runs.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/instance/backup.ts`, `restore.ts`
- **E2E Spec**: `specs/automations/actions/instance/backup-and-restore.spec.ts`

---

## US-AUTOMATIONS-ACTIONS-INSTANCE-SEED: Seed data

**As a** developer writing a fleet agent, **I want to** load a supervised app's seed data from the
release it runs, as that app, **so that** a developer's `sovrium seed --app` and `sovrium deploy
--seed` fill a hosted app with the engine's own seeder — silently, with no row ever replayed through
the app's API — and the run's report comes back to them (`US-CLI-COMMANDS-SEED-REMOTE`).

### Configuration

```yaml
automations:
  - name: run-seed
    trigger:
      type: webhook
      method: POST
    actions:
      - name: seeded
        type: instance
        operator: seed
        props:
          slug: crm
          mode: '{{trigger.data.mode}}'
          dryRun: '{{trigger.data.dryRun}}'
```

### Design Notes

**The seed runs as the app, from its own release.** A supervised app's data belongs to its own system user, whose files the agent cannot read or write, and the host lets the agent start, stop and restart units only — so `seed` does what `backup` does. It refuses at once when `<instances>/<slug>/current/seed/` does not exist, before writing or starting anything. Otherwise it writes the run's options — `{ mode, tables?, today?, dryRun? }` — to `<instances>/<slug>/seed/request.json`, starts the one-shot unit `sovrium-seed@<slug>.service`, which runs `sovrium seed project/app.json --request <that file> --report <instances>/<slug>/seed/report.json` as the app from `current/`, then returns the report (`seedReportSchema`) as the step's output, adds the release's `revision`, and deletes both files.

**The seeder decides, here as on a laptop.** Everything the local command refuses — an `upsert` on a table with neither `mergeOn` nor exactly one unique field, a seed file naming a table the config no longer has, an unknown `--table` — the host refuses with the same words: the unit writes the refusal into the report file as `error`, and the step fails with it. When the unit fails without a report, the step fails with the unit's name and the host's refusal. A dry run computes its plan against the app's real data: a table that holds rows under `if-empty` is reported `skipped` with its row count.

**No backup inside the step.** A `replace` deletes rows; the agent that runs one calls `instance/backup` first. Keeping the two apart lets the backup be stored where the agent stores every backup, and lets a dry run of a `replace` take none.

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                  | Status |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-INSTANCE-SEED-001        | seed loads the current release's seed files into the app's own data through its seed unit and returns the per-table report | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-SEED-002        | a dry run reports the plan against the app's data, a table that holds rows reported skipped, and writes nothing            | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-SEED-003        | a release with no seed folder fails the step before any unit is started                                                    | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-SEED-004        | an upsert on a table with no merge key fails the step with the seeder's own message, and writes nothing                    | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-SEED-005        | tables restricts the run to the tables it names                                                                            | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-SEED-REGRESSION | a fleet agent previews, seeds and re-seeds a supervised app, and every refusal holds                                       | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/instance/seed.ts`; report and request shapes in `src/domain/models/api/automations/cloud/seed-run.ts`
- **Handler**: `src/application/use-cases/automations/action-handlers/instance.ts`
- **The unit it starts**: `sovrium-seed@.service`, defined on the host beside `sovrium-backup@.service`
- **E2E Spec**: `specs/automations/actions/instance/seed-data.spec.ts`

---

## US-AUTOMATIONS-ACTIONS-INSTANCE-ENGINE: Engine store

**As a** developer writing a fleet agent,
**I want to** install a verified Sovrium release on the host and have each supervised app run the engine its own release names,
**so that** upgrading an app's engine is a redeploy of that app alone, a rollback brings its old engine back with its old release, and no binary is ever swapped under every app at once.

### Configuration

```yaml
automations:
  - name: deploy-crm
    trigger:
      type: webhook
      method: POST
    actions:
      - name: engine
        type: instance
        operator: engineInstall
        props:
          version: '{{trigger.data.engineVersion}}'
      - name: release
        type: instance
        operator: apply
        props:
          slug: crm
          bundle:
            objectKey: '{{trigger.data.objectKey}}'
          signature:
            keyId: cloud-2026
            algorithm: ed25519
            value: '{{trigger.data.signature}}'
          revision: '{{trigger.data.revision}}'
          engine:
            version: '{{trigger.data.engineVersion}}'
          env:
            PORT: '5201'
  - name: prune-engines
    trigger:
      type: cron
      expression: '0 4 * * *'
    actions:
      - name: prune
        type: instance
        operator: enginePrune
        props:
          keep: []
```

### Design Notes

**One binary per version, in a store the apps can run but not change** (DEC-501). `SOVRIUM_ENGINES_DIR` (default `/var/lib/sovrium/engines`) holds `<version>/sovrium`, mode 0555, in directories of mode 0755. A version is written into a temporary directory inside the store and renamed into place under a lock taken per version, so two steps asking for the same version at once install it once, and neither ever sees half a binary. A version is installed when `<version>/sovrium` exists: no checksum file or marker sits beside it, so a store filled by hand or by a host migration, holding the binary alone, reads the same. The store sits beside the instances, so `engines` is not a slug an app can take: it is refused like any slug outside the rule, written literally or resolved from a template.

**`engineInstall` trusts the signature, never the source.** `version` is a release number, `<major>.<minor>.<patch>` and nothing else: a pre-release or `latest` is refused when the config is read, and a template resolving to one is refused before anything is downloaded. The step fetches `sovrium-<version>-<os>-<arch>.tar.gz`, its `.sha256` and its `.tar.gz.sig` from the GitHub release, over HTTPS and with the download timeout `sovrium update` uses, then checks in order: the archive against the published sha256; the detached Ed25519 signature against the release keys embedded in the running binary — the very check `sovrium update` runs; and that the unpacked binary's `--version` prints exactly the version asked for. Any refusal fails the step naming the version and the check, and leaves nothing in the store. A version already installed answers `installed: false` and downloads nothing.

**A mirror is allowed because it can only withhold.** `SOVRIUM_UPDATE_DOWNLOAD_HOST`, the variable `sovrium update` reads, replaces `github.com` for both. Requests stay HTTPS, the final redirect included, except to a loopback host. A mirror cannot make the host run a binary nobody signed: the keys come from the running binary, and the only variable that replaces them, `SOVRIUM_UPDATE_SIGNING_KEYS`, is honoured only when the download host is loopback — the stand-in a test runs.

**`apply` links the engine inside the release.** With `engine: { version }`, the version must already be installed; otherwise the step fails naming it and writes nothing. The release directory gets `.engine`, an absolute symlink to `<store>/<version>/sovrium`, written before the directory is renamed into place, so a release and its link appear together. Without `engine`, the link names the running engine's own version, and the running binary is first copied into the store if that version is missing — the releases of an agent that never passes `engine` are linked too. The output adds `engine` (the version linked) and `engineRaised`: `true` when the release changed and its engine is newer than the current release's, or the current release has no link at all; `false` on an app's first release and on a no-op. An agent reads it to take a backup before switching.

**`.engine` is not a bundle entry.** A bundle holding `.engine`, or anything under it, is refused before anything is written, even when its manifest lists the entry and the signature covers it. The manifest's entry paths (`project/app.json`, `public/…`, `seed/…`) already leave no room for it; the refusal names `.engine` as reserved all the same, so the name stays reserved if the entry paths ever widen, and the operator reads why.

**The current revision stays a no-op on its own engine.** Re-applying the revision already current changes nothing when `engine` is absent, or names the version that release links. Naming another version is refused: a different engine is a different release, with a revision of its own.

**The engine moves with `current`.** A rollback points `current` at the previous release, and that release carries its own link, so the app comes back on the engine it ran before; `rollback` returns it as `engine`. A rollback never reaches further than the previous release `status.json` records: older revisions may carry no link at all, since a host that adopted the store links only the current and previous ones. `status` adds `engine`, the version `current/.engine` links, absent when the current release has none.

**`enginePrune` keeps what a rollback could reach.** It removes every version in the store that is neither listed in `keep` nor linked by any app's current release or by the previous release its `status.json` records, and returns `removed` and `kept`, each sorted. Older revisions are not consulted, since a rollback only reaches the previous one.

**A newer engine is a one-way door without the backup.** The step that raises an app's engine may migrate its database forward, and migrations never reverse. So an agent never runs an app on an engine older than one it has already run, except by restoring the backup it took before the raise. That rule is the agent's: the engine reports the facts it needs.

**The gate covers both operators.** `engineInstall` and `enginePrune` refuse with the gate sentence while `SOVRIUM_HOST_ACTIONS` is off, from a step or from code, before anything is downloaded or removed; neither is an agent tool.

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                     | Status |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-INSTANCE-ENGINE-001        | engineInstall downloads a release, checks its sha256, its signature and its version, and installs it read-only in the store   | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-ENGINE-002        | a release signed by a key the running engine does not ship is refused, and nothing is installed                               | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-ENGINE-003        | a release whose archive does not match its published sha256 is refused, and nothing is installed                              | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-ENGINE-004        | a release whose binary reports another version is refused, and nothing is installed                                           | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-ENGINE-005        | installing a version already in the store downloads nothing and reports it was not installed again                            | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-ENGINE-006        | two installs of the same version at once download it once, and both succeed                                                   | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-ENGINE-007        | a templated version that is not a release number is refused before anything is downloaded                                     | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-ENGINE-008        | apply with an engine links the release to that engine, and reports when the new release raises it                             | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-ENGINE-009        | apply naming an engine that is not installed fails naming the version, and nothing is written or restarted                    | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-ENGINE-010        | apply without an engine links the running engine, copying it into the store when its version is missing                       | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-ENGINE-011        | re-applying the current revision on its own engine changes nothing, and on another engine is refused                          | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-ENGINE-012        | a bundle holding an entry named .engine is refused even when signed, and nothing is written or restarted                      | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-ENGINE-013        | rollback brings the previous release back on the engine it linked, and rolling back again returns to the newer one            | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-ENGINE-014        | status reports the engine the current release runs                                                                            | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-ENGINE-015        | enginePrune removes the versions nothing links, keeping those listed and those of every current and previous release          | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-ENGINE-016        | with the host switch off, engineInstall and enginePrune are refused with the gate sentence, nothing downloaded or removed     | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-ENGINE-017        | a templated slug resolving to engines, the name of the store, is refused as reserved before anything runs                     | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-ENGINE-REGRESSION | a fleet agent installs two engines, moves an app onto the newer one, rolls it back, prunes the store, and every refusal holds | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/instance/engine-install.ts`, `engine-prune.ts`, `apply.ts` (`engine`)
- **Release verification**: `src/domain/kernel/identity/release-signature.ts`, `src/domain/models/process-env/release-download.ts`
- **Release layout**: `src/infrastructure/process/instance-releases.ts`
- **Bundle format**: `src/application/use-cases/server/bundle-manifest.ts`
- **E2E Spec**: `specs/automations/actions/instance/engine-store.spec.ts`

---

## US-AUTOMATIONS-ACTIONS-INSTANCE-HOST: Host resources

**As a** developer writing the agent that supervises the Sovrium apps of one machine,
**I want to** read how full the machine's disks are and how much memory and CPU my instance may use,
**so that** the agent's regular report to the control plane says the disk is filling up before every app on the machine stops writing at once.

### Configuration

```yaml
automations:
  - name: report-host
    trigger:
      type: cron
      expression: '0 */15 * * * *'
    actions:
      - name: host
        type: instance
        operator: hostResources
        props: {}
      - name: send
        type: http
        operator: post
        props:
          url: https://control.example.com/api/nodes/fleet-01/resources
          body:
            diskUsedPercent: '{{steps.host.disks.data.usedPercent}}'
            diskFreeBytes: '{{steps.host.disks.data.freeBytes}}'
            memoryAvailableBytes: '{{steps.host.memory.availableBytes}}'
```

### Design Notes

**One more read in the instance family, behind the same switch** (DEC-1662). `hostResources` answers figures about the machine the app runs on, so it belongs to the family that already reaches beyond the app, and it inherits every layer of the operator gate: `SOVRIUM_HOST_ACTIONS` off refuses the boot of an app declaring it and refuses the step called from code; on, it forbids `code/runTypescript` in the same app; it is never an agent tool. It has no environment variable of its own: the switch means "this host is set up for supervision".

**No path ever reaches it.** The step takes no props (`props: {}`), and any prop, a path included, is refused when the config is read. It always measures the same three directories, the ones the family already manages, each reported under its own name:

| Key               | Directory measured                                                           | When it is `null`                                      |
| ----------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------ |
| `disks.data`      | this app's data directory                                                    | only when the filesystem cannot be read                |
| `disks.instances` | `SOVRIUM_INSTANCES_DIR`, where the supervised apps' folders live             | the variable is unset, or the directory does not exist |
| `disks.engines`   | `SOVRIUM_ENGINES_DIR` (default `/var/lib/sovrium/engines`), the engine store | the directory does not exist yet                       |

**The output, in full.** `{ measuredAt, disks: { data, instances, engines }, memory, cpus, unmeasured }`:

- each disk is `{ totalBytes, freeBytes, usedBytes, usedPercent }` for the filesystem holding that directory, read with one `statfs`. `freeBytes` is the space an ordinary process may still write (`f_bavail`), `usedBytes` the space in use (`f_blocks − f_bfree`), and `usedPercent` is `usedBytes / (usedBytes + freeBytes) × 100` rounded to one decimal, the figure `df` reports. Two directories on one filesystem report the same figures;
- `memory` is `{ scope, totalBytes, availableBytes, usedBytes, usedPercent }`;
- `cpus` is `{ scope, count }`;
- a figure that cannot be measured is `null`, never `0`, and is listed in `unmeasured` as `{ figure, reason }` (`figure` is `disks.data`, `disks.instances`, `disks.engines`, `memory` or `cpus`); the step still succeeds, so a report goes out with what could be read. A reason names the variable or the platform, never a path.

**Memory and CPU are this instance's own, not the machine's, when a limit applies.** An app in a container, or in a systemd unit with `MemoryMax=` or `CPUQuota=`, cannot use the machine's memory however much of it is free, and reporting the machine's figures there would both mislead the report and describe the neighbours. So on Linux with cgroup v2 the step reads the process's own cgroup (`/proc/self/cgroup`) and walks up to the root: the smallest numeric `memory.max` on that path is the total when it is below the machine's `MemTotal`, and the available memory is that total minus `memory.current` of the process's own cgroup; the smallest `cpu.max` quota over its period is the CPU count when it is below the CPUs the process may run on. `scope` is `cgroup` when such a limit is the figure answered, `machine` otherwise. Everywhere else (macOS, Windows, Linux with cgroup v1 or no limit) it is the machine's: total memory, the memory the operating system reports available, and the CPUs the process may run on. A quota can make `count` fractional (`1.5`).

**Docker.** Inside a container, `disks` are the filesystems the container sees for those directories (a mounted volume when the data directory is one), and `memory` and `cpus` are the container's limits when it has them (cgroup v2), the host's otherwise.

**What is deliberately left out.** No load average, no uptime, no process or user list, no network figures, no mount point, device name, path or host name. The load average and the uptime are machine-wide on Linux, outside any container's or unit's namespace, so on a machine shared by several apps they would describe the other apps' activity; a control plane that needs them reads them from the machine, not from an app. Disk figures are the exception the feature exists for: the filesystem that fills up is the one this app writes to, whoever else writes to it.

**Who reads the figures.** Only someone the config gives the step to: its author writes it in the config (never an AI agent, never over HTTP). In the run history, the step's figures are shown to admin-equivalent readers only; a member who started the run by hand, or an approver, reads that the step completed without its figures. A webhook trigger's default answer (`{ id, status }`) never carries them. An author who wants them elsewhere says so with a later step (`http/post`, a `webhook/response`), which sends exactly what it names.

**No polling, no log.** The step measures when it runs and at no other time: no background sampler, no cache, nothing stored outside the run's own step record. How often it runs is the author's trigger, typically a cron every few minutes. The engine writes no figure to its own output: the run history is where the figures are kept.

**Platforms.** The same on the compiled binary and from source. `statfs` and the operating system's memory and CPU figures exist on Linux, macOS and Windows; the cgroup reading is Linux-only. The rest of the family needs systemd; this step does not, so it also runs on a machine that supervises nothing yet.

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                       | Status |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-INSTANCE-HOST-001        | with the host switch off, an app declaring a host resources step does not boot, refused with the gate sentence                                  | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HOST-002        | with the host switch off, a host resources read called from code is refused with the gate sentence                                              | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HOST-003        | the step reports the size, free space, use and used percent of the filesystem holding the app's data directory, as numbers, and no path or name | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HOST-004        | the supervised apps' and the engine store's filesystems are reported when their directories exist, and null with a reason when they do not      | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HOST-005        | memory and CPUs are the instance's own limits when a cgroup sets them, the machine's otherwise, and say which                                   | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HOST-006        | a later http post step sends the used percent it names as a number                                                                              | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HOST-007        | the figures reach admin readers only: a webhook caller and a member who started the run by hand do not receive them                             | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HOST-008        | the run writes none of the figures to the server's output                                                                                       | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HOST-009        | a host resources step naming any prop, a path included, is refused when the config is read                                                      | ✅     |
| APP-AUTOMATION-ACTION-INSTANCE-HOST-REGRESSION | a fleet agent reads the machine's figures and reports them, and every refusal holds                                                             | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/instance/host-resources.ts`
- **Boot gate**: `src/domain/models/app/automations/actions/instance/host-actions-gate-validation.ts` (it covers every `instance/` step)
- **Environment**: `src/domain/models/process-env/host-actions.ts`
- **E2E Spec**: `specs/automations/actions/instance/host-resources.spec.ts`
