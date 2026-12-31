# Trigger Type: Config Applied

> **Feature Area**: Automations - Config Applied Trigger
> **Schema**: `src/domain/models/app/automations/trigger/config-applied.ts`
> **E2E Specs**: `specs/automations/triggers/config-applied.spec.ts`

## US-AUTOMATIONS-TRIGGERS-CONFIG-APPLIED: Config Applied Trigger

**As a** developer of a site,
**I want to** start an automation each time my app takes a new configuration,
**so that** a publication can be announced, a cache warmed or a search engine told, the way a site builder fires a webhook when a site is published.

### Overview

The `config-applied` trigger starts its automation once the first time the app's database sees a configuration: at a start after a deploy, or when a reload applies an edited file. A restart on the same configuration starts nothing, and neither does going back to a configuration the database has seen before. When several processes take the same configuration, one of them starts the automation and the others do not; processes running different configurations on one database (a rolling deploy) announce each configuration once.

The automation runs beside the server, never in its way: the server is ready, and a reload serves the new configuration, without waiting for any of its steps. Each listening automation is started once per new configuration, even when the server stops between the apply and the start; a run a stop cuts in the middle is closed as interrupted and is not started again.

```yaml
automations:
  - name: announce-publication
    trigger:
      type: config-applied
    actions:
      - name: tell-the-team
        type: http
        operator: request
        props:
          url: $env.TEAM_WEBHOOK_URL
          method: POST
          body:
            text: 'Version {{trigger.data.version}} is live: {{trigger.data.pages}}'
```

Nothing changes the configuration over HTTP in a self-hosted app: the trigger reports an apply, it never causes one. On a self-hosted app a configuration is applied when the server starts on it or when a reload (`sovrium start --watch`, `sovrium reload`) takes an edited file. On Sovrium Cloud a deploy starts the app on the new configuration, which fires the trigger there.

### Trigger Data Context

| Key                                | Value                                                                                 |
| ---------------------------------- | ------------------------------------------------------------------------------------- |
| `{{trigger.data.version}}`         | the sha256 of the configuration as written, its `$env` references unresolved          |
| `{{trigger.data.previousVersion}}` | the version the database recorded last before this one; absent the first time         |
| `{{trigger.data.source}}`          | `start` or `reload`                                                                   |
| `{{trigger.data.files}}`           | the configuration files whose content changed (none for a configuration passed whole) |
| `{{trigger.data.pages}}`           | the paths of the pages added, removed or changed                                      |
| `{{trigger.data.appliedAt}}`       | when the configuration was applied (ISO 8601)                                         |

The run never receives the configuration's content, a variable's name or value, or a page's copy.

A change of an environment variable's value alone is no new version: the version reads the configuration as written, with each `$env` reference unresolved.

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                                                                                                                                                       | Status |
| -------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-001          | The first start of a configuration starts the automation once, from start, with its version and no previous one, and a restart on the same configuration starts nothing                                         | ✅     |
| APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-002          | A start on an edited configuration starts the automation once, naming the version it replaced and the path of the page that changed, and not the paths of the pages that did not                                | ✅     |
| APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-003          | What a run receives names the versions, the source and the changed paths, and never the configuration itself nor a variable value                                                                               | ✅     |
| APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-004          | A start on the same configuration with a variable's value changed, even to a page's title, starts nothing                                                                                                       | ✅     |
| APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-005          | Going back to a configuration the database has seen before starts nothing, so each configuration is announced once                                                                                              | ✅     |
| APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-006          | A start whose listening automation waits twenty seconds is ready at once, and the automation finishes afterwards                                                                                                | ✅     |
| APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-007          | A second process starting on the configuration another process on the same database already announced starts nothing                                                                                            | ✅     |
| APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-008          | During a rolling deploy on one database, each configuration is announced once, however many processes start on it                                                                                               | ✅     |
| APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-009          | A reload that takes an edited file starts the automation once, from reload, naming the file and the page that changed                                                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-010          | A reload whose listening automation waits twenty seconds serves the new configuration at once, and the automation finishes afterwards                                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-011          | A reload of a file whose bytes changed but whose configuration did not starts nothing                                                                                                                           | ✅     |
| APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-012          | An announcement a crashed process queued and never started is started once, by the next process to start                                                                                                        | ✅     |
| APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-013          | An announcement cut in the middle by a crash is left alone by the next process while the crashed one's hold is live, then closed as interrupted once it lapses, within about a minute, and is not started again | ✅     |
| APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-REGRESSION   | A studio publishes its site, restarts it, then publishes an edit, and its automation announces each publication once                                                                                            | ✅     |
| APP-AUTOMATION-TRIGGER-CONFIG-APPLIED-REGRESSION-2 | A studio deploys its site across several processes and edits it under watch, and each configuration is announced once                                                                                           | ✅     |

### Unit contracts

Each contract below keeps its unit test, which is cheaper; where an end-to-end criterion now proves the same behaviour across real processes or a real reload, it is named.

- **Once across processes.** The apply is recorded as one row keyed by the configuration's version, inserted only if absent; the process whose insert succeeds starts the automation, so two processes starting together start it once, and a version recorded before is never announced again (A, then B, then A announces A and B once each). Covered end to end by `-007` (a second process on the same configuration) and `-008` (a rolling deploy). Two processes starting at the same instant stay a unit contract: the process-group harness boots one process after the other, so no end-to-end run can make two inserts race.
- **Off the start path, started once.** The apply's row and one queued run per listening automation are written in one transaction; the runs are started on the server's runtime and never awaited. A queued run a stop caught before it started is started by the next boot; a run a stop cut in the middle is closed as interrupted and never started again: by the stop itself when it is graceful, and after a crash once the crashed process's hold on the run lapses, within about a minute, since a starting process cannot tell a crashed one from a live one still working. Covered end to end by `-010` (a reload does not wait), `-012` and `-013`. In `-012` the queued run and its mark are written by the spec, as the crash leaves them: no harness can stop a process between the statement that queues a run and the one that starts it.
- **A reload is the same apply.** A reload that takes an edited file records its apply through the same step as a start, with `source: reload` and the files whose content changed; an edit that changes nothing a checksum sees starts nothing, and the swap never waits for the run. Covered end to end by `-009`, `-010` and `-011`.
- **Operator-caused.** The trigger is started by whoever applied the configuration, never by a visitor: its run acts with the automation's run-as identity like a schedule's, may use any step a schedule may use, and has no request to answer. No route starts it.

### Competitive Analysis

| Platform | Event                         | Notes                                                                                      |
| -------- | ----------------------------- | ------------------------------------------------------------------------------------------ |
| Webflow  | `site_publish` webhook        | fires on each publish with the domains published; no page list                             |
| Netlify  | deploy succeeded notification | fires per deploy, carries the deploy id and commit; a site builder's equivalent of publish |

### Implementation References

- Schema: `src/domain/models/app/automations/trigger/config-applied.ts`
- E2E: `specs/automations/triggers/config-applied.spec.ts`
- Decision: DEC-1540 point 4 and its Amendments A2 and A3
