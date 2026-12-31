/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useEffect, useMemo, useState } from 'react'

/** The attribute a hosted form's field carries while some of its options are withdrawn. */
const WITHDRAWN_ATTRIBUTE = 'data-options-withdrawn'

/** The values the wrapper says are withdrawn now; none when it says nothing. */
const withdrawnOf = (wrapper: Element | null): readonly string[] => {
  try {
    const parsed: unknown = JSON.parse(wrapper?.getAttribute(WITHDRAWN_ATTRIBUTE) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((value) => typeof value === 'string') : []
  } catch {
    return []
  }
}

/**
 * The options a hosted form's choice field offers now (an option's
 * `visibleWhen`): the server serves the field with the values withdrawn on its
 * prefill (`data-options-withdrawn` on the field's wrapper), and the form's
 * runtime rewrites the list and dispatches `sovrium:options-offered` on the
 * wrapper as the answers change. A control outside such a field offers every
 * option.
 *
 * @param options - Every option the field lists.
 * @param anchor - An element inside the field, from which its wrapper is found.
 */
export function useOfferedOptions<Option extends { readonly value: string }>(
  options: readonly Option[],
  anchor: Element | null
): readonly Option[] {
  const [withdrawn, setWithdrawn] = useState<readonly string[]>([])
  useEffect(() => {
    const wrapper = anchor?.closest(`[${WITHDRAWN_ATTRIBUTE}]`) ?? null
    if (wrapper === null) return undefined
    const read = (): void => setWithdrawn(withdrawnOf(wrapper))
    read()
    wrapper.addEventListener('sovrium:options-offered', read)
    return () => wrapper.removeEventListener('sovrium:options-offered', read)
  }, [anchor])
  return useMemo(
    () =>
      withdrawn.length === 0
        ? options
        : options.filter((option) => !withdrawn.includes(option.value)),
    [options, withdrawn]
  )
}
