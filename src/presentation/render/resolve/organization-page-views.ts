/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the engine's two organisation pages show one reader, as component nodes:
 * the list she chooses from, the form she opens hers with, or the sentence
 * saying what to do first. Everything in them was read on the server; which
 * view she gets is decided in `organization-page-step.ts`.
 */

import { loginPageOf } from '@/domain/models/app/auth/login-page-service'
import { displayNameOf } from '@/domain/models/app/display-name-service'
import { asLiteralValue, printedLiterally } from '@/domain/models/app/pages/literal-token-service'
import { deriveInitials } from '@/presentation/design/avatar-initials'
import * as classes from '@/presentation/design/engine-page-default-classes'
import { PRESS_GROUP } from '@/presentation/design/press-group'
import {
  enginePageScreen,
  pagePart,
  sentence,
  type EnginePageNode,
  type EnginePageWords,
} from './engine-page-parts'
import type { OrganizationPagesAnswer } from '@/application/ports/services/organization-pages-reader'
import type { App } from '@/domain/models/app'

/** The heading of a view, which names the browser's tab too, and the nodes under it. */
export interface OrganizationPageView {
  readonly title: string
  readonly components: readonly EnginePageNode[]
}

/** What every view is drawn from. */
export interface OrganizationViewContext {
  readonly app: App
  readonly words: EnginePageWords
  /** The address of her account; absent for an account without one. */
  readonly email: string | undefined
}

/** The same on the opening page, for a reader who may be held back by the passkey rule. */
interface OpeningViewContext extends OrganizationViewContext {
  /** An administrator who belongs to none, whose session was opened without her passkey. */
  readonly passkeyAwaited: boolean
}

/** The id of the place where a page says why a press did nothing, or that it did. */
const REFUSAL_ID = 'organization-page-refusal'

/** An address of this site in a page's nodes: no `$` in it starts a reference. */
const literalAddress = (address: string): string => address.replaceAll('$', '%24')

/** Said where the page is when the server refuses a press, or is not reached. */
const refusalPlace: EnginePageNode = {
  type: 'text',
  element: 'p',
  content: '',
  props: { id: REFUSAL_ID, role: 'alert', className: classes.ENGINE_PAGE_REFUSAL },
}

/** The same place under a button pressed again at will: what the last press did, sent or refused. */
const answerPlace: EnginePageNode = {
  type: 'text',
  element: 'p',
  content: '',
  props: { id: REFUSAL_ID, role: 'status', className: classes.ENGINE_PAGE_STATUS },
}

/** What a refused press says; `gone` in its place when the server answers 404. */
const onRefusal = (words: EnginePageWords, gone?: string) => ({
  onError: { status: { target: REFUSAL_ID, message: words('action.unreachable'), gone } },
})

const signOut = (
  { app, words }: OrganizationViewContext,
  look: { readonly variant: string; readonly className: string }
): EnginePageNode => ({
  type: 'button',
  variant: look.variant,
  content: words('organizations.choose.signOut'),
  props: { type: 'button', className: look.className },
  action: { type: 'auth', method: 'logout', onSuccess: { navigate: loginPageOf(app.auth) } },
})

/** The way out as the card's own action, full width. */
const signOutAction = (context: OrganizationViewContext): EnginePageNode =>
  signOut(context, { variant: 'outline', className: classes.ENGINE_PAGE_ACTION })

/** "Signed in as …", and the way out beside it. */
const accountLine = (context: OrganizationViewContext): EnginePageNode =>
  pagePart(classes.ENGINE_PAGE_ACCOUNT, [
    ...(context.email === undefined
      ? []
      : [
          sentence(
            context.words,
            'organizations.choose.signedInAs',
            { part: 'email', value: context.email },
            classes.ENGINE_PAGE_ACCOUNT_NAME
          ),
        ]),
    signOut(context, { variant: 'link', className: classes.ENGINE_PAGE_ACCOUNT_ACTION }),
  ])

/** One organisation to choose, and the address she goes to once she works in it. */
export interface OrganizationChoice {
  readonly organization: OrganizationPagesAnswer['memberships'][number]
  readonly goesTo: string
}

const span = (content: string, className: string): EnginePageNode => ({
  type: 'text',
  element: 'span',
  content,
  props: { className },
})

const choiceButton = (
  words: EnginePageWords,
  { organization, goesTo }: OrganizationChoice
): EnginePageNode => ({
  type: 'button',
  variant: 'outline',
  props: { type: 'button', className: classes.ENGINE_PAGE_CHOICE },
  action: {
    type: 'fetch',
    method: 'POST',
    url: '/api/organizations/active',
    body: { organization: organization.id },
    // The spinner stands before the name, which stays: she sees which one she pressed.
    pendingLabel: '',
    onSuccess: { navigate: literalAddress(goesTo) },
    ...onRefusal(
      words,
      printedLiterally(words('organizations.choose.gone', { organization: organization.name }))
    ),
  },
  children: [
    {
      type: 'avatar',
      shape: 'square',
      size: 'sm',
      // The letters the switcher draws for it; the app's own mark takes others.
      initials: asLiteralValue(deriveInitials(organization.name)),
      props: { 'aria-hidden': 'true' },
    },
    {
      type: 'text',
      element: 'span',
      props: { className: classes.ENGINE_PAGE_CHOICE_TEXT },
      children: [
        span(asLiteralValue(organization.name), classes.ENGINE_PAGE_CHOICE_NAME),
        ' ',
        span(words(`organizations.role.${organization.role}`), classes.ENGINE_PAGE_CHOICE_ROLE),
      ],
    },
    {
      type: 'icon',
      props: { name: 'chevron-right', className: classes.ENGINE_PAGE_CHOICE_ICON },
    },
  ],
})

/** What the choosing page says under its title. */
const choosingIntro = (choices: number, closedName: string | undefined) => {
  if (choices === 0) return 'organizations.choose.closed.none'
  return closedName === undefined
    ? 'organizations.choose.intro'
    : 'organizations.choose.closed.intro'
}

/** The choosing page: hers by name, or, just after a closing, what is left to do. */
export const choosingView = (
  context: OrganizationViewContext,
  {
    choices,
    closedName,
    openAt,
  }: {
    readonly choices: ReadonlyArray<OrganizationChoice>
    readonly closedName: string | undefined
    /** The opening page, when none is left to her and she may open one. */
    readonly openAt: string | undefined
  }
): OrganizationPageView => {
  const { app, words } = context
  const title =
    closedName === undefined
      ? words('organizations.choose.title')
      : words('organizations.choose.closed.title', { organization: closedName })
  const opening: readonly EnginePageNode[] =
    openAt === undefined
      ? []
      : [
          {
            type: 'button',
            content: words('organizations.choose.open'),
            props: { href: literalAddress(openAt), className: classes.ENGINE_PAGE_ACTION },
          },
        ]
  return {
    title,
    components: enginePageScreen(app, {
      width: 'choices',
      title,
      sentences: [sentence(words, choosingIntro(choices.length, closedName))],
      content: [
        ...(choices.length === 0
          ? opening
          : [
              pagePart(
                classes.ENGINE_PAGE_CHOICES,
                choices.map((choice) => choiceButton(words, choice)),
                { [PRESS_GROUP]: 'true' }
              ),
            ]),
        refusalPlace,
        closedName === undefined ? accountLine(context) : signOutAction(context),
      ],
    }),
  }
}

/** A sentence naming the app. */
const sentenceOfTheApp = (
  { app, words }: OrganizationViewContext,
  key: string
): EnginePageNode => ({
  type: 'text',
  element: 'p',
  content: words(key, { app: displayNameOf(app) }),
  props: { className: classes.ENGINE_PAGE_SENTENCE },
})

/** What an administrator without her passkey reads beside what anybody does there. */
const besideForPasskey = ({
  words,
  passkeyAwaited,
}: OpeningViewContext): readonly EnginePageNode[] =>
  passkeyAwaited ? [sentence(words, 'organizations.open.passkey.beside')] : []

/** The opening page with its form: the name, then `fields` of the describing table. */
export const openingView = (
  context: OpeningViewContext,
  { fields, goesTo }: { readonly fields: readonly string[]; readonly goesTo: string }
): OrganizationPageView => {
  const { app, words } = context
  const table = app.auth?.organizations?.table
  const title = words('organizations.open.title')
  return {
    title,
    components: enginePageScreen(app, {
      width: 'form',
      title,
      sentences: [sentence(words, 'organizations.open.intro'), ...besideForPasskey(context)],
      content: [
        {
          type: 'form',
          props: { id: 'open-organization', className: classes.ENGINE_PAGE_FORM },
          fields: fields.map((field) => ({ field })),
          action: {
            type: 'openOrganization',
            ...(table === undefined ? {} : { table }),
            onSuccess: { navigate: literalAddress(goesTo) },
          },
        },
        accountLine(context),
      ],
    }),
  }
}

/** The opening page before her address is confirmed: the message, sent again on demand. */
export const confirmingView = (
  context: OpeningViewContext & { readonly email: string },
  { comesBackTo }: { readonly comesBackTo: string }
): OrganizationPageView => {
  const { app, words, email } = context
  const title = words('organizations.open.confirm.title')
  return {
    title,
    components: enginePageScreen(app, {
      width: 'choices',
      title,
      sentences: [
        sentence(words, 'organizations.open.confirm.intro', { part: 'email', value: email }),
        ...besideForPasskey(context),
      ],
      content: [
        {
          type: 'button',
          variant: 'outline',
          content: words('organizations.open.confirm.again'),
          props: { type: 'button', className: classes.ENGINE_PAGE_ACTION },
          action: {
            type: 'fetch',
            method: 'POST',
            url: '/api/auth/send-verification-email',
            body: { email: asLiteralValue(email), callbackURL: literalAddress(comesBackTo) },
            onSuccess: {
              status: { target: REFUSAL_ID, message: words('organizations.open.confirm.sent') },
            },
            ...onRefusal(words),
          },
        },
        answerPlace,
        accountLine(context),
      ],
    }),
  }
}

/** The opening page where the app does not let her open one: whom to ask. */
export const askingView = (context: OrganizationViewContext): OrganizationPageView => {
  const { app, words, email } = context
  const title = words('organizations.open.ask.title')
  return {
    title,
    components: enginePageScreen(app, {
      width: 'choices',
      title,
      sentences: [
        ...(email === undefined
          ? []
          : [sentence(words, 'organizations.open.ask.intro', { part: 'email', value: email })]),
        sentenceOfTheApp(context, 'organizations.open.ask.newCompany'),
      ],
      content: [signOutAction(context)],
    }),
  }
}

/** The same for an administrator whose session was opened without her passkey: how to sign in again. */
export const passkeyView = (context: OrganizationViewContext): OrganizationPageView => {
  const { app, words, email } = context
  const title = words('organizations.open.passkey.title')
  return {
    title,
    components: enginePageScreen(app, {
      width: 'choices',
      title,
      sentences: [
        sentenceOfTheApp(context, 'organizations.open.passkey.intro'),
        sentence(words, 'organizations.open.passkey.none'),
        ...(email === undefined
          ? []
          : [sentence(words, 'organizations.open.passkey.how', { part: 'email', value: email })]),
      ],
      content: [signOutAction(context)],
    }),
  }
}
