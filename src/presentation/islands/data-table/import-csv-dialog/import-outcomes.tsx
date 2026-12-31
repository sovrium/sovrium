/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useMemo } from 'react'
import { fieldLabel, linkedFieldLabels } from './field-reading'
import { joinLinks, sumOutcomes } from './import-check'
import { noteWords, refusedRowsOf } from './import-notes'
import { untiedNamesOf, type UntiedNames } from './import-untied'
import { countedWords, useImportWords, type ImportTranslate } from './import-words'
import type { FieldMetaMap } from '../../hooks/use-inline-editing'
import type { ShownCheck } from './use-import-check'
import type {
  CheckImportResponse,
  ImportLinkSummary,
  ImportNote,
  ImportOutcomes,
} from '@/domain/models/api/tables/record-import'

/** What becomes of the rows of a file: what the import would do, or what it did. */
export interface ImportAccount {
  readonly outcomes: ImportOutcomes
  /** Records overwritten by a row: known once the import is done. */
  readonly updated: number
  /** Rows not imported, and the reasons why, each once. */
  readonly failed: number
  readonly reasons: readonly string[]
  readonly links: readonly ImportLinkSummary[]
  readonly untied: readonly UntiedNames[]
}

/** How many names, or reasons, are read out before the rest is only counted. */
const NAMES_SHOWN = 10
const REASONS_SHOWN = 3
const NO_REASONS: readonly string[] = []

/** A line's English for one row, and for several where it differs. */
type OneAndMany = readonly [one: string, many?: string]

/** Each outcome: the name its line carries, its key, its English, its tone. */
const outcomeLines = (
  { outcomes, updated, failed }: ImportAccount,
  t: ImportTranslate
): readonly (readonly [name: string, count: number, words: string])[] => {
  const { added, alreadyHere, completed, kept, leftOut } = outcomes
  const line = (name: string, count: number, key: string, ...[one, many = one]: OneAndMany) =>
    [name, count, countedWords(t, `csvImport.${key}`, [one, many], { count })] as const
  const same = (name: string, count: number, key: string, english: string) =>
    [name, count, t(`csvImport.${key}`, english, { count })] as const
  return [
    line('added', added, 'created', '{count} added'),
    line('updated', updated, 'updated', '{count} already in the app, replaced with the file'),
    same('already-here', alreadyHere, 'skipped', '{count} already in the app, nothing to change'),
    same('completed', completed, 'completed', '{count} already in the app, empty fields filled in'),
    line(
      'kept',
      kept,
      'kept',
      '{count} already in the app with other values, left as it is',
      '{count} already in the app with other values, left as they are'
    ),
    line(
      'left-out',
      leftOut,
      'leftOut',
      '{count} left out: there is no telling which record it is',
      '{count} left out: there is no telling which record each one is'
    ),
    line('failed', failed, 'failed', '{count} not imported'),
  ]
}

const TONES: Readonly<Record<string, string>> = {
  added: 'text-success-fg',
  failed: 'text-destructive',
}

/** A line led by its count, in a column of its own, so the counts read at a glance. */
function CountedLine({
  count,
  words,
  reasons,
}: {
  readonly count: number
  readonly words: string
  readonly reasons: readonly string[]
}) {
  const lead = `${count} `
  const led = words.startsWith(lead)
  return (
    <>
      <span className="text-right font-medium tabular-nums">{led && count}</span>{' '}
      <div>
        {led ? words.slice(lead.length) : words}
        {reasons.slice(0, REASONS_SHOWN).map((reason) => (
          <p
            key={reason}
            className="text-muted-foreground"
          >
            {reason}
          </p>
        ))}
      </div>
    </>
  )
}

const namesRead = (names: readonly string[], t: ImportTranslate): string => {
  const read = names.slice(0, NAMES_SHOWN).join(', ')
  return names.length <= NAMES_SHOWN
    ? read
    : t('csvImport.moreNames', '{names} and {count} more', {
        names: read,
        count: names.length - NAMES_SHOWN,
      })
}

/** Why names tie to nothing, by reason: its key, and its English. */
const UNTIED_WORDS: Readonly<Record<string, readonly [key: string, english: string]>> = {
  several: [
    'csvImport.untiedSeveral',
    'Not linked, because several records have this name: {names}',
  ],
  'not-allowed': [
    'csvImport.untiedNotAllowed',
    'Not linked, because you cannot add to {table}: {names}',
  ],
  'missing-field': [
    'csvImport.untiedMissingField',
    'Not linked, because adding to {table} also needs {missing}: {names}',
  ],
}

/** What the names given in one link become: the rows linked, the records added, the names left. */
function LinkLines({
  link: { field, tied, added },
  untied,
  fieldMeta,
}: {
  readonly link: ImportLinkSummary
  readonly untied: readonly UntiedNames[]
  readonly fieldMeta: FieldMetaMap | undefined
}) {
  const t = useImportWords()
  const label = fieldLabel(field, fieldMeta)
  const table = fieldMeta?.[field]?.related?.label ?? label
  return (
    <div
      data-import-link={field}
      className="space-y-1 text-sm"
    >
      <p className="font-medium">{label}</p>
      {tied > 0 && (
        <p className="text-muted-foreground">
          {countedWords(
            t,
            'csvImport.linkTied',
            ['{count} row linked to a record', '{count} rows linked to a record'],
            { count: tied }
          )}
        </p>
      )}
      {added.length > 0 && (
        <p className="text-muted-foreground break-words">
          {countedWords(
            t,
            'csvImport.linkAdded',
            [
              '{count} added to {table}, with only its name: {names}',
              '{count} added to {table}, with only their name: {names}',
            ],
            { count: added.length, table, names: namesRead(added, t) }
          )}
        </p>
      )}
      {untied.map(({ reason, names, missing }) => {
        const [key, english] = UNTIED_WORDS[reason] ?? ['csvImport.untied', 'Not linked: {names}']
        const needs = linkedFieldLabels(field, missing, fieldMeta)
        return (
          <p
            key={`${reason} ${needs}`}
            data-import-untied={reason}
            className="break-words"
          >
            {t(key, english, { table, missing: needs, names: namesRead(names, t) })}
          </p>
        )
      })}
    </div>
  )
}

/**
 * What becomes of the rows of the file, in the same words before the import and
 * after it. An outcome that no row has is not drawn.
 */
export function ImportSummary({
  account,
  fieldMeta,
}: {
  readonly account: ImportAccount
  readonly fieldMeta: FieldMetaMap | undefined
}) {
  const t = useImportWords()
  const { links, untied, reasons } = account
  const lines = outcomeLines(account, t).filter(([, count]) => count > 0)
  return (
    <>
      <ul className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1">
        {lines.map(([name, count, words]) => (
          <li
            key={name}
            data-import-outcome={name}
            className={`contents ${TONES[name] ?? ''}`}
          >
            <CountedLine
              count={count}
              words={words}
              reasons={name === 'failed' ? reasons : NO_REASONS}
            />
          </li>
        ))}
      </ul>
      {links.map((link) => (
        <LinkLines
          key={link.field}
          link={link}
          untied={untied.filter(({ field }) => field === link.field)}
          fieldMeta={fieldMeta}
        />
      ))}
    </>
  )
}

/** What the check step says in place of the account, while there is none to give. */
const toldInstead = (shown: ShownCheck, t: ImportTranslate): string | undefined => {
  if (shown === 'checking') return t('csvImport.checking', 'Checking the file…')
  if (shown.includes(undefined)) {
    return t(
      'csvImport.checkFailed',
      'The file could not be checked. It is checked again when you press Import.'
    )
  }
  const refused = shown.find((answer) => answer !== undefined && 'refused' in answer)
  return refused !== undefined && 'refused' in refused ? refused.refused : undefined
}

const checksOf = (shown: ShownCheck): readonly CheckImportResponse[] =>
  (shown === 'checking' ? [] : shown).filter(
    (answer): answer is CheckImportResponse => answer !== undefined && !('refused' in answer)
  )

/** The checks of the whole file as one account, with the rows no check was asked about. */
const forecastOf = (
  shown: ShownCheck,
  unasked: readonly string[],
  words: (note: ImportNote) => string
): ImportAccount => {
  const checks = checksOf(shown)
  const foreseen = checks.flatMap(({ notes }) => refusedRowsOf(notes, words))
  const refused = [...unasked, ...foreseen.map(({ reason }) => reason)]
  return {
    outcomes: sumOutcomes(checks.map((check) => check.outcomes)),
    updated: 0,
    failed: refused.length,
    reasons: [...new Set(refused)],
    links: joinLinks(checks.flatMap((check) => check.links)),
    untied: untiedNamesOf(checks.flatMap((check) => check.notes)),
  }
}

/** What the import would do, before anything is written. */
export function CheckSummary({
  shown,
  refused,
  fieldMeta,
}: {
  readonly shown: ShownCheck
  /** The reason of each row of the file that cannot be imported. */
  readonly refused: readonly string[]
  readonly fieldMeta: FieldMetaMap | undefined
}) {
  const t = useImportWords()
  const told = toldInstead(shown, t)
  const checks = checksOf(shown)
  const account = useMemo(
    () => forecastOf(shown, refused, (note) => noteWords(note, t, fieldMeta)),
    [shown, refused, t, fieldMeta]
  )
  return (
    <div
      role="status"
      className="space-y-3"
    >
      <p className="text-muted-foreground">
        {told ??
          t(
            'csvImport.checkIntro',
            'Nothing is saved yet. Here is what the import will do with the rows of the file:'
          )}
      </p>
      {told === undefined && (
        <>
          {checks.some(({ outcomes }) => outcomes === undefined) && (
            <p>
              {t(
                'csvImport.countedLater',
                'How many rows are added and how many replaced is shown once the import is done.'
              )}
            </p>
          )}
          <ImportSummary
            account={account}
            fieldMeta={fieldMeta}
          />
        </>
      )}
    </div>
  )
}
