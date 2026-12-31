# Design System — `attachment`

> **Feature Area**: Design System — the content primitive that shows one file as a chip
> **Schema**: `src/domain/models/app/pages/components/component-types/content/attachment.ts`
> **E2E Spec**: `specs/design-system/component-types/content/attachment.spec.ts`
> **Decision**: [ADR-045](../../../../../architecture/decisions/045-shadcn-as-the-design-system.md) — shadcn/ui is the design system

Reference: shadcn/ui Attachment

---

## Overview

A file in a thread, on a record or under a changelog entry is read the same way everywhere: its kind at a glance, its name, its size, and a way to open it. `attachment` is that chip as a type, for any page that shows a file beside a message or a record.

It is one of four conversation primitives offered as standalone types (`attachment`, `marker`, `message`, `message-scroller`); `ai-chat` is composed from them. None of them needs an agent: a support thread bound to a table, `comments` and a changelog feed use them too, which is why `attachment` lives in the content category rather than under `ai`.

---

## US-DESIGN-SYSTEM-COMPONENT-TYPES-CONTENT-ATTACHMENT: one file, shown as a chip

**As a** schema author,
**I want to** show a file as a chip carrying its icon or thumbnail, its name, its size and a way to open it,
**so that** a reader recognises the file and can open it from wherever it appears, without a hand-built link.

### The icon follows the file, the name is always text

`name` is required and is printed as text, whatever the media: a thumbnail without its name is a picture a screen reader cannot tell apart from the next one. With `media: icon` (the default) the icon is derived from the extension of `name` unless `icon` names one; with `media: image` the chip draws `src` as a thumbnail, so `src` is required for it and a thumbnail with nothing to draw is refused at validation (`-004`). The thumbnail is decorative beside the printed name, so it carries an empty `alt` and the name is not announced twice (`-003`).

### Opening it is a link, and only a finished file opens

`href` makes the chip a link whose accessible name is the file's name (`-002`). `state` records where the file is in its life — `idle`, `uploading`, `processing`, `error`, `done` (the default) — and reaches the DOM as `data-state`, shadcn's state attribute. A file that is not `done` is not openable, so its chip offers no link even when `href` is declared (`-005`): the state outside an island is a static drawing, and a link to a file still uploading is a link to nothing.

### Orientation is the only layout key

`orientation: horizontal` (the default) sets the media beside the name; `vertical` stacks it above, the shape of a file in a gallery strip (`-006`). A group of attachments is a `flex` of them, not a key.

### Configuration

A fragment of a page's `components`:

```yaml
- type: attachment
  name: signed-contract-2026.pdf
  description: PDF, 2.4 MB
  href: /files/contracts/signed-contract-2026.pdf
- type: attachment
  name: site-visit-photo.avif
  description: Image, 860 KB
  media: image
  src: /files/visits/site-visit-photo.avif
  orientation: vertical
- type: attachment
  name: quarterly-report.xlsx
  description: Uploading…
  state: uploading
```

### Acceptance Criteria

| Spec ID                                           | Criterion                                                                                                                   | Status |
| ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-001        | A file chip prints its name and its description, beside an icon hidden from assistive technology                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-002        | `href` makes the chip a link whose accessible name is the file's name                                                       | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-003        | `media: image` draws `src` as a decorative thumbnail, and the name is still printed as text                                 | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-004        | An image attachment with no `src` is refused at validation, and the message names the key `src`                             | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-005        | `state` reaches the chip as `data-state`, and a file that is not `done` offers no link even when `href` is declared         | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-006        | `orientation: vertical` stacks the media above the name, where the default sets it beside the name                          | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-ATTACHMENT-REGRESSION | An author lists a signed contract, a site photo and an upload in progress, and a reader opens only the files that are ready | ✅     |

### Implementation Notes

- **The icon is decorative.** The criteria read it as an `svg` with `aria-hidden="true"`; the file's kind reaches a screen reader through `description`, which an author writes.
- **No upload here.** `state` is a drawing of a state, not a progress feed: a live upload is the file field's island.

### Implementation References

- **Related**: [`kbd`](./kbd.md) (the other content primitive drawn as a small box), the `message` story in [`../display/message.md`](../display/message.md)
