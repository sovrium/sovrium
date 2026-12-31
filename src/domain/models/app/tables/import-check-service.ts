/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What is asked before an import: which field each column of the file is
 * (`POST /api/tables/:table/records/import/columns`), then what importing it
 * would do (`…/import/check`). Each is a read sent as a `POST`, because it
 * carries what it is about. It writes nothing, so it spends nothing of the
 * reader's write budget, answers no write receipt, and stops when she leaves.
 */

const IMPORT_CHECK_PATH = /^\/api\/tables\/[^/]+\/records\/import\/(?:check|columns)\/?$/

export const isImportCheck = (method: string, path: string): boolean =>
  method.toUpperCase() === 'POST' && IMPORT_CHECK_PATH.test(path)
