# Decision Records

> Record why the app is the way it is, as architecture decision records versioned with the config, and accept a permission finding the business wants.

Use when the person asks: "write down why we chose Postgres", "keep a record of our decisions", "the Access page flags our public quote form, but we want it", "mark that decision as replaced".

## Operation

No operation ships for this yet: edit the config below. `remember` writes only the glossary, never this register. The register is read-only wherever it is shown, including `/_admin/decisions`: change a decision in the config.

## Config

```yaml
decisions:
  - {
      id: D-2,
      title: SQLite on the workshop PC,
      status: superseded,
      date: '2025-11-04',
      deciders: [Thomas],
      supersededBy: D-7,
      touches: [engine › DATABASE_URL],
      context: Two people use the app on the workshop machine.,
      decision: No DATABASE_URL; the SQLite file sits beside the binary.,
      consequences: Backups are whoever remembers to copy the file.,
    }
  - id: D-7
    title: Postgres for the shared instance
    status: accepted
    date: '2026-06-01'
    deciders: [Léa Fontaine, Thomas]
    supersedes: D-2
    touches: [engine › DATABASE_URL, tables › quotes]
    context: Fourteen accounts write to the app and the nightly export locks the file.
    decision: DATABASE_URL points at a managed Postgres.
    consequences: Backups are the provider's.
    accepts: [{ finding: public-write, form: quote-request }]
```

<!-- sovrium:options DecisionSchema -->

## Constraints

- `status`: `accepted` (the decision stands, and the configuration reflects it), `proposed` (still being made; an operator can read and disagree with it beforehand), `superseded` (replaced by a later decision, or abandoned).
- Keep superseded records: they explain why the current decision exists. `status: superseded` with no `supersededBy` records an abandoned decision.
- `touches` names what a decision was about, in your own words (`engine › DATABASE_URL`, `tables › quotes`, or just `auth`). Display text, never checked against the config, so a record can name configuration that is gone.
- `id` is any non-empty string (`D-7`, `RFC-12`). `date` must be a `YYYY-MM-DD` calendar day: the register sorts newest first by comparing dates as text.

## Constraints on accepting a finding

- The Access page reports a resource that takes writes from signed-out visitors (`public-write`), and a table or bucket every account can read (`open-rung-read`). When that is what the business wants, accept it under `accepts`.
- Each entry names a finding and one resource, under `table`, `form`, `page` or `bucket`. While the decision is `accepted`, the finding is listed apart, links to this record and is not counted. A proposed or superseded decision accepts nothing.
- `sovrium validate` warns when an entry names a resource the config does not declare, or one that no longer raises that finding. The app still starts.

## Constraints at startup

Refused: two records with the same `id`; a `supersedes` or `supersededBy` naming the record's own `id`, or one the register does not declare; `A.supersededBy: B` without `B.supersedes: A` (write both ends); `supersededBy` with a `status` other than `superseded`; a cycle `A → B → A`; a `date` in any other form, such as `01/06/2026`.

## Prove it live

`/_admin/decisions` lists D-7 above D-2, and the Access page shows the quote form's `public-write` finding as accepted, linked to D-7.
