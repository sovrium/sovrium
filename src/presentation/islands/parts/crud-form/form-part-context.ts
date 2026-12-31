/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createContext, useContext } from 'react'
import type {
  FinishedPartKey,
  FormPartIndexes,
  FormParts,
} from '@/presentation/design/form-part-classes'

/**
 * The form an element is drawn in: its parts as the server finished them;
 * absent where the app declares no form part. The island merges nothing.
 */
export const FormPartsContext = createContext<FormParts | undefined>(undefined)

/** The form's finished `name` part, else the element's own recipe. */
export function useFormPart(name: FinishedPartKey, recipe: string): string
/** The form's finished `name` part, or nothing for an element with no recipe of its own. */
export function useFormPart(name: FinishedPartKey): string | undefined
export function useFormPart(name: FinishedPartKey, recipe?: string): string | undefined {
  return useContext(FormPartsContext)?.[name] ?? recipe
}

/**
 * Each field with the control classes its indexes name (`inputClass`, and a
 * single link's `groupClass`): the server indexes every field once it sends
 * `inputs`, so a field without a group reads `undefined` and keeps its own.
 */
export const withInputClasses = <Field extends object>(
  fields: readonly Field[],
  inputs: readonly string[] | undefined
): readonly Field[] =>
  inputs === undefined
    ? fields
    : fields.map((field) => {
        const { inputPart, groupPart } = field as FormPartIndexes
        return { ...field, inputClass: inputs[inputPart!], groupClass: inputs[groupPart!] }
      })
