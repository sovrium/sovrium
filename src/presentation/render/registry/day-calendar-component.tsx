/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveInterpreterStringOverrides } from '@/domain/models/app/languages/translation-resolver'
import { pageWeekStartOf } from '../i18n/page-week-start'
import { standInClass } from './island-form-props'
import { hostComponentType } from './island-host-attributes'
import type { ComponentRegistry, ComponentRenderer } from './component-dispatch-config'
import type { ComponentOfType } from '@/domain/models/app/pages/components'

/** The keys the day grid island reads, copied from the component as written. */
const ISLAND_KEYS = [
  'mode',
  'defaultValue',
  'minDate',
  'maxDate',
  'disabled',
  'months',
  'captionLayout',
  'name',
] as const

/**
 * `calendar` — the host of the day grid island. The grid is drawn in the
 * browser; the server hands it the page language's locale, read from
 * `languages`, so the caption and the weekday names are in that language,
 * and the first day of its week, so every day grid of the page agrees on it
 * whatever the browser's own week data.
 *
 * Source: src/domain/models/app/pages/components/component-types/form-controls/day-calendar.ts
 */
const dayCalendarComponent: ComponentRenderer<'calendar'> = ({
  elementProps,
  component,
  currentLang,
  languages,
}) => {
  const source: Partial<ComponentOfType<'calendar'>> = component ?? {}
  const language = languages?.supported.find((entry) => entry.code === currentLang)
  const locale = language?.locale ?? currentLang ?? 'en-US'
  const props = {
    ...Object.fromEntries(
      ISLAND_KEYS.flatMap((key) => (source[key] === undefined ? [] : [[key, source[key]]]))
    ),
    locale,
    uiStrings: resolveInterpreterStringOverrides(
      ['datePicker.previousMonth', 'datePicker.nextMonth'],
      currentLang,
      languages
    ),
    weekStartsOn: pageWeekStartOf(source.weekStartsOn, locale),
    className: elementProps['className'],
  }
  return (
    <div
      data-island="calendar"
      data-component-type={hostComponentType(elementProps)}
      data-island-props={JSON.stringify(props)}
      data-testid={elementProps['data-testid'] as string | undefined}
      id={elementProps['id'] as string | undefined}
    >
      <div
        aria-hidden="true"
        className={standInClass(elementProps, 'bg-muted h-72 w-64 animate-pulse rounded-lg')}
      />
    </div>
  )
}

/** The day grid renderer, keyed by type. */
export const dayCalendarComponents = {
  calendar: dayCalendarComponent,
} as const satisfies ComponentRegistry
