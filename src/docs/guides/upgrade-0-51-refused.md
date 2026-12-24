# Upgrade to 0.51: refused configs

> The thirteen config shapes Sovrium 0.51 refuses, each with the fix, and the three it warns about before refusing them in 0.52.

Use when the person asks: "after updating to 0.51 my app won't start", "what must I fix before going to 0.51?".

## Operation

No operation ships for this yet: edit the config where `sovrium validate` points.

```bash
sovrium validate app.yaml   # run with 0.51: names the place and the fix
```

## Upgrading from 0.50 to 0.51: refused shapes

Nine of the thirteen started with a warning in 0.48 to 0.50. The last four had no warning first: a sign-in client step anyone can start, a page file path that leaves the app, a config file reached through a link, and a config that reads a variable the server keeps for itself. An app holding one does not start.

- **A unique rule whose `name` another rule or one of the engine's indexes already holds.** Give the rule a name of its own, or leave its name out.
- **A table, link table or view stored under the name of one of the engine's indexes, or under a name starting with `sqlite_`,** on PostgreSQL as on SQLite. Rename the table or the view under its id.
- **A component's `mode: single` binding whose `param` field its view leaves out.** Add the field to the view's `fields`, or address the record by its id.
- **A button's, row action's or record button's `visibleWhen` or `disabledWhen` testing a write-only field's own value.** Draw what depends on it with `visibility.record` on `_writeOnly.<field>`, and stop the run with a guard step in the automation.
- **Action templates that reach each other through `$ref`.** Remove one of the `$ref` steps of the cycle.

## Upgrading from 0.50 to 0.51: refused values

- **A filled value such as `$param.<name>` placed in your own HTML where it would be written empty**: a `<script>` or `<style>` element, a `style` attribute, an event handler, an `srcdoc`, a tag or attribute name, or an SVG animation value. Put it in a data attribute (`data-step="$param.step"`), or use a component's property.
- **A short link destination written as a path a browser sends elsewhere (`/\example.com`).** Write the address as `https://example.com`.
- **A filter value that only looks like a relative date (`$today+1m`),** in a view or in a count, rollup or lookup field. Use one the refusal lists, such as `$startOfNextMonth`.
- **An override under the old name `sovrium.forms.notYetOpen`.** Rename the key to `sovrium.form.notYetOpen`.
- **A sign-in client step (`registerOAuthClient`, `rotateOAuthClientSecret`, `deleteOAuthClient`) reachable from a start anyone can make**, such as a webhook with no `auth`. Give the webhook a shared-secret `auth` or an admin `session`, or move the step behind an admin-only start.
- **A page's `htmlSrc`, `markdown.file`, `source.file` or `contentDir.directory` that is absolute or holds a `..` segment**, a folder listed under `sharedFolders` included. Copy the file or the folder into the app, and write its path from the folder that holds the config, such as `content/about.md`.
- **With `SOVRIUM_PROJECT_DIR` set, a config file or a `$ref` that reaches a file outside that folder through a symbolic link.** Replace the link with the file itself or, for a `$ref` only, list the file's folder under `sharedFolders`. A project folder named through a link, such as `/tmp` or `/var` on macOS, is now accepted.
- **A config that reads a variable the server keeps for itself**, such as `$env.AI_API_KEY`, `$env.SMTP_PASS` or an address that may hold a login (`$env.HTTPS_PROXY`, `$env.SMS_GATEWAY_URL`). Declare a variable under a name of your own, set it on the server, and read that one.

## Upgrading from 0.50 to 0.51: warnings refused from 0.52.0

- **An `AUTH_SECRET` shorter than 32 characters, or a value published in examples.** Generate one with `sovrium secret generate auth`. Replacing it signs everyone out.
- **A `defaultRole` that administers the app.** Give new accounts `member`, or a role below `admin`.
- **An empty `confirm` on a bulk action.** It now asks the engine's own question. Write the question, or remove the key.

## Prove it live

`sovrium validate app.yaml` run with 0.51 prints `Valid configuration: <app name>` and no warning.

## Related reading

- **Upgrade to 0.51: server, sign-in and templates**: what changes without a config change.
- **Upgrade to 0.51: components and browser agents**: what draws or runs differently.
- **Upgrade to 0.51: page files, AI edits, filters and deletion**: what is read differently.
- **Upgrade to 0.51: accounts, agents and API answers**: what is answered differently.
