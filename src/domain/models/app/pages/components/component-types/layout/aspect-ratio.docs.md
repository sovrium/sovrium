# Aspect Ratio

> The `aspect-ratio` component: one image, video or map held at a fixed width-to-height shape, whatever the screen.

Use when the person asks: "keep the video 16 by 9 on every screen", "show the portraits as squares", "the map should keep its shape on a phone".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
pages:
  - name: about
    path: /about
    components:
      - type: aspect-ratio
        ratio: 16/9 # required: a fraction or a number (1 is a square, 0.75 a portrait)
        children:
          - { type: video, props: { src: /media/studio-tour.mp4 } }
      - type: aspect-ratio
        ratio: 1
        children:
          - {
              type: image,
              props: { src: /media/team/portrait.avif, alt: Head of the ceramics studio },
            }
```

<!-- sovrium:options type:aspect-ratio -->

## Constraints

- Its height follows its width at every screen size. Reference: shadcn/ui Aspect Ratio.
- The child fills the frame edge to edge, cropped to cover it.
- It holds exactly one child: an `image`, a `video`, an `iframe`, a `map` or a `qr-code`. A second child, or a `text`, is refused at validation. Wrap other content in a `card` instead.

## Prove it live

At any window width, `/about` keeps the video 16:9 and the portrait square.
