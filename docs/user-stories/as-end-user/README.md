# End User Stories

User stories in this directory describe features from the **end user's perspective** — the person using a Sovrium-built application at runtime, NOT the developer configuring it.

## Distinction from Other Roles

| Role               | Directory            | Perspective                                           | Example                                                 |
| ------------------ | -------------------- | ----------------------------------------------------- | ------------------------------------------------------- |
| **Developer**      | `as-developer/`      | Configures the application via YAML/TypeScript schema | "As a developer, I want to define a table component..." |
| **Business Admin** | `as-business-admin/` | Manages users, monitors activity, views analytics     | "As an admin, I want to create user accounts..."        |
| **End User**       | `as-end-user/`       | Uses the built application at runtime                 | "As an end user, I want to filter records..."           |

## Features in This Directory

| Feature              | File                                          | Description                                                          |
| -------------------- | --------------------------------------------- | -------------------------------------------------------------------- |
| Runtime Views        | `pages/data-components/runtime-views.md`      | Narrow a data component with search, filters and sorts for one visit |
| CSV Import/Export    | `pages/data-components/csv-import-export.md`  | Import and export table data as CSV                                  |
| View State           | `pages/data-components/view-state.md`         | A grid comes back as the reader left it, on any device               |
| Clipboard Operations | `pages/interactivity/clipboard-operations.md` | Copy and paste rows from spreadsheets                                |
| Analytics Opt-Out    | `pages/interactivity/analytics-opt-out.md`    | Turn the measurement of one's own visits off and on                  |
| Signing Surface      | `signatures/signing-surface.md`               | Sign a document from the link received                               |

The command palette is described from the developer's side, in
[`as-developer/pages/command-palette.md`](../as-developer/pages/command-palette.md).

## Key Architectural Decision

See **DEC-268** in `decisions.md` (it supersedes DEC-017): a lasting view is config declared on the
table by the developer; an end user's search, filters and sorts last for the visit and are stored
nowhere.
