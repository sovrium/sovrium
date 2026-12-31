/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { ImportSummary } from './import-outcomes'
import { countedWords, useImportWords } from './import-words'
import type { FieldMetaMap } from '../../hooks/use-inline-editing'
import type { ImportResult as ImportResultData } from './types'

/**
 * What the import did, in the words the check step said it would. Rows that
 * were all added, with nothing else to tell, read "N records imported".
 */
export function ImportResultView({
  result,
  fieldMeta,
}: {
  readonly result: ImportResultData
  readonly fieldMeta: FieldMetaMap | undefined
}) {
  const t = useImportWords()
  const { outcomes, updated, failed, links, errorReportUrl } = result
  const { added, alreadyHere, completed, kept, leftOut } = outcomes
  const onlyAdded =
    links.length === 0 && updated + alreadyHere + completed + kept + leftOut + failed === 0
  return (
    <div className="space-y-3">
      {onlyAdded ? (
        <p
          data-import-outcome="added"
          className="text-success-fg"
        >
          {countedWords(
            t,
            'csvImport.imported',
            ['{count} record imported', '{count} records imported'],
            { count: added }
          )}
        </p>
      ) : (
        <>
          <p className="text-muted-foreground">
            {t(
              'csvImport.resultIntro',
              'Import finished. Here is what it did with the rows of the file:'
            )}
          </p>
          <ImportSummary
            account={result}
            fieldMeta={fieldMeta}
          />
        </>
      )}
      {errorReportUrl && (
        <div className="space-y-1">
          <a
            href={errorReportUrl}
            download={`${t('csvImport.errorReportFile', 'rows-to-review')}.csv`}
            className="text-primary inline-block underline hover:opacity-80"
          >
            {t('csvImport.errorReport', 'Download the report of rows to review')}
          </a>
          <p className="text-muted-foreground">
            {t(
              'csvImport.errorReportHint',
              'It lists each row that was not imported as written, and why.'
            )}
          </p>
        </div>
      )}
    </div>
  )
}
