# Derived Indexes

> The engine indexes each table from how the app reads it: its views, the data sources bound to it, its row rules and its retention field. A table declares no index.

Use when the person asks: "add an index to make this list faster", "the orders page is slow", "which indexes does my app have", "my report tool's query on orders is slow".

## Operation

No operation ships for this yet: edit the config below. Describe the read as a view; the engine indexes it.

## Config

```yaml
tables:
  - name: orders
    fields:
      - { id: 1, name: status, type: single-select, options: [open, shipped] }
      - { id: 2, name: placed_at, type: datetime }
    views:
      - id: open_orders # one index, over status then placed_at: sovrium_orders_status_placed_at
        name: Open orders
        filters: { and: [{ field: status, operator: equals, value: open }] }
        sorts: [{ field: placed_at, direction: desc }]
```

## Constraints on which index a read gets

- At every start the engine reads the table's views, the data sources bound to it, its row rules and its retention field, and gives each read one index, named `sovrium_<table>_<fields>`.
- A read only an outside client makes, an API caller or a report, is indexed the same way once you describe it as a view.
- An index leads with the fields a read compares for equality, then the field it groups or sorts by, or else the field it compares by range.
- A name longer than 63 bytes is cut and ends with eight hexadecimal characters. A name a table of your app already has ends with them too, such as `sovrium_orders_status_3f9a1c07`.
- A read another index already serves gets none. A table keeps at most eight; `sovrium advise` lists the reads left over.
- An index already in the database over exactly the fields a read needs, in the same order, serves it as it is.
- A long or rich text, a JSON, array, multi-select, attachment or geolocation field, and a translatable field, get no derived index.

## Constraints on keeping and building

- The engine drops one of its own indexes when no read needs it, and never touches an index it did not create.
- An index an earlier version made from `indexed` or `indexes` is kept on upgrade. `sovrium advise --database` names the ones a derived index now covers.
- On PostgreSQL the indexes are built after the server starts answering, without blocking writes. A read runs without its index until the index exists. One that fails to build is logged, and the next start tries again.
- Several servers of one deployment can start together: each builds an index only if no other server is building it, and comes back to it once that build has ended; `sovrium migrate` repairs an index a stopped build left unusable.

## Prove it live

`sovrium advise app.yaml` lists no read left over for `orders`, and the database holds an index named `sovrium_orders_status_placed_at`.
