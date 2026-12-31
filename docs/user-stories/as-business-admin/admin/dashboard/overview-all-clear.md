# US-ADMIN-DASHBOARD-OVERVIEW-ALL-CLEAR: An overview with nothing to report says so in one line

> **Feature Area**: Native Admin Dashboard — the console Overview (`/_admin`) on a quiet instance
> **Config reference**: `src/admin/config/components/console-dashboard-content.template.json`
> **E2E Specs**: `specs/admin/dashboard/overview-all-clear.spec.ts`
> **Status**: `[x]` Complete — every criterion passes

## Overview

`US-ADMIN-DASHBOARD-OVERVIEW` owns the Overview and is at the size one story may hold; this story owns what it says when nothing needs attention. It says so in one line, with no list of what the console can watch: such a list would name runs, connections and files on apps declaring none of them.

## US-ADMIN-DASHBOARD-OVERVIEW-ALL-CLEAR: An overview with nothing to report says so in one line

**As a** console operator, **I want to** read in one line that a quiet instance is quiet **so that** I am not reading a card about things my app does not have.

### Acceptance Criteria

| Spec ID                                       | Criterion                                                                                                                                                                     | Status |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-OVERVIEW-050                  | When nothing needs attention one line outside any card says so, the card gives way to it and returns with the first item, and the page names no kind the app does not declare | ✅     |
| ADMIN-DASHBOARD-OVERVIEW-051                  | No empty headline-figures row is drawn, and the Access card’s label is a link to Access like its neighbours                                                                   | ✅     |
| ADMIN-DASHBOARD-OVERVIEW-ALL-CLEAR-REGRESSION | An operator opens a quiet instance and reads one line, then finds Access from its card                                                                                        | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                              | Spec file                                          |
| ---------------------------------------------------------- | -------------------------------------------------- |
| ADMIN-DASHBOARD-OVERVIEW-050, -051 + -ALL-CLEAR-REGRESSION | `specs/admin/dashboard/overview-all-clear.spec.ts` |

### Implementation References

- **Surface**: `src/admin/config/components/console-dashboard-content.template.json`
- **Sibling story**: `US-ADMIN-DASHBOARD-OVERVIEW` in `overview.md`
