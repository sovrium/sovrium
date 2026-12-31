/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `record-picker` — the SSR half of the unbound picker.
 *
 * In its own module beside the other form controls rather than inline in
 * `island-form-components.tsx`, which is at its `max-lines` ceiling.
 *
 * Source: src/domain/models/app/pages/components/component-types/form-controls/record-picker.ts
 * Specs: specs/design-system/component-types/form-controls/record-picker.spec.ts
 */

import {
  resolveInterpreterString,
  resolveInterpreterStringOverrides,
} from '@/domain/models/app/languages/translation-resolver'
import { cn } from '@/presentation/design/class-merge'
import { recordPickerPartRecipe } from '@/presentation/design/record-picker-default-classes'
import { hostComponentType } from '@/presentation/render/registry/island-host-attributes'
import { STARTING_LINKS_KEY } from '@/presentation/render/resolve/record-picker-starting-links'
import { baseProps, pickFromComponent, standInClass } from './island-form-props'
import type { ComponentRenderer } from './component-dispatch-config'
import type { ElemProps, RawProps } from './island-form-props'
import type { ComponentDesignResolution } from '@/presentation/design/resolve-component-classes'

/**
 * The `record-picker` island props.
 *
 * `dataSource` and the four behaviour flags are SCHEMA top-level fields
 * (siblings of `props`), so they go through the `pickFromComponent` lookup
 * contract documented above; `label` / `placeholder` are `props` entries, as on
 * every other form control.
 *
 * The `dataSource` travels WHOLE, `filter` included. That is the security
 * judgement `record-picker.ts` states rather than implies: a picker's whole
 * mechanism is a live query, so the table it names is visible in the browser —
 * and the filter is enforced by the ordinary records route on every candidate
 * read, not by the island, so a caller who edits the request cannot widen the
 * candidate set past it.
 */
function buildRecordPickerProps(rawProps: RawProps, elementProps: ElemProps, component?: object) {
  const c = component
  return {
    dataSource: pickFromComponent(c, rawProps, 'dataSource'),
    allowCreate: pickFromComponent(c, rawProps, 'allowCreate'),
    multiple: pickFromComponent(c, rawProps, 'multiple'),
    maxLinked: pickFromComponent(c, rawProps, 'maxLinked'),
    placeholder: pickFromComponent(c, rawProps, 'placeholder') ?? rawProps?.placeholder,
    readOnly: pickFromComponent(c, rawProps, 'readOnly'),
    // The records it starts on, named as the reader may read them (`record-picker-starting-links.ts`).
    startingLinks: pickFromComponent(c, undefined, STARTING_LINKS_KEY),
    label: rawProps?.label,
    ...baseProps(elementProps),
  }
}

/**
 * The open list's part classes — the `content`, `item` and `count` parts of
 * `design.components.record-picker` with their floors — merged here over the
 * picker's own, so an author's class wins its conflict (a `p-4` beats the row's
 * padding) and the island puts each finished string on its element in place
 * of its own classes. Absent when no part is styled.
 */
function pickerPartClasses(
  design: ComponentDesignResolution | undefined,
  multiple: boolean
): Readonly<Record<string, string>> | undefined {
  const entries = (['content', 'item', 'count'] as const).flatMap((part) => {
    const authored = [design?.parts?.[part], design?.partFloors?.[part]].filter(Boolean).join(' ')
    if (authored === '') return []
    return [[part, cn(recordPickerPartRecipe(part, multiple), authored)] as const]
  })
  return entries.length === 0 ? undefined : Object.fromEntries(entries)
}

export const recordPickerComponent: ComponentRenderer = ({
  rawProps,
  elementProps,
  component,
  currentLang,
  languages,
  designStyles,
}) => {
  const built = buildRecordPickerProps(rawProps, elementProps, component)
  const parts = pickerPartClasses(designStyles, built.multiple === true)
  const pickerProps = {
    ...built,
    ...(parts === undefined ? {} : { parts }),
    uiStrings: resolveInterpreterStringOverrides(
      ['recordPicker.', 'picker.', 'fileUpload.removeNamed'],
      currentLang,
      languages
    ),
  }
  return (
    <div
      id={elementProps.id as string | undefined}
      data-island="record-picker"
      data-component-type={hostComponentType(elementProps)}
      data-island-props={JSON.stringify(pickerProps)}
      data-testid={elementProps['data-testid'] as string | undefined}
    >
      {/* The pre-hydration skeleton is deliberately INERT and carries no
          candidates. A picker inlines nothing — every row it can offer comes
          back from a search — so there is nothing honest to draw here but the
          shape of the control. */}
      <input
        type="text"
        disabled
        aria-label={
          (rawProps?.label as string | undefined) ??
          resolveInterpreterString('recordPicker.search', currentLang, languages)
        }
        placeholder={pickerProps.placeholder as string | undefined}
        className={standInClass(
          elementProps,
          'border-border bg-background text-foreground w-full rounded-md border px-3 py-2 text-sm'
        )}
      />
    </div>
  )
}
