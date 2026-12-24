/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computePartButtonClasses } from '@/presentation/design/button-variant-classes'
import { InlineScript } from '@/presentation/design/inline-script'
import type { ReactElement } from 'react'

/**
 * The comment thread's formatting toolbar, drawn by the server right after the
 * thread for a reader who may write, so it is in the page from the first paint:
 * a toolbar named « Formatting » of five named buttons, each reachable with
 * Tab and never disabled. It sits OUTSIDE the thread's island host, whose
 * mount replaces what the server drew inside it.
 *
 * What the buttons do loads on the comment box's first focus
 * (`islands/comments/comment-formatting.ts`). Until it has, the script below
 * keeps a pressed button on the toolbar (`data-pending`) and focuses the box,
 * which starts the load; the behaviour then applies that press once, to the
 * box's selection, and marks the toolbar `data-ready`, after which the script
 * stands aside. Trusted by construction: a constant, with no interpolation.
 */
const TOOLBAR_RUNTIME = `(function(){var t=document.currentScript&&document.currentScript.previousElementSibling;if(!t)return;t.addEventListener('click',function(e){var b=e.target.closest&&e.target.closest('button[data-comment-format]');if(!b||'ready' in t.dataset)return;t.dataset.pending=b.dataset.commentFormat;var s=t.previousElementSibling,x=s&&s.querySelector('textarea');if(x)x.focus()})})()`

/** The formats the toolbar offers, in order, with the key of each button's words. */
const FORMATS = [
  ['bold', 'bold'],
  ['italic', 'italic'],
  ['link', 'link'],
  ['bulleted', 'bulletedList'],
  ['numbered', 'numberedList'],
] as const

const BUTTON = computePartButtonClasses({ variant: 'ghost', size: 'sm' })

/** The toolbar's words in the page language: its name, and each button's, by key. */
export type CommentToolbarWords = Readonly<Record<string, string>>

/** The server-drawn formatting toolbar, and the script that keeps a press made before it loads. */
export function CommentToolbar({ words }: { readonly words: CommentToolbarWords }): ReactElement {
  return (
    <>
      <div
        role="toolbar"
        aria-label={words['formatting']}
        data-comment-toolbar=""
        className="flex flex-wrap gap-1"
      >
        {FORMATS.map(([format, key]) => (
          <button
            key={format}
            type="button"
            data-slot="button"
            data-size="sm"
            data-comment-format={format}
            className={BUTTON}
          >
            {words[key]}
          </button>
        ))}
      </div>
      <InlineScript source={TOOLBAR_RUNTIME} />
    </>
  )
}
