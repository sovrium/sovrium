/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { optionalField } from '@/domain/kernel/config-parsing/optional-field'
import { strictKeysAnnotation } from '@/domain/kernel/config-parsing/strict-keys'

/**
 * The `$extensions` namespace key.
 *
 * DTCG recommends reverse domain name notation and requires tools to preserve
 * extension data they do not understand — which is precisely the contract that
 * lets Sovrium's voice layer ride inside a standard token document without
 * corrupting it for a consumer that only speaks DTCG.
 */
export const SOVRIUM_EXTENSION_KEY = 'com.sovrium.design-system' as const

/**
 * A type-scale step's narrow-screen size, from its `below.sm`, as the
 * `$extensions` of its typography token.
 *
 * DTCG has no responsive value, so the size rides under the Sovrium extension
 * key beside the wide composite a conformant consumer reads, in the same
 * `fontSize` / `lineHeight` members. Present only on a step that declares one.
 * Built from the document's own dimension shape, passed in so this module does
 * not import the document it is part of.
 *
 * @param dimension - The DTCG dimension value schema (`{ value, unit }`).
 */
export const narrowStepOf = <D extends Schema.Top>(dimension: D) =>
  Schema.Struct({
    [SOVRIUM_EXTENSION_KEY]: Schema.Struct({
      below: Schema.Struct({
        sm: Schema.Struct({
          fontSize: dimension.annotate({
            description: 'Rendered size of this step below the `sm` breakpoint',
          }),
          lineHeight: optionalField(
            Schema.Finite.annotate({
              description: 'Leading below the `sm` breakpoint, as a unitless ratio',
            })
          ),
        }).annotate(strictKeysAnnotation('TypographyNarrowValue')),
      }).annotate(strictKeysAnnotation('TypographyBelow')),
    }).annotate(strictKeysAnnotation('TypographyNarrowStep')),
  }).annotate({
    ...strictKeysAnnotation('TypographyNarrowExtension'),
    description: 'The size and leading this step takes below the `sm` breakpoint',
  })
