/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computeAlertDialogMediaClasses } from '@/presentation/design/dialog-default-classes'
import { LucideGlyph } from '@/presentation/design/lucide-glyph'
import type { ReactElement } from 'react'

/**
 * An alert dialog's icon tile, decorative; nothing when it names no icon. Kept
 * apart from `dialog-parts.tsx`, which the bottom drawer also imports, so the
 * Lucide glyph stays out of that island's closure.
 */
export function DialogMedia({
  iconNode,
  iconName,
}: {
  readonly iconNode: unknown
  readonly iconName?: string
}): ReactElement | undefined {
  if (iconNode === undefined) return undefined
  return (
    <div
      data-slot="alert-dialog-media"
      aria-hidden="true"
      className={computeAlertDialogMediaClasses()}
    >
      <LucideGlyph
        iconNode={iconNode}
        name={iconName}
      />
    </div>
  )
}
