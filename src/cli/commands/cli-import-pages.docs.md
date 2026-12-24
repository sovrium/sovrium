# Migrating Pages From Notion

> Turn the pages of a Notion export into new Sovrium pages offline, each block mapped to a component and everything that could not be carried listed for you to finish.

Use when the person asks: "bring our Notion wiki across as pages", "import the team handbook from Notion", "what didn't come over from my Notion pages?".

## Operation

```bash
sovrium import ./notion-export.zip --config app.yaml          # preview: prints the report, writes nothing
sovrium import ./notion-export.zip --config app.yaml --json   # the report as one JSON document
sovrium import ./notion-export.zip --config app.yaml --write  # write the pages
```

In Notion, choose **Export**, then **HTML**, with **Include subpages** on. A **Markdown & CSV** export works when the ZIP holds no HTML page, but loses some blocks. Pass the ZIP as Notion gives it (`Export-<id>-Part-1.zip`), or the download wrapping it. The import reads the file only: no API is called, nothing is fetched, nothing in it runs. Notion databases: [Migrating From Notion](/en/docs/cli-import-notion). Other exports: [Webflow](/en/docs/cli-import-webflow-pages), [Retool classic](/en/docs/cli-import-retool-pages).

## What maps

| In Notion                         | In Sovrium                                                             |
| --------------------------------- | ---------------------------------------------------------------------- |
| a page                            | a new page, named after its title (`Team Handbook` is `team-handbook`) |
| a sub-page                        | a page under its parent's path, and a `link` where it sat              |
| heading 1, 2, 3, paragraph, quote | `text` at `h1`, `h2`, `h3`, `p`, `blockquote`                          |
| callout                           | an `alert`; its icon is not carried                                    |
| toggle                            | a `collapsible`, its summary as the trigger label                      |
| divider, code, table of contents  | `separator`, a `code` block shown as text, `toc`                       |
| columns                           | a `grid` of equal columns, each a `container`                          |
| image                             | an `image`, its caption as the alternative text                        |

- A sub-page that sat in a list item gets its `link` after the list.
- Two pages with the same title keep distinct names: the second takes the start of its Notion id.
- Every node gets a `key` such as `text-3`, unique on its page and stable across runs, so the pages can round-trip through the design tools.
- Imported text stays text: a word that looks like a page token (`$app.name`, `$query.q`, `$t:greeting`) gets a backslash before the `$`, listed in `pages.literalTokens`.

## Constraints

- The report's `pages` section lists what is yours to finish; nothing is approximated. Unmapped: list items, simple tables, equations, bookmarks, embeds, videos, attached files, unknown blocks, a toggle with an empty summary, and an HTML form in a page (Notion exports no form).
- Unbound mentions of a person, date or page keep their text and are listed. An inline equation is written as TeX between dollars.
- Left behind: an inline database, named with its CSV (`…_all.csv` when present); a linked view, whose stub page is not written; a full-page database, with its row pages counted. Images are referenced at their export path under your `public/` folder: copy them there.
- Off the scale: columns of unequal widths or more than twelve; the grid is written without a column count.
- Refused: a page whose name or path your config already holds; the existing page is never touched, and under `--write` any refusal stops the whole write.
- Refused: no page, more than 2,000 pages, a page nested too deep, or an entry whose path leaves the archive; a ZIP that expands past 512 MB or holds more than 20,000 files (export the workspace in parts).

## Prove it live

After `--write`, `/team-handbook` renders the page with its headings, and each sub-page opens from its link.
