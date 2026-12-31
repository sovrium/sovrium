# Read Model Bindings

> **Feature Area**: Pages - Data Loading
> **Schema**: `src/domain/models/app/pages/components/read-model-source.ts` (`dataSource.readModel`, `params`, and a KPI's `value`)
> **API Routes**: `GET /api/read-models/:name`

## US-PAGES-DATA-LOADING-READ-MODELS-READ-MODEL-BINDINGS: A component shows a read model by name

> **Status**: `[~]` Partial: every criterion but 011 is implemented. Decisions DEC-1679 and DEC-1680.

**As a** developer building a dashboard or a record page from figures that span several tables,
**I want to** bind a grid, a list, a board, a chart, a KPI or a row template to a read model by name, with params from the page,
**so that** the page draws the answer the server read for each reader, and a webhook-automation source is pointed at its read-model replacement.

### How It Works

```yaml
pages:
  - name: client
    path: /clients/:client
    components:
      - type: kpi
        props: { label: Unpaid }
        dataSource:
          { readModel: client-balance, params: { client: $param.client }, value: unpaid_total }
      - type: table
        dataSource:
          readModel: client-invoices
          params: { client: $param.client, status: unpaid }
```

A `table`, `list`, `gallery`, `kanban`, `event-calendar`, `timeline`, `chart` and a server-drawn `container` row template take `{ readModel, params }`; a `kpi` also names the column it shows with `value`. The component draws the answer's columns by name, as it draws a table's fields. A param value is a literal, `$param.<segment>` or `$currentUser.<path>`.

**How a bound component gets its answer.** A binding is one of the page's planned reads (DEC-1679 amendments A3 and A4): the server reads the model once as the reader while it draws the page, and two components bound to the same model with the same params share that read. A figure, a grid, a chart and a board start from the answer the page carries and send nothing when they mount. A list and a row template are drawn in the page's HTML; a list's island also holds the rows it drew, the answer's columns only, so it sends nothing either. A gallery, a calendar and a timeline read when they mount, as they do over a table. An answer too large for the page is read after the page arrives, with the page's other late reads.

**When the read fails.** The page still answers and draws the rest; the component shows its failed-read state in its own place. It offers Retry only when asking again can be answered differently (a read told to wait). A read the model refuses for what the address or the binding gave it (a param of the wrong type) is refused again on every read, so the component says it could not load and offers no Retry.

**After a write.** A bound component reads again when a write on the page reaches a table its read model reads, and only then; the rows the server drew from a read model are redrawn the same way, without loading the document. A grid's `summary` footer is a figure over the whole answer: when the grid holds one page of several it shows no figure rather than that page's sum.

**A grid cell prints what the answer holds.** A number is shown as stored (`4200`), as in a grid over a table; a KPI formats its figure with its own `kpiFormat`.

A read model only reads. A `form` never takes one, and a component bound to one offers nothing that writes: no inline edit, no create, no row action that writes. Everything a binding names (the read model, its params, the columns the component draws) is checked when the config loads.

**Webhook automations as page sources.** A page `system` source pointing at a webhook automation of the same app whose steps only read gets one `Warning:` line from `sovrium validate`, naming the automation, the page and the `readModels` replacement (DEC-1680). Nothing else changes: it keeps working.

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                                                                                                                                                                                                                                                                | Status |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-READ-MODELS-BINDING-001        | A table bound to a grouped read model shows one row per region with its unpaid total, and a member sees only the totals of her own invoices                                                                                                                                                                                              | ✅     |
| APP-READ-MODELS-BINDING-002        | A KPI bound to a read model shows the column its `value` names, formatted as the KPI formats it                                                                                                                                                                                                                                          | ✅     |
| APP-READ-MODELS-BINDING-003        | A chart bound to a monthly read model draws one bar per month the answer holds                                                                                                                                                                                                                                                           | ✅     |
| APP-READ-MODELS-BINDING-004        | On a client's page, params taken from the page path and from the signed-in person show that client's invoices of hers only                                                                                                                                                                                                               | ✅     |
| APP-READ-MODELS-BINDING-005        | A server-drawn row template bound to a read model draws one card per row with its columns, in the page's HTML                                                                                                                                                                                                                            | ✅     |
| APP-READ-MODELS-BINDING-006        | `sovrium validate` refuses an unknown read model, an undeclared or missing required param, a column the answer does not have, a form bound to a read model and an editable grid                                                                                                                                                          | ✅     |
| APP-READ-MODELS-BINDING-007        | `sovrium validate` warns about a page source pointing at a read-only webhook automation, naming it and the replacement, exits 0, and says nothing for one that writes                                                                                                                                                                    | ✅     |
| APP-READ-MODELS-BINDING-008        | A grid bound to a read model offers no new row, no editable cell and no delete                                                                                                                                                                                                                                                           | ✅     |
| APP-READ-MODELS-BINDING-009        | A page whose figure, grid and chart are bound to read models arrives with their answers: none of the three sends a request of its own, each answer is read once, in the page or, when the server had not finished it in time, in a batch after load, and each answer the page carries is what the reader's own read of the model answers | ✅     |
| APP-READ-MODELS-BINDING-010        | When a read model refuses a param taken from the page path, the page still answers and draws the rest, and the grid says it could not load and offers no Retry                                                                                                                                                                           | ✅     |
| APP-READ-MODELS-BINDING-011        | A component bound to a read model reads again after a write to a table the read model reads, and sends no read of it after a write to any other table                                                                                                                                                                                    | ⏳     |
| APP-READ-MODELS-BINDING-012        | The footer of a grid bound to a read model sums the whole answer when the grid holds it all, and shows no figure when the grid holds one page of several                                                                                                                                                                                 | ✅     |
| APP-READ-MODELS-BINDING-013        | After a write to a table its read model reads, the rows the server drew from that read model show the new answer without the document loading again                                                                                                                                                                                      | ✅     |
| APP-READ-MODELS-BINDING-014        | A list, a board and a gallery bound to a read model each draw its rows; the list's rows are in the page's HTML, and the list sends no read when it starts                                                                                                                                                                                | ✅     |
| APP-READ-MODELS-BINDING-REGRESSION | A page drawn from read models shows each reader her own answer, and nothing on it writes                                                                                                                                                                                                                                                 | ✅     |

### Not in this story

- **What a read model answers** and its permissions: [Query read models](query-read-models.md) and [Code read models](code-read-models.md).
- **A calendar or a timeline bound to a read model** has no criterion of its own here: each reads when it mounts, by the read it sends over a table (DEC-1679 amendment A4 point 5).
- **A gallery that arrives with its answer.** A gallery reads when it mounts, over a table too (amendment A4 point 1).
- **Deprecating `dataSource.system`.** Not scheduled (DEC-1680).

### Implementation References

- **Decisions**: DEC-1679 (binding, point 9; amendments A3 and A4), DEC-1680 (the hint; amendment A1: what the templates move).
- **Schema**: `src/domain/models/app/pages/components/read-model-source.ts`, added to the data source unions of the table, list, chart, KPI and the shared data-bound fields.
- **Runner**: the page data plan reads a bound read model as the reader, beside the page's other reads; the browser reads it again through `GET /api/read-models/:name`.
- **Inspiration**: Airtable interface pages over a source, Retool components bound to a named query.
- **E2E Spec**: `specs/pages/data-loading/read-models/read-model-bindings.spec.ts`
