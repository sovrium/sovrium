/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- SSR-only document
   co-located with its `renderDeviceApprovalPage` serialisation helper; never
   participates in client-side HMR. Mirrors password-prompt-page.tsx. */

import { DEVICE_APPROVAL_PAGE } from '@/domain/models/app/auth/device-approval-page-service'
import { withoutDisplayControls } from '@/domain/models/app/display-name-service'
import { InlineScript } from '@/presentation/design/inline-script'
import { AsksCard, EnterCard, NowhereCard, Outcome, type DeviceAsks } from './device-approval-cards'
import {
  DEVICE_APPROVAL_SCRIPT,
  DEVICE_OUTCOMES,
  outcomeIdOf,
  type DeviceOutcome,
} from './device-approval-script'
import { renderEnginePage } from './engine-page-document'
import {
  EnginePageCardSurface,
  enginePageContext,
  type EnginePageContext,
} from './engine-page-document-parts'
import type { App } from '@/domain/models/app'
import type { ReactElement } from 'react'

/** The states of the page. */
export type DeviceApprovalView =
  /** Opened without a code. */
  | { readonly kind: 'enter' }
  /** With one that opens nothing for her, and nothing said of why. */
  | { readonly kind: 'gone' }
  /** The same, once too many were tried. */
  | { readonly kind: 'too-many' }
  /** With one she, or a second press, has answered. */
  | { readonly kind: 'answered' }
  /** A person of no organisation, and where a sign-in lands. */
  | { readonly kind: 'nowhere'; readonly goesTo: string }
  | ({ readonly kind: 'asks' } & DeviceAsks)

/** What one request of the page is drawn with. */
interface DeviceApprovalRequest {
  readonly view: DeviceApprovalView
  /** The nonce its scripts run under. */
  readonly nonce: string
  readonly now: Date
}

/** The heading, which names the browser's tab too. */
const titleOf = ({ words }: EnginePageContext, view: DeviceApprovalView): string => {
  switch (view.kind) {
    case 'asks': {
      const { deviceName } = view.request
      return deviceName === undefined
        ? words('deviceApproval.title.unnamed')
        : words('deviceApproval.title', { device: withoutDisplayControls(deviceName) })
    }
    case 'answered':
      return words('deviceApproval.answered.title')
    case 'nowhere':
      return words('deviceApproval.none.title')
    case 'enter':
    case 'gone':
    case 'too-many':
      return words('deviceApproval.enter.title')
  }
}

/** The card of `view`. */
const cardOf = (context: EnginePageContext, title: string, request: DeviceApprovalRequest) => {
  const { view, now } = request
  switch (view.kind) {
    case 'asks':
      return (
        <AsksCard
          context={context}
          asks={view}
          title={title}
          now={now}
        />
      )
    case 'nowhere':
      return (
        <NowhereCard
          context={context}
          title={title}
          goesTo={view.goesTo}
        />
      )
    case 'answered':
      return (
        <EnginePageCardSurface design={context.app.design}>
          <Outcome
            context={context}
            outcome="answered"
          />
        </EnginePageCardSurface>
      )
    case 'enter':
    case 'gone':
    case 'too-many':
      return (
        <EnterCard
          context={context}
          title={title}
          kind={view.kind}
        />
      )
  }
}

/** The page's script, with the card of each outcome an answer may end in. */
function DeviceScript({
  context,
  nonce,
  outcomes,
}: {
  readonly context: EnginePageContext
  readonly nonce: string
  readonly outcomes: readonly DeviceOutcome[]
}): ReactElement {
  return (
    <>
      {outcomes.map((outcome) => (
        <template
          key={outcome}
          id={outcomeIdOf(outcome)}
        >
          <Outcome
            context={context}
            outcome={outcome}
          />
        </template>
      ))}
      <InlineScript
        nonce={nonce}
        source={DEVICE_APPROVAL_SCRIPT}
      />
    </>
  )
}

/**
 * The page the command line opens for a person to approve its sign-in, for an
 * app that draws none of its own there, as a complete HTML document.
 */
export const renderDeviceApprovalPage = (app: App, request: DeviceApprovalRequest): string => {
  const context = enginePageContext(app)
  const { view, nonce } = request
  const title = titleOf(context, view)
  const asks = view.kind === 'asks'
  return renderEnginePage({
    context,
    path: DEVICE_APPROVAL_PAGE,
    title,
    nonce,
    script:
      asks || view.kind === 'nowhere' ? (
        <DeviceScript
          context={context}
          nonce={nonce}
          outcomes={asks ? DEVICE_OUTCOMES : []}
        />
      ) : undefined,
    children: cardOf(context, title, request),
  })
}
