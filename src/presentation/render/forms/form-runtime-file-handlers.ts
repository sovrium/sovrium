/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { acceptEntryAdmits } from '@/domain/models/app/forms/form-file-upload-validation'
import { FORM_FILE_INPUT_MARK } from '@/presentation/design/runtime-ready-marks'

/**
 * [internal ref] (file-uploads): inline JS source for the file-input portion of
 * the standalone form runtime. Sliced out of `form-runtime.tsx` so the
 * runtime file stays under the project's max-lines cap; concatenated
 * verbatim into the IIFE source string at module load time.
 *
 * The fragment assumes the surrounding IIFE provides:
 *   - `form` (HTMLFormElement)
 *   - `removeIfPresent` (DOM helper)
 *   - `showFieldError` (inline-error helper)
 *   - `S` (page-language strings: `form.fileTooLarge`, `form.fileTypeNotAccepted`)
 *
 * It also relies on `labelOf` / `fieldErrorMessage` (field-errors fragment).
 *
 * The fragment exports these locals:
 *   - `fileStash` (per-field selected-file array, keyed on input name)
 *   - `invalidMessageOf(input)` (the validation verdict both the whole-form and
 *     the one-question validators use: an attachment field is judged on its
 *     stash, so a recorded, dropped or picked file satisfies `required` and
 *     removing the last one fails it again)
 *   - `bindFileInputs()` (binds the inputs not yet bound; the multi-step
 *     runtime calls it as each step arrives) and `hasFileInputs()` (the
 *     submit interceptor)
 *
 * Both branches (`bindFileInput`, `buildMultipartBody` etc.) read these
 * via closure capture once the fragment runs.
 */
export const FORM_RUNTIME_FILE_HANDLERS_SCRIPT = `
  // ---- File-input handling ---------------------------------------------------
  // Per-field stash of File objects the user has accepted (passed accept /
  // maxFileSize / maxFiles validation). Native <input type="file"> would
  // reset its own .files on every selection, so we track ours separately
  // and re-render chips off this stash. Submission uses the stash, not the
  // input's .files property, so users can remove files mid-flow.
  var fileStash = {}
  function getFileInputs() {
    return form.querySelectorAll('input[type="file"][data-form-file-input]')
  }
  // The server's own rule (acceptEntryAdmits, form-file-upload-validation.ts), so a
  // file the submit would refuse (an SVG on an image/* field) is refused here.
  // Bound to a var so the call below keeps working when a minifier renames the
  // function's own declared name.
  var acceptEntryAdmits = ${String(acceptEntryAdmits)}
  function fileMatchesAccept(file, accept) {
    if (!accept) return true
    var fileName = file.name || ''
    var fileType = (file.type || '').toLowerCase()
    return accept.split(',').some(function (s) {
      var entry = s.trim().toLowerCase()
      return entry !== '' && acceptEntryAdmits(entry, fileType, fileName)
    })
  }
  function formatBytesShort(bytes) {
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
    if (bytes >= 1024) return (bytes / 1024).toFixed(0) + ' KB'
    return bytes + ' B'
  }
  function clearFieldFileError(input) {
    var wrapper = input.closest('.form-field')
    if (!wrapper) return
    removeIfPresent(wrapper.querySelector('[data-field-error]'))
  }
  // The status line beside a picker button: "No file chosen", the one file's
  // name, or the count of several (form.fileCount).
  function renderFileStatus(name) {
    var status = form.querySelector('[data-form-file-status="' + name + '"]')
    if (!status) return
    var files = fileStash[name] || []
    status.textContent =
      files.length === 0
        ? status.getAttribute('data-empty-text') || ''
        : files.length === 1
          ? files[0].name
          : (S['form.fileCount'] || '{count} files').split('{count}').join(String(files.length))
  }
  function renderFileChips(input) {
    var name = input.getAttribute('data-form-file-input')
    renderFileStatus(name)
    var host = form.querySelector('[data-form-file-chips="' + name + '"]')
    if (!host) return
    while (host.firstChild) host.removeChild(host.firstChild)
    var files = fileStash[name] || []
    files.forEach(function (file) {
      var chip = document.createElement('div')
      chip.setAttribute('data-testid', 'file-chip-' + file.name)
      chip.setAttribute('data-form-file-chip', file.name)
      chip.className = 'form-file-chip'
      var label = document.createElement('span')
      label.textContent = file.name + ' (' + formatBytesShort(file.size) + ')'
      chip.appendChild(label)
      if (file.type && file.type.indexOf('image/') === 0) {
        var preview = document.createElement('img')
        preview.alt = name + ' preview'
        preview.setAttribute('data-testid', 'preview-' + name)
        preview.className = 'form-file-preview'
        try {
          preview.src = URL.createObjectURL(file)
        } catch (_e) {
          preview.src = ''
        }
        chip.appendChild(preview)
      }
      var btn = document.createElement('button')
      btn.type = 'button'
      btn.setAttribute('data-testid', 'remove-file-' + file.name)
      btn.setAttribute('data-form-file-remove', file.name)
      btn.setAttribute('aria-label', 'Remove ' + file.name)
      btn.tabIndex = 0
      btn.textContent = 'x'
      btn.addEventListener('click', function () {
        fileStash[name] = (fileStash[name] || []).filter(function (f) {
          return f.name !== file.name
        })
        renderFileChips(input)
      })
      btn.addEventListener('keydown', function (ev) {
        if (ev.key === 'Enter' || ev.key === ' ') {
          ev.preventDefault()
          btn.click()
        }
      })
      chip.appendChild(btn)
      host.appendChild(chip)
    })
  }
  function processSelectedFiles(input, fileList) {
    var name = input.getAttribute('data-form-file-input')
    if (!name) return
    var multiple = input.hasAttribute('multiple')
    var maxFileSize = parseInt(input.getAttribute('data-max-file-size') || '0', 10) || 0
    var maxFiles = parseInt(input.getAttribute('data-max-files') || '0', 10) || 0
    var accept = input.getAttribute('accept') || ''
    var arr = []
    for (var i = 0; i < fileList.length; i++) arr.push(fileList[i])
    clearFieldFileError(input)
    var oversize = arr.find(function (f) {
      return maxFileSize > 0 && f.size > maxFileSize
    })
    if (oversize) {
      showFieldError(
        input,
        (S['form.fileTooLarge'] || 'File size {size} exceeds maximum of {max}')
          .split('{size}').join(formatBytesShort(oversize.size))
          .split('{max}').join(formatBytesShort(maxFileSize))
      )
      return
    }
    var rejected = arr.find(function (f) {
      return !fileMatchesAccept(f, accept)
    })
    if (rejected) {
      showFieldError(
        input,
        (S['form.fileTypeNotAccepted'] || 'File type not accepted: {type}')
          .split('{type}').join(rejected.type || rejected.name)
      )
      return
    }
    var existing = fileStash[name] || []
    var combined = multiple ? existing.concat(arr) : arr
    if (multiple && maxFiles > 0 && combined.length > maxFiles) {
      showFieldError(input, 'You can upload a maximum of ' + maxFiles + ' files')
      fileStash[name] = combined.slice(0, maxFiles)
      renderFileChips(input)
      return
    }
    fileStash[name] = multiple ? combined : combined.slice(0, 1)
    renderFileChips(input)
  }
  function bindFileInput(input) {
    input.addEventListener('change', function () {
      processSelectedFiles(input, input.files || [])
    })
    var name = input.getAttribute('data-form-file-input')
    if (!name) return
    renderFileStatus(name)
    var dropzone = form.querySelector('[data-form-dropzone="' + name + '"]')
    if (!dropzone) return
    // A zone drawn as the input's <label> opens the chooser by itself.
    if (dropzone.tagName !== 'LABEL') {
      dropzone.addEventListener('click', function () {
        input.click()
      })
    }
    dropzone.addEventListener('dragover', function (ev) {
      ev.preventDefault()
      dropzone.setAttribute('data-drag-over', 'true')
    })
    dropzone.addEventListener('dragleave', function () {
      dropzone.removeAttribute('data-drag-over')
    })
    dropzone.addEventListener('drop', function (ev) {
      ev.preventDefault()
      dropzone.removeAttribute('data-drag-over')
      if (ev.dataTransfer && ev.dataTransfer.files) {
        processSelectedFiles(input, ev.dataTransfer.files)
      }
    })
  }
  // Why a named input is refused, or null when it passes. An attachment
  // field's files live in fileStash — a recording or a drop never reaches the
  // native input, and a removed chip leaves the native input's own list
  // stale — so its required check reads the stash, never checkValidity().
  function invalidMessageOf(input) {
    var stashName = input.type === 'file' ? input.getAttribute('data-form-file-input') : null
    if (stashName) {
      return input.required && (fileStash[stashName] || []).length === 0
        ? requiredMessage()
        : null
    }
    return input.checkValidity() ? null : fieldErrorMessage(input)
  }
  // Each input is bound once, as it arrives: a later step of a multi-step form
  // brings its file question after the page has loaded. The last input seen per
  // field is kept, because a multi-step form leaves the step holding a file
  // before it is sent, and that file still goes with the submission.
  var fileFields = {}
  function bindFileInputs() {
    getFileInputs().forEach(function (input) {
      var name = input.getAttribute('data-form-file-input')
      if (name) fileFields[name] = input
      if (input.hasAttribute('${FORM_FILE_INPUT_MARK}')) return
      input.setAttribute('${FORM_FILE_INPUT_MARK}', '')
      bindFileInput(input)
    })
  }
  bindFileInputs()
  function hasFileInputs() {
    return Object.keys(fileFields).length > 0
  }

  function buildMultipartBody() {
    var body = new FormData()
    var inputs = namedInputs()
    inputs.forEach(function (input) {
      if (input.type === 'file' || input.disabled) return
      if (input.type === 'checkbox') {
        if (input.checked) body.append(input.name, input.value || 'on')
        return
      }
      if (input.type === 'radio') {
        if (input.checked) body.append(input.name, input.value || '')
        return
      }
      body.append(input.name, input.value || '')
    })
    Object.keys(fileFields).forEach(function (name) {
      var input = fileFields[name]
      if (input.disabled) return
      var stash = fileStash[name] || []
      var multiple = input.hasAttribute('multiple')
      if (multiple) {
        stash.forEach(function (file, idx) {
          body.append(name + '[' + idx + ']', file, file.name)
        })
      } else if (stash[0]) {
        body.append(name, stash[0], stash[0].name)
      }
    })
    return body
  }
`
