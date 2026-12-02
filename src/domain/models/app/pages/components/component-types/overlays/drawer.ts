/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { DrawerSideSchema, DrawerSizeSchema } from '../../form-controls'
import { SystemDetailSourceSchema } from '../../system-detail-source'
import { coreFields } from '../modules/core'
import { i18nFields } from '../modules/i18n'
import { visibilityFields } from '../modules/visibility'
import {
  RecordDrawerActionSchema,
  RecordDrawerFieldSchema,
  RecordDrawerRelatedSchema,
  RecordDrawerRoleSchema,
} from './record-drawer'

export const DrawerTypeLiteral = Schema.Literal('sheet')

export const drawerFields = {
  ...coreFields,
  ...visibilityFields,
  ...i18nFields,
  /**
   * Component identifier — referenced by an `onRowClick.action: 'openSheet'`
   * dispatch (PG-04 quick-edit drawer pattern). Authors set `id` at the
   * top level (sibling of `type` / `props`) so the cross-component reference
   * reads naturally:
   *
   *   { type: 'table', onRowClick: { action: 'openSheet', component: 'record-detail' } }
   *   { type: 'drawer', id: 'record-detail', children: [...] }
   *
   * The render-time `resolveOpenDrawerDispatches` pass tags any drawer
   * referenced this way so the hydrated island defaults to `open=false`.
   */
  id: Schema.optional(
    Schema.String.annotate({
      description:
        "Sheet identifier referenced by `onRowClick: { action: 'openSheet', component: <id> }`.",
    })
  ),
  title: Schema.optional(
    Schema.String.annotate({
      description: "The sheet's heading, which names it. shadcn/ui's SheetTitle.",
    })
  ),
  description: Schema.optional(
    Schema.String.annotate({
      description:
        "A line under the heading, announced as the sheet's description. shadcn/ui's SheetDescription.",
    })
  ),
  showCloseButton: Schema.optional(
    Schema.Boolean.annotate({
      defaultNote: 'true',
      description:
        "Draws the close button in the sheet's corner. `false` leaves Escape, the overlay and any button of the `footer` to close it. shadcn/ui's Sheet showCloseButton.",
    })
  ),
  drawerSide: Schema.optional(DrawerSideSchema),
  drawerSize: Schema.optional(DrawerSizeSchema),
  /**
   * The single-record source the drawer fetches (and, for a DB table, patches).
   *
   * Discriminated:
   *  - `{ table }` — the original DB-table binding: fetch `GET …/records/:id`,
   *    save `PATCH …/records/:id` (UNCHANGED — every existing config keeps working).
   *  - `{ system }` — a system DETAIL-endpoint binding (`SystemDetailSourceSchema`):
   *    the drill-down opened from a system-source `table` fetches the clicked
   *    row's detail from a read endpoint (e.g. an automation run detail at
   *    `/api/admin/automations/runs/:runId`) instead of `/api/tables/:t/records/:id`.
   *    A system-detail drawer is READ-ONLY (no records table to PATCH).
   */
  dataSource: Schema.optional(
    Schema.Union([
      Schema.Struct({
        table: Schema.String.annotate({
          description: 'Table the sheet loads its record from.',
        }),
      }).pipe(Schema.annotate({ identifier: 'RecordDrawerDataSource' })),
      Schema.Struct({
        /** System detail-endpoint binding (mutually exclusive with the DB-table form) */
        system: SystemDetailSourceSchema,
      }).annotate({
        title: 'Record Sheet System Detail Source',
        description: 'System detail-endpoint binding for the record-detail sheet',
      }),
    ]).annotate({
      identifier: 'RecordDrawerDataSourceBinding',
      title: 'Record Sheet Data Source',
      description: 'DB-table single-record binding OR a system detail-endpoint binding',
    })
  ),
  /** Schema-derived field list (one control per field), authored at render time. */
  recordFields: Schema.optional(
    Schema.Array(RecordDrawerFieldSchema).annotate({
      description:
        'Fields the sheet shows for the record, in order, each with its own label and rendering.',
    })
  ),
  /** F6 tier read/edit split: `false` renders a read-only record (no save). */
  canEdit: Schema.optional(
    Schema.Boolean.annotate({
      description: 'Lets the reader change the record from the sheet; `false` makes it read-only.',
    })
  ),
  /**
   * Footer action slot (CAP-1). One or more button-shaped actions rendered
   * below the record body. Each fires against the drawer's LOADED record
   * (`$record.*` resolved at click time) and reuses the standalone-button
   * `action` + `confirm` dispatch. Additive — a drawer without `actions` renders
   * exactly as before.
   */
  actions: Schema.optional(
    Schema.Array(RecordDrawerActionSchema).annotate({
      title: 'Record Sheet Actions',
      description:
        "Footer action buttons rendered below the record body. Each fires against the sheet's loaded record ($record.* resolved at click time) and reuses the button action + confirm dispatch.",
    })
  ),
  /**
   * A Share button in the sheet header, opening the dialog that shares the
   * opened record with one person or group. Needs the table's
   * `permissions.share`; drawn only for a reader who may share the record.
   */
  share: Schema.optional(
    Schema.Boolean.annotate({
      description:
        "Draws a Share button in the sheet header that opens a dialog to share the opened record with one person or group, and lists who it is shared with. Shown only to a reader who may share that record. Needs the table's `permissions.share` (default: false).",
    })
  ),
  /**
   * Accessible role of the drawer surface (CAP-2). `dialog` (default) | `region`.
   * The accessible NAME is read from `props.title`. Additive — omit it (and/or
   * `props.title`) to keep the default `dialog "Détail de l'enregistrement"`.
   */
  role: Schema.optional(RecordDrawerRoleSchema),
  /**
   * Related sections (CAP-8). Each entry lists the rows of another table whose
   * relationship column points at the opened record, read when the drawer
   * opens. Additive — a drawer without `related` renders exactly as before.
   * The cross-table rules live in `drawer-related-validation.ts`.
   */
  related: Schema.optional(
    Schema.Array(RecordDrawerRelatedSchema).annotate({
      description:
        "Lists of records from other tables that point at the record the sheet opened, each drawn as its own section below the record's fields.",
    })
  ),
  /**
   * Moving on from the opened record without closing the drawer.
   *
   * `siblings` adds Previous and Next buttons that step through the rows of the
   * list or grid the drawer was opened from, in that list's current order and
   * filter — the address follows (`?record=<id>`), so each step is a link.
   * `fullPage` adds "Open full page", a link to the record's own page, for the
   * reader who needs more than a drawer holds.
   */
  navigation: Schema.optional(
    Schema.Struct({
      siblings: Schema.optional(
        Schema.Boolean.annotate({
          description:
            'Draw Previous and Next in the sheet header, stepping through the rows of the table the sheet was opened from, in its current order, filter and page, with the record’s place in that list under the title (default: false)',
        })
      ),
      fullPage: Schema.optional(
        Schema.String.pipe(
          Schema.annotate({
            description:
              'Path of the record’s own page, drawn as an "Open full page" link. Accepts $record.<field>, typically $record.id.',
            examples: ['/orders/$record.id'],
          }),
          Schema.check(Schema.isMinLength(1))
        )
      ),
    }).annotate({
      identifier: 'RecordDrawerNavigation',
      title: 'Record Sheet Navigation',
      description:
        'Previous and Next through the list the sheet was opened from, and a link to the record’s full page',
    })
  ),
} as const
