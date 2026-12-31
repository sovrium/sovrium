/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { isFormAddress } from './form-address-validation'

/** The link a success page draws after its actions: its words, when it names them, and where it goes. */
export interface SuccessPageLink {
  readonly label?: string
  readonly href: string
}

/** The two keys of a success page that declare its one link. */
interface SuccessPageLinkKeys {
  readonly type: string
  readonly buttonLabel?: string | undefined
  readonly buttonHref?: string | undefined
}

/**
 * Where a success page's link goes: a path on this site through the canonical
 * same-origin check (`toSafeRedirectPath`), any other address only as one a
 * form may send its visitor to (`isFormAddress`), else the home page.
 */
const safeHrefOf = (declared: string): string => {
  if (declared.startsWith('/')) return toSafeRedirectPath(declared) ?? '/'
  return isFormAddress(declared) ? declared : '/'
}

/**
 * The one link a success page draws after its actions (`buttonLabel`,
 * `buttonHref`), or `undefined` when it declares neither, or when the success
 * is not a success page. With no `buttonHref` it goes to the home page; with
 * no `buttonLabel` its caller words it (`form.successContinue`).
 */
export const successPageLinkOf = (
  success: Readonly<SuccessPageLinkKeys> | undefined
): SuccessPageLink | undefined => {
  if (success?.type !== 'successPage') return undefined
  const { buttonLabel, buttonHref } = success
  if (buttonLabel === undefined && buttonHref === undefined) return undefined
  return {
    ...(buttonLabel === undefined ? {} : { label: buttonLabel }),
    href: safeHrefOf(buttonHref ?? '/'),
  }
}
