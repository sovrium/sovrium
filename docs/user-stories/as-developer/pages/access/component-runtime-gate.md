# Component Runtime Gate

> **Feature Area**: Pages - Access Control
> **E2E Specs**: `specs/pages/access/component-runtime-gate.spec.ts`
> **Schema**: `src/domain/models/app/pages/components/visibility.ts` (`VisibilitySchema.runtime`, `VisibilitySchema.unlessRuntime`)

---

## Overview

`visibility.declares` asks what the app **declares**. It is a pure read of the decoded config, and that purity is load-bearing: it is what lets the gate run inside a synchronous render pass, and what keeps `page.requires` a boot-time decision.

It is also, for one shape, not enough. An app that declares three agents on a host where `AI_PROVIDER` is unset has **declared** AI and **cannot run** it. `declares: 'agents'` renders the assistant composer on that instance — an affordance whose only possible outcome is a degraded panel saying it is unavailable.

The engine draws the same distinction at boot. `startup-degradation-phases.ts` opens its AI phase with:

```ts
if (!appRequiresAi(app) || isAiProviderConfigured(process.env)) return []
```

That is the "inert vs active" signal of DEC-057, and the `⚠ AI disabled` startup warning is printed off it. `runtime` surfaces that distinction to a page.

---

## US-PAGES-ACCESS-COMPONENT-RUNTIME-GATE: Component runtime gate

**As a** developer,
**I want to** alternate a page's body on whether a declared capability can actually **run** on this deployment,
**so that** one authored page offers the affordance where it works and the honest alternative where it does not, instead of offering a control that can only fail.

### Configuration

Under `pages[].components[]`, exactly where `declares` already sits:

```yaml
# The assistant composer, only where AI both is declared and can run
- type: ai-chat
  props: { agent: assistant }
  visibility:
    runtime: ai
# The search hero, everywhere else
- type: command
  visibility:
    unlessRuntime: ai
```

### The third subject

Three questions, each with its own key, and none of them a rephrasing of another:

| Key                           | Subject                    | Predicate                                                      |
| ----------------------------- | -------------------------- | -------------------------------------------------------------- |
| `capability` / (no negation)  | the **caller**             | `isAdminTier` / `isAdminEquivalent` over `(session.role, app)` |
| `declares` / `unlessDeclares` | the **host app's config**  | `isCapabilityMet(hostApp, capability)`                         |
| `runtime` / `unlessRuntime`   | the host's **environment** | `isAiProviderConfigured(env)`                                  |

`runtime: 'ai'` reads the **environment**: every app carries the built-in System Agent (see [US-AI-AGENTS-SYSTEM-AGENT](../../ai/agents/system-agent.md)), so an app declaring no AI surface at all still has something a configured provider can run. `appRequiresAi` decides the boot-time warnings, which is why an app declaring no AI gets no new warning when `AI_PROVIDER` is unset.

It therefore **subsumes** `declares: 'agents'` for this shape rather than composing with it: an author writes **one** key. `appRequiresAi` is in fact broader than `declares: 'agents'` — it is also true for an `ai-*` compute field, an `ai` automation action, or an `ai-chat` component placed anywhere in the tree — which is the right breadth for "is there anything here that needs a model".

### Why the existing graceful degradation is not enough

The `ai-chat` renderer degrades by itself: with no provider it drops the island and draws a `role="status"` line reading _"AI chat is not configured here. Set AI_PROVIDER, and AI_API_KEY for a hosted provider, to turn it on."_ That is a **component telling the truth about itself**, and it is correct.

It cannot do what this key does. A component can degrade its own body; it cannot **give way to a different component**. The alternative to a composer is not a disabled composer — it can be the ⌘K search trigger, a different control with a different label, a different keyboard affordance and a different endpoint. No amount of degradation inside `ai-chat` produces a `command-palette`.

### Why the value is a closed set and not a boolean

Same argument `CALLER_CAPABILITIES` and `PAGE_CAPABILITIES` each make: an open string is a permanently-unmet requirement with nothing anywhere saying why, and a typo is invisible at runtime. `RUNTIME_CAPABILITIES` is a closed literal set, so a typo is a decode error naming every accepted value.

A boolean key (`aiReady: true` / `aiReady: false`) is not offered, for two reasons. It reads as a switch rather than a predicate — `aiReady: false` looks like "turn AI off", not "render this only where AI cannot run" — and it does not generalise: `appUsesStorage` and `appRequiresEmail` already ship as the app halves of two further conjunctions of exactly this shape, so a one-off boolean would have to be joined by two more one-off booleans.

### Why both polarities, here and not for `capability`

The same argument `unlessDeclares` makes. An alternating body needs **both halves in one page** — the composer when AI runs, the search when it does not — as on a welcome page that serves every deployment. A caller who lacks a power is shown nothing rather than something else, which is why `unlessCapability` has no call site and is deliberately not shipped.

### Where the environment enters, and where it must not

The predicate's env half is resolved **once per request, at the filter-pipeline entry** (`applyPageComponentFilters`), and travels into the gate as a resolved `readonly RuntimeCapability[]` — the same shape and the same reason as `grantedCapabilities`, which a mount already passes because the route layer holds a fact the renderer does not.

Two things this must not become:

- **Not a `page.requires` capability.** `page-requires.ts` documents in its own docstring that every capability predicate is "a plain read of the decoded `App` — no I/O, no env, no database. That is what makes page registration a boot-time decision rather than a per-request one." `prunePagesByRequirements` DROPS an unmet page, so it 404s and leaves every sitemap and the command palette. An env-dependent page registration would make a page appear and disappear with an operator's `.env`, which is a routing table that changes without a config change.
- **Not an ambient read inside the gate.** `isAiProviderConfigured` takes its snapshot as an argument precisely "so it stays trivially testable", and threading preserves that. The precedent for the cheaper alternative exists — `isAiDisabled()` in `ai-chat-component.tsx` reads `process.env` directly — and it is defensible; it is not preferred, because a gate reading ambient state cannot be unit-tested per case and the bag it would join already carries four fields.

**On a mount the app half reads `hostApp`, never the preset.** A mounted console asking its own preset whether the operator declares AI would answer about the console. The env half is process-wide and therefore identical either way.

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                            | Status |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-RUNTIME-GATE-001 | An app declaring AI on a host with a provider gets the `runtime` half                                                                | ✅     |
| APP-PAGES-RUNTIME-GATE-002 | The same page with no provider configured swaps to the `unlessRuntime` half                                                          | ✅     |
| APP-PAGES-RUNTIME-GATE-003 | An app declaring no AI surface still gets the `runtime` half on a host with a provider, because the built-in System Agent can answer | ✅     |
| APP-PAGES-RUNTIME-GATE-004 | The unmet half is EXCLUDED from the HTML, not hidden                                                                                 | ✅     |
| APP-PAGES-RUNTIME-GATE-005 | `declares: agents` renders where `runtime: ai` does not, the discriminating control                                                  | ✅     |
| APP-PAGES-RUNTIME-GATE-006 | An unknown runtime capability is refused at boot rather than never being met                                                         | ✅     |
| APP-PAGES-RUNTIME-GATE-007 | Naming the same capability in both halves is refused at boot                                                                         | ✅     |
| APP-PAGES-RUNTIME-GATE-008 | `runtime: email` draws its component only where outgoing mail is configured, and `unlessRuntime: email` only where it is not         | ✅     |

`email` asks the same question of outgoing mail: a form whose only outcome is a message is drawn where mail can leave, its alternative where it cannot. It reads the transport alone (an SMTP host, or an email provider with its key), never whether the app declares anything that sends mail.

#### Which assertions discriminate

`-001` and `-002` are a **pair over the same page definition**. Read them together: neither is meaningful alone.

`-003` pins that the predicate is the environment alone: an implementation still ANDing in `appRequiresAi` serves the search hero to an app declaring no AI, and fails it.

`-005` is the criterion that justifies the key existing at all. It serves **one** page carrying a `declares: 'agents'` component beside a `runtime: 'ai'` component to **one** app — agents declared, no provider — and asserts they disagree. If they ever agree, `runtime` is a synonym for `declares`.

`-004` is the security-shaped one, for the reason `unlessDeclares` gives: shipping both halves and hiding one tells a reader-of-source that the instance has a capability it does not have. Here it is also a byte cost — the excluded half is an island and its `data-island-props` payload.

### Implementation Notes

- **`AI_PROVIDER` is set by DEFAULT in every E2E server**, so the "configured" case needs no `env` at all. `startCliServer` spreads `new AiTestHelper().getEnv()` into the child environment unless `useAi: false` is passed (`specs/fixtures/server.ts`). The "unconfigured" case is `{ env: { AI_PROVIDER: '' } }`, which wins because `...options?.env` is spread **after** `...aiEnv` — the idiom the sibling `specs/ai/chat/cross-cutting.spec.ts` regression already uses for its 503 step. `useAi: false` reaches the same state and is used where a spec wants the mock server not to start at all; here it would also drop `AI_BASE_URL` and `AI_API_KEY`, which makes the assertion depend on three absences instead of one.
- **The decode rule for `-007` is family 10's shape**, not a new mechanism: `collectPageBindingViolations` already refuses `declares` and `unlessDeclares` naming the same capability on one component, for the same reason — it can never render, which is invisible at runtime.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/visibility.ts` → `RUNTIME_CAPABILITIES`, `runtime`, `unlessRuntime`
- **App half**: `src/domain/models/app/requires-ai.ts` → `appRequiresAi`
- **Env half**: `src/domain/models/process-env/ai/ai-providers.ts` → `isAiProviderConfigured`
- **The conjunction**: `src/infrastructure/server/startup-degradation-phases.ts`
- **Gate**: `src/presentation/render/resolve/visibility-filter.ts` → `applyCallerCapabilityGate`
- **Resolution point**: `src/presentation/render/page/page-component-filters.tsx` → `applyPageComponentFilters`
- **Decode rule**: `src/domain/models/app/pages/page-binding-validation.ts` → family 10
- **E2E Spec**: `specs/pages/access/component-runtime-gate.spec.ts`

### Regression Test

| Spec ID                             | Workflow                                                                                                                                      | Status |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-RUNTIME-GATE-REGRESSION` | One page serves a provider-backed host and a bare one with opposite bodies, disagrees with `declares`, and refuses a typo and a contradiction | `[ ]`  |

---

## Coverage Summary

| User Story                             | Title                  | Spec Count           | Status   |
| -------------------------------------- | ---------------------- | -------------------- | -------- |
| US-PAGES-ACCESS-COMPONENT-RUNTIME-GATE | Component runtime gate | 8                    | Complete |
| **Total**                              |                        | **8 + 1 regression** |          |
