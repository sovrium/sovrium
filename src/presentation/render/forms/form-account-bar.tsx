/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { displayNameOf } from '@/domain/models/app/display-name-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { computeButtonDefaultClasses } from '@/presentation/design/button-default-classes'
import { resolveComponentClasses } from '@/presentation/design/resolve-component-classes'
import { buildAuthDataAttributes } from '@/presentation/render/elements/button-auth-action'
import { ClientRuntimeScript } from '@/presentation/render/page/client-script-paths'
import { resolveText } from './form-field-text'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/** Who a form's own page is drawn for: a signed-in reader, outside a frame. */
export interface FormAccountReader {
  readonly signedIn?: boolean | undefined
  readonly framed?: boolean | undefined
}

/**
 * The row above a hosted form and above each of its closing screens, for a
 * signed-in reader: a link back to the app's landing and Sign out, which the
 * page's client runtime sends to the sign-in endpoint. A signed-out visitor
 * and a form in a frame or on a page get none: the host carries its own, so
 * nothing is drawn for them.
 */
export function FormAccountBar({
  app,
  form,
  lang,
  reader,
  embed = false,
}: {
  readonly app: App
  readonly form: Form
  readonly lang: string
  readonly reader: FormAccountReader | undefined
  readonly embed?: boolean
}) {
  if (embed || reader?.signedIn !== true || reader.framed === true) return undefined
  const { languages } = app
  const appName = resolveText(displayNameOf(app), languages, app.name, lang)
  const back = resolveInterpreterString('form.backToApp', lang, languages)
    .split('{app}')
    .join(appName)
  const signOut = resolveInterpreterString('form.signOut', lang, languages)
  const after = form.access?.redirectTo ?? '/'
  return (
    <>
      <nav
        className="form-account flex items-center justify-between gap-3 px-4 py-2 text-sm"
        aria-label={resolveInterpreterString('form.accountNavigation', lang, languages)}
        data-form-account={form.name}
      >
        <a
          href={app.auth?.landingPath ?? '/'}
          className="underline"
        >
          {back}
        </a>
        <button
          type="button"
          className={resolveComponentClasses({
            design: app.design,
            type: 'button',
            variant: 'outline',
            defaults: computeButtonDefaultClasses({ variant: 'outline' }),
          })}
          data-component-type="button"
          data-slot="button"
          {...buildAuthDataAttributes({
            type: 'auth',
            method: 'logout',
            onSuccess: { navigate: after },
          })}
        >
          {signOut}
        </button>
      </nav>
      <ClientRuntimeScript />
    </>
  )
}
