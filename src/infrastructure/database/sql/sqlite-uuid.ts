/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * SQLite expression for a random version 4 UUID in the 8-4-4-4-12 form, the
 * id PostgreSQL's `gen_random_uuid()` gives a `uuid` or `text` key.
 *
 * SQLite has no UUID function. Each group is drawn from `randomblob`; the
 * third starts with the version digit `4` and the fourth with one of the
 * variant digits `8`, `9`, `a`, `b` (`random() & 3`, never an overflowing
 * `abs`). Used by a table's `id` column default and by the insert trigger of a
 * table read through its view, so a record gets the same form whichever road
 * created it, and restores into a PostgreSQL `uuid` column as it is.
 */
export const SQLITE_UUID_V4 =
  "lower(hex(randomblob(4))) || '-' || lower(hex(randomblob(2))) || '-4' || substr(lower(hex(randomblob(2))), 2) || '-' || substr('89ab', 1 + (random() & 3), 1) || substr(lower(hex(randomblob(2))), 2) || '-' || lower(hex(randomblob(6)))"
