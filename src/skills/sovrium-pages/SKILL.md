---
name: sovrium-pages
description: 'Use when creating, redesigning or polishing the pages of a Sovrium app: routes, layouts, page access, components, data binding, forms, mobile and dark mode, empty and error states, the words on the page. Triggers include "add a page", "make this page look better", "landing page", "dashboard", "form", "mobile layout", "rewrite the copy", and "design first", "mock it up" or "prototype it before building". Not for the app-wide look, tokens or brand (`sovrium-design`), nor discoverability (`sovrium-seo-geo`).'
license: BSL-1.1
metadata:
  author: sovrium
  version: '2.0.0'
---

# Sovrium pages

A page is configuration: catalogue components, data from bindings, the look from `design`.

## Asked to design first?

"Design first", "mock it up": do not edit `pages` or plan in chat. Declare any table or form the design needs, run `sovrium validate`, then export the canvas: `sovrium design-system <config> --format bundle --pages --prototype=app --output <dir>`. Read its `project/SOVRIUM.md` before touching a board. Write nothing to `pages` until the person approves the boards. Then import: `sovrium design-system import <dir> --pages --config <config> --dry-run --json`, fix each refusal, run it with `--write`, and check the app. Detail: [references/canvas-loop.md](references/canvas-loop.md). Without a terminal, say you cannot draw it here; offer `add_page`.

## Start with an operation

A list, board, calendar or form page of one kind of thing is one `add_page` call (`sovrium-app`). It binds the data and sets who may open it. Answer by its `status`.

Any other page: with only the operations, say plainly you cannot build it here. In a terminal, edit `pages` under `sovrium-app`'s developer loop: edit, `sovrium validate`, `sovrium dev`, check in the browser.

## Rules

- There is no `hero`, `section` or `navbar` type. Compose from `container`, `flex`, `grid`, `text`, `image`, `button`, `card`.
- Bind lists, tables and charts to data; never type sample rows.
- A bound component refreshes itself. Never add a refresh setting.
- To add a record from a page: declare the form in `forms` with `submitTo.table`, then place a `form` component with `formRef: <name>`. A page `form` never creates a row on its own.
- Who may open a page is its `access` (refused: 404), never a hidden link.
- Shared chrome goes in a `layout`.
- Use the app's tokens; never a colour, size or font on a component. A new colour or font is `sovrium-design`.
- A look `design` does not hold ("glassy") is a question first, not a spec to copy.
- Every list has empty, no-results, loading and error states. Every form field has a visible label.
- Words in the app's voice; one term per concept.

## Verify: one bounded pass

Check each changed page once, fix in one batch, then at most one more pass:

- 375, 768 and 1280 px: no sideways scroll.
- Dark scheme: everything readable.
- Keyboard: every control reachable, focus visible.
- Empty and error states shown.
- As the intended role, and as one that must get 404.

No browser? Never report the pass done: list each check owed.

End with `Decisions to record: <title — touches>`, or `Decisions to record: none`.

## References

- [references/canvas-loop.md](references/canvas-loop.md): the design-first loop in full.
- [references/page-config.md](references/page-config.md): routes, components, data, forms.
- [references/critique.md](references/critique.md): the browser pass and its heuristics.
- [references/design-plan.md](references/design-plan.md): planning a page.
- [references/states-and-forms.md](references/states-and-forms.md): states.
- [references/copy.md](references/copy.md): the words on a page.
- [references/anti-slop.md](references/anti-slop.md): generic patterns.
- [references/accessibility.md](references/accessibility.md): accessibility.
- [references/data-dense.md](references/data-dense.md): tables and dashboards.
- [references/component-catalogue.generated.md](references/component-catalogue.generated.md): components.
- [references/sources.md](references/sources.md): sources.
