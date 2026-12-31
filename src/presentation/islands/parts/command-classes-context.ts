/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createContext } from 'react'
import type { CommandSlotClasses } from '@/presentation/design/command-default-classes'

/** The palette's styled slots, each a whole class list resolved by the server. */
export type CommandClasses = CommandSlotClasses

/**
 * The slots `design.components.command` styles; empty when it styles none.
 * The palette island provides it, and each slot of the command primitives
 * reads it in place of its recipe.
 */
export const CommandClassesContext = createContext<CommandClasses>({})

/** The recipe on every slot: a palette whose app styles none of them. */
export const NO_COMMAND_CLASSES: CommandClasses = {}
