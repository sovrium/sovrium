# How a Component's Data Arrives

> What a reader sees first on a page of tables, counts and charts: rows drawn with the page, controls that work once their code loads, and the limits past which a component reads on its own.

Use when the person asks: "why can't I sort the table right after the page opens", "the page should show the invoices straight away", "why does the chart at the bottom load later", "does my automation run every time the page opens".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: invoices
    fields:
      - { id: 1, name: number, type: single-line-text }
      - { id: 2, name: amount, type: currency, currency: EUR }
pages:
  - name: invoices
    path: /invoices
    components:
      - { type: kpi, dataSource: { table: invoices } } # drawn with the page
      - { type: table, dataSource: { table: invoices } } # rows drawn first, sorting once loaded
```

## Constraints

- Nothing is set for this: the engine decides when each component reads.
- A `kpi`, `table` or `list` bound directly to a table arrives with its first rows already drawn for the reader. Its sorting, paging and row actions work once its code has loaded.
- A `table`, `kpi`, `chart`, `kanban` or `list` over a table or one of its views starts from the answer the page carries and sends no read. It reads again when the reader filters, sorts, pages or searches, or when a change concerns it.
- A `table` over a system endpoint with `pagination` does the same from its first page, filtered as the page's address asks. It reads once it starts without numbered pages (`pagination`), with a `summary`, or beside a filter that opens on a value of its own.
- An answer over 64 KiB, failed, or not ready within five seconds is left out of the page, and its component reads it once it starts.
- A page plans at most 50 reads. The components past the fiftieth read theirs once they start.
- A system source that runs an automation runs it again when its component reads after load. Put an automation that writes or sends behind an action instead.
- A component far below the first screen loads its code when the reader scrolls near it. An `ai-chat` loads on the first focus or key press inside it.

## Prove it live

Open `/invoices` with the network panel open: the count and the first rows are in the page's HTML, and no records request is sent until you sort the table.
