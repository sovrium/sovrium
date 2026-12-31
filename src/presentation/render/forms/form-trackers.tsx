/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isDraftForm } from '@/domain/models/app/forms/form-availability-flow'
import { trackersServed } from '@/domain/models/app/forms/form-tracker-service'
import { InlineScript } from '@/presentation/design/inline-script'
import { ConsentBanner } from '@/presentation/render/page/consent-banner'
import {
  formHeldTrackers,
  FRAMED_CONSENT_BANNER_SCRIPT,
} from '@/presentation/render/scripts/form-tracker-scripts'
import type { App } from '@/domain/models/app'
import type { Form } from '@/domain/models/app/forms'

/**
 * A form page's tracking pixels and the consent banner they need: each tracker
 * held behind its purpose, then the app's one banner (whose runtime starts the
 * held ones a stored choice already grants), then the line that takes the
 * banner out of a frame. Nothing for a form without trackers, a draft's
 * preview, a page served for a frame (`?embed=true`), or a serve carrying a key
 * to someone's answers (an edit or resume link), whatever the config says.
 */
export function FormTrackers({
  app,
  form,
  lang,
  framed,
  carriesToken,
}: {
  readonly app: App
  readonly form: Form
  readonly lang: string | undefined
  readonly framed: boolean
  readonly carriesToken: boolean
}) {
  const trackers = trackersServed(form, { framed, carriesToken, draft: isDraftForm(form) })
  if (trackers.length === 0 || app.consent === undefined) return undefined
  return (
    <>
      {formHeldTrackers(form.name, trackers).map((held) => (
        <script
          key={held.provider}
          type="text/plain"
          data-consent={held.purpose}
          data-form-tracker={held.provider}
          // eslint-disable-next-line sovrium/require-sanitized-html -- engine-authored tracker code; every value it carries is a schema-checked id or the form's name, written by serializeJsonForScript
          dangerouslySetInnerHTML={{ __html: held.code }}
        />
      ))}
      <ConsentBanner
        consent={{ declaration: app.consent, languages: app.languages }}
        lang={lang}
        {...(app.design === undefined ? {} : { design: app.design })}
      />
      <InlineScript source={FRAMED_CONSENT_BANNER_SCRIPT} />
    </>
  )
}
