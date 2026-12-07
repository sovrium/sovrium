# Validation Notices & Warnings

> The non-fatal messages `sovrium validate`, `start` and `build` print about a valid config: what each one means and what to change.

A notice or warning never fails a config: the exit code stays 0. Notices go to stderr, or into the `notices` array under `--json`. Warnings print one `Warning:` line on stderr.

```console
$ sovrium validate app.yaml
Notice:

  field-id-implicit: table "contacts" — "full_name", "email" declare no id, so the id is the field's position in the list. Inserting a field above one of them shifts every id after it, and the migration diff reads that as a rename. Give each field an explicit id — keep the ones it has today, and give new fields the next unused number.

Valid configuration: crm
```

## `field-id-implicit`

A field with no `id` takes its position in the list as its id. Insert a field above it and every id after it shifts, so the migration reads renames nobody made. The notice comes once per table. Write the ids down, keeping today's positions, and give new fields the next unused number wherever you put them:

```yaml
tables:
  - name: contacts
    fields:
      - id: 1
        name: full_name
        type: single-line-text
      - id: 2
        name: email
        type: email
```

The id is identity; the list order still orders the fields.

## `engine-key-unprefixed` and `engine-key-retired`

Override the engine's own interface text under the `sovrium.` prefix: `languages.translations.en['sovrium.datatable.newRecord']`. Ten keys still work under their bare name, with this notice:

```console
$ sovrium validate app.yaml
Notice:

  engine-key-unprefixed: languages.translations.en['datatable.newRecord'] overrides engine interface text under its bare name, which is deprecated — write it as 'sovrium.datatable.newRecord'. The bare name still works for the ten keys that accepted it before the prefix.

Valid configuration: crm
```

`engine-key-retired` names an override of text the engine no longer draws, today `sovrium.filePreview.cannotShow` and `sovrium.dialog.label`. Delete it. Both notices come once per config, and the server prints them once at start.

## Other notices

`sovrium validate` prints these:

- **A superseded design key.** Use the key the notice names.
- **A lookup a role cannot read through**: `Lookup "occupant_address" on table "desks" copies "home_address" of table "staff", which role "viewer" may not read: it reads empty for that role.` Grant that role the related table and field, or accept the empty value.
- **A formula reading the clock**: `Formula "state" on table "tasks" reads the clock (CURRENT_DATE): its value is computed when the row is saved and does not change until the row is saved again.` It applies to a formula reading `CURRENT_DATE` or `CURRENT_TIMESTAMP` and no lookup, rollup or count.
- **A formula whose own read grant its inputs narrow**: `Formula "availability" on table "workshops" has a read grant of its own, but it reads "registrations_count", built from table "registrations", which visitors and roles "member", "viewer" may not read: it is left out for them.`
- **A rollup or count reading past a row-level read rule**: `Rollup "hours_total" on table "projects" reads every record of table "tasks" it links to, including the records the row-level read rule of "tasks" hides from a reader: everyone who may read "hours_total" reads the value over all of them.`

Admin-equivalent roles are never named. On a table with no `permissions.fields`, the defaults already hide most fields from `viewer`, so no lookup notice names it.

:::details Warnings, and the one that refuses

`Warning:` lines on stderr, with the exit code unchanged:

- **A deprecated key**, from `validate`, `start` and `build`, with its path, the release that will refuse it, and what to write.
- **A bare attachment token in a files address** (`/files/$record.<attachment>`): write `$record.<attachment>.key`.
- **A `navigation-menu` with a third level** (`pages[0].components[0].navItems[0].children[0].children`). The menu holds two levels; the third is not drawn.
- **A `markdown.file` that does not exist**, or a `contentDir` whose `directory` does not exist (`pages[1].contentDir.directory content/notes/fr does not exist`), from `validate` and `bundle`. An empty directory is not warned about. Under `--json` the line still goes to stderr.
- **Muted text under 4.5:1 on its background**, per scheme, naming the colour, the ratio and which way to move it. A scheme declaring neither `background` nor `muted-foreground` is not measured.
- **Sign-in on and no page at the sign-in path** (`auth.loginPage`, `/login` unless set), from `validate` and `start`, naming the path. The app still works: the engine serves its own sign-in page there. To brand it, declare a page at that path, or set `auth.loginPage` to the page that signs in.
- **A session-authenticated webhook answering `Cache-Control: public` or `s-maxage`**, from `validate` and `start`. A shared cache could serve one person's answer to the next caller: declare `private`.
- **A filled value where HTML is read as code**, from `validate` and `start`: inside a `<script>` or `<style>`, a `style` or `on…` attribute, an `srcdoc`, a tag or attribute name, or an SVG animation value. The value is written empty there, and the release that will refuse it is named. Put the value in a data attribute (`data-step="$param.step"`) and read it from your script or style.

**`$currentUser` in a spelling the engine does not resolve** (`$currentUser.name`, a space, another letter case), in a row rule, view filter, page data-source filter or form choice filter, is refused by `sovrium validate` with exit 1. `start` and `build` warn and start with the value matching no row. In the `filters` of a `count`, `rollup` or `lookup`, or a choice filter of a form without `access.require`, any `$currentUser` is refused by `start` too.

:::
