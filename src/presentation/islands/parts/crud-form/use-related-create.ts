/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useState } from 'react'
import { createRelatedRecord } from '../record-candidates'
import { usePickerCreate } from '../use-candidate-search'
import { trackValue } from './values-in-flight'
import type { PickerWords } from '../../runtime/picker-contract'
import type { ListboxCandidate } from '../option-listbox'
import type { CandidateSearch, PickerCreate } from '../use-candidate-search'
import type { FieldDef } from './field-def'

/**
 * Creating the related record from a form's or a sheet's picker: the row the
 * grid's picker offers, by the same hook and the same request.
 *
 * The record is created when its row is chosen and stays if the form is then
 * abandoned; the form itself is not sent. The records created here are kept
 * with the name they were given, so the field reads that name at once.
 */
export interface RelatedCreate extends Pick<PickerCreate, 'candidates' | 'error' | 'forget'> {
  /** The records created from this field, by the name typed. */
  readonly created: readonly ListboxCandidate[]
  /** Creates the record typed, then hands its key to `link`; a refusal links nothing. */
  readonly run: (link: (id: string) => void) => void
}

export function useRelatedCreate(args: {
  readonly field: FieldDef
  readonly search: CandidateSearch
  readonly atCap: boolean
  readonly words: PickerWords
}): RelatedCreate {
  const { field, search, atCap, words } = args
  const { relatedTable, displayField } = field
  const [created, setCreated] = useState<readonly ListboxCandidate[]>([])
  const [running, setRunning] = useState(false)
  const term = search.term.trim()

  const create = usePickerCreate({
    search,
    // Not offered again while it runs: chosen twice, it would create two records.
    enabled: field.createsRelated === true && !atCap && !running,
    words,
    ...(relatedTable !== undefined && {
      createFromTerm: (name: string) =>
        createRelatedRecord({ relatedTable, displayField, term: name }),
    }),
  })

  return {
    candidates: create.candidates,
    error: create.error,
    forget: create.forget,
    created,
    run: (link) => {
      setRunning(true)
      // Save waits for the link: sent before it, the record would go without it.
      void trackValue(
        create.run().then((id) => {
          setRunning(false)
          if (id === undefined) return
          setCreated((held) => [...held, { value: id, label: term }])
          link(id)
        })
      )
    },
  }
}
