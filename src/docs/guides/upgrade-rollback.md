# Upgrade and roll back a Sovrium app

> Move a Sovrium app to a new version safely: back up first, let the boot-time migration run, and roll back by restoring the backup with the prior binary.

Back up, install the new version, check your config with it, then restart. Migrations only go forward, so the backup is how you roll back.

```bash
sovrium backup app.yaml --output /backups/pre-upgrade.tar.gz
sovrium update                    # or: docker pull ghcr.io/sovrium/sovrium:latest
sovrium validate app.yaml         # the new version's verdict; the old server still serves
sovrium changelog --since 0.47.1  # the version you run now
sovrium stop && sovrium start app.yaml
```

## Upgrade

1. **Back up.** `sovrium backup` writes one archive holding the database, the encryption key, the config and the uploads. The app keeps serving while it runs.
2. **Install the new version** with `sovrium update`, or pull the new image.
3. **Validate with the new version**, before you stop the old server. A refusal names the place in the config and, in most cases, what to write instead. Fix it and validate again.
4. **Read what changed.** `sovrium changelog --since <your version>` lists every breaking change since the version you run. Then read the notes below for the version you move to.
5. **Restart.** The migration runs at boot, inside a transaction, before the app serves traffic.

If the migration fails, the transaction rolls back and the server refuses to start. You are never left half-migrated: fix the cause, or roll back.

:::details What to expect after the restart

- **An invalid environment variable stops the start.** `validate` does not read the environment, so the server names the variable when it starts.
- **Browsers pick up the new version on their own.** Nobody needs a hard refresh, and there is no cache to purge. A page left open across the upgrade reloads itself once.
- **A pre-compiled stylesheet from the previous version is ignored.** The server prints one warning and compiles the stylesheet at each start. Run `sovrium build` with the new version to get the fast start back.

:::

## Roll back

Migrations do not reverse, so a rollback restores the pre-upgrade backup with the version you upgraded from. `restore` checks the backup's checksums before it replaces anything.

```bash
sovrium stop
curl -fsSL https://sovrium.com/install | sh -s -- --version 0.47.1   # the version you upgraded from
sovrium restore /backups/pre-upgrade.tar.gz --force
sovrium start app.yaml
```

Writes made since the upgrade are lost. For no downtime, run the new version as a second instance behind your proxy, check it, then switch traffic, keeping the old instance until you are sure. On PostgreSQL both must run 0.48 or later; from an earlier version, stop the old server first.

:::details Rolling back with PostgreSQL or S3 storage

- **PostgreSQL.** `restore --force` replaces a database that already holds the app. Before 0.45 it could not: to roll back to 0.44 or earlier, run `restore` with the newer version first, then install the older one.
- **S3 storage.** A backup lists the bucket's objects without copying them. Files uploaded after the upgrade stay in the bucket, with nothing pointing at them. Note the time of the upgrade and delete what was written since.

:::

## Per-app engines

A host that runs several apps with the `instance` actions keeps one engine per version. Each app runs the engine its release names, so it moves to a new engine only when you redeploy it. The apps beside it stay where they are.

:::details Rules for rolling an app back on such a host

- **Never run an app on an engine older than one it has run, except by restoring the backup taken before the move.** The newer engine may have migrated the database. Take a backup whenever an apply says it raises the app's engine.
- **Rolling back to an older config is not rolling back the engine.** To return to an earlier deployment without a restore, apply its config on the engine the app already runs.

:::

## Upgrading from 0.48 to 0.49

0.49 removes `aiAccess`. An AI client connected over MCP now does exactly what its signed-in account can do, under the same `permissions` as the records API. Before you restart:

- **Delete every `aiAccess` key.** `sovrium validate` refuses a config that still carries one, naming where.
- **Review your roles before you turn `MCP_ENABLED` on.** Every table an account may read or change is a tool for its AI client, and every manual automation it may start.
- **Start an action template from a manual automation.** A template is no longer an MCP tool.

:::details Keys 0.49 removes, and what replaces them

| Removed                  | Replace with                                                                                                                                                                                          |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tables[].aiAccess`      | The table's `permissions`: every table is five MCP tools, offered to the accounts its `permissions` admit, with its field rules. Keep a table from someone's AI client by keeping it from their role. |
| `automations[].aiAccess` | The manual trigger's `requiredRole`: every automation with a manual trigger is an MCP tool for exactly the accounts that may start it by name, admins when unset, narrowed by `permissions.trigger`.  |
| `actions[].aiAccess`     | A manual automation that calls the template with `$ref`: a template is no longer an MCP tool. Choose who may start that automation with its trigger's `requiredRole`.                                 |

The rules that kept an `aiAccess` offer away from `instance` actions go with it. A manual automation holding an `instance` action is started only by the accounts its trigger admits, whoever asks.

:::

:::details Warnings 0.49 keeps, refused from 0.50

0.49 still starts a config holding one of these, and prints the same warning as 0.48. Fix them now: 0.50 refuses them.

- A table, link table or view stored under the name of one of the engine's indexes, or under a name starting with `sqlite_`, on PostgreSQL.
- A unique rule whose `name` another rule or one of the engine's indexes already holds.
- A component whose `mode: single` binding finds its record by a `param` field the view leaves out.
- A button's, row action's or record button's `visibleWhen` or `disabledWhen` testing a write-only field's own value.
- Action templates that reach each other through `$ref`.
- A filled value such as `$param.<name>` placed in your own HTML where it is written empty, such as inside a `<script>`.
- A short link destination written as a path a browser sends elsewhere (`/\example.com`), and a filter value that only looks like a relative date (`$today+1m`).

:::

## Upgrading from 0.47 to 0.48

0.48 removes options the engine now decides itself, and refuses formulas, SQL pieces, classes and patterns it could not run safely. `sovrium validate` names each refusal and its fix. Before you restart:

- **On PostgreSQL, stop the old server before you start 0.48.** A 0.48 server keeps answers in memory between writes, and a 0.47 server writing the same database beside it would leave them up to five minutes old. Do not use a rolling deployment for this upgrade. A rollback stops 0.48 before the earlier version starts.
- **Decide pending agent approvals.** A request made by 0.47 may answer `not-run` once approved after the upgrade.
- **Keep the 0.47 retrieval threshold** by setting `AI_RAG_SIMILARITY=0.7`. An agent's knowledge memory now reads it from the server, 0.5 when unset.
- **Name your proxy's client-address header.** A proxy that writes the address only into `CF-Connecting-IP` or `X-Real-IP` needs `TRUSTED_CLIENT_IP_HEADER` set to that header.

:::details Keys 0.48 removes, and what replaces them

Most of these were never read, or now have one value for every app: delete the key.

| Removed                                                                                                                                                                                                                                    | Replace with                                                                                                                                                                                                                            |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A value naming `$currentUser` that is not a known spelling (an unknown property, a space around it, another letter case, a misspelled path, a list entry), in a row rule, a view filter, a page data-source filter or a form choice filter | One of `$currentUser.id`, `$currentUser.email`, `$currentUser.role`, `$currentUser.isUnrestricted` or `$currentUser.assignments.<table>`, spelled exactly; in a business rule, nothing (a business rule never names the person writing) |

**Tables**

| Removed                                  | Replace with                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `tables[].allowForceDelete`              | Nothing: it was never read. Delete the key. A record is erased for good with `?permanent=true` on its `DELETE`, which only an admin may send, on every table.                                                                                                                                                                                                            |
| `tables[].views[].refreshOnMigration`    | Nothing: every migration that changes a materialized view, or a table it reads, recreates it with fresh rows. Delete the key; `refresh.schedule` and `sovrium refresh` still recompute it between migrations.                                                                                                                                                            |
| `tables[].views[].refresh.concurrently`  | `refresh.key`: a materialized view that names its key is always recomputed without blocking its readers. Delete `concurrently`.                                                                                                                                                                                                                                          |
| `postgres.accessMethods`                 | `DATABASE_TABLE_ACCESS_METHOD` on the server: every table the engine creates is placed in that method, and a table created before keeps the one it has. Delete the key.                                                                                                                                                                                                  |
| `tables[].webhooks[].retry.backoff`      | Nothing: every retry follows exponential backoff with full jitter, or waits the `Retry-After` a busy receiver names. Keep `maxAttempts`.                                                                                                                                                                                                                                 |
| `tables[].webhooks[].retry.initialDelay` | Nothing: the first retry waits a random share of one second, or the receiver's `Retry-After`. Keep `maxAttempts`.                                                                                                                                                                                                                                                        |
| `tables[].webhooks[].retry.maxDelay`     | Nothing: a retry waits at most sixty seconds, or the receiver's `Retry-After`, at most one hour. Keep `maxAttempts`.                                                                                                                                                                                                                                                     |
| `tables[].activityLog`                   | Nothing: every table is logged, and each activity entry holds only the fields a write changed. Delete the key.                                                                                                                                                                                                                                                           |
| `fields[].indexed`                       | Nothing: the engine indexes a field when a view, a page or component data source, a row rule or the retention sweep compares it or sorts on it. Delete the key. An index an earlier version built from it stays in the database; `sovrium advise --database` names each one a derived index now covers.                                                                  |
| `tables[].indexes`                       | A unique entry becomes an entry of the table's `unique`, with the same `fields`, its `where` and its `name`, so the index keeps its name. A read needs nothing: the engine indexes every view, so describe as a view a read an outside client makes (an API caller, a report). Any other index is a statement of your own on the database, which the engine never drops. |

**Authentication**

| Removed                                                            | Replace with                                                                                                                      |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| `auth.strategies[].maxPasswordLength` (`emailAndPassword`)         | Nothing: a password is at most 128 characters on every app. Delete the key; `minPasswordLength` still sets the fewest characters. |
| `auth.strategies[].minPasswordLength` below 8 (`emailAndPassword`) | 8 or more: a password needs at least 8 characters on every app.                                                                   |
| `auth.strategies[].expirationMinutes` (`magicLink`)                | Nothing: a sign-in link always lives 15 minutes and is used once. Delete the key.                                                 |
| `auth.strategies[].codeMinutes` (`phone`)                          | Nothing: a texted code always lives 5 minutes and three tries. Delete the key.                                                    |

**Automations and AI**

| Removed                                                                                                                                              | Replace with                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `props.maxQueueSize` on a `delay/queue` step                                                                                                         | Nothing: it was never enforced, since the step waits its `interval` inside one run. Delete the key.                                                                                            |
| `props.waitForCompletion` on an `automation/call` step                                                                                               | `mode`: `sync` (the default) waits for the called automation, `async` starts it and moves on.                                                                                                  |
| `props.timeout` on an `automation/call` step                                                                                                         | The step-level `timeout`, written beside `props`.                                                                                                                                              |
| `automations[].actions[].props.provider` on an `ai` step                                                                                             | `AI_PROVIDER` on the server, which every AI step already used: the key was a label nothing read. Delete it.                                                                                    |
| `automations[].actions[].props.model` on an `ai` step that is not `transcribe`                                                                       | `AI_MODEL` on the server: every AI step calls the model it names, for the provider `AI_PROVIDER` selects, and that provider's default model when it is unset. Delete the key.                  |
| `automations[].actions[].props.model` on an `ai` `transcribe` step                                                                                   | `STT_MODEL` on the server, or `STT_MODEL_FAST` and `STT_MODEL_ACCURATE` for the tier the step's `quality` picks. Delete the key.                                                               |
| `tables[].fields[].model` on an AI field                                                                                                             | `AI_MODEL` on the server: every AI field calls the model it names. Delete the key.                                                                                                             |
| `agents[].model`                                                                                                                                     | `AI_MODEL` on the server: every agent calls the model it names. Delete the key.                                                                                                                |
| `agents[].memory.knowledge.retrievalLimit`                                                                                                           | `AI_RAG_MAX_RESULTS` on the server (5 when unset), the same for every agent. Delete the key.                                                                                                   |
| `agents[].memory.knowledge.similarityThreshold`                                                                                                      | `AI_RAG_SIMILARITY` on the server (0.5 when unset), the same for every agent. Delete the key.                                                                                                  |
| `retry.delayMs` on an automation or a step                                                                                                           | Nothing: each retry waits a random share of one, two, four… up to sixty seconds (exponential backoff with full jitter), or exactly the `Retry-After` a busy service names. Keep `maxAttempts`. |
| `retry.strategy` on an automation or a step                                                                                                          | Nothing: every retry follows exponential backoff with full jitter. Keep `maxAttempts`.                                                                                                         |
| `retry` on a step that runs in memory (`date`, `data`, `crypto`, `flow`, `filter/continue`, `path/branch`, `automation/return`)                      | Nothing: such a step cannot fail transiently. Delete the key; `continueOnError` still applies.                                                                                                 |
| `timeout` on a step that runs in memory (`date`, `data`, `crypto`, `flow`, `filter/continue`, `path/branch`, `automation/return`)                    | Nothing: such a step waits on nothing. Delete the key; the automation's own `timeout` still bounds the run.                                                                                    |
| `props.temperature`, `props.maxTokens` on an `ai` `classify` or `extract` step                                                                       | Nothing: the step is always asked with temperature 0 and an answer budget sized from what it asks for, so the same input gets the same answer. Only `ai/generate` takes them.                  |
| `tables[].fields[].temperature`, `tables[].fields[].maxTokens` on an `ai-categorize`, `ai-extract`, `ai-sentiment`, `ai-tag` or `ai-translate` field | Nothing: the field is always asked with temperature 0 and an answer budget sized from what it asks for. Only `ai-generate` and `ai-summary` take them.                                         |
| `trigger.limits.messageBytes` on an email trigger                                                                                                    | `SOVRIUM_EMAIL_INBOUND_MAX_BYTES` on the server, 1 KiB to 25 MiB (10 MiB when unset), the same for every email trigger. Delete the key.                                                        |
| `trigger.limits.attachmentBytes` on an email trigger                                                                                                 | `SOVRIUM_EMAIL_INBOUND_ATTACHMENT_MAX_BYTES` on the server, 1 KiB to 25 MiB (5 MiB when unset). Delete the key.                                                                                |
| `trigger.limits.perSenderPerHour`, `trigger.limits.perDay` on an email trigger                                                                       | Nothing: one sender starts at most 20 runs an hour and an automation at most 500 a day from mail, on every app. Delete the keys; the attachment count stays.                                   |
| `props.timeoutMs` on an `instance/health` step                                                                                                       | `SOVRIUM_INSTANCE_HEALTH_TIMEOUT_MS` on the server, 100 to 60000 milliseconds (10000 when unset). Delete the key.                                                                              |

**Connections**

| Removed                                                                                        | Replace with                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `connections[].props._test` (`seedExpired`, `seedExpiredFor`)                                  | Nothing: it was a test-only switch with no effect on a running app. Delete the key.                                                                            |
| `connections[].props.pool` (`max`, `idleTimeoutSeconds`) on a `postgres` or `mysql` connection | Nothing: the engine sizes the pool itself, at most 5 connections to one outside database, one idle for 30 seconds closed. Delete the key.                      |
| `connections[].props.statementTimeoutMs` on a `postgres` or `mysql` connection                 | `SOVRIUM_SQL_SOURCE_STATEMENT_TIMEOUT_MS` on the server: it bounds every statement on an outside database, 10000 when unset and at most 60000. Delete the key. |

**Analytics**

| Removed                                 | Replace with                                                                                       |
| --------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `analytics.respectDoNotTrack`           | Nothing: a browser sending Do Not Track is never recorded, on every app. Delete the key.           |
| `analytics.respectGlobalPrivacyControl` | Nothing: a browser sending Global Privacy Control is never recorded, on every app. Delete the key. |
| `analytics.sessionTimeout`              | Nothing: one visitor's events within 30 minutes always count as one session. Delete the key.       |

**Languages**

| Removed                      | Replace with                                                                                                                                                                                         |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `languages.persistSelection` | Nothing: a reader's language choice is always remembered, in the browser, in the cookie the server reads and on a signed-in account. A `/{lang}/` address still opens that language. Delete the key. |

**Page metadata**

| Removed                                          | Replace with                                                                                                                                                                                         |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pages[].meta.preload`                           | Nothing: the engine preloads the font file the page draws with and fetches its first image first. Delete the key; a head element of your own goes in `meta.customElements`.                          |
| `pages[].meta.dnsPrefetch`                       | Nothing: the engine connects early to each outside origin the page loads a script, a stylesheet or fonts from, at most four. Delete the key; a `link` tag of your own goes in `meta.customElements`. |
| `pages[].meta.analytics.providers[].dnsPrefetch` | Nothing: the engine connects early to the origin of the provider's `scripts`, once the visitor's consent allows it. Delete the key.                                                                  |

**Page components**

| Removed                                                                                                               | Replace with                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pages[].viewTransition`                                                                                              | Nothing: no page ever drew a transition from it. Delete the key.                                                                                                                                                                                                                                                |
| `refreshMode` and `pollIntervalMs` on a `sidebar` source (a group's or an entry's `source`, and its `childrenSource`) | Nothing: the sidebar never re-read its entries on a timer; they are read when the page is drawn and when a disclosure opens. Delete the keys.                                                                                                                                                                   |
| `gif.provider` on a `form` drawn as a composer                                                                        | Nothing: it could only be `giphy` and was never read; how the provider's answer is read follows from the `connection`. Delete the key.                                                                                                                                                                          |
| `autoSave.autoSaveDebounceMs`                                                                                         | Nothing: an auto-saved edit is saved 500 ms after the last keystroke, on every component. Delete the key.                                                                                                                                                                                                       |
| `autoSave.showSaveIndicator`                                                                                          | Nothing: the save status is always shown while an edit is saved; `saveIndicatorPosition` still says where. Delete the key.                                                                                                                                                                                      |
| `columns[].sortable`, `columns[].filterable` on a `table`                                                             | Nothing: the engine decides from the field type. A column sorts and filters unless its field is a `button`, `json`, `array`, `single-attachment`, `multiple-attachments`, `rich-text`, `geolocation`, `signature` or `sheet` field; over a system source, by the `sortKeys` the endpoint names. Delete the key. |
| `dialog` `hydrate`                                                                                                    | Nothing: every `dialog` mounts as an island, keeping the focus inside it and giving it back to its trigger. Delete the key; `collapsible` keeps its `hydrate`.                                                                                                                                                  |
| `kanban` `drag.persistAction`                                                                                         | Nothing: a drop always saves the card's new column to the board's own table, writing its `kanbanGroupBy` field. Delete the key; run anything else after a drop with `drag.onDrop`.                                                                                                                              |
| `sidebar` `persist`                                                                                                   | Nothing: a folding sidebar always remembers its fold in the `sidebar_state` cookie. Delete the key.                                                                                                                                                                                                             |
| `refreshMode` on a data source (a component's, a tab's count, a drawer's)                                             | Nothing: a component bound to a table follows it live for every signed-in reader and is refreshed after every write on the page. A `table` with no `columns` no longer edits in place: declare its columns, with `editable: true` on those to edit. Delete the line.                                            |
| `pollIntervalMs` on a data source bound to a table                                                                    | Nothing: it only paced `refreshMode: poll`. Delete the line. It stays on a `system` read.                                                                                                                                                                                                                       |
| `refreshMode` inside a `system` read, a KPI's included                                                                | `pollIntervalMs` alone re-reads the endpoint on its interval; a read without it is read once. Delete the line, and write `pollIntervalMs: 30000` where `refreshMode: poll` had no interval.                                                                                                                     |
| `refetch` in an `onSuccess` (a button's, an automation action's, an endpoint form's, an upload's)                     | Nothing: a write refreshes every element of the page reading what it changed. Delete the line. To read the whole page again, use `reload: true`.                                                                                                                                                                |
| `refreshMode` on `comments`                                                                                           | Nothing: an open thread follows its record live for every signed-in reader. Delete the line.                                                                                                                                                                                                                    |
| `clientSideNavigation` on `sidebar`                                                                                   | Nothing: every page of the app moves to the next without reloading the document. Delete the line. To have one link load its page in full, give it `data-no-spa` in its `props`.                                                                                                                                 |
| `trackNavigation` on `sidebar`                                                                                        | Nothing: the current entry stays marked on every move inside the app. Delete the line. A script of your own that changes the address dispatches `sovrium:navigated` on `document`.                                                                                                                              |
| `dataSource.searchEngine`                                                                                             | Nothing: the engine chooses where a search list searches. When every row fits one records page of 100 the browser searches them; past that each query goes to the database, by word over a `fullTextSearch` field and by substring otherwise. Delete the key.                                                   |
| `dataSource.debounceMs`                                                                                               | Nothing: a search list applies a typed query 250 ms after the last keystroke, at once on Enter or a paste. Delete the key.                                                                                                                                                                                      |
| `search-input` `debounceMs`                                                                                           | Nothing: a search box publishes a typed query 250 ms after the last keystroke, at once on Enter or a paste. Delete the key; `minQueryLength` stays.                                                                                                                                                             |
| `select` `clearable`                                                                                                  | Nothing: a select draws its clear control once a value is chosen, unless its field is required. Delete the key.                                                                                                                                                                                                 |
| `pagination.pageSizeOptions` on a `table`                                                                             | Nothing: every numbered grid offers its own `pageSize` among 25, 50 and 100 rows per page. Delete the key.                                                                                                                                                                                                      |
| `voiceInput.quality` on an `ai-chat`                                                                                  | Nothing: dictation always uses the fast tier, since the person waits for the transcript. The operator maps that tier to a model with `STT_MODEL_FAST`.                                                                                                                                                          |
| `voiceInput.maxDurationSeconds` on an `ai-chat`                                                                       | Nothing: a dictation stops by itself after 300 seconds.                                                                                                                                                                                                                                                         |

**Forms and comments**

| Removed                                                               | Replace with                                                                                                                                                                                    |
| --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `forms[].onSuccess.delaySeconds` (a redirect's, an ending's included) | Nothing: a redirect leaves as soon as the answer is accepted, its `toast` shown on the page it lands on; a redirect to another site beside a `toast` waits a fixed two seconds. Delete the key. |
| `forms[].antiSpam` (`honeypot`, `rateLimit`)                          | Nothing: every form carries the honeypot and takes at most 10 answers per visitor address (a signed-in visitor is counted on her account) and 1000 in all per 60 seconds. Delete the key.       |
| `tables[].comments.spamProtection.honeypot`                           | Nothing: every guest comment form carries the honeypot, always on. Delete the key; `maxLinksBeforeModeration` and `blockedWords` stay.                                                          |
| `tables[].comments.spamProtection.rateLimitPerIp`                     | Nothing: guest comments take at most five comments a minute from one address, always. Delete the key; `maxLinksBeforeModeration` and `blockedWords` stay.                                       |
| `forms[].fields[].busyTimes.refresh`                                  | Nothing: each of the host's calendars is read again every five minutes, and whenever a visitor confirms a time. Delete the key.                                                                 |

:::

:::details Configs 0.48 refuses

- **`$currentUser` spelled any way but `.id`, `.email`, `.role`, `.isUnrestricted` or `.assignments.<table>`.** A business rule may not name it at all.
- **A form without `quiz` whose message holds `{{$score}}`, `{{$maxScore}}` or `{{$outcome}}`.** Remove the token or add a `quiz`.
- **A class holding a backslash, a double quote, a semicolon, a brace or a control character**, or calling `src()`, `image()`, `cross-fade()` or `element()`. Write quoted values in single quotes (`content-['open']`).
- **A formula that holds `SELECT`, reads another table, or names in double quotes something that is not a field of its table.** Write text between single quotes, and read another table with a `lookup`, `rollup` or `count` field.
- **A formula over a write-only or encrypted field, in any spelling.** Remove the field from the formula.
- **A formula calling, under a field's name, a function outside the formula language.** Call a formula function; write the field without parentheses to read it.
- **Two formulas reading each other through double-quoted names.** Make one of the pair stop reading the other.
- **A formula holding, outside single quotes, a character the formula language does not use** (a non-breaking space, an accented letter, `#` or `@`). Move it into quoted text, or use a plain space.
- **A view written as a `query` with `permissions`, a `feed` or a page binding.** Describe the view with fields, filters and sorts instead.
- **A piece of SQL holding a second statement.** A check constraint, and the `where` of a unique rule, must also be a formula over its table's fields.
- **A `matches` condition or an `extract.pattern` using back-references, look-around, Unicode properties, inline flags or a control escape**, an escaped letter that names nothing, a class range ending in a class, or too long or too large to run. The refusal suggests a rewrite.
- **A short link destination written as a path a browser sends elsewhere** (`/\example.com`) warns until 0.50, which refuses it, and is no longer followed. Write `https://example.com`.
- **A field named `rowid`, `oid`, `ctid`, `xmin`, `xmax`, `cmin`, `cmax` or `tableoid`.** Rename it under its id.
- **A table stored under the name of one of the engine's indexes on SQLite, such as `account_userid_idx`, or under a name starting with `sqlite_`.** A start on SQLite refuses it; elsewhere 0.48 and 0.49 warn and 0.50 refuses it. Rename the table under its id.
- **An action template or a manual automation with `aiAccess` that reaches an `instance` action**, directly or through another template or a called automation, whatever `SOVRIUM_HOST_ACTIONS` says. Remove `aiAccess` and start the operation from an automation a person or a schedule starts. 0.49 removes `aiAccess` and this refusal with it (see **Upgrading from 0.48 to 0.49**).
- **An automation started by a record event on a table an AI client can write that reaches an instance action.** Remove the write from the table's aiAccess, or start the operation from a trigger only your team can fire. 0.49 removes `aiAccess` and this refusal with it (see **Upgrading from 0.48 to 0.49**).
- **Two unique rules of one table giving the same `name`.** One index could hold only one of them. Give each rule its own name, or leave one unnamed.
- **An `automation-failure` automation that reaches an instance action while watching a run an AI client can start**: one naming such an automation, or one with no `automations` list while anything is offered to AI clients. Watch only automations your team starts, or start the operation from a trigger only your team can fire. 0.49 removes `aiAccess` and this refusal with it (see **Upgrading from 0.48 to 0.49**).
- **An `email/suppress` or `email/unsuppress` step started, directly or through `automation/call`, by a `manual` trigger whose `requiredRole` is not an admin role, or by a `record` trigger on new rows of a table anyone can add rows to without signing in.** Give the manual trigger an admin `requiredRole` (or none), restrict who may add rows, or start the step from a signed webhook or a schedule.
- **An `email/suppress` or `email/unsuppress` step started, directly or through `automation/call`, by an `auth` trigger on `signUp`, `signIn` or `signOut` while `auth.allowSignUp` is `true`, or by an inbound `email` trigger.** Trigger on `emailVerified` instead, or let the recipient leave through the unsubscribe link every bulk send carries.
- **A `browser/run` step in an action template whose `goto` reads a secret or undeclared variable, or goes to a host outside `allowedHosts`.** The same step in an automation was already refused, and a value an automation passes in `$vars` counts. Declare the variable `secret: false` if it holds no credential, or type the secret with a `fill` step.
- **A `goto` reading `$env` through `lookup`, `[…]` or an `#each` block while any variable is secret.** Name the variable instead: `{{$env.BASE_URL}}`.
- **An automation or action template reaching more than 10,000 steps through its templates and calls.** Reduce how many times a template is used inside another.
- **Action templates that reach each other through `$ref`** warn until 0.50, which refuses them. Remove one of the `$ref` steps.
- **An automation started by a form or an unsigned webhook that reaches `email/suppress` through `automation/call`**, at any depth. Start the suppressing automation from a signed webhook, a schedule or a record trigger.
- **An `openImport` action on a dropdown menu row inside a sub-menu (`children`).** Such a row never ran. Move it to the top level of the menu.
- **A form message override `sovrium.form.<key>` that names no engine message, or uses a placeholder its message does not take.** The refusal names the nearest known key.
- **A `system` endpoint with a filled-in value (`$record.<field>`, `$param.<name>`, `:name`) in `/api/`, in its area, or in a query parameter's name.** Place the value inside a path segment after `/api/<area>/` or inside a query value.

:::

:::details Behaviour that changes without a config change

For API clients:

- `/api/ai/*` and `/api/agents/*` answer `415` to a body that is not JSON. Send `Content-Type: application/json`.
- A spent agent budget answers `429` with `AGENT_DAILY_BUDGET` and `Retry-After`, where it read `RATE_LIMITED`.
- A run that outlasts the request answers `202` with `{ runId, status }`. Read the outcome at `GET /api/automations/runs/{runId}`.
- A request the idle guard gives up on (no body, or a body that stopped arriving) answers `503` with `Retry-After`, where 0.47 dropped the connection and a proxy answered `502`.
- A `GET` to a webhook or a `/fn/…` path carrying the session cookie but no `Origin` or `Sec-Fetch-Site` is refused with `403`. Call it with its secret or an API key instead.

For the CLI:

- `sovrium init` offers one template per tool `sovrium import` reads, plus `hello-world`. The twenty job templates are gone; until 0.50, `--template` with an old name (`crm`, `blog`, `api-only`…) scaffolds its successor and says so. Run `sovrium templates` for the list.
- The `sovrium/<name>-template` repositories on GitHub are gone, `hello-world-template` included. A link to one printed by 0.47 or earlier (in `sovrium templates --json`, a guide or a hint from `sovrium init`) leads nowhere. `--template sovrium/<name>-template` still works: it scaffolds the bundled template of that name, with no download. Pass the template's name to be explicit: `sovrium init my-app --template airtable`.

For your pages:

- A signed-in page follows its tables live and refreshes what a write changed. A figure can no longer be held still while the page is open: keep it in a record of its own.
- Every page of an app moves to the next without reloading the document.
- A page read by a visitor who is not signed in no longer moves on a timer. It shows its tables as they were when it loaded.
- A list, a map, a tree, a record picker, a message stream or an edit form over a table its reader may not read is left out of her page. An item-template entry printing a field she may not read is left out of her rows.
- A search list and a search box apply a typed query 250 ms after the last keystroke, at once on Enter or a paste.
- Every form carries the honeypot and takes at most 10 answers per visitor and 1000 in all per 60 seconds. A signed-in visitor is counted on her account, not her address.
- Analytics never records a browser sending Do Not Track or Global Privacy Control, on an app that had turned either signal off too.

For your automations:

- Every automation retry and webhook redelivery waits a random share of one, two, four… up to sixty seconds. A `429` or `503` carrying `Retry-After` waits exactly that long instead, at most one hour for a webhook delivery.
- In an object `body` of an `http` step or `webhook/send`, a value that is exactly one template now keeps its type outside a loop too: a number, a boolean, `null`, a list, an object, a date as ISO 8601 text. 0.47 sent each as text (`"62.4"`, `"true"`, `"[object Object]"`). A text field stays text. To send a number as text, put text or a helper around it: `'{{trim steps.order.id}}'`. See **HTTP & Webhook Actions**.

For your data:

- A formula built from a field a role may not read is hidden from that role. Give the field's `read` rule the role if it should see the formula.
- Rich text is served cleaned on every read, without `class` or `id`. Style the element around the field instead.
- A `date` or `datetime` default of `$now`, `today` or a date now applies to existing tables. Records an earlier version stored with the literal text keep it: filter on that text and fix them.
- A form `duration` must be whole minutes, and a `time` must be `HH:MM`.
- An uploaded PDF, image, Office file or archive is checked against its content. Save a mislabelled file again in its real format.
- An agent's daily token budget is kept in the database and checked before every model call.
- On SQLite, a new record of a table keyed by `uuid` or `text` gets an 8-4-4-4-12 id. Stored ids keep their form, and a table created before 0.48 keeps 32 hex characters until a config change rebuilds it.
- Relative dates (`$today`, `$now-1h`) in view, count, rollup and lookup filters now resolve when the rows are read. On PostgreSQL an app with such a filter now starts. A value that only looks like one (`$today+1m`) is warned about, and refused from 0.50.
- A redirect `to` or a short link destination may end in a fragment (`/#questions`). The query and campaign parameters go before it.
- Every table keeps an activity trail, a table that declared `activityLog: false` included. An update's activity entry holds only the fields it changed, and a save that changes nothing writes no entry. A client that compared `before` with `after` reads the change directly.
- The engine builds a `sovrium_…` index for each way a view, a data source, a row rule or the retention sweep reads a table, at most eight a table, and drops its own when no read needs them. Upgrading drops nothing: `sovrium advise --database` names each older index a derived one covers as `superseded-index`.
- On PostgreSQL the first start of 0.48 answers before those indexes are built: they are built in the background, and a large table answers more slowly until they exist. A stop during a build is safe; the next start finishes it.
- A long-text, array, JSON, multi-select, attachment or geolocation field gets no index of its own in a new database. A long text searched by its words keeps its word index through `fullTextSearch`.
- A unique rule moved from `indexes` with its `name` keeps its index. A unique index that counted trashed records is rebuilt once to count live records only.
- A signed-in reader's grid arrangement (shown columns, their order and widths, row height, grouping, header sort, page size) is kept for her, per page and per grid, where it lasted for the visit. Filters and the search term are not kept.
- A `browser/run` or `browser/agent` step shows `***` in its page address, trace and error in place of a secret variable's value of six characters or more, as written or encoded. A later step reading `{{steps.<action>.url}}` reads `***` too: read the value from its variable.

:::

## Related reading

- **Back Up and Restore**: `sovrium backup` and `sovrium restore`, the backup this guide relies on.
- **Schema Migrations**: why a released migration never changes.
- **Release Notes**: `sovrium changelog` and what each release changed.
- **Upgrade notes for earlier releases**: what to act on when you skip several versions.
