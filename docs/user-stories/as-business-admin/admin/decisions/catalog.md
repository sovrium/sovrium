# Decisions Catalog API

> **Feature Area**: Admin - Decisions register (`GET /api/admin/decisions`)
> **Schema**: `src/domain/models/app/decisions/` (the config surface), `src/domain/models/api/admin/decisions/` (the wire contract)
> **E2E Specs**: `specs/admin/decisions/catalog.spec.ts`
> **Status**: `[x]` Complete. Published for config authors in the manual's `decisions` article.
> **Depends on**: ADR-022 A6, which authorises a decisions register as an introspection surface of the read-only operational console.

---

## Overview

An app's config records what it does. It does not record **why**, and the why is the part that survives the people who chose it. A Sovrium app is a single file that a reader can diff, but a diff answers "what changed" and never "what was this in aid of" — so the reasoning migrates to a wiki, a Notion page or a Slack thread, and drifts from the config within a release or two.

`app.decisions[]` puts the architecture decision records **beside the thing they decided**, in the same file, under the same review, shipped in the same binary. `GET /api/admin/decisions` is the one read that projects them, and the console lists, filters and renders them.

**Nothing edits a decision.** The register is config, and config is edited in `app.ts` under ADR-022 D2 — the self-hosted product is config-code-only and the Admin Space is a read-only operational data console. This endpoint is a read, and there is deliberately no sibling write.

---

## US-ADMIN-DECISIONS-CATALOG: Read the decisions behind the app I operate

**As a** Sovrium operator inheriting an app somebody else configured,
**I want to** read the architecture decision records the app declares, filter them by status and follow a superseded decision to the one that replaced it,
**so that** I can find out why the instance is the way it is without asking the person who left.

### The config surface

```ts
decisions: [
  {
    id: 'ADR-007',
    title: 'Postgres for the shared instance',
    status: 'accepted',
    date: '2026-06-01',
    deciders: ['Basile'],
    supersedes: 'ADR-002',
    touches: ['engine › DATABASE_URL'],
    context:
      'Fourteen accounts write to the app, two agents read it, and the nightly export locks the file for a minute.',
    decision:
      'DATABASE_URL points at a managed Postgres in eu-west-3. The binary is unchanged; the migrations run at boot as before.',
    consequences: 'Backups are the provider’s. The workshop PC no longer hosts anything.',
  },
]
```

The same register in YAML, since a config author reaches for either:

```yaml
decisions:
  - id: ADR-007
    title: Postgres for the shared instance
    status: accepted
    date: '2026-06-01'
    deciders:
      - Basile
    supersedes: ADR-002
    touches:
      - engine › DATABASE_URL
    context: Fourteen accounts write to the app, two agents read it, and the nightly export locks the file for a minute.
    decision: DATABASE_URL points at a managed Postgres in eu-west-3. The binary is unchanged; the migrations run at boot as before.
    consequences: Backups are the provider's. The workshop PC no longer hosts anything.
  - id: ADR-002
    title: SQLite on the workshop PC
    status: superseded
    date: '2025-11-04'
    deciders:
      - Basile
    supersededBy: ADR-007
    touches:
      - engine › DATABASE_URL
    context: Two people use the app and it runs on the machine in the workshop.
    decision: No DATABASE_URL. The app keeps its SQLite file beside the binary.
    consequences: Backups are whoever remembers to copy the file. No second service to run.
```

Nygard's four parts — **context**, **decision**, **consequences**, plus the **status** that makes a register a register — and nothing else. The shape is deliberately the one every ADR tool already uses, so a team arriving with a `docs/adr/` folder is transcribing rather than translating.

### `deciders` is an array of names, not a sentence

`Léa Fontaine, Basile` is a **rendering**, and storing it would be storing the rendering.

An array filters ("every decision Léa signed"), joins at render (`deciders.join(', ')`), and cannot silently make two people one. A string does none of that, sorts by its first character, and makes a two-decider record indistinguishable from a one-decider record whose name contains a comma. The cost is that an author types `['Léa Fontaine', 'Basile']` instead of a sentence.

### `touches` is a display string, and is NOT cross-checked at decode

`touches` names what a decision is about: `tables › quotes`, `engine › DATABASE_URL`, `agents › estimator`, `auth`. It renders as chips in the grid and in the record panel, and **nothing dereferences it**.

It is validated for shape only — a non-empty string — and deliberately **not** resolved against the config. Three reasons, and the third is the one that matters:

1. **The vocabulary is not closed.** A register names a table (`tables › quotes`), an engine environment variable (`engine › DATABASE_URL`), a form (`forms › quote-request`), a page path (`pages › /quote`) and a bare top-level key (`auth`). A validator accepting all of those accepts almost any string.
2. **Every cross-reference rule in AppSchema validates a reference the runtime will dereference** — `validateAllLinkRules`, `validateAllSystemSourceReferences`. Nothing dereferences a chip.
3. **A decision necessarily outlives what it decided.** ADR-002 documents the SQLite era of an app that now runs Postgres; a superseded decision names config that is gone **by definition**. A decode rule here would refuse a boot because the register was honest about history, which is exactly backwards: it would teach operators to delete their own record.

The `›` separator (U+203A) is a **console display convention**, not a schema contract. The schema stores what the author wrote.

### `accepts` IS resolved, and a stale entry is a warning (DEC-1652)

`accepts` lists the permission findings a decision answers: `{ finding: public-write | open-rung-read, table | form | page | bucket: <name> }`. Unlike `touches`, it is dereferenced: while the decision's `status` is `accepted`, the operator console lists each matching finding as accepted, with a link to the record, and leaves it out of the count of findings to review (`ADMIN-DASHBOARD-ORGANISATION-GRAPH-020`). A proposed or superseded record accepts nothing, which keeps the register's history intact.

```yaml
decisions:
  - id: ADR-004
    title: Prospects ask for a quote before they have an account
    status: accepted
    date: '2026-11-20'
    deciders:
      - Léa Fontaine
    touches:
      - forms › quote-request
    context: Prospects ask for a quote before they open an account.
    decision: The quote form takes requests from visitors who are not signed in.
    consequences: The Organisation page lists the finding as accepted and stops counting it.
    accepts:
      - finding: public-write
        form: quote-request
```

The same reason that keeps `touches` free of a decode rule keeps `accepts` free of one: an exposure closed after it was accepted must not stop the app from starting. So a stale entry, an undeclared resource or a resource whose permissions no longer raise that finding, is a **warning** printed by `sovrium validate`, never a refusal (`-011`).

### `supersedes` / `supersededBy` are both authored, and must agree

Both are authored rather than one derived from the other, because `app.ts` is a file a human reads: deriving `supersedes` would mean the console's Record panel shows a row that is in no file.

Because both are authored, they can disagree — and a one-sided link renders a lineage chip on one screen and a dash on the other. So the pair is cross-checked at decode, in the shape `collectPageBindingViolations` uses for `declares` + `unlessDeclares` on one component:

| Refused at decode                                            | Why                                                                |
| ------------------------------------------------------------ | ------------------------------------------------------------------ |
| `supersededBy: 'ADR-099'` with no `ADR-099` in the register  | A chip that navigates nowhere — a permanently dead cross-reference |
| `A.supersededBy: B` without `B.supersedes: A`                | The two screens disagree about the same fact                       |
| `supersedes` or `supersededBy` naming the record's own `id`  | A decision cannot replace itself                                   |
| A superseding cycle (A → B → A)                              | No record in the cycle is current, and the console would loop      |
| `supersededBy` present with `status` other than `superseded` | The status badge and the lineage cell contradict each other        |
| Two records sharing an `id`                                  | The lineage links dereference by id                                |

The converse of the fifth row is **allowed**: `status: 'superseded'` with no `supersededBy` records a decision superseded by something that left the register, which is a real state and not an error.

### `id` is free-form; `date` is not

`id` is any non-empty string, unique across the array. Pinning a pattern such as `^ADR-\d{3}$` would refuse the conventions teams actually use — `DEC-001`, `RFC-12`, `OPS-092` — and the only property the register needs from an id is that the lineage links can resolve it.

`date` **is** pattern-checked, to `^\d{4}-\d{2}-\d{2}$`. The console's "Newest first" is a `localeCompare` over the raw string, which is chronological for ISO-8601 calendar days and silently wrong for anything else. It is not a `Schema.Date`: the value is a calendar day rather than an instant, and a Date round-trips through a timezone that would move the day.

### The read

```http
GET /api/admin/decisions
```

```json
{
  "decisions": [
    {
      "id": "ADR-007",
      "title": "Postgres for the shared instance",
      "status": "accepted",
      "...": "..."
    }
  ],
  "total": 12,
  "accepted": 8,
  "proposed": 2,
  "superseded": 1
}
```

**The counts are FLAT siblings of `decisions`, not a nested `totals` object.** A `kpi` binds a flat scalar and `$record.` addresses a flat key, so `$record.accepted` resolves and `$record.totals.accepted` would print `[object Object].accepted` — a rendering defect no status check catches.

**Admin-tier guard, and 404 — never 403.** Standing rule S1: an authenticated non-admin receiving 403 learns the endpoint exists. Anonymous and member callers both get 404.

The segment-less path carries **its own** gate: `requireAdminTier` is mounted on the exact path `/api/admin/decisions`, because Hono's `/*` requires at least one segment.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                                                                                                       | Status |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DECISIONS-CATALOG-001 | An admin reads every declared decision, in declared order, with all four Nygard parts                                                                                                                                                                                                                           | ✅     |
| ADMIN-DECISIONS-CATALOG-002 | The response carries flat `total` / `accepted` / `proposed` / `superseded` counts                                                                                                                                                                                                                               | ✅     |
| ADMIN-DECISIONS-CATALOG-003 | An app declaring no `decisions` answers 200 with an empty list and four zero counts                                                                                                                                                                                                                             | ✅     |
| ADMIN-DECISIONS-CATALOG-004 | A member and an anonymous caller both get 404, never 401 or 403                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-DECISIONS-CATALOG-005 | `deciders` round-trips as an array of names, not a joined string                                                                                                                                                                                                                                                | ✅     |
| ADMIN-DECISIONS-CATALOG-006 | A `supersededBy` naming no declared decision is refused at boot                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-DECISIONS-CATALOG-007 | A one-sided lineage link is refused at boot, naming both records                                                                                                                                                                                                                                                | ✅     |
| ADMIN-DECISIONS-CATALOG-008 | Two decisions sharing an `id` are refused at boot                                                                                                                                                                                                                                                               | ✅     |
| ADMIN-DECISIONS-CATALOG-009 | A `date` that is not an ISO calendar day is refused at boot                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-DECISIONS-CATALOG-010 | A `touches` entry naming no config node BOOTS and round-trips verbatim                                                                                                                                                                                                                                          | ✅     |
| ADMIN-DECISIONS-CATALOG-011 | An accepted decision whose `accepts` names a finding the config does not raise (an undeclared resource, or a resource whose permissions no longer produce that finding) makes `sovrium validate` print one warning per stale entry, naming the decision, the finding and the resource, and the app still starts | ✅     |

#### Which assertions discriminate

`-003` is the one that stops the endpoint being written as a 404-when-absent. An operator whose app declares no decisions is not an error; they get an empty register, and the console draws its empty state from a 200.

`-010` is a **negative** criterion: it pins that `engine › DATABASE_URL`, which names no config node, boots.

`-005` is not a formatting assertion. It fails loudly if the implementation stores `deciders` as a joined string.

### Implementation Notes

- **The rules above belong on the property schema, not in the AppSchema filter chain.** They need only the array's own contents, so they are `Schema.check`s on the decisions schema — the chain in `app.ts` carries enough filters that each additional one pushes TypeScript's deep-instantiation depth toward the limit that collapses the derived `App` type to `never`.
- **A new top-level property is a directory, a barrel and a census entry.** `src/domain/models/app/decisions/` with an `index.ts` re-exporting the schema file, the slug added to `DOMAIN_PROPERTY_SLUGS` in `eslint/layout.ts`, the export added to the `src/domain/models/app/index.ts` barrel, and a co-located `*.test.ts` for the Test File Presence gate. Annotations must be piped **before** any trailing `Schema.check`, or the generated JSON Schema silently loses the `title` and `description` a config author reads as autocomplete.

### Implementation References

- **Config schema**: `src/domain/models/app/decisions/` — `decision.ts` re-exported by the barrel, with the lineage rules beside it in `decisions-validation.ts`
- **Wire contract**: `src/domain/models/api/admin/decisions/catalog.ts`, beside `admin/links/catalog.ts`
- **Shared envelope**: `src/domain/models/api/admin/envelope/admin-envelope.ts`
- **Read**: `src/application/use-cases/admin/decisions-register.ts`, projected by `src/application/use-cases/admin/release-read-operations.ts`
- **Guards**: `requireAdminTier` on the EXACT path `/api/admin/decisions`, in both branches of `admin-route-guards.ts`. It is the only URL this surface serves, so there is no `/*` sibling
- **Published docs**: the manual's `decisions` article
- **E2E Spec**: `specs/admin/decisions/catalog.spec.ts`

### Regression Test

| Spec ID                              | Workflow                                                                                                      | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------- | ------ |
| `ADMIN-DECISIONS-CATALOG-REGRESSION` | Read the register with its counts, refuse a non-admin with 404, and refuse a dangling and a one-sided lineage | `[ ]`  |

### Cross-References

- [ADR-022](../../../../architecture/decisions/022-admin-dashboard-operational-data-console.md) — the read-only console contract this register lives under; **A6** authorises it

---

## Coverage Summary

| User Story                 | Title                                       | Spec Count            | Status   |
| -------------------------- | ------------------------------------------- | --------------------- | -------- |
| US-ADMIN-DECISIONS-CATALOG | Read the decisions behind the app I operate | 11                    | Complete |
| **Total**                  |                                             | **11 + 1 regression** |          |
