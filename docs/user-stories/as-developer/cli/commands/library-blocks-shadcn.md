# Library Blocks That Mirror shadcn/ui Blocks

> **Feature Area**: CLI - Library
> **Schema**: `src/library/block/` (the `shadcnBlock` field of `src/library/manifest/define.ts`)
> **E2E Specs**: `specs/cli/commands/library-blocks-shadcn.spec.ts`
> **Companion Stories**: [`library.md`](./library.md) (`US-CLI-COMMANDS-LIBRARY`) — browsing and installing entries · [`library-blocks.md`](./library-blocks.md) (`US-CLI-COMMANDS-LIBRARY-BLOCKS`) — the application blocks · [`../library-catalogue.md`](../library-catalogue.md) (`US-CLI-LIBRARY-CATALOGUE`) — what every entry must satisfy
> **Decision**: [ADR-045](../../../../architecture/decisions/045-shadcn-as-the-design-system.md) (shadcn/ui is the design system)
> **Status**: `[~]` Partial — every criterion holds but 013 (`sidebar-06`); see "What is not built yet"

---

## Overview

shadcn/ui publishes **Blocks**: whole screens — a sign-in page, an app frame with its sidebar, a chart in its card — that `npx shadcn add login-03` copies into a project. Sovrium's library does the same with configuration: `sovrium library add block/login-03` copies the same screen, composed from the same parts, into the operator's config as a fragment they own. A block that mirrors a shadcn/ui Block keeps **shadcn's own id** (ids are never renamed), carries shadcn's description, and says which Block it mirrors in its `shadcnBlock` field, so an operator who read shadcn's gallery finds the same screen under the same name.

A mirrored block is a promise kept in three places, and every criterion below checks all three:

1. **The catalogue.** `sovrium library list --category shadcn` lists the block, and `sovrium library show block/<id> --format json` names the shadcn/ui Block it mirrors by shadcn's id.
2. **The install.** `sovrium library add block/<id>` writes a fragment that `sovrium validate` accepts once a page places the block.
3. **The page.** The running app draws the block with the `data-slot`s of the shadcn/ui family it belongs to — `card`, `field-group`, `sidebar`, `chart` — the same anatomy shadcn's own markup carries, read off the page rather than off a class or a pixel.

### Login (`login-01` … `login-05`)

Five sign-in screens on shadcn's five layouts: a card on the page ground (`-01`), the column beside a cover (`-02`), a card on a muted ground with the app mark (`-03`), one wide card split with a cover (`-04`), and a bare column (`-05`, which asks for an email and sends a sign-in link). Where shadcn draws its inputs, the block places the app's own sign-in form, so the engine checks the password and signs the reader in. A card-framed screen draws the card parts (`card`, `card-header`, `card-title`, `card-description`, `card-content`); every screen draws its column as a `field-group`.

### Signup (`signup-01` … `signup-05`)

The five sign-up screens on the same five layouts. When the app closes sign-up (`auth.allowSignUp: false`), the screen says so and links to sign-in instead of drawing a form nobody can submit — a state shadcn's Blocks do not have, because they hold no app behind them.

### Sidebar (`sidebar-01`, `-03`, `-06`, `-09`, `-10`, `-11`, `-13`, `-16`)

Eight app frames: sections as labelled groups (`-01`), sections with their pages as sub-menus (`-03`), section rows that open their pages as a menu with an opt-in card at the foot (`-06`), two nested sidebars, a rail of folders one icon wide beside the open folder's mail list, that fold to the rail alone (`-09`), a sidebar with badges and a page header (`-10`), a sidebar listing the changed files over a collapsible file tree (`-11`), a settings dialog holding the sidebar (`-13`), and a sidebar under a sticky site header with a user row (`-16`). Each draws shadcn's sidebar parts — `sidebar`, `sidebar-content`, `sidebar-group`, `sidebar-menu`, `sidebar-menu-item`, `sidebar-menu-button` — and, except the dialog, the `sidebar-trigger` and the breadcrumb of the inset header. The remaining shadcn sidebars (`-02`, `-04`, `-05`, `-07`, `-08`, `-12`, `-14`, `-15`) and `dashboard-01` are not mirrored.

`sidebar-11` is the one sidebar that reads data. Its Changes group lists three files with the letter version control gives each (`M`, `U`, `M`), as shadcn's does; its Files group is the `tree` component drawn over one of the operator's tables, where each record names its folder through a relationship back to the same table and a record with no folder is a root. The block reads `files` by default, through a `name` text field and a `parent` relationship, and each of the three names is a parameter. The tree opens on its first level, and the arrow keys open and close the rest.

### The chart gallery subset

shadcn's chart gallery holds seventy charts; the library mirrors one representative of each kind — area with a period (`chart-area-interactive`, the chart `dashboard-01` uses), bar (`chart-bar-default`), line (`chart-line-default`), pie (`chart-pie-simple`), donut (`chart-pie-donut`) and a tooltip chart (`chart-tooltip-default`) — plus `chart-scatter`, a Sovrium block with no shadcn counterpart. Each chart reads a table the operator already has, and is checked against a website's daily visits: one record per day with the visitors, the desktop and mobile split, and the browser most readers used. Each draws the card parts and shadcn's `chart` container. The radar and radial charts and the other gallery charts are not mirrored.

### Sovrium blocks beside the mirrors

Three blocks with no shadcn/ui Block counterpart sit beside the mirrors: `item` (a row of shadcn's `item` parts), `empty` (shadcn's empty state) and `table-static` (a table of fixed rows, for the console). Each says `shadcnBlock: null`, so an operator reading the catalogue knows there is nothing in shadcn's gallery to compare it with. `table-static` takes one `caption` parameter and ships shadcn's four demo invoice rows.

Three console blocks have no shadcn/ui Block counterpart either: `page-header` (the page's name as its one `h1` over a muted sentence, either line keepable for screen readers only), `tabs-line` (a page's sections under shadcn's `line` tabs) and `kit-specimen-frame` (a monospace config line over a bordered frame drawing one component). Each says `shadcnBlock: null` and is listed under `console`. A fourth, `questionnaire`, asks three questions one screen at a time with a count of how many remain, and saves the answers as one record of a table once the last screen is sent. It is the one console block that installs a form beside it: `library add` writes the form into `forms:` under the block's name, and the questionnaire sends through it with `formRef`, so the form's validation and permissions apply and nothing is saved before the last screen. Its parameters name the table and the three fields the answers go to, and the label of the send button.

---

## US-CLI-COMMANDS-LIBRARY-BLOCKS-SHADCN: Library Blocks That Mirror shadcn/ui Blocks

**As a** developer who knows shadcn/ui's Blocks,
**I want to** install the same sign-in, sign-up, app-frame and chart screens from Sovrium's library under shadcn's own ids,
**so that** a screen I picked in shadcn's gallery arrives in my config as the same composition, validated and drawn with the same parts.

### Acceptance Criteria

| Spec ID                       | Criterion                                                                                                                                                                                                                                                                                             | Status |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-LIBRARY-BLOCKS-SHADCN-001 | `login-01` is listed under shadcn as the mirror of shadcn's `login-01`, installs, validates and draws the sign-in card                                                                                                                                                                                | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-002 | `login-02` is listed under shadcn as the mirror of shadcn's `login-02`, installs, validates and draws the form column with no card                                                                                                                                                                    | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-003 | `login-03` is listed under shadcn as the mirror of shadcn's `login-03`, installs, validates and draws the welcome card                                                                                                                                                                                | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-004 | `login-04` is listed under shadcn as the mirror of shadcn's `login-04`, installs, validates and draws the wide card split with its cover                                                                                                                                                              | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-005 | `login-05` is listed under shadcn as the mirror of shadcn's `login-05`, installs, validates and draws the email-link form with no password field                                                                                                                                                      | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-006 | `signup-01` is listed under shadcn as the mirror of shadcn's `signup-01`, installs, validates and draws the sign-up card                                                                                                                                                                              | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-007 | `signup-02` is listed under shadcn as the mirror of shadcn's `signup-02`, installs, validates and draws the form column with no card                                                                                                                                                                  | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-008 | `signup-03` is listed under shadcn as the mirror of shadcn's `signup-03`, installs, validates and, once sign-up is closed, draws the closed notice in its card                                                                                                                                        | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-009 | `signup-04` is listed under shadcn as the mirror of shadcn's `signup-04`, installs, validates and draws the wide card split with its cover                                                                                                                                                            | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-010 | `signup-05` is listed under shadcn as the mirror of shadcn's `signup-05`, installs, validates and draws the bare sign-up column                                                                                                                                                                       | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-011 | `sidebar-01` is listed under shadcn as the mirror of shadcn's `sidebar-01`, installs, validates and draws the sections as labelled sidebar groups                                                                                                                                                     | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-012 | `sidebar-03` is listed under shadcn as the mirror of shadcn's `sidebar-03`, installs, validates and draws each section's pages as a sidebar sub-menu                                                                                                                                                  | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-013 | `sidebar-06` is listed under shadcn as the mirror of shadcn's `sidebar-06`, installs, validates and draws each section row as a sidebar menu button                                                                                                                                                   | [ ]    |
| CLI-LIBRARY-BLOCKS-SHADCN-014 | `sidebar-10` is listed under shadcn as the mirror of shadcn's `sidebar-10`, installs, validates and draws the sidebar with its badge and the page title                                                                                                                                               | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-015 | `sidebar-13` is listed under shadcn as the mirror of shadcn's `sidebar-13`, installs, validates and opens the settings dialog holding the sidebar                                                                                                                                                     | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-016 | `sidebar-16` is listed under shadcn as the mirror of shadcn's `sidebar-16`, installs, validates and draws the sidebar with its sub-menus and user row                                                                                                                                                 | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-017 | `chart-area-interactive` installs over a visits table, validates and draws the stacked areas in a card under a period selector, with a legend naming both fields                                                                                                                                      | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-018 | `chart-bar-default` installs over a visits table, validates and draws the visitors summed by month as bars in a card                                                                                                                                                                                  | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-019 | `chart-line-default` installs over a visits table, validates and draws the visitors summed by month as a line in a card                                                                                                                                                                               | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-020 | `chart-pie-simple` installs over a visits table, validates and draws the visitors shared by browser as a pie in a card                                                                                                                                                                                | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-021 | `chart-pie-donut` installs over a visits table, validates and draws the browser shares as a donut in a card                                                                                                                                                                                           | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-022 | `chart-tooltip-default` installs over a visits table, validates and, when the reader points at a day, names both of its figures in the chart tooltip                                                                                                                                                  | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-023 | `chart-scatter` installs over a visits table, validates and draws the desktop figure against the mobile one in a card                                                                                                                                                                                 | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-024 | The six chart mirrors are listed under shadcn by their shadcn ids, and `chart-scatter` states it has no shadcn counterpart                                                                                                                                                                            | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-025 | A mirrored block installs by the bare shadcn id (`sovrium library add login-03`), as `npx shadcn add login-03` does                                                                                                                                                                                   | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-026 | `item` installs, states it has no shadcn counterpart, and draws a row of shadcn's item parts                                                                                                                                                                                                          | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-027 | `empty` installs, states it has no shadcn counterpart, and draws shadcn's empty state parts                                                                                                                                                                                                           | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-028 | `table-static` is listed under console, states it has no shadcn counterpart, and draws a static table                                                                                                                                                                                                 | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-029 | `sidebar-11` is listed under shadcn as the mirror of shadcn's `sidebar-11`, installs over a files table, validates and draws the changed files over a file tree whose branches open with the arrow keys                                                                                               | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-030 | `page-header` is listed under console, has no shadcn counterpart, installs, validates and draws the `h1` and its sentence; `titleVisibility: sr-only` keeps the `h1` as the heading, clipped                                                                                                          | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-031 | `tabs-line` is listed under console, has no shadcn counterpart, installs, validates and draws a tab list in the `line` variant whose tabs switch the panels                                                                                                                                           | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-032 | `kit-specimen-frame` is listed under console, has no shadcn counterpart, installs, validates and draws the monospace label over the bordered frame holding the button                                                                                                                                 | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-033 | `questionnaire` is listed under console, has no shadcn counterpart, installs with its form, validates, walks its three screens (a choice moves on by itself, the last screen offers Previous, Skip and the send button) and saves the three answers as one record once sent, then says they were sent | ✅     |
| CLI-LIBRARY-BLOCKS-SHADCN-034 | `sidebar-09` is listed under shadcn as the mirror of shadcn's `sidebar-09`, installs, validates and draws the folder rail beside the mail list; the sidebar trigger folds it to the rail, the folders staying and the mail list going out of view                                                     | ✅     |

### What is not built yet

`sidebar-06` (013) draws its section rows as bare menu triggers outside the `sidebar` component, so none is a `sidebar-menu-button` in a `sidebar-menu`, where shadcn puts each one: `dropdown-menu` always stamps its own `dropdown-menu-trigger` and ignores an authored `data-slot`, and a sidebar entry cannot open a menu. The capability it needs is `APP-PAGES-SIDEBAR-MENU-001` in `US-PAGES-NAVIGATION-SIDEBAR-GROUPS`.

The auth form the login and signup mirrors place draws email and password with a label each. It takes no per-field description, no full-name or confirm-password field and no email-only sign-up, and a social button always names its provider (Google, GitHub, Microsoft, Slack or GitLab).

### Implementation References

- **Entries**: `src/library/block/login-0*.ts`, `signup-0*.ts`, `sidebar-*.ts`, `chart-*.ts`, `page-header.ts`, `tabs-line.ts`, `kit-specimen-frame.ts`, `questionnaire.ts`
- **Shared parts**: `src/library/kit/login-block-kit.ts`, `login-block-parts.ts`, `navigation-block-kit.ts`, `chart-block-kit.ts`
- **E2E Spec**: `specs/cli/commands/library-blocks-shadcn.spec.ts`

## Regression Tests

| Spec ID                                        | Workflow                                                                                           | Status |
| ---------------------------------------------- | -------------------------------------------------------------------------------------------------- | ------ |
| `CLI-LIBRARY-BLOCKS-SHADCN-REGRESSION`         | A developer builds sign-in, sign-up, app-frame and analytics pages from the mirrored shadcn blocks | `[x]`  |
| `CLI-LIBRARY-BLOCKS-SHADCN-PENDING-REGRESSION` | A developer installs sidebar-06 beside the shipped mirrors (013; folds in when green)              | `[ ]`  |

---

## Coverage Summary

| User Story                            | Title                                       | Spec Count         | Status  |
| ------------------------------------- | ------------------------------------------- | ------------------ | ------- |
| US-CLI-COMMANDS-LIBRARY-BLOCKS-SHADCN | Library Blocks That Mirror shadcn/ui Blocks | 34 + 2 regressions | Partial |

---
