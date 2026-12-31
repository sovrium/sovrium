# Hello World — design target

`src/templates/hello-world/` is the starter: one page at `/` that says the app runs on the address it
was opened at, shows the lines of `config/pages/home.yaml` that make it, links the documentation and
the templates under "Next steps", and goes away once a page of its own lands at `/`. A 404 page names
the address asked for (`Nothing at $app.path yet.`), says to add a page in `config/pages/` and list
it in `app.yaml`, and gives the way back. The scheme follows the system, and "Built with Sovrium"
appears once, as a footer line.

The pages, the design and the workflow each have their own file under `config/` (DEC-2173 A1). Where a
board reads `app.yaml`, the page says `config/pages/home.yaml`.

|               |                                                                                     |
| ------------- | ----------------------------------------------------------------------------------- |
| Live demo     | `hello-world.demo.sovrium.com`                                                      |
| Local         | `bun run app:template hello-world` · no sign-in                                     |
| Stories       | [`stories.md`](stories.md), proved by `specs/templates/hello-world/`                |
| Design tokens | [`design/design.yaml`](design/design.yaml), a minimal system                        |
| Boards        | [Sovrium Templates](../canvas/README.md), page **Hello World**                      |
| Board map     | [`parity/board-map.json`](parity/board-map.json): which board draws which live page |

## 1. Must-haves

What a person expects from the first page after `sovrium init`, read from the starters of
`create-next-app`, Vite, Astro and Rails: each row is something most of them do.

| #   | Must-have                                        | How the template does it                                              |
| --- | ------------------------------------------------ | --------------------------------------------------------------------- |
| 1   | A page served at `/` on first run                | the template's own page                                               |
| 2   | Says plainly that it works                       | the heading, "Your app is running."                                   |
| 3   | Names the framework                              | the footer line                                                       |
| 4   | Names the file to edit                           | the sentence and the code block, both naming `config/pages/home.yaml` |
| 5   | One link to the documentation                    | the first of the "Next steps"                                         |
| 6   | One link to the next step                        | the second, to the templates                                          |
| 7   | Dark mode follows the system                     | `colorScheme: system`                                                 |
| 8   | The terminal names the command and the local URL | the CLI                                                               |
| 9   | Disappears when real content lands               | the first page written at `/` replaces it                             |
| 10  | Page metadata set                                | the page's `meta`                                                     |

## 2. Information architecture

One persona, the **developer** who just ran `sovrium init`, and one page.

| Page | Job it proves                                                   | Component types        | Data | Persona   |
| ---- | --------------------------------------------------------------- | ---------------------- | ---- | --------- |
| `/`  | It runs, this file is the page, where to read, what to try next | text, code, list, link | none | developer |

## 3. Demo storyline

1. **First run**: "Your app is running.", the lines of `config/pages/home.yaml` that are the page,
   the documentation, the templates.
2. **The first edit**: the heading changed in `config/pages/home.yaml` and saved while `--watch` runs; the page
   reloads with the new heading.
3. **A route that does not exist yet**: `/about` answers 404 and links back to the start.

## 4. Design choices

| Choice             | Decision                                                                                                       |
| ------------------ | -------------------------------------------------------------------------------------------------------------- |
| Accent             | a navy (`design.colors.primary`), inked once: the edge and icon of "Read the documentation"                    |
| Corners            | standard 4 / 8 / 12 (`design.radius`)                                                                          |
| What the page says | that it runs, which file it is, and two links; not a greeting                                                  |
| Showing a reload   | the page changes on save under `--watch`; there is no notice                                                   |
| When it disappears | replaced by the first page at `/`; it is not hidden by environment                                             |
| At 390 px          | the same components; the code block keeps its lines and scrolls sideways                                       |
| Scheme             | follows the system; every colour role is repeated in `darkColors`                                              |
| No button          | the code block's copy button is off (`copy: false`), since the reader edits those lines where they already are |
