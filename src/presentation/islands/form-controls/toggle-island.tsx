/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Toggle } from '@base-ui/react/toggle'
import { resolveClasses } from '@/presentation/design/resolve-classes'
import { computeToggleClasses } from '@/presentation/design/toggle-default-classes'
import { useLazySharedFilterPublisher } from '@/presentation/islands/hooks/use-lazy-shared-filter-publisher'
import type { SharedFilterPublisherConfig } from '@/presentation/islands/hooks/use-shared-filter-publisher'
import type { ReactElement } from 'react'

interface ToggleIslandProps {
  readonly pressed?: boolean
  readonly disabled?: boolean
  readonly variant?: 'default' | 'outline'
  readonly size?: 'sm' | 'default' | 'lg'
  readonly label?: string
  readonly className?: string
  readonly id?: string
  readonly 'data-testid'?: string
  /** The channel the control publishes its value on, as a condition or a param. */
  readonly publishes?: SharedFilterPublisherConfig
}

/**
 * Toggle island — Base UI `Toggle`, drawn on shadcn/ui's `Toggle` anatomy
 * (`data-slot="toggle"`, `toggleVariants`). The pressed state is Base UI's
 * `aria-pressed`. Author `className` is merged over the recipe through
 * `resolveClasses`, so a conflicting utility replaces the default.
 */
export default function ToggleIsland({
  pressed = false,
  disabled = false,
  variant = 'default',
  size = 'default',
  label,
  className,
  id,
  'data-testid': testId,
  publishes,
}: ToggleIslandProps): ReactElement {
  const publish = useLazySharedFilterPublisher(publishes)
  return (
    <Toggle
      defaultPressed={pressed}
      onPressedChange={(on) => publish(on)}
      disabled={disabled}
      className={resolveClasses(computeToggleClasses({ variant, size }), className)}
      id={id}
      data-testid={testId}
      data-slot="toggle"
      data-variant={variant}
      data-label={label}
      aria-label={label}
    >
      {label}
    </Toggle>
  )
}
