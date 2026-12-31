/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  computeFormFieldLabelClasses,
  computeFormHelpTextClasses,
} from '@/presentation/design/form-layout-classes'
import {
  computeAttachmentRemoveButtonClasses,
  computeAttachmentTileClasses,
  computeAttachmentTileFileIconClasses,
  computeAttachmentTileFilenameClasses,
  computeAttachmentTileImageClasses,
} from '../../../design/field-affordances-default-classes'
import { labelOf, type FieldDef } from './field-def'
import { FieldLabelText } from './field-label'
import { useFileField, type FileFieldProps } from './use-file-field'
import type { UploadedFile, StoredFile, Words } from './file-field-values'

interface FilePreviewProps {
  readonly file: UploadedFile
  readonly onRemove: () => void
  readonly strings: Words
}

/** Render a single uploaded file: thumbnail for images, filename for others. */
function FilePreview({ file, onRemove, strings }: FilePreviewProps) {
  const isImage = file.mimeType.startsWith('image/')
  return (
    <div
      data-file-name={file.name}
      className={computeAttachmentTileClasses()}
    >
      {isImage ? (
        <img
          src={file.url}
          alt={file.name}
          data-preview="true"
          width={64}
          height={64}
          className={computeAttachmentTileImageClasses()}
        />
      ) : (
        <span
          aria-hidden="true"
          className={computeAttachmentTileFileIconClasses()}
        >
          📄
        </span>
      )}
      <span className={computeAttachmentTileFilenameClasses()}>{file.name}</span>
      <button
        type="button"
        onClick={onRemove}
        aria-label={(strings?.['fileUpload.removeNamed'] ?? 'Remove {name}')
          .split('{name}')
          .join(file.name)}
        className={computeAttachmentRemoveButtonClasses()}
      >
        ×
      </button>
    </div>
  )
}

interface FileUploadProgressProps {
  readonly field: FieldDef
  readonly uploading: boolean
  readonly strings: Words
}

/**
 * Upload progress indicator: in-flight or completed state. Named by its field's
 * label and valued in words: a `progressbar` takes no name from its content.
 */
function FileUploadProgress({ field, uploading, strings }: FileUploadProgressProps) {
  const words = uploading
    ? (strings?.['form.uploading'] ?? 'Uploading…')
    : (strings?.['form.uploadComplete'] ?? 'Upload complete')
  return (
    <div
      role="progressbar"
      data-testid="upload-progress"
      className={computeFormHelpTextClasses()}
      aria-label={labelOf(field)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={uploading ? 50 : 100}
      aria-valuetext={words}
    >
      {words}
    </div>
  )
}

interface FilePreviewListProps {
  readonly files: readonly StoredFile[]
  readonly onRemove: (index: number) => void
  readonly strings: Words
}

/** Render the list of selected/uploaded files with per-file remove controls. */
function FilePreviewList({ files, onRemove, strings }: FilePreviewListProps) {
  return (
    <ul data-file-list>
      {files.map((file, index) => (
        <li key={`${file.key}-${index}`}>
          <FilePreview
            file={file.meta}
            onRemove={() => onRemove(index)}
            strings={strings}
          />
        </li>
      ))}
    </ul>
  )
}

interface FileInputProps {
  readonly field: FieldDef
  readonly multiple: boolean
  readonly inputKey: number
  readonly onChange: (e: React.ChangeEvent<HTMLInputElement>) => void
}

/** Native `<input type="file">` with the field's required / disabled attrs. */
function FileInput({ field, multiple, inputKey, onChange }: FileInputProps) {
  return (
    <input
      key={inputKey}
      id={`file-${field.name}`}
      type="file"
      data-component-type="file-upload"
      name={field.name}
      multiple={multiple}
      onChange={onChange}
      {...(field.required && { 'data-required': 'true' })}
      {...(field.disabled && { disabled: true })}
    />
  )
}

interface FileFieldBodyProps {
  readonly field: FieldDef
  readonly fileInput: React.ReactElement
  readonly uploading: boolean
  readonly error: string | undefined
  readonly files: readonly StoredFile[]
  readonly onRemove: (index: number) => void
  readonly strings: Words
}

/** Presentational body: label, input, progress, error, previews. */
function FileFieldBody({
  field,
  fileInput,
  uploading,
  error,
  files,
  onRemove,
  strings,
}: FileFieldBodyProps) {
  return (
    <div>
      <label
        htmlFor={`file-${field.name}`}
        className={computeFormFieldLabelClasses()}
      >
        <FieldLabelText field={field} />
      </label>
      {fileInput}
      {(uploading || files.length > 0) && (
        <FileUploadProgress
          field={field}
          uploading={uploading}
          strings={strings}
        />
      )}
      {error !== undefined && <span role="alert">{error}</span>}
      {files.length > 0 && (
        <FilePreviewList
          files={files}
          onRemove={onRemove}
          strings={strings}
        />
      )}
    </div>
  )
}

/**
 * File-upload field for `single-attachment` / `multiple-attachments` columns.
 *
 * - Validates MIME type, size, and (multi) file count on selection.
 * - Uploads valid files to the bucket declared on the bound column (falling
 *   back to the built-in `system` bucket) and shows an upload progress
 *   indicator while the request is in flight.
 * - Renders a thumbnail preview for images, a filename chip for others, with
 *   a per-file Remove button.
 * - Writes canonical `{ url, name, size, mimeType }` JSON metadata into the
 *   form value so the record API persists the file reference.
 */
export function FileField(props: FileFieldProps) {
  const { field, multiple } = props
  const { files, error, uploading, inputKey, handleChange, removeAt } = useFileField(props)

  const fileInput = (
    <FileInput
      field={field}
      multiple={multiple}
      inputKey={inputKey}
      onChange={(e) => void handleChange(e)}
    />
  )

  return (
    <FileFieldBody
      field={field}
      fileInput={fileInput}
      uploading={uploading}
      error={error}
      files={files}
      onRemove={removeAt}
      strings={props.strings}
    />
  )
}
