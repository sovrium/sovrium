# Console — Audit log

> **Feature Area**: Operator console — the Audit log (`/_admin/audit-log`), in the sidebar's Instance group
> **Config**: `src/admin/config/pages/dashboard-audit-log.page.json` (registered by `src/admin/config/pages/audit-log.ts`)
> **E2E Specs**: `specs/admin/console/dashboard/audit-log.spec.ts`
> **Platform half**: [`as-business-admin/admin/audit-log/filters.md`](../../audit-log/filters.md) — `GET /api/admin/audit-log` and its `transport` / `resourceType` filters
> **Status**: `[~]` Partial — the shortened resource id (`-012`) is not implemented

---

## Overview

Every admin read and every change on an instance writes an entry to the audit trail: who did it,
what they did, on which kind of thing, how it ended, and through which door — the API, an MCP
client, the config file, the environment or a version restore. `/_admin/audit-log` is that trail as
a page, for an operator asking "who changed this record last night, and from where?". It is
**read-only** — an audit trail an operator can edit is not one — and, like every console surface, it
is synthesized config: a grid bound by `dataSource.system` to `GET /api/admin/audit-log`, with two
filters above it. A row opens the entry whole in a drawer that reads `GET /api/admin/audit-log/:id`,
so the details its emitter attached, which no column draws, are one click away.

The filters are the read's own query parameters, sent to the **server** rather than applied to the
rows already on screen. The read pages by cursor, so a filter that narrowed only the loaded page
would hide an older matching entry and say nothing; asking the server narrows the whole trail.

---

## US-ADMIN-CONSOLE-DASHBOARD-AUDIT-LOG: Read who did what on this instance, and through which door

**As a** Sovrium operator investigating a change on a running instance,
**I want to** read the audit trail newest first, narrowed to one door or one kind of thing,
**so that** I can tell who read or changed it, when, and whether it came through the API, an MCP
client or the config file, without querying the endpoint by hand.

### Shape

```
/_admin/audit-log
├─ h1 Audit log · one line on what it holds
├─ Transport ▾ (All transports · Config file · Environment · API · MCP · Restore)  → ?transport=
├─ Resource  ▾ (All resources · Account · Config · Table · Record · … )             → ?resourceType=
└─ grid → GET /api/admin/audit-log
   Time · Actor (email) · Action · Resource · Result · Transport
   └─ row click → drawer "Audit event" → GET /api/admin/audit-log/:id
      Action · Time · Result · Transport · Actor · Resource · Details   ‹ Previous · Next ›
```

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                       | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-AUDIT-LOG-001        | The Audit log row of the sidebar's Instance group opens `/_admin/audit-log`, headed Audit log, its row current: a read-only list of every entry, newest first, under six columns (Time, Actor, Action, Resource, Result, Transport), the actor read by their email and the resource kind, the result and the door by their labels (Record, Failed, MCP), with no control that adds, changes or deletes an entry                 | ✅     |
| ADMIN-DASHBOARD-AUDIT-LOG-002        | Choosing a transport sends it to the server as `transport`, and the list holds only the entries that came through that door                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-DASHBOARD-AUDIT-LOG-003        | Choosing a resource sends it to the server as `resourceType`, and the list holds only that kind, not a kind that merely shares its word; with a transport chosen too, both travel in one read and the list holds what both allow                                                                                                                                                                                                | ✅     |
| ADMIN-DASHBOARD-AUDIT-LOG-004        | When the filters match nothing, the list reads "No audit events match these filters. Clear a filter to see more." and draws no row. It never shows the empty-trail sentence, since the trail is filtered, not empty                                                                                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-AUDIT-LOG-005        | An audit trail holding no entry reads "No audit events yet. Every admin read and change lands here as it happens."                                                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-DASHBOARD-AUDIT-LOG-006        | Clicking an entry opens it whole in a drawer titled Audit event, read from `GET /api/admin/audit-log/:id`: its Action, Time, Result and Transport, the Actor and the Resource with each of their parts, and the Details its emitter attached, which the list never shows; Previous and Next step through the list, each reading the entry it lands on, and the drawer offers no control that changes the entry                  | ✅     |
| ADMIN-DASHBOARD-AUDIT-LOG-007        | A trail longer than one read (the list asks for 200 entries at a time) ends its first page with a Load more button; pressing it reads the next page from the cursor the first read handed back and appends it under the rows already read, which keep their place and order, and the button leaves once the trail has no further page                                                                                           | ✅     |
| ADMIN-DASHBOARD-AUDIT-LOG-008        | Beside Transport and Resource, an Actor and an Action control (their choices read from the log's facets) and a Period control (the runs page's date range presets) narrow the list on the server: choosing one person, one action and Yesterday sends `actorId`, `action`, `from` and `to` in one read, and the list holds what that person did that day. A search box sends its term as `q` and finds an entry by its resource | ✅     |
| ADMIN-DASHBOARD-AUDIT-LOG-009        | With the list narrowed, selecting every row and choosing Export selected downloads a CSV holding one line per entry on screen and no other entry                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-DASHBOARD-AUDIT-LOG-010        | The Action column names each action in the operator’s words, with its code as a caption under the label                                                                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-DASHBOARD-AUDIT-LOG-011        | Every action the catalogue can write has a label on the Action column, so no row falls back to its raw code                                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-DASHBOARD-AUDIT-LOG-012        | A long resource id reads as its first eight and last four characters beside the resource type, the full id in its title and behind a copy button that opens no row                                                                                                                                                                                                                                                              | ⏳     |
| ADMIN-DASHBOARD-AUDIT-LOG-013        | The log opens without reads, a Show reads switch brings them back and takes them away again, its on/off state saying which list is shown, and one line counts the rows shown ("{count} events")                                                                                                                                                                                                                                 | ✅     |
| ADMIN-DASHBOARD-AUDIT-LOG-014        | Narrowed to one actor and one action, the Export CSV button downloads a file holding every entry those filters select and no other, including entries the grid has not loaded yet, while Export selected keeps writing only the rows checked                                                                                                                                                                                    | ✅     |
| ADMIN-DASHBOARD-AUDIT-LOG-015        | An entry's Details read each value under a label in the console language and a list as a joined list in that language (`amount_due and status`, `amount_due et status`); a key the console has no label for reads in sentence case, never as a raw key or JSON text                                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-AUDIT-LOG-016        | The Action filter names each action as the Action column does (`Pressed a record button`), its option still carrying the code, and choosing one asks the server for that code                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-DASHBOARD-AUDIT-LOG-017        | At 1280 px the Action column is at least its declared 220 px wide, and no action label in it is clipped                                                                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-DASHBOARD-AUDIT-LOG-REGRESSION | An operator opens the audit log from the sidebar, reads it newest first, opens an entry whole, narrows it by door and by kind, and an empty trail says so                                                                                                                                                                                                                                                                       | ✅     |

### Operator words, and reads off by default (`-010` .. `-013`)

An entry reads as what happened, with its code as a caption; the map lives on the column's `valueLabels` and `-011` holds it exhaustive over the action catalogue. A long resource id reads short, whole in its title and behind a copy button. `Show reads` hides the entries that only record someone looking, the operator's own visit included, so the first screen is what changed. It is the Runs page's `Show routine runs` over `reads`, the read's own parameter (`ADMIN-AUDIT-LOG-FILTER-014`).

The grid keeps a checkbox wherever a bulk verb is declared, so the select column stays for Export selected (`-009`).

### Export what the filters select, and read the day on each row (`-014`)

Export selected writes the rows the grid has loaded, two hundred per read. For a longer trail, an Export CSV button beside it carries the toolbar's filters to the read's own CSV answer (`ADMIN-AUDIT-LOG-FILTER-015`), through the channel the filters publish on:

```yaml
- type: button
  label: $t:admin.common.exportCsv
  variant: outline
  action:
    type: fetch
    mode: download
    url: /api/admin/audit-log?format=csv&reads=false
    filename: audit-log.csv
    bindTo: audit-log-filter
```

The log is not grouped under day headers. "What did this person do last Tuesday" is answered by choosing the person, the action and the day in Period, which narrows on the server (`-008`), and every row's Time already names its day (`day-relative-time`: today and yesterday by name, an earlier day by its date). Grouping lives on a table's views, and this list has none.

### E2E spec ID → file mapping

| Spec ID range                                       | Spec file                                         |
| --------------------------------------------------- | ------------------------------------------------- |
| ADMIN-DASHBOARD-AUDIT-LOG-001 .. -014 + -REGRESSION | `specs/admin/console/dashboard/audit-log.spec.ts` |

### Implementation References

- **Surface**: `src/admin/config/pages/dashboard-audit-log.page.json` — the two filters and the grid over `GET /api/admin/audit-log`
- **Sidebar row**: `src/admin/config/components/console-shell.ts` — the Audit log row of the Instance group

### What this spec file deliberately does NOT cover

That `GET /api/admin/audit-log` narrows by `transport` and `resourceType`, answers an unknown value
with an empty set and 404s an anonymous caller is the platform half, covered by
`specs/admin/audit-log/filters.spec.ts`. Nothing here re-asserts it: deleting this console page must
not take a platform test with it.
