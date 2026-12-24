/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eventData, stringField, type CdpSend } from './browser-cdp'
import type { PageState } from './browser-page-state'
import type { BrowserDialog } from '@/application/ports/services/browser-driver'

/**
 * The dialogs a page opens, answered at once on Chrome ([internal ref] D3.5): an
 * unanswered `alert` wedges every later input and evaluation.
 */

const DIALOG_ANSWERS: Readonly<Record<BrowserDialog['dialog'], BrowserDialog['answer']>> = {
  alert: 'accepted',
  confirm: 'no',
  prompt: 'empty',
  beforeunload: 'accepted',
}

/** Answer every dialog the page opens, the same way on both backends ([internal ref] D3.5). */
export const answerDialogs = (state: PageState, send: CdpSend): void => {
  state.view.addEventListener('Page.javascriptDialogOpening', (event: Event) => {
    const type = stringField(eventData(event), 'type') ?? 'alert'
    const dialog = (type in DIALOG_ANSWERS ? type : 'alert') as BrowserDialog['dialog']
    state.dialogs = [...state.dialogs, { dialog, answer: DIALOG_ANSWERS[dialog] }]
    const params =
      dialog === 'prompt' ? { accept: true, promptText: '' } : { accept: dialog !== 'confirm' }
    // Swallowed: the view closed while the dialog was open, so there is nothing left to
    // answer. A dialog left open by any other failure stalls the page, and the step's own
    // timeout reports it.
    void send('Page.handleJavaScriptDialog', params).catch(() => undefined)
  })
}
