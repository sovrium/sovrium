/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { renderToString } from 'react-dom/server'
import { answeredNatively } from '@/domain/models/app/forms/submission-ledger-service'
import { NativeSuccessPage, type NativeSuccessContext } from './form-native-success-page'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** {@link NativeSuccessPage} as markup, for a host page placing the form; `undefined` when none. */
export function renderNativeSuccessPage(
  app: Readonly<App>,
  form: Readonly<Form>,
  context: NativeSuccessContext
): string | undefined {
  if (!answeredNatively(form, context.query)) return undefined
  return renderToString(
    <NativeSuccessPage
      app={app}
      form={form}
      context={context}
    />
  )
}
