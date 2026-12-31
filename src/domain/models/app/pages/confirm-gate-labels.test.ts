/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, it } from 'bun:test'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import {
  CONFIRM_AFFIRM_LABEL_ATTR,
  CONFIRM_AFFIRM_LABEL_FALLBACK,
  CONFIRM_CANCEL_LABEL_ATTR,
  CONFIRM_CANCEL_LABEL_FALLBACK,
} from '@/domain/models/app/pages/confirm-gate-labels'

describe('confirm-gate label contract', () => {
  // The whole point of the module is that the WRITER and the two READERS agree
  // on a name neither can typo-check against the other. Pinning the literals
  // makes a rename a visible, deliberate edit rather than a silent fallthrough
  // to English (`getAttribute` returns null for an unknown name — it throws
  // nothing).
  it('pins the trigger attribute names the SSR writer and the DOM readers share', () => {
    expect(CONFIRM_CANCEL_LABEL_ATTR).toBe('data-confirm-cancel-label')
    expect(CONFIRM_AFFIRM_LABEL_ATTR).toBe('data-confirm-affirm-label')
  })

  it('uses the `data-` prefix, so the names are valid HTML attributes', () => {
    for (const attribute of [CONFIRM_CANCEL_LABEL_ATTR, CONFIRM_AFFIRM_LABEL_ATTR]) {
      expect(attribute).toMatch(/^data-[a-z-]+$/)
    }
  })

  // The real drift guard. Both readers fall back to these literals when no
  // attribute was stamped, so they must say what the English catalog says. If
  // they diverge, an app renders two fallback chains that disagree — an
  // author's English affirm label beside a stale cancel label.
  it('keeps the last-resort defaults equal to the English catalog entries', () => {
    expect(CONFIRM_AFFIRM_LABEL_FALLBACK).toBe(
      resolveInterpreterString('confirmGate.confirm', 'en')
    )
    expect(CONFIRM_CANCEL_LABEL_FALLBACK).toBe(resolveInterpreterString('confirmGate.cancel', 'en'))
  })

  // English, not French. `DEFAULT_INTERPRETER_LANG` is 'en', so a French
  // last resort would be a second fallback chain disagreeing with the first.
  it('does not fall back to the French strings', () => {
    expect(CONFIRM_AFFIRM_LABEL_FALLBACK).not.toBe(
      resolveInterpreterString('confirmGate.confirm', 'fr')
    )
    expect(CONFIRM_CANCEL_LABEL_FALLBACK).not.toBe(
      resolveInterpreterString('confirmGate.cancel', 'fr')
    )
  })
})
