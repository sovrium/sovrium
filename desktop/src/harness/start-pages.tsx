/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The start screens' design pages, in English and in French
 * (`harness.html#start-<state>` and `#start-<state>-fr`): Welcome's door that
 * picks an app, shut and open, its two lists, and a new app's first next step.
 * No IPC is sent; the wired window is `index.html`, driven by the specs.
 */

import { useState, type ReactElement } from 'react'
import { ChatTab } from '../editor/chat/chat-tab'
import { NextStepLine } from '../editor/chat/next-step-line'
import { copyFor, type EditorLocale } from '../editor/copy'
import { EditorPanel } from '../editor/panel/editor-panel'
import { looksSecret } from '../editor/secret-paste'
import { CatalogueDoor, Importing, ReadyDoor, type Listed } from '../editor/welcome/start-doors'
import { Welcome } from '../editor/welcome/welcome'
import { APPS, BAKERY } from './editor-fixtures'
import type { ReadyGroup } from '../editor/model'

const nothing = (): void => undefined

/** Some apps by need, as the native side answers them, in the catalogue's own words. */
const APPS_BY_NEED: Readonly<Record<EditorLocale, readonly ReadyGroup[]>> = {
  en: [
    {
      need: 'sell',
      apps: [
        {
          id: 'crm',
          name: 'Contacts and deals',
          does: 'Follow your contacts, companies and deals, log your calls and see what to do today.',
        },
        {
          id: 'prospecting',
          name: 'Finding new clients',
          does: 'Write to people one by one, follow who answered, and never write again to who said no.',
        },
        {
          id: 'invoicing',
          name: 'Quotes and invoices',
          does: 'Write quotes, turn them into invoices, see who owes you, write reminders and keep your bills.',
        },
      ],
    },
    {
      need: 'hire',
      apps: [
        {
          id: 'hiring',
          name: 'Hiring',
          does: 'Take applications and follow each candidate to the offer.',
        },
      ],
    },
    {
      need: 'plan',
      apps: [
        {
          id: 'social-media',
          name: 'Social media posts',
          does: 'Note ideas, prepare each post for each network, plan the weeks and publish by hand what is due.',
        },
      ],
    },
  ],
  fr: [
    {
      need: 'sell',
      apps: [
        {
          id: 'crm',
          name: 'Contacts et affaires',
          does: 'Suis tes contacts, entreprises et affaires, note tes appels et vois quoi faire aujourd’hui.',
        },
        {
          id: 'prospecting',
          name: 'Trouver des clients',
          does: 'Écris aux gens un par un, suis les réponses, et n’écris plus à qui a dit non.',
        },
        {
          id: 'invoicing',
          name: 'Devis et factures',
          does: 'Écris tes devis, passe-les en factures, vois qui te doit, relance et garde tes factures reçues.',
        },
      ],
    },
    {
      need: 'hire',
      apps: [
        {
          id: 'hiring',
          name: 'Recrutement',
          does: 'Reçois les candidatures et suis chaque candidat jusqu’à l’offre.',
        },
      ],
    },
    {
      need: 'plan',
      apps: [
        {
          id: 'social-media',
          name: 'Publications sur les réseaux',
          does: 'Note tes idées, prépare chaque publication, prévois tes semaines et publie à la main le jour dit.',
        },
      ],
    },
  ],
}

const every = (locale: EditorLocale): Listed<ReadyGroup> => ({
  kind: 'read',
  value: APPS_BY_NEED[locale],
})

/** The ready-made ones: every app above but the hiring one. */
const ready = (locale: EditorLocale): Listed<ReadyGroup> => ({
  kind: 'read',
  value: APPS_BY_NEED[locale].filter(({ need }) => need !== 'hire'),
})

function WelcomePage({
  locale: start,
  ready,
}: {
  readonly locale: EditorLocale
  readonly ready: boolean
}): ReactElement {
  const [locale, setLocale] = useState(start)
  return (
    <Welcome
      locale={locale}
      copy={copyFor(locale)}
      ready={ready}
      onLocale={setLocale}
      onDoor={nothing}
    />
  )
}

/** A new app's empty chat, its first next step above: what the app offers first. */
function NextStepPage({
  locale,
  offers,
}: {
  readonly locale: EditorLocale
  readonly offers: 'bring' | 'look' | 'all-records' | 'some-records'
}): ReactElement {
  const copy = copyFor(locale)
  const [shown, setShown] = useState(true)
  const gone = (): void => setShown(false)
  return (
    <div className="bg-background text-foreground flex h-screen">
      <EditorPanel
        app={BAKERY}
        apps={APPS}
        copy={copy}
        tab="chat"
        onTab={nothing}
        onHide={nothing}
        onSettings={nothing}
        onOpenApp={nothing}
        onRename={nothing}
        onNewApp={nothing}
        onOpenExisting={nothing}
        panels={{
          chat: (
            <ChatTab
              items={[]}
              busy={false}
              draft=""
              onDraft={nothing}
              copy={copy}
              actions={{
                onSend: nothing,
                onStop: nothing,
                onChoose: nothing,
                onConfirm: nothing,
                onDecline: nothing,
                onShow: nothing,
              }}
              looksSecret={looksSecret}
              status={
                shown ? (
                  <NextStepLine
                    copy={copy}
                    onBring={offers === 'bring' ? gone : undefined}
                    records={
                      offers === 'all-records' || offers === 'some-records'
                        ? { all: offers === 'all-records', onShow: gone }
                        : undefined
                    }
                    onClose={gone}
                  />
                ) : undefined
              }
            />
          ),
          context: null,
          history: null,
        }}
      />
    </div>
  )
}

const STATES: Readonly<Record<string, (locale: EditorLocale) => ReactElement>> = {
  'welcome-shut': (locale) => (
    <WelcomePage
      locale={locale}
      ready={false}
    />
  ),
  'welcome-open': (locale) => (
    <WelcomePage
      locale={locale}
      ready
    />
  ),
  ready: (locale) => (
    <ReadyDoor
      copy={copyFor(locale)}
      listed={ready(locale)}
      onChoose={nothing}
      onSeeAll={nothing}
      onBack={nothing}
    />
  ),
  catalogue: (locale) => (
    <CatalogueDoor
      copy={copyFor(locale)}
      listed={every(locale)}
      pastReady={false}
      onChoose={nothing}
      onBack={nothing}
    />
  ),
  'catalogue-past-ready': (locale) => (
    <CatalogueDoor
      copy={copyFor(locale)}
      listed={every(locale)}
      pastReady
      onChoose={nothing}
      onBack={nothing}
    />
  ),
  'import-report': (locale) => (
    <Importing
      copy={copyFor(locale)}
      step={undefined}
      report={{
        cameAcross: [
          { what: 'Clients', count: 148 },
          { what: 'Missions', count: 1312 },
        ],
        left:
          locale === 'fr'
            ? [{ what: 'Planning', why: 'Sovrium n’a pas encore de vue Gantt.' }]
            : [{ what: 'Planning', why: 'Sovrium has no Gantt view yet.' }],
      }}
      problem={undefined}
      onCancel={nothing}
      opening={false}
      onBack={nothing}
      onOpen={nothing}
    />
  ),
  'import-opening': (locale) => (
    <Importing
      copy={copyFor(locale)}
      step={undefined}
      report={{
        cameAcross: [
          { what: 'Clients', count: 148 },
          { what: 'Missions', count: 1312 },
        ],
        left:
          locale === 'fr'
            ? [{ what: 'Planning', why: 'Sovrium n’a pas encore de vue Gantt.' }]
            : [{ what: 'Planning', why: 'Sovrium has no Gantt view yet.' }],
      }}
      problem={undefined}
      onCancel={nothing}
      opening
      onBack={nothing}
      onOpen={nothing}
    />
  ),
  'next-bring': (locale) => (
    <NextStepPage
      locale={locale}
      offers="bring"
    />
  ),
  'next-look': (locale) => (
    <NextStepPage
      locale={locale}
      offers="look"
    />
  ),
  'next-records': (locale) => (
    <NextStepPage
      locale={locale}
      offers="all-records"
    />
  ),
  'next-records-part': (locale) => (
    <NextStepPage
      locale={locale}
      offers="some-records"
    />
  ),
}

/** Every start page, by hash name, in both languages. */
export const START_PAGES: Readonly<Record<string, () => ReactElement>> = Object.fromEntries(
  Object.entries(STATES).flatMap(([name, page]) => [
    [`start-${name}`, () => page('en')],
    [`start-${name}-fr`, () => page('fr')],
  ])
)
