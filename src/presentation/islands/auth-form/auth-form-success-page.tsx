/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveClasses } from '@/presentation/design/resolve-classes'
import { fillFormReferences } from './fill-form-references'

/** `onSuccess.type: 'successPage'` on an auth form: what replaces it once sent. */
export interface AuthSuccessPageConfig {
  readonly title?: string
  readonly message?: string
  /** The next step (a set password's sign-in page), drawn under the message. */
  readonly link?: { readonly href: string; readonly label: string }
}

/** The focus moves to the page as it replaces the form, so the reader hears it. */
const takeFocus = (element: HTMLElement | null) => element?.focus()

/**
 * The success page an auth form turns into once its request is sent — a magic
 * link mailed, a reset link requested, a new password set. It takes the form's
 * place and the focus, so the reader hears the next step and sees no field to
 * fill again.
 */
export function AuthSuccessPage(props: {
  readonly config: AuthSuccessPageConfig
  readonly values: Readonly<Record<string, string>>
  readonly className?: string
  readonly id?: string
  readonly 'data-testid'?: string
}) {
  const { config, values } = props
  return (
    <div
      data-success-page=""
      role="status"
      tabIndex={-1}
      ref={takeFocus}
      className={resolveClasses('flex flex-col gap-2', undefined, props.className)}
      id={props.id}
      data-testid={props['data-testid']}
    >
      {config.title !== undefined && (
        <h2
          data-success-title=""
          className="text-foreground text-lg font-semibold"
        >
          {fillFormReferences(config.title, values)}
        </h2>
      )}
      {config.message !== undefined && (
        <p
          data-success-message=""
          className="text-muted-foreground text-sm"
        >
          {fillFormReferences(config.message, values)}
        </p>
      )}
      {config.link !== undefined && (
        <a
          href={config.link.href}
          className="text-sm underline"
        >
          {config.link.label}
        </a>
      )}
    </div>
  )
}
