# Drawing Real Screens

> Export pages drawn from your seed data, as one account sees them, in chosen states, and as a clickable Claude Design prototype.

Use when the person asks: "show the designer real data, not samples", "draw the pages as a manager sees them", "make the mockups clickable", "export what Ada sees on her dashboard".

## Operation

No operation ships for this: run the command below from the project folder.

## Config

```bash
sovrium design-system app.yaml --format bundle --pages --seed seed --as ada@example.com --output design-system
sovrium design-system app.yaml --format bundle --pages --seed seed --records 3 --now 2026-03-01T09:00:00Z --output design-system
sovrium design-system app.yaml --format bundle --pages --prototype=app --output design-system
```

## Constraints

- Six flags draw the pages as people see them. None changes the default output.
- `--seed <dir>` draws from your seed files, as the first seeded account of each page's role. A record page is drawn per seeded record, at its routed address, a table from its first 300 rows. Secrets read `••••••••`.
- `--records <n>`: how many seeded records get a board each. It needs `--seed`.
- `--now <instant>` fixes the clock relative dates are drawn against. Refused: anything but an RFC 3339 instant, such as `2026-10-22T12:00:00Z`.
- `--as <email>`, with `--seed`, draws every page as that seeded account: its name, its role's pages and branches, and its row and field rules.
- `--state <page>:<key>=<value>` adds a board per state, such as a query value.
- `--prototype` makes Claude Design boards clickable. `--prototype=app` adds one Prototype board whose changes carry across pages.

## Constraints on `--as` and `--prototype`

- Under `--as`, a page closed to that account is skipped and named, and each board holds only the rows and fields it may read. A note per page says how many records it left out.
- Refused: `--state <page>:role=<role>` with `--as`, since it would draw another account.
- The Prototype board plays as the role its `role` Tweak names, in the language its `language` Tweak names. Links, tabs, menus, selects and forms play. Signing in opens that role's landing page.
- A button starting an automation shows its pending and success states without running anything.
- A page routed by a slug field, or drawn from a content folder, is skipped and named when it has nothing to draw at.
- A record page's address takes the field its route parameter names, when the table declares it, else the record's id. A record with no value there is left out and counted in the note.

## Prove it live

The first command exits 0, and `design-system/pages/` holds only the pages Ada may open, each showing her seeded rows.
