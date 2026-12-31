/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The command palette's classes from `design.components.command`, merged with
 * the palette's own recipe on the server so the island applies each as it
 * comes: the panel (`root`), the search box, each group (whose `groupLabel`
 * rides behind the heading variant), each row and each keycap.
 *
 * The island is shared by the placed palette and the built-in one, so all of
 * their hosts carry the same map.
 */

import { applyPartElementVariant } from '@/domain/models/app/design/part-element-variant-service'
import { cn } from '@/presentation/design/class-merge'
import {
  COMMAND_DIALOG_CLASSES,
  COMMAND_GROUP_CLASSES,
  COMMAND_INPUT_CLASSES,
  COMMAND_ITEM_CLASSES,
  COMMAND_SHORTCUT_CLASSES,
  type CommandSlotClasses,
} from '@/presentation/design/command-default-classes'
import type { ComponentDispatchConfig } from './component-dispatch-config'

/** Slot → the recipe it merges over, and the part that styles it. */
const SLOTS = [
  ['dialog', COMMAND_DIALOG_CLASSES, 'root'],
  ['input', COMMAND_INPUT_CLASSES, 'input'],
  ['group', COMMAND_GROUP_CLASSES, 'groupLabel'],
  ['item', COMMAND_ITEM_CLASSES, 'item'],
  ['shortcut', COMMAND_SHORTCUT_CLASSES, 'shortcut'],
] as const satisfies ReadonlyArray<readonly [keyof CommandSlotClasses, string, string]>

/**
 * The palette's classes, only for the slots the entry styles; `undefined`
 * when it styles none, so a page without an entry ships nothing more.
 */
export const commandPaletteClasses = (
  config: Pick<ComponentDispatchConfig, 'designStyles'>
): CommandSlotClasses | undefined => {
  const styles = config.designStyles
  if (styles === undefined) return undefined
  const entries = SLOTS.flatMap(([slot, recipe, part]) => {
    const authored = part === 'root' ? styles.root : (styles.parts[part] ?? '')
    const classes = applyPartElementVariant('command', part, authored)
    if (classes === '') return []
    return [[slot, styles.replace && part === 'root' ? classes : cn(recipe, classes)] as const]
  })
  return entries.length === 0 ? undefined : Object.fromEntries(entries)
}
