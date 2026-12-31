# Page Interactions

> **Feature Area**: Pages - Component Interactions
> **E2E Specs**: `specs/pages/interactivity/interactions/`

---

## Overview

Sovrium provides declarative component interactions for building interactive user experiences. Interactions include click actions, hover effects, entrance animations, and scroll-triggered animations. Each interaction type can be configured independently or combined for rich interactive behavior.

The interactions are grouped into three coherent sub-stories based on how they are triggered: user-triggered (click + hover), page-driven (entrance on load + scroll on viewport entry), and combined (multiple interaction types on a single component).

---

## US-PAGES-INTERACTIVITY-INTERACTIONS-001: User-Triggered Interactions (Click + Hover)

**As a** developer,
**I want to** configure click and hover interactions on page components,
**so that** users can trigger animations, navigation, and visual feedback when interacting directly with elements.

### Configuration

```yaml
pages:
  - name: home
    path: /
    components:
      - type: button
        props:
          id: cta-button
        # `interactions` lives at the component root (sibling of `props`),
        # NOT inside `props`. See `src/domain/models/app/pages/components/component-types/modules/interaction.ts`.
        interactions:
          click:
            animation: pulse # pulse | ripple | bounce | none
            navigate: /contact # Internal path, anchor (#section), or external URL
            openUrl: https://example.com # External URL (separate from navigate)
            openInNewTab: true # Open openUrl in new tab
            scrollTo: '#pricing' # Smooth anchor scroll
            toggleElement: '#mobile-menu' # Toggle visibility of element
            submitForm: '#contact-form' # Submit named form
          hover:
            transform: scale(1.05) # CSS transform
            opacity: 0.8 # Opacity change
            backgroundColor: '#007bff' # Background color
            color: '#ffffff' # Text color
            borderColor: '#007bff' # Border color
            shadow: '0 10px 25px rgba(0,0,0,0.1)' # Box shadow
            duration: '200ms' # Transition duration (0ms for instant)
            easing: ease-out # Transition easing function
```

### Acceptance Criteria

| Spec ID                                         | Criterion                                                                                                                                                                                                                                                                                                                                                              | Status |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-INTERACTION-CLICK-001                 | Button plays pulse animation on click                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-INTERACTION-CLICK-002                 | Button plays ripple animation from click point                                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-INTERACTION-CLICK-003                 | `click.navigate` sends the visitor from the button to the internal `/contact` page                                                                                                                                                                                                                                                                                     | ✅     |
| APP-PAGES-INTERACTION-CLICK-004                 | Button navigates to anchor section on same page                                                                                                                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-INTERACTION-CLICK-005                 | Button opens external URL in same tab                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-INTERACTION-CLICK-006                 | Button opens external URL in new tab                                                                                                                                                                                                                                                                                                                                   | ✅     |
| APP-PAGES-INTERACTION-CLICK-007                 | Button smoothly scrolls to anchor section                                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-INTERACTION-CLICK-008                 | `click.toggleElement` shows the hidden mobile menu on click and hides it again on the next click                                                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-INTERACTION-CLICK-009                 | `click.submitForm` submits the referenced contact form, posting to its action URL                                                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-INTERACTION-CLICK-010                 | `click.animation` applies the pulse animation class and `click.navigate` then moves to the signup page                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-INTERACTION-CLICK-011                 | Button plays bounce animation on click                                                                                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-INTERACTION-CLICK-012                 | Button with animation 'none' does not play any animation                                                                                                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-INTERACTION-CLICK-013                 | A button that submits an endpoint form with `click.submitForm` does nothing while the form's own submit is still disabled: before the page scripts have run nothing is sent and the page does not change. It sends the form as JSON once they have                                                                                                                     | ✅     |
| APP-PAGES-INTERACTION-CLICK-014                 | A button that submits a sign-in form with `click.submitForm` sends nothing, and never the password, while the form is still waiting for its own script, and signs the reader in once the form is ready                                                                                                                                                                 | ✅     |
| APP-PAGES-INTERACTION-CLICK-015                 | An endpoint form sent from a button outside it shows its in-flight state on its own submit; a second press of that button sends nothing more; the answer gives the submit back. A button its author declared disabled on the same page stays disabled throughout                                                                                                       | ✅     |
| APP-PAGES-INTERACTION-CLICK-016                 | A `click.toggleElement` button is a disclosure: `aria-controls` names its target, `aria-expanded` follows whether the target shows, the focus stays on the button, and Escape closes the target with the focus back on the button                                                                                                                                      | ✅     |
| APP-PAGES-INTERACTION-CLICK-017                 | A `click.toggleElement` target that is a non-modal dialog (`role: dialog`) takes the focus on its first control when it opens and gives it back to its button when Escape closes it                                                                                                                                                                                    | ✅     |
| APP-PAGES-INTERACTION-CLICK-018                 | A `click.navigate` or `click.openUrl` destination is followed only when it is a site path, an in-page reference, a web address, or a `mailto:` or `tel:` the config writes; any other address (`about:blank#guide`) is not followed and the page stays put                                                                                                             | ✅     |
| APP-PAGES-INTERACTION-CLICK-019                 | A `card` or an `item` with `interactions.click.navigate`, and an `item` with `action: navigate`, sends the reader to its page on click, as a `button` with the same navigation does                                                                                                                                                                                    | ✅     |
| APP-PAGES-INTERACTION-CLICK-020                 | A `card` or an `item` with a click navigation is a link to its page in the served page, before any script: it is announced as a link named by its title, takes the focus once, and opens on Enter                                                                                                                                                                      | ✅     |
| APP-PAGES-INTERACTION-CLICK-021                 | A clickable `card` holding its own controls is linked by its title: no link holds another link or a control, a click on the card outside its controls opens its page, each control keeps its own click, focus and typing, and the keyboard reaches the title link, then each control; an untitled card holding controls is not a link and keeps its click outside them | ✅     |
| APP-PAGES-INTERACTION-CLICK-022                 | A clickable `card` or `item` leads wherever a `button` with the same navigation leads: another site, in a new tab with no handle on the page when asked, a `mailto:` or `tel:` address, a section (`#plans`) or a query (`?billing=annual`) of the page, and a page of the app in a new tab when asked; a script address is no link and runs nothing                   | ✅     |
| APP-PAGES-INTERACTION-CLICK-023                 | An `item` that leads to a page inside a `list` stays a list item holding its link: the list holds list items only, and the link carries the row and its look                                                                                                                                                                                                           | ✅     |
| APP-PAGES-INTERACTION-CLICK-024                 | A clickable `card` holding a video or an audio player with controls, or custom markup, is linked by its title: no link holds a link, a control, media or an embedded page, and the custom markup's own link keeps its destination                                                                                                                                      | ✅     |
| APP-PAGES-INTERACTION-CLICK-PENDING-REGRESSION  | A reader subscribes from the header on a slow connection and presses twice                                                                                                                                                                                                                                                                                             | [ ]    |
| APP-PAGES-INTERACTION-HOVER-001                 | Component scales up smoothly on hover                                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-INTERACTION-HOVER-002                 | Component fades to 80% opacity on hover                                                                                                                                                                                                                                                                                                                                | ✅     |
| APP-PAGES-INTERACTION-HOVER-003                 | Component changes background and text colors on hover                                                                                                                                                                                                                                                                                                                  | ✅     |
| APP-PAGES-INTERACTION-HOVER-004                 | Component applies box shadow effect on hover                                                                                                                                                                                                                                                                                                                           | ✅     |
| APP-PAGES-INTERACTION-HOVER-005                 | Component transitions using specified duration and easing                                                                                                                                                                                                                                                                                                              | ✅     |
| APP-PAGES-INTERACTION-HOVER-006                 | All hover effects apply simultaneously with coordinated timing                                                                                                                                                                                                                                                                                                         | ✅     |
| APP-PAGES-INTERACTION-HOVER-007                 | Component changes border color smoothly on hover                                                                                                                                                                                                                                                                                                                       | ✅     |
| APP-PAGES-INTERACTION-HOVER-008                 | Component applies hover effects instantly with 0ms duration                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-INTERACTION-HOVER-009                 | Component displays at full opacity on hover                                                                                                                                                                                                                                                                                                                            | ✅     |
| APP-PAGES-INTERACTION-HOVER-010                 | Component becomes completely transparent on hover                                                                                                                                                                                                                                                                                                                      | ✅     |
| APP-PAGES-INTERACTION-USER-TRIGGERED-REGRESSION | Developer can complete full click + hover workflow                                                                                                                                                                                                                                                                                                                     | ✅     |

**`toggleElement` is a disclosure** (APP-PAGES-INTERACTION-CLICK-016/017), the WAI-ARIA disclosure pattern with no option: the trigger carries `aria-controls` naming its target and `aria-expanded` following whether the target shows, from the first render and after every press; Escape closes an open target and puts the focus back on its trigger. The focus stays on the trigger when a plain target opens, as the pattern prescribes; a target that is itself a non-modal dialog (`role: dialog`) takes the focus on its first control instead.

### Implementation References

- `src/domain/models/app/pages/components/component-types/modules/interaction.ts`

---

## US-PAGES-INTERACTIVITY-INTERACTIONS-002: Page-Driven Animations (Entrance + Scroll)

**As a** developer,
**I want to** configure entrance and scroll-triggered animations on page components,
**so that** elements animate into view on page load or as users scroll, creating engaging visual flow without manual interaction.

### Configuration

```yaml
pages:
  - name: home
    path: /
    components:
      - type: container
        props:
          id: animated-section
        # Both `entrance` and `scroll` live under `interactions`. Entrance plays
        # on page load; scroll plays when the element enters the viewport.
        interactions:
          entrance:
            animation: fadeInUp # fadeIn | fadeInUp | zoomIn | (others)
            delay: '500ms' # Delay before animation starts
            duration: '300ms' # Animation duration
            stagger: '100ms' # Stagger delay for sibling animations
          scroll:
            animation: fadeInUp # fadeIn | fadeInUp | zoomIn | fadeInLeft | (others)
            threshold: 0.2 # Percentage of element visible to trigger (0-1)
            delay: '100ms' # Delay before animation starts
            duration: '500ms' # Animation duration
            once: true # Only animate once (vs every viewport entry)
```

### The motion is shadcn/ui's

Every entrance and scroll animation runs the `enter` keyframes shadcn/ui's
components animate with (tw-animate-css, as shadcn/ui ships it): `fadeIn`,
`fadeInUp`, `fadeInDown`, `fadeInLeft`, `fadeInRight`, `zoomIn`, `slideInUp` and
`slideInDown` choose where the element enters from, and the `animate-<name>`
classes stay as hooks a stylesheet can address. What a criterion checks is the
motion itself: the element runs a CSS animation whose keyframes are `enter`,
started at page load for an entrance and when the element enters the viewport
for a scroll, with the author's `delay` and `duration` as its delay and duration.
A class that names an animation the stylesheet never defines moves nothing, and
these criteria were written to tell the two apart.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                    | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-INTERACTION-ENTRANCE-001           | Component fades in smoothly on page load, running a real entrance animation rather than only naming one                                                      | ✅     |
| APP-PAGES-INTERACTION-ENTRANCE-002           | Component fades in while moving up from below, running a real entrance animation on page load                                                                | ✅     |
| APP-PAGES-INTERACTION-ENTRANCE-003           | Component zooms in from small to normal size, running a real entrance animation on page load                                                                 | ✅     |
| APP-PAGES-INTERACTION-ENTRANCE-004           | Component waits 500ms before starting entrance animation                                                                                                     | ✅     |
| APP-PAGES-INTERACTION-ENTRANCE-005           | Component completes entrance animation in 1 second                                                                                                           | ✅     |
| APP-PAGES-INTERACTION-ENTRANCE-006           | Sibling components animate with 100ms stagger between them                                                                                                   | ✅     |
| APP-PAGES-INTERACTION-ENTRANCE-007           | Component waits base delay plus per-sibling stagger before animating                                                                                         | ✅     |
| APP-PAGES-INTERACTION-ENTRANCE-008           | Component waits the delay period, then runs its entrance animation for the specified duration: a 0.3s delay, then 0.8s                                       | ✅     |
| APP-PAGES-INTERACTION-SCROLL-001             | Component fades in while moving up when scrolled into view: its animation starts when it enters the viewport                                                 | ✅     |
| APP-PAGES-INTERACTION-SCROLL-002             | Component fades in smoothly when scrolled into view: its animation starts when it enters the viewport                                                        | ✅     |
| APP-PAGES-INTERACTION-SCROLL-003             | Scrolling the component into view starts its zoom-in animation, from small to normal size                                                                    | ✅     |
| APP-PAGES-INTERACTION-SCROLL-004             | Component fades in while sliding from the left on scroll: its animation starts when it enters the viewport                                                   | ✅     |
| APP-PAGES-INTERACTION-SCROLL-005             | Scroll animation starts at the 10% visibility threshold                                                                                                      | ✅     |
| APP-PAGES-INTERACTION-SCROLL-006             | Scroll animation starts at the 50% visibility threshold                                                                                                      | ✅     |
| APP-PAGES-INTERACTION-SCROLL-007             | Scroll animation starts at the 100% visibility threshold                                                                                                     | ✅     |
| APP-PAGES-INTERACTION-SCROLL-008             | Scroll animation waits 200ms before starting                                                                                                                 | ✅     |
| APP-PAGES-INTERACTION-SCROLL-009             | Scroll animation completes in 1 second                                                                                                                       | ✅     |
| APP-PAGES-INTERACTION-SCROLL-010             | With `once: true` the animation plays on the first entry only, scrolling away and back does not replay it, and the element carries `data-scroll-once="true"` | ✅     |
| APP-PAGES-INTERACTION-SCROLL-011             | With `once: false` the animation plays again every time the component enters the viewport, and no `data-scroll-once` attribute is emitted                    | ✅     |
| APP-PAGES-INTERACTION-SCROLL-012             | `scroll` animation, delay, and duration apply together: entering the viewport starts the animation with a 0.3s delay and a 0.8s duration                     | ✅     |
| APP-PAGES-INTERACTION-PAGE-DRIVEN-REGRESSION | Developer can complete full entrance + scroll workflow                                                                                                       | ✅     |

### Implementation References

- `src/domain/models/app/pages/components/component-types/modules/interaction.ts`

---

## US-PAGES-INTERACTIVITY-INTERACTIONS-003: Combined Interactions

**As a** developer,
**I want to** combine multiple interaction types on a single component,
**so that** I can create rich interactive experiences (hover + click + entrance + scroll) without conflicts.

### Configuration

```yaml
pages:
  - name: home
    path: /
    components:
      - type: button
        props:
          id: interactive-button
        # All four interaction sub-types are siblings under `interactions`.
        interactions:
          entrance:
            animation: fadeIn
            duration: '600ms'
          hover:
            transform: scale(1.05)
            duration: '200ms'
          click:
            animation: pulse
            navigate: /contact
          scroll:
            animation: fadeInUp
            threshold: 0.1
            once: true
```

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                            | Status |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| APP-PAGES-INTERACTION-MAIN-001            | Component supports hover effects without other interaction types                                                                     | ✅     |
| APP-PAGES-INTERACTION-MAIN-002            | Component supports click actions without other interaction types                                                                     | ✅     |
| APP-PAGES-INTERACTION-MAIN-003            | Component supports scroll animations without other interaction types: entering the viewport starts its animation                     | ✅     |
| APP-PAGES-INTERACTION-MAIN-004            | Component supports entrance animations without other interaction types: it runs its entrance animation on load                       | ✅     |
| APP-PAGES-INTERACTION-MAIN-005            | Component supports both hover effects and click actions together                                                                     | ✅     |
| APP-PAGES-INTERACTION-MAIN-006            | Component plays its entrance animation on load, then plays its scroll animation again on viewport entry                              | ✅     |
| APP-PAGES-INTERACTION-MAIN-007            | All four interaction types work independently without interference: the entrance animation runs, the hover applies, the click pulses | ✅     |
| APP-PAGES-INTERACTION-MAIN-008            | Hover applies immediately, click navigates after animation                                                                           | ✅     |
| APP-PAGES-INTERACTION-COMBINED-REGRESSION | Developer can complete full combined interactions workflow                                                                           | ✅     |

### Implementation References

- `src/domain/models/app/pages/components/component-types/modules/interaction.ts`

---

## US-PAGES-INTERACTIVITY-INTERACTIONS-004: Continuous Marquee Auto-Scroll

**As a** developer,
**I want to** put a band of components on a continuously scrolling track,
**so that** I can show more items than fit on screen — a row of app screenshots, a set of logos — as a demonstration rather than a static grid.

`marquee` is a display **container**: its `children` render once, then the
renderer duplicates the group so the track can translate by exactly 50% and loop
without a visible seam. It is a genuinely different primitive from
`interactions.entrance`, which plays once and settles. The distinction is not
cosmetic — perpetual motion is what brings **WCAG 2.2.2 (Pause, Stop, Hide)**
into scope, and an accessible marquee has obligations an entrance animation does
not.

### Configuration

```yaml
components:
  - type: marquee
    marqueeDirection: right # left | right | up | down
    marqueeSpeed: 30 # SECONDS for one full loop; larger is slower
    marqueeGap: 2rem # CSS length between items
    pauseOnHover: true # pause on pointer AND on keyboard focus
    marqueeFade: true # fade the leading and trailing edges
    pauseControl: false # render an explicit pause/resume button
    children:
      - type: link
        props:
          href: /apps/invoicing
        content: Invoicing
      - type: link
        props:
          href: /apps/recruiting
        content: Recruiting
```

#### Accessibility obligations

A marquee that cannot be stopped fails WCAG 2.2.2 for any content that moves for
more than five seconds. Three requirements follow, and each has its own
acceptance criterion:

- **Stoppable.** Either `pauseOnHover` or `pauseControl` must give the visitor a
  way to halt the motion. `pauseOnHover` covers a pointer **and** keyboard focus:
  hover alone leaves a keyboard user chasing a link that scrolls out from under
  them. `pauseControl` covers the visitor who has neither — a real `<button>`,
  because a div with a click handler is not reachable or announced as a control.
- **Announced once.** The seam clone exists for the eye only. It carries
  `aria-hidden`, so a screen reader and a search crawler encounter each item once
  rather than twice.
- **Respects `prefers-reduced-motion`.** Under `reduce` the loop stops entirely —
  not merely slows, since slower perpetual motion is still perpetual motion. The
  content is **not** dropped to achieve stillness: every item stays reachable and
  the band stays manually scrollable, so this visitor loses the animation and
  nothing else.

#### Why the gap sits on the group

`marqueeGap` is applied to the child **group**, never to the track. A gap on the
track would make the 50% translate under-shoot by half a gap, and the band would
visibly jump once per cycle — a defect that shows only at the seam and that no
screenshot catches.

#### Fields are top-level, not under `props`

Every field above is a **sibling of `props`**, not a member of it. `props` is an open record where
any key validates, so a misspelled option there would be silent. Top-level fields are not reached by
`$t:` substitution (that runs over `props` only), and none of them is a user-visible string.

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                | Status |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-INTERACTION-MARQUEE-001 | The track loops with an INFINITE iteration count, at `marqueeSpeed` seconds per loop, in `marqueeDirection`                                                                                              | ✅     |
| APP-PAGES-INTERACTION-MARQUEE-002 | The children are duplicated for a seamless loop, and the clone is hidden from assistive technology                                                                                                       | ✅     |
| APP-PAGES-INTERACTION-MARQUEE-003 | `pauseOnHover` stops the scroll for a pointer AND when a child receives keyboard focus                                                                                                                   | ✅     |
| APP-PAGES-INTERACTION-MARQUEE-004 | `pauseControl` renders a real button that stops the motion and offers the inverse action                                                                                                                 | ✅     |
| APP-PAGES-INTERACTION-MARQUEE-005 | Under `prefers-reduced-motion: reduce` the loop stops, and the band stays readable and manually scrollable                                                                                               | ✅     |
| APP-PAGES-INTERACTION-MARQUEE-006 | The pause control is named in the page language: Pause and Resume in English, Pause and Reprendre in French                                                                                              | ✅     |
| APP-PAGES-INTERACTION-MARQUEE-007 | When a group is wider than the screen, the loop seam between the last item of one group and the first of the next carries the same `marqueeGap` as every other pair, and both groups stay the same width | ✅     |

> **`marqueeFade` is deliberately unasserted.** It is a decorative edge mask with
> no behavioural consequence; it belongs to the design-system visual layer, not
> to this story. `marqueeGap` is asserted inside -002, because WHERE the gap
> resolves is a correctness question, not a cosmetic one.

### Implementation References

- **Schema**: `src/domain/models/app/pages/components/component-types/display/marquee.ts` → `MarqueeTypeLiteral`, `MarqueeDirectionSchema`, `MarqueeGapSchema`, `marqueeFields`, registered in `component-types/index.ts` including the CONTAINER list
- **E2E Specs**: `specs/pages/interactivity/interactions/continuous-marquee-auto-scroll.spec.ts`
- **Renderer**: CSS-only, no island. The clone is produced with `renderToStaticMarkup`, stripping `data-testid`/`id`/`data-island*` and adding `aria-hidden="true"`
- **Chrome CSS**: a `*-default-classes.ts` recipe under `src/presentation/design/` or `src/presentation/islands/` — only those two directories are scanned by `src/infrastructure/css/arbitrary-var-safelist.ts`
- **Pause-control labels**: engine strings in `src/domain/models/app/languages/interpreter-ui-strings.ts` (overridable under the `sovrium.` prefix), not literals in the renderer — the top-level marquee fields are not reached by `$t:`
- **Not a carousel.** `marquee` is not a variant of `carousel` and shares no code with it

---
