/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement } from 'react'
import { resolveInterpreterStringOverrides } from '@/domain/models/app/languages/translation-resolver'
import { computePartButtonClasses } from '@/presentation/design/button-variant-classes'
import { computeLabelClasses } from '@/presentation/design/form-layout-classes'
import {
  computeInputRecipeClasses,
  computeTextareaDefaultClasses,
} from '@/presentation/design/input-default-classes'
import { omitInternalMarkers } from '../props/internal-marker-props'
import type { ElementProps } from './html-element-renderer'
import type { Languages } from '@/domain/models/app/languages'
import type { PageAiAction } from '@/presentation/render/resolve/open-ai-action-gate'

/** The panel a page AI button opens, under the button: a card holding the agent's words. */
const PANEL_CLASSES =
  'mt-2 flex w-full flex-col gap-3 rounded-xl border border-border bg-card p-4 text-sm text-card-foreground'

/** What the agent wrote: plain text, its line breaks kept. */
const TEXT_CLASSES = 'leading-relaxed wrap-break-word whitespace-pre-wrap'

/** A quiet line under the text: how many rows were read, or what went wrong. */
const NOTE_CLASSES = 'text-xs text-muted-foreground'

/** The words of the panel each kind opens, sent only where they differ from English. */
const WORD_PREFIX: Readonly<Record<PageAiAction['action'], string>> = {
  openAiSummary: 'aiSummary.',
  openAiDrafts: 'aiDrafts.',
}

/**
 * A page AI button (`openAiSummary`, `openAiDrafts`): the host of the panel
 * the `ai-chat` island draws for it. Like the chat, the island mounts when the
 * reader first uses its host: the button is drawn live, and the press that
 * woke the island is replayed on the mounted button. The render-time gate already left it out for a person
 * the table does not admit. The island receives only what the button names:
 * the table, the view, the agent and the words, never a prompt or a field
 * list it could send back.
 */
export function renderOpenAiActionButton(
  action: PageAiAction,
  props: ElementProps,
  label: string | undefined,
  lang?: { readonly currentLang?: string; readonly languages?: Languages }
): ReactElement {
  const words = resolveInterpreterStringOverrides(
    [WORD_PREFIX[action.action]],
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
    aiAction: {
      kind: action.action,
      table: action.table,
      agent: action.agent,
      ...(action.view === undefined ? {} : { view: action.view }),
      ...(action.fields === undefined ? {} : { fields: action.fields }),
      questions: action.questions !== false,
      maxCount: action.maxCount ?? 5,
      label: name ?? '',
      buttonProps,
      classes: {
        panel: PANEL_CLASSES,
        text: TEXT_CLASSES,
        note: NOTE_CLASSES,
        label: computeLabelClasses(),
        input: computeInputRecipeClasses(),
        textarea: computeTextareaDefaultClasses(),
        button: computePartButtonClasses({ variant: 'default', size: 'sm' }),
        quiet: computePartButtonClasses({ variant: 'outline', size: 'sm' }),
      },
      ...(words !== undefined && { uiStrings: words }),
    },
  }
  return (
    <div
      className="contents"
      data-island="ai-chat"
      data-island-props={JSON.stringify(islandProps)}
    >
      <button
        type="button"
        {...buttonProps}
      >
        {name}
      </button>
    </div>
  )
}
