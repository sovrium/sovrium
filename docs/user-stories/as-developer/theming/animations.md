# Animations

> **Feature Area**: Theming - Animations & Transitions
> **Schema**: `src/domain/models/app/design/motion.ts`
> **E2E Specs**: `specs/app/theme/animations/`

---

## Overview

Sovrium provides a comprehensive animation system for creating smooth, performant UI transitions. Animations can be defined as keyframes and applied to elements. The system supports configurable easing functions, durations and delays.

---

## US-THEMING-ANIMATIONS: Configure Keyframe Animations

**As a** developer,
**I want to** define keyframe animations,
**so that** I can create custom motion effects for UI elements.

### Configuration

```yaml
design:
  motion:
    # The length ladder and the curve set are their own members, so an
    # animation named `duration` is no longer a name collision. A step name
    # here is lowercase letters, digits and hyphens.
    durations:
      base: 300ms
      slow: 600ms
    easings:
      out: ease-out
      in-out: ease-in-out
    # Named keyframe blocks several animations may run. An animation may also
    # declare its keyframes inline, as all three below do.
    keyframes:
      pulse:
        '0%, 100%':
          opacity: '1'
        '50%':
          opacity: '0.5'
    animations:
      fadeIn:
        keyframes:
          from:
            opacity: '0'
          to:
            opacity: '1'
        duration: 300ms
        easing: ease-out
      slideInRight:
        keyframes:
          from:
            transform: 'translateX(100%)'
            opacity: '0'
          to:
            transform: 'translateX(0)'
            opacity: '1'
        duration: 400ms
        easing: ease-out
      bounce:
        keyframes:
          '0%, 100%':
            transform: 'translateY(0)'
          '50%':
            transform: 'translateY(-20px)'
        duration: 600ms
        easing: ease-in-out
```

### Acceptance Criteria

| Spec ID                         | Criterion                                                                      | Status |
| ------------------------------- | ------------------------------------------------------------------------------ | ------ |
| APP-THEME-ANIMATIONS-001        | Boolean animation enablement (`fadeIn: true`) renders the animated container   | ✅     |
| APP-THEME-ANIMATIONS-002        | CSS animation shorthand string resolves to the computed `animation` value      | ✅     |
| APP-THEME-ANIMATIONS-003        | Timing properties `duration` and `easing` are accepted as an object config     | ✅     |
| APP-THEME-ANIMATIONS-004        | Animation delay is supported                                                   | ✅     |
| APP-THEME-ANIMATIONS-005        | Animation frames definition accepts a `keyframes` object with percentage stops | ✅     |
| APP-THEME-ANIMATIONS-006        | Disabled state resolves the computed animation to `none`                       | ✅     |
| APP-THEME-ANIMATIONS-007        | Reusable animation library exposes several named animations at once            | ✅     |
| APP-THEME-ANIMATIONS-008        | Default transition behavior applies the configured global transition timing    | ✅     |
| APP-THEME-ANIMATIONS-009        | Modal renders with the fade-in animation on mount                              | ✅     |
| APP-THEME-ANIMATIONS-010        | Notification badge renders with a pulsing animation loop                       | ✅     |
| APP-THEME-ANIMATIONS-011        | Button renders with the CSS transition applied on hover                        | ✅     |
| APP-THEME-ANIMATIONS-012        | A themed fadeInUp entrance animation is applied to a section                   | ✅     |
| APP-THEME-ANIMATIONS-013        | Sidebar renders sliding in from the left                                       | ✅     |
| APP-THEME-ANIMATIONS-014        | Toast renders fading out before removal                                        | ✅     |
| APP-THEME-ANIMATIONS-015        | Card renders scaling up when scrolled into view                                | ✅     |
| APP-THEME-ANIMATIONS-016        | Floating action button renders gently floating up and down                     | ✅     |
| APP-THEME-ANIMATIONS-017        | Button renders scaling up smoothly on hover                                    | ✅     |
| APP-THEME-ANIMATIONS-018        | List items render appearing one after another                                  | ✅     |
| APP-THEME-ANIMATIONS-019        | Loading spinner renders rotating infinitely                                    | ✅     |
| APP-THEME-ANIMATIONS-020        | Input renders shaking horizontally to indicate an error                        | ✅     |
| APP-THEME-ANIMATIONS-021        | Hero background renders moving slower than the foreground (parallax effect)    | ✅     |
| APP-THEME-ANIMATIONS-022        | Heading text renders appearing one character at a time                         | ✅     |
| APP-THEME-ANIMATIONS-023        | Reduced-motion preference disables animations or uses simplified versions      | ✅     |
| APP-THEME-ANIMATIONS-024        | A `scaleUp` animation declared with no easing does not overshoot its end state | ✅     |
| APP-THEME-ANIMATIONS-025        | Under reduced motion no animation keeps running on an idle console page        | ✅     |
| APP-THEME-ANIMATIONS-REGRESSION | User can complete full animation workflow                                      | ✅     |

### Implementation References

- **Schema**: `src/domain/models/app/design/motion.ts`

---

## Regression Tests

| Spec ID                           | Workflow                               | Status |
| --------------------------------- | -------------------------------------- | ------ |
| `APP-THEME-ANIMATIONS-REGRESSION` | Developer creates smooth UI animations | `[x]`  |

---

## Coverage Summary

| User Story              | Title      | Spec Count            | Status   |
| ----------------------- | ---------- | --------------------- | -------- |
| US-THEME-ANIMATIONS-001 | Animations | 23                    | Complete |
| **Total**               |            | **23 + 1 regression** |          |
