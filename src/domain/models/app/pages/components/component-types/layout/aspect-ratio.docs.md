# Aspect Ratio

> The `aspect-ratio` component: one image, video or map held at a fixed width-to-height shape, whatever the screen.

`aspect-ratio` keeps one image, video or map at a shape: its height follows its width at every screen size. Reference: shadcn/ui Aspect Ratio.

```yaml
components:
  - type: aspect-ratio
    ratio: 16/9 # required: a fraction or a number (1 is a square, 0.75 a portrait)
    children:
      - type: video
        props:
          src: /media/onboarding-tour.mp4
  - type: aspect-ratio
    ratio: 1
    children:
      - type: image
        props:
          src: /media/team/portrait.avif
          alt: Head of research
```

The child fills the frame edge to edge, cropped to cover it.

:::details When an aspect ratio is refused

It holds exactly one child, and that child is an `image`, a `video`, an `iframe`, a `map` or a `qr-code`. A second child, or a `text`, is refused at validation. Wrap other content in a `card` instead.

:::

<!-- sovrium:options type:aspect-ratio -->
