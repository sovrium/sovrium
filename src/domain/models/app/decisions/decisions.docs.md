# Decision Records

> Declare the architecture decision records behind your configuration: why the app is the way it is, in Nygard's four parts, versioned with the config.

`decisions` records why your app is configured the way it is, beside the config it explains. Each record has a context, a decision and its consequences, as a classic architecture decision record does.

```yaml
decisions:
  - id: D-2
    title: SQLite on the workshop PC
    status: superseded
    date: '2025-11-04'
    deciders:
      - Thomas
    supersededBy: D-7
    touches:
      - engine › DATABASE_URL
    context: Two people use the app and it runs on the machine in the workshop.
    decision: No DATABASE_URL. The app keeps its SQLite file beside the binary.
    consequences: Backups are whoever remembers to copy the file. No second service to run.
  - id: D-7
    title: Postgres for the shared instance
    status: accepted
    date: '2026-06-01'
    deciders:
      - Léa Fontaine
      - Thomas
    supersedes: D-2
    touches:
      - engine › DATABASE_URL
      - tables › quotes
    context: Fourteen accounts write to the app, two agents read it, and the nightly export locks the file for a minute.
    decision: DATABASE_URL points at a managed Postgres in eu-west-3. The binary is unchanged; the migrations run at boot as before.
    consequences: Backups are the provider's. The workshop PC no longer hosts anything.
```

The register is read-only wherever it is shown, including `/_admin/decisions`. Change a decision in the config.

<!-- sovrium:options DecisionSchema -->

## Status

| Value        | Meaning                                                                       |
| ------------ | ----------------------------------------------------------------------------- |
| `accepted`   | The decision stands, and the configuration reflects it.                       |
| `proposed`   | Still being made. A record an operator can read and disagree with beforehand. |
| `superseded` | Replaced by a later decision, or abandoned.                                   |

Keep superseded records: they explain why the current decision exists. `status: superseded` with no `supersededBy` records an abandoned decision.

## `touches`

`touches` names what a decision was about, in your own words: `engine › DATABASE_URL`, `tables › quotes`, or just `auth`. It is display text and is never checked against the config, so a record can name configuration that is gone.

## Accepting a permission finding

The Access page reports a resource that takes writes from signed-out visitors (`public-write`), and a table or bucket every account can read (`open-rung-read`). When that is what the business wants, accept it in a decision:

```yaml
decisions:
  - id: D-9
    title: Prospects ask for a quote before they have an account
    status: accepted
    date: '2026-11-20'
    deciders:
      - Léa Fontaine
    context: Prospects ask for a quote before they open an account.
    decision: The quote form takes requests from signed-out visitors.
    consequences: The Access page lists the finding as accepted and stops counting it.
    accepts:
      - finding: public-write
        form: quote-request
```

Each entry names a finding and one resource, under `table`, `form`, `page` or `bucket`. While the decision is `accepted`, the finding is listed apart, links to this record and is not counted. A proposed or superseded decision accepts nothing.

`sovrium validate` warns when an entry names a resource the config does not declare, or one that no longer raises that finding. The app still starts.

## Ids and dates

`id` is any non-empty string (`D-7`, `RFC-12`). `date` must be a `YYYY-MM-DD` calendar day, because the register sorts newest first by comparing dates as text.

:::details When the register is refused at startup

- Two records with the same `id`.
- A `supersedes` or `supersededBy` naming the record's own `id`, or an `id` the register does not declare.
- `A.supersededBy: B` without `B.supersedes: A`. Write both ends.
- `supersededBy` with a `status` other than `superseded`.
- A supersession cycle, `A → B → A`.
- A `date` in any other form, such as `01/06/2026`.

:::
