# Specialty Components

> The focused-use-case types: reorderable-list, language-switcher, file-upload, number-input and time-picker.

Each specialty component does one job: reorder a list, switch language, pick files, count a number, choose a time. `comments` and the design-console types have their own pages.

```yaml
components:
  - { type: language-switcher, props: { className: ml-auto } }
  - { type: number-input, min: 1, max: 99, step: 1, props: { name: quantity } }
  - { type: file-upload, accept: 'image/*', maxFiles: 5, dropZone: true, props: { name: photos } }
```

## `reorderable-list`

A list the reader reorders by dragging a row's handle, or with Space and the arrow keys. Reference: shadcn/ui Item, Button. The items go in `children`. `onReorder` must be a `toast` action, and its `duration` (in milliseconds) sets how long it shows.

<!-- sovrium:options type:reorderable-list depth=3 -->

## `language-switcher`

A menu that switches the page language. It offers the languages the app declares, never the `fallback` one. Reference: shadcn/ui Dropdown Menu, Button.

```yaml
- type: language-switcher
  props: { variant: toggle } # one link to the other language, for a two-language app
  classes: { parts: { link: 'h-8' } } # match the header's controls
```

The toggle reads the other language's code and label (`FR Français`). A script or stylesheet can read the fallback language from `data-fallback-language`.

## `file-upload`

A file picker, with an optional drop area. `accept` takes MIME types or extensions (`image/*,.pdf`), `maxFiles` caps the count, and `maxFileSize` is in bytes. `uploadAction` sends the files; `onSuccess` and `onError` handle the result.

```yaml
- type: file-upload
  accept: 'image/*'
  maxFiles: 1
  uploadAction: /api/buckets/system/files
  props: { label: '$t:upload.change' } # a $t: key, or literal text
  onSuccess: { type: toast, message: Photo saved, navigate: /photos?file=$response.filename }
```

`onSuccess` runs like a `fetch` button's: its toast, then `status`, `close` and `navigate`, which can quote the answer through `$response.<field>`. A failed file stays listed with Retry and Remove. In the `onError` message, `{file}` names the file that failed.

`dropZone: true` draws a drop area that names the accepted types and limits in plain words (`image/*` reads "images"). Rename the built-in texts with `sovrium.fileUpload.button`, `sovrium.fileUpload.noFile` and `sovrium.fileUpload.fileCount`.

Uploading to a bucket (`/api/buckets/<name>/files`) without `accept` or `maxFileSize` uses the bucket's own types and size cap. The bucket enforces them on the server; `accept` and `maxFileSize` only guide the picker.

Pointed at `/api/account/avatar`, the upload sets the signed-in visitor's profile picture (see **Profile Avatars**).

### A compact upload for toolbars

`compact: true` draws only the button, so it fits beside a search box. The outcome shows as a toast, and the accepted types and size cap read on one line after it (`PNG, JPEG, PDF · 10 MB each`).

```yaml
- type: file-upload
  compact: true
  uploadAction: /api/buckets/contracts/files
  props: { label: Upload }
  onSuccess: { type: toast, variant: success, message: Contract uploaded }
  onError: { type: toast, variant: error, message: "Couldn't upload {file}." } # carries a Retry
```

:::details When an upload is refused

- A file over `maxFileSize`, or of a type `accept` does not list, is rejected with an error before it is sent.
- `compact: true` with `dropZone: true` is refused at load. Choose one.
- Setting either `accept` or `maxFileSize` stops the control from reading the bucket's limits. State both, or neither.

:::

<!-- sovrium:options type:file-upload depth=2 -->

## `number-input`

A number field with minus and plus buttons. Reference: shadcn/ui Field, Input Group, Button. `min` and `max` bound typed and stepped values, and `step` sets the increment for the buttons and the arrow keys. Use it over an `input` with `inputType: number` for counted values.

<!-- sovrium:options type:number-input -->

## `time-picker`

A time field. Reference: shadcn/ui Field, Input Group.

```yaml
- type: time-picker
  timeFormat: 24h # or 12h, with AM/PM
  minTime: '08:00'
  maxTime: '18:00'
  minuteStep: 30 # 15 by default
```

<!-- sovrium:options type:time-picker -->

:::details `status-indicator` was withdrawn

- Use `badge` with `variant: status`. It takes the same `label`, `color` and `pulse`.

:::
