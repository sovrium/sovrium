/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- SSR-only document
   co-located with its `renderOrganizationInvitationPage` serialisation helper;
   never participates in client-side HMR. Mirrors password-prompt-page.tsx. */

import { ORGANIZATION_INVITATION_PAGE } from '@/domain/models/app/auth/organization-invitation-link-service'
import { withoutDisplayControls } from '@/domain/models/app/display-name-service'
import * as classes from '@/presentation/design/engine-page-default-classes'
import { InlineScript } from '@/presentation/design/inline-script'
import { buttonLook } from './engine-page-controls'
import { renderEnginePage } from './engine-page-document'
import {
  EnginePageCard,
  NamedText,
  enginePageContext,
  type EnginePageContext,
} from './engine-page-document-parts'
import { AcceptForm, SignOutForm } from './organization-invitation-forms'
import { Facts } from './organization-invitation-parts'
import { ORGANIZATION_INVITATION_SCRIPT } from './organization-invitation-script'
import type { App } from '@/domain/models/app'
import type { OrganizationRole } from '@/domain/models/app/auth/organizations-service'
import type { ReactElement } from 'react'

/** What an invitation that can still be accepted says. */
interface InvitedTo {
  readonly organizationName: string
  /** The address it was sent to. */
  readonly email: string
  /** Who invites; `undefined` when she has no name to show. */
  readonly inviterName: string | undefined
  readonly role: OrganizationRole
  readonly expiresAt: Date
}

/** What a press of the accepting button sends, and where it leads. */
interface Accepting {
  readonly acceptUrl: string
  readonly token: string
  readonly goesTo: string
}

/** The five states of the page. */
export type InvitationPageView =
  /** No account yet: a name, and a password typed twice. */
  | (InvitedTo &
      Accepting & {
        readonly kind: 'open-account'
        readonly passwordLength: { readonly min: number; readonly max: number }
      })
  /** Signed in as the person invited: one button. */
  | (InvitedTo & Accepting & { readonly kind: 'join' })
  /** The address has an account: sign in first, and come back. */
  | (InvitedTo & { readonly kind: 'sign-in'; readonly signInPath: string })
  /** Signed in as somebody else, who is told neither who invites nor as what. */
  | {
      readonly kind: 'somebody-else'
      readonly organizationName: string
      readonly email: string
    }
  /** Nothing to accept, and nothing said of why. */
  | { readonly kind: 'gone'; readonly signInPath: string }

/** What one request of the page is drawn with. */
interface InvitationPageRequest {
  readonly view: InvitationPageView
  /** The nonce its two scripts run under. */
  readonly nonce: string
  /** The IANA zone the last day is said in. */
  readonly timeZone: string
}

/** The heading, which names the browser's tab too. */
const titleOf = ({ words }: EnginePageContext, view: InvitationPageView): string => {
  if (view.kind === 'gone') return words('organizations.join.gone.title')
  const organization = withoutDisplayControls(view.organizationName)
  const inviter = view.kind === 'somebody-else' ? undefined : view.inviterName
  return inviter === undefined
    ? words('organizations.join.other.title', { organization })
    : words('organizations.join.title', { inviter: withoutDisplayControls(inviter), organization })
}

/** The sentence under the title: what this reader does here, her address standing out. */
const SENTENCES = {
  'open-account': 'organizations.join.newAccount',
  join: 'organizations.join.signedIn',
  'sign-in': 'organizations.join.signInAs',
  'somebody-else': 'organizations.join.other',
} as const satisfies Record<Exclude<InvitationPageView['kind'], 'gone'>, string>

function Sentence(props: {
  readonly context: EnginePageContext
  readonly view: InvitationPageView
}): ReactElement {
  const { context, view } = props
  return view.kind === 'gone' ? (
    <p className={classes.ENGINE_PAGE_SENTENCE}>{context.words('organizations.join.gone')}</p>
  ) : (
    <p className={classes.ENGINE_PAGE_SENTENCE}>
      <NamedText
        text={context.words(SENTENCES[view.kind])}
        slot="email"
        name={withoutDisplayControls(view.email)}
      />
    </p>
  )
}

/** What the reader does: the fields, the button or the way to sign in. */
function Doing(props: {
  readonly context: EnginePageContext
  readonly view: InvitationPageView
}): ReactElement {
  const { context, view } = props
  const { app, words } = context
  switch (view.kind) {
    case 'open-account':
    case 'join':
      return (
        <AcceptForm
          context={context}
          accepting={view}
          passwordLength={view.kind === 'join' ? undefined : view.passwordLength}
        />
      )
    case 'sign-in':
      return (
        <a
          href={view.signInPath}
          {...buttonLook(app, 'default')}
        >
          {words('organizations.join.signIn')}
        </a>
      )
    case 'somebody-else':
      return <SignOutForm context={context} />
    case 'gone':
      return (
        <p className={classes.ENGINE_PAGE_SENTENCE}>
          {words('organizations.join.gone.joined')}{' '}
          <a
            href={view.signInPath}
            className={classes.ENGINE_PAGE_LINK}
          >
            {words('organizations.join.signIn')}
          </a>
        </p>
      )
  }
}

/**
 * The page the message of an invitation to a customer organisation opens, for
 * an app that draws none of its own there, as a complete HTML document.
 */
export const renderOrganizationInvitationPage = (
  app: App,
  { view, nonce, timeZone }: InvitationPageRequest
): string => {
  const context = enginePageContext(app)
  const title = titleOf(context, view)
  const presses = view.kind !== 'sign-in' && view.kind !== 'gone'
  return renderEnginePage({
    context,
    path: ORGANIZATION_INVITATION_PAGE,
    title,
    nonce,
    script: presses ? (
      <InlineScript
        nonce={nonce}
        source={ORGANIZATION_INVITATION_SCRIPT}
      />
    ) : undefined,
    children: (
      <EnginePageCard
        design={app.design}
        title={title}
        sentence={
          <Sentence
            context={context}
            view={view}
          />
        }
      >
        {'role' in view && (
          <Facts
            context={context}
            role={view.role}
            expiresAt={view.expiresAt}
            timeZone={timeZone}
          />
        )}
        <Doing
          context={context}
          view={view}
        />
      </EnginePageCard>
    ),
  })
}
