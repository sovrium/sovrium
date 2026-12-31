# Island Theming — Forms & Chat (AI Chat)

> **Feature Area**: Theming - Prebuilt Island Token Consumption
> **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
> **E2E Specs**: `specs/design-system/component-types/ai/forms-chat.spec.ts`

---

## Overview

The prebuilt `ai-chat` island consumes the design-system v1 default token layer so its chat surface and send button render fully styled with **zero theme configuration**, and recolor when an author supplies `border`/`primary` tokens. The chat container uses `bg-background-raised` + `border-border`; the send button fill uses `bg-primary`.

---

## US-THEMING-ISLANDS-FORMS-CHAT: Forms & Chat Theming Guarantees

**As a** developer,
**I want to** drop an `ai-chat` component onto a page and have its chat surface and controls render fully styled and themeable,
**so that** the chat looks finished with zero theme config, and my author `border`/`primary` tokens recolor the chrome and send button without per-instance styling.

### Configuration

```yaml
design:
  colors:
    primary: '#7c3aed'
    border: '#cccccc'
pages:
  - name: assistant
    path: /
    components:
      - type: ai-chat
```

### Acceptance Criteria

| Spec ID                            | Criterion                                                                                               | Status |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-COMPONENT-AI-001 | Zero-config ai-chat renders a non-transparent, styled chat surface and send button                      | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-002 | Author `border` + `primary` tokens recolor the chat chrome and the send button fill                     | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-003 | Zero-config auth-form renders a styled, non-transparent submit button whose label is legible against it | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-004 | `design.colors.primary` recolors the auth-form submit button                                            | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-005 | Zero-config crud-form renders a styled, non-transparent field input (`border-input`) and submit button  | ✅     |
| APP-DESIGN-SYSTEM-COMPONENT-AI-006 | `design.colors.input` + `primary` recolor the crud-form field-input border and the submit button fill   | ✅     |

> **Coverage note — crud-form**: the `crud-form` island has a token-theming contract. Its shared renderer (`components/crud-form/{fields,layout}.tsx`) carries DS tokens: every field input/select/textarea is drawn by shadcn/ui's Input or Textarea recipe, whose edge binds the input role (`border-input`) that `design.colors.input` recolors, and the submit button is painted by the shared button recipe — the same `computeButtonDefaultClasses` that paints a schema-authored `{ type: 'button' }`, so the island and the page component cannot drift apart. Because the SSR skeleton emits a `<button type="submit">` sharing the same role, the spec gates hydration on `[data-island="crud-form"][data-island-ready]` + the hydrated button's `data-crud-submit` attribute. The Tiptap rich-text-editor field remains exercised structurally by `rich-text-wysiwyg-form-field.spec.ts`.

> **Why these four criteria name no class.** They state the guarantee the visitor gets — a real surface, a legible label, an author token that reaches it — rather than the channel that delivers it, so they hold when the CSS behind them moves.

### Implementation References

- **Schema**: `src/infrastructure/css/theme/default-theme-layer.ts`
- **E2E Spec**: `specs/design-system/component-types/ai/forms-chat.spec.ts`
- **E2E Spec (auth-form)**: `specs/design-system/component-types/ai/auth-form.spec.ts`
- **E2E Spec (crud-form)**: `specs/design-system/component-types/ai/crud-form.spec.ts`
