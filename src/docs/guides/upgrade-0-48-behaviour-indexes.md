# Upgrade to 0.48: activity trail, index and grid behaviour

> What Sovrium 0.48 changes in the activity trail, the indexes it builds and drops, the first PostgreSQL start, unique rules and saved grid arrangements, without any config change.

Use when the person asks: "since 0.48 my activity log only shows changed fields", "the first start on Postgres is slow", "what are these sovrium_ indexes?", "my grid columns stay where I left them".

## Operation

No operation ships for this yet: these changes need no config. Check the indexes an earlier version built:

```bash
sovrium advise --database   # names each older index a derived one covers as superseded-index
```

## Upgrading from 0.47 to 0.48: activity trail

- Every table keeps an activity trail, a table that declared `activityLog: false` included. An update's activity entry holds only the fields it changed, and a save that changes nothing writes no entry. A client that compared `before` with `after` reads the change directly.

## Upgrading from 0.47 to 0.48: indexes

- The engine builds a `sovrium_…` index for each way a view, a data source, a row rule or the retention sweep reads a table, at most eight a table, and drops its own when no read needs them. Upgrading drops nothing: `sovrium advise --database` names each older index a derived one covers as `superseded-index`.
- On PostgreSQL the first start of 0.48 answers before those indexes are built: they are built in the background, and a large table answers more slowly until they exist. A stop during a build is safe; the next start finishes it.
- A long-text, array, JSON, multi-select, attachment or geolocation field gets no index of its own in a new database. A long text searched by its words keeps its word index through `fullTextSearch`.
- A unique rule moved from `indexes` with its `name` keeps its index. A unique index that counted trashed records is rebuilt once to count live records only.

## Upgrading from 0.47 to 0.48: grids

- A signed-in reader's grid arrangement (shown columns, their order and widths, row height, grouping, header sort, page size) is kept for her, per page and per grid, where it lasted for the visit. Filters and the search term are not kept.

## Prove it live

`sovrium advise --database` lists no `superseded-index` once the older indexes it named are dropped.
