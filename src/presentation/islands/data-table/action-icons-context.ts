/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createContext } from 'react'

/**
 * The Lucide geometry of every icon the grid's actions name, keyed by name,
 * resolved on the server (`actionIcons`) and provided at the grid's root.
 */
export const ActionIconsContext = createContext<Readonly<Record<string, unknown>>>({})
