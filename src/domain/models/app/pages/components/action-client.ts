/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/*
 * The Action variants the browser resolves on its own — `navigate`, `toast`,
 * `openSheet`, `openImport`, `openEmailExport`, `openPrint`, `fill`, `seek`, `clipboard` and `print`. None of them invokes an engine
 * operation, which is what separates them from the variants in
 * `action-operations.ts` and from the arbitrary HTTP call in `action-fetch.ts`.
 */

import { Schema } from 'effect'
import { ActionResponseSchema, ToastVariantSchema } from './action-response'

/**
 * Navigate Action
 *
 * Pure navigation primitive — first-class for callers (e.g. Kanban card
 * `onClick`) that just want to move the user to a new page without a
 * mutation side-effect. `crud` actions can already navigate via their
 * `onSuccess.navigate` response, but that path is overloaded with a
 * mutation; this variant is the navigate-only shape.
 *
 * `path` supports `$record.X` substitution at render time so
 * row-bound elements (cards, table rows) can navigate to a per-record
 * destination.
 *
 * @example
 * ```yaml
 * # Card onClick to record detail
 * onClick:
 *   type: navigate
 *   path: '/tasks/$record.id'
 *
 * # Static path
 * onClick:
 *   type: navigate
 *   path: '/dashboard'
 * ```
 */
export const NavigateActionSchema = Schema.Struct({
  type: Schema.Literal('navigate').annotate({
    description: 'Which kind of action this is. It decides which of the other keys apply.',
  }),
  /** Destination URL path. Supports `$record.X` substitution. */
  path: Schema.String.annotate({
    description:
      'Destination address. A $record.X value inside a written path is one segment of it; a path that is one $record.X reference follows the address its record holds, a page of the app in place and another site in a new tab; mailto: and tel: may be written in front of a value.',
  }),
  /**
   * Open the destination in a new tab, opened with `noopener,noreferrer` so it
   * gets no handle on the page that opened it.
   */
  openInNewTab: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Opens the address in a new tab instead of leaving the page. The new tab gets no handle on this one.',
      examples: [true],
    })
  ),
  /** Optional success handler (rarely used for pure navigation). */
  onSuccess: Schema.optional(ActionResponseSchema),
  /** Optional error handler (e.g. router rejection). */
  onError: Schema.optional(ActionResponseSchema),
}).annotate({
  title: 'Navigate Action',
  description: 'Pure navigation action, with no mutation side-effect',
})

/**
 * Toast Action
 *
 * Pure notification primitive — first-class for callers (e.g. a reorderable
 * list `onReorder` handler) that just want to surface a transient toast
 * without a mutation or navigation side-effect. Mirrors the inline
 * `ToastSchema` shape used by `ActionResponse.toast`, lifted to a top-level
 * action variant discriminated by `type: 'toast'`.
 *
 * @example
 * ```yaml
 * # Reorderable list onReorder handler
 * onReorder:
 *   type: toast
 *   message: Reordered
 *   variant: success
 *
 * # Minimal toast
 * onClick:
 *   type: toast
 *   message: Copied to clipboard
 * ```
 */
export const ToastActionSchema = Schema.Struct({
  type: Schema.Literal('toast').annotate({
    description: 'Which kind of action this is. It decides which of the other keys apply.',
  }),
  /** Message to display. Supports $variable references. */
  message: Schema.String.annotate({
    description: 'Toast notification message. Supports $variable references.',
  }),
  /** Visual variant */
  variant: Schema.optional(ToastVariantSchema),
  /** Auto-dismiss duration in milliseconds */
  duration: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        description: 'Auto-dismiss duration in milliseconds (default: 5000)',
        examples: [2000, 5000, 10_000],
      }),
      Schema.check(Schema.isInt(), Schema.isGreaterThan(0))
    )
  ),
}).annotate({
  title: 'Toast Action',
  description: 'Pure notification action: shows a transient toast with no side-effect',
})

/**
 * Open-Drawer action - opens a referenced drawer component (record-detail
 * quick-edit pattern, PG-04).
 *
 * Unlike sibling action variants which use `type` as the discriminator, this
 * schema is discriminated by the literal `action: 'openSheet'` key — the
 * user-story doc and PG-04 specs define the wire shape as
 * `{ action: 'openSheet', component: '<drawer-id>', props?: {...} }`,
 * declared this way so the data-table `onRowClick` reads as a verb-phrase
 * ("open Drawer named record-detail") rather than yet another typed
 * action variant. The companion `drawer` page component (referenced by
 * `component`) materialises the slide-in panel that fetches and renders
 * the clicked record's detail.
 *
 * `props.width` overrides the drawer's default size for this trigger
 * instance (other geometry options live on the drawer component itself).
 *
 * @example
 * ```yaml
 * # On a data-table row click, open the `record-detail` drawer
 * onRowClick:
 *   action: openSheet
 *   component: record-detail
 *   props:
 *     width: 600
 * ```
 */
export const OpenDrawerActionSchema = Schema.Struct({
  /** Discriminator literal — matches `action: openSheet` in YAML/JSON */
  action: Schema.Literal('openSheet').annotate({
    description:
      'Set to `openSheet` to open a sibling sheet instead of running one of the `type` actions.',
  }),
  /**
   * ID of the drawer component to open. Must match a sibling
   * `{ type: 'sheet', id: '<this-value>' }` component on the same page.
   */
  component: Schema.String.annotate({
    description:
      "ID of the sheet page-component to open (matches a sibling `{ type: 'sheet', id }`)",
  }),
  /** Per-trigger overrides applied to the drawer (currently `width`). */
  props: Schema.optional(
    Schema.Struct({
      width: Schema.optional(
        Schema.Finite.pipe(
          Schema.annotate({ description: 'Sheet width in pixels for this trigger instance' }),
          Schema.check(Schema.isInt(), Schema.isGreaterThan(0))
        )
      ),
    }).annotate({
      description: 'Per-trigger overrides applied to the referenced sheet component',
    })
  ),
}).annotate({
  title: 'Open Sheet Action',
  description:
    'Opens a referenced sheet component (record-detail quick-edit pattern). Discriminated by the `action: openSheet` literal (not `type`).',
})

/**
 * Open-dialog action — opens a declared `dialog` on the page, the twin of
 * `openSheet` for a centred dialog.
 *
 * A dialog already opens from a sibling whose `interactions.click.modal` names
 * it, but a menu item carries an `action` and no `props`, so a dropdown menu's
 * "Keyboard shortcuts" item had no way to open one. This action is accepted
 * wherever a component action is — a button, a menu item, a command palette
 * entry — and `component` must name a `dialog` declared on the page, checked
 * when the config loads. The dialog counts as addressed, so it mounts closed
 * until opened.
 *
 * @example
 * ```yaml
 * menuItems:
 *   - label: Keyboard shortcuts
 *     action: { action: openDialog, component: shortcuts-dialog }
 * ```
 */
export const OpenDialogActionSchema = Schema.Struct({
  action: Schema.Literal('openDialog').annotate({
    description:
      'Set to `openDialog` to open the dialog `component` names instead of running one of the `type` actions.',
  }),
  component: Schema.String.pipe(
    Schema.annotate({
      description:
        'The `props.id` of a `dialog` declared on the same page. An id no dialog on the page carries is refused when the config loads.',
      examples: ['shortcuts-dialog'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
}).annotate({
  title: 'Open Dialog Action',
  description:
    'Opens a dialog declared on the page, from a button, a menu item or a command palette entry. The dialog mounts closed until then. Discriminated by the `action: openDialog` literal (not `type`).',
})

/**
 * Open-import action — opens the CSV import dialog for one table.
 *
 * Once a grid's toolbar is composed from page controls, Import is a plain
 * button whose action names the table;
 * the dialog, the column mapping and the chunked write are the grid's own,
 * reused unchanged. Discriminated on `action`, like `openSheet`, because it
 * opens a surface rather than running an operation.
 *
 * The button is drawn only for a reader the table lets create records — the
 * gate the grid's Import used — and the import route refuses anyone else.
 *
 * @example
 * ```yaml
 * - type: button
 *   label: Import
 *   action: { action: openImport, table: contacts }
 * ```
 */
export const OpenImportActionSchema = Schema.Struct({
  action: Schema.Literal('openImport').annotate({
    description: 'Set to `openImport` to open the CSV import dialog for `table`.',
  }),
  table: Schema.String.pipe(
    Schema.annotate({
      description: 'The table the imported rows are written to (validated against app.tables)',
      examples: ['contacts'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
}).annotate({
  title: 'Open Import Action',
  description:
    'Opens the CSV import dialog for one table: choose a file, map its columns to the table’s fields, and write the rows. Drawn only for a reader the table lets create records. Discriminated by the `action: openImport` literal (not `type`).',
})

/**
 * Open Email Export action - emails a view of one table as a file.
 *
 * A dialog asks for the addresses (one to ten), the format and a message, and
 * posts them to `POST /api/tables/{table}/export/email`. The attachment is the
 * export the signed-in reader would download herself: the rows and columns she
 * may read, filtered and sorted by `view`. The mail goes from the instance's
 * sender address with her address as Reply-To.
 *
 * Drawn only for a signed-in reader of the table (and of the view), and only
 * when the instance sends mail.
 *
 * @example
 * ```yaml
 * - type: button
 *   content: Email this list
 *   action: { action: openEmailExport, table: registrations, view: everyone }
 * ```
 */
export const OpenEmailExportActionSchema = Schema.Struct({
  action: Schema.Literal('openEmailExport').annotate({
    description: 'Set to `openEmailExport` to open the dialog that emails `table` as a file.',
  }),
  table: Schema.String.pipe(
    Schema.annotate({
      description: 'The table whose rows are sent (validated against app.tables)',
      examples: ['registrations'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  view: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          "The view of the table to send: its filters, sorts and fields. The table's own rows and fields when left out.",
        examples: ['everyone'],
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
  formats: Schema.optional(
    Schema.Array(Schema.Literals(['csv', 'xlsx'])).pipe(
      Schema.annotate({
        defaultNote: '[csv, xlsx]',
        description:
          'The formats the dialog offers, the first one chosen by default: csv, xlsx, or both.',
      }),
      Schema.check(Schema.isMinLength(1), Schema.isMaxLength(2))
    )
  ),
}).annotate({
  title: 'Open Email Export Action',
  description:
    'Opens a dialog that emails a view of one table to up to ten addresses, as a CSV or Excel file holding what the sender may read, with a message. Drawn only for a signed-in reader of the table when the instance sends mail. Discriminated by the `action: openEmailExport` literal (not `type`).',
})

/** The paper sizes a print takes, a view's print document and a page's print alike. */
const PRINT_PAPERS = ['a4', 'letter', 'legal', 'a3', 'a5'] as const
/** The orientations a print takes. */
const PRINT_ORIENTATIONS = ['portrait', 'landscape'] as const
/** The page margins a print takes, a spreadsheet's three. */
const PRINT_MARGINS = ['normal', 'narrow', 'wide'] as const

/**
 * Open Print action - opens the print document of a view of one table.
 *
 * The print document (`GET /api/tables/{table}/print`) is drawn by the server:
 * every row of the view the reader may take out of the table (at most 2,000),
 * as a table or one block per record, with a page set-up she changes before
 * printing. The browser's print dialog previews, prints or saves it as a PDF.
 * The keys below are the set-up the document opens with.
 *
 * Drawn as a link opening a new tab, and only for a reader the document
 * admits: one who may read the table, its view, and take its rows out
 * (`permissions.export`).
 *
 * @example
 * ```yaml
 * - type: button
 *   content: Print the responses
 *   action: { action: openPrint, table: responses, view: everyone, layout: records, onePerPage: true }
 * ```
 */
export const OpenPrintActionSchema = Schema.Struct({
  action: Schema.Literal('openPrint').annotate({
    description: 'Set to `openPrint` to open the print document of `table`, or of its `view`.',
  }),
  table: Schema.String.pipe(
    Schema.annotate({
      description: 'The table whose rows are printed (validated against app.tables)',
      examples: ['responses'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  view: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          "The view of the table to print, by its id or name: its filters, sorts and fields. The table's own rows and fields when left out. A view written as a query is refused when the config loads.",
        examples: ['everyone'],
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
  layout: Schema.optional(
    Schema.Literals(['table', 'records']).annotate({
      description:
        '`table` prints one row per record under a header row of the fields, repeated at the top of every page. `records` prints one block per record, each field as its label and its value.',
      defaultNote: 'table',
    })
  ),
  title: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          "The heading printed above the rows, a literal or a `$t:` key. The view's name, else the table's name, when left out.",
        examples: ['Responses to the spring survey'],
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
  paper: Schema.optional(
    Schema.Literals(PRINT_PAPERS).annotate({
      description:
        "The paper size the document opens with. A browser that ignores a page's paper size prints on the size chosen in its own print dialog.",
      defaultNote: 'a4',
    })
  ),
  orientation: Schema.optional(
    Schema.Literals(PRINT_ORIENTATIONS).annotate({
      description: 'The orientation the document opens with.',
      defaultNote: 'landscape for the table layout, portrait for the records layout',
    })
  ),
  margins: Schema.optional(
    Schema.Literals(PRINT_MARGINS).annotate({
      description: 'The page margins: normal is 0.75 inch, narrow 0.25 inch, wide 1 inch.',
      defaultNote: 'normal',
    })
  ),
  scale: Schema.optional(
    Schema.Literals([100, 85, 70]).annotate({
      description: 'The text size, in percent of the normal size, to fit more columns on a page.',
      defaultNote: '100',
    })
  ),
  gridlines: Schema.optional(
    Schema.Boolean.annotate({
      description: 'Whether every cell of the table layout is ruled.',
      defaultNote: 'true',
    })
  ),
  pageNumbers: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Whether Page n of N is printed in the bottom margin. Browsers that do not draw page margins print their own page numbers when their headers and footers are turned on.',
      defaultNote: 'true',
    })
  ),
  onePerPage: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'In the records layout, whether each record starts on a new page. Refused on the table layout.',
      defaultNote: 'false',
    })
  ),
}).pipe(
  Schema.annotate({
    title: 'Open Print Action',
    description:
      'Opens, in a new tab, the print document of a view of one table: every row the reader may take out of it, at most 2,000, as a table or one block per record, with a page set-up she changes before printing. Drawn only for a reader who may read the table and the view and take its rows out. Discriminated by the `action: openPrint` literal (not `type`).',
  }),
  // Piped AFTER the annotation: a trailing annotate on a checked node lands on
  // the check, and the struct's title/description would vanish from app.json.
  Schema.check(
    Schema.makeFilter((action) =>
      action.onePerPage !== undefined && (action.layout ?? 'table') === 'table'
        ? "'onePerPage' only applies to the records layout: the table layout prints rows, which follow one another. Set layout: records, or remove onePerPage."
        : true
    )
  )
)

/** @public */
export type OpenPrintAction = Schema.Schema.Type<typeof OpenPrintActionSchema>

/**
 * Print action - opens the browser's print dialog for the page as it stands.
 *
 * The page's own print, where `openPrint` is a view's: what the reader sees is
 * what is printed, a results page of figures and charts included, and the
 * dialog's "Save as PDF" is its PDF. Before the dialog opens the page waits
 * for its charts and other data parts to finish drawing (at most ten
 * seconds, after which nothing is printed and the reader is told). The page's
 * navigation, sidebars and buttons are left off paper, and paper is dark on
 * white whatever the theme. `paper`, `orientation` and `margins` take
 * `openPrint`'s values; left out, the print dialog's own choices apply.
 *
 * Runs from a button or a menu item only.
 *
 * @example
 * ```yaml
 * - type: button
 *   content: Download PDF
 *   action: { type: print, orientation: landscape }
 * ```
 */
export const PrintActionSchema = Schema.Struct({
  type: Schema.Literal('print').annotate({
    description: 'Which kind of action this is. It decides which of the other keys apply.',
  }),
  paper: Schema.optional(
    Schema.Literals(PRINT_PAPERS).annotate({
      description:
        "The paper size the page is printed on. Left out, the print dialog's own size applies; a browser that ignores a page's paper size prints on the size chosen in its dialog.",
    })
  ),
  orientation: Schema.optional(
    Schema.Literals(PRINT_ORIENTATIONS).annotate({
      description: "The page's orientation on paper. Left out, the print dialog's own applies.",
    })
  ),
  margins: Schema.optional(
    Schema.Literals(PRINT_MARGINS).annotate({
      description:
        "The page margins: normal is 0.75 inch, narrow 0.25 inch, wide 1 inch. Left out, the print dialog's own apply.",
    })
  ),
}).annotate({
  title: 'Print Action',
  description:
    'Opens the browser’s print dialog for the page as the reader sees it, once its charts and other data parts have finished drawing; its Save as PDF is the PDF. The page’s navigation, sidebars and buttons are left off paper. Runs from a button or a menu item.',
})

/** @public */
export type PrintAction = Schema.Schema.Type<typeof PrintActionSchema>

/**
 * Fill action - writes a value into a form control on the same page.
 *
 * The composer pattern: a list of reusable scripts beside a message form, where
 * clicking a script puts its text into the message box. `target` names the
 * component (by its `props.id`) that holds the control: a `form`, in which case
 * `field` names the control by its field name, or a standalone `input` /
 * `textarea`, in which case `field` is omitted. `value` is a literal, a
 * `$record.<field>` read from the record the trigger belongs to (the clicked
 * list item, the row a button is drawn in, the card a board dropped), or a
 * template mixing both. `mode: replace` (the default) overwrites what the
 * control holds; `append` adds the value after it.
 *
 * Nothing is sent: the control changes as if the reader had typed, and the
 * form submits it the way it submits anything else.
 *
 * @example
 * ```yaml
 * # A script list beside a message composer
 * onRowClick:
 *   type: fill
 *   target: composer
 *   field: body
 *   value: $record.content
 *   mode: append
 * ```
 */
export const FillActionSchema = Schema.Struct({
  type: Schema.Literal('fill').annotate({
    description: 'Which kind of action this is. It decides which of the other keys apply.',
  }),
  /** Component id (`props.id`) of the form or standalone control to write into. */
  target: Schema.String.pipe(
    Schema.annotate({
      description:
        'The `props.id` of the component on this page holding the control to fill: a `form`, or a standalone `input` or `textarea`.',
      examples: ['composer', 'reply-box'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  /** Field name of the control inside a target form. */
  field: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          'When `target` is a form, the field whose control is filled, by its field name. Omitted when `target` is itself an `input` or `textarea`.',
        examples: ['body', 'notes'],
      }),
      Schema.check(Schema.isMinLength(1))
    )
  ),
  /** The text written into the control. */
  value: Schema.String.annotate({
    description:
      'The text written into the control: a literal, a `$record.<field>` read from the record the trigger belongs to, or a template mixing both.',
    examples: ['$record.content', 'Hello $record.first_name,'],
  }),
  /** Whether the value replaces the control's text or is added after it. */
  mode: Schema.optional(
    Schema.Literals(['replace', 'append']).annotate({
      description:
        '`replace` overwrites what the control holds; `append` adds the value after it, exactly as written, and leaves the cursor at the end.',
      defaultNote: 'replace',
    })
  ),
}).annotate({
  title: 'Fill Action',
  description:
    'Writes a value into a form control on the same page, as if the reader had typed it. Nothing is sent until the form is submitted.',
})

/**
 * Seek action - moves a `video` or `audio` player on the same page to a moment.
 *
 * The transcript pattern: a recorded call beside the lines transcribed from it,
 * where clicking a line plays the call from the moment it was said. `target`
 * names the player by its `props.id`; `time` is the moment in seconds — a
 * number, a `$record.<field>` read from the record the trigger belongs to (the
 * clicked list item, the row a button is drawn in), or a template. `play`
 * (default `true`) starts playback from there; `false` only moves the position.
 *
 * Only the browser's own player can be moved: a YouTube or Vimeo address is
 * drawn as an embedded frame the page cannot drive, so a seek aimed at one does
 * nothing (its `props.start` still applies, through the embed's own address).
 * A player that is not on the page when the action runs is a silent no-op, as a
 * fill aimed at a closed dialog is; a `target` that names no player on its page
 * at all is refused when the app starts.
 *
 * @example
 * ```yaml
 * # A transcript line plays the call from where it was said
 * onRowClick:
 *   type: seek
 *   target: call-player
 *   time: $record.start
 * ```
 */
export const SeekActionSchema = Schema.Struct({
  type: Schema.Literal('seek').annotate({
    description: 'Which kind of action this is. It decides which of the other keys apply.',
  }),
  /** Component id (`props.id`) of the `video` or `audio` player to move. */
  target: Schema.String.pipe(
    Schema.annotate({
      description:
        'The `props.id` of the `video` or `audio` component on this page to move. Only a player the browser draws itself can be moved: a YouTube or Vimeo embed cannot.',
      examples: ['call-player', 'episode'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  /** The moment to move to, in seconds. */
  time: Schema.Union([
    Schema.Finite.pipe(
      Schema.annotate({ description: 'A moment in seconds from the start.' }),
      Schema.check(Schema.isGreaterThanOrEqualTo(0))
    ),
    Schema.String.pipe(
      Schema.annotate({
        description:
          'A `$record.<field>` holding the moment in seconds, or a template resolving to one.',
      }),
      Schema.check(Schema.isMinLength(1))
    ),
  ]).annotate({
    description:
      'The moment to move to, in seconds from the start: a number, or a `$record.<field>` read from the record the trigger belongs to. A moment past the end moves to the end.',
    examples: [90, '$record.start'],
  }),
  /** Whether playback starts from the new position. */
  play: Schema.optional(
    Schema.Boolean.annotate({
      description:
        'Starts playback from the new position. `false` moves the position and leaves the player paused.',
      defaultNote: 'true',
    })
  ),
}).annotate({
  title: 'Seek Action',
  description:
    'Moves a `video` or `audio` player on the same page to a moment, and plays it from there unless `play` is false.',
})

/** A reference a clipboard value may never name: the server's environment. */
const ENV_REFERENCE = /\$env\.[A-Za-z_][A-Za-z0-9_]*/

/**
 * Clipboard action - copies a value to the reader's clipboard.
 *
 * The copy control beside an address, a command line, a webhook URL or a key
 * prefix: one inline value and a small button, where a `code` block would draw
 * a framed, monospace block. `value` is resolved on the server with the same
 * substitution and the same hidden-field rule as an action's `href` or a
 * confirm title, so a field the reader may not read copies as empty and never
 * reaches the page. The browser writes it with `navigator.clipboard.writeText`
 * on the click; when the write is refused (an insecure context, a denied
 * permission) `onError` runs and the control returns to its idle state.
 *
 * The clipboard is only ever written, on a gesture, never read. `$env.*` is
 * refused in `value`, so no server secret can be copied by config.
 *
 * @example
 * ```yaml
 * action:
 *   type: clipboard
 *   value: $record.heartbeat_url
 *   onSuccess: { toast: { message: Copied } }
 *   onError: { toast: { message: Could not copy, variant: error } }
 * ```
 */
export const ClipboardActionSchema = Schema.Struct({
  type: Schema.Literal('clipboard').annotate({
    description: 'Which kind of action this is. It decides which of the other keys apply.',
  }),
  /** The text copied: a literal, or a template of `$record`, `$param`, `$app` and `$t:` references. */
  value: Schema.String.pipe(
    Schema.annotate({
      description:
        'The text copied: a literal, or a template reading `$record.<field>`, `$param.<name>`, `$app.<key>` or a `$t:` key, resolved on the server. A field the reader may not read resolves to an empty value. `$env.*` is refused.',
      examples: ['$record.heartbeat_url', 'sovrium deploy $record.slug'],
    }),
    Schema.check(
      Schema.isMinLength(1),
      Schema.makeFilter((value: string) => {
        const reference = value.match(ENV_REFERENCE)?.[0]
        return (
          reference === undefined ||
          `A clipboard value cannot read ${reference}: the server's environment is never copied to a page. Copy a record field or a literal instead.`
        )
      })
    )
  ),
  /** What follows a successful copy, typically a toast. */
  onSuccess: Schema.optional(ActionResponseSchema),
  /** What follows a refused write: no clipboard, a denied permission. */
  onError: Schema.optional(ActionResponseSchema),
}).annotate({
  title: 'Clipboard Action',
  description:
    'Copies a value to the reader’s clipboard on the click, then runs onSuccess; when the browser refuses the write, onError runs and the control is idle again. The value is resolved on the server, a field the reader may not read copying as empty.',
})

/** @public */
export type ClipboardAction = Schema.Schema.Type<typeof ClipboardActionSchema>
/** @public */
export type SeekAction = Schema.Schema.Type<typeof SeekActionSchema>
/** @public */
export type NavigateAction = Schema.Schema.Type<typeof NavigateActionSchema>
/** @public */
export type ToastAction = Schema.Schema.Type<typeof ToastActionSchema>
/** @public */
export type OpenImportAction = Schema.Schema.Type<typeof OpenImportActionSchema>
/** @public */
export type OpenEmailExportAction = Schema.Schema.Type<typeof OpenEmailExportActionSchema>
/** @public */
export type OpenDrawerAction = Schema.Schema.Type<typeof OpenDrawerActionSchema>
/** @public */
export type FillAction = Schema.Schema.Type<typeof FillActionSchema>

/**
 * Theme Action
 *
 * Sets the reader's colour theme: `light`, `dark`, or back to `system`. It is
 * the choice a `theme-toggle` flips, made explicit so it can sit where apps
 * usually put it — the account menu of a sidebar footer — rather than only in a
 * top bar.
 *
 * Accepted on a MENU ITEM only (dropdown-menu, context-menu, menubar). There a
 * run of consecutive theme items is drawn as one radio group whose checked row
 * is the reader's current choice, read when the menu opens, so the menu answers
 * "which theme am I on" as well as changing it. Choosing `system` forgets the
 * stored choice and follows the device again.
 *
 * @example
 * ```yaml
 * menuItems:
 *   - { label: Theme, heading: true }
 *   - { label: Light, action: { type: theme, value: light } }
 *   - { label: Dark, action: { type: theme, value: dark } }
 *   - { label: System, action: { type: theme, value: system } }
 * ```
 */
export const ThemeActionSchema = Schema.Struct({
  type: Schema.Literal('theme').annotate({
    description: 'Which kind of action this is. It decides which of the other keys apply.',
  }),
  value: Schema.Literals(['light', 'dark', 'system']).annotate({
    description:
      "The colour theme to switch to: 'light', 'dark', or 'system' to forget the reader's choice and follow their device",
  }),
}).annotate({
  identifier: 'ThemeAction',
  title: 'Theme Action',
  description:
    "Switches the reader's colour theme to light, dark or their device's setting; on a menu item, consecutive theme items are drawn as one radio group with the current choice checked",
})

/** @public */
export type ThemeAction = Schema.Schema.Type<typeof ThemeActionSchema>
