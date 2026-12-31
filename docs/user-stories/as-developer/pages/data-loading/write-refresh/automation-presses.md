# Write Refresh: Automation Presses

> **Feature Area**: Pages - Data Loading
> **Schema**: none new; the `automation` action keeps its keys, `await` included (`src/domain/models/app/pages/components/action-operations.ts`)
> **API Routes**: `/api/automations/:name/form-action` (its answer's receipt, pending or not, from US-PAGES-DATA-LOADING-WRITE-REFRESH)
> **E2E Specs**: `specs/pages/data-loading/write-refresh/automation-presses.spec.ts`
> **Decision**: DEC-1665 (amendment 1), DEC-1667 (amendment 1, and amendment 2, point 5); ADR-068
> **Status**: `[x]` Complete

## Overview

A page starts an automation from six kinds of control: a button, a row action of a grid, a menu item, the confirm of an alert dialog, an action in a record sheet's footer and a form whose action is an automation. Each press is a write: the run it starts may create, change or delete records the page shows. The write-refresh contract follows a write by its mutation id, a token the page chooses and sends with it, so a press that sends none is one the page cannot recognise when its run's changes come back.

A run does not always end before its answer. A press whose run is still going when the request's time budget runs out is answered `202`, and the run's later writes arrive as change events. The page has to be listening for them from the moment the press is sent, not from the moment the answer arrives.

A run's write can set off a record-triggered automation, a run the page did not start; its writes reach the page as anyone else's do, by the live connection of a signed-in reader. A visitor who is not signed in holds no live connection and sees them at her next read.

The button whose run writes before its answer is held by [actions and reload](./actions-and-reload.md) (`APP-PAGES-WRITE-REFRESH-ACTIONS-007`). This story holds the other press kinds and the `202` path.

### What others do

- **Retool** runs a query from a button, a table action or a form the same way, through one event-handler model, whichever component fired it.
- **Airtable interfaces** run an automation from a button field or a record action; the interface shows the records it changes as the base syncs them.

## US-PAGES-DATA-LOADING-WRITE-REFRESH-AUTOMATION-PRESSES: Every automation press is followed from the moment it is sent

**As a** developer whose pages start automations from buttons, grids, menus, dialogs, record sheets and forms,
**I want to** have every one of those presses followed by the page as a write, including a run that ends after its answer,
**so that** the records its run writes show on the page without my listing what to read again, whichever control started it.

### How It Works

| Press                                                                                                         | What the page does                                                                                                                      | Target               |
| ------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| Any control whose action is `type: automation`                                                                | sends the press with a mutation id of its own, registered as the page's own when it is sent                                             | one id per press     |
| A press answered `202` (the run still going when the request's time budget runs out), `await: true` or not    | applies the run's changes as they arrive, those that came before the answer included, for 30 seconds counted from the send              | 0 document loads     |
| A run still writing after those 30 seconds                                                                    | every element reading what the run writes is read once more                                                                             | one read per element |
| A record-triggered automation that the run's write sets off, writing a table the page reads, signed-in reader | applies that change as it arrives, exactly as another writer's change: it is not the page's own echo, though the page's press caused it | 0 document loads     |
| The same, from a button that redraws its page on success (`reload: true`)                                     | the redrawn page shows the follow-up's write, whether that write lands before or after the redraw                                       | 0 document loads     |

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                                    | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-WRITE-REFRESH-PRESSES-001        | An awaited automation press answered `202` shows what its run writes after the answer in the list on the page, with no refresh configured and no document loaded                                             | ✅     |
| APP-PAGES-WRITE-REFRESH-PRESSES-002        | A button, a row action, a menu item, a dialog confirm, a record sheet action and an automation form each send a mutation id of their own with their press                                                    | ✅     |
| APP-PAGES-WRITE-REFRESH-PRESSES-003        | A change written by a record-triggered automation that a press's run set off reaches the signed-in reader's list on the page without a reload, as another writer's change does, with no document loaded      | ✅     |
| APP-PAGES-WRITE-REFRESH-PRESSES-004        | A press whose button redraws the page on success shows the signed-in reader what the record-triggered automation its run set off wrote, even when that write lands after the redraw, with no document loaded | ✅     |
| APP-PAGES-WRITE-REFRESH-PRESSES-REGRESSION | A stock count day: every control that starts an automation names its press, and a run that outlasts its answer still fills the list                                                                          | ✅     |

### Unit contracts (E2E cannot reach them)

- **One press, one id** (`automation-press-headers.test.ts`): `automationPressHeaders()` returns a mutation id matching `^[A-Za-z0-9_-]{1,64}$` beside the JSON body type and the idempotency key, a different one on every call, and registers it as sent before it returns, so an echo arriving before the answer is recognised. Every press kind builds its headers there, which `-002` checks end to end once per kind.

### Implementation References

- **Client**: `src/presentation/islands/runtime/automation-press-headers.ts` (the headers of every press), its callers `crud-form-island/submit-pipeline.ts`, `overlays/record-drawer-automation.ts`, `data-table/row-actions/automation-row-action.ts`, `overlays/menu-item-actions.ts`, `overlays/dialog-confirm-action.ts`; `runtime/apply-write.ts`, `runtime/page-write-state.ts`
- **Server**: `src/presentation/api/runtime/run-within-answer-budget.ts` (the `202` of a run past the budget), `src/presentation/api/runtime/write-receipt-headers.ts` (its pending receipt)
- **Decision**: DEC-1665, DEC-1667; ADR-068 D4 to D7
- **Pattern**: `docs/architecture/patterns/write-refresh-contract.md`
- **E2E Spec**: `specs/pages/data-loading/write-refresh/automation-presses.spec.ts`

---

## Coverage Summary

| User Story                                             | Title                                                         | Spec Count           | Status   |
| ------------------------------------------------------ | ------------------------------------------------------------- | -------------------- | -------- |
| US-PAGES-DATA-LOADING-WRITE-REFRESH-AUTOMATION-PRESSES | Every automation press is followed from the moment it is sent | 4                    | Complete |
| **Total**                                              |                                                               | **4 + 1 regression** |          |
