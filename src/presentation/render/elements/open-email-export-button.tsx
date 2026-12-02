/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement } from 'react'
import { resolveInterpreterStringOverrides } from '@/domain/models/app/languages/translation-resolver'
import { computeLabelClasses } from '@/presentation/design/form-layout-classes'
import {
  computeInputRecipeClasses,
  computeTextareaDefaultClasses,
} from '@/presentation/design/input-default-classes'
import { omitInternalMarkers } from '../props/internal-marker-props'
import type { ElementProps } from './html-element-renderer'
import type { Languages } from '@/domain/models/app/languages'
import type { EmailExportAction } from '@/presentation/render/resolve/open-email-export-gate'

/**
 * An `openEmailExport` button: the email-export island's host, holding the
 * button drawn disabled until the island mounts. The render-time gate already
 * left it out for a reader the table's `export` permission does not admit.
 * The dialog's words follow `lang` (`emailExport.*`), sent only where they
 * differ from English.
 */
export function renderOpenEmailExportButton(
  action: EmailExportAction,
  props: ElementProps,
  label: string | undefined,
  lang?: { readonly currentLang?: string; readonly languages?: Languages }
): ReactElement {
  const words = resolveInterpreterStringOverrides(
    ['emailExport.'],
    lang?.currentLang,
    lang?.languages
  )
  const {
    label: declared,
    'data-label': dataLabel,
    ...buttonProps
  } = omitInternalMarkers(props) as Record<string, unknown>
  const name = label ?? [declared, dataLabel].find((value) => typeof value === 'string')
  const islandProps = {
    // The table as the action names it (its id or its name), as every table route reads it.
    table: action.table,
    ...(action.view === undefined ? {} : { view: action.view }),
    formats: action.formats ?? ['csv', 'xlsx'],
    label: name ?? '',
    buttonProps,
    classes: {
      label: computeLabelClasses(),
      input: computeInputRecipeClasses(),
      textarea: computeTextareaDefaultClasses(),
    },
    ...(words !== undefined && { uiStrings: words }),
  }
  return (
    <div
      className="contents"
      data-island="open-email-export"
      data-island-props={JSON.stringify(islandProps)}
    >
      <button
        type="button"
        {...buttonProps}
        disabled
      >
        {name}
      </button>
    </div>
  )
}
