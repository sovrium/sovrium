/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- SSR-only question co-located with
   its resolver; never participates in client-side HMR. */

/**
 * An appointment question: a group named by its label, holding the slot
 * picker (the `booking-picker` island, a month grid and the times of the day
 * picked, in the visitor's zone) over what a browser without script reads,
 * the next free slots as radio buttons grouped by date, in the host's zone,
 * at most 100, posted natively under the question's name.
 */

import { parseJsonText } from '@/domain/kernel/format/json-text'
import { DRAWN_SLOTS_UNAVAILABLE } from '@/domain/models/app/forms/form-appointment-busy-service'
import { appointmentRulesOf } from '@/domain/models/app/forms/form-appointment-slot-service'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { renderNow } from '@/presentation/render/page/render-clock'
import { FieldLabelText } from './form-answer-recall'
import { FIELD_LABEL_CLASS, FIELD_WRAPPER_CLASS, fieldWrapperAttributes } from './form-field-chrome'
import { RequiredMark } from './form-field-elements-typed'
import { resolveText } from './form-field-text'
import { HelpText } from './form-help-text'
import type { ResolvedFormField } from './form-resolved-field'
import type { AppointmentField } from '@/domain/models/app/forms/fields/appointment'
import type { FormOptionSets } from '@/domain/models/app/forms/form-option-source-service'
import type { Languages } from '@/domain/models/app/languages/language'

/** The words the picker says, read in the page's language. */
export const PICKER_WORDS = [
  'booking.chooseDate',
  'booking.previousMonth',
  'booking.nextMonth',
  'booking.timesShownIn',
  'booking.changeZone',
  'booking.timesOn',
  'booking.timeName',
  'booking.timeNameWithOffset',
  'booking.picked',
  'booking.loading',
  'booking.noTimeOnDay',
  'booking.noTimeInMonth',
  'booking.nextFreeDay',
  'booking.loadFailed',
  'booking.retry',
  'booking.slotTaken',
  'booking.chooseTimeNamed',
  'booking.noTimeSoon',
  'booking.move',
  'booking.chooseAnother',
  'booking.movedTo',
  'booking.minutes',
  'booking.oneHour',
  'booking.hours',
  'booking.oneHourMinutes',
  'booking.hoursMinutes',
] as const

/** One slot drawn for a browser without script, in the host's zone. */
export interface DrawnSlot {
  readonly start: string
  readonly end: string
  readonly date: string
  readonly time: string
  readonly offset: string
}

/** An appointment question as the page draws it. */
export interface ResolvedAppointment {
  readonly hostZone: string
  readonly lang: string
  readonly words: Readonly<Record<string, string>>
  readonly slots: ReadonlyArray<DrawnSlot>
  /** A calendar of the host cannot be read: no time is offered, and the page says so. */
  readonly unavailable: boolean
  /** The app's now, and the end of the horizon measured from it, as instants. */
  readonly now: string
  readonly until: string
}

/** The drawn slots the form's choices carry under the question's name. */
const drawnSlotsOf = (optionSets: FormOptionSets | undefined, name: string): DrawnSlot[] =>
  (optionSets?.[name] ?? []).flatMap((item) => {
    const parts = parseJsonText(item.label) as Omit<DrawnSlot, 'start'> | undefined
    return parts === undefined ? [] : [{ ...parts, start: item.value }]
  })

/** Resolve an appointment question into the renderer's shape. */
export const resolveAppointmentField = (
  field: Readonly<AppointmentField>,
  languages: Languages | undefined,
  activeLang: string | undefined,
  optionSets: FormOptionSets | undefined
): ResolvedFormField => {
  const lang = activeLang ?? languages?.default ?? 'en'
  const now = renderNow().getTime()
  const horizonMs = appointmentRulesOf(field)?.horizonMs ?? 0
  return {
    name: field.name,
    inputElement: 'appointment',
    htmlInputType: 'appointment',
    label: resolveText(field.label, languages, field.name, activeLang),
    placeholder: '',
    helpText: resolveText(field.helpText, languages, '', activeLang),
    required: true,
    hidden: false,
    appointment: {
      hostZone: field.timezone,
      lang,
      words: Object.fromEntries(
        PICKER_WORDS.map((key) => [key, resolveInterpreterString(key, lang, languages)])
      ),
      slots: drawnSlotsOf(optionSets, field.name),
      unavailable: (optionSets?.[field.name] ?? []).some(
        (item) => item.label === DRAWN_SLOTS_UNAVAILABLE.label && item.value === ''
      ),
      now: new Date(now).toISOString(),
      until: new Date(now + horizonMs).toISOString(),
    },
  }
}

/** A full date in the host's zone and the page's language, its parts apart by spaces only. */
const dateLabel = (date: string, lang: string): string => {
  const parts = new Intl.DateTimeFormat(lang.startsWith('en') ? 'en-GB' : lang, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).formatToParts(new Date(`${date}T12:00:00Z`))
  const part = (type: Intl.DateTimeFormatPartTypes): string =>
    parts.find((candidate) => candidate.type === type)?.value ?? ''
  return [part('weekday'), part('day'), part('month'), part('year')].join(' ')
}

/** A word with its placeholders filled. */
const fill = (text: string, values: Readonly<Record<string, string>>): string =>
  Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(value), text)

/** The radio buttons of a browser without script, one fieldset per date. */
function DrawnSlots(props: {
  readonly field: ResolvedFormField
  readonly appointment: ResolvedAppointment
}): React.JSX.Element {
  const { field, appointment } = props
  const dates = [...new Set(appointment.slots.map((slot) => slot.date))]
  const { words } = appointment
  const offset = appointment.slots[0]?.offset ?? ''
  // No choice to draw: the calendars could not be read, or no time is free soon.
  if (appointment.unavailable || appointment.slots.length === 0) {
    return (
      <div data-booking-fallback="">
        <p className="text-muted-foreground text-sm">
          {words[appointment.unavailable ? 'booking.loadFailed' : 'booking.noTimeSoon']}
        </p>
      </div>
    )
  }
  return (
    <div data-booking-fallback="">
      <p className="text-muted-foreground text-sm">
        {fill(words['booking.timesShownIn'] ?? '', {
          zone: appointment.hostZone,
          offset: `UTC${offset}`,
        })}
      </p>
      {dates.map((date) => {
        const label = dateLabel(date, appointment.lang)
        return (
          <fieldset
            key={date}
            className="mt-3"
          >
            <legend className="text-sm font-medium">{label}</legend>
            {appointment.slots
              .filter((slot) => slot.date === date)
              .map((slot) => (
                <label
                  key={slot.start}
                  className="flex min-h-11 items-center gap-2 text-sm"
                >
                  <input
                    type="radio"
                    name={field.name}
                    value={slot.start}
                    aria-label={fill(words['booking.timeName'] ?? '', {
                      date: label,
                      time: slot.time,
                    })}
                  />
                  {slot.time}
                </label>
              ))}
          </fieldset>
        )
      })}
    </div>
  )
}

/**
 * The question's group, named by its label.
 *
 * @cssPart form:appointment
 */
export const AppointmentQuestion = ({ field }: { readonly field: ResolvedFormField }) => {
  const { appointment } = field
  if (appointment === undefined) return undefined
  const legend = `field-${field.name}-legend`
  return (
    <div
      className={FIELD_WRAPPER_CLASS}
      data-field-name={field.name}
      data-form-appointment=""
      role="group"
      aria-labelledby={legend}
      {...fieldWrapperAttributes(field)}
    >
      <span
        id={legend}
        className={FIELD_LABEL_CLASS}
      >
        <FieldLabelText field={field} />
        <RequiredMark required={field.required} />
      </span>
      <HelpText field={field} />
      <div
        data-island="booking-picker"
        data-island-props={JSON.stringify({
          mode: 'form',
          name: field.name,
          label: field.label,
          hostZone: appointment.hostZone,
          lang: appointment.lang,
          words: appointment.words,
          firstDate: appointment.slots[0]?.date,
          now: appointment.now,
          until: appointment.until,
          noneSoon: appointment.slots.length === 0 && !appointment.unavailable,
        })}
      >
        <DrawnSlots
          field={field}
          appointment={appointment}
        />
      </div>
    </div>
  )
}
