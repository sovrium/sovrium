# Animations

> `design.motion` holds the duration ladder, the easing set, the named keyframe blocks, and the animations composed out of them.

Use when the person asks: "add a fade-in animation", "make the dialogs open more slowly", "the background should pulse in our brand colours", "define our animation speeds".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
design:
  colors: { primary: '#4f46e5', accent: '#f59e0b' }
  motion:
    durations: { fast: '120ms', normal: '300ms', slow: '500ms' } # duration-fast…
    easings: { smooth: 'cubic-bezier(0.4, 0, 0.2, 1)' }
    keyframes:
      fadeIn: { from: { opacity: '0' }, to: { opacity: '1' } }
      colorPulse:
        '0%': { backgroundColor: '$colors.primary' } # follows the palette
        '50%': { backgroundColor: '$colors.accent' }
        '100%': { backgroundColor: '$colors.primary' }
    animations:
      fadeIn: true # turns a named animation on
      slideUp: 'animate-slide-up' # a CSS animation value or a utility class
      modalOpen: { enabled: true, duration: '300ms', easing: 'ease-in-out', delay: '0ms' }
```

<!-- sovrium:options DesignMotionSchema -->

<!-- sovrium:options AnimationConfigObjectSchema -->

## Constraints

- Any component reaches the motion tokens through its `className`.
- Token names are alphanumeric and start with a letter.
- Each duration and easing name becomes a utility: `fast` makes `duration-fast`.
- An animation is `true`, a string (a CSS animation value or a utility class), or an object giving it its own timing.
- Keyframes take `from` and `to`, or percentage stops. A value can name a design colour as `$colors.<name>`.
- Prefer short durations, and avoid infinite animations on first paint. The `ECO_` variables in **Environment Variables** let an operator restrict client behaviour further.

## Prove it live

`sovrium validate app.yaml` passes, then a card with `className: duration-fast` transitions in 120ms.
