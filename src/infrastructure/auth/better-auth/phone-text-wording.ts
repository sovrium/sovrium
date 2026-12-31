/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { signInCodeText } from '@/domain/models/app/auth/phone-sign-in-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { appLabelOf } from '@/domain/models/app/pages/app-vars'
import type { AppMetaForOrg } from './auth-database-hooks'

/** The app's name as a text names it. */
const appNameOf = (appMeta: AppMetaForOrg | undefined): string =>
  appMeta?.name === undefined
    ? 'Sovrium'
    : appLabelOf({
        name: appMeta.name,
        ...(appMeta.displayName === undefined ? {} : { displayName: appMeta.displayName }),
      })

/**
 * The text a former number receives when an account without an address
 * replaces it (`sovrium.auth.sms.numberChanged`), in the app's default
 * language. It names no number.
 */
export const numberChangedTextFor = (appMeta: AppMetaForOrg | undefined): string =>
  resolveInterpreterString(
    'auth.sms.numberChanged',
    appMeta?.languages?.default,
    appMeta?.languages
  ).replaceAll('{app}', appNameOf(appMeta))

/**
 * The text carrying `code`, in the app's default language
 * (`sovrium.auth.sms.signInCode`, renamed like any engine string under
 * `languages.translations`), the app's display name in it, one segment long.
 */
export const signInCodeTextFor = (
  appMeta: AppMetaForOrg | undefined,
  code: string,
  minutes: number
): string =>
  signInCodeText(
    resolveInterpreterString(
      'auth.sms.signInCode',
      appMeta?.languages?.default,
      appMeta?.languages
    ),
    { code, app: appNameOf(appMeta), minutes }
  )
