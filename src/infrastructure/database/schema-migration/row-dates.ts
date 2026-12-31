/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The column of its own row an "added on" or a "changed on" field repeats, by field type. */
export const ROW_DATE_OF_TYPE: Readonly<Record<string, string | undefined>> = {
  'created-at': 'created_at',
  'updated-at': 'updated_at',
}
