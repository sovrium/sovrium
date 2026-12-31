# Templates

> `sovrium templates` lists the templates your Sovrium binary carries, so you can pick one for `sovrium init --template` without guessing a name.

Use when the person asks: "what kinds of app can I start from?", "is there a CRM template?", "start me from something close to what I need".

A template is a complete app, with pages, tables, demo data and design, that `sovrium init` copies into a new project. The list comes from the binary, offline.

## Operation

No operation ships for this: the person's AI runs, in any folder:

```bash
sovrium templates                                    # grouped by category
sovrium templates --json | jq -r '.templates[].slug' # one slug per line
sovrium init my-app --template <slug>                # then start from it
cd my-app && sovrium dev app.yaml
```

`Usage: sovrium templates [--json]`

## Reading the list

- Templates are grouped by category, in gallery order. Each line gives the slug for `--template`, the name and a one-line description.
- A template marked `(headless)` is an API or MCP server: it serves one landing page and has no `public/` folder.

## The JSON document

`--json` prints one JSON document and nothing else:

| Key             | What it holds                                                 |
| --------------- | ------------------------------------------------------------- |
| `format`        | Always `sovrium-templates`                                    |
| `schemaVersion` | `1`. It changes only when a key is removed or changes meaning |
| `engine`        | The version of the binary, as `sovrium --version` prints it   |
| `templates`     | One object per template, in gallery order                     |

## Each template object

Exactly these keys, every one always present:

- `slug`: the name to pass to `sovrium init --template`.
- `name`: the template's display name.
- `description`: one line saying what the app is.
- `category`: the gallery category it belongs to.
- `topics`: a list of keywords.
- `headless`: `true` for an API or MCP template, `false` for a website, as every template shipped today is.
- `repository`: where the template's files can be read in the public Sovrium repository, at this binary's version.
- `archetype`: the skeleton the template is built on: `tables-base`, `forms`, `automations` or `none` for a template with a tree of its own. `null` for the starter.
- `importFrom`: the `sovrium import` tools whose data this template is made to receive, such as `["airtable"]`. Empty when it receives none.
- `jobs`: what the template does for a person choosing by need: `need`, one of `sell`, `hire`, `plan`, `collect-answers`, `keep-track`, `automate` or `publish`, or `null` when it is not offered by need; and `en` and `fr`, each with a plain `name` and a one-sentence `does`.
- `replaces`: the earlier template names this template takes over from. Empty when it takes over from none.

## Prove it live

`sovrium templates --json | jq '.templates | length'` prints the number of templates, and each listed `slug` passes `sovrium init my-app --template <slug>`.
