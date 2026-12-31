/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement } from 'react'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { computeAuthFeedbackBannerClasses } from '@/presentation/design/form-layout-classes'
import type { Languages } from '@/domain/models/app/languages'

/**
 * An enrolment form drawn for an account the app requires to enrol, with why
 * she is there above it (`requiredBy` is the app's name, stamped by
 * `two-factor-requirement-stamp.ts`). Drawn by the server outside the island,
 * so it is there before the script runs and stays once it has; any other form
 * is returned as it was.
 */
export function withEnrolmentNotice(
  form: ReactElement,
  requiredBy: string | undefined,
  localized: { readonly lang?: string; readonly languages?: Languages }
): ReactElement {
  if (requiredBy === undefined) return form
  const { lang, languages } = localized
  const words = resolveInterpreterString(
    'twoFactor.requiredNotice',
    lang ?? languages?.default,
    languages
  )
  return (
    <div className="flex flex-col gap-3">
      <p
        role="status"
        data-two-factor-required=""
        className={`${computeAuthFeedbackBannerClasses()} border`}
      >
        {words.replaceAll('{app}', () => requiredBy)}
      </p>
      {form}
    </div>
  )
}
