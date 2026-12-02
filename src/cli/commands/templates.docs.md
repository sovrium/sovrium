# Templates

> `sovrium templates` lists the templates your Sovrium binary carries, so you can pick one for `sovrium init --template` without guessing a name.

A template is a complete app, with pages, tables, demo data and design, that `sovrium init` copies into a new project. The list comes from the binary, offline.

```text
Usage: sovrium templates [--json]
```

## Reading the list

```bash
sovrium templates
```

Templates are grouped by category, in gallery order. Each line gives the slug for `--template`, the name and a one-line description. A template marked `(headless)` is an API or MCP server: it serves one landing page and has no `public/` folder.

## For a script

```bash
sovrium templates --json | jq -r '.templates[].slug'
```

`--json` prints one JSON document and nothing else:

| Key             | What it holds                                                 |
| --------------- | ------------------------------------------------------------- |
| `format`        | Always `sovrium-templates`                                    |
| `schemaVersion` | `1`. It changes only when a key is removed or changes meaning |
| `engine`        | The version of the binary, as `sovrium --version` prints it   |
| `templates`     | One object per template, in gallery order                     |

Each template object has exactly these keys, every one always present:

| Key           | What it holds                                                                                                                                                          |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `slug`        | The name to pass to `sovrium init --template`                                                                                                                          |
| `name`        | The template's display name                                                                                                                                            |
| `description` | One line saying what the app is                                                                                                                                        |
| `category`    | The gallery category it belongs to                                                                                                                                     |
| `topics`      | A list of keywords                                                                                                                                                     |
| `headless`    | `true` for an API or MCP template, `false` for a website, as every template shipped today is                                                                           |
| `repository`  | The public repository holding the same template, `https://github.com/sovrium/<slug>-alternative`, or `https://github.com/sovrium/hello-world-template` for the starter |
| `archetype`   | The skeleton the template is built on: `tables-base`, `forms`, `automations` or `none` for a template with a tree of its own. `null` for the starter                   |
| `importFrom`  | The `sovrium import` tools whose data this template is made to receive, such as `["airtable"]`. Empty when it receives none                                            |
| `replaces`    | The earlier template names this template takes over from. Empty when it takes over from none                                                                           |

## Next

```bash
sovrium init my-app --template <slug>
cd my-app && sovrium dev app.yaml
```
