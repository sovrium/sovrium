/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useState, type FormEvent } from 'react'
import { addressDomain } from '@/domain/models/app/auth/domains-service'
import type { AuthFormField, ClaimedDomains } from '@/presentation/design/auth-form-types'

/**
 * A sign-up form of an app claiming domains reads the domain of the address
 * as it is typed: for a claimed one it draws no password field, so it sends
 * none of hers (the server keeps none either), and says why under the address,
 * as its description; for any other address it asks the password as before.
 * Nothing here depends on whether the address has an account. The sentence is
 * the server's, by domain, so only an own string of `claimed` counts.
 */
export function useClaimedDomainFields(
  fields: readonly AuthFormField[],
  claimed: ClaimedDomains | undefined
): readonly [readonly AuthFormField[], (event: FormEvent<HTMLFormElement>) => void] {
  const [email, setEmail] = useState('')
  // The domain read exactly as the server reads it, so the form and the sign-up agree.
  const hint = claimed?.[addressDomain(email) ?? '']
  const onInput = ({ target }: FormEvent<HTMLFormElement>) => {
    const input = target as HTMLInputElement
    if (input.type === 'email') setEmail(input.value)
  }
  return [
    typeof hint === 'string'
      ? fields.flatMap((field) =>
          field.inputType === 'password'
            ? []
            : [field.inputType === 'email' ? { ...field, rule: hint } : field]
        )
      : fields,
    onInput,
  ]
}
