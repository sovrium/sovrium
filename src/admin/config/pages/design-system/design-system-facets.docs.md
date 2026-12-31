# Design System Facet Reads

> The narrow admin reads behind the design-system console's pages: tokens, guidance, coverage, exports, usage, brand, zones, the type ladder and the sample data.

Use when the person asks: "list our design tokens as rows", "what voice rules does the app follow", "which components are used and where", "how much of the design system have we declared".

## Operation

No operation ships for this yet: these are reads over HTTP with an admin session.

```bash
curl -H 'Cookie: <admin session>' 'http://localhost:3000/api/admin/design-system/tokens?group=color'
```

## Constraints

- Each is admin-only and answers `404` to anyone else. They read `design`, never an environment variable or record data.
- `GET /api/admin/design-system/tokens`: token rows; `?group=` restricts to one top-level DTCG group.
- `GET /api/admin/design-system/guidance`: the principles, voice and tone rules a writer follows.
- `GET /api/admin/design-system/coverage`: one row per layer, with its count, its label, and a short `summary` saying what the layer actually holds.
- `GET /api/admin/design-system/exports`: the available export documents, with their size and line metadata.
- `GET /api/admin/design-system/usage`: per-component usage, when and don't guidance, with usage counts.
- `GET /api/admin/design-system/brand`: the brand mark and its declared facts. A singleton, so it takes no query.
- `GET /api/admin/design-system/zones`: per-zone voice overrides.
- `GET /api/admin/design-system/type-ladder`: the platform type ladder, as rows.
- `GET /api/admin/design-system/specimen-rows`: the fixture rows the catalog's data specimens are drawn from.
- `GET /api/admin/design-system/specimen-graph`: the same fixture as nodes and edges (people, teams, projects), for the graph and matrix specimens.
- The whole design system in one file or one folder: **The Portable Bundle**.

## Prove it live

The tokens read above answers one row per colour token, and the swatches on `/_admin/design-system/foundations` show the same values.
