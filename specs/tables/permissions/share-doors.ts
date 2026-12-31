/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The record-share door registry: every route under one record, and every
 * table door that reads records, with what a live share opens there.
 *
 * Read by `record-sharing.spec.ts` (APP-TABLES-SHARE-027 drives every
 * `matrix` row at each level) and by the share door census, which fails when a
 * route whose path holds `:recordId`, or a
 * table route under `/api/tables/:tableId`, has no row here.
 *
 * CONTRACT FOR THE CENSUS GATE
 * ----------------------------
 * - This file imports nothing, so a script may `import` it directly.
 * - `route` is the method and path exactly as the Hono app declares it
 *   (`GET /api/tables/:tableId/records/:recordId`). Every declared route whose
 *   path starts with `/api/tables/:tableId` appears here EXACTLY ONCE; a row
 *   whose route is no longer declared is stale.
 * - `opens` is the lowest share level that opens the door (`view`, `comment`,
 *   `edit`, `full`), `own` for a door a share opens only on the recipient's
 *   own comment or her own share, or `never`. A `never` door answers a
 *   recipient exactly what it answers a person who holds no share.
 * - `coverage: 'matrix'` rows are driven by APP-TABLES-SHARE-027; `deferred`
 *   rows carry the `reason` the matrix does not drive them.
 * - Doors outside `/api/tables/:tableId` that read records (page rendering,
 *   realtime, MCP record tools, agent chat, search, bucket file bytes) are the
 *   `OUTSIDE_SHARE_DOORS` list: none of them consults a share, and each says how
 *   that is held.
 */

/** The lowest share level a door opens at, `own`, or `never`. */
export type ShareDoorOpens = 'view' | 'comment' | 'edit' | 'full' | 'own' | 'never'

/** One door: a route and what a share opens there. */
export interface ShareDoor {
  /** Method and path exactly as declared. */
  readonly route: string
  readonly opens: ShareDoorOpens
  readonly coverage: 'matrix' | 'deferred'
  /** For a matrix row: what is sent. `{id}` is the shared record; `{comment}`, `{attachment}`, `{share}` and `{entry}` a comment, its file, a share and an entry. */
  readonly send?: {
    readonly path: string
    readonly json?: Readonly<Record<string, unknown>>
    readonly form?: Readonly<Record<string, string>>
  }
  /** The status an OPEN door answers the recipient. */
  readonly openStatus?: number
  /** For a deferred row: why the matrix does not drive it. */
  readonly reason?: string
}

const R = '/api/tables/budgets/records'

export const SHARE_DOORS: readonly ShareDoor[] = [
  // ── The doors a share opens ───────────────────────────────────────────────
  {
    route: 'GET /api/tables/:tableId/records/:recordId',
    opens: 'view',
    coverage: 'matrix',
    send: { path: `${R}/{id}` },
    openStatus: 200,
  },
  {
    route: 'GET /api/tables/:tableId/records',
    opens: 'view',
    coverage: 'matrix',
    send: { path: R },
    openStatus: 200,
  },
  {
    route: 'PATCH /api/tables/:tableId/records/:recordId',
    opens: 'edit',
    coverage: 'matrix',
    send: { path: `${R}/{id}`, json: { fields: { amount: 4900 } } },
    openStatus: 200,
  },
  {
    route: 'POST /api/tables/:tableId/records/:recordId/update',
    opens: 'edit',
    coverage: 'matrix',
    send: { path: `${R}/{id}/update`, form: { amount: '4950' } },
    openStatus: 200,
  },
  {
    route: 'GET /api/tables/:tableId/records/:recordId/comments',
    opens: 'comment',
    coverage: 'matrix',
    send: { path: `${R}/{id}/comments` },
    openStatus: 200,
  },
  {
    // The thread's published total, opened at the thread list's level and no
    // lower: it counts published comments only, a subset of what that list
    // already shows the recipient, so it reveals nothing the list does not.
    route: 'GET /api/tables/:tableId/records/:recordId/comments/count',
    opens: 'comment',
    coverage: 'matrix',
    send: { path: `${R}/{id}/comments/count` },
    openStatus: 200,
  },
  {
    route: 'POST /api/tables/:tableId/records/:recordId/comments',
    opens: 'comment',
    coverage: 'matrix',
    send: { path: `${R}/{id}/comments`, json: { content: 'Stand quote attached.' } },
    openStatus: 201,
  },
  {
    route: 'POST /api/tables/:tableId/records/:recordId/comments/read',
    opens: 'comment',
    coverage: 'deferred',
    reason:
      'a thread keeps read state only on a table declaring comments.readTracking; the shared table declares none, so every caller is answered 404 there',
  },
  {
    route: 'GET /api/tables/:tableId/records/:recordId/comments/:commentId',
    opens: 'comment',
    coverage: 'matrix',
    send: { path: `${R}/{id}/comments/{comment}` },
    openStatus: 200,
  },
  {
    // A comment's file, opened where the comment is: the files are part of
    // what the thread shows at that level, so a view-level share opens neither.
    route:
      'GET /api/tables/:tableId/records/:recordId/comments/:commentId/attachments/:attachmentId',
    opens: 'comment',
    coverage: 'matrix',
    send: { path: `${R}/{id}/comments/{comment}/attachments/{attachment}` },
    openStatus: 200,
  },
  {
    // Someone else's comment: a share never edits or deletes it (own only).
    route: 'PATCH /api/tables/:tableId/records/:recordId/comments/:commentId',
    opens: 'own',
    coverage: 'matrix',
    send: { path: `${R}/{id}/comments/{comment}`, json: { content: 'Rewritten by her.' } },
  },
  {
    route: 'DELETE /api/tables/:tableId/records/:recordId/comments/:commentId',
    opens: 'own',
    coverage: 'matrix',
    send: { path: `${R}/{id}/comments/{comment}` },
  },
  {
    route: 'GET /api/tables/:tableId/records/:recordId/shares',
    opens: 'full',
    coverage: 'matrix',
    send: { path: `${R}/{id}/shares` },
    openStatus: 200,
  },
  {
    route: 'POST /api/tables/:tableId/records/:recordId/shares',
    opens: 'full',
    coverage: 'matrix',
    send: { path: `${R}/{id}/shares`, json: { group: 'design', level: 'view', notify: false } },
    openStatus: 201,
  },
  {
    // Another person's share: removed at `full`; her own share at any level (APP-TABLES-SHARE-010).
    route: 'DELETE /api/tables/:tableId/records/:recordId/shares/:shareId',
    opens: 'full',
    coverage: 'matrix',
    send: { path: `${R}/{id}/shares/{share}` },
    openStatus: 204,
  },

  // ── Under the record: every other door stays by role ─────────────────────
  {
    route: 'GET /api/tables/:tableId/records/:recordId/comments/mentionable',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/{id}/comments/mentionable` },
  },
  {
    route: 'POST /api/tables/:tableId/records/:recordId/read',
    opens: 'view',
    coverage: 'deferred',
    reason:
      'answers only on a table that tracks reading or a readState parent; driven by API-RECORDS-READ-STATE-021',
  },
  {
    route: 'DELETE /api/tables/:tableId/records/:recordId/read',
    opens: 'view',
    coverage: 'deferred',
    reason:
      'answers only on a table that tracks reading or a readState parent; driven by API-RECORDS-READ-STATE-021',
  },
  {
    route: 'GET /api/tables/:tableId/records/:recordId/history',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/{id}/history` },
  },
  {
    route: 'POST /api/tables/:tableId/records/:recordId/history/:entryId/restore',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/{id}/history/{entry}/restore` },
  },
  {
    route: 'PUT /api/tables/:tableId/records/:recordId/history/:entryId/label',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/{id}/history/{entry}/label`, json: { label: 'Before the quote' } },
  },
  {
    route: 'GET /api/tables/:tableId/records/:recordId/approvals',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/{id}/approvals` },
  },
  {
    route: 'GET /api/tables/:tableId/records/:recordId/link-previews',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/{id}/link-previews` },
  },
  {
    route: 'GET /api/tables/:tableId/records/:recordId/link-previews/:previewId',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/{id}/link-previews/${'a'.repeat(64)}` },
  },
  {
    route: 'POST /api/tables/:tableId/records/:recordId/duplicate',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/{id}/duplicate` },
  },
  {
    route: 'POST /api/tables/:tableId/records/:recordId/restore',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/{id}/restore` },
  },
  {
    // Last of the record doors: if it opened, the record would be in the trash.
    route: 'POST /api/tables/:tableId/records/:recordId/delete',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/{id}/delete` },
  },
  {
    route: 'DELETE /api/tables/:tableId/records/:recordId',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/{id}` },
  },
  {
    route: 'POST /api/tables/:tableId/proposals',
    opens: 'never',
    coverage: 'deferred',
    reason:
      'names its records in the body, so the share gate grants nothing here: a record the row rule hides answers 404 to a recipient at every level, whatever her role may update; driven by APP-TABLES-FIELD-AI-REVIEW-019',
  },
  {
    route: 'POST /api/tables/:tableId/proposals/dismiss',
    opens: 'never',
    coverage: 'deferred',
    reason: 'names its records in the body, as above; driven by APP-TABLES-FIELD-AI-REVIEW-019',
  },
  {
    route: 'POST /api/tables/:tableId/records/:recordId/buttons/:fieldName',
    opens: 'never',
    coverage: 'deferred',
    reason: 'answers only on a table with a button field; the shared table declares none',
  },
  {
    route: 'GET /api/tables/:tableId/records/:recordId/buttons/:fieldName/call',
    opens: 'never',
    coverage: 'deferred',
    reason: 'answers only on a table with a call button field; the shared table declares none',
  },
  {
    route: 'POST /api/tables/:tableId/records/:recordId/signatures/:field',
    opens: 'never',
    coverage: 'deferred',
    reason: 'answers only on a table with a signature field; the shared table declares none',
  },
  {
    route: 'POST /api/tables/:tableId/records/:recordId/sheets/:field/operations',
    opens: 'never',
    coverage: 'deferred',
    reason: 'answers only on a table with a sheet field; the shared table declares none',
  },

  // ── Table doors: a share opens none of them ───────────────────────────────
  {
    route: 'GET /api/tables/:tableId',
    opens: 'never',
    coverage: 'matrix',
    send: { path: '/api/tables/budgets' },
  },
  {
    route: 'GET /api/tables/:tableId/permissions',
    opens: 'never',
    coverage: 'matrix',
    send: { path: '/api/tables/budgets/permissions' },
  },
  {
    route: 'GET /api/tables/:tableId/export',
    opens: 'never',
    coverage: 'matrix',
    send: { path: '/api/tables/budgets/export' },
  },
  {
    route: 'POST /api/tables/:tableId/export/email',
    opens: 'never',
    coverage: 'matrix',
    send: { path: '/api/tables/budgets/export/email', json: { format: 'csv' } },
  },
  {
    // The print document is the reader's own export laid out for paper: by role, never by share.
    route: 'GET /api/tables/:tableId/print',
    opens: 'never',
    coverage: 'matrix',
    send: { path: '/api/tables/budgets/print' },
  },
  {
    route: 'GET /api/tables/:tableId/aggregate',
    opens: 'never',
    coverage: 'matrix',
    send: { path: '/api/tables/budgets/aggregate?field=amount&function=sum' },
  },
  {
    route: 'GET /api/tables/:tableId/trash',
    opens: 'never',
    coverage: 'matrix',
    send: { path: '/api/tables/budgets/trash' },
  },
  {
    route: 'GET /api/tables/:tableId/views',
    opens: 'never',
    coverage: 'matrix',
    send: { path: '/api/tables/budgets/views' },
  },
  {
    route: 'GET /api/tables/:tableId/views/:viewId',
    opens: 'never',
    coverage: 'matrix',
    send: { path: '/api/tables/budgets/views/all-budgets' },
  },
  {
    route: 'GET /api/tables/:tableId/views/:viewId/records',
    opens: 'never',
    coverage: 'matrix',
    send: { path: '/api/tables/budgets/views/all-budgets/records' },
  },
  {
    route: 'GET /api/tables/:tableId/approvals',
    opens: 'never',
    coverage: 'matrix',
    send: { path: '/api/tables/budgets/approvals' },
  },
  {
    route: 'POST /api/tables/:tableId/calendar-feed/token',
    opens: 'never',
    coverage: 'matrix',
    send: { path: '/api/tables/budgets/calendar-feed/token' },
  },
  {
    // A feed token is per person and reads the whole table: a share never mints, shows or revokes one.
    route: 'GET /api/tables/:tableId/calendar-feed/token',
    opens: 'never',
    coverage: 'matrix',
    send: { path: '/api/tables/budgets/calendar-feed/token' },
  },
  {
    route: 'DELETE /api/tables/:tableId/calendar-feed/token',
    opens: 'never',
    coverage: 'matrix',
    send: { path: '/api/tables/budgets/calendar-feed/token' },
  },
  {
    route: 'POST /api/tables/:tableId/records',
    opens: 'never',
    coverage: 'matrix',
    send: { path: R, json: { fields: { title: 'Made through a share' } } },
  },
  {
    route: 'POST /api/tables/:tableId/records/batch',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/batch`, json: { records: [{ fields: { title: 'Batch' } }] } },
  },
  {
    route: 'PATCH /api/tables/:tableId/records/batch',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/batch`, json: { records: [{ id: '{id}', fields: { amount: 1 } }] } },
  },
  {
    route: 'DELETE /api/tables/:tableId/records/batch',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/batch`, json: { ids: ['{id}'] } },
  },
  {
    route: 'POST /api/tables/:tableId/records/batch/delete',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/batch/delete`, json: { ids: ['{id}'] } },
  },
  {
    route: 'POST /api/tables/:tableId/records/batch/restore',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/batch/restore`, json: { ids: ['{id}'] } },
  },
  {
    route: 'POST /api/tables/:tableId/records/bulk-update',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/bulk-update`, json: { ids: ['{id}'], fields: { amount: 2 } } },
  },
  {
    route: 'POST /api/tables/:tableId/records/bulk-delete',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/bulk-delete`, json: { ids: ['{id}'] } },
  },
  {
    route: 'POST /api/tables/:tableId/records/upsert',
    opens: 'never',
    coverage: 'matrix',
    send: {
      path: `${R}/upsert`,
      json: { records: [{ fields: { title: 'Spring fair 2027', amount: 3 } }], mergeOn: ['title'] },
    },
  },
  {
    route: 'POST /api/tables/:tableId/records/import',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/import`, json: { records: [{ title: 'Imported' }] } },
  },
  {
    route: 'POST /api/tables/:tableId/records/import/check',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/import/check`, json: { records: [{ fields: { title: 'Imported' } }] } },
  },
  {
    route: 'POST /api/tables/:tableId/records/import/columns',
    opens: 'never',
    coverage: 'matrix',
    send: { path: `${R}/import/columns`, json: { columns: ['title'] } },
  },
  {
    route: 'GET /api/tables/:tableId/subscribe/sse',
    opens: 'never',
    coverage: 'deferred',
    reason:
      'a stream: an open subscription never ends, so the matrix cannot compare its body; held by OUTSIDE_SHARE_DOORS (realtime)',
  },
  {
    route: 'GET /api/tables/:tableId/subscribe',
    opens: 'never',
    coverage: 'deferred',
    reason: 'a WebSocket upgrade; held by OUTSIDE_SHARE_DOORS (realtime)',
  },
  {
    route: 'GET /api/tables/:tableId/webhooks',
    opens: 'never',
    coverage: 'matrix',
    send: { path: '/api/tables/budgets/webhooks' },
  },
  {
    route: 'GET /api/tables/:tableId/webhooks/:webhookName/deliveries',
    opens: 'never',
    coverage: 'deferred',
    reason: 'an operator door on a declared webhook; the shared table declares none',
  },
  {
    route: 'GET /api/tables/:tableId/webhooks/:webhookName/deliveries/:deliveryId',
    opens: 'never',
    coverage: 'deferred',
    reason: 'as above',
  },
  {
    route: 'POST /api/tables/:tableId/webhooks/:webhookName/deliveries/:deliveryId/retry',
    opens: 'never',
    coverage: 'deferred',
    reason: 'as above',
  },
  {
    route: 'POST /api/tables/:tableId/webhooks/:webhookName/test',
    opens: 'never',
    coverage: 'deferred',
    reason: 'as above',
  },

  // ── Outside /api/tables/:tableId, under one record ────────────────────────
  {
    // The operator console's "who can see this record" read: admins only, a share never opens it.
    route: 'GET /api/admin/tables/:table/records/:recordId/access',
    opens: 'never',
    coverage: 'matrix',
    send: { path: '/api/admin/tables/budgets/records/{id}/access' },
  },
]

/** Record-reading doors outside `/api/tables/:tableId`: none consults a share. */
export const OUTSIDE_SHARE_DOORS: readonly { readonly door: string; readonly held: string }[] = [
  {
    door: 'page rendering',
    held: 'a page renders its components with the caller’s own rights; the sheet reads the record through GET …/records/:recordId',
  },
  {
    door: 'realtime subscribe and presence',
    held: 'judged by the caller’s own role; a share never adds a subscription',
  },
  {
    door: 'search (`/api/command-search`, `/api/search/pages`) and the AI retrieval index',
    held: 'by role; a shared record is not found by its recipient’s search',
  },
  {
    door: 'MCP record tools',
    held: 'by the key’s own role; a share never reaches an MCP tool',
  },
  {
    door: 'agent chat tools',
    held: 'by the person’s own role; a share never reaches an agent',
  },
  {
    door: 'bucket file bytes (`/api/buckets/:bucket/files/…`)',
    held: 'by the bucket’s own permissions; an attachment field of a shared record is absent from the recipient’s answer unless her own role reads the bucket (DEC-1554 A3)',
  },
]
