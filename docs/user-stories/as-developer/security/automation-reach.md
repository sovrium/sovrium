# Automation Reach

> **Feature Area**: Infrastructure - Platform-Wide Security Guarantees
> **Schema**: `src/domain/models/process-env/automation-disabled-actions.ts` (`SOVRIUM_AUTOMATION_DISABLED_ACTIONS`), `src/domain/models/process-env/api-keys-switch.ts` (`SOVRIUM_API_KEYS`)
> **E2E Specs**: `specs/security/automation-reach.spec.ts`
> **Decision**: DEC-1395, DEC-2114 (point 7)
> **Status**: `[x]` Complete

---

## Overview

The person who runs a machine sometimes has to promise that nothing on it runs code from a configuration, or sends a request a reviewer has not seen, or accepts a long-lived key. An app's automations reach what their configuration declares; these variables let the operator narrow that, for every app the machine runs, without editing any of them.

### Competitive Landscape

| Platform   | Implementation                                                                  | Strengths                   | Limitations                                 |
| ---------- | ------------------------------------------------------------------------------- | --------------------------- | ------------------------------------------- |
| **Zapier** | Administrators allow or block apps and actions for their members                | Per action                  | Enterprise plan; set in a web console       |
| **n8n**    | `NODES_EXCLUDE` blocks node types; the public API can be turned off; key scopes | Set where the instance runs | A blocked node fails when the workflow runs |

### Sovrium Approach

What a machine allows is the machine's, so the controls are environment variables, and the configuration is checked against them before the server listens: an app declaring a step the machine does not run refuses to start and says which step, instead of failing half-way through a run at night. Hosts and connections are narrowed already by the outbound allow-list (`SOVRIUM_EGRESS_ALLOW_HOSTS`, `outbound-ssrf-surfaces.md`), and a key narrower than its account's role is the service-account slice (`role-definitions.md`).

---

## US-SECURITY-AUTOMATION-REACH: Operator Limits on What Automations Reach

**As a** developer deploying an app on a machine whose operator restricts code and keys,
**I want to** have the instance refuse an app that declares an action the operator disabled, and ignore API keys when the operator turned them off,
**so that** what the machine allows is decided where it runs and holds whatever an app's configuration says.

### Configuration

```bash
# No code step and no outbound POST on this machine
SOVRIUM_AUTOMATION_DISABLED_ACTIONS=code,http.post
# No API key is accepted, whatever an app's `auth.apiKeys` says
SOVRIUM_API_KEYS=off
```

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                                                                                                                                                                       | Status |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-SECURITY-AUTOMATION-REACH-001 | An app declaring a disabled action kind refuses to start and names the automation, the step, the action and the variable, while the same app starts without the variable and an app using no disabled action starts and runs its automations under it                                                                                                           | ✅     |
| API-SECURITY-AUTOMATION-REACH-002 | A disabled `type.operator` is refused wherever the step sits, inside a loop or a branch included, a disabled `type` covers each of its operators, and an entry naming no known action kind refuses to start and names the entry                                                                                                                                 | ✅     |
| API-SECURITY-AUTOMATION-REACH-003 | With `SOVRIUM_API_KEYS=off`, a key made earlier is answered as the same request carrying no key, the key endpoints answer as when keys are not enabled, a session keeps working, the key works again once the variable is unset, and a value other than `on` or `off` refuses to start                                                                          | ✅     |
| API-SECURITY-AUTOMATION-REACH-004 | An agent whose tools name a disabled action kind refuses to start and names the agent, the action and the variable, while the same agent without that action starts                                                                                                                                                                                             | ✅     |
| API-SECURITY-AUTOMATION-REACH-005 | An action a script asks for whose kind is disabled is refused with the same sentence, made straight or inside a loop or a branch the script builds at any depth, and nothing is sent, while the same loops and branches holding only allowed actions run. Only the author's code builds such a step; what an outsider brings is the request that starts the run | ✅     |

### The rules

- **`SOVRIUM_AUTOMATION_DISABLED_ACTIONS`** is a comma-separated list of action kinds: a `type` (`code` covers every code step) or a `type.operator` (`http.post`). An app declaring a listed kind anywhere, in an automation's steps or a loop's or a branch's at any depth, refuses to start, naming the automation, the step, the action and the variable. An entry naming no action kind the engine knows refuses to start too, naming the entry, so a typo never silently allows.
- **`SOVRIUM_API_KEYS=off`** turns the API-key credential off whatever `auth.apiKeys` says: a key in `x-api-key` is ignored and the request answered as the same request without it, the key endpoints answer 404 as they do when an app enables no keys, and the keys made earlier are kept, so `on` or unsetting the variable brings them back. Another value refuses to start, naming the variable.
- **Agents** (DEC-1412): an agent whose `tools.actions` names a disabled kind refuses to start, naming the agent, the action and the variable. A dispatch of a disabled kind is refused whatever reached it, a step inside a loop or a branch that a script builds included.
- **A hot reload** under `--watch` is held to the same rules as a start: every operator switch, this story's two included, applies to the swapped configuration, and a save the environment refuses is refused as at start (`CLI-START-WATCH-DEV-020`, `as-developer/cli/starting-server.md`).
- **Not here**: the hosts an automation may call and its connections, narrowed by the outbound allow-list; a key narrower than its account's role, which is the service-account slice.

### Implementation References

- **Action kinds**: `src/domain/models/app/automations/actions/action-union.ts` (every `type` and its operators)
- **The API-key credential**: `api-keys.md` (`src/domain/models/app/auth/api-keys.ts`)
- **Outbound hosts**: `outbound-ssrf-surfaces.md` (`SOVRIUM_EGRESS_ALLOW_HOSTS`, DEC-1374)

---

## Coverage Summary

| User Story                   | Title                                     | Spec Count | Status   |
| ---------------------------- | ----------------------------------------- | ---------- | -------- |
| US-SECURITY-AUTOMATION-REACH | Operator Limits on What Automations Reach | 5          | Complete |
| **Total**                    |                                           | **5**      |          |
