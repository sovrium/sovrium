/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createContext } from 'react'

/**
 * `true` where a cell's chips wrap instead of keeping one line (`ChipLine`): a
 * phone row, whose item grows with what it holds, unlike a grid row.
 */
export const ChipsWrapContext = createContext(false)
