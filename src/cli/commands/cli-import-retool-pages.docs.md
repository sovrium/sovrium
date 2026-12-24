# Migrating Pages From Retool Classic Apps

> Turn a Retool classic app's ToolScript export into new Sovrium pages offline, with every expression and query listed for you to rebind.

Use when the person asks: "move our Retool app to Sovrium", "import the inventory tool we built in Retool", "why is the imported Retool table empty?".

## Operation

```bash
sovrium import ./inventory.zip --from retool-classic --config app.yaml          # preview
sovrium import ./inventory.zip --from retool-classic --config app.yaml --write  # write the pages
```

In the app's editor, open **App actions** and choose **Export to Toolscript ZIP** (Retool Cloud, or self-hosted from 3.6.0). Name the tool with `--from retool-classic`, since the ZIP carries no signature. Refusals, keys and literal tokens are as on [Migrating Pages From Notion](/en/docs/cli-import-pages).

## What maps

| In Retool                                                | In Sovrium                                                                                 |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| a screen                                                 | a new page named after the screen's id in kebab-case (`addInventory` is `add-inventory`)   |
| the screen's URL slug                                    | the page's path; with no slug, `/<name>`. The app's start screen is not moved to `/`       |
| the shared header                                        | written at the top of every page, since a migration creates no template                    |
| a container with one view; a stack                       | a `container`; a `flex`                                                                    |
| a container with several views                           | a `tabs`, one panel per view, labelled by the view's label                                 |
| text, button, table, divider, alert                      | `text`, `button`, `table` (with no data source), `separator`, `alert`                      |
| a link, an image                                         | a `link` with its label, an `image`; a link's target and an image's source are not carried |
| a form and its text, number, select and text-area fields | an unbound `form` node holding the fields and its submit button                            |

Components sharing a row become a 12-column `grid`; one alone at a row's right end is aligned to the end. Row heights are not carried. A form arrives unbound, since a Retool form posts to a query.

## Constraints

- Refused: a ZIP without `main.rsx` and a `metadata.json` of ToolScript version `1.0.0`, a pre-ToolScript export, or a JSON app export.
- Unbound expressions: every `{{ }}` expression, such as `{{ getInventory.data }}`, listed with its node and never translated. A braced setting such as `{{ showStepper: true }}` is not listed.
- Unmapped: charts, the header's navigation, list and grid views, custom components, HTML, IFrame, integrations, and a key-value list fed by an expression.
- Left behind: each query, named with the SQL file holding its body.

## Prove it live

The preview lists one page per screen and each unbound expression with its node; after `--write`, `/add-inventory` renders.
