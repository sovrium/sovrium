# Notification Bell

> **Feature Area**: Pages - Navigation Components
> **Schema**: `src/domain/models/app/pages/components/component-types/navigation/notification-bell.ts`
> **E2E Specs**: `specs/pages/navigation/notification-bell.spec.ts`

---

## Overview

Members see their notifications from the top bar. The `notification-bell` component reads the store the top-level `notifications` key declares: a trigger carrying the reader's unread count, and a popover listing her latest notifications.

### Component Types Covered

| Component         | Schema Type         | Purpose                                                              |
| ----------------- | ------------------- | -------------------------------------------------------------------- |
| Notification bell | `notification-bell` | The reader's unread count, and her latest notifications a click away |

---

## US-PAGES-NAVIGATION-NOTIFICATION-BELL: Notification Bell

**As a** developer,
**I want to** place a notification bell in my app's top bar,
**so that** each member sees what is new for her, opens it from where she is, and clears it when she has read it.

### Configuration

```yaml
notifications:
  kinds:
    - { name: mention, label: Mentions, channels: { inApp: true } }

pages:
  - name: home
    path: /
    components:
      - type: notification-bell
        label: Notifications
        limit: 20
        emptyLabel: Nothing new
        markAllLabel: Mark all read
        sourceHrefs:
          tickets: /tickets/{recordId}
```

### Acceptance Criteria

| ID                              | Criterion                                                                                                                                                                                                                                                 | Status |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-NOTIFICATION-BELL-001 | A member's bell shows her unread count, and the count rises without a reload when a notification is created for her                                                                                                                                       | ✅     |
| APP-PAGES-NOTIFICATION-BELL-002 | Opening the bell marks nothing read, and clicking one notification marks only that one read and opens its record                                                                                                                                          | ✅     |
| APP-PAGES-NOTIFICATION-BELL-003 | "Mark all read" clears the count and marks every notification read                                                                                                                                                                                        | ✅     |
| APP-PAGES-NOTIFICATION-BELL-004 | A member with no notifications opens the bell to its empty label                                                                                                                                                                                          | ✅     |
| APP-PAGES-NOTIFICATION-BELL-005 | An anonymous visitor gets no bell, and a member's bell never lists a colleague's notifications                                                                                                                                                            | ✅     |
| APP-PAGES-NOTIFICATION-BELL-006 | A bell in a sidebar's header opens its panel inside the screen at 1280 px, and from the phone drawer at 390 and 320 px (a 1280 px window at 400 % zoom), where the panel is no wider than the screen less a 16 px gutter on each side                     | ✅     |
| APP-PAGES-NOTIFICATION-BELL-007 | The bell's panel keeps the keyboard contract of every popover: focus moves into it, Tab walks its controls and leaving it closes it, Escape closes it onto the bell (in the phone drawer too, which stays open), and a second press on the bell closes it | ✅     |

### Implementation Notes

- **The count follows the store live.** Each signed-in page already holds one realtime connection; the store signals on it that the reader's notifications changed, naming none of them, and the bell re-reads her list. What it draws is therefore always what `GET /api/notifications` answers her, never a pushed payload.
- **Reading is explicit.** Opening the popover marks nothing read. Clicking an item marks that item read and opens its source; "Mark all read" is the one way to clear the rest.
- **A notification names its source by table and record id and copies no field.** `sourceHrefs` maps a table to the address its records open at, `{recordId}` filled in; an item whose table is not mapped is listed, marked read when clicked, and opens nothing. The record page applies the reader's permissions when it opens, so a record she may no longer read is a 404, not a leak.
- **Anonymous visitors get nothing**: no bell, and no request for notifications. Each member's bell lists her own notifications only.
- **Not a composition of `popover` and `list`**: the live count and "Mark all read" are store calls no composition reaches.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/navigation/notification-bell.ts`
- **Store and routes**: `src/domain/models/api/automations/notifications.ts` (`GET /api/notifications`, `POST /api/notifications/:id/read`, `POST /api/notifications/read-all`)
- **Live signal**: `src/domain/models/api/realtime/realtime.ts` (`notifications-changed`)

---

## Regression Tests

| Spec ID                                  | Workflow                                                                        | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-NOTIFICATION-BELL-REGRESSION` | A member is told of a mention live, reads it from the bell, and clears the rest | `[x]`  |

---

## Coverage Summary

| User Story                            | Title             | Spec Count           | Status   |
| ------------------------------------- | ----------------- | -------------------- | -------- |
| US-PAGES-NAVIGATION-NOTIFICATION-BELL | Notification Bell | 7                    | Complete |
| **Total**                             |                   | **7 + 1 regression** |          |
