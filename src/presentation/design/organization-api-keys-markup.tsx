/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { formatCalendarDate } from '@/domain/kernel/format/calendar-date'
import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { usableLocale } from '@/domain/kernel/format/usable-locale'
import {
  daysBetween,
  holderOf,
  isKeyOf,
  type OrganizationApiKey,
  type OrganizationApiKeys,
} from '@/domain/models/app/auth/organization-api-keys-service'
import { computePartButtonClasses } from './button-variant-classes'
import {
  mayDoSentence,
  nameOfKey,
  type OrganizationApiKeysWords,
} from './organization-api-keys-words'
import {
  BLOCK_BUTTONS_CELL,
  BLOCK_ROOT,
  KEY_ROWS,
  NAMED_CELL,
  QUIET_CELL,
} from './organization-block-default-classes'
import { renderBlockEmpty } from './organization-block-empty'
import {
  PLUS,
  renderBlockCell,
  renderBlockHead,
  renderBlockTable,
  renderStrokes,
  type ButtonDoes,
} from './organization-block-markup'
import type { ReactElement, ReactNode, Ref } from 'react'

/**
 * The API keys of an organisation, as the server and the browser both draw
 * them: every key for an owner, with who holds it and when it was last used;
 * her own for a member.
 */

/** lucide's `key-round`, its dot a circle of radius 0.5. */
const KEY = [
  'M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z',
  'M16 7.5a.5.5 0 1 0 1 0 .5.5 0 1 0-1 0',
] as const

/** Past this many days, the date says more than how long ago it was. */
const DAYS_SAID = 30

/** What the lines of the keys are drawn with. */
interface KeyLine {
  readonly words: OrganizationApiKeysWords
  readonly locale: string
  readonly owner: boolean
  readonly reader: string
  /** When the keys were read. */
  readonly readAt: string
  /** What the button of a key does. */
  readonly revoke: (key: OrganizationApiKey) => ButtonDoes
}

/** When a key was last used: how many days ago while they are few, then the date. */
const lastUsedOf = (
  { lastUsedAt }: OrganizationApiKey,
  { words, locale, readAt }: KeyLine
): string => {
  if (lastUsedAt === null) return words['apiKeys.never']
  const days = daysBetween(lastUsedAt, readAt)
  if (days > DAYS_SAID) return formatCalendarDate(lastUsedAt, locale) ?? lastUsedAt
  const usable = usableLocale(locale)
  const ago = new Intl.RelativeTimeFormat(usable, { numeric: 'auto' }).format(-days, 'day')
  return ago.charAt(0).toLocaleUpperCase(usable) + ago.slice(1)
}

/** What an owner alone reads of a key: who holds it. */
const renderHolder = (key: OrganizationApiKey): ReactElement => {
  const holder = holderOf(key)
  return renderBlockCell(
    '@max-2xl:col-start-1 @max-2xl:row-start-3 @max-2xl:text-xs',
    holder,
    holder
  )
}

/** A cell whose column names it, said before the value where the columns are not drawn. */
const renderNamedCell = (column: string, at: string, value: string): ReactElement => (
  <td
    role="cell"
    data-label={column}
    className={`${QUIET_CELL} ${NAMED_CELL} @max-2xl:col-start-1 ${at}`}
  >
    {value}
  </td>
)

/** The button that ends a key, named after it for whoever hears it. */
const renderRevoke = (key: OrganizationApiKey, { words, revoke }: KeyLine): ReactElement => (
  <td
    role="cell"
    className={`${BLOCK_BUTTONS_CELL} @max-2xl:col-start-2 @max-2xl:row-span-5 @max-2xl:row-start-1`}
  >
    <button
      type="button"
      data-slot="button"
      aria-label={fillPlaceholders(words['apiKeys.revokeNamed'], {
        key: nameOfKey(key, words).said,
      })}
      className={computePartButtonClasses({ variant: 'outline', size: 'sm' })}
      {...revoke(key)}
    >
      {words['apiKeys.revoke']}
    </button>
  </td>
)

const renderKey = (key: OrganizationApiKey, line: KeyLine): ReactElement => {
  const { words, locale, owner, reader } = line
  const { said: name, named } = nameOfKey(key, words)
  const mayDo = mayDoSentence(key.scope, isKeyOf(key, reader), words, locale)
  return (
    <tr
      key={key.id}
      role="row"
      data-slot="table-row"
    >
      {renderBlockCell(
        `${named ? 'font-medium' : 'text-muted-foreground'} @max-2xl:col-start-1 @max-2xl:row-start-1`,
        name,
        name
      )}
      {owner && renderHolder(key)}
      {renderBlockCell(`${QUIET_CELL} @max-2xl:col-start-1 @max-2xl:row-start-2`, mayDo, mayDo)}
      {renderNamedCell(
        words['apiKeys.columns.created'],
        '@max-2xl:row-start-4',
        formatCalendarDate(key.createdAt, locale) ?? key.createdAt
      )}
      {owner &&
        renderNamedCell(
          words['apiKeys.columns.lastUsed'],
          '@max-2xl:row-start-5',
          lastUsedOf(key, line)
        )}
      {renderRevoke(key, line)}
    </tr>
  )
}

/** The columns: a member reads neither who holds a key nor when it was last used. */
const columnsOf = ({ words, owner }: KeyLine) => {
  const name = { label: words['apiKeys.columns.name'] }
  const mayDo = words['apiKeys.columns.mayDo']
  const created = { label: words['apiKeys.columns.created'], width: 'w-26' }
  const button = { width: 'w-26' }
  return owner
    ? [
        name,
        { label: words['apiKeys.columns.holder'], width: 'w-[16%]' },
        { label: mayDo, width: 'w-[22%]' },
        created,
        { label: words['apiKeys.columns.lastUsed'], width: 'w-26 @4xl:w-40' },
        button,
      ]
    : [name, { label: mayDo, width: 'w-[36%]' }, created, button]
}

/** What the block is drawn from. */
interface ApiKeysDraw {
  readonly keys: OrganizationApiKeys
  readonly words: OrganizationApiKeysWords
  readonly locale: string
  readonly titleRef?: Ref<HTMLHeadingElement>
  readonly create: ButtonDoes
  readonly revoke: KeyLine['revoke']
  /** The dialog that is open. */
  readonly children?: ReactNode
}

/** The heading of the keys, and the button that makes one. */
const renderKeysHead = ({ keys, words, titleRef, create }: ApiKeysDraw): ReactElement => {
  const organization = keys.organization.name
  const said = (template: string): string => fillPlaceholders(template, { organization })
  return renderBlockHead({
    title: said(words[keys.owner ? 'apiKeys.title' : 'apiKeys.titleMine']),
    intro: said(words[keys.owner ? 'apiKeys.intro' : 'apiKeys.introMine']),
    titleRef,
    buttons: (
      <button
        type="button"
        data-slot="button"
        className={computePartButtonClasses()}
        {...create}
      >
        {renderStrokes(PLUS)}
        {words['apiKeys.create']}
      </button>
    ),
  })
}

/** The whole block. */
export const renderApiKeys = (draw: ApiKeysDraw): ReactElement => {
  const { keys, words, locale, revoke, children } = draw
  const { apiKeys, organization, owner, reader, readAt } = keys
  const line: KeyLine = { words, locale, owner, reader, readAt, revoke }
  return (
    <div className={BLOCK_ROOT}>
      {renderKeysHead(draw)}
      {apiKeys.length === 0
        ? renderBlockEmpty(
            KEY,
            words['apiKeys.empty.title'],
            fillPlaceholders(words['apiKeys.empty.body'], { organization: organization.name })
          )
        : renderBlockTable(
            KEY_ROWS,
            columnsOf(line),
            apiKeys.map((key) => renderKey(key, line))
          )}
      {children}
    </div>
  )
}
