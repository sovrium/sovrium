/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The estimate under a form's title, read with or without JavaScript. */
export function FormDuration({ sentence }: { readonly sentence: string | undefined }) {
  if (sentence === undefined) return undefined
  return <p className="form-duration text-muted-foreground text-sm">{sentence}</p>
}
