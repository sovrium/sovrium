/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveClasses } from '@/presentation/design/resolve-classes'
import type { ComponentPartName } from '@/domain/models/app/design/component-parts'
import type { FormPartName } from '@/presentation/design/form-part-classes'
import type { ComponentDesignResolution } from '@/presentation/design/resolve-component-classes'

/**
 * One part of the form, by the name a hosted form gives it: the recipe, then the
 * author's `classes.parts.<name>`, then the part's accessibility floor.
 */
export type FormPart = (
  name: Extract<ComponentPartName<'form'>, 'label' | 'input' | 'submit'>,
  recipe: string
) => string

export const formPartOf =
  (styles: ComponentDesignResolution | undefined): FormPart =>
  (name, recipe) =>
    finishedFormPart(styles, name, recipe)

/**
 * A form part finished on the server, in the one order every form reads:
 * `recipe`, then the operator's `classes.parts.<name>`, then the author's
 * classes, then the part's accessibility floor.
 */
export const finishedFormPart = (
  styles: ComponentDesignResolution | undefined,
  name: FormPartName,
  recipe: string,
  author?: string
): string => resolveClasses(recipe, styles?.parts[name], author, styles?.partFloors[name])
