/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { computeTablePanelControlClasses } from '@/presentation/design/table-panel-default-classes'
import { fieldLabel } from './field-reading'
import { CheckSummary } from './import-outcomes'
import { useImportWords } from './import-words'
import type { FieldMetaMap } from '../../hooks/use-inline-editing'
import type { DuplicateStrategy } from './types'
import type { ShownCheck } from './use-import-check'

interface DuplicateStepProps {
  readonly duplicateStrategy: DuplicateStrategy
  readonly setDuplicateStrategy: (strategy: DuplicateStrategy) => void
  readonly uniqueField: string | undefined
  readonly setUniqueField: (field: string | undefined) => void
  /** The fields the columns of the file fill, in the order of the table. */
  readonly filledFields: readonly string[]
  readonly fieldMeta?: FieldMetaMap
  /** What the import would do, as the server says it. */
  readonly check: ShownCheck
  /** The reason of each row of the file that cannot be imported. */
  readonly refused: readonly string[]
}

/** Each choice for a row the app already holds: its words, then what it costs. */
const STRATEGIES = [
  [
    'skip',
    ['csvImport.skipDuplicates', 'Keep what the app has'],
    [
      'csvImport.skipDuplicatesHint',
      'Your changes stay. Empty fields are filled in when everything else matches.',
    ],
  ],
  [
    'overwrite',
    ['csvImport.overwriteDuplicates', 'Use what the file has'],
    [
      'csvImport.overwriteDuplicatesHint',
      'Your changes are lost, and an empty cell in the file empties the field.',
    ],
  ],
  [
    'create',
    ['csvImport.createNew', 'Add the row anyway'],
    ['csvImport.createNewHint', 'What the app already has will be there twice.'],
  ],
] as const

function StrategyRadios({
  current,
  onChange,
}: {
  readonly current: DuplicateStrategy
  readonly onChange: (value: DuplicateStrategy) => void
}) {
  const t = useImportWords()
  const say = ([key, english]: readonly [string, string]): string => t(key, english)
  return STRATEGIES.map(([value, label, hint]) => (
    <label
      key={value}
      className="flex cursor-pointer items-start gap-2"
    >
      <input
        type="radio"
        name="duplicate-strategy"
        value={value}
        checked={current === value}
        onChange={() => onChange(value)}
        aria-describedby={`csv-import-${value}-hint`}
        aria-label={say(label)}
        className="accent-primary mt-0.5 size-4 shrink-0"
      />
      <span>
        <span className="font-medium">{say(label)}</span>
        <span
          id={`csv-import-${value}-hint`}
          className="text-muted-foreground block"
        >
          {say(hint)}
        </span>
      </span>
    </label>
  ))
}

/**
 * The field a row is recognised by: the reader's choice, else the one the
 * server proposes. The empty choice is offered only when there is neither, and
 * says what it means.
 */
function UniqueFieldSelect({
  strategy,
  uniqueField,
  setUniqueField,
  filledFields,
  fieldMeta,
}: Pick<DuplicateStepProps, 'uniqueField' | 'setUniqueField' | 'filledFields' | 'fieldMeta'> & {
  readonly strategy: DuplicateStrategy
}) {
  const t = useImportWords()
  return (
    <div className="space-y-1">
      <label
        htmlFor="csv-import-unique-field"
        className="font-medium"
      >
        {t('csvImport.uniqueField', 'Field that recognises a row already in the app')}
      </label>
      <select
        id="csv-import-unique-field"
        aria-describedby="csv-import-unique-field-hint"
        value={uniqueField ?? ''}
        onChange={(e) => setUniqueField(e.target.value || undefined)}
        className={`${computeTablePanelControlClasses()} block max-w-full`}
      >
        {uniqueField === undefined && (
          <option value="">
            {strategy === 'overwrite'
              ? t('csvImport.noFieldAddsAll', 'No field: every row is added')
              : t('csvImport.noField', 'No field: only a row identical in every way')}
          </option>
        )}
        {filledFields.map((field) => (
          <option
            key={field}
            value={field}
          >
            {fieldLabel(field, fieldMeta)}
          </option>
        ))}
      </select>
      <p
        id="csv-import-unique-field-hint"
        className="text-muted-foreground"
      >
        {t('csvImport.uniqueFieldHint', 'The same value in this field means the same record.')}
      </p>
    </div>
  )
}

/** The check step: what the import would do, then the choices that change it. */
export function DuplicateStep({
  duplicateStrategy,
  setDuplicateStrategy,
  uniqueField,
  setUniqueField,
  filledFields,
  fieldMeta,
  check,
  refused,
}: DuplicateStepProps) {
  const t = useImportWords()
  const [first] = check === 'checking' ? [] : check
  const proposed = first !== undefined && 'mergeOn' in first ? first.mergeOn : undefined
  return (
    <div className="space-y-4">
      <CheckSummary
        shown={check}
        refused={refused}
        fieldMeta={fieldMeta}
      />
      <div className="border-border space-y-3 border-t pt-3">
        <fieldset className="space-y-3">
          <legend className="font-medium">
            {t('csvImport.duplicates', 'When a row is already in the app')}
          </legend>
          <StrategyRadios
            current={duplicateStrategy}
            onChange={setDuplicateStrategy}
          />
        </fieldset>
        {duplicateStrategy !== 'create' && (
          <UniqueFieldSelect
            strategy={duplicateStrategy}
            uniqueField={uniqueField ?? proposed}
            setUniqueField={setUniqueField}
            filledFields={filledFields}
            fieldMeta={fieldMeta}
          />
        )}
      </div>
    </div>
  )
}
