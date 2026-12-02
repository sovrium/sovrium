/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- SSR-only document
   co-located with its `renderPasswordPrompt` serialisation helper; never
   participates in client-side HMR. Mirrors form-closed-renderer.tsx. */

import { renderToString } from 'react-dom/server'
import { displayNameOf } from '@/domain/models/app/display-name-service'
import { resolveForLanguage } from '@/domain/models/app/languages/locale-lookup-service'
import { getVersionedCssPath } from '@/infrastructure/css/versioned-css-path'
import {
  buttonSlotAttributes,
  computeButtonDefaultClasses,
} from '@/presentation/design/button-default-classes'
import { computeInputDefaultClasses } from '@/presentation/design/input-default-classes'
import type { App } from '@/domain/models/app'

/**
 * The prompt a shared password (`access.password`) puts in front of a form or
 * a page: one password field and an Unlock button, and nothing of what it
 * guards: no title, no description, no field, and a `noindex` robots tag. It
 * posts to `action`, carrying `returnTo` so the right password sends the
 * visitor back to the address she asked for.
 */
export type PasswordPromptNotice = 'wrong' | 'locked'

interface PasswordPromptLabels {
  readonly title: string
  readonly heading: string
  /** `{app}` is the app's name: never the form's or the page's, which could say what is guarded. */
  readonly lead: string
  readonly password: string
  readonly unlock: string
  readonly wrong: string
  /** `{minutes}` is a count of minutes, rounded up from `Retry-After`. */
  readonly locked: string
  readonly lockedOne: string
}

const EN: PasswordPromptLabels = {
  title: 'Password required',
  heading: 'Enter the password',
  lead: '{app} protects this address. Type the password you were given to open it.',
  password: 'Password',
  unlock: 'Unlock',
  wrong: 'That password is not right. Check it and try again.',
  locked: 'Too many attempts. Try again in {minutes} minutes.',
  lockedOne: 'Too many attempts. Try again in 1 minute.',
}

const FR: PasswordPromptLabels = {
  title: 'Mot de passe requis',
  heading: 'Saisissez le mot de passe',
  lead: '{app} protège cette adresse. Saisissez le mot de passe qui vous a été donné pour l’ouvrir.',
  password: 'Mot de passe',
  unlock: 'Déverrouiller',
  wrong: 'Ce mot de passe n’est pas le bon. Vérifiez-le et réessayez.',
  locked: 'Trop de tentatives. Réessayez dans {minutes} minutes.',
  lockedOne: 'Trop de tentatives. Réessayez dans 1 minute.',
}

/** The engine's own words, in the document language; any other language reads English. */
const labelsFor = (lang: string): PasswordPromptLabels =>
  resolveForLanguage({ en: EN, fr: FR }, lang, EN)

/** What the prompt is drawn with for one request. */
export interface PasswordPromptRequest {
  /** The unlock endpoint the prompt posts to. */
  readonly action: string
  /** The address the right password returns the visitor to. */
  readonly returnTo: string
  /** The document language. */
  readonly lang: string
  /** A wrong password, or too many: the alert above the field. */
  readonly notice?: PasswordPromptNotice
  /** Seconds until a locked prompt takes a password again. */
  readonly retryAfter?: number
}

/** The lockout's words: the minutes left, rounded up, one minute said in the singular. */
const lockedWords = (labels: PasswordPromptLabels, retryAfter: number | undefined): string => {
  const minutes = Math.max(1, Math.ceil((retryAfter ?? 60) / 60))
  return minutes === 1 ? labels.lockedOne : labels.locked.replace('{minutes}', String(minutes))
}

const NOTICE_ID = 'shared-password-notice'

/** The prompt's alert, its form and its one field. */
function PasswordPromptForm(props: {
  readonly labels: PasswordPromptLabels
  readonly request: PasswordPromptRequest
}): React.JSX.Element {
  const { labels, request } = props
  const locked = request.notice === 'locked'
  return (
    <>
      {request.notice !== undefined && (
        <div
          id={NOTICE_ID}
          role="alert"
          className="text-destructive text-sm"
        >
          {locked ? lockedWords(labels, request.retryAfter) : labels.wrong}
        </div>
      )}
      <form
        method="post"
        action={request.action}
        className="flex flex-col gap-3"
      >
        <input
          type="hidden"
          name="returnTo"
          value={request.returnTo}
        />
        <label
          htmlFor="shared-password"
          className="text-sm font-medium"
        >
          {labels.password}
        </label>
        <input
          id="shared-password"
          type="password"
          name="password"
          required
          autoComplete="current-password"
          className={computeInputDefaultClasses()}
          // A refusal is said on the field: marked, and described by the alert's words.
          {...(request.notice === undefined
            ? {}
            : { 'aria-invalid': true, 'aria-describedby': NOTICE_ID })}
          disabled={locked}
        />
        <button
          type="submit"
          className={computeButtonDefaultClasses()}
          {...buttonSlotAttributes()}
          disabled={locked}
        >
          {labels.unlock}
        </button>
      </form>
    </>
  )
}

function PasswordPromptPage(props: {
  readonly app: Readonly<App>
  readonly request: PasswordPromptRequest
}): React.JSX.Element {
  const { app, request } = props
  const labels = labelsFor(request.lang)
  return (
    <html lang={request.lang}>
      <head>
        <meta charSet="UTF-8" />
        <meta
          name="viewport"
          content="width=device-width, initial-scale=1.0"
        />
        <meta
          name="robots"
          content="noindex, nofollow"
        />
        <title>{labels.title}</title>
        <link
          rel="stylesheet"
          href={getVersionedCssPath(app as App)}
        />
      </head>
      <body>
        <main
          className="mx-auto flex min-h-screen w-full max-w-sm flex-col justify-center gap-4 p-6"
          data-password-prompt=""
        >
          <h1 className="text-xl font-semibold">{labels.heading}</h1>
          <p className="text-muted-foreground text-sm">
            {labels.lead.replace('{app}', () => displayNameOf(app))}
          </p>
          <PasswordPromptForm
            labels={labels}
            request={request}
          />
        </main>
      </body>
    </html>
  )
}

/** Render the password prompt as a complete HTML document. */
export function renderPasswordPrompt(app: Readonly<App>, request: PasswordPromptRequest): string {
  return `<!DOCTYPE html>\n${renderToString(
    <PasswordPromptPage
      app={app}
      request={request}
    />
  )}`
}
