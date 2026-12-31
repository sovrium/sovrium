# Flags: Design System

> The flags of `sovrium design-system`: formats, page boards drawn from seed data, one account's view, states and prototypes. Reading a drawing back is in **Flags: Design System Import**.

Use when the person asks: "draw my pages for Figma", "show the pages with my sample data", "draw the page as a viewer sees it".

## Operation

No operation ships for this: the person's AI runs, in the project folder:

```console
$ sovrium design-system app.yaml --format bundle --pages --seed seed --as ines@crm.example --output design/
```

## Exporting

- `--format <name>` (`design-system`, `docs`, `changelog`): `md` (default) or `json`; `docs` also takes `llms`, `design-system` also `bundle`. An unknown one is refused by name.
- `--mode <mode>`: with `--format json` only, `light` (default) or `dark`.
- `--pages`: with `--format bundle` only, add the app's pages to the bundle, each drawn and mapped node by node.
- `--page <name>`: with `--pages`, export only this page. Repeatable; a name the config does not hold is refused.
- `--seed <dir>`: with `--pages`, draw the pages from the seed files in this folder (the files `sovrium seed` reads, plus `auth/<list>.yaml` and `system/<name>.yaml`) instead of the synthetic sample. Files only, never a database; a secret is drawn as `••••••••`. A folder that does not exist is refused.
- `--records <n>`: with `--seed`, how many boards a routed record page gets, one per seeded record, each at the address the router serves it. Defaults to 5.
- `--now <instant>`: the instant relative dates and times are drawn against, as an RFC 3339 time (`2026-10-22T12:00:00Z`); its day is the day seeded `{{today…}}` dates resolve against.

## Drawing as one account, and states

- `--as <email>`: with `--seed`, draw every page as the seeded account holding that address. Its name fills `$currentUser`, its role picks the role branches and pages, and its row and field rules apply to every board, the Prototype board included. A `Note:` line names each record page's left-out records and each page closed to it. A page that answers it no page is skipped too, unless `--page` names it. Refused without `--seed`, for an address no seeded account holds, and beside a `--state <page>:role=<role>` board.
- `--state <page>:<key>=<value>`: with `--pages`, draw one more board of the page at that state, such as `tab=history`, `theme=dark`, `width=390`, `role=admin` or `role=*`, `data=empty`, `data=loading`, `page=404`, `form.<name>=refused` or `session=expired`. Repeatable; a page or state the config does not have is refused by name.
- `--prototype[=app]`: with `--pages`, make the Claude Design boards clickable in Play. `--prototype=app`, or `--prototype app`, also writes one Prototype board whose changes carry across pages. Another value is refused. The other design tools ignore it.

## Prove it live

The `--output` folder holds one board per page, plus one per `--state` and per seeded record.
