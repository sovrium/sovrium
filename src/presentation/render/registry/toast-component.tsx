/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { goesWhereWritten } from '@/domain/kernel/url/action-address-pin'
import { resolveTranslationPattern } from '@/domain/models/app/languages/translation-resolver'
import { cn } from '@/presentation/design/class-merge'
import { InlineScript } from '@/presentation/design/inline-script'
import * as Renderers from '../elements'
import { resolveLucideIcon } from '../elements/lucide-resolver'
import { PLACED_TOAST_RUNTIME } from './placed-toast-runtime'
import type { ComponentDispatchConfig, ComponentRenderer } from './component-dispatch-config'
import type { ReactElement, ReactNode } from 'react'

interface PlacedToastFields {
  readonly title?: string
  readonly toastVariant?: string
  readonly duration?: number
  readonly actionLabel?: string
  readonly actionUrl?: string
}

/** The mark a status toast draws before its text, as shadcn/ui's Sonner draws it. */
const STATUS_ICONS: Readonly<Record<string, string>> = {
  success: 'circle-check',
  error: 'octagon-x',
  warning: 'triangle-alert',
  info: 'info',
}

/**
 * The toast's text: its variant's icon (hidden from assistive technology, so
 * the toast reads as its words), then the title over the message, each with
 * its `design.components.toast` part.
 */
function renderToastText(
  config: Pick<ComponentDispatchConfig, 'designStyles' | 'currentLang' | 'languages'>,
  fields: PlacedToastFields,
  message: ReactNode
): readonly ReactElement[] {
  const parts = config.designStyles?.parts
  const Icon = resolveLucideIcon(STATUS_ICONS[fields.toastVariant ?? ''])
  const title =
    fields.title === undefined
      ? undefined
      : resolveTranslationPattern(fields.title, config.currentLang ?? '', config.languages)
  const description = (
    <span
      key="toast-message"
      data-toast-message=""
      data-slot="toast-description"
      className={parts?.description}
    >
      {message}
    </span>
  )
  return [
    ...(Icon === undefined
      ? []
      : [
          <Icon
            key="toast-icon"
            data-slot="toast-icon"
            aria-hidden="true"
            className={cn('size-4 shrink-0', parts?.icon)}
          />,
        ]),
    title === undefined ? (
      description
    ) : (
      <span
        key="toast-text"
        className="grid gap-0.5"
      >
        <span
          data-slot="toast-title"
          className={cn('font-semibold', parts?.title)}
        >
          {title}
        </span>
        {description}
      </span>
    ),
  ]
}

/** An address the action button may post to: one written, and one a request may be sent to. */
const postsTo = (actionUrl: string | undefined): actionUrl is string =>
  actionUrl !== undefined && goesWhereWritten(actionUrl)

/**
 * `toast` placed in the page tree: shadcn/ui's Sonner toast drawn where it is
 * written, in its `toastVariant`, with an optional action button and an
 * optional `duration` after which it leaves.
 */
export const toastComponent: ComponentRenderer = (config) => {
  const { elementProps, content, renderedChildren, interactions, component } = config
  const fields = (component ?? {}) as PlacedToastFields
  const { toastVariant, duration, actionLabel, actionUrl } = fields
  const action =
    actionLabel !== undefined && postsTo(actionUrl) ? (
      <button
        key="toast-action"
        type="button"
        data-toast-action=""
        data-action-url={actionUrl}
      >
        {actionLabel}
      </button>
    ) : undefined
  const behaves = action !== undefined || duration !== undefined
  const toast = Renderers.renderHTMLElement({
    type: 'div',
    props: {
      ...elementProps,
      'data-toast': '',
      'data-placed-toast': '',
      'data-variant': toastVariant ?? 'default',
      ...(duration === undefined ? {} : { 'data-duration': String(duration) }),
    },
    content: undefined,
    // The message has a node of its own, after the icon and the title and
    // beside the action button, as on every toast the page raises.
    children: [
      ...renderToastText(config, fields, content),
      ...renderedChildren,
      ...(action === undefined ? [] : [action]),
    ],
    interactions: interactions,
  })
  if (!behaves) return toast
  return (
    <>
      {toast}
      <InlineScript source={PLACED_TOAST_RUNTIME} />
    </>
  )
}
