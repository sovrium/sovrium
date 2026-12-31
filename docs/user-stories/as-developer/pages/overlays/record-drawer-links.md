# Record Drawer — Links That Read the Record

> **Feature Area**: Pages - Overlay Components (the record drawer's `children` slot)
> **Schema**: `src/domain/models/app/pages/components/component-types/overlays/drawer.ts`
> **E2E Specs**: `specs/pages/overlays/record-drawer-links.spec.ts`

---

## Overview

A sheet's `children` are drawn before anyone knows which record the sheet will open on, so a `$record.<field>` in them is filled once the record arrives. That holds for an address as much as for text: a link's `href` written `$record.meet_url` opens that record's address, under the one rule every address a record value opens is held to.

---

## US-PAGES-OVERLAYS-RECORD-DRAWER-LINKS: A link in a sheet opens the record's address

**As a** developer,
**I want to** put a link in a sheet's children whose address comes from the record,
**so that** a reader opens the meeting, the document or the page of the record they are looking at.

### Configuration

```yaml
pages:
  - name: calendar
    path: /calendar
    components:
      - type: event-calendar
        dataSource: { table: events }
        dateField: starts_at
        labelField: title
        calendarEvent:
          onEventClick: { action: openSheet, component: event-sheet }
      - type: sheet
        id: event-sheet
        dataSource: { table: events }
        canEdit: false
        children:
          - { type: link, content: Join the meeting, props: { href: $record.meet_url } }
          - { type: link, content: Room page, props: { href: /rooms/$record.room } }
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                    | Status |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-RECORD-DRAWER-LINKS-001        | A link in a sheet opened from a calendar event, or from its address, opens the record's own address, and a link writing `/rooms/$record.room` opens that room's page; the token is never left in the address | ✅     |
| APP-PAGES-RECORD-DRAWER-LINKS-002        | A record whose address field is empty, or holds an address that is neither a web address nor a path on this site (`javascript:`), gives the link no address at all: neither the token nor that value         | ✅     |
| APP-PAGES-RECORD-DRAWER-LINKS-REGRESSION | A reader opens the day's meetings from the calendar and joins each one from its sheet                                                                                                                        | ✅     |

### Implementation Notes

- One rule for every address a record value opens (DEC-1660 point 8): a value at the head of an address is written only when it is a web address (`http` or `https`, no user name or password) or a path on this site; otherwise the address is left empty. A value after the author's own text is filled as one value.
- The same holds wherever the sheet was opened from: a calendar event, a table row, or the page address `?record=<id>&drawer=<id>`.

### Implementation References

- **Decision**: DEC-1696 point 4 and DEC-1660 point 8 in `docs/user-stories/decisions.md`
- **Slot**: `src/presentation/islands/overlays/record-drawer-children.tsx`
- **Server-side twin of the rule**: `src/presentation/render/resolve/record-address-attributes.ts`
