# Infinite Loop Detection

> **Feature Area**: Automations - Safety & Protection
> **Schema**: `src/domain/models/app/automations/`

---

## Overview

Sovrium automations include safety mechanisms to prevent runaway executions, infinite loops, and resource exhaustion. These protections operate at the system level — they are always active and do not require per-automation configuration (though some have configurable thresholds).

---

## US-AUTOMATIONS-SAFETY-INFINITE-LOOP-DETECTION: Infinite Loop Detection

**As a** developer,
**I want to** be protected from infinite automation loops (A calls B calls A),
**so that** circular call chains are detected and terminated before exhausting system resources.

### Overview

When automations call each other via the `automation-call` trigger, circular references can occur: automation A calls B, which calls A again. Sovrium detects these cycles at runtime by tracking the call chain. When a cycle is detected, the call fails with a `circular-reference` error. A system-level `maxCallDepth` (default: 10) limits the maximum nesting depth for non-circular chains.

This mirrors Zapier's loop detection, which identifies Zap loops and prevents them from executing.

### Behavior

- **Self-call**: Automation A's action calls automation A → detected immediately
- **Two-level cycle**: A calls B, B calls A → detected on B's attempt to call A
- **N-level cycle**: A → B → C → A → detected on C's attempt to call A
- **Non-circular deep chain**: A → B → C → D (no cycle) → allowed up to maxCallDepth
- **Detection context**: `trigger.caller` and `trigger.depth` are available in the called automation

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                                       | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-AUTOMATION-SAFETY-LOOP-001             | Self-calling automation (A calls A) is detected and fails with circular-reference error                                                                                                                                         | ✅     |
| APP-AUTOMATION-SAFETY-LOOP-002             | Two-level circular chain (A → B → A) is detected and the second call fails                                                                                                                                                      | ✅     |
| APP-AUTOMATION-SAFETY-LOOP-003             | N-level circular chain (A → B → C → A) is detected and the closing call fails                                                                                                                                                   | ✅     |
| APP-AUTOMATION-SAFETY-LOOP-004             | Non-circular deep chain (A → B → C, no cycle) executes successfully within maxCallDepth                                                                                                                                         | ✅     |
| APP-AUTOMATION-SAFETY-LOOP-005             | Validation refuses a record-`update` automation whose own `record` update action writes, on the triggering table, a field its trigger watches (or any field when it sets no `watchFields`), naming the automation and the field | ✅     |
| APP-AUTOMATION-SAFETY-LOOP-006             | Two record automations that re-trigger each other through updates stop at the call-depth limit: the runs stay bounded, and the run refused at the limit fails with a loop error in run history                                  | ✅     |
| APP-AUTOMATION-LOOP-DETECTION-REGRESSION-2 | Record-event loops are refused when the config shows them and bounded when it cannot                                                                                                                                            | [ ]    |
| APP-AUTOMATION-SAFETY-LOOP-007             | Validation refuses a record-`create` automation whose `create` step writes into the table it watches, naming the automation and the table; creating into another table is accepted                                              | ✅     |
| APP-AUTOMATION-LOOP-DETECTION-REGRESSION-3 | A create automation cannot feed itself                                                                                                                                                                                          | [ ]    |
| APP-AUTOMATION-SAFETY-LOOP-008             | A record automation whose own write can never satisfy its trigger condition (it fires while a status equals Review and writes Scheduled) is accepted at boot and runs once                                                      | ✅     |
| APP-AUTOMATION-SAFETY-LOOP-009             | A self-write that can satisfy its trigger condition again (the same value, or one read at run time) stays refused, naming the automation and the field                                                                          | ✅     |
| APP-AUTOMATION-LOOP-DETECTION-REGRESSION-4 | A self-write the trigger condition rules out boots and runs once, one that does not is refused                                                                                                                                  | [ ]    |
| APP-AUTOMATION-SAFETY-LOOP-010             | Two record automations that rewrite each other's tables with no trigger condition on either are refused at boot, naming both automations and both tables; a condition on one hop leaves the cycle to the run-time depth limit   | ✅     |
| APP-AUTOMATION-LOOP-DETECTION-REGRESSION-5 | A cycle written across two automations is refused, one decided at run time is bounded                                                                                                                                           | [ ]    |
| APP-AUTOMATION-SAFETY-LOOP-011             | A write deep in a chain of record automations (the fifth automation write, past the depth limit) is not refused when it changes no field any record automation watches: it lands, its run completes, and nothing further runs   | ✅     |
| APP-AUTOMATION-SAFETY-LOOP-012             | Two record automations that re-trigger each other through writes made inside branch paths reach each other and stop at the same depth limit as top-level writes, the refused run saying why                                     | ✅     |
| APP-AUTOMATION-LOOP-DETECTION-REGRESSION-7 | The order/invoice ping-pong made by writes inside branch paths                                                                                                                                                                  | ✅     |
| APP-AUTOMATION-LOOP-DETECTION-REGRESSION-6 | A deep chain whose last write starts nothing runs to its end                                                                                                                                                                    | [ ]    |

### A create that re-triggers itself (`-007`)

An automation's writes dispatch record triggers (`APP-AUTOMATION-ACTION-RECORD-CREATE-004`), so an automation that fires on a new lead and creates a lead is the visible loop `-005` refuses for an update, and it gets the same refusal (DEC-187). The depth limit of `-006` bounds what validation cannot see.

### A condition the write rules out (`-008`, `-009`)

A scheduling automation fires when a piece's status changes and equals Review, and writes Scheduled into that status. Scheduled can never equal Review: the write cannot re-start the automation. The validator reads the trigger's `condition` before refusing — an `equals` or `notEquals` comparison on `{{trigger.data.record.<field>}}` in an `and` group, falsified by the literal the step writes into that field, clears the refusal; a template value or the same literal keeps it (DEC-194). See `src/domain/models/app/automations/record-loop-validation.ts` (`updateLoop` receives the trigger's condition).

### A cycle across two automations (`-010`)

Two automations each rewriting the other's table, with no condition on either trigger, are both written in the config and refused at boot, naming both (DEC-204). A condition makes the next hop depend on data: that cycle stays with the depth limit of `-006`, whose fixture carries a condition on one hop for exactly that reason. Writes nested inside a `path` branch or a `loop` are not read. See the same module, over pairs of record automations.

### The depth limit refuses a write that would start a run (`-011`)

The limit of `-006` exists to stop a chain of runs, so it refuses a write that would START one past depth 4. In a five-stage publishing pipeline, the last automation's stamp on a field no trigger watches starts nothing, so it is not refused. The refusal applies to the write that would start a record automation: its event, its table, and for an update a watched field whose value changes — the same test the dispatch applies. A chain that stops starting runs is not a loop.

### A nested write counts against the same limit (`-012`)

Once a write made inside a path, a loop or a code step starts record automations (the record trigger's `-015`, `-016`), it can feed a loop exactly as a top-level write can, so it is held to the same depth limit and refused with the same reason. The spec moves each mirror write of the order/invoice pair of `-006` into a branch path.

### Implementation References

- **Trigger schema**: `src/domain/models/app/automations/trigger/automation-call.ts`
- **Engine**: `docs/infrastructure/automations/automation-engine.md`
- **Watched fields at the depth limit** (LOOP-011, DEC-222 point 7): `src/application/use-cases/automations/run/record-event-channel.ts`. The refusal is asked BEFORE the write (`record-events.ts`), so it cannot compare a before and an after row; it tests the fields the step's `data` names against each update trigger's `watchFields` — a named watched field counts as a change, which only ever refuses more than the dispatch would start, never less. A trigger without `watchFields` watches every field.
- **Record-event loops (LOOP-005..006)**: a record trigger fired by an automation's own write is a second loop path, beside `automation-call`. 005 refuses the loop it can see in the config; 006 bounds the loops it cannot (two automations, two tables, or a field chosen at run time) with the same depth limit the call chain uses. `watchFields` narrows a trigger to named fields.

---

## Coverage Summary

| User Story                                    | Title                   | Spec Count | Status   |
| --------------------------------------------- | ----------------------- | ---------- | -------- |
| US-AUTOMATIONS-SAFETY-INFINITE-LOOP-DETECTION | Infinite Loop Detection | 12         | Complete |
| **Total**                                     |                         | **12**     |          |
