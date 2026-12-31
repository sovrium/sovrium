# The Desktop App Runs a Manual Automation as Its Owner, Without a Credential

> **Feature Area**: Authentication - a manual automation started from the desktop app, on the engine's desktop channel
> **Role**: Developer (the engine's side of the desktop app)
> **E2E Specs**: none yet (see "Criteria and their specs")
> **Decisions**: DEC-1928 point 2, DEC-1922 (the channel's arming); [ADR-115](../../../architecture/decisions/115-computer-action-family.md) D4 (the channel)
> **Companion Stories**: [the desktop session](desktop-session.md) (`US-AUTH-DESKTOP-SESSION`)

---

## US-AUTH-DESKTOP-AUTOMATION-RUN: Run an automation that has a Run button, as the app's owner, from the desktop app

**As a** person who uses their own app in the desktop app,
**I want to** run one of my app's automations from the desktop app as myself,
**so that** it does exactly what my own Run button would do, and no credential of mine leaves my app to make it happen.

**Status**: `[ ]` Not Started

### The contract

- **The request and the answer** ride the engine's desktop channel (its stdin and stdout, keyed by
  the `hello` of this spawn): `automation_run_request { id, automation, email? }`, answered by
  `automation_run { id, ok: true, runId }` once the run has started, or `automation_run { id, ok:
false, code }`. The frames, frozen: `src/domain/models/api/config/desktop-automation-run.ts`, with
  the vectors the native side also reads.
- **Armed** exactly as the desktop session is (the desktop marker, an accepted `hello`, a strictly
  local origin), and nowhere else; otherwise `refused`, and nothing runs. No HTTP route.
- **The run** is the owner's, with that account's real role, as if that person pressed the
  automation's Run button; in an app nobody signs in to it starts with no person.

### Acceptance Criteria

| Spec ID | Criterion                                                                                                                                                                   | Status |
| ------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| —       | GIVEN an automation with a Run button, WHEN the desktop asks for it to run, THEN it starts as the app's owner, the answer names the run, and the app's run history shows it | [ ]    |
| —       | GIVEN several administrators, WHEN the desktop names one, THEN the run is that person's, with their real role                                                               | [ ]    |
| —       | GIVEN an automation with no Run button, or no automation of that name, WHEN the desktop asks for it, THEN nothing runs, and the answer says which                           | [ ]    |
| —       | GIVEN an automation whose Run asks for values first, WHEN the desktop asks for it, THEN nothing runs, and the answer says it needs values                                   | [ ]    |
| —       | GIVEN an owner whose role may not run it, WHEN the desktop asks for it, THEN nothing runs, and the answer says it is not allowed                                            | [ ]    |
| —       | GIVEN an engine started without the desktop, before `hello`, or on an address off this computer, WHEN the request arrives, THEN it is refused, and nothing runs             | [ ]    |
| —       | GIVEN a request carrying another key or none, WHEN it arrives, THEN it is not acted on                                                                                      | [ ]    |
| —       | GIVEN any run started this way, WHEN its answer and the engine's logs are read, THEN no cookie, session or token appears in them                                            | [ ]    |

### Criteria and their specs

The specs of these criteria belong beside `specs/authentication/desktop-session.spec.ts`, on its
desktop harness. The native side holds its contract test to the same vectors.

### Implementation References

- **Contract**: `src/domain/models/api/config/desktop-automation-run.ts` and
  `desktop-automation-run-vectors.json`.
- **The channel**: `src/infrastructure/computer/computer-desktop-channel.ts`; the arming it shares
  with the desktop session.
