# Upgrade to 0.51: page files, AI edits, filters and deletion

> What Sovrium 0.51 does differently with the same config: page files, hidden folders, filters on fields holding several values, permanent deletes.

Use when the person asks: "since 0.51 my HTML block is empty", "my AI says not-allowed-here", "my public view shows more records since the update".

## Operation

No operation ships for this yet: run the check, then move each file it names.

```bash
sovrium validate app.yaml   # names each page file that is missing or outside the app
```

## Upgrading from 0.50 to 0.51: page files

- An `htmlSrc` is now read from the folder that holds the config, no longer from the one the server started in. If the two differ, write the path from the config's folder.
- A page file, folder or article behind a link that leads outside the app now counts as missing. Copy it into the app.
- A page whose content comes from a hidden file or folder (a name starting with a dot), or from the data directory, draws as missing. `sovrium validate` names it when its path is written in full. Move it to an ordinary folder.
- An `htmlSrc` filled by a value, such as `widgets/$param.widget`, naming a file that does not end in `.html` or `.htm` draws as missing. Rename it, or write its path in full.
- With `slugFrom: filename`, an article's address holds its file name only, so `/docs/guides/setup` answers `404`. For a content directory with subfolders and a page path ending in `:path*`, write `slugFrom: filepath`: the page addresses stay the same.

## Upgrading from 0.50 to 0.51: AI edits of the config

- Config parts in a hidden folder (its name starts with a dot) still start and validate, but the AI config tools refuse them. Move them to an ordinary folder.
- Those tools no longer add or change an asset in a hidden folder or the data directory. A config written by hand is unchanged.

## Upgrading from 0.50 to 0.51: fields holding several values

On a multi-select, a `user` field holding several people or a many-to-many link, filters and row rules now compare each value held:

- `equals`, `eq` and `in` match a record holding the value. On SQLite they matched nothing, so a view or rule can start showing records.
- `notEquals`, `neq` and `notIn` now leave out the records holding the value and those with no value. On a many-to-many link, a filter a reader sends or a page applies still keeps the records with no link, and so does a record step, which now reads the links.
- On SQLite, a multi-select or people field named `type`, `value`, `key`, `parent` or `path` now filters on its own values, and a single-select changed to a multi-select is filtered by the value it kept. Stored views on such a field are rebuilt at the first start.
- A collection page filtered with `neq` on a multi-select answers `404` for the records left out, and the sitemap leaves them out. Filtered on a many-to-many link, it opens for the records its list shows.
- An automation started by a record entering a view may start for different records.
- An `update`, `upsert` or `delete` step now fails, and touches no record, when one condition has nothing to leave out, even beside valid ones: `notIn` with an empty list or value, or a blank `notEquals` on an id, a link, a number, a date or another field that never holds blank text.
- An update that would leave a record outside its `write` rule answers `404`.
- A WebSocket on a table whose read rule uses `contains` on a list, or follows a relationship, may close with `4001` when the matching rows change (within 30 seconds). Reconnect at once.

Before you upgrade, check that the records shown by your public views and row rules on such fields are meant for their readers.

## Upgrading from 0.50 to 0.51: deleting for good

- Deleting a record for good now also deletes its comments and their files, as does erasing an account for the records it deletes. A record in the trash keeps them.

## Prove it live

`sovrium validate app.yaml` run with 0.51 names no page file, and a view with `equals` on a multi-select lists the records holding that option.
