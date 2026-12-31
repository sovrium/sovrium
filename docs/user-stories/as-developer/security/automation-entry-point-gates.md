# Automation Entry Points — Every Road Re-Checks Trigger Type and Role

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Implementation**: `src/presentation/api/automations/routes.ts` (`handleFormAction`), `src/presentation/api/automations/runs-handlers.ts` (`gateReadableRun`, replay, cancel), `src/presentation/api/agents/chat-routes.ts` (`resolveAgentTurnScope`), `src/presentation/api/agents/rag-routes.ts`, `src/presentation/api/agents/chat-automation-flow.ts` (the chat "run X" road), `src/domain/models/app/pages/page-automation-binding-service.ts` (which nodes bind)
> **E2E Specs**: `specs/security/automation-entry-point-gates.spec.ts`, `specs/ai/agents/permissions.spec.ts` (`APP-AI-AGENT-PERMS-030` to `-032`), `specs/ai/chat/trigger-automations.spec.ts` (`APP-AI-CHAT-TRIGGER-013`, `-015` to `-019`)

---

## Overview

An automation declares how it may start — `manual` with a `requiredRole`,
`webhook` with a signing secret, `cron`, `record`, `form` — and each of those
roads checks its own condition. This story states what each HTTP road re-checks
before it starts, re-runs or stops an automation, or reaches an agent.

---

## US-SECURITY-AUTOMATION-ENTRY-POINT-GATES: An Automation Runs Only Through a Road That Re-Checks Its Trigger and Role

**As a** developer who declares automations with webhook signatures, cron
schedules, record events and admin-only manual triggers,
**I want to** have every HTTP road that starts or re-runs an automation, or
reaches an agent, re-check the condition its declaration states,
**so that** a page button endpoint cannot be used to run an automation the
page never offered, and the right to read a run never becomes the right to
re-run or stop it.

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                                                                                                                             | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-SECURITY-AUTOMATION-ENTRY-001          | The page action endpoint refuses a webhook automation with the answer an unknown name gets, even when a page button names it, and runs nothing                                                                                                                                                                                        | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-002          | The page action endpoint refuses a cron automation with the answer an unknown name gets and runs nothing                                                                                                                                                                                                                              | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-003          | The page action endpoint refuses a record-event automation with the answer an unknown name gets and runs nothing                                                                                                                                                                                                                      | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-004          | A member pressing a page button whose manual automation requires the admin role is refused with the unknown-name answer; an admin runs it                                                                                                                                                                                             | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-005          | A button on a page that requires a session is refused to a visitor with no session and runs once for a signed-in member                                                                                                                                                                                                               | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-006          | A button on a public page still runs its manual automation for a visitor with no session                                                                                                                                                                                                                                              | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-007          | An approver named on a run, who did not start it, may read it but may neither replay nor cancel it; its starter may cancel it                                                                                                                                                                                                         | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-008          | A starter whose role was lowered below the trigger required role still reads her run but can no longer replay it                                                                                                                                                                                                                      | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-009          | A page press of a manual automation an operator has paused answers what an unknown name gets and creates no run                                                                                                                                                                                                                       | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-010          | A page press of a manual automation switched off in config (`enabled: false`) answers what an unknown name gets and creates no run                                                                                                                                                                                                    | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-011          | A signed-in page press records the presser as the run's starter: she may read, replay and cancel her run, another member may not                                                                                                                                                                                                      | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-012          | A page press with no session records no starter: a member cannot replay that run, an admin can                                                                                                                                                                                                                                        | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-013          | A visitor pressing a public-page button that only admins or signed-in readers see is answered as for an unknown name, and nothing runs                                                                                                                                                                                                | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-014          | A button only members see runs for a member and is answered to a viewer as for an unknown name                                                                                                                                                                                                                                        | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-015          | A visitor who is not signed in, pressing a public-page button, reads and changes only what a visitor may through the records API: a record she may not read fails with `Resource not found` exactly as one that does not exist, a change she may not make fails the same way and writes nothing, and a table open to everyone is read | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-016          | On a page, a button a list draws for each record of a table runs for a reader of that table; a member who may not read it, and is drawn no list, is answered as for an unknown automation, and a form she may send beside it still runs                                                                                               | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-017          | A button in a sheet or a dialog that adds a record runs for whoever may add one; a member who may not, and is drawn neither, is answered as for an unknown automation                                                                                                                                                                 | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-018          | A dialog opened from a dialog that is not on a reader's page is not on it either, and its button is answered to her as an unknown automation                                                                                                                                                                                          | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-019          | A button on a page that is not found for a reader, for a form it holds, is answered to her as an unknown automation; it runs for whoever may open that form                                                                                                                                                                           | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-020          | A button on a page behind a password is answered as an unknown automation until its visitor has typed the password, then runs                                                                                                                                                                                                         | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-021          | A button on a page a member opens through a role an access grant gives her runs for her, and is answered as an unknown automation before the grant                                                                                                                                                                                    | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-022          | A press is judged on the row action the presser's own page draws: one that names the action of a page she cannot open is answered as an unknown automation, and nothing runs                                                                                                                                                          | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-023          | A row action of a list of accounts runs for an administrator; a member, whose page has no such list, is answered as for an unknown automation                                                                                                                                                                                         | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-024          | A visitor pressing a public-page button is answered the id, the status and any error of the run, and of what its steps made, only the values a control of her page names, such as `$response.output.url` in the address a button goes to; a control her page does not show her gives her nothing                                      | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-025          | A signed-in member who is not an administrator is answered what a visitor is; an administrator is answered the output of every step                                                                                                                                                                                                   | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-026          | A menu item, a confirmation, a row action and the footer of a record sheet are answered like a button, and a sheet's message still says the value of the run it names                                                                                                                                                                 | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-REGRESSION   | Every automation road re-checks the trigger type and the role its declaration states                                                                                                                                                                                                                                                  | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-REGRESSION-2 | A page press runs only an automation that is operationally on, and records who pressed it                                                                                                                                                                                                                                             | ✅     |
| API-SECURITY-AUTOMATION-ENTRY-REGRESSION-3 | A page press counts only the buttons the page shows the caller                                                                                                                                                                                                                                                                        | ✅     |

The agent half of the contract is pinned in the agent permissions story
(`docs/user-stories/as-developer/ai/agents/permissions.md`):
`APP-AI-AGENT-PERMS-030` (the chat `agent` parameter consults
`permissions.trigger`), `-031` (an agent's knowledge configuration is refused to
a caller who may not reach the agent) and `-032` (the knowledge status and
configuration are refused to a caller with no session).

### The rule, road by road

**The page action road** (`POST /api/automations/:name/form-action`) admits an
automation only when ALL of these hold:

1. **It is page-bound.** Some page component — a button, an alert-dialog
   confirm, a data-form submit, at any depth, including a placed component
   template — carries `action: { type: automation, name: <this automation> }`.
   The set is READ from `app.pages[].components` at request time; the schema is
   not changed and nothing new is declared.
2. **Its trigger is `manual`.** `webhook`, `cron`, `record`, `form`, `comment`,
   `auth`, `automation-call` and `automation-failure` automations are never
   admitted, page-bound or not: each has its own road that checks its own
   condition (the signature, the schedule, the event, the form submission).
3. **The caller may open a page that binds it.** The owning page's `access`
   rule is applied as the page renderer applies it. An automation bound on
   several pages is admitted when ANY of them admits the caller.
4. **An explicitly declared `requiredRole` holds.** When the manual trigger
   declares `requiredRole`, the caller must hold it (or an admin-equivalent
   role), exactly as on `POST /api/automations/:name/trigger`.
5. **It is operationally on.** An automation an operator has paused
   (`POST /api/admin/automations/:name/pause`) or that the config switches off
   (`enabled: false`) is refused, exactly as the direct trigger, webhook, replay
   and every event road refuse it. A page that still carries the button does
   not turn the automation back on.
6. **The page shows the caller that button (DEC-307).** A node the renderer
   leaves out of the page for this caller is no binding for this caller. The
   session half of a component's visibility — `visibility.roles` and
   `visibility.when`, read at the component's root or under `props`, plus the
   `condition` on `$user.*` and the caller `capability` the renderer already
   judges on the session — is applied to the node AND to every ancestor, since a
   hidden container hides its whole subtree. An admin-only button on a public
   page is therefore pressable by an admin and refused to a visitor (`-013`),
   and a members-only button is refused to a viewer (`-014`). The gates that do
   NOT depend on the caller — `record`, `query`, `declares`, `runtime` — are not
   judged at press time: a press carries no bound row and no URL state, and the
   URL state is the caller's to choose anyway, so they never were an access
   control. A binding visible to the caller through ANY page, or through any
   one of several nodes on a page, admits the press, as rule 3 already reads
   page access.

   The page is read whole: a button in a footer, among an item's actions, in a
   gallery card or in a slot counts as one among the children does, a table
   column kept for a `capability` takes its row actions with it, and a dialog no
   button of her page opens is not on her page (DEC-2165,
   `APP-AUTOMATION-TRIGGER-MANUAL-018` to `-026`).

   And it is read as it is served to her, not as its `visibility` alone would
   leave it: what the page leaves out for a table she may not read (`-016`) or
   may not add to (`-017`), an overlay opened only from one that is gone
   (`-018`), a page that is not found for a form it holds (`-019`) and a page
   whose password she has not typed (`-020`) give her no button. A role she
   holds through an access grant counts, as it does on the page (`-021`), and a
   press names an action of a page of hers (`-022`). A list of accounts she is not shown gives
   her no action (`-023`), and a signing page gives its button to the signer in
   her session alone (`APP-SIGNATURES-SURFACE-015`).

7. **A declared `permissions.trigger` holds (DEC-2165).** When the automation
   says who may start it, the presser must be one of them, as on every other
   road (`APP-AUTOMATION-TRIGGER-MANUAL-027`). `all` includes a visitor with no
   session. A table's button field applies the same rule (`-028`).

Every refusal answers what an unknown automation name answers — the same status
and the same body — so the endpoint does not reveal which names exist or which
trigger they carry.

**Why the IMPLICIT `requiredRole` default does not apply on this road.** A
manual trigger with no `requiredRole` defaults to `admin` on the direct trigger
route. On the page road the page author has made the grant explicit by putting
the button on a page with an `access` rule; the page rule governs. Applying the
`admin` default here would break every public-page button — the one legitimate
use the route was built for, pinned by the page specs
(`APP-PAGES-INTERACTIVE-ACTION-005`, the data-form `action: automation`
submissions, the alert-dialog confirm action) — none of which declares a role.
An author who wants a role on a page button declares it, and -004 pins that it
binds.

**The road admits `manual` only.** A `form` trigger is fired by a top-level
`forms[]` submission, which has its own route and its own submission row:
admitting `form` here would add a
second way to start a form automation without a submission row.

**Who started a pressed run.** A press by a signed-in caller records her as
the person who started the run by hand, as the direct trigger route does. The
run therefore reads, replays and cancels for her under the act gate below, and
its record actions write as her. A press with no session — a visitor on a
public page — records no starter: only an admin acts on that run.

The act gate still re-checks the trigger's role as the direct trigger route
reads it, implicit `admin` default included. So a member who pressed a public
button whose manual trigger declares no `requiredRole` is recorded as its
starter and READS her run, but replaying or cancelling it stays an admin's: a
replay is a new start, and only the page press — not the run route — carries
the page's grant. An author who wants presser-driven replay declares the role.

**The run act gate.** Reading a run and acting on it are separate gates:

| Caller                                 | Read (`GET /runs/:id`) | Replay, cancel                                    |
| -------------------------------------- | ---------------------- | ------------------------------------------------- |
| An admin (or admin-equivalent role)    | yes                    | yes                                               |
| The person who started the run by hand | yes                    | yes, while the automation still lets her start it |
| An approver a request on the run names | yes                    | no — 404                                          |
| Anyone else signed in                  | 404                    | 404                                               |
| No session                             | 401                    | 401                                               |

A refused act answers the unknown-run 404, the same answer the read gate gives
a stranger. An approver acts on the REQUEST, through the approve and reject
routes; she does not act on the run. Replay re-checks `requiredRole` because a
replay is a new start of the automation under the starter's name: a role the
direct trigger would refuse today must not be borrowed from the day the run
began.

**The agent roads.** `POST /api/ai/chat` with `{ agent }` consults
`permissions.trigger` before the turn, through the same gate the other four
agent roads use, and a refusal answers what an undeclared agent answers.
`GET /api/ai/agents/:name/config` uses that same trigger gate — it is the
agent's readback, like `GET /api/agents/:name`, so it follows the choice made
there (`mcp-status-routes.ts`, the trigger gate rather than the admin tier). Its
refusal answers what an unknown agent name answers.

`GET /api/ai/rag/status` and `/api/ai/rag/config` name no agent, so there is no
trigger grant to consult. They require a session whenever the app configures
`auth`, answering **401** like their siblings `/api/ai/rag/search` and
`/api/ai/rag/rebuild` in the same module: they are fixed, documented routes with
no object id to enumerate. An app with no `auth` declares no identity and
leaves them open, as it leaves the search open.

**The chat road (DEC-307).** A chat turn that reads as "run X"
(`POST /api/ai/chat` with no `agent`) starts a manual automation, so it is a
start road like the direct trigger and the MCP tool, and it obeys their role
rule: the manual trigger's `requiredRole` — `admin` when undeclared — judged on
the role of the person chatting. A declared `permissions.trigger` is checked
too, beside the role and never instead of it. A refusal answers the `404` the
chat already gives a `permissions.trigger` refusal, and no run starts.
Its specs live with the chat (`APP-AI-CHAT-TRIGGER-013`, `-015` to `-019` in
`specs/ai/chat/trigger-automations.spec.ts`).

**The start roads, side by side.** What each road admits, by trigger shape and
caller. The unit matrix (`entry-point-matrix.test.ts`) holds the same table, row
for row; a change to who may start what through which road changes both.

| Trigger shape                         | Direct trigger / MCP tool | Chat "run X"  | Page press (public page, button visible to all) |
| ------------------------------------- | ------------------------- | ------------- | ----------------------------------------------- |
| `webhook`, `cron`, `record`, `form`   | nobody                    | nobody        | nobody                                          |
| `manual`, no `requiredRole`           | admin                     | admin         | anyone, signed in or not                        |
| `manual`, `requiredRole: admin`       | admin                     | admin         | admin                                           |
| `manual`, `requiredRole: member`      | member, admin             | member, admin | member, admin                                   |
| …plus `permissions.trigger: [member]` | member, admin             | member, admin | member, admin                                   |
| …plus `permissions.trigger: [admin]`  | admin                     | admin         | admin                                           |

"Admin" is the built-in `admin` role or the app's top role. A chat turn always
has a session, so the chat column has no anonymous caller; a `cron` automation
can also be started on demand by an admin through its own route.

**What a press answers (DEC-2244).** `POST /api/automations/:name/form-action`
answers the id, the status and any error of the run. The outputs of its steps
are the administrator's to read, whole. Anyone else, signed in or not, is
answered the values the controls of her page name: a path under
`$response.output` in the `onSuccess` or `onError` of a control that runs this
automation and that her page shows her (`-024`, `-025`). Every control posts to
the same road and is answered the same way (`-026`). The documented use, a
button that sends its reader to an address the run returned, stays as it is
(`APP-PAGES-INTERACTIVE-ACTION-039`).

### The input of a press

The page road takes `inputData` from the caller, because the client substitutes
`$record`, `$form` and page variables before posting. An automation bound to a
public page treats its input as untrusted request data.

A page binding is read before template `vars` substitution, so a page press
whose automation name is supplied only by a template variable is refused with
the unknown-name answer: the gate fails closed.

### Oracle design

- **Refusals are compared to the unknown-name answer**, status and body, so an
  answer of 403 or a distinct message fails the spec: a different answer
  is an enumeration oracle.
- **"Runs nothing" is counted in the run table** (`countRunsByName`) and in the
  side-effect table, and each refusal spec carries a CONTROL that shows the
  same counter moving when the automation's own road is used (a correctly
  signed webhook, a record created through the records API, an admin's press)
  — so a zero means "refused", not "this automation never writes a run".
- **-009 and -010 each carry a live sibling on the same page** (`join-loyalty`)
  pressed in the same test, and -009 presses its own automation once BEFORE the
  pause: the zero after the pause is a refusal, not a dead road.
- **-011 is measured through the act gate, not a column**: the starter is
  whoever may replay and cancel the run, and a second member who pressed
  nothing is the negative control. -012 pins that a
  press with no session records no starter.
- **-006 pins what the gate must allow**: a
  visitor on a public page runs the page's manual automation.

### Implementation References

- **Page action road**: `src/presentation/api/automations/routes.ts` (`handleFormAction`, mounted without a session gate)
- **Page press use-case**: `src/application/use-cases/automations/run-page-pressed-automation.ts` (`runPagePressedAutomation`: operational state, hand-starter)
- **Component walk**: `src/domain/models/app/pages/component-tree-has-type.ts` (`renderedNodesWhere`, `placedTemplatesOf`)
- **Page access rule**: `src/domain/models/app/pages/page-access-check.ts` (`checkPageAccess`)
- **Manual role rule**: `src/domain/models/app/automations/manual-trigger-role-service.ts` (`mayRunManualAutomation`)
- **Run gates**: `src/presentation/api/automations/runs-handlers.ts` (`gateReadableRun`), `src/application/use-cases/automations/run-access.ts` (`findReadableRun`)
- **Agent trigger gate**: `src/presentation/api/agents/agent-trigger-guard.ts` (`checkTriggerPermission`)
- **E2E Specs**: `specs/security/automation-entry-point-gates.spec.ts`, `specs/ai/agents/permissions.spec.ts`
