/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createContext } from 'react'

/**
 * The grid's own query, for the controls inside it that start a write: a
 * record created in its new row shows in this query, and in no other list,
 * until the server answers (`runtime/apply-write.ts`).
 */
export const GridQueryKeyContext = createContext<readonly unknown[] | undefined>(undefined)
