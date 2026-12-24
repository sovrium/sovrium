# Migrating Pages From Webflow

> Turn a Webflow site's code export into new Sovrium pages and forms offline, its layout read from the site stylesheet.

Use when the person asks: "move my Webflow site to Sovrium", "import our Webflow pages and contact form", "bring my Webflow colours and spacing across".

## Operation

```bash
sovrium import ./my-site.webflow.zip --config app.yaml          # preview
sovrium import ./my-site.webflow.zip --config app.yaml --write  # write the pages and their forms
sovrium design-system import ./my-site/css/my-site.webflow.css --from css --config app.yaml
```

In the Designer, choose **Export code** and download the ZIP. No script of the export reaches your config. The last command reads the stylesheet's variables, once unzipped, into your `design`. Refusals, keys and literal tokens are as on [Migrating Pages From Notion](/en/docs/cli-import-pages).

## What maps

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

## Constraints

- Layout comes from the site stylesheet's classes: flex direction and gap, grid columns, alignment, padding, maximum width. A length matching a `design.spacing` step is written as that step; others are listed under `offScale` with the nearest step. Breakpoints, colours, fonts and margins are not carried.
- Forms become `forms` entries with their inputs, labels, choices, required flags and messages, empty of submissions. Import them with the pages: `--only pages` leaves the `formRef` pointing at nothing, and the page is refused.
- Unmapped: dropdowns, navbars, sliders, lightboxes, embeds, custom code, lists and anything not in the table, with everything inside them; a link with no text or no usable target.
- Unbound: a Collection list arrives as an empty container. Import the collection from its CSV.
- Left behind: image files, listed at their export path (`../images/x.png` from `blog/post.html` is `/images/x.png`): put them under `public/` at that path. A path climbing out of the export keeps no source. A `data:` image is not carried; a remote URL is kept as written.

## Prove it live

After `--write`, `/about` renders the page, and its form saves a submission into the new responses table.
