/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Ban, Bot, CircleAlert, Eye, PenLine, UserCheck, Zap, type LucideIcon } from 'lucide-react'
import { relativeFormatterOf } from '@/domain/kernel/format/day-relative-time'
import {
  DEVICE_APPROVAL_PAGE,
  DEVICE_CODE_PARAM,
  deviceCodeInHalves,
} from '@/domain/models/app/auth/device-approval-page-service'
import { keyAbilities, type KeyAbility } from '@/domain/models/app/auth/key-ability-service'
import { withoutDisplayControls } from '@/domain/models/app/display-name-service'
import { computeAlertClasses } from '@/presentation/design/alert-default-classes'
import * as classes from '@/presentation/design/engine-page-default-classes'
import { abilitySentence } from './device-approval-abilities'
import { EnginePageField, buttonLook } from './engine-page-controls'
import { NamedText, type EnginePageContext } from './engine-page-document-parts'
import type { DeviceRequest } from '@/application/ports/contracts/device-request-engine'
import type { OrganizationMembership } from '@/domain/models/api/auth/organizations'
import type { ReactElement } from 'react'

const MINUTE_MS = 60_000

/** How long ago it was asked, in words: a request lives half an hour, so in minutes. */
const askedSentence = ({ words, locale }: EnginePageContext, at: Date, now: Date): string => {
  const minutes = Math.floor((now.getTime() - at.getTime()) / MINUTE_MS)
  if (!(minutes >= 1)) return words('deviceApproval.askedNow')
  const moment = relativeFormatterOf(locale, { numeric: 'always' }).format(-minutes, 'minute')
  return words('deviceApproval.asked', { moment })
}

/** Under the title: the warning, and the code she compares with the one on her screen. */
export function Warning({
  context: { words },
  userCode,
}: {
  readonly context: EnginePageContext
  readonly userCode: string
}): ReactElement {
  const [before, after = ''] = words('deviceApproval.code').split('{code}')
  return (
    <p className={classes.ENGINE_PAGE_SENTENCE}>
      {words('deviceApproval.warning')}{' '}
      <span className={classes.ENGINE_PAGE_CODE}>
        {before}
        <span className={classes.ENGINE_PAGE_CODE_VALUE}>{deviceCodeInHalves(userCode)}</span>
        {after}
      </span>
    </p>
  )
}

/** When it was asked, and the name its key will have. */
export function AskedLines({
  context,
  request: { requestedAt, keyName },
  now,
}: {
  readonly context: EnginePageContext
  readonly request: DeviceRequest
  readonly now: Readonly<Date>
}): ReactElement | undefined {
  if (requestedAt === undefined && keyName === undefined) return undefined
  return (
    <div className={classes.ENGINE_PAGE_NOTES}>
      {requestedAt !== undefined && <p>{askedSentence(context, requestedAt, now)}</p>}
      {keyName !== undefined && (
        <p>
          <NamedText
            text={context.words('deviceApproval.keyName')}
            slot="name"
            name={withoutDisplayControls(keyName)}
          />
        </p>
      )}
    </div>
  )
}

const WORKS_IN_ID = 'device-works-in'

/** One organisation she may pick, its whole row taking the press. */
function OrganizationOption({
  context: { words },
  organization: { id, name, role },
}: {
  readonly context: EnginePageContext
  readonly organization: OrganizationMembership
}): ReactElement {
  const roleId = `device-role-${id}`
  return (
    <label className={classes.ENGINE_PAGE_OPTION}>
      <input
        type="radio"
        name="organization"
        value={id}
        aria-describedby={roleId}
        className={classes.ENGINE_PAGE_OPTION_RADIO}
      />
      <span className={classes.ENGINE_PAGE_CHOICE_TEXT}>
        <span className={classes.ENGINE_PAGE_OPTION_NAME}>{withoutDisplayControls(name)}</span>
        <span
          id={roleId}
          className={classes.ENGINE_PAGE_CHOICE_ROLE}
        >
          {words(`organizations.role.${role}`)}
        </span>
      </span>
    </label>
  )
}

/** Where it will work: one of hers to pick, none ticked, or the only one named. */
export function WorksIn({
  context,
  organizations,
}: {
  readonly context: EnginePageContext
  readonly organizations: readonly OrganizationMembership[]
}): ReactElement {
  const [only, ...others] = organizations
  if (only !== undefined && others.length === 0) {
    return (
      <p className={classes.ENGINE_PAGE_SENTENCE}>
        <NamedText
          text={context.words('deviceApproval.worksInOne')}
          slot="organization"
          name={withoutDisplayControls(only.name)}
        />
      </p>
    )
  }
  return (
    <div className={classes.ENGINE_PAGE_PART}>
      <p
        id={WORKS_IN_ID}
        className={classes.ENGINE_PAGE_PART_LABEL}
      >
        {context.words('deviceApproval.worksIn')}
      </p>
      <div
        role="radiogroup"
        aria-labelledby={WORKS_IN_ID}
        className={classes.ENGINE_PAGE_OPTIONS}
      >
        {organizations.map((organization) => (
          <OrganizationOption
            key={organization.id}
            context={context}
            organization={organization}
          />
        ))}
      </div>
    </div>
  )
}

/** The icon of each line of what a key may do. */
const ABILITY_ICONS: Readonly<Record<KeyAbility['kind'], LucideIcon>> = {
  everything: UserCheck,
  'read-everything': Eye,
  'read-records': Eye,
  'read-tables': Eye,
  'change-records': PenLine,
  start: Zap,
  'start-any': Zap,
  'only-assistant': Bot,
  'never-assistant': Bot,
  'nothing-else': Ban,
}

const ABILITIES_ID = 'device-may'

/** What its key will be able to do, one line each. */
export function Abilities({
  context,
  limits,
}: {
  readonly context: EnginePageContext
  readonly limits: DeviceRequest['limits']
}): ReactElement {
  return (
    <div className={classes.ENGINE_PAGE_PART}>
      <p
        id={ABILITIES_ID}
        className={classes.ENGINE_PAGE_PART_LABEL}
      >
        {context.words('deviceApproval.may')}
      </p>
      <ul
        // Drawn without markers, a list Safari would no longer read as one.
        role="list"
        aria-labelledby={ABILITIES_ID}
        className={classes.ENGINE_PAGE_LINES}
      >
        {keyAbilities(context.app, limits).map((ability) => {
          const Icon = ABILITY_ICONS[ability.kind]
          return (
            <li
              key={ability.kind}
              className={classes.ENGINE_PAGE_LINE}
            >
              <Icon
                aria-hidden="true"
                className={classes.ENGINE_PAGE_LINE_ICON}
              />
              <span className={classes.ENGINE_PAGE_LINE_TEXT}>
                {abilitySentence(context, ability)}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

const ALERT_ID = 'device-code-refusal'

/** Why a code opened nothing, over the field or in its place. */
export function CodeAlert({ children }: { readonly children: string }): ReactElement {
  return (
    <div
      id={ALERT_ID}
      role="alert"
      data-slot="alert"
      className={computeAlertClasses({ variant: 'destructive' })}
    >
      <CircleAlert aria-hidden="true" />
      <div>{children}</div>
    </div>
  )
}

/** The code asked for: a form the browser sends itself, so it needs no script. */
export function CodeForm({
  context: { app, words },
  refused,
}: {
  readonly context: EnginePageContext
  /** Whether the code just tried opened nothing: the alert over the field says so. */
  readonly refused: boolean
}): ReactElement {
  return (
    <form
      method="get"
      action={DEVICE_APPROVAL_PAGE}
      className={classes.ENGINE_PAGE_FIELDS}
    >
      <EnginePageField
        app={app}
        id={DEVICE_CODE_PARAM}
        label={words('deviceApproval.enter.label')}
        input={{
          type: 'text',
          required: true,
          maxLength: 40,
          autoComplete: 'off',
          autoCapitalize: 'characters',
          autoCorrect: 'off',
          spellCheck: false,
          placeholder: 'XXXX-XXXX',
          ...(refused ? { 'aria-invalid': true, 'aria-describedby': ALERT_ID } : {}),
        }}
      />
      <button
        type="submit"
        {...buttonLook(app, 'default')}
      >
        {words('deviceApproval.enter.continue')}
      </button>
    </form>
  )
}
