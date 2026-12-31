# Custom HTML Section

> **Feature Area**: Pages - Custom HTML Component
> **Schema**: `src/domain/models/app/pages/components/index.ts`
> **E2E Specs**: `specs/pages/interactivity/custom-html.spec.ts`

---

## Overview

Sovrium pages can include custom HTML components (`type: 'customHTML'`) that render developer-provided HTML content. HTML can be specified inline via the `content` property or loaded from an external `.html` file via `htmlSrc`. Custom HTML is rendered in a sandboxed context (no access to the parent page's JavaScript scope) but can reference theme CSS variables for consistent styling.

---

## US-PAGES-INTERACTIVITY-CUSTOM-HTML: Custom HTML Component

**As a** developer,
**I want to** embed inline HTML content or load external HTML files in a page section,
**so that** I can include custom markup, embedded widgets, or static content (managed inline or in separate `.html` files) without writing a full React component.

### Configuration

```yaml
pages:
  - name: about
    path: /about
    components:
      - type: customHTML
        content: |
          <div class="prose">
            <h2 style="color: var(--color-primary)">About Us</h2>
            <p>We build tools for digital sovereignty.</p>
            <img src="/images/team.jpg" alt="Our team" />
          </div>

  - name: legal
    path: /legal
    components:
      - type: customHTML
        htmlSrc: ./content/terms-of-service.html
```

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                                                                                                                     | Status |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-CUSTOM-HTML-001        | `type: 'customHTML'` is a valid component type in page components                                                                                                                                                                             | ✅     |
| APP-PAGES-CUSTOM-HTML-002        | `content` property accepts inline HTML as a string                                                                                                                                                                                            | ✅     |
| APP-PAGES-CUSTOM-HTML-003        | Inline HTML renders correctly within the page                                                                                                                                                                                                 | ✅     |
| APP-PAGES-CUSTOM-HTML-004        | HTML is rendered in a sandboxed context (no parent page JS access)                                                                                                                                                                            | ✅     |
| APP-PAGES-CUSTOM-HTML-005        | HTML can reference theme CSS variables (e.g., `var(--color-primary)`)                                                                                                                                                                         | ✅     |
| APP-PAGES-CUSTOM-HTML-006        | `htmlSrc` loads HTML content from an external file path                                                                                                                                                                                       | ✅     |
| APP-PAGES-CUSTOM-HTML-007        | File path is relative to the project root                                                                                                                                                                                                     | ✅     |
| APP-PAGES-CUSTOM-HTML-008        | Invalid `htmlSrc` path renders a clear error message instead of crashing                                                                                                                                                                      | ✅     |
| APP-PAGES-CUSTOM-HTML-009        | `htmlSrc` and `content` are mutually exclusive (htmlSrc takes precedence)                                                                                                                                                                     | ✅     |
| APP-PAGES-CUSTOM-HTML-010        | External HTML file supports theme CSS variables the same as inline content                                                                                                                                                                    | ✅     |
| APP-PAGES-CUSTOM-HTML-REGRESSION | Developer can complete full custom HTML workflow                                                                                                                                                                                              | ✅     |
| APP-PAGES-CUSTOM-HTML-011        | A table keeps its `caption` and the `scope`, `colspan`, `rowspan`, `headers` and `abbr` of its cells, which carry structure for assistive technology; scripts and event handlers are still removed                                            | ✅     |
| APP-PAGES-CUSTOM-HTML-012        | An `htmlSrc` that is absolute (a leading `/`, a drive letter, `~`, a backslash) or holds a `..` segment is refused when the config loads, naming the value and what to write; a leading `./` is accepted                                      | ✅     |
| APP-PAGES-CUSTOM-HTML-013        | A relative `htmlSrc` is read from the folder that holds the config, wherever the server was started                                                                                                                                           | ✅     |
| APP-PAGES-CUSTOM-HTML-014        | An `htmlSrc` file whose real location, links followed, is outside the project folder shows the same notice as a file that does not exist; a link to a file of the project is followed                                                         | ✅     |
| APP-PAGES-CUSTOM-HTML-015        | An `htmlSrc` filled from the page address (`widgets/$param.widget.html`) is read only when the filled path keeps to the rule of an `htmlSrc` written in the config; any other address shows the notice of a missing file                      | ✅     |
| APP-PAGES-CUSTOM-HTML-016        | An `htmlSrc` below a name starting with a dot, at any depth and in any letter case, or in the data directory, links followed, shows the notice of a missing file; a file of an ordinary folder draws                                          | ✅     |
| APP-PAGES-CUSTOM-HTML-017        | An `htmlSrc` filled by the page address, its query or a record of a list draws a file whose real name ends in `.html` or `.htm`; any other shows the notice of a missing file, a link included, while a path written in full keeps any ending | ✅     |

### Where the file is read from (`-012` … `-017`)

One folder answers for every file a page reads by path: the folder that holds the config, for `htmlSrc` as for `markdown.file`, `source.file` and `contentDir.directory` ([DEC-2005](../../../decisions.md)). The path is written from it and stays in it. The rule is read twice: on the value written in the config, when it loads, and on the value the page asks for, since a `$param` in `htmlSrc` is filled from the address after the config was accepted.

Not every file of that folder is content. A name starting with a dot and the data directory hold what the app runs with, so a page draws a file there as one that does not exist (`-016`). A path filled by a value can name any file of its folder, so it reaches HTML files only (`-017`); a path written in full is the author's own choice and keeps any ending.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/index.ts` -> `ComponentSchema.content` and `ComponentSchema.htmlSrc`

---

## Coverage Summary

| User Story                         | Title                 | Spec Count | Status |
| ---------------------------------- | --------------------- | ---------- | ------ |
| US-PAGES-INTERACTIVITY-CUSTOM-HTML | Custom HTML Component | 17         | `[x]`  |
| **Total**                          |                       | **17**     |        |
