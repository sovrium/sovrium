# Upgrade notes for earlier releases

> What changed between older Sovrium releases, for an app that moves across several versions at once.

To skip versions, follow **Upgrade and roll back a Sovrium app** once, with the newest version. Then read each release below between yours and the target, newest first.

```bash
sovrium changelog --since 0.44.0   # every breaking change since the version you run
sovrium validate app.yaml          # with the new version: names each refused key and its fix
```

Only the latest release receives fixes. Each section keeps what `sovrium validate` and the changelog do not tell you: a default to set before the first start, a step that rewrites data once, and what a client must change.

## Upgrading from 0.46 to 0.47

Signatures are now written by the server. From 0.46.0 or 0.46.1, read the 0.46.2 notes inside this section too.

:::details What to change for 0.47

- An API client can no longer write a `signature` field. Post to `POST /api/tables/{table}/records/{id}/signatures/{field}` instead.
- `SIGNATURE_OTP_SECRET` is required once a signing flow declares `verify`. Without it the server refuses to start.
- A `signature` field naming a bucket the app does not declare is refused (since 0.46.2). Declare the bucket, or omit `bucket`.
- A batch update, an upsert or an import that changes a stored signature is refused (since 0.46.2).

:::

## Upgrading from 0.45 to 0.46

Five defaults close, and the first start rewrites some data. Decide each before that start.

:::details Keys 0.46 removes

| Removed                                                             | Replace with                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `conditions` on a `single-select` field                             | A `lock` rule on the table: `rules: [{ name: order-frozen-once-completed, kind: lock, when: { field: status, operator: eq, value: completed } }]`. Up to 0.45, `conditions: [{ when: completed, then: { readOnly: true } }]` locked the record on some of the ways it is written only; the lock applies on every one of them. `sovrium validate` and `sovrium start` now refuse `conditions` |
| `visibility.record` on a component of a page routed by `contentDir` | Nothing replaces it: remove the gate, or use `visibility.when`, `visibility.roles` or `visibility.condition`. An article hands a component no record, so the gate never fired and the component drew for every reader. A gate inside a row template on that page stays valid.                                                                                                                |

:::

:::details Defaults to set before the first start

- **Sign-up is closed** unless `auth.allowSignUp: true`.
- **A password account must verify its address** when the app also has a federated sign-in, unless `requireEmailVerification: false`.
- **An app with no `auth` block serves only tables opened with `all`.** Declare `permissions: { read: all }` and the other operations on each table the pages need.
- **A public bucket takes uploads from administrators only** unless it declares `permissions: { upload: authenticated }`.
- **Analytics keeps audience fields only, and the first start rewrites stored events for good.** Write `analytics: { profile: full }` before that start to keep them.
- **Run history is kept 90 days.** Set `SOVRIUM_AUTOMATION_RUN_RETENTION_DAYS=36500` to keep it.

:::

:::details Server settings you may need

- `SMTP_ALLOW_PLAINTEXT=1` for a mail relay that does not offer STARTTLS.
- `API_BODY_LIMIT_BYTES` for JSON bodies over 1 MB.
- `BASE_URL` or `TRUSTED_PROXY_HOPS` for a local server behind a proxy.
- `SOVRIUM_CORS_ORIGINS` for a front-end on another origin that sends the session cookie.
- `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1` for an integration on your own network reached by name.
- `AI_CHAT_RATE_LIMIT=0` and `AI_CHAT_MAX_MESSAGE_LENGTH=0` to lift the chat caps on a hosted model.

:::

:::details Other changes to act on

- Each account keeps its oldest membership; duplicates are deleted at first boot.
- A password reset revokes the account's API keys, and a new key expires after a year. Re-mint the keys your jobs use.
- An agent asks before it writes records in a chat. Declare `approval: { mode: none }` to keep the old behaviour.
- A `code` step sees only the variables the config declares in `env`.
- A webhook with no `auth` takes 120 calls a minute per address. Declare `rateLimit` for more.
- A connection an `http` or `webhook/send` step names must declare `baseUrl`, and a SCIM token needs 32 characters.
- `sovrium dev` on `DATABASE_URL` needs `--external-database` and `SOVRIUM_DEV_PASSWORD`.

:::

## Upgrading from 0.44 to 0.45

Many-to-many fields that point at the same table get a link table each.

:::details What to check after the first start

- Each such field now holds every link the fields shared. Review the links the start reports, and remove those that do not belong.
- A SQL view reading the shared link table finds nothing. Point it at `<table>_<related>_<field>`.
- Name pairs with `reciprocalField` where two tables carry several many-to-many fields.
- On SQLite, a formula calling `date_add`, `string_to_array` or `array_to_string` stops the start, which `validate` does not catch. Start the new version against a copy first.

:::

## Upgrading from 0.43 to 0.44

A form field hides with `visibleWhen`, and the development variables are renamed.

:::details Keys 0.44 removes

| Removed                         | Replace with                                                                                                                                                                                                                  |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `forms[].fields[].disabledWhen` | `forms[].fields[].visibleWhen`, which takes the same condition: a field it hides is neither validated nor sent. 0.43 warned that the key had no effect on a hosted form; `sovrium validate` and `sovrium start` now refuse it |

:::

:::details Variables to rename

- `SOVRIUM_DEMO_*` are no longer read. Rename each to `SOVRIUM_DEV_*`, and `SOVRIUM_DEMO_NOTICE` to `SOVRIUM_DEV_MODE`.

:::

## Upgrading from 0.40 to 0.41

`design.codeBlock` is refused.

:::details Keys 0.41 removes

| Removed                                               | Replace with                                                                                                                                                                                                                        |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `design.codeBlock` (with its `theme` and `darkTheme`) | Nothing: delete the key, which 0.40 already ignored. `sovrium validate` and `sovrium start` now refuse it. Code blocks use shadcn/ui's default colours, `github-light` in the light colour scheme and `github-dark` in the dark one |

:::

## Upgrading from 0.39 to 0.40

An attachment field must name a declared bucket.

:::details What to change for 0.40

- An attachment field must name a bucket under `buckets` (or `system`, or `avatars`). The app does not start otherwise.
- A server whose database is down waits and answers `503`. A probe that waits for `200` should accept `503` too.
- A record write naming an undeclared option answers `422` where it answered `400`.

:::

## Upgrading from 0.38 to 0.39

A data component no longer draws its own search, filters or export: compose them on the page.

:::details Keys 0.39 removes

| Removed                                                                                                                                                | Replace with                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `toolbar` on a `table` (with its `search`, `filters`, `sort`, `facets`, `export` and `refresh`)                                                        | The library block `block/data-table-toolbar` above the grid, with `dataSource.bindTo` and `sharedFilter: {}` on the grid; a grid needs no refresh button: it follows its table for a signed-in reader |
| `search` on a `table`, `kanban`, `gallery`, `carousel`, `list`, `event-calendar`, `timeline`, `chart`, `kpi`, `form`, `container`, `graph` or `matrix` | A `search-input` with `publishes: { bindTo, param: q }` on the page, or the library block `block/data-table-toolbar`; the component listens with `dataSource.bindTo` and `sharedFilter: {}`           |
| `scope: subscribers` on a `search-input`                                                                                                               | `publishes: { bindTo: <channel>, param: q }` on the box instead of `scope`, with `dataSource.bindTo: <channel>` and `sharedFilter: {}` on the data components                                         |
| `dataSource.targetId`                                                                                                                                  | The `publishes` of the control that narrows the component, `{ bindTo, field, operator }`, with `dataSource.bindTo` and `sharedFilter: {}` on the component                                            |
| `action: { type: filter, targetDataSource }` on a page component                                                                                       | The `publishes` of the control that narrows the component, `{ bindTo, field, operator }`, with `dataSource.bindTo` and `sharedFilter: {}` on the component                                            |

:::

:::details What to change for 0.39

- Creates, updates and deletes share a budget of 120 writes per window. Raise `RATE_LIMIT_WRITES` or use the batch endpoints.
- A `user` field with `allowMultiple` becomes a list at first start. A client reads and writes an array.
- A stylesheet built by 0.38 is ignored. Run `sovrium build` with the new version.
- The console's pages moved to new addresses, and the old ones redirect. `/_admin/design-system/ui-kit` answers `404`: `sovrium docs components` prints that catalogue.
- An invitation sent from the console starts on the `viewer` role.

:::

## Upgrading from 0.37 to 0.38

0.38 takes the names shadcn/ui gives its components, keys and colour variables.

:::details Keys 0.38 renames

| Removed                                                                       | Replace with                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type: divider`                                                               | `type: separator`                                                                                                                                                                                                                  |
| `type: empty-state`                                                           | `type: empty`                                                                                                                                                                                                                      |
| `type: list-item`                                                             | `type: item`                                                                                                                                                                                                                       |
| `type: split-pane`                                                            | `type: resizable`                                                                                                                                                                                                                  |
| `type: command-palette`                                                       | `type: command`                                                                                                                                                                                                                    |
| `type: drawer`                                                                | `type: sheet`, when it carries `drawerSide`, `drawerSize` or another side-panel key; every key carries over. A bare `type: drawer` is now the panel that rises from the bottom edge                                                |
| `type: calendar`                                                              | `type: event-calendar`, when it carries `dataSource`, `dateField` or another event-view key; every key carries over. A bare `type: calendar` is now a month of days to pick a date from                                            |
| `design.components.<one of the seven names above>`                            | `design.components.<its new name>`, for example `design.components.separator`; `command-palette` never took an entry, and `design.components.drawer` and `design.components.calendar` now style the new bottom drawer and day grid |
| `action: openDrawer`                                                          | `action: openSheet`                                                                                                                                                                                                                |
| `native: true` on a `select`                                                  | `type: native-select`                                                                                                                                                                                                              |
| `searchable`, `searchPlaceholder` or `allowCustomValue` on a `select`         | `type: combobox`, which keeps `searchPlaceholder` and `allowCustomValue`                                                                                                                                                           |
| `inputType: one-time-code` on an `input`                                      | `type: input-otp`                                                                                                                                                                                                                  |
| `layout: carousel` on a `gallery`                                             | `type: carousel`                                                                                                                                                                                                                   |
| `variant: bubble` on a `card`                                                 | `type: bubble`                                                                                                                                                                                                                     |
| `side` on a `card` (`left` or `right`)                                        | `align` on a `bubble` (`start` or `end`)                                                                                                                                                                                           |
| `size: md` on a `button`, `toggle`, `toggle-group`, `progress` or `avatar`    | `size: default`                                                                                                                                                                                                                    |
| `accentBudget` on a `design.zones[]` entry                                    | Nothing: delete the key. A zone is `pattern`, `zone` and `voice`                                                                                                                                                                   |
| `text-foreground-muted`                                                       | `text-muted-foreground`                                                                                                                                                                                                            |
| `bg-background-raised`                                                        | `bg-card`                                                                                                                                                                                                                          |
| `bg-background-subtle`                                                        | `bg-muted`                                                                                                                                                                                                                         |
| `bg-background-overlay`                                                       | `bg-popover`                                                                                                                                                                                                                       |
| `ring-focus-ring` and `border-focus-ring`                                     | `ring-ring` and `border-ring`                                                                                                                                                                                                      |
| `text-primary-fg`                                                             | `text-primary-foreground`                                                                                                                                                                                                          |
| `bg-error-solid`                                                              | `bg-destructive`                                                                                                                                                                                                                   |
| `design.colorScheme` left out, on an app meant to stay light                  | `design.colorScheme: light`                                                                                                                                                                                                        |
| `design.codeBlock` left out, on an app that wants dark code blocks everywhere | Nothing: code blocks follow the scheme (`design.codeBlock` was ignored from 0.40, refused from 0.41)                                                                                                                               |

:::

:::details Colour variables 0.38 removes

| Removed                          | Replace with               |
| -------------------------------- | -------------------------- |
| `--sv-bg`                        | `--background`             |
| `--sv-fg`                        | `--foreground`             |
| `--sv-bg-raised`                 | `--card`                   |
| `--sv-bg-overlay`                | `--popover`                |
| `--sv-primary`                   | `--primary`                |
| `--sv-primary-fg`                | `--primary-foreground`     |
| `--sv-bg-subtle`                 | `--muted`                  |
| `--sv-fg-muted`                  | `--muted-foreground`       |
| `--sv-error-solid`               | `--destructive`            |
| `--sv-border`                    | `--border`                 |
| `--sv-focus-ring`                | `--ring`                   |
| `--sv-chart-1` to `--sv-chart-5` | `--chart-1` to `--chart-5` |

:::

:::details What `validate` cannot catch

- Old utility classes such as `text-foreground-muted` or `bg-background-raised` are not refused. They draw nothing: search and replace them with the names in the table.
- An app with no `design.colorScheme` follows the visitor's scheme. Declare `colorScheme: light` to stay light.
- A record write answers before its automations finish. A client reading their effect polls the run history.
- An `ai` step's error fails the step. Add `continueOnError: true` to carry on.

:::

## Upgrading from 0.35 to 0.36

`unique` is enforced on existing tables.

:::details Before you restart

- A field becoming `unique` over duplicated rows stops the start. Run `sovrium migrate --dry-run` with 0.36 first, and clean the duplicates it names.

:::

## Upgrading from 0.33 to 0.35

Automation steps fail where they used to pass.

:::details What to change

- An invalid `BROWSER_*` variable stops the start, even with the browser off (0.35).
- A `flow/stop` with no `status` ends the run failed (0.34.3).
- A step named `loop` or `loops` is refused (0.34).

:::

## Upgrading from 0.32 to 0.33

Two file operators move to the `document` family, and long waits move to a `cron` trigger.

:::details Keys 0.33 removes

| Removed             | Replace with                                                                                                                                                 |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `file/generatePdf`  | `document/generatePdf`: `template: { inline }` (or `{ asset }`, `{ key, bucket }`) and `data`, written with `output: { filename, bucket?, key?, attachTo? }` |
| `file/generateXlsx` | `document/generateXlsx`, with the same `data`, `sheets`, `columns` and `sheetName`, written with `output: { filename, key?, bucket?, attachTo? }`            |

| Removed                                          | Replace with                                             |
| ------------------------------------------------ | -------------------------------------------------------- |
| `delay/wait` with a `duration` over 90 days      | Use a `cron` trigger that reads the records that are due |
| `delay/webhook` with a `timeout` over 90 days    | Use a `cron` trigger that reads the records that are due |
| `delay/queue` with an `interval` over one minute | Use a `cron` trigger that reads the records that are due |

:::

## Upgrading from 0.30 to 0.32

Views belong to the table, and the page `form` no longer creates records.

:::details Keys 0.31 removes

| Removed                                                               | Replace with                                                                                                    |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| `views` on a `table` (the grid / board / calendar / gallery switcher) | A `kanban`, `calendar` or `gallery` component beside the grid, each with its own `dataSource`                   |
| `viewLabels` on a `table`                                             | Nothing: there is no switcher to label; give each component its own heading                                     |
| `kanbanGroupBy` on a `table`                                          | `kanbanGroupBy` on a `kanban` component bound to the same table or view                                         |
| `dateField` on a `table`                                              | `dateField` on a `calendar` component bound to the same table or view                                           |
| `groupBy` on a `table`                                                | `groupBy` on one of the table's `views[]` (it now takes `thenBy` and `collapsed`), bound with `dataSource.view` |
| `toolbar.viewSwitcher`                                                | Separate `kanban`, `calendar` or `gallery` components                                                           |
| `toolbar.views` (the saved-views menu)                                | One of the table's `views[]`, bound with `dataSource.view`                                                      |
| `toolbar.columnToggle`                                                | The grid's `columns`, or the `fields` of the view it binds                                                      |
| `toolbar.density`                                                     | The grid's `rowHeight`                                                                                          |
| `toolbar.groupBy` (the runtime group-by picker)                       | `groupBy` on one of the table's `views[]`                                                                       |

| Removed from the page `form`                                             | Replace with                                                                                       |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `action: { type: crud, operation: create }` on a `form`                  | A `forms[]` entry with `submitTo.table`, placed with `formRef`                                     |
| `onSuccess.type: reset` and `onSuccess.type: successPage` of that create | `forms[].onSuccess` with `type: reset` or `type: successPage`                                      |
| `wizard`                                                                 | `forms[].layout: multi-step` with `steps[]`                                                        |
| `fieldGroups`                                                            | `forms[].fieldGroups`                                                                              |
| `fields[].visibleWhen`, `fields[].requiredWhen`, `fields[].disabledWhen` | The same keys on `forms[].fields[]` (`disabledWhen` is refused there from 0.44: use `visibleWhen`) |
| `fields[].accept`, `fields[].dropZone`, `fields[].maxFiles`              | An attachment field of a `forms[]` entry, with the same keys                                       |
| `inlinePrefill` on a form declared in place (one without `formRef`)      | `inlinePrefill` on the `form` component that places the `forms[]` entry with `formRef`             |

:::

:::details What to change

- Readers' saved views are deleted at the first start of 0.31. Export them first if you need them.
- An `email/send` step takes one address per value and shows its `body` as text. Insert rich text with `{{{safeHtml value}}}` (0.32).

:::

## Upgrading from 0.29 to 0.30

Every page and API answer follows the table's permissions.

:::details What to change

- A public page shows signed-out visitors no rows of a table whose `read` is not `all`.
- Signed URLs issued before the upgrade stop working. Sign them again.

:::

## Related reading

- **Upgrade and roll back a Sovrium app**: the procedure, and the notes for the latest release.
- **Release Notes**: every release's changes, from the binary.
