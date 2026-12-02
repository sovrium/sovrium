/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement, type ReactNode } from 'react'
import { toSafeAssetUrl } from '@/domain/kernel/url/asset-url-safety'
import {
  openPrintAction,
  openPrintHref,
  printLanguageCode,
} from '@/presentation/render/resolve/open-print-gate'
import { omitInternalMarkers } from '../props/internal-marker-props'
import type { ElementProps } from './html-element-renderer'
import type { Languages } from '@/domain/models/app/languages'

/**
 * An `openPrint` button: a link styled as its button, opening the print
 * document of its view in a new tab. It needs no script, so it is drawn
 * usable from the first byte. The render-time gate already left it out for a
 * reader the document refuses (`open-print-gate.ts`). `undefined` for any
 * other action.
 */
export function renderOpenPrintLink(options: {
  readonly action?: unknown
  readonly props: ElementProps
  readonly content: string | undefined
  readonly children: readonly ReactNode[]
  readonly lang?:
    | { readonly currentLang?: string | undefined; readonly languages?: Languages | undefined }
    | undefined
}): ReactElement | undefined {
  const action = openPrintAction({ action: options.action })
  if (action === undefined) return undefined
  const { props, content, children } = options
  const label = (props.label ?? props['data-label']) as string | undefined
  const {
    label: _label,
    'data-label': _dataLabel,
    type: _type,
    disabled: _disabled,
    ...linkProps
  } = omitInternalMarkers(props) as Record<string, unknown>
  const lang = printLanguageCode(options.lang?.currentLang, options.lang?.languages)
  const href = toSafeAssetUrl(openPrintHref(action, lang))
  return (
    <a
      {...linkProps}
      target="_blank"
      rel="noopener noreferrer"
      {...(href !== undefined && { href })}
    >
      {content || (children.length > 0 ? children : undefined) || label}
    </a>
  )
}
