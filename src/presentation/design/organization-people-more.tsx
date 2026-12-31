/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fillPlaceholders } from '@/domain/kernel/format/placeholder-format'
import { computePartButtonClasses } from './button-variant-classes'
import { PEOPLE_MORE } from './organization-block-default-classes'
import type { ButtonDoes } from './organization-block-markup'
import type { ReactElement } from 'react'

/** Under a list longer than what is shown: how much of it is, and the button for the next ones. */
export const renderMore = (
  sentence: string,
  counts: { readonly shown: number; readonly total: number },
  label: string,
  more: ButtonDoes
): ReactElement | null =>
  counts.shown >= counts.total ? null : (
    <div className={PEOPLE_MORE}>
      <span
        role="status"
        className="text-muted-foreground"
      >
        {fillPlaceholders(sentence, counts)}
      </span>
      <button
        type="button"
        data-slot="button"
        className={computePartButtonClasses({ variant: 'outline' })}
        {...more}
      >
        {label}
      </button>
    </div>
  )
