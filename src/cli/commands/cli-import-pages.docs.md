# Migrating Pages From Another Tool

> Turn the pages of a Notion export, a Webflow site export or a Retool classic app into new Sovrium pages, offline: every block mapped to a kit component, every node with a fresh key, and everything that could not be carried listed for you to finish.

The import reads the export file only: no API is called, nothing is fetched, and nothing in it runs. It follows the two stages of [Migrating From Another Tool](/en/docs/cli-import).

```bash
sovrium import ./notion-export.zip --config app.yaml          # preview: prints the report, writes nothing
sovrium import ./notion-export.zip --config app.yaml --json   # the report as one JSON document
sovrium import ./notion-export.zip --config app.yaml --write  # write the pages
```

Imported text always stays text. A word that looks like a page token (`$app.name`, `$query.q`, `$t:greeting`) is written with a backslash before the `$`, and listed in `pages.literalTokens`.

Every node gets a `key` such as `text-3`, unique on its page and stable across runs, so the pages can round-trip through the design tools.

:::details When an import is refused

- **A page whose name or path your config already holds.** The existing page is never touched. Under `--write`, any refusal stops the whole write.
- **No page, more than 2,000 pages, a page nested too deep, or an entry whose path leaves the archive.**
- **A ZIP that expands past 512 MB or holds more than 20,000 files.** Export the workspace in parts.

:::

## From Notion

In Notion, choose **Export**, then **HTML**, with **Include subpages** on. A **Markdown & CSV** export works when the ZIP holds no HTML page, but loses some blocks. Pass the ZIP as Notion gives it (`Export-<id>-Part-1.zip`), or the download wrapping it. Notion's databases are covered by [Migrating From Airtable and Notion](/en/docs/cli-import-airtable-notion).

| In Notion                         | In Sovrium                                                                                                        |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| a page                            | a new page, named after its title (`Team Handbook` is `team-handbook`)                                            |
| a sub-page                        | a page of its own under its parent's path, and a `link` where it sat (after the list, when it sat in a list item) |
| heading 1, 2, 3, paragraph, quote | a `text` node at `h1`, `h2`, `h3`, `p`, `blockquote`                                                              |
| callout                           | an `alert`; its icon is not carried                                                                               |
| toggle                            | a `collapsible`, its summary as the trigger label                                                                 |
| divider, code, table of contents  | a `separator`, a `code` block shown as text, a `toc`                                                              |
| columns                           | a `grid` of equal columns, each column a `container`                                                              |
| image                             | an `image`, its caption as the alternative text                                                                   |

Two pages with the same title keep distinct names: the second takes the start of its Notion id.

:::details What Notion pages report instead

The report's `pages` section lists what is yours to finish; nothing is approximated.

- **Unmapped blocks**: list items, simple tables, equations, bookmarks, embeds, videos, attached files, unknown blocks, and a toggle with an empty summary.
- **Unbound mentions** of a person, date or page keep their text and are listed. An inline equation is written as TeX between dollars.
- **Left behind**: an inline database, named with its CSV (`…_all.csv` when present); a linked view, whose stub page is not written; a full-page database, with its row pages counted. Images are referenced at their export path under your `public/` folder: copy them there.
- **Off the scale**: columns of unequal widths or more than twelve. The grid is written without a column count.
- **Forms**: Notion exports none; an HTML form in a page is unmapped.

:::

## From Webflow

In the Designer, choose **Export code** (a paid Workspace plan feature) and download the ZIP. No script of the export reaches your config.

```bash
sovrium import ./my-site.webflow.zip --config app.yaml          # preview
sovrium import ./my-site.webflow.zip --config app.yaml --write  # write the pages and their forms
```

| In Webflow                             | In Sovrium                                                                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------------------ |
| a page (`about.html`)                  | a new page (`about` at `/about`); `index.html` is `home` at `/`, `blog/index.html` is at `/blog` |
| a section, a container                 | a `container`                                                                                    |
| a Div Block                            | a `flex` or a `grid` when its class sets that display, a `container` otherwise                   |
| a horizontal or vertical stack, a grid | a `flex` (a column for a vertical one), a `grid`                                                 |
| a Text Block                           | a `text` paragraph: a class such as `h3` styles it, it does not make it a heading                |
| a heading, a paragraph, a quote        | a `text` node at the heading's own level, `p`, `blockquote`                                      |
| a button, a link                       | a `button`, a `link`; a link to another page of the site points at its new path                  |
| an image                               | an `image`, its alternative text kept                                                            |
| a rich text block                      | its headings, paragraphs and quotes, each mapped on its own                                      |
| a tab set                              | `tabs`, its tab links naming the panels                                                          |
| a form                                 | a form of your app, and a `form` node on the page naming it                                      |

**Layout** comes from the site stylesheet's classes: flex direction and gap, grid columns, alignment, padding, maximum width. A length matching a `design.spacing` step is written as that step; others are listed under `offScale` with the nearest step. Breakpoints, colours, fonts and margins are not carried.

**Forms** become `forms` entries with their inputs, labels, choices, required flags and messages, empty of submissions. Import them with the pages: `--only pages` leaves the `formRef` pointing at nothing, and the page is refused.

**Variables** live in the site stylesheet. Once unzipped, read them into your `design` with:

```bash
sovrium design-system import ./my-site/css/my-site.webflow.css --from css --config app.yaml
```

:::details What Webflow pages report instead

- **Unmapped**: dropdowns, navbars, sliders, lightboxes, embeds, custom code, lists and anything not in the table, with everything inside them. Also a link with no text or no usable target.
- **Unbound**: a Collection list arrives as an empty container. Import the collection from its CSV.
- **Left behind**: image files, listed at their export path (`../images/x.png` from `blog/post.html` is `/images/x.png`). Put them under `public/` at that path. A path climbing out of the export keeps no source. A `data:` image is not carried; a remote URL is kept as written.

:::

## Retool classic apps

In the app's editor, open **App actions** and choose **Export to Toolscript ZIP** (Retool Cloud, or self-hosted from 3.6.0). Name the tool, since the ZIP carries no signature:

```bash
sovrium import ./inventory.zip --from retool-classic --config app.yaml          # preview
sovrium import ./inventory.zip --from retool-classic --config app.yaml --write  # write the pages
```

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

:::details What Retool reports instead, and what it refuses

- **Refused**: a ZIP without `main.rsx` and a `metadata.json` of ToolScript version `1.0.0`, a pre-ToolScript export, or a JSON app export.
- **Unbound expressions**: every `{{ }}` expression, such as `{{ getInventory.data }}`, listed with its node and never translated. A braced setting such as `{{ showStepper: true }}` is not listed.
- **Unmapped**: charts, the header's navigation, list and grid views, custom components, HTML, IFrame, integrations, and a key-value list fed by an expression.
- **Left behind**: each query, named with the SQL file holding its body.

:::
