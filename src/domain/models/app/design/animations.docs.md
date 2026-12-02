# Animations

> `design.motion` holds the duration ladder, the easing set, the named keyframe blocks, and the animations composed out of them.

`design.motion` declares your motion tokens. Any component reaches them through its `className`.

```yaml
design:
  motion:
    animations:
      fadeIn: true # turns a named animation on
      slideUp: 'animate-slide-up' # a CSS animation value or a utility class
```

<!-- sovrium:options DesignMotionSchema -->

Token names are alphanumeric and start with a letter.

## Timing an animation

An object gives an animation its own timing.

```yaml
design:
  motion:
    animations:
      modalOpen:
        enabled: true
        duration: '300ms'
        easing: 'ease-in-out'
        delay: '0ms'
```

<!-- sovrium:options AnimationConfigObjectSchema -->

## Durations, easings and keyframes

Declare them beside `animations` to reuse them. Each name becomes a utility: `fast` makes `duration-fast`.

```yaml
design:
  motion:
    durations:
      fast: '120ms'
      normal: '300ms'
      slow: '500ms'
    easings:
      smooth: 'cubic-bezier(0.4, 0, 0.2, 1)'
      bounce: 'cubic-bezier(0.68, -0.55, 0.265, 1.55)'
    keyframes:
      fadeIn:
        from: { opacity: '0' }
        to: { opacity: '1' }
      colorPulse:
        '0%': { backgroundColor: '$colors.primary' } # follows the palette
        '50%': { backgroundColor: '$colors.accent' }
        '100%': { backgroundColor: '$colors.primary' }
```

Keyframes take `from` and `to`, or percentage stops. A value can name a design colour as `$colors.<name>`.

Prefer short durations, and avoid infinite animations on first paint. The `ECO_` variables in **Environment Variables** let an operator restrict client behaviour further.
