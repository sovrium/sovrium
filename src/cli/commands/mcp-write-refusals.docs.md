# Config Write Refusals

> Every reason `_config_write_file` (and every edit operation) refuses a write, and what to do about each: nothing is written, and the refusal names what it refused.

Use when the person asks: "why did my AI's change get refused?", "it says the file changed since it was read", "it asks to acknowledge data loss", "it refuses to make the records public".

## Operation

`_config_write_file` with `path`, `content` and the `expectedSha` the last read returned. A write that would drop data carries `acknowledgeDataLoss: true` only once the person said yes; the tool never sets it for you.

## Config

The write that needs that acknowledgement adds the flag to a table:

```yaml
tables:
  - name: invoices
    allowDestructive: true # needs acknowledgeDataLoss: true beside the write
    fields:
      - { id: 1, name: number, type: single-line-text }
```

## Constraints on the file

- Outside the project: the path, and every folder link on the way, must land inside the project directory.
- Not a config file: only `.yaml`, `.yml` and `.json`, never a symlink.
- A second root config: an app has one, so another `app.yaml` or `app.yml` beside the current root, or at the project root, is refused, naming the current one. In any other folder the name is free.
- A protected location: any hidden file or folder, at any depth (a name starting with a dot: `.env`, `.mcp.json`, `.git/`, `.claude/`, `public/.well-known/` too), and the data directory: the one the server's environment names (ignored under `--apps`), else the one the project's `.env.local` or `.env` names, wherever the server was started from. Edit such a file by hand. A hidden folder above the project does not count.
- Each path is judged by the file it opens, for a read and for a write: a folder link inside the project, or another letter case where the volume ignores it, gets the file's own answer and its own `path`.
- A stale `expectedSha`: something saved over the file since you read it. Re-read it, then write again.
- Another write still running: a project takes one write at a time, from any tool or process. The next one waits, and after 30 seconds is refused: call again.
- A new `$ref` leading out of the project and the folders it lists under `sharedFolders`.
- A `$ref` to a protected location, in any file of the config, inside a shared folder too. The refusal names the location, never what the file holds. Write the value in the config, or point at an ordinary file.
- An `assets` entry the write adds or changes, whose file is in a protected location, links followed. Copy the file to an ordinary folder and declare that path. An entry already there, unchanged, stops no other edit.
- A file in a shared folder: other apps may read it, so edit it by hand.
- A file another account owns. A file replaced keeps its permissions.
- A change to `sharedFolders`: the list says what the app may read; only you change it.

## Constraints on the app and its data

- It would not decode: the whole app is decoded with the new file in place. The findings come back in `_config_validate`'s terms.
- The app's database would reject it, whether a server is running or not: the change goes through the planner `sovrium migrate --dry-run` uses. A database that cannot be reached within 5 seconds stops no write.
- It drops data: adding `allowDestructive: true` to a table needs `acknowledgeDataLoss: true`. So does, on a table that carries it (even if the flag was set long ago), removing a field, or changing its choices or its type when records hold values that no longer fit, or fit only in part. The next reload or start deletes them, those of every field the answer names, one an earlier write removed included. Writing the file back does not bring them back: tell the person before asking. Adding a field, or renaming one while keeping its `id`, is never asked about. A write that adds a choice and leaves out one that records hold is refused, `acknowledgeDataLoss` included: keep the old choice, and take it out in a write of its own.
- It opens existing records to anyone (see, change or delete them, or see a hidden detail). Anyone is a visitor who is not signed in, a person who signs up through any way in that allows it (they get `defaultRole`), and a guest of the `anonymous` way in. The rules are judged as the app applies them, `inherit` and `override` included; when the current config does not load, everything anyone could reach counts. Held with the count (`null`: unreadable, or more than 10,000).
- It changes something that runs or sends by itself. A whole file is written without asking only when every change it makes describes the app: its name, description and badge, its design, palette, languages, glossary and decisions, its links, redirects and assets, and its pages, component templates, forms and tables. Inside those, a table's webhooks, retention and calendar feed, a page's scripts, a form's embedding and the copy it mails, and anything naming an automation, an agent or a connection do not describe. Any other change waits for the person, and so does removing anything from those places. The answer names what changed and what it was found to do by itself: what it sends outside and to whom, what it deletes or changes in bulk, what starts it, what stops, and what cannot be read from here. A file unchanged once decoded, reformatted or reordered at most, is written as before.
- What a change was found to do. Each step it runs is read, in a loop, in any path of a branch, in a reusable action and in an automation it calls. A step sends outside when it reads anything of the run: `{{…}}` in any of its words, a file an email attaches by its key, step or record, or by nature (a code step, an AI agent). Only working on records, loops, branches, waits, data and date steps, an in-app notification, and an email or text whose every recipient in `to`, `cc` and `bcc` is exactly one account of the app or exactly the record's own email or phone detail stay inside; where anyone can sign up, an account is not enough, and a notification to people each run names goes outside. On a whole file, an email, a text or a web request whose words never change is named with where it goes too. The answer says nothing was found to leave the app only when every automation and reusable action of the app stays inside and no table has a webhook; otherwise it does not say so. A recipient value holding a list, a display name or text around an address names each address. A call to an automation the app does not name cannot be read from here. Deleting records, a seed, a stored file, an instance restored or rolled back, updating records by a filter or in a batch, and banning an account or revoking its access are named. The records each reaches now are counted where its `equals` conditions read; a condition filled in when it runs counts `null` (unknown). An agent added or changed is named when it runs on a schedule or reaches past the app's records, with the automations that hand it records. A table's webhook is named with its host, a connection with the host it now reaches, a variable with the address it now holds, a form or page with the automation it starts, and a notification with the channel it turns on. What the file wrote is shown on one line, cut short and quoted; what was found comes before the names, which are cut first.
- A write held here is not written, and no argument lifts it, `acknowledgeDataLoss` included: the person allows it in Sovrium's desktop app. Tell them so.
- It would renumber a table: an omitted field `id` is the field's position, so inserting above it re-points data. Write every id of that table explicitly first. Removing a field moves no data.

## Prove it live

Write a file with an `expectedSha` from before your last save: the answer is a refusal naming the stale hash, and `_config_read_file` shows the file unchanged.
