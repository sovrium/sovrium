/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Only the client runtime dispatches an action button, and that runtime is a
 * lazily imported chunk that can land after the page is on screen: a press
 * before it runs would do nothing at all — no confirm, no request. So the
 * button is drawn disabled and marked until the runtime enables it
 * (`islands/runtime/awaiting-script-controls.ts`). A button the author drew
 * disabled is left as authored: the runtime would otherwise enable it.
 */
export const AWAITING_SCRIPT_ATTRS = { disabled: true, 'data-awaits-script': '' } as const

/**
 * The same marks for a button the page would act on without the runtime — it
 * opens a page, a sheet or a dialog — when it carries a `confirm`, which the
 * runtime alone can ask (`islands/runtime/press-gate.ts`). None for a button
 * that asks nothing or does nothing, or that the author drew disabled.
 */
export const awaitingConfirmAttributes = (
  props: Readonly<Record<string, unknown>>,
  click: object | undefined
): Partial<typeof AWAITING_SCRIPT_ATTRS> =>
  click !== undefined &&
  !props['disabled'] &&
  (props['data-confirm'] !== undefined || props['data-confirm-config'] !== undefined)
    ? AWAITING_SCRIPT_ATTRS
    : {}
