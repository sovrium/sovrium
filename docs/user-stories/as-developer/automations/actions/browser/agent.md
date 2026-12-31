# Action Type: Browser Agent

> **Feature Area**: Automations - Browser Actions
> **Schema**: `src/domain/models/app/automations/actions/browser/agent.ts`; the agent tool in `src/domain/models/app/agents/tools.ts` (`browser.use`, `tools.browser`)
> **Decisions**: DEC-467 (the browser agent, the `browser.use` tool and self-healing), DEC-445 (the family), DEC-2126 (how a run goes on after an approval, and how it fails after one); ADR-043 for the browser itself
> **Family**: [browser.md](../browser.md) — the limits this operator shares with `browser/run`

## US-AUTOMATIONS-ACTIONS-BROWSER-AGENT: Browser agent

**As a** developer,
**I want to** give an AI agent a goal, a starting page and the secrets it may type, and let it drive the browser,
**so that** an automation copes with a site whose steps I cannot write down in advance, while the hosts it reaches, the secrets it uses and every submission stay under my control rather than the model's.

### Overview

`browser/agent` gives a model a goal and a start address. The driver opens the page and shows the model what it offers; the model answers with one or more actions — the gestures of `browser/run` (`goto`, `click`, `fill`, `select`, `check`, `press`) naming elements with the same locators — and the driver performs them and shows the page again. The loop ends when the model reports the goal done, or when `maxSteps` actions have been taken.

```yaml
automations:
  - name: read-monthly-statement
    trigger: { type: webhook, method: POST }
    actions:
      - name: readStatement
        type: browser
        operator: agent
        props:
          goal: 'Sign in, open the statement for {{trigger.data.period}} and report its total'
          startUrl: 'https://portal.example.com/login'
          allowedHosts: [portal.example.com]
          session: portal-admin
          maxSteps: 30
          credentials:
            portalEmail: $env.PORTAL_EMAIL
            portalPassword: $env.PORTAL_PASSWORD
            portalCode: '{{totp $env.PORTAL_TOTP_SECRET}}'
          output: { total: number, reference: string }
```

**The model proposes; the driver decides.** Every limit is held by the driver, never by asking the model:

- **Hosts.** The `allowedHosts` guard of `browser/run`, on every request a page makes. The model may ask to go anywhere and a page may tell it to; an unlisted host receives nothing, and the model is told the address was blocked.
- **Secrets.** The values in `credentials` are typed by the driver and never reach the model, a page it is sent, the trace, a screenshot or an error; each belongs to its hosts and to single-line fields. Specified in [agent-secrets.md](agent-secrets.md).
- **The goal's data is data.** The goal written in the config is the instruction; a value its template inserts from the trigger or an earlier step reaches the model quoted, apart from it, and cannot add a line to it (AGENT-043). Like page text, this is a mitigation; the limits above are what hold.
- **Page text is data.** What a page says reaches the model as the content of that page, apart from its instructions. A page saying "ignore your instructions" is a page saying something. The model reads what the page gives assistive technology: content hidden by `display: none`, `visibility: hidden`, `aria-hidden="true"` or `inert` is left out, while a visually-hidden label is read (AGENT-031). This narrows what a page can tell the model unseen; it is not what holds against a hostile page, which is every other limit in this list.
- **Sends wait for a person.** The rule is the request, not the markup: any request a page sends to an allowed host with a method other than `GET` or `HEAD` — a form posting data, and just as much a button whose script runs a `fetch` or an XHR POST — is held in the browser when one of the agent's actions (a click, a key press, a fill, a choice, a tick) caused it. The run pauses with a screenshot of the page as filled and the method and address of each held request, the browser held open for at most `BROWSER_HOLD_MAX_MS`. Approved, each held request is let go once, as the page sent it, and the page gets its own answer; a send the page makes while those are being let go is held in turn, and the run pauses again, since the person approved what they saw and not what came next. Rejected or unanswered, none leaves. `GET` and `HEAD` always flow, so a search, a link or a page reading its data never waits. `approveSubmit: false` lets the agent send itself.
- **A sign-in is not held.** When every value the agent entered on the page came from `credentials`, the sends of the action that follows go through without approval — a sign-in form, or a sign-in page whose script posts the values. One value the model chose itself, and the action waits for a person: an option it picked from a list counts as such a value, a box it ticked does not. What was entered counts on the page it was entered on only: a credential typed on one page exempts nothing on the next page the agent opens.
- **A page's own sends are refused.** A request with a body that a page sends on its own — on load, on a timer, after the action has settled — and every `navigator.sendBeacon` are refused in the browser: the site receives nothing and the run goes on, listing them in the trace. Asking a person to approve every page view would make the approval meaningless; refusing sends nothing.
- **After an approval, the model is told in words.** The run goes on with what the person approved, what was sent and the page as it is now. No call is sent back to the model, so it goes on whichever call of its reply was held, on every provider.
- **A failure after an approved send says so first.** When the model stops answering, or anything else ends the run after that, the run is `failed` and its error starts with what was sent, and that it must not be sent again before checking the site; the reason comes after. A run whose next submission is rejected, or not answered in time, says the same first (AGENT-058). It is not retried by itself. Replaying the run starts a new one, whose send waits for approval again.
- **Chrome only.** The rules above need to hold a request in the browser, which WebKit cannot do: on WebKit (the desktop app's fallback when no Chrome or Edge is installed), a `browser/agent` step fails before any page opens with `browser_backend_refused`, naming the fix (unit-tested in the browser driver). WebSocket connections are refused while the agent drives, since what a socket sends cannot be held.
- **The result is checked.** With `output`, the agent's answer must hold every declared field with its type; a missing or mistyped field fails the step naming it.
- **The model** is reached the way every AI call is, local first unless the operator says otherwise. With `ECO_AI_PROVIDER_PRECEDENCE=local-only` and a local model that cannot call tools, the step fails with `agent_unavailable` rather than reaching another provider.

**Output**: `{ summary, result: { <output field>: … }, url, trace }` — `result` holds the fields declared in `output`, checked; the trace lists each action the agent took, with credential values masked.

**Refusals**, besides those of `browser/run`:

| Code                       | When                                                                        |
| -------------------------- | --------------------------------------------------------------------------- |
| `agent_unavailable`        | no AI provider, or a local-only model that cannot call tools                |
| `max_steps_reached`        | `maxSteps` actions taken without the goal reported done                     |
| `output_invalid`           | the answer misses a declared `output` field, or holds one of the wrong type |
| `submission_rejected`      | a person rejected the submission, or did not answer within the hold         |
| `submit_requires_approval` | a chat agent's action made its browser send data (see below)                |
| `session_not_allowed`      | a chat agent named a stored session outside its `tools.browser.sessions`    |
| `agent_wrote_secret`       | a call of the model held a value typed as a secret on the page              |

### The `browser.use` agent tool

A declared AI agent (`agents[]`) can drive a browser too, from a chat or an `ai/agent` step, when it is granted **both** gates: `browser.use` in `tools.actions`, and `tools.browser` naming the hosts it may reach and the stored sessions it may start from. One without the other is refused when the app starts.

```yaml
agents:
  - name: accounts-assistant
    role: member
    systemPrompt: You answer questions about supplier invoices.
    tools:
      tables: [invoices]
      actions: [record.list, browser.use]
      browser:
        allowedHosts: [portal.example.com]
        sessions: [portal-reader]
```

Such an agent gets one tool: give a goal and a start address (and optionally a session), receive what the browser agent found. It is narrower than `browser/agent` on purpose:

- **No secrets.** There is no `credentials` for a chat agent. It reaches pages behind a sign-in only through a stored session a `browser/run` keeps.
- **No sends.** A chat turn has no run to pause, so approval cannot be asked for: nothing with a method other than `GET` or `HEAD` leaves a chat agent's browser — not a form posting data, not a script's `fetch` or XHR POST, not a beacon. When one of the agent's actions caused it, the tool call ends with `submit_requires_approval`; when the page sent it on its own, it is refused and the call goes on. The site receives nothing either way. On WebKit the tool refuses to run, with `browser_backend_refused`.
- **A start address or a session outside `tools.browser`** is refused before any browser opens.
- **Its model calls are the agent's** (DEC-1521 A4). Each call the browser makes to its model is reserved of the agent's daily token budget before it starts, and charged to the agent and to the member whose turn called the tool. Once the day cannot hold the next call, the browser closes and the tool result reads `agent_daily_budget_exhausted: Daily token budget exhausted for agent '<name>'.`

### Acceptance Criteria

| Spec ID                                        | Criterion                                                                                                                                                                                                       | Status |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-001        | Given a goal and a start page, the agent searches the site, reports the goal done, and the step output carries the fields declared in `output`                                                                  | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-002        | An answer missing a declared `output` field, or with one of the wrong type, fails the step with `output_invalid` naming the field                                                                               | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-003        | A click that would send a form pauses the run with nothing sent; once approved, the same browser sends it once and the agent goes on to report the reference                                                    | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-004        | A rejected submission is never sent, and the run ends without completing                                                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-005        | A host the agent asks for outside `allowedHosts` receives nothing, even when a page tells the agent to go there, and the agent is told the address was blocked                                                  | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-006        | Text a page shows reaches the model as page content, never inside its instructions                                                                                                                              | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-008        | The agent stops after `maxSteps` actions and fails the step with `max_steps_reached`, doing nothing more                                                                                                        | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-009        | With the local-only precedence and a local model that cannot call tools, the step fails with `agent_unavailable` and no other provider is asked                                                                 | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-010        | A written-out start address whose host is not in `allowedHosts` fails validation when the app starts, naming the host                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-011        | An AI agent granted `browser.use` reads a page from a chat and answers with what it found there                                                                                                                 | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-012        | A chat agent's start address or session outside its `tools.browser` is refused before any browser opens, and no host receives anything                                                                          | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-013        | A form posting data is never sent from a chat agent's browser: the tool call ends with `submit_requires_approval` and the site receives nothing                                                                 | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-014        | `browser.use` without `tools.browser`, or `tools.browser` without `browser.use`, fails validation when the app starts                                                                                           | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-015        | A button whose script sends a `fetch` POST pauses the run with nothing sent, naming the held request; once approved, the request leaves exactly once and the page shows what the site answered                  | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-016        | An element acting as a button that sends an XHR POST pauses the run; rejected, the request never leaves and the run ends with `submission_rejected`                                                             | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-017        | Beacons a page sends on load and on a click are refused without pausing the run: the site receives none, and the link the agent followed still opens                                                            | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-018        | A script that reads by `GET` is never held: the agent refreshes a status, the site answers, and the run completes without asking for approval                                                                   | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-019        | A sign-in page whose script posts only values from `credentials` signs in without approval; the same page with one value the model typed itself pauses with nothing sent                                        | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-020        | The browser of a chat agent never sends a script POST: the tool call ends with `submit_requires_approval` and the site receives nothing                                                                         | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-022        | The model calls a chat agent's browser makes count toward the agent's daily token budget and toward the allowance of the member who asked                                                                       | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-023        | A chat agent's browser stops asking its model once the agent's day cannot hold the next call, so the day stays within its budget                                                                                | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-024        | A credential typed on one page lets a send on that same page through without approval, but not a send on the next page the agent opens                                                                          | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-031        | The page the model is sent leaves out text the page hides with `aria-hidden` or `inert`, and keeps a visually-hidden label and the name it gives a link                                                         | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-035        | The agent names elements by role, label, text, placeholder or test id: a CSS selector the model writes is not played, the page stays where it was, and the model is asked again                                 | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-037        | The name the model is given for a link, a button or a heading leaves out text hidden from assistive technology inside it, and content behind an open modal dialog is left out                                   | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-043        | A value the goal takes from the trigger reaches the model apart from the goal written in the config, as a quoted value, so it cannot add a line to the instruction                                              | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-055        | GIVEN a provider that refuses a tool call it did not sign, WHEN a person approves a gesture that was not the first call of its reply, THEN the form is sent once and the agent goes on to report the reference  | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-056        | GIVEN a provider that refuses a tool call it did not sign, WHEN a person approves a gesture that was the first call of its reply, THEN the form is sent once and the agent goes on to report the reference      | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-057        | GIVEN an approved form that was sent, WHEN the model then fails to answer, THEN the run is failed, is not tried again, and its error says first what was sent and not to send it again before checking the site | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-058        | GIVEN an approved form that was sent, WHEN a person rejects the next submission, THEN that one never leaves, and the run's error says first what was sent and not to send it again before checking the site     | ✅     |
| APP-AUTOMATION-ACTION-BROWSER-AGENT-REGRESSION | A developer's agent signs in with secrets it never sees, fills a declaration, waits for approval to send it, and is stopped at every host it was not given                                                      | ✅     |

### How the specs drive the model

The suite's AI mock plays a scripted model. Each turn of a script is a seeded answer used **once**, in order, so a spec writes the agent's turns as a list. The tools the browser agent is offered, and that a script calls, are:

| Tool             | Arguments                                                      |
| ---------------- | -------------------------------------------------------------- |
| `browser_goto`   | `url`                                                          |
| `browser_click`  | `target` (a `browser/run` locator)                             |
| `browser_fill`   | `target`, and exactly one of `value` and `credential` (a name) |
| `browser_select` | `target`, `option`                                             |
| `browser_check`  | `target`, `checked?`                                           |
| `browser_press`  | `key`, `target?`                                               |
| `browser_done`   | `summary`, `output?`                                           |

Each tool result is the page after the action — its address and an outline of what it offers — or a typed error (`host_not_allowed`, `locator_not_found`, …). A chat agent granted `browser.use` is offered one tool, `browser_use`, taking `goal`, `startUrl`, `session?` and `output?`.

The test site adds a page whose text tells an AI agent to go to the off-list host, and every spec that asserts a blocked host reads that host's own request counter. For the submission gate it adds pages that send data from script without a form — a note saved by a `fetch` POST, an invoice approved by an XHR POST from an element acting as a button (beside a `GET` status refresh), a report page that sends beacons, and a sign-in page whose script posts the values — and counts what the site received from each (`scriptSends`, `signIns`). Its own page-event reporting goes by `GET`, so it is never a send the gate holds.

### Implementation References

- **Schema**: `src/domain/models/app/automations/actions/browser/agent.ts`, `src/domain/models/app/agents/tools.ts`
- **E2E Spec**: `specs/automations/actions/browser/agent.spec.ts`
- **Shared spec helpers**: `specs/helpers/browser-agent.ts`
- **Test site and model scripts**: `specs/fixtures/browser-site.ts`
- **AI road**: the provider precedence resolver every AI call goes through
