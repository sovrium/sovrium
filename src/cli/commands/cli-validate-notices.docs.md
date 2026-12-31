# Validation Notices & Warnings

> The non-fatal messages `sovrium validate`, `start` and `build` print about a valid config: what each one means and what to change.

Use when the person asks: "what does this notice mean?", "the config is valid but it prints a warning", "do I need to fix field-id-implicit?".

## Operation

No operation ships for this yet: edit the config below. Then run `sovrium validate app.yaml` and check the notice is gone.

A notice or warning never fails a config: the exit code stays 0. Notices go to stderr, or into the `notices` array under `--json`. Warnings print one `Warning:` line on stderr.

## `field-id-implicit`

```console
$ sovrium validate app.yaml
Notice:

  field-id-implicit: table "contacts" — "full_name", "email" declare no id, so the id is the field's position in the list. Inserting a field above one of them shifts every id after it, and the migration diff reads that as a rename. Give each field an explicit id — keep the ones it has today, and give each new field a large number the file does not use.

Valid configuration: crm
```

The notice comes once per table. Write the ids down, keeping today's positions, and give each new field a large number the file does not use (`1734502817`), wherever you put them. The id is identity; the list order still orders the fields.

```yaml
tables:
  - name: contacts
    fields:
      - { id: 1, name: full_name, type: single-line-text }
      - { id: 2, name: email, type: email }
```

## `engine-key-unprefixed` and `engine-key-retired`

- Override the engine's own interface text under the `sovrium.` prefix: `languages.translations.en['sovrium.datatable.newRecord']`.
- Ten keys still work under their bare name, with `engine-key-unprefixed: languages.translations.en['datatable.newRecord'] overrides engine interface text under its bare name, which is deprecated — write it as 'sovrium.datatable.newRecord'.` Rename the key.
- `engine-key-retired` names an override of text the engine no longer draws, today `sovrium.filePreview.cannotShow`, `sovrium.dialog.label` and `sovrium.filterBar.apply`. Delete it.
- Both notices come once per config, and the server prints them once at start.

## A clickable card or item with controls and no title

A card or an item that leads somewhere and holds controls of its own (a button, a link, a field, a video, an embedded page, custom HTML) is linked by its title, so each control keeps its own click. Without a `title` a click outside its controls still opens it, but the keyboard cannot. `validate`, `start` and `build` print, exit code 0:

```console
Warning: pages[0].components[2]: the card on page "studio" leads somewhere and holds controls of its own, so it is linked by its title, and it has none: a click outside its controls opens it, but the keyboard cannot. Give it a title.
```

Give it a `title`.

## Prove it live

After the ids are written, `sovrium validate app.yaml` prints `Valid configuration: crm` with no `field-id-implicit` notice. The other notices are in **Data Access Notices**, the warnings in **Validation Warnings**.
