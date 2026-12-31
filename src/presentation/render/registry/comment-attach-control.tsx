/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { formatByteCount } from '@/domain/kernel/format/byte-format'
import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import { resolveGlobalMaxFileSize } from '@/domain/models/process-env/storage/storage-file-size'
import { InlineScript } from '@/presentation/design/inline-script'
import { pageLocaleOf } from '@/presentation/render/i18n/page-locale'
import { renderEnv } from '@/presentation/render/page/render-env'
import type { Languages } from '@/domain/models/app/languages'
import type { ReactElement } from 'react'

/**
 * The comment box's « Attach files » input, drawn by the server after the
 * formatting toolbar for a signed-in reader who may write, so it is in the
 * page from the first paint. It sits OUTSIDE the thread's island host, whose
 * mount replaces what the server drew inside it; the thread's post reads the
 * files chosen here (`islands/comments/comment-thread-api.ts`) by the thread it
 * names (`data-comment-attach`, `<table>/<record>`).
 *
 * The script below lists the chosen files and judges each against the
 * instance's size cap before anything is sent: a file over it is taken out of
 * the input and named in an alert with the limit, so the post never carries
 * it. Files chosen before the script ran are judged when it does. Trusted by
 * construction: a constant, with no interpolation; the words and the cap come
 * from the control's attributes, and a file's name is written as text.
 */
const ATTACH_RUNTIME = `(function(){var a=document.currentScript&&document.currentScript.previousElementSibling;if(!a)return;var i=a.querySelector('input'),l=a.querySelector('ul'),m=Number(a.dataset.maxSize);function j(){if(!i||!l)return;l.textContent='';var d=new DataTransfer(),f=i.files||[],k,x,e;for(k=0;k<f.length;k++){x=f[k];e=document.createElement('li');if(m>0&&x.size>m){e.setAttribute('role','alert');e.textContent=(a.dataset.tooLarge||'').replace('{name}',function(){return x.name}).replace('{limit}',function(){return a.dataset.limit||''})}else{d.items.add(x);e.textContent=x.name}l.appendChild(e)}if(d.files.length!==f.length)i.files=d.files}if(i){i.addEventListener('change',j);if(i.files&&i.files.length)j()}})()`

/** What the control says, in the page language. */
export interface CommentAttachWords {
  readonly label: string
  /** A file over the cap: `{name}` and `{limit}` are filled in the browser. */
  readonly tooLarge: string
}

/** The server-drawn file input of a thread's comment box, and the script that judges its files. */
function CommentAttachControl({
  thread,
  words,
  maxSize,
  limit,
}: {
  /** The thread the files are posted to, `<table>/<record>`. */
  readonly thread: string
  readonly words: CommentAttachWords
  /** The instance's size cap in bytes, when it has one. */
  readonly maxSize: number | undefined
  /** The cap as the page language writes it (`1 KB`). */
  readonly limit: string
}): ReactElement {
  return (
    <>
      <div
        data-comment-attach={thread}
        data-max-size={maxSize === undefined ? undefined : String(maxSize)}
        data-limit={limit}
        data-too-large={words.tooLarge}
        className="flex flex-col gap-1 text-sm"
      >
        <label className="flex flex-col gap-1">
          {words.label}
          <input
            type="file"
            name="files"
            multiple
          />
        </label>
        <ul
          aria-live="polite"
          className="text-xs"
        />
      </div>
      <InlineScript source={ATTACH_RUNTIME} />
    </>
  )
}

/**
 * The control of a thread for a signed-in reader who writes in it (a guest
 * attaches nothing), held to the size cap of the server drawing it
 * (`STORAGE_MAX_FILE_SIZE`), in the page language.
 */
export function ThreadAttachControl({
  session,
  table,
  recordId,
  currentLang,
  languages,
}: {
  /** The page's reader: the control is hers only when she is signed in. */
  readonly session: { readonly userId?: string } | undefined
  readonly table: string | undefined
  readonly recordId: string | undefined
  readonly currentLang: string | undefined
  readonly languages: Languages | undefined
}): ReactElement | undefined {
  const userId = session?.userId
  if (userId === undefined || table === undefined || recordId === undefined) return undefined
  const maxSize = resolveGlobalMaxFileSize(renderEnv())
  const locale = pageLocaleOf(currentLang, languages)
  return (
    <CommentAttachControl
      thread={`${table}/${recordId}`}
      words={{
        label: resolveInterpreterString('comments.attachFiles', currentLang, languages),
        tooLarge: resolveInterpreterString('comments.fileTooLarge', currentLang, languages),
      }}
      maxSize={maxSize}
      limit={maxSize === undefined ? '' : formatByteCount(maxSize, locale)}
    />
  )
}
