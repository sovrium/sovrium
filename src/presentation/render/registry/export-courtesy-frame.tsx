/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one export courtesy every component drawing a table's records reads
 * (`permissions.export`): a component stamped `_canExport: false` — a grid by
 * its write gates, a list, a board, a gallery, a calendar, a card or a record
 * drawer by `withExportCourtesy` — is drawn inside a frame that refuses its
 * copy and leaves it out of the printed page, beside the two notices a reader
 * is told why by.
 *
 * The grid island refuses a copy itself and reveals the status notice
 * (`use-clipboard-copy.ts` reads `[data-copy-off]`). Every other component is
 * drawn on the server, so its frame refuses the selection a copy would need
 * (`select-none`): no script, nothing to load.
 */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import type { ComponentDispatchConfig } from './component-dispatch-config'
import type { ReactElement } from 'react'

/** Whether the component was stamped for a reader outside its table's export audience. */
const refusesExport = (config: ComponentDispatchConfig): boolean =>
  (config.component?.props as { readonly _canExport?: unknown } | undefined)?._canExport === false

/**
 * The two notices of a component whose reader may not take its table out in
 * bulk: a status revealed when a copy is refused, and the line the printed
 * page carries in place of the records. Drawn BESIDE the drawn component,
 * which hydration may replace wholesale.
 */
function bulkOffNotices(config: ComponentDispatchConfig) {
  const { currentLang, languages } = config
  const word = (key: string) => resolveInterpreterString(key, currentLang, languages)
  return (
    <>
      <p
        role="status"
        data-copy-off-notice=""
        hidden
        className="text-muted-foreground text-sm print:hidden"
      >
        {word('dataProtection.copyOff')}
      </p>
      <p
        data-print-only=""
        className="text-sm"
      >
        {word('dataProtection.printOff')}
      </p>
    </>
  )
}

/** `drawn`, held inside the export courtesy frame when its reader is outside the audience. */
export function withExportCourtesyFrame(
  config: ComponentDispatchConfig,
  drawn: ReactElement | null
): ReactElement | null {
  if (drawn === null || !refusesExport(config)) return drawn
  const selection = config.type === 'table' ? '' : ' select-none'
  return (
    <>
      <div
        data-copy-off="true"
        className={`contents print:hidden${selection}`}
      >
        {drawn}
      </div>
      {bulkOffNotices(config)}
    </>
  )
}
