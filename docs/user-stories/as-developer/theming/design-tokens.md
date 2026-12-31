# Design Tokens

> **Feature Area**: Theming - Design System
> **Schema**: `src/domain/models/app/design/index.ts`
> **E2E Specs**: `specs/design-system/foundations/`

---

## Overview

Sovrium provides a comprehensive theming system based on design tokens. Design tokens define the visual language of your application including colors, typography, spacing, shadows, and border radius. Tokens can be customized globally and used consistently throughout your app.

---

## US-THEMING-DESIGN-TOKENS-001: Configure Theme Settings

**As a** developer,
**I want to** configure global theme settings,
**so that** my application has a consistent visual design.

### Configuration

```yaml
design:
  colors:
    primary: '#3b82f6'
    secondary: '#8b5cf6'
    accent: '#f59e0b'
    background: '#ffffff'
    foreground: '#0f172a'
    muted: '#f1f5f9'
    border: '#e2e8f0'
    error: '#ef4444'
    warning: '#f59e0b'
    success: '#22c55e'
    info: '#3b82f6'
  typeScale:
    families:
      sans:
        family: 'Inter, system-ui, sans-serif'
      serif:
        family: 'Georgia, serif'
      mono:
        family: 'Fira Code, monospace'
  spacing:
    xs: '0.25rem'
    sm: '0.5rem'
    md: '1rem'
    lg: '2rem'
    xl: '4rem'
```

### Acceptance Criteria

| Spec ID                                            | Criterion                                                                            | Status |
| -------------------------------------------------- | ------------------------------------------------------------------------------------ | ------ |
| APP-DESIGN-SYSTEM-FOUNDATIONS-080                  | Theme with colors as the only design token category compiles `--color-*` variables   | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-081                  | Color palette and typography system apply together to the page body                  | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-082                  | Visual identity, typography, and layout tokens apply 64px padding and the Inter font | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-083                  | All design token categories are validated and orchestrated together                  | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-084                  | Consistency holds between `design.breakpoints` and responsive variants               | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-085                  | Theme provides animations reusable from `interactions.schema.json`                   | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-086                  | Theme tokens enable a consistent UI across the entire application                    | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-087                  | Theme tokens integrate seamlessly with Tailwind CSS spacing and container utilities  | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-089                  | Visual consistency is maintained across the entire page layout                       | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-090                  | Adaptive layouts render responding to screen size                                    | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-091                  | Cohesive branded motion is created with theme-aware animations                       | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-CONFIGURE-REGRESSION | User can complete full theme workflow                                                | ✅     |

### Implementation References

---

## US-THEMING-DESIGN-TOKENS-002: Color Tokens

**As a** developer,
**I want to** define a color palette for my application,
**so that** colors are consistent and easy to update.

### Configuration

```yaml
design:
  colors:
    # Brand colors
    primary: '#3b82f6'
    primary-foreground: '#ffffff'
    secondary: '#8b5cf6'
    secondary-foreground: '#ffffff'

    # Semantic colors
    background: '#ffffff'
    foreground: '#0f172a'
    card: '#ffffff'
    card-foreground: '#0f172a'
    popover: '#ffffff'
    popover-foreground: '#0f172a'
    muted: '#f1f5f9'
    muted-foreground: '#64748b'

    # State colors
    destructive: '#ef4444'
    destructive-foreground: '#ffffff'
    border: '#e2e8f0'
    input: '#e2e8f0'
    ring: '#3b82f6'
```

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                  | Status |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------ | ------ |
| APP-DESIGN-SYSTEM-FOUNDATIONS-010               | 6-digit hex colors compile at build time into `--color-primary` and `--color-secondary`    | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-011               | 8-digit hex colors with opacity compile at build time into `--color-primary-transparent`   | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-012               | `rgb()` color format compiles at build time into `--color-danger`                          | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-013               | `rgba()` color format with alpha compiles at build time into `--color-danger-semi`         | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-014               | `hsl()` color format compiles at build time and resolves to the equivalent RGB             | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-015               | `hsla()` color format with alpha compiles at build time into `--color-primary-overlay`     | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-016               | Color variants for hover states and tints compile `-hover`, `-light`, and `-dark` suffixes | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-017               | Numbered color scales for systematic gradients compile `--color-gray-100` through `-900`   | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-018               | Comprehensive color system covers all UI needs from `--color-primary` to `--color-dark`    | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-019               | Kebab-case naming convention compiles variables such as `--color-text-primary`             | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-020               | Button renders with the primary background color                                           | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-021               | Button renders a darker blue on hover                                                      | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-022               | Text renders with the theme text color                                                     | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-023               | Alert renders green indicating a success state                                             | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-024               | Visual hierarchy is created through tonal variation across the gray scale                  | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-COLORS-REGRESSION | User can complete full color workflow                                                      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/design/colors.ts`

---

## US-THEMING-DESIGN-TOKENS-003: Typography Tokens

**As a** developer,
**I want to** configure typography settings,
**so that** text is readable and consistent.

### Configuration

```yaml
design:
  typeScale:
    # `families` names the faces.
    families:
      sans:
        family: 'Inter, ui-sans-serif, system-ui, sans-serif'
      serif:
        family: 'Merriweather, ui-serif, Georgia, serif'
      mono:
        family: 'Fira Code, ui-monospace, monospace'
      display:
        family: 'Playfair Display, serif'
    # `steps` is the ordered ladder, and the only typography surface that
    # reaches CSS: size, leading and weight belong to a named rung, not to a
    # face. The `size`, `lineHeight` and `weights` fields on a face are inert
    # (DEC-091).
    steps:
      display:
        size: '2.25rem'
        lineHeight: 1.25
        weight: 700
      h1:
        size: '3rem'
        lineHeight: 1.1
        weight: 700
      body:
        size: '1rem'
        lineHeight: 1.6
```

### Acceptance Criteria

| Spec ID                                             | Criterion                                                                                                                                                                                           | Status |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-FOUNDATIONS-025                   | Font family is the only required property and compiles into `--font-body`                                                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-026                   | Graceful fallback for missing fonts compiles the whole font stack                                                                                                                                   | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-027                   | Weight values from 100-900 in increments of 100 apply as computed font weights                                                                                                                      | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-028                   | Normal, italic, or oblique styles apply as the computed font style                                                                                                                                  | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-029                   | Typography metrics for body text apply computed font size and line height                                                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-030                   | Character spacing for readability compiles alongside the title font stack                                                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-031                   | None, uppercase, lowercase, or capitalize apply as the computed text transform                                                                                                                      | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-032                   | Font URL for remote loading emits a `stylesheet` link tag                                                                                                                                           | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-033                   | Comprehensive typography settings compile the complete `--font-body` stack                                                                                                                          | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-034                   | Semantic font system covers all UI contexts with `--font-title`, `--font-body`, and `--font-mono`                                                                                                   | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-035                   | Body text renders with the body font family and its metrics                                                                                                                                         | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-036                   | Heading renders with the title font and its text transformation                                                                                                                                     | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-093                   | A declared type-scale step utility survives beside a text colour on the same element, variants included                                                                                             | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-096                   | A heading with no title face follows the body face and Geist is not fetched, while a title face still wins and the `font-sans` utility keeps naming the default                                     | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-097                   | A heading carrying a step utility (`text-h1`) is set in the weight that step declares, heavier or lighter than the heading default, and a step with no weight leaves the default alone              | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-098                   | A heading carrying a step utility (`text-h1`) is set in the letter spacing that step declares, wider or tighter than the heading default, and a step with no letter spacing keeps the tight default | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-TYPOGRAPHY-REGRESSION | User can complete full typography workflow                                                                                                                                                          | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/design/type-scale.ts`

---

## US-THEMING-DESIGN-TOKENS-004: Spacing Tokens

**As a** developer,
**I want to** define spacing values,
**so that** layout is consistent throughout the application.

### Configuration

```yaml
design:
  # A step name becomes the suffix of every spacing utility, so it is
  # lowercase letters, digits and hyphens — `0-5`, never `0.5` — and every
  # value is a length in `px` or `rem`.
  spacing:
    px: '1px'
    '0': '0px'
    0-5: '0.125rem'
    '1': '0.25rem'
    '2': '0.5rem'
    '3': '0.75rem'
    '4': '1rem'
    '5': '1.25rem'
    '6': '1.5rem'
    '8': '2rem'
    '10': '2.5rem'
    '12': '3rem'
    '16': '4rem'
    '20': '5rem'
    '24': '6rem'
```

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                                                                                                                                                              | Status |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-FOUNDATIONS-037                | Tailwind spacing utilities `py-16` and `px-4` are applied as classes                                                                                                                                                   | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-038                | Responsive spacing with Tailwind breakpoints applies `py-16` and `sm:py-20`                                                                                                                                            | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-039                | Centering and width constraints apply `max-w-7xl` and `mx-auto`                                                                                                                                                        | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-040                | Consistent spacing scale compiles `--spacing-gap-small`, `--spacing-gap`, and `--spacing-gap-large`                                                                                                                    | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-041                | Visual rhythm between sections applies the `py-16` class                                                                                                                                                               | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-042                | Hierarchical content width constraints apply `max-w-7xl`, `max-w-4xl`, and `max-w-2xl`                                                                                                                                 | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-043                | Consistent internal component spacing compiles the `--spacing-padding-*` scale                                                                                                                                         | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-044                | Consistent external component spacing applies the `m-4` and `m-8` margin classes                                                                                                                                       | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-045                | Custom CSS spacing values compile in both `rem` and `px` units                                                                                                                                                         | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-046                | Comprehensive spacing system combines `py-16`, `max-w-7xl`, and `--spacing-section`                                                                                                                                    | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-047                | Section renders with vertical padding creating rhythm from `--spacing-section`                                                                                                                                         | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-048                | Container renders centered with the max-width constraint from `--spacing-container`                                                                                                                                    | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-049                | Flex items render with spacing between them from `--spacing-gap`                                                                                                                                                       | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-092                | A spacing step named after a display utility (`block`, `flex`, `grid`, `table`…) is refused, naming the step; an ordinary name leaves `inline-block` alone                                                             | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-094                | `sovrium validate` refuses a spacing step named after a size keyword (`full`, `screen`, `auto`, `min`, `max`, `fit`, `svh`, `dvh`, `lvh`), naming the step; `px` stays valid, and the display names keep their message | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-095                | `sovrium validate` also refuses a spacing step named `svw`, `dvw`, `lvw`, `none` or `lh`, naming the step; a container-size name such as `xs` or `7xl` stays valid                                                     | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-SPACING-REGRESSION | User can complete full spacing workflow                                                                                                                                                                                | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/design/spacing.ts`

---

## US-THEMING-DESIGN-TOKENS-005: Shadow Tokens

**As a** developer,
**I want to** define shadow values,
**so that** elevation and depth are consistent.

### Configuration

```yaml
design:
  elevation:
    sm: '0 1px 2px 0 rgb(0 0 0 / 0.05)'
    default: '0 1px 3px 0 rgb(0 0 0 / 0.1), 0 1px 2px -1px rgb(0 0 0 / 0.1)'
    md: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)'
    lg: '0 10px 15px -3px rgb(0 0 0 / 0.1), 0 4px 6px -4px rgb(0 0 0 / 0.1)'
    xl: '0 20px 25px -5px rgb(0 0 0 / 0.1), 0 8px 10px -6px rgb(0 0 0 / 0.1)'
    2xl: '0 25px 50px -12px rgb(0 0 0 / 0.25)'
    inner: 'inset 0 2px 4px 0 rgb(0 0 0 / 0.05)'
    none: 'none'
```

### Acceptance Criteria

| Spec ID                                          | Criterion                                                                              | Status |
| ------------------------------------------------ | -------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-FOUNDATIONS-064                | Elevation system from subtle to dramatic compiles `--shadow-sm` through `--shadow-2xl` | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-065                | The `rgb(0 0 0 / 0.1)` format compiles into `--shadow-md`                              | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-066                | Inset box-shadow compiles into `--shadow-inner`                                        | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-067                | Shadow removal compiles `--shadow-none` and computes to `none`                         | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-068                | Kebab-case convention compiles `--shadow-drop-shadow` and `--shadow-card-shadow`       | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-069                | Complete shadow system compiles every elevation token plus inner and none              | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-070                | Card renders with the medium box-shadow creating depth                                 | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-071                | A dialog renders with a dramatic shadow emphasizing importance                         | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-072                | Input renders with an inset shadow creating depth inward                               | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-073                | Button renders with a smooth shadow transition creating a lift effect                  | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-074                | Button renders with a colored shadow matching brand identity via `--shadow-brand`      | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-075                | Element renders with a multi-layered shadow creating a subtle 3D effect                | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-076                | Input renders with a prominent focus shadow for keyboard navigation                    | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-077                | Card renders with the appropriate shadow depth per device                              | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-078                | Components render with a consistent elevation scale                                    | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-079                | Button renders with a reduced shadow creating a pressed-in effect                      | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-SHADOWS-REGRESSION | User can complete full shadows workflow                                                | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/design/elevation.ts`

---

## US-THEMING-DESIGN-TOKENS-006: Border Radius Tokens

**As a** developer,
**I want to** define border radius values,
**so that** corners are consistent throughout the application.

### Configuration

```yaml
design:
  radius:
    none: '0'
    sm: '0.125rem'
    DEFAULT: '0.25rem'
    md: '0.375rem'
    lg: '0.5rem'
    xl: '0.75rem'
    2xl: '1rem'
    3xl: '1.5rem'
    full: '9999px'
```

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                 | Status |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------- | ------ |
| APP-DESIGN-SYSTEM-FOUNDATIONS-050               | Radius tokens from 0 to 1.5rem compile `--radius-none` through `--radius-3xl`                             | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-051               | No rounding renders the element without a radius                                                          | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-052               | Fully rounded elements render                                                                             | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-053               | Rem-based radius values compile `--radius-sm`, `--radius-md`, and `--radius-lg`                           | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-054               | Kebab-case convention renders the `button-radius` and `card-radius` tokens                                | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-055               | Complete rounding system renders both `radius-none` and `radius-full`                                     | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-056               | Button renders on the `radius-lg` token base-nova names (`rounded-lg`), not a hardcoded literal           | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-057               | Avatar image renders as a circle with a 9999px border-radius                                              | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-058               | Card renders on the xl radius step, following the configured `radius-xl` token                            | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-059               | Smaller radius applies on mobile for better touch targets and larger radius on desktop for visual polish  | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-060               | Element renders with a custom radius on each corner creating an arrow-like shape                          | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-061               | Badge renders on the 4xl radius rung (a pill at its 20px height) while the fab button keeps the full pill | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-062               | Appropriate radius applies for each image context across avatar, thumbnail, and hero                      | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-063               | Radius applies to create a cohesive nested component design                                               | ✅     |
| APP-DESIGN-SYSTEM-FOUNDATIONS-RADIUS-REGRESSION | User can complete full border radius workflow                                                             | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/design/radius.ts`

---

## Regression Tests

| Spec ID                                               | Workflow                                 | Status |
| ----------------------------------------------------- | ---------------------------------------- | ------ |
| `APP-DESIGN-SYSTEM-FOUNDATIONS-CONFIGURE-REGRESSION`  | Developer configures complete theme      | `[x]`  |
| `APP-DESIGN-SYSTEM-FOUNDATIONS-COLORS-REGRESSION`     | Color palette is applied throughout app  | `[x]`  |
| `APP-DESIGN-SYSTEM-FOUNDATIONS-TYPOGRAPHY-REGRESSION` | Typography is consistent across pages    | `[x]`  |
| `APP-DESIGN-SYSTEM-FOUNDATIONS-SPACING-REGRESSION`    | Spacing creates consistent layouts       | `[x]`  |
| `APP-DESIGN-SYSTEM-FOUNDATIONS-SHADOWS-REGRESSION`    | Shadows provide visual depth             | `[x]`  |
| `APP-DESIGN-SYSTEM-FOUNDATIONS-RADIUS-REGRESSION`     | Border radius creates consistent corners | `[x]`  |

---

## Coverage Summary

| User Story                           | Title         | Spec Count            | Status   |
| ------------------------------------ | ------------- | --------------------- | -------- |
| US-APP-DESIGN-SYSTEM-FOUNDATIONS-080 | Theme Config  | 12                    | Complete |
| US-APP-DESIGN-SYSTEM-FOUNDATIONS-081 | Colors        | 15                    | Complete |
| US-APP-DESIGN-SYSTEM-FOUNDATIONS-082 | Typography    | 12                    | Complete |
| US-APP-DESIGN-SYSTEM-FOUNDATIONS-083 | Spacing       | 13                    | Complete |
| US-APP-DESIGN-SYSTEM-FOUNDATIONS-084 | Shadows       | 16                    | Complete |
| US-APP-DESIGN-SYSTEM-FOUNDATIONS-085 | Border Radius | 14                    | Complete |
| **Total**                            |               | **82 + 6 regression** |          |
