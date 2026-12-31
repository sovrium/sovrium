# Field (Composed Form Field)

> **Feature Area**: Pages - Form Control Components
> **Schema**: `src/domain/models/app/pages/components/` → `field` type
> **E2E Specs**: `specs/pages/form-controls/field-composed-form-field.spec.ts`

> **See also**: the `field` type and its layout keys are specified in [`../form-controls.md`](../form-controls.md) (US-PAGES-FORM-CONTROLS-009).

## US-PAGES-FORM-CONTROLS-FIELD-COMPOSED-FORM-FIELD: Field (Composed Form Field)

**As a** developer,
**I want to** add a composed form field component (label + control + description + error),
**so that** form inputs have consistent structure with accessible labels and error messages.

### Acceptance Criteria

| Spec ID                | Criterion                                                                    | Status |
| ---------------------- | ---------------------------------------------------------------------------- | ------ |
| APP-PAGES-FORMCTRL-047 | type: field renders label + control + description + error as a composed unit | ✅     |
| APP-PAGES-FORMCTRL-048 | fieldLabel renders a label element associated with the child control         | ✅     |
| APP-PAGES-FORMCTRL-049 | fieldDescription renders help text below the control                         | ✅     |
| APP-PAGES-FORMCTRL-050 | fieldError renders an error message in destructive color below the control   | ✅     |
| APP-PAGES-FORMCTRL-051 | required: true shows a required indicator (asterisk) on the label            | ✅     |
| APP-PAGES-FORMCTRL-052 | child component inside children receives the composed field context          | ✅     |

> **Anatomy (shadcn/ui Field).** The field is `[role="group"][data-slot="field"]`, carrying `data-invalid="true"` while `fieldError` is set; its label is `data-slot="field-label"`, its help text `data-slot="field-description"`, and its error a `role="alert"` block (`data-slot="field-error"`) in the destructive role, below the control (`-050`).

### Implementation References

- **E2E Spec**: `specs/pages/form-controls/field-composed-form-field.spec.ts`
