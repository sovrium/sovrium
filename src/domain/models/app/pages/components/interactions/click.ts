/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * Click animation types
 *
 * Animations triggered when component is clicked:
 * - pulse: Subtle scale pulse
 * - bounce: Playful bounce effect
 * - shake: Shake horizontally
 * - flash: Quick opacity flash
 * - ripple: Material Design ripple from click point
 * - none: No animation
 */
export const ClickAnimationSchema = Schema.Literals([
  'pulse',
  'bounce',
  'shake',
  'flash',
  'ripple',
  'none',
]).annotate({
  description: 'Animation to trigger on click',
})

/**
 * Element ID selector pattern (#elementId)
 *
 * Must start with # followed by a letter, then alphanumeric characters and hyphens.
 *
 * @example
 * ```typescript
 * const selectors = ['#hero-section', '#pricing', '#contactForm']
 * ```
 */
export const ElementIdSelectorSchema = Schema.String.pipe(
  Schema.check(
    Schema.isPattern(/^#[a-zA-Z][a-zA-Z0-9-]*$/, {
      message:
        'Element ID selector must start with # followed by a letter, then alphanumeric characters and hyphens',
    })
  )
)

/**
 * Actions triggered when component is clicked
 *
 * Supports multiple action types (all optional):
 * - animation: Visual feedback animation
 * - navigate: Client-side navigation to internal path or anchor
 * - openUrl: Open external URL
 * - openInNewTab: Open link in new tab (used with openUrl)
 * - scrollTo: Smooth scroll to element by ID
 * - toggleElement: Show/hide element by ID
 * - submitForm: Submit form by ID
 *
 * Multiple actions can be combined (e.g., play animation then navigate).
 *
 * @example
 * ```typescript
 * const clickInteraction = {
 *   animation: 'pulse',
 *   navigate: '/contact'
 * }
 *
 * const externalLink = {
 *   animation: 'ripple',
 *   openUrl: 'https://example.com',
 *   openInNewTab: true
 * }
 *
 * const scrollToSection = {
 *   animation: 'ripple',
 *   scrollTo: '#pricing-section'
 * }
 *
 * const openModal = {
 *   modal: 'settings-modal'
 * }
 * ```
 *
 */
export const ClickInteractionSchema = Schema.Struct({
  animation: Schema.optional(ClickAnimationSchema),
  navigate: Schema.optional(
    Schema.String.annotate({
      description:
        'Where a click sends the reader: a path on this site, `#section-id`, a web address, or a `mailto:` or `tel:` address. Any other address is not followed.',
      examples: ['/contact', '/pricing', '#section-id'],
    })
  ),
  openUrl: Schema.optional(
    Schema.String.annotate({
      description:
        'The address a click opens: a web address, a path on this site, or a `mailto:` or `tel:` address. Any other address is not followed.',
    })
  ),
  openInNewTab: Schema.optional(
    Schema.Boolean.annotate({
      description: 'Opens the link in a new browser tab instead of the current one.',
    })
  ),
  scrollTo: Schema.optional(
    ElementIdSelectorSchema.annotate({
      description: 'Scrolls the page to the element with this id instead of navigating.',
    })
  ),
  toggleElement: Schema.optional(
    ElementIdSelectorSchema.annotate({
      description:
        'Shows or hides the element with this id. The button is a disclosure: it names the element with aria-controls, keeps aria-expanded in step, and Escape closes the element and returns the focus to the button; an element with role dialog takes the focus when it opens.',
    })
  ),
  submitForm: Schema.optional(
    ElementIdSelectorSchema.annotate({
      description: 'Form ID to submit',
    })
  ),
  modal: Schema.optional(
    Schema.String.annotate({
      description: 'Modal section ID to open when clicked',
    })
  ),
}).annotate({
  title: 'Click Interaction',
  description: 'Actions triggered when component is clicked',
})

/** @public */
export type ClickAnimation = Schema.Schema.Type<typeof ClickAnimationSchema>
/** @public */
export type ElementIdSelector = Schema.Schema.Type<typeof ElementIdSelectorSchema>
/** @public */
export type ClickInteraction = Schema.Schema.Type<typeof ClickInteractionSchema>
