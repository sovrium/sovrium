/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { usableLocale } from '@/domain/kernel/format/usable-locale'
import { resolvePageLocale } from '../../runtime/page-locale'
import { useImportWords } from './import-words'

/** A count as the language of the page writes it. */
const shown = (count: number): string => count.toLocaleString(usableLocale(resolvePageLocale()))

/** How far a running import is: a sentence, and the bar it names. */
export function ImportProgress({ done, total }: { readonly done: number; readonly total: number }) {
  const t = useImportWords()
  return (
    <div className="space-y-2">
      <p id="csv-import-progress">
        {t('csvImport.importing', 'Importing: {done} of {total} rows', {
          done: shown(done),
          total: shown(total),
        })}
      </p>
      <progress
        className="w-full"
        aria-labelledby="csv-import-progress"
        value={done}
        max={total}
      />
    </div>
  )
}
