/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type ReactElement } from 'react'
import { formNames, hostProps } from './crud-form-chrome'
import { renderSkeletonField } from './crud-form-skeleton'
import type { ElementProps } from '../html-element-renderer'
import type { ResolvedFieldDef } from './crud-form-types'

/** What a form sent as JSON by its island is drawn from. */
interface JsonFormShell {
  readonly props: ElementProps
  /** The `crud-form` island's own props, serialized. */
  readonly islandProps: string
  /** The form's accessible name. */
  readonly name: string
  /** The `data-*` marks saying what the form sends. */
  readonly marks: Readonly<Record<string, string>>
  readonly fields: readonly ResolvedFieldDef[]
  readonly submit: { readonly label: string; readonly variant?: string | undefined }
  readonly uiStrings: Readonly<Record<string, string>> | undefined
}

/**
 * The server's drawing of a form its island sends as JSON (it runs an
 * automation, or posts to an address): the fields, and a submit that waits
 * disabled for the island. It posts, never GETs: no value is written into an
 * address, however the form is submitted.
 */
export function renderJsonForm(shell: JsonFormShell): ReactElement {
  const { props, islandProps, name, marks, fields, submit, uiStrings } = shell
  return (
    <div
      {...hostProps(props)}
      data-island="crud-form"
      data-island-props={islandProps}
    >
      <form
        aria-label={name}
        {...formNames(props)}
        method="post"
        {...marks}
        noValidate
      >
        {fields.map((field) => renderSkeletonField(field, uiStrings))}
        <div
          data-error-summary
          hidden
        />
        <button
          type="submit"
          disabled
          {...(submit.variant && { 'data-variant': submit.variant })}
        >
          {submit.label}
        </button>
      </form>
    </div>
  )
}
