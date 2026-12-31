# Lists and Underline in a Form's Text

> **Feature Area**: Forms - Display
> **Schema**: none new: the texts are `src/domain/models/app/forms/form.ts` (`description`), `steps.ts` (a step's `description`), `form-field-props.ts` (`helpText`) and `display.ts` (`welcome.description`)
> **Decision**: DEC-1525.

---

## US-FORMS-TEXT-FORMATTING: Lists and Underline in a Form's Guidance

**As a** developer,
**I want to** write bulleted and numbered lists and underlined words in a form's description, a step's description, a help text and the welcome,
**so that** a form's instructions read as instructions (what to bring, the three steps of the process) rather than one paragraph.

### Behaviour

```yaml
forms:
  - id: 1
    name: visa-appointment
    title: Book a visa appointment
    description: |
      Bring these to your appointment:
      - your **passport**
      - two photos
      - the [fee receipt](/fees)

      Then:
      1. arrive ++fifteen minutes early++
      2. wait for your number
```

- **Lists**: a line starting with `- ` or `* ` is a bulleted item, a line starting with a number and `. ` a numbered one (`start` kept when the first number is not 1). A blank line or another kind of line ends the list; there is no nested list. An item takes bold, italic, links, code and underline.
- **Underline**: `++text++` on one line is underlined; an unclosed `++` stays as written.
- **Escapes**: `\-`, `\*`, `1\.` and `\+\+` keep the characters.
- **Where**: a form's `description`, a step's `description`, a section's `description` (DEC-1525 A1), a question's `helpText`, the welcome's `description`. Labels, option labels, titles, messages and mails stay as they are.
- **A link is not told apart by colour alone**: a link in these texts is medium weight, underlined 4 pixels below the text (shadcn's typography link); an underlined phrase keeps the weight of the text around it, underlined at the browser's default offset.
- **Answers stay text**: an answer recalled with `{{field}}` is shown as typed, never formatted.
- **The page's description for search engines** keeps the text without markup.
- **Accessibility**: real lists, read as lists; a help text holding a list is still the field's description.

### Acceptance Criteria

| Spec ID                   | Criterion                                                                                                                                                                                                                           | Status |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-FORMS-TEXT-001        | A form's description draws a bulleted list of three items, one holding bold and one a link, a numbered list starting at its first number, and an underlined phrase, while the page's meta description holds the text without markup | ✅     |
| APP-FORMS-TEXT-002        | A help text holding a list is drawn as a list and is still the field's accessible description, and a step's description and the welcome's description draw their lists too                                                          | ✅     |
| APP-FORMS-TEXT-003        | `\-` and `\+\+` keep their characters, and an answer recalled into a help text that holds `++loud++` or starts with `- ` is shown as typed, creating no element                                                                     | ✅     |
| APP-FORMS-TEXT-004        | A description written as a `$t:` key draws its list in the page's language, and without JavaScript the lists and the underline are the same                                                                                         | ✅     |
| APP-FORMS-TEXT-005        | A section's description draws a bulleted list whose items show their bullet markers, and a numbered list whose items show their numbers                                                                                             | ✅     |
| APP-FORMS-TEXT-006        | A link in a form's description is told apart from an underlined phrase without colour: the link is heavier and underlined further below the text than the phrase                                                                    | ✅     |
| APP-FORMS-TEXT-REGRESSION | A visitor reads a form's instructions as lists, in two languages                                                                                                                                                                    | ✅     |

### Inspiration

Google Forms formats a title or a description with bold, italic, underline, links and bulleted or numbered lists.

### Out of Scope

- Headings, quotes and nested lists in a form's text.
- Colours of text.

### Implementation References

- **Renderer**: `src/presentation/render/markdown/inline-markdown.ts` (`renderInlineMarkdown`, the subset form texts take), `src/infrastructure/markdown/markdown-it-renderer.ts` (`renderMarkdownInlineToHtml`)
- **Where it is read**: `src/presentation/render/forms/form-body.tsx`, `form-renderer-multi-step.tsx`, `form-field-resolver.ts`, `form-welcome.tsx`, `form-renderer-one-question.tsx`, `form-answer-recall.tsx` (a recalled answer kept as text)
- **Sanitizer**: `src/domain/kernel/sanitize/html-sanitization.ts` (`sanitizeRichTextHTML`, which must keep `ul`, `ol`, `li` and `u`)
- **Stylesheet and parsing (DEC-1525 A1)**: `src/infrastructure/css/form-css-parts.ts` (`form:text-blocks`, read for a section's description too), `src/presentation/render/forms/form-help-text.tsx` (`TEXT_BLOCK_CLASSES`, the link style), `src/domain/kernel/markdown/text-blocks.ts` (`underlineAt`, `stripUnderline`, linear)
- **Decision**: [DEC-1525](../../decisions.md)
- **E2E Spec**: `specs/forms/text-formatting.spec.ts`
- **Related**: [display.md](./display.md) — APP-FORMS-206, the inline markdown these texts also take

---

## Coverage Summary

| User Story               | Title                                    | Spec Count | Status   |
| ------------------------ | ---------------------------------------- | ---------- | -------- |
| US-FORMS-TEXT-FORMATTING | Lists and Underline in a Form's Guidance | 6          | Complete |
| **Total**                |                                          | **6**      |          |
