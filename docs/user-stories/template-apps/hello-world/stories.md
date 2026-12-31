# Hello World template — the first page after init

> **Feature Area**: Templates - Hello World
> **Config**: `src/templates/hello-world/app.yaml` (+ `config/`)
> **Design target**: [README.md](README.md) (§2 information architecture, §3 storyline) · fixture `../canvas/generator/scenes/hello-world.mjs`
> **E2E Specs**: `specs/templates/hello-world/hello-world.spec.ts`

---

## Overview

`sovrium init --template hello-world` scaffolds a starter: one page to begin from, in the files
every app has (DEC-2173, amendment A1). This file is its behavioural contract: what a developer who
has just run `sovrium init` sees when the app boots, and what the page tells them to do next. The
design target (the boards, the tokens, the brand prose) lives beside it in `README.md` and `design/`;
nothing here restates a pixel.

The page is the board fixture, except for the names of the files: the boards show the app as one
file. It says the app runs, shows the lines of `config/pages/home.yaml` that ARE the page,
links the documentation and the templates, and says it goes away once the developer writes a page of
their own at `/`. The template has no database content, no accounts and no seed. Its `app.yaml`
holds the name of the app and the list of its files: the two pages, the design and one automation,
each in its own file under `config/`. It ships in YAML only (DEC-905): `sovrium init --typescript` and
the manual's TypeScript article teach the TypeScript syntax.

What the template proves, and what it deliberately does not:

- It proves a first page that works as a first step: it says plainly that the app runs, names the
  file to edit, offers one link to read and one link to try next, follows the system's colour
  scheme, and answers a route that does not exist yet with the way back.
- Each criterion asserts the template's CONFIGURATION — its page and its copy — never a platform
  primitive on its own. That `sovrium init` copies the template, or that a config file validates,
  is proven by the platform's own CLI stories; here it is proven that this template's config boots
  to the page the boards draw.
- The "Reloaded" notice after a save (frame B) is drawn but not captured by any criterion. Hiding
  the page in production is not targeted.

---

## US-TEMPLATE-HELLO-WORLD-001: The first page after init

**As a** developer who has just run `sovrium init`,
**I want to** open the app and read that it runs, which file is the page, and where to go next,
**so that** my first edit is obvious and I never wonder whether the install worked.

**Status**: `[x]` Complete

### Storyline

1. **First run** — "Your app is running.", the lines of `config/pages/home.yaml` that are the page,
   the documentation, the templates, and when the page goes away.
2. **A route that does not exist yet** — `/about` answers 404 and says how to add it.

### Acceptance Criteria

| Spec ID                             | Criterion                                                                                                                                                           | Status |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-TEMPLATE-HELLO-WORLD-001        | The template validates, boots, and serves its first page to a visitor, headed "Your app is running."                                                                | ✅     |
| APP-TEMPLATE-HELLO-WORLD-002        | The first page says it runs and is built with Sovrium, names config/pages/home.yaml as the page, and shows the lines of that file that are the page in a code block | ✅     |
| APP-TEMPLATE-HELLO-WORLD-003        | The first page offers exactly two next steps, the documentation and the templates, says when it goes away, and carries no button without an action                  | ✅     |
| APP-TEMPLATE-HELLO-WORLD-004        | The first page follows the system colour scheme, reading in the dark ink when the system is dark, and prints "Built with Sovrium" once                              | ✅     |
| APP-TEMPLATE-HELLO-WORLD-005        | A route that does not exist yet answers 404 with a page that says how to add it, a file in config/pages/ listed in app.yaml, and links back to the start            | ✅     |
| APP-TEMPLATE-HELLO-WORLD-006        | The missing-route page names the route the visitor asked for                                                                                                        | ✅     |
| APP-TEMPLATE-HELLO-WORLD-007        | The notes a scaffolded project receives tell the developer to start the app with `sovrium dev app.yaml`, which reloads the page on save                             | ✅     |
| APP-TEMPLATE-HELLO-WORLD-REGRESSION | The storyline runs end to end: the first page, its code and its two next steps, the dark scheme, a missing route                                                    | ✅     |

### Implementation Notes

- The spec boots `src/templates/hello-world/app.yaml` itself with a private data directory; it needs
  no seed.
- The lines the code block shows are lines of `config/pages/home.yaml` (`name: home`, `path: /`,
  `components:`, `type: text`, `element: h1`, `content: Your app is running.`).
- Criterion 007 reads the notes `sovrium init --template hello-world` writes in the project, whose
  Commands section names `sovrium dev app.yaml`; the template checks in no README of its own
  (DEC-903).
- "Built with Sovrium" is the app's `badge`, set to its footer form in `app.yaml`: a line after the
  page, printed once (criterion 004).
- The missing-route page is a page at `/404`, in `config/pages/not-found.yaml`. Its heading reads the
  requested route from `$app.path` (criterion 006).

### Implementation References

- Template config: `src/templates/hello-world/app.yaml`, `src/templates/hello-world/config/`
- Board fixture every line comes from, the names of the files apart: `docs/user-stories/template-apps/canvas/generator/scenes/hello-world.mjs`
- E2E spec: `specs/templates/hello-world/hello-world.spec.ts`
