/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { AlertVariant } from '@/presentation/design/alert-default-classes'
import type { BadgeVariant } from '@/presentation/design/feedback-default-classes'

/**
 * The variant an instance renders in, as `design.components.<type>.variants`
 * keys it, read by the renderer that draws the instance and by the resolver
 * that styles it, so the two never name different variants.
 *
 * A badge's tone is its `badgeVariant`; an alert's is its `alertVariant`, else
 * the older top-level `variant`, else `props.variant`; either draws in
 * `default` when none names one of its tones. A button with no `variant`
 * renders in `default` too; every other type renders in its `variant`, or in
 * none. A badge in a mode (`variant: status` or `contrast`) renders in its tone
 * AND its mode, in that order, so the mode's entry wins a conflict.
 */

const BADGE_VARIANTS: ReadonlySet<string> = new Set<BadgeVariant>([
  'default',
  'secondary',
  'destructive',
  'outline',
  'ghost',
  'link',
  'success',
  'warning',
  'info',
])

const ALERT_VARIANTS: ReadonlySet<string> = new Set<AlertVariant>([
  'default',
  'destructive',
  'warning',
  'info',
  'success',
])

/** The tone a badge's `badgeVariant` names; base-nova's `default` when unset or unknown. */
export const badgeToneOf = (badge: { readonly badgeVariant?: unknown }): BadgeVariant =>
  typeof badge.badgeVariant === 'string' && BADGE_VARIANTS.has(badge.badgeVariant)
    ? (badge.badgeVariant as BadgeVariant)
    : 'default'

/**
 * `alertVariant`, else the older top-level `variant`, else `props.variant`;
 * `default` when none of them names a tone.
 */
export const alertToneOf = (
  alert: { readonly alertVariant?: unknown; readonly variant?: unknown },
  propsVariant: unknown
): AlertVariant => {
  const raw = alert.alertVariant ?? alert.variant ?? propsVariant
  return typeof raw === 'string' && ALERT_VARIANTS.has(raw) ? (raw as AlertVariant) : 'default'
}

/** A badge's drawing modes, keyed in `variants` beside its tones (the two sets are disjoint). */
const BADGE_MODES: ReadonlySet<string> = new Set(['status', 'contrast'])

/** The keys a node may carry its variant on; `type` keeps the shape from being a weak type. */
interface VariantCarrier {
  readonly type?: unknown
  readonly variant?: unknown
  readonly badgeVariant?: unknown
  readonly alertVariant?: unknown
}

const named = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined

/**
 * @param type - The engine type being drawn.
 * @param component - The decoded node.
 * @param props - The node's merged `props`.
 * @returns The variant name, the tone then the mode for a badge in a mode, or
 *   `undefined` when the type renders in none.
 */
export const renderedVariantOf = (
  type: string,
  component: VariantCarrier,
  props: Readonly<Record<string, unknown>> | undefined
): string | readonly string[] | undefined => {
  if (type === 'badge') {
    const mode = named(component.variant)
    return BADGE_MODES.has(mode ?? '')
      ? [badgeToneOf(component), mode as string]
      : badgeToneOf(component)
  }
  if (type === 'alert') return alertToneOf(component, props?.['variant'])
  const variant = named(component.variant)
  return type === 'button' ? (variant ?? 'default') : variant
}
