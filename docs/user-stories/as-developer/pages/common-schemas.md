# Common Page Schemas

> **Feature Area**: Pages - Common Schema Definitions
> **Schema**: `src/domain/kernel/identity/definitions.ts` (the validated primitives) + `src/domain/models/app/pages/components/shared-schemas.ts` (the shared component vocabulary)
> **E2E Specs**: `specs/pages/common-schemas/`

---

## Overview

Sovrium provides common schema definitions used by page components. These include primitive type definitions, component props validation, responsive design overrides, and variable reference patterns for dynamic content. Not all modules apply to all component types — each component type opts into only the field modules relevant to its category (see `src/domain/models/app/pages/components/component-types/` for per-type definitions). For example, responsive overrides apply to layout containers and data components, while structural components like spacer and divider have minimal configuration.

This file consolidates four sub-features into two thematic stories:

- **Static Types**: primitive type definitions plus variable references (value-level validation and runtime substitution)
- **Component Configuration**: component props plus responsive overrides (component-level configuration and breakpoint behavior)

---

## US-PAGES-COMMON-SCHEMAS-STATIC-TYPES: Static Types and Variable References

**As a** developer,
**I want to** use validated primitive types and variable references in page configuration,
**so that** all page components share a consistent vocabulary for strings, URLs, colors, identifiers, and dynamic value substitution.

### Schema Types

```typescript
// Validated primitive types
type NonEmptyString = string // At least 1 character
type KebabCase = string // e.g., "my-page-slug"
type VariableName = string // e.g., "myVariable" (camelCase)
type VariableReference = string // e.g., "$myVariable"
type HexColor = string // e.g., "#FF5733" or "#F53"
type Url = string // Full URL with http/https
type RelativePath = string // e.g., "/about" or "./image.png"
type EmailAddress = string // Valid email format
type ClassName = string // CSS class name(s)
type IconName = 'home' | 'user' | 'settings' | ... // Enum of icons
type Dimensions = { width: number; height: number }
```

### Configuration

```yaml
# Variables are referenced via $syntax in component content and props.
# The variable values are resolved at runtime from page-level `vars` or component `vars`.
name: 'My Application'

pages:
  - name: about
    path: /about
    vars:
      siteName: Sovrium
      supportEmail: hello@example.com
    components:
      - type: text
        content: 'Welcome to $siteName'
      - type: link
        props:
          href: 'mailto:$supportEmail'
        content: 'Contact us at $supportEmail'
```

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                                                                                                                              | Status |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-DEFINITIONS-001                        | Validates as nonEmptyString                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-DEFINITIONS-002                        | Validates as kebabCase pattern                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-DEFINITIONS-003                        | Validates as variableName pattern                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-DEFINITIONS-004                        | Validates as variableReference pattern                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DEFINITIONS-005                        | Validates as hexColor pattern                                                                                                                                                                                                                          | ✅     |
| APP-PAGES-DEFINITIONS-006                        | Validates as url with http/https protocol                                                                                                                                                                                                              | ✅     |
| APP-PAGES-DEFINITIONS-007                        | Validates as relativePath pattern                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-DEFINITIONS-008                        | Validates as emailAddress format                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-DEFINITIONS-009                        | Validates as className                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DEFINITIONS-010                        | Validates as iconName enum                                                                                                                                                                                                                             | ✅     |
| APP-PAGES-DEFINITIONS-011                        | Validates as dimensions object                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-DEFINITIONS-012                        | Provides comprehensive icon set for all UI needs                                                                                                                                                                                                       | ✅     |
| APP-PAGES-VARREF-001                             | Validates variable syntax                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-VARREF-002                             | Accepts camelCase variable names                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-VARREF-003                             | Accepts variable at start of string                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-VARREF-004                             | Accepts variable in middle of string                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-VARREF-005                             | Accepts variable at end of string                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-VARREF-006                             | Accepts multiple $variable references                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-VARREF-007                             | Accepts alphanumeric variable names                                                                                                                                                                                                                    | ✅     |
| APP-PAGES-VARREF-008                             | Supports variable composition patterns                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-VARREF-009                             | A backslash before a token prints the bare token as text, once, for every root an anonymous page reads, beside the same tokens filled                                                                                                                  | ✅     |
| APP-PAGES-VARREF-010                             | A backslash before a token prints the bare token in an attribute, an image alternative text and an accessible label                                                                                                                                    | ✅     |
| APP-PAGES-VARREF-011                             | A backslash before a token of the signed-in user, their account or their session prints the bare token, never the user                                                                                                                                 | ✅     |
| APP-PAGES-VARREF-012                             | A backslash before a token prints the bare token inside a template, in its own text, an input value and a slot, and is never filled afterwards                                                                                                         | ✅     |
| APP-PAGES-VARREF-013                             | Only the one backslash directly before a token is consumed, and a backslash or a dollar that starts no token prints as written                                                                                                                         | ✅     |
| APP-PAGES-VARREF-014                             | A route value inside HTML content is shown as text, never as markup                                                                                                                                                                                    | ✅     |
| APP-PAGES-VARREF-015                             | A query value inside HTML content is shown as text, never as markup                                                                                                                                                                                    | ✅     |
| APP-PAGES-VARREF-016                             | A route value inside HTML content of a tab panel is shown as text, never as markup                                                                                                                                                                     | ✅     |
| APP-PAGES-VARREF-017                             | A route value in the page title is shown as the plain words, without escape entities                                                                                                                                                                   | ✅     |
| APP-PAGES-VARREF-018                             | A design colour reference (`$design.colors.<name>`) in a component's props, in a nested style value and in its text is filled with the colour the design declares                                                                                      | ✅     |
| APP-PAGES-VARREF-019                             | A design colour reference naming a colour the design does not declare is refused at validate and at start, naming the colour, where it is read, and to declare it under `design.colors` or name a colour it declares; once declared, the app validates | ✅     |
| APP-PAGES-COMMON-SCHEMAS-STATIC-TYPES-REGRESSION | User can complete full static-types workflow                                                                                                                                                                                                           | ✅     |

### Design references (`-018`, `-019`)

A `$design.colors.<name>` reference is filled wherever a page fills its other references: in a component's props, in a nested `style` value and in its text, each with the colour `design.colors.<name>` declares. A reference to a colour the design does not declare is refused by `sovrium validate` and at start, naming the colour, where it is read and the two ways out: declare it, or name a declared one (`-019`). A backslash before it still prints it as written (`-009`).

### Implementation References

- Schema: `src/domain/kernel/identity/definitions.ts` (the validated primitives)
- Spec: `specs/pages/common-schemas/static-types-and-variable-references.spec.ts`

---

## US-PAGES-COMMON-SCHEMAS-COMPONENT-CONFIGURATION: Component Props and Responsive Overrides

**As a** developer,
**I want to** pass typed properties to page components and override them at different breakpoints,
**so that** components receive validated configuration with first-class responsive design support.

### Configuration

```yaml
pages:
  - name: dashboard
    path: /dashboard
    components:
      - type: container
        props:
          id: hero
          className: 'p-4'
          maxItems: 5
          settings:
            theme: 'dark'
            showBorder: true
          tags: ['featured', 'new']
        # `responsive` lives at the component root (sibling of `props`).
        # Each breakpoint key (mobile | sm | md | lg | xl | 2xl) maps to a
        # `VariantOverrides` object with `props` / `content` / `visible` / `children`.
        # See `src/domain/models/app/pages/components/responsive.ts`.
        responsive:
          mobile:
            props:
              className: 'p-2'
            visible: true
          md:
            props:
              className: 'p-8 max-w-4xl'
          xl:
            props:
              className: 'p-12 max-w-6xl'
          2xl:
            props:
              className: 'p-16 max-w-7xl'
```

### Acceptance Criteria

| Spec ID                                                     | Criterion                                                        | Status |
| ----------------------------------------------------------- | ---------------------------------------------------------------- | ------ |
| APP-PAGES-PROPS-001                                         | Accepts string property                                          | ✅     |
| APP-PAGES-PROPS-002                                         | Accepts numeric property                                         | ✅     |
| APP-PAGES-PROPS-003                                         | Accepts boolean property                                         | ✅     |
| APP-PAGES-PROPS-004                                         | Accepts nested object property                                   | ✅     |
| APP-PAGES-PROPS-005                                         | Accepts array property                                           | ✅     |
| APP-PAGES-PROPS-006                                         | Accepts string with $variable syntax                             | ✅     |
| APP-PAGES-PROPS-007                                         | Supports mixed property types                                    | ✅     |
| APP-PAGES-PROPS-008                                         | Validates camelCase naming convention                            | ✅     |
| APP-PAGES-PROPS-009                                         | Supports multiple variable references across props               | ✅     |
| APP-PAGES-PROPS-010                                         | Accepts empty object for components without props                | ✅     |
| APP-PAGES-RESPONSIVE-001                                    | Applies mobile className and styles                              | ✅     |
| APP-PAGES-RESPONSIVE-002                                    | Content updates to match each breakpoint                         | ✅     |
| APP-PAGES-RESPONSIVE-003                                    | Component is hidden on mobile and shown on large screens         | ✅     |
| APP-PAGES-RESPONSIVE-004                                    | Renders different child components based on breakpoint           | ✅     |
| APP-PAGES-RESPONSIVE-005                                    | Applies sm-specific props                                        | ✅     |
| APP-PAGES-RESPONSIVE-006                                    | Applies md-specific props                                        | ✅     |
| APP-PAGES-RESPONSIVE-007                                    | Applies xl/2xl-specific props for very wide screens              | ✅     |
| APP-PAGES-RESPONSIVE-008                                    | Each breakpoint overrides the previous (progressive enhancement) | ✅     |
| APP-PAGES-RESPONSIVE-009                                    | All three override types apply simultaneously at each breakpoint | ✅     |
| APP-PAGES-RESPONSIVE-010                                    | Mobile shows hamburger menu, desktop shows full navigation links | ✅     |
| APP-PAGES-COMMON-SCHEMAS-COMPONENT-CONFIGURATION-REGRESSION | User can complete full component-configuration workflow          | ✅     |

### Implementation References

- Schema: `src/domain/models/app/pages/components/shared-schemas.ts`, `src/domain/models/app/pages/components/responsive.ts`
- Spec: `specs/pages/common-schemas/component-props-and-responsive-overrides.spec.ts`

---

## Regression Tests

| Spec ID                                                       | Workflow                                   | Status |
| ------------------------------------------------------------- | ------------------------------------------ | ------ |
| `APP-PAGES-COMMON-SCHEMAS-STATIC-TYPES-REGRESSION`            | Static-types workflow completes            | ✅     |
| `APP-PAGES-COMMON-SCHEMAS-COMPONENT-CONFIGURATION-REGRESSION` | Component-configuration workflow completes | ✅     |

---

## Coverage Summary

| User Story                                      | Title                                    | Spec Count            | Status   |
| ----------------------------------------------- | ---------------------------------------- | --------------------- | -------- |
| US-PAGES-COMMON-SCHEMAS-STATIC-TYPES            | Static Types and Variable References     | 31                    | Complete |
| US-PAGES-COMMON-SCHEMAS-COMPONENT-CONFIGURATION | Component Props and Responsive Overrides | 20                    | Complete |
| **Total**                                       |                                          | **51 + 3 regression** |          |
