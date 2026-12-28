/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import * as classes from '@/presentation/design/engine-page-default-classes'
import { buttonLook, EnginePageField } from './engine-page-controls'
import {
  INVITATION_FIELDS,
  INVITATION_PRESS_ATTRIBUTE,
  INVITATION_REFUSAL_ID,
  refusalIdOf,
  type InvitationPress,
} from './organization-invitation-script'
import type { EnginePageContext, EngineDocumentWords } from './engine-page-document-parts'
import type { App } from '@/domain/models/app'
import type { ReactElement, ReactNode } from 'react'

/** A form of one button, sent by the page's script and never by the browser. */
function PressForm({
  app,
  press,
  label,
  variant,
  children,
}: {
  readonly app: App
  readonly press: InvitationPress
  readonly label: string
  readonly variant: 'default' | 'outline'
  readonly children?: ReactNode
}): ReactElement {
  return (
    <form
      method="post"
      noValidate
      className={classes.ENGINE_PAGE_FIELDS}
      {...{ [INVITATION_PRESS_ATTRIBUTE]: JSON.stringify(press) }}
    >
      {children}
      <button
        type="submit"
        disabled
        {...buttonLook(app, variant)}
      >
        {label}
      </button>
      <p
        id={INVITATION_REFUSAL_ID}
        role="alert"
        className={classes.ENGINE_PAGE_REFUSAL}
      />
    </form>
  )
}

/** One of the two passwords, with the place where the page says why it is refused. */
function PasswordField({
  app,
  id,
  label,
}: {
  readonly app: App
  readonly id: string
  readonly label: string
}): ReactElement {
  return (
    <EnginePageField
      app={app}
      id={id}
      label={label}
      refusalId={refusalIdOf(id)}
      input={{ type: 'password', autoComplete: 'new-password', required: true }}
    />
  )
}

/** The three fields of a person with no account. */
function AccountFields({ context: { app, words } }: { readonly context: EnginePageContext }) {
  return (
    <>
      <EnginePageField
        app={app}
        id={INVITATION_FIELDS.name}
        label={words('organizations.join.fields.name')}
        input={{ type: 'text', autoComplete: 'name', maxLength: 200 }}
      />
      <PasswordField
        app={app}
        id={INVITATION_FIELDS.password}
        label={words('organizations.join.fields.password')}
      />
      <PasswordField
        app={app}
        id={INVITATION_FIELDS.confirmation}
        label={words('organizations.join.fields.confirmation')}
      />
    </>
  )
}

/** The words of every refusal of a password, each of the engine's own. */
const passwordRules = (
  words: EngineDocumentWords,
  { min, max }: { readonly min: number; readonly max: number }
): NonNullable<InvitationPress['password']> => ({
  min,
  max,
  tooShort: words('password.minLength', { count: min }),
  tooLong: words('organizations.join.passwordTooLong', { count: max }),
  differs: words('organizations.join.passwordsDiffer'),
  refused: {
    PASSWORD_BREACHED: words('auth.passwordBreached'),
    PASSWORD_CHECK_UNAVAILABLE: words('auth.passwordCheckUnavailable'),
  },
})

/** Accept, with an account to open first when `passwordLength` is given. */
export function AcceptForm({
  context,
  accepting: { acceptUrl, token, goesTo },
  passwordLength,
}: {
  readonly context: EnginePageContext
  readonly accepting: {
    readonly acceptUrl: string
    readonly token: string
    readonly goesTo: string
  }
  readonly passwordLength: { readonly min: number; readonly max: number } | undefined
}): ReactElement {
  const { app, words } = context
  const press: InvitationPress = {
    url: acceptUrl,
    body: { token },
    goesTo,
    failed: words('action.unreachable'),
    ...(passwordLength === undefined ? {} : { password: passwordRules(words, passwordLength) }),
  }
  return (
    <PressForm
      app={app}
      press={press}
      label={words('organizations.join.accept')}
      variant="default"
    >
      {passwordLength !== undefined && <AccountFields context={context} />}
    </PressForm>
  )
}

/** The way out of the account she is in; the same address is then asked again. */
export function SignOutForm({ context }: { readonly context: EnginePageContext }): ReactElement {
  const { app, words } = context
  return (
    <PressForm
      app={app}
      press={{ url: '/api/auth/sign-out', body: {}, failed: words('action.unreachable') }}
      label={words('organizations.join.signOut')}
      variant="outline"
    />
  )
}
