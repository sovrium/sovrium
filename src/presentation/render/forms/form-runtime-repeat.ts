/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { FORM_REPEAT_GROUP_MARK } from '@/presentation/design/runtime-ready-marks'

/**
 * Inline JS source for a form's repeating groups (`kind: repeat`),
 * concatenated into the form runtime's IIFE, whose `form` local it reuses; run
 * once per form as it is bound.
 *
 * The add button draws the group's template row in place, numbered after the
 * last row, moves the focus to its first question and says « Attendee 3
 * added » in the group's polite status; past `maxRows` it is hidden. A remove
 * button takes its row away, renumbers the rows after it (their names, their
 * controls' names and ids, their buttons) so a page always posts rows 0 to
 * n - 1, announces the row gone and moves the focus to the add button. Rows
 * at `minRows` keep no remove button. Without this script both buttons post
 * the page back instead, which the server draws again. A group on a later
 * step of a multi-step form is bound as its step is drawn
 * (`bindRepeatGroups()`, which the multi-step runtime calls).
 *
 * `repeatRefusal(input, message)` words a refusal of one row's question as the
 * server does (« Attendees, row 2: … »), unless the message already says so.
 */
export const FORM_RUNTIME_REPEAT_SCRIPT = `
  function repeatRefusal(input, message) {
    var row = input.closest('[data-repeat-row]'), group = row && row.closest('[data-repeat-group]')
    if (!group) return message
    var head = (group.getAttribute('data-repeat-refusal') || '{group}, row {row}: {message}')
      .split('{group}').join(group.getAttribute('data-repeat-label') || '')
      .split('{row}').join(row.getAttribute('data-repeat-row') || '')
    var lead = head.split('{message}')[0]
    return message.indexOf(lead) === 0 ? message : head.split('{message}').join(message)
  }
  // Each group is bound once, as it arrives: a later step of a multi-step form
  // brings its group after the page has loaded (\`replaceActiveStep\` calls this).
  function bindRepeatGroups() {
    form.querySelectorAll('[data-repeat-group]').forEach(function (group) {
      if (group.hasAttribute('${FORM_REPEAT_GROUP_MARK}')) return
      group.setAttribute('${FORM_REPEAT_GROUP_MARK}', '')
      var name = group.getAttribute('data-repeat-group')
      var list = group.querySelector('[data-repeat-rows]')
      var template = group.querySelector('template[data-repeat-template]')
      var add = group.querySelector('[data-repeat-add]')
      var status = group.querySelector('[data-repeat-status]')
      var min = Number(group.getAttribute('data-repeat-min')) || 0
      var max = Number(group.getAttribute('data-repeat-max')) || 10
      function said(attr, row) {
        return (group.getAttribute(attr) || '{row}').split('{row}').join(row)
      }
      function rows() {
        return list.querySelectorAll(':scope > [data-repeat-row]')
      }
      function rename(row, from, to) {
        var was = name + '.' + from + '.', now = name + '.' + to + '.'
        row.querySelectorAll('[name], [id], [for], [aria-labelledby], [aria-describedby]').forEach(function (el) {
          ['name', 'id', 'for', 'aria-labelledby', 'aria-describedby'].forEach(function (attr) {
            var value = el.getAttribute(attr)
            if (value && value.indexOf(was) >= 0) el.setAttribute(attr, value.split(was).join(now))
          })
        })
      }
      function renumber() {
        var all = rows()
        for (var i = 0; i < all.length; i++) {
          var row = all[i], from = Number(row.getAttribute('data-repeat-row')) - 1
          var rowName = said('data-repeat-row-name', String(i + 1))
          if (from !== i) rename(row, String(from), String(i))
          row.setAttribute('data-repeat-row', String(i + 1))
          var legend = row.querySelector('legend')
          if (legend) legend.textContent = rowName
          var remove = row.querySelector('[data-repeat-remove]')
          if (remove) {
            remove.textContent = said('data-repeat-remove-name', rowName)
            remove.value = name + '.' + i
            remove.hidden = all.length <= min
          }
        }
        if (add) add.hidden = all.length >= max
      }
      group.addEventListener('click', function (event) {
        var button = event.target.closest && event.target.closest('[data-repeat-add], [data-repeat-remove]')
        if (!button || !group.contains(button)) return
        event.preventDefault()
        if (button.hasAttribute('data-repeat-add')) {
          var count = rows().length
          if (count >= max || !template) return
          var holder = document.createElement('div')
          holder.innerHTML = template.innerHTML
            .split('__index__').join(String(count))
            .split('__number__').join(String(count + 1))
          var row = holder.firstElementChild
          list.appendChild(row)
          renumber()
          var first = row.querySelector('input:not([type="hidden"]), select, textarea')
          if (first) first.focus()
          if (status) status.textContent = said('data-repeat-added', said('data-repeat-row-name', String(count + 1)))
          return
        }
        var gone = button.closest('[data-repeat-row]')
        var goneName = gone ? (gone.querySelector('legend') || {}).textContent || '' : ''
        if (gone) gone.parentNode.removeChild(gone)
        renumber()
        if (status) status.textContent = said('data-repeat-removed', goneName)
        if (add && !add.hidden) add.focus()
      })
    })
  }
  bindRepeatGroups()
`
