# Island Mount Timing

> **Feature Area**: Pages - Interactivity
> **Schema**: `src/domain/models/app/pages/components/index.ts`
> **E2E Specs**: `specs/pages/interactivity/island-mount-timing.spec.ts`

---

## Overview

Every interactive component on a page is an island, and an island costs JavaScript. An island mounts when it can be seen or used, not because the page holds it: a chart below the fold waits for the scroll, and a chat panel waits for its composer. Printing a page mounts whatever still waits, since a print takes the whole page. A data component that waits below the fold already shows what a reader would read in it, drawn by the server for that reader alone, so find-in-page and a print started at once reach its figures and rows. A reader cannot tell the difference once the island is on screen, and loses nothing typed into a server-rendered field before it starts. A first press on a chat's starter prompt, or an Enter in its composer, made before the chat is live is acted on once when it mounts, and is let through as it was if the chat's code never arrives.

---

## US-PAGES-INTERACTIVITY-ISLAND-MOUNT-TIMING: An Island Mounts When It Can Be Seen Or Used

**As a** developer,
**I want to** have islands mount only when a reader can see or use them,
**so that** a page does not run the JavaScript of what nobody opened.

### Configuration

There is no key to set. A page declares its components as usual:

```yaml
pages:
  - name: report
    path: /report
    components:
      - type: kpi
        label: Invoices issued
        dataSource:
          table: invoices
        kpiAggregate:
          function: count
```

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                                                                                                         | Status |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ISLAND-MOUNT-001 | An island inside a closed tab panel does not mount until its tab is activated, and then renders as usual                                                                                                          | ✅     |
| APP-PAGES-ISLAND-MOUNT-002 | An island below the fold mounts when it scrolls into view                                                                                                                                                         | ✅     |
| APP-PAGES-ISLAND-MOUNT-003 | The AI chat fetches and mounts nothing until its composer is used                                                                                                                                                 | ✅     |
| APP-PAGES-ISLAND-MOUNT-004 | Text typed into a server-rendered field below the fold survives the mount                                                                                                                                         | ✅     |
| APP-PAGES-ISLAND-MOUNT-005 | A page reached by client-side navigation mounts its below-the-fold island on scroll too                                                                                                                           | ✅     |
| APP-PAGES-ISLAND-MOUNT-006 | A suggestion picked or an Enter pressed in a quiet AI chat before it is live is acted on once when it mounts: the picked prompt lands in the composer with the caret, and the typed question is sent exactly once | ✅     |
| APP-PAGES-ISLAND-MOUNT-007 | A press held for a quiet AI chat whose code never arrives is let through once after the hold window (about eight seconds), and the next press passes straight through                                             | ✅     |
| APP-PAGES-ISLAND-MOUNT-008 | An Enter that itself wakes a quiet AI chat is held and replayed once, sending exactly one message                                                                                                                 | ✅     |
| APP-PAGES-ISLAND-MOUNT-009 | Printing a page mounts every island still waiting below the fold                                                                                                                                                  | ✅     |
| APP-PAGES-ISLAND-MOUNT-010 | A KPI, a table and a list far below the fold show their figures and rows in the served page, so find-in-page reaches them before the reader scrolls, while they still mount only when seen                        | ✅     |
| APP-PAGES-ISLAND-MOUNT-011 | A print started at once shows the data of every component below the fold, even while its reads have not answered: mounting never wipes what the server drew                                                       | ✅     |
| APP-PAGES-ISLAND-MOUNT-012 | The rows a component draws on the server are its reader’s only: a visitor who may not read the table receives none of them anywhere in the page                                                                   | ✅     |
| APP-PAGES-ISLAND-MOUNT-013 | A chart far below the fold shows its categories to find-in-page before the reader scrolls                                                                                                                         | ✅     |
| APP-PAGES-ISLAND-MOUNT-014 | An island far down a panel that scrolls on its own, inside a page as tall as the window, mounts as it comes near the panel's visible edge, before it comes into view, as one below the fold of the page does      | ✅     |

### Implementation References

- **Mounter**: `src/presentation/islands/island-client.tsx` (`mountIslandsWithin`)
- **Spec**: `specs/pages/interactivity/island-mount-timing.spec.ts`

### Regression

| Spec ID                             | Workflow                                                                                    | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-ISLAND-MOUNT-REGRESSION` | A reader meets every island as it comes into view, and loses nothing typed before it starts | `[x]`  |

---

## Coverage Summary

| User Story                                 | Title                                        | Spec Count            | Status   |
| ------------------------------------------ | -------------------------------------------- | --------------------- | -------- |
| US-PAGES-INTERACTIVITY-ISLAND-MOUNT-TIMING | An Island Mounts When It Can Be Seen Or Used | 14                    | Complete |
| **Total**                                  |                                              | **14 + 1 regression** |          |
