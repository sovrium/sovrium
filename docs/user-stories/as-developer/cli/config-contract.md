# Config Contract

> **Feature Area**: CLI - One Validation Process
> **Schema**: `src/domain/models/app/`
> **E2E Specs**: `specs/cli/config-contract.spec.ts`

---

## Overview

Sovrium reads the same config file from three commands — `sovrium validate`, `sovrium start`
and `sovrium build`. This story is the promise that all three read it the **same way**:

> `sovrium validate` and `sovrium start` run the same validation. If `validate` passes,
> `start` will not reject your config. If `validate` fails, `start` would have rejected it
> too. You can gate a deploy on `sovrium validate` and trust the result.

`sovrium build` reads the same config and is held to the same verdict.

---

## US-CLI-CONFIG-CONTRACT: Every Command Agrees on What a Valid Config Is

**As a** developer gating a deployment on `sovrium validate`,
**I want to** know that a config the validator accepts is a config the server will boot, and that a config it rejects is one the server would have refused,
**so that** a green validation is a promise about production.

### One pipeline

One shared pipeline serves every entry point, in `src/application/use-cases/config/decode-app-config.ts`: a strict decode, then the semantic checks.

- **A property AppSchema does not declare stops all three commands** (DEC-075). There is no per-command policy on excess properties.
- **The cross-field sweeps run inside the shared decode**: table field references (existence and view-type presence), cross-component field references, `rowColorField`, and the foreign keys of computed fields. A component that cannot resolve the field it was told to render would ship the mistake as a surface that _looks deliberate_: a `rowColorField` typo paints nothing in exactly the way a correct grid paints nothing for an undeclared colour, and `views: ['kanban']` without `kanbanGroupBy` draws a tab that does nothing. Every verdict is derived from the config's own `tables[].fields[]`, and each is statically decidable and deterministic.
- **An unknown field type is refused at the read** (DEC-1542). A start and a reload refuse an unrecognised `type` with `validate`'s own sentence before any table is migrated. The DDL mapper's own refusal stays as a backstop for a caller that skips the read checks.

### The shared fixture table

The contract is asserted by running one table of configs through all three commands and
requiring the same verdict from each. The table is the specification; a future divergence
fails a test rather than waiting to be noticed.

| Fixture                                            | Contract verdict | Why it is in the table                                                             |
| -------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------- |
| `minimal`                                          | accept           | The control that stops an all-reject table passing vacuously                       |
| `retired auth strategy shorthand`                  | reject           | A spelling AppSchema does not declare, refused rather than rewritten               |
| `retired navigation-menu children shorthand`       | reject           | The same rule at component level: a dropped key would build an empty menu          |
| `retired button size icon shorthand`               | reject           | The same rule on a value rather than a key                                         |
| `unknown component property`                       | reject           | What the author wrote is never ignored (DEC-075)                                   |
| `known trigger property`                           | accept           | Positive control for the row below: the automation differs by one key only         |
| `unknown trigger property`                         | reject           | The same rule on an automation trigger                                             |
| `table view bindings fully declared`               | accept           | Control for the three rows below: without it, refusing every table would pass      |
| `kanban view without kanbanGroupBy`                | reject           | A listed view with nothing to build it would render a dead tab                     |
| `rowColorField naming an absent field`             | reject           | A field-name typo that paints nothing, indistinguishable from a deliberate opt-out |
| `component field reference naming an absent field` | reject           | The same rule on a component the table's own validator does not cover              |
| `ambiguous rollup foreign key`                     | reject           | A check that needs the whole config, held by `validate` and `build` as by `start`  |

### The boot-gate table

`sovrium start` runs one more check on the config after the decode above: every code action's body is type-checked. `validate` and `build` run the same check, so a config whose code action does not compile is refused by all three.

**Not every boot check belongs in `validate`.** What `sovrium start` refuses falls into three classes:

| Class                                                    | Gates                                                                                                                                                                                         | Belongs in `validate`?                                                                                                                     |
| -------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| **A — pure function of the config file**                 | code-action TypeScript validation; DDL generation for an unknown field `type`; generated view / rollup SQL                                                                                    | **Yes.** Same file in, same verdict out, on any machine                                                                                    |
| **B — declared in config, satisfied by the environment** | `app.env[].required` present in `process.env`                                                                                                                                                 | **No.** The declaration is config; the satisfaction is not                                                                                 |
| **C — pure function of the environment**                 | AI provider/model env; eco AI routing (which _probes the network_ for Ollama); telemetry `SENTRY_DSN`; image-transform presets; storage public access; S3 bucket reachability and size limits | **No.** A `validate` that reproduced these would answer differently on a laptop than in production, which is the opposite of a deploy gate |

The contract this story asserts is therefore the **class-A** one, stated precisely:

> A config `sovrium validate` accepts is a config `sovrium start` will not **refuse** for what the file says.

It is deliberately not "the server will definitely come up": no offline command can promise that S3 is reachable.

**The boot-gate fixture table.** A second table, in the same spec file, holds the configs decided by the code-action check:

| Fixture                                                              | Contract verdict | What it pins                                                                      |
| -------------------------------------------------------------------- | ---------------- | --------------------------------------------------------------------------------- |
| `code action using only sandbox globals`                             | accept           | The control — without it, refusing every config carrying a code action would pass |
| `code action referencing an identifier the sandbox does not provide` | reject           | A Node global such as `process`, which the sandbox does not have                  |
| `code action whose body does not type-check`                         | reject           | An ordinary type error — the check is not a denylist of identifier names          |
| `code action whose execute() mis-annotates its context parameter`    | reject           | The validator's own signature check, which is not a `tsc` diagnostic at all       |

Each refusal NAMES the defect, so that a `validate` which simply declared code actions unsupported would not satisfy the table.

**The check costs nothing to a config with no code action.** The validator reads a large embedded `lib.*.d.ts` corpus, so it is loaded only when `collectCodeActions` finds one.

### There is no `warn` class

Every finding is fatal: a config is either understood or refused, never quietly repaired.

A shorthand spelling AppSchema does not declare is refused, never rewritten: an honoured-but-deprecated spelling is one nobody migrates off. The three shorthand fixtures of the table hold that rule for `start`, `validate` and `build` alike. The one-release warning a removed key gets is [Config Deprecation Warnings](./config-deprecations.md).

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                               | Status |
| -------------------------------- | ------------------------------------------------------------------------------------------------------- | ------ |
| CLI-CONFIG-CONTRACT-001          | `sovrium validate` returns the contract verdict for every config in the shared fixture table            | ✅     |
| CLI-CONFIG-CONTRACT-002          | `sovrium start` returns the same contract verdict for every config in the shared fixture table          | ✅     |
| CLI-CONFIG-CONTRACT-003          | `sovrium build` returns the same contract verdict for every config in the shared fixture table          | ✅     |
| CLI-CONFIG-CONTRACT-004          | `sovrium validate` names the ambiguous foreign key that `sovrium start` refuses to boot on              | ✅     |
| CLI-CONFIG-CONTRACT-006          | `sovrium validate` returns the same contract verdict for every config in the boot-gate table            | ✅     |
| CLI-CONFIG-CONTRACT-007          | `sovrium start` returns the contract verdict for every config in the boot-gate table                    | ✅     |
| CLI-CONFIG-CONTRACT-008          | `sovrium build` returns the same contract verdict for every config in the boot-gate table               | ✅     |
| CLI-CONFIG-CONTRACT-REGRESSION   | Validate, start and build agree on one table of configs, and neither silently drops nor silently passes | ✅     |
| CLI-CONFIG-CONTRACT-REGRESSION-2 | Validate, start and build agree on every gate start runs                                                | [ ]    |

### Implementation References

- **The shared pipeline**: `src/application/use-cases/config/decode-app-config.ts` — strict decode (`onExcessProperty: 'error'`), then the post-decode checks. It stays import-light, so the compiled binary's `validate` path is domain-only
- **The code-action check**: `src/application/use-cases/config/validate-code-actions.ts`, run by `validate`, `start` and `build`

---

## Coverage Summary

| User Story             | Title                                          | Spec Count            | Status  |
| ---------------------- | ---------------------------------------------- | --------------------- | ------- |
| US-CLI-CONFIG-CONTRACT | Every Command Agrees on What a Valid Config Is | 7 + 2 regressions     | Partial |
| **Total**              |                                                | **7 + 2 regressions** |         |
