/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Ban, CircleCheck, Info, type LucideIcon } from 'lucide-react'
import { withoutDisplayControls } from '@/domain/models/app/display-name-service'
import * as classes from '@/presentation/design/engine-page-default-classes'
import {
  Abilities,
  AskedLines,
  CodeAlert,
  CodeForm,
  Warning,
  WorksIn,
} from './device-approval-parts'
import {
  DEVICE_CARD_ID,
  DEVICE_CLOSE_ATTRIBUTE,
  DEVICE_PRESS_ATTRIBUTE,
  DEVICE_REFUSAL_ID,
  type DeviceOutcome,
  type DevicePress,
} from './device-approval-script'
import { buttonLook } from './engine-page-controls'
import { EnginePageCard, NamedText, type EnginePageContext } from './engine-page-document-parts'
import type { DeviceRequest } from '@/application/ports/contracts/device-request-engine'
import type { OrganizationMembership } from '@/domain/models/api/auth/organizations'
import type { ReactElement } from 'react'

/** A request waiting for her answer. */
export interface DeviceAsks {
  readonly request: DeviceRequest
  /** Those it may work in, one at least; `undefined` in an app serving none. */
  readonly organizations: readonly OrganizationMembership[] | undefined
  /** The address of her account; `undefined` when it cannot be told. */
  readonly email: string | undefined
}

const OUTCOME_ICONS: Readonly<Record<DeviceOutcome, LucideIcon>> = {
  approved: CircleCheck,
  denied: Ban,
  answered: Info,
}

/** What an answer ended in, with nothing left to press. Its title takes the focus. */
export function Outcome({
  context: { words },
  outcome,
}: {
  readonly context: EnginePageContext
  readonly outcome: DeviceOutcome
}): ReactElement {
  const Icon = OUTCOME_ICONS[outcome]
  return (
    <div className={classes.ENGINE_PAGE_OUTCOME}>
      <Icon
        aria-hidden="true"
        className={classes.ENGINE_PAGE_OUTCOME_ICON}
      />
      <div className={classes.ENGINE_PAGE_OUTCOME_TEXT}>
        <h1
          tabIndex={-1}
          className={classes.ENGINE_PAGE_OUTCOME_TITLE}
        >
          {words(`deviceApproval.${outcome}.title`)}
        </h1>
        <p className={classes.ENGINE_PAGE_SENTENCE}>{words(`deviceApproval.${outcome}.body`)}</p>
      </div>
    </div>
  )
}

/** Deny and approve, drawn disabled until the page's script wakes them. */
function Answers({
  context: { app, words },
  asks: { request, organizations },
}: {
  readonly context: EnginePageContext
  readonly asks: DeviceAsks
}): ReactElement {
  const [only, ...others] = organizations ?? []
  const press: DevicePress = {
    userCode: request.userCode,
    returns: request.returns,
    picks: others.length > 0,
    organization: others.length > 0 ? undefined : only?.id,
    unreachable: words('deviceApproval.unreachable'),
    failed: words('action.unreachable'),
  }
  return (
    <>
      <p
        id={DEVICE_REFUSAL_ID}
        role="alert"
        className={classes.ENGINE_PAGE_REFUSAL}
      />
      <div
        className={classes.ENGINE_PAGE_ANSWERS}
        {...{ [DEVICE_PRESS_ATTRIBUTE]: JSON.stringify(press) }}
      >
        <button
          type="button"
          value="deny"
          disabled
          {...buttonLook(app, 'outline')}
        >
          {words('deviceApproval.deny')}
        </button>
        <button
          type="button"
          value="approve"
          disabled
          {...buttonLook(app, 'default')}
        >
          {words('deviceApproval.approve')}
        </button>
      </div>
    </>
  )
}

/** What asks, where it will work, what it may do, and the two answers. */
export function AsksCard({
  context,
  asks,
  title,
  now,
}: {
  readonly context: EnginePageContext
  readonly asks: DeviceAsks
  readonly title: string
  readonly now: Readonly<Date>
}): ReactElement {
  const { request, organizations, email } = asks
  return (
    <EnginePageCard
      design={context.app.design}
      id={DEVICE_CARD_ID}
      title={title}
      sentence={
        <Warning
          context={context}
          userCode={request.userCode}
        />
      }
    >
      <AskedLines
        context={context}
        request={request}
        now={now}
      />
      {organizations !== undefined && (
        <WorksIn
          context={context}
          organizations={organizations}
        />
      )}
      <Abilities
        context={context}
        limits={request.limits}
      />
      <Answers
        context={context}
        asks={asks}
      />
      {email !== undefined && (
        <p className={classes.ENGINE_PAGE_ACCOUNT_NAME}>
          <NamedText
            text={context.words('organizations.choose.signedInAs')}
            slot="email"
            name={withoutDisplayControls(email)}
          />
        </p>
      )}
    </EnginePageCard>
  )
}

/** A person of none: nothing to approve, and a way out of the page. */
export function NowhereCard({
  context: { app, words },
  title,
  goesTo,
}: {
  readonly context: EnginePageContext
  readonly title: string
  readonly goesTo: string
}): ReactElement {
  return (
    <EnginePageCard
      design={app.design}
      title={title}
      sentence={<p className={classes.ENGINE_PAGE_SENTENCE}>{words('deviceApproval.none.body')}</p>}
    >
      <button
        type="button"
        disabled
        {...{ [DEVICE_CLOSE_ATTRIBUTE]: goesTo }}
        {...buttonLook(app, 'outline')}
      >
        {words('deviceApproval.none.close')}
      </button>
    </EnginePageCard>
  )
}

/** The code asked for, and why the one before opened nothing. */
export function EnterCard({
  context,
  title,
  kind,
}: {
  readonly context: EnginePageContext
  readonly title: string
  readonly kind: 'enter' | 'gone' | 'too-many'
}): ReactElement {
  const { app, words } = context
  return (
    <EnginePageCard
      design={app.design}
      title={title}
      sentence={
        <p className={classes.ENGINE_PAGE_SENTENCE}>{words('deviceApproval.enter.body')}</p>
      }
    >
      {kind === 'gone' && <CodeAlert>{words('deviceApproval.gone')}</CodeAlert>}
      {kind === 'too-many' ? (
        <CodeAlert>{words('deviceApproval.tooMany')}</CodeAlert>
      ) : (
        <CodeForm
          context={context}
          refused={kind === 'gone'}
        />
      )}
    </EnginePageCard>
  )
}
