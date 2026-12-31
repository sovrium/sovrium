/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `alert` SSR renderer — shadcn/ui's Alert anatomy.
 *
 *   <div data-slot="alert" role="alert" data-variant>
 *     <svg/>                                   the variant's icon
 *     <div data-slot="alert-title"/>           when `title` is set
 *     <div data-slot="alert-description"/>     `content`, else the children
 *     <div data-slot="alert-action">           when `props.dismissible`
 *       <button aria-label/>                   `toast.dismiss`, in the page language
 *     </div>
 *   </div>
 *
 * The variant is `alertVariant`, else the older top-level `variant`, else
 * `props.variant`. The
 * `props` bag still reaches the root, so `props.variant` stays an attribute there.
 * An app's `design.colors.<variant>` (with its `<variant>-light` ground) tints the
 * alert by that same key, whichever of the three names it.
 *
 * The close button toggles the alert through the page's delegated
 * `data-click-toggle-element` script, targeting a server-minted id: there is
 * no island and nothing to hydrate.
 */

import { CircleAlert, CircleCheck, Info, TriangleAlert, X, type LucideIcon } from 'lucide-react'
import {
  resolveInterpreterString,
  resolveTranslationPattern,
} from '@/domain/models/app/languages/translation-resolver'
import {
  computeAlertActionClasses,
  computeAlertClasses,
  computeAlertDescriptionClasses,
  computeAlertTitleClasses,
  type AlertVariant,
} from '@/presentation/design/alert-default-classes'
import { buttonSlotAttributes } from '@/presentation/design/button-default-classes'
import { computePartButtonClasses } from '@/presentation/design/button-variant-classes'
import { buildAlertVariantStyles } from '../elements/html-element-helpers'
import { alertToneOf } from '../elements/rendered-variant'
import { omitInternalMarkers } from '../props/internal-marker-props'
import { mergePrestyle } from './interactive-prestyle-builders'
import type { ComponentRenderer } from './component-dispatch-config'
import type { Languages } from '@/domain/models/app/languages'
import type { ReactElement } from 'react'

/** Each tone's icon: the glyph is what tells the four card-coloured tones apart. */
const ALERT_ICON: Readonly<Record<AlertVariant, LucideIcon>> = {
  default: Info,
  info: Info,
  success: CircleCheck,
  warning: TriangleAlert,
  destructive: CircleAlert,
}

/** The close button, in the corner the base string pads for, named `label`. */
function dismissAction(alertId: string, label: string): ReactElement {
  return (
    <div
      data-slot="alert-action"
      className={computeAlertActionClasses()}
    >
      <button
        {...buttonSlotAttributes('icon-xs')}
        type="button"
        aria-label={label}
        data-click-toggle-element={`[data-alert-id="${alertId}"]`}
        className={computePartButtonClasses({ variant: 'ghost', size: 'icon-xs' })}
      >
        <X aria-hidden="true" />
      </button>
    </div>
  )
}

/**
 * The title row, when the alert names one. `title` is read off the component,
 * never the `props` bag (where it would be the native tooltip attribute), so
 * its `$t:` key is resolved here: the pipeline substitutes `props` only.
 */
function titleOf(
  title: unknown,
  lang: string | undefined,
  languages: Languages | undefined
): ReactElement | undefined {
  if (typeof title !== 'string' || title === '') return undefined
  return (
    <div
      data-slot="alert-title"
      className={computeAlertTitleClasses()}
    >
      {resolveTranslationPattern(title, lang ?? languages?.default ?? '', languages)}
    </div>
  )
}

/** An app's `design.colors.<variant>` tint, under any author `style`; absent when neither. */
function styleOf(
  variant: unknown,
  design: Parameters<typeof buildAlertVariantStyles>[1],
  style: unknown
): { readonly style?: Record<string, unknown> } {
  const merged = {
    ...buildAlertVariantStyles(typeof variant === 'string' ? variant : undefined, design),
    ...((style as Record<string, unknown> | undefined) ?? {}),
  }
  return Object.keys(merged).length === 0 ? {} : { style: merged }
}

/**
 * The colour name the alert is tinted by: the same key, in the same order, as
 * the tone it is drawn in, but kept raw so a palette role outside the five
 * tones (`brand`) still names its colour.
 */
const tintNameOf = (
  alert: { readonly alertVariant?: unknown; readonly variant?: unknown } | undefined,
  propsVariant: unknown
): unknown => alert?.alertVariant ?? alert?.variant ?? propsVariant

export const alertComponent: ComponentRenderer<'alert'> = ({
  elementProps,
  content,
  renderedChildren,
  design,
  component,
  currentLang,
  languages,
}) => {
  const variant = alertToneOf(component ?? {}, elementProps['variant'])
  const Icon = ALERT_ICON[variant]
  const { dismissible, className, style, ...domProps } = omitInternalMarkers(elementProps)
  const alertId = dismissible === true ? crypto.randomUUID() : undefined
  return (
    <div
      {...domProps}
      {...(alertId === undefined ? {} : { 'data-alert-id': alertId })}
      data-slot="alert"
      data-variant={variant}
      role="alert"
      className={mergePrestyle(computeAlertClasses({ variant }), className as string | undefined)}
      {...styleOf(tintNameOf(component, domProps['variant']), design, style)}
    >
      <Icon aria-hidden="true" />
      {titleOf(component?.title, currentLang, languages)}
      <div
        data-slot="alert-description"
        className={computeAlertDescriptionClasses()}
      >
        {content || renderedChildren}
      </div>
      {alertId === undefined
        ? undefined
        : dismissAction(alertId, resolveInterpreterString('toast.dismiss', currentLang, languages))}
    </div>
  )
}
