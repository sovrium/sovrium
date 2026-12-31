# Automation Definitions

> **Feature Area**: Automations - Definitions
> **Schema**: `src/domain/models/app/automations/`

## US-AUTOMATIONS-AUTOMATION-DEFINITIONS-001: Automation Definitions

**As a** developer,
**I want to** define named workflow automations in my app configuration,
**so that** I can automate business processes without writing custom server code.

### Configuration

```yaml
automations:
  - name: welcome-email
    label: Send Welcome Email
    description: Send a welcome email when a new user signs up
    trigger:
      type: auth
      events: [signUp]
    actions:
      - name: sendEmail
        type: email
        operator: send
        props:
          to: '{{trigger.data.user.email}}'
          subject: 'Welcome!'
          body: '<h1>Welcome, {{trigger.data.user.name}}!</h1>'
        continueOnError: false
        timeout: 30000
    permissions:
      trigger:
        - admin
        - editor
    retry:
      maxAttempts: 3
    timeout: 60000
    tags: [onboarding, email]
```

Reusable action templates (like components for pages):

```yaml
actions:
  - name: slack-notify
    action:
      name: notify
      type: http
      operator: request
      props:
        url: $env.SLACK_WEBHOOK_URL
        method: POST
        body: { text: '$message' }
      continueOnError: true
    variables:
      message: 'Notification from Sovrium'
```

Referencing a template in an automation:

```yaml
automations:
  - name: new-order-notification
    trigger:
      type: record
      table: orders
      events: [create]
    actions:
      - name: notifyOps
        type: ref
        $ref: slack-notify
        $vars:
          message: 'New order from {{trigger.data.email}}'
```

Environment variables with defaults:

```yaml
env:
  - key: SLACK_WEBHOOK_URL
    description: Slack webhook
    default: 'https://hooks.slack.com/default'
  - key: API_KEY
    required: true
```

An HTTP action pushes to an external system. Errors are handled per action with
`continueOnError` and `retry`; automation actions carry no `onSuccess` / `onError`
response handler (those belong to page-component actions):

```yaml
automations:
  - name: sync-inventory
    trigger:
      type: record
      table: products
      events: [update]
    actions:
      - name: pushToWarehouse
        type: http
        operator: post
        props:
          url: $env.WAREHOUSE_SYNC_URL
          body: { sku: '{{trigger.record.sku}}' }
        retry:
          maxAttempts: 3
        continueOnError: false
```

**Step names inside a reusable template (`-016`, `-017`).** A template in `actions` that is a loop or a path brings its body into every automation that calls it, so the two rules that hold for an automation's own steps hold there too: no step in the body may be named `loop` or `loops`, and no two steps in one template body may share a name. Each refusal says where it sits; the duplicate refusal names the template.

**Placeholders keep an automation off (`-018` to `-020`).** `sovrium import` writes every required parameter a source step did not give as `{{todo.<name>}}` and writes the automation with `enabled: false`. Such an automation stays valid while it is off. Once it is on, explicitly or because `enabled` is left out, every placeholder still in its trigger, in its steps at any depth, or in an action template one of its steps calls is refused, by `sovrium validate` and by startup alike, in one message per placeholder name per step:

> Automation '<automation>' is enabled, but step '<step>' still holds the placeholder {{todo.<name>}}. Set a value for '<name>', or keep the automation at enabled: false until every placeholder is filled in.

A trigger is named as `its trigger '<name>'`, and a template body as `step '<step>', through the action template '<template>',`. The console offers no switch that could turn on an automation the config holds off. Decision: DEC-759.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                                                    | Status |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-DEFINITION-001 | Automation has unique kebab-case name                                                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-DEFINITION-002 | Automation has one trigger                                                                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-DEFINITION-003 | Automation has 1+ actions executed sequentially                                                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-DEFINITION-004 | Action names must be unique within automation                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-DEFINITION-005 | Automation names must be unique across schema                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-DEFINITION-006 | Automation can be disabled via enabled: false                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-DEFINITION-007 | An automation accepts a retry config naming how many attempts to make                                                                                                                                                                                                                        | ✅     |
| APP-AUTOMATION-DEFINITION-008 | Automation supports timeout config                                                                                                                                                                                                                                                           | ✅     |
| APP-AUTOMATION-DEFINITION-009 | Reusable action templates via $ref pattern                                                                                                                                                                                                                                                   | ✅     |
| APP-AUTOMATION-DEFINITION-010 | Actions follow type + operator + props structure                                                                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-DEFINITION-011 | Env vars support default values                                                                                                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-DEFINITION-016 | A step named `loop` or `loops`, at any depth (a reusable action template's body included), is refused by `validate`, naming the step and its path                                                                                                                                            | ✅     |
| APP-AUTOMATION-DEFINITION-017 | Two steps with the same name inside one reusable action template are refused by `validate`, naming the template                                                                                                                                                                              | ✅     |
| APP-AUTOMATION-DEFINITION-018 | An enabled automation whose steps, at any depth, still hold a `{{todo.*}}` placeholder is refused by `validate`, naming the automation, the step and the parameter, and the same automation set to `enabled: false` stays valid                                                              | ✅     |
| APP-AUTOMATION-DEFINITION-019 | The server refuses to start with an enabled automation that still holds a `{{todo.*}}` placeholder, in the words `validate` uses, and starts with it disabled                                                                                                                                | ✅     |
| APP-AUTOMATION-DEFINITION-020 | A `{{todo.*}}` placeholder in the trigger of an enabled automation, or in an action template one of its steps calls, is refused by `validate`, naming the trigger or the template                                                                                                            | ✅     |
| APP-AUTOMATION-DEFINITION-055 | A value of the run that fills a variable of a named code action arrives as the text it is, whether a step, a loop, a branch or a named loop runs the action; a number and a yes/no as themselves, and a word where the code expects no quotes is refused, naming the action and the variable | ✅     |
| APP-AUTOMATION-DEFINITION-056 | A code step in a loop or a branch whose source names a value of the run in `{{ }}` is refused at validation, in the automation or in a named action, naming the step, the reference and `inputData`; at the top level such a text stays as written                                           | ✅     |
| APP-AUTOMATION-DEFINITION-057 | What the configuration itself writes in a source keeps working: a variable holding an expression, a name beginning with a dollar, a text with braces, and a nested step reading `inputData`                                                                                                  | ✅     |
| APP-AUTOMATION-DEFINITION-058 | The comment lines above the first line of code of a step in a loop or a branch may name a value of the run in `{{ }}`: the app starts, the text stays as written and nothing of the value runs; the same braces further down, in a comment or in a text, are refused at validation           | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/index.ts`
- **Action Templates**: `src/domain/models/app/automations/index.ts` (ActionTemplateSchema)
- **Retry Config**: `src/domain/models/app/automations/retry.ts`
- **Env Vars**: `src/domain/models/app/automations/template.ts` (`ENV_VAR_PATTERN` — the `$env.VAR` reference form)

---

## US-AUTOMATIONS-AUTOMATION-DEFINITIONS-002: Concurrency Control

**As a** developer,
**I want to** configure per-automation concurrency limits,
**so that** I can prevent resource exhaustion and ensure automations don't overwhelm external APIs or databases.

### Overview

Each automation supports an optional `concurrency` block whose `limit` (1-50) caps the number of simultaneous runs. When the limit is reached, new trigger events queue in FIFO order and execute as capacity becomes available. Without a concurrency config, automations run in parallel without limits. The runs API exposes queued runs with a `queued` status.

This mirrors n8n's `CONCURRENCY_PRODUCTION_LIMIT` but at the per-automation level — giving operators fine-grained control without artificial plan tiers.

On PostgreSQL several servers can share one database, and a limit of 1 holds across them: a run's server holds it for a minute and renews the hold while the run is under way, and a run whose hold lapsed belongs to a server that is gone. A hold can also read lapsed while its run is under way: the renewal writes the run's own record, so while that record stays locked (a run whose writes overlap, each holding the record until it commits) the renewal waits behind them. The slot is then still taken: a running run whose record is locked counts as under way, whatever its hold says. `APP-AUTOMATION-DEFINITION-052` stands in for those overlapping writes by locking the run's record from its own connection for longer than a hold (DEC-1787). The sweeps that close abandoned runs (a server's boot, the periodic close, the stuck-run sweep) read a locked record the same way: they skip it rather than wait for it, and leave the run to a later sweep, so a run being written is never closed as interrupted (`APP-AUTOMATION-DEFINITION-053`). A run whose server stopped answering (a paused container, a host asleep) still reads `running` once its hold lapsed; when the next run takes the slot from it, that run is closed as interrupted in the same step, so two runs of a one-at-a-time automation never read under way at once, and the stopped server, once it resumes, runs none of that run's later steps (`APP-AUTOMATION-DEFINITION-054`).

### Configuration

```yaml
automations:
  - name: sync-crm
    concurrency:
      limit: 1 # Only one run at a time (sequential processing)
    trigger:
      type: webhook
      method: POST
    actions:
      - name: upsertContact
        type: record
        operator: upsert
        props:
          table: contacts
          filter:
            conditions:
              - field: email
                operator: equals
                value: '{{trigger.data.body.email}}'
          data: { name: '{{trigger.data.body.name}}' }

  - name: send-notifications
    concurrency:
      limit: 5 # Up to 5 parallel runs
    trigger:
      type: record
      table: orders
      events: [create]
    actions:
      - name: notify
        type: email
        operator: send
        props:
          to: '{{trigger.data.email}}'
          subject: 'Order confirmed'
          body: 'Your order has been placed.'
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                                                                                                        | Status |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-DEFINITION-012 | Automation without concurrency config allows unlimited parallel runs                                                                                                                                                                                                                                                                             | ✅     |
| APP-AUTOMATION-DEFINITION-013 | Automation with `concurrency.limit: 1` executes runs sequentially in FIFO order                                                                                                                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-DEFINITION-014 | When concurrency limit is reached, new runs queue and execute when capacity becomes available                                                                                                                                                                                                                                                    | ✅     |
| APP-AUTOMATION-DEFINITION-015 | Two automations listening to the same event trigger independently with separate concurrency pools                                                                                                                                                                                                                                                | ✅     |
| APP-AUTOMATION-DEFINITION-050 | An automation whose first runs all start at the same instant keeps one definition, and every one of those runs belongs to it                                                                                                                                                                                                                     | ✅     |
| APP-AUTOMATION-DEFINITION-051 | An automation limited to one run at a time (`concurrency.limit: 1`) never runs twice at once when two servers share its PostgreSQL database: the run asked of the second server waits queued while the first server's run is under way, and its first step starts only once that run has ended                                                   | ✅     |
| APP-AUTOMATION-DEFINITION-052 | While a run of an automation limited to one run at a time is under way on one server and its record stays locked longer than its hold, a run asked of a second server of the same PostgreSQL database waits queued, and its first step starts only once the first run has ended                                                                  | ✅     |
| APP-AUTOMATION-DEFINITION-053 | A server that boots while a run of an automation limited to one run at a time is under way on another server, its record locked longer than its hold, never closes that run: the run is never interrupted and ends completed                                                                                                                     | ✅     |
| APP-AUTOMATION-DEFINITION-054 | When the next run of an automation limited to one run at a time takes the slot from a run whose server stopped answering past its hold, that run is closed as interrupted as the next one starts: two runs never read under way at once, the next run completes, and the stopped run sends nothing to an outside service once its server resumes | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/index.ts` (concurrency field)
- **Engine**: `docs/infrastructure/automations/automation-engine.md`

---

## US-AUTOMATIONS-AUTOMATION-DEFINITIONS-003: Confidential Runs Keep No Payload

**As a** developer whose automation handles payroll, health or banking data,
**I want to** mark the automation confidential so that its runs keep their outline and never their data,
**so that** an operator still sees which runs ran, which step failed and how long each took, while the values the run carried are never written to the run history.

### Overview

`history` on a trigger (`full`, `minimal`, `none`) decides how much of a run is kept, and `minimal` already drops the trigger data and every step. That is the right tool for a tick nobody reads one by one, and the wrong one for a payroll export: the operator loses the step list, so a failure no longer says which step it was. Make calls the missing level "data is confidential" and n8n "execution data redaction": the run keeps its shape and loses its values.

`confidential: true` on the automation keeps, once a run of it ends:

- the run's status, trigger name, start and end times and duration;
- every step that ran, with its name, position, status, start and end times and duration;

and keeps none of the trigger data, no step's input or output, no step log, and no error text. A failed run and its failed step carry the fixed note `Withheld: this automation keeps its run data confidential.` in place of their error, because an error message is where a value most often leaks (a refused duplicate quotes the duplicate). The operator learns which step failed; to learn why, they run that step by hand on the host (`sovrium automations test`, US-CLI-COMMANDS-AUTOMATIONS).

What the run does is the same. A synchronous webhook caller receives the answer the run computed: the answer is built in memory and never read back from the history. A run that pauses on an approval or a long delay keeps what it needs to resume until it ends, exactly as a `minimal` run does, and is withheld once it ends. A confidential run has no data of its own to replay with, so `POST /api/automations/runs/:id/replay` without new trigger data answers `409`, as it does for a `minimal` run.

`confidential` combines with a trigger's `history`: under `minimal` or `none` the run already keeps less, and `confidential` changes nothing more. It is the automation's switch, not a trigger's, because the data a run carries is the automation's: a confidential payroll export started by hand is as confidential as one started by its schedule.

**The run carries the mark, not the config** (DEC-1364). A run is marked confidential when it starts, and the mark decides what it keeps when it ends, whatever the config says by then: `confidential` dropped, the automation renamed or removed. A marked run cannot be replayed without new trigger data, and `sovrium automations test --from-run` refuses it, under any later config. A run a confidential automation starts through `automation/call`, synchronous or not, is marked too, so a shared sub-automation never keeps what a confidential caller handed it. A replay of a marked run is marked too, with new trigger data as without: replaying the ledger entry a confidential payroll called keeps none of the corrected account it ran with, though the ledger entry itself is not confidential. A record trigger fired by a confidential run's write is not marked: the record it reads is already stored in its table, and the run it starts keeps what that automation's own settings say. Withholding empties the run row and all its steps in one transaction, and a sweep at every boot and every hour withholds again any ended marked run still holding a value. A caller who waits for a confidential run that fails, a webhook caller or whoever started it by hand, receives the withheld note as its error, never the error text.

### Configuration

```yaml
automations:
  - name: export-payroll
    confidential: true
    trigger:
      type: cron
      expression: '0 6 1 * *'
    actions:
      - name: readPayslips
        type: record
        operator: list
        props:
          table: payslips
      - name: sendToBank
        type: http
        operator: post
        props:
          url: $env.BANK_PAYROLL_URL
          body: { payslips: '{{readPayslips.records}}' }
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                           | Status |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-DEFINITION-021 | Once a run of a confidential automation ends, it keeps its status, trigger name and timings and each step's name, status and timings, and the values it carried appear nowhere in its stored row, its steps or the runs API, while the same run unmarked keeps them | ✅     |
| APP-AUTOMATION-DEFINITION-022 | A failed confidential run says which step failed and carries the withheld note in place of the error text, on the run and on the step, and the value the error quoted is stored nowhere                                                                             | ✅     |
| APP-AUTOMATION-DEFINITION-023 | A synchronous webhook caller of a confidential automation still receives the answer the run computed, and a replay of that run without new trigger data answers `409`                                                                                               | ✅     |
| APP-AUTOMATION-DEFINITION-024 | A confidential run paused on an approval resumes with the data it had once approved, and once it ends no stored row of it, paused or resumed, keeps that data                                                                                                       | ✅     |
| APP-AUTOMATION-DEFINITION-025 | A run started by a confidential automation through `automation/call` is confidential itself, though the called automation is not, while the same callee started by an unmarked caller keeps its values                                                              | ✅     |
| APP-AUTOMATION-DEFINITION-026 | A run remembers it started confidential: once `confidential` is dropped from the config while it waits, it still ends keeping none of its values, and it still cannot be replayed without new trigger data                                                          | ✅     |
| APP-AUTOMATION-DEFINITION-027 | An ended confidential run that still holds a value, its withhold having failed, is withheld by the sweep when the server starts                                                                                                                                     | ✅     |
| APP-AUTOMATION-DEFINITION-028 | The caller of a run started by hand of a confidential automation that fails receives the withheld note as its error, while the same run unmarked answers the error text                                                                                             | ✅     |
| APP-AUTOMATION-DEFINITION-029 | A replay with new trigger data of a run its confidential caller marked confidential is confidential itself, though the replayed automation is not, while the same replay of a run an unmarked caller started keeps its values                                       | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/automation.ts` (`confidential`, beside `notify`)
- **Where a run's history is reduced**: `src/application/use-cases/automations/run/run-body-storage.ts` and `run-history-drop.ts` read the trigger's `history` through `keepsMinimalHistory` and `dropsRunRow` (`src/domain/models/app/automations/trigger/trigger-history-service.ts`); `confidential` is read beside them, from the automation
- **The same scrub for an erased account**: `src/infrastructure/database/account-purge-runs.ts` nulls a run's `trigger_data` and its steps' `input`, `output`, `error`, `logs`, `reads` and `nested`, and stamps `values_erased_at`; a confidential run is emptied the same way when it ends, with the withheld note written to `error` where the run or step failed
- **Replay refusal**: `src/application/use-cases/automations/replay-automation-run.ts` (the `minimal` branch answers `409`)
- **E2E Spec**: `specs/automations/automation-definitions/confidential-runs-keep-no-payload.spec.ts`
- **Decision**: DEC-1364

---

## US-AUTOMATIONS-AUTOMATION-DEFINITIONS-004: Runs As a Named Account

**As a** developer whose scheduled and webhook automations write to tables with row rules and authorship,
**I want to** name the account an automation runs as,
**so that** its writes are held to that account's permissions and attributed to it, instead of passing every rule as the system and being recorded as nobody.

### Overview

Retool runs scheduled, webhook and query-started workflows as a service user an administrator chose. A Sovrium run a person started by hand writes as that person; any other run writes as the system actor, which no grant, row rule or field write audience restrains. `runAs` on the automation names an account (DEC-1403):

- **Every run nobody started by hand runs as it**: a schedule, a webhook with or without a session, a record, form, comment, auth or signature event, an approval's resumption. Each record step is judged as a hand-started run's is, for that account, before any row is touched; a refusal is the records API's `Resource not found`. What it writes is attributed to it (`created_by`, `updated_by`, `deleted_by`).
- **A run a person started by hand still runs as that person**, `runAs` or not.
- **The account is resolved when the run starts and again when it resumes after a pause.** No account holding the address, or a banned one, fails the run before the step it would run next, naming the key and the address, and nothing is written: `Run refused: no active account holds 'ops-bot@acme.example' (runAs).`
- **A called automation** runs as its own `runAs` when it declares one, otherwise as the account its caller acts as. A code step's `context.actions` and an AI agent's tools act as their run does.
- **`runAs` is a literal email address**; a template is refused when the config is validated, because who a run acts as is never chosen by its trigger data.
- **`runAs` adds an author, never a capability** (DEC-1421 point 15): a per-user connection (`scope: user`) is not available to a `runAs` run, and validate refuses an automation declaring `runAs` whose step names one; auth steps act as the automation, as without `runAs`, so an invitation names no sender. File steps' bucket rules judge as the account, as record steps do.
- **The account must be one its owner could use now** (point 16): not banned, its address verified, holding a role the app declares, and not held for compulsory two-factor enrolment. A role's network rules are not applied. The server starts without the account and logs a warning naming each address no such account holds; runs act as it from the first run after it qualifies.
- **Who a run acted as is recorded** (point 17): the console's run read names it as `actedAs: { email, name }`, the `runAs` account or the person who started the run by hand, and `null` for a run acting as the system.
- **A request carrying a session acts as that session's account**, and a chain a person started by hand stays hers through every call, a callee's `runAs` included (point 18). **A replay acts as the run it replays would** (point 19).

### Configuration

```yaml
automations:
  - name: import-supplier-orders
    runAs: ops-bot@acme.example
    trigger:
      type: webhook
      method: POST
    actions:
      - name: fileOrder
        type: record
        operator: create
        props:
          table: orders
          data: { reference: '{{trigger.data.body.reference}}' }
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                      | Status |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-DEFINITION-030 | A webhook run of an automation with `runAs` a member writes a row attributed to her, while the same write into a table only admins may create in fails `Resource not found` and writes nothing | ✅     |
| APP-AUTOMATION-DEFINITION-031 | Without `runAs` the same webhook writes into the admin-only table as the system, and a run started by hand of an automation with `runAs` writes as the person who started it                   | ✅     |
| APP-AUTOMATION-DEFINITION-032 | A run whose `runAs` names no account, or a banned one, fails before its first step naming runAs and the address, and writes nothing                                                            | ✅     |
| APP-AUTOMATION-DEFINITION-033 | A run paused on an approval whose `runAs` account is banned while it waits fails on resuming, before the step after the approval, and writes nothing more                                      | ✅     |
| APP-AUTOMATION-DEFINITION-034 | A called automation without `runAs` writes as the account its caller runs as, and one with its own `runAs` writes as that account                                                              | ✅     |
| APP-AUTOMATION-DEFINITION-035 | A record write a code step makes through `context.actions` in a `runAs` run is judged and attributed as that account                                                                           | ✅     |
| APP-AUTOMATION-DEFINITION-036 | Validate refuses a `runAs` that is a template or not an email address, naming the key                                                                                                          | ✅     |
| APP-AUTOMATION-DEFINITION-037 | Validate refuses a `runAs` automation whose step names a `scope: user` connection, naming runAs and the connection, and an invitation a `runAs` run sends names no sender                      | ✅     |
| APP-AUTOMATION-DEFINITION-038 | A run whose `runAs` account has no verified address, holds no role, or is held for compulsory two-factor enrolment is refused naming runAs and the address, and writes nothing                 | ✅     |
| APP-AUTOMATION-DEFINITION-039 | The console's run read names the account a `runAs` run acted as, and names none for a run acting as the system                                                                                 | ✅     |
| APP-AUTOMATION-DEFINITION-040 | A replay of a called run whose caller acted as a `runAs` account writes as that account                                                                                                        | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/automation.ts` (`runAs`, beside `confidential`)
- **Who a run writes as, and how its writes are judged**: `src/application/use-cases/automations/action-handlers/record/caller-gate.ts` (`writerActorOf`, `callerMayWrite`, the session a hand-started run is judged as); a `runAs` run is judged through the same gate with the named account's session
- **Where a run's starter is set**: `src/application/use-cases/automations/run-automation.ts` (`ExecuteAutomationRunInput`, `AutomationContext.userId` and `startedByHand`)
- **E2E Spec**: `specs/automations/automation-definitions/runs-as-a-named-account.spec.ts`
- **Decision**: DEC-1403, amended by DEC-1421 points 15 to 20

---

## US-AUTOMATIONS-AUTOMATION-DEFINITIONS-005: Flood Protection Holds a Burst of Runs

**As a** developer whose automations are started by outside events (a webhook, an import of records, a schedule),
**I want to** hold the runs of a burst once more of them start than I expect,
**so that** a misbehaving sender or a bulk import cannot send a thousand emails or call a paid API a thousand times before anyone looks, and I decide afterwards whether those runs go ahead.

### Overview

Zapier holds the runs of a Zap when more items arrive at once than its flood protection limit, and lets the user replay or delete them (Zapier's help centre, "Adjust flood protection limits in Zaps"). Sovrium's `concurrency.limit` caps how many runs execute at the same time, but every run still executes in the end. `concurrency.floodProtection` holds them (DEC-1463):

- **Once `runs` runs have started within the last `withinSeconds`** (60 by default), each further start is recorded with the status `held`, runs no step and sends nothing. The count includes held runs, so a burst that keeps arriving keeps being held; runs start normally again once fewer than `runs` started in the window.
- **Starts nobody made by hand are held**: a webhook (answered `202` with the run's id and `held`), a schedule, a record event (an entered view included), a form submission. **A start made by a person is never held, but counts**: the manual trigger route, a record button, a page action, the MCP and AI chat tools. A run called by another automation is never held, so its caller does not wait on a run nobody released. A resumption, a retry, a replay, a jump back and a loop's iterations are not new starts.
- **`sovrium automations held <automation> <config>`** lists the held runs, oldest first. With `--release` it runs them in the order they arrived, one after the other, each claimed from `held` once so that two operators releasing at the same time never run one twice; a released run acts as the run would have (its `runAs` account, or the system). With `--discard` it records them `cancelled`, runs nothing and deletes the trigger data they kept. `--run <id>` limits either to one run.
- **Released through an approval, when asked**: with `floodProtection.approvers` (`all-admins`, or email addresses and role names written literally), the first held run of a burst opens an approval request on that run, `Release the held runs of <automation>?`. Approving it releases every run the burst held until then, in arrival order, as the CLI does; rejecting it discards them. It is decided like any approval, on the app's approvals API or page; the console has no button for it.
- **A held run keeps its trigger data until it is released or discarded**, whatever the trigger's `history`; a run left held for `SOVRIUM_AUTOMATION_HELD_RUN_DAYS` days (7 by default) is discarded by the retention sweep. A confidential automation keeps no trigger data, so validate refuses `floodProtection` on one, naming both keys.
- **The audit trail** records the first held run of each burst (`automation.flood.held`), and each release and discard from the CLI with the number of runs.
- **A held run belongs to the person whose action started it** (DEC-1470): the account that wrote the record of a record event, the signed-in respondent of a form. It is recorded with the run, with the triggering record, so her data export and her erasure reach a held run as they reach every run. Released, it still runs as the automation's `runAs` account or the system, never as her.

### Configuration

```yaml
automations:
  - name: welcome-new-leads
    concurrency:
      floodProtection:
        runs: 50 # the 51st start within ten minutes is held
        withinSeconds: 600
    trigger:
      type: record
      table: leads
      events: [create]
    actions:
      - name: sendWelcome
        type: email
        operator: send
        props:
          to: '{{trigger.data.record.email}}'
          subject: Welcome
          body: Thanks for your interest.
```

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                | Status |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-AUTOMATION-DEFINITION-041 | With `floodProtection.runs: 3`, five webhook calls in a burst start three runs that write their rows and two runs recorded `held` that write nothing, each held call answered 202 with its run id and the status held    | ✅     |
| APP-AUTOMATION-DEFINITION-042 | During a held burst, a run an admin starts by hand runs and writes its row, and a run called by another automation runs too                                                                                              | ✅     |
| APP-AUTOMATION-DEFINITION-043 | `sovrium automations held` lists the held runs oldest first; `--release` runs them in arrival order, as the system, each once, so the table holds every row in the order the calls came, and a second release finds none | ✅     |
| APP-AUTOMATION-DEFINITION-044 | `--discard` records the held runs cancelled, writes nothing and clears the trigger data they kept, and `--run` releases only the run it names                                                                            | ✅     |
| APP-AUTOMATION-DEFINITION-045 | Validate refuses `floodProtection` on a confidential automation, naming both keys                                                                                                                                        | ✅     |
| APP-AUTOMATION-DEFINITION-046 | The audit trail holds one `automation.flood.held` entry for a burst, naming the automation and no trigger data, and one entry per release or discard naming how many runs it took                                        | ✅     |
| APP-AUTOMATION-DEFINITION-047 | Once the window has passed, the next webhook call runs normally                                                                                                                                                          | ✅     |
| APP-AUTOMATION-DEFINITION-048 | With `floodProtection.approvers: all-admins`, a burst opens one approval request on its first held run; an admin approving it releases every run the burst held, in arrival order                                        | ✅     |
| APP-AUTOMATION-DEFINITION-049 | A run held after a record event belongs to the account that wrote the record: erasing that account leaves no held run holding her record                                                                                 | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/automations/automation.ts` (`concurrency.floodProtection`)
- **Where a run is created and queued**: `src/application/use-cases/automations/run-automation.ts`; the concurrency queue it sits beside
- **The CLI verb**: `src/cli/commands/automations.ts` (the `test` subcommand's sibling)
- **Wire status**: `src/domain/models/api/automations/automations.ts` (`held` in `runStatusSchema`)
- **E2E Spec**: `specs/automations/automation-definitions/flood-protection-holds-a-burst-of.spec.ts`
- **Decision**: DEC-1463, amended by DEC-1470

### Unit contracts (DEC-1470)

- **Held starter**: a held run's row holds `triggered_by_user_id` (the record's writer, the signed-in respondent) and its `automation_run_refs` row naming the trigger record, written in the statement that holds it.
- **One record per start**: a start is recorded once, held or queued, never both, even when two starts race at the threshold.
- **The burst's approval request** is closed (`cancelled`) when the runs it would release are discarded from the shell or expire at retention.
- **Paging**: `listHeldRuns` reads by cursor over (`status`, `created_at`), a page at a time, like the retention sweep.
