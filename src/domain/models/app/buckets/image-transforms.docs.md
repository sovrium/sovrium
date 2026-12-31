# Image Resize & Fit

> Resizing a stored image at request time from query parameters on the ordinary download URL, and why cropping is a `400` rather than a fallback.

Use when the person asks: "show the photos as small thumbnails", "resize uploaded images to 400 pixels wide", "make the product photos load faster".

## Operation

No operation ships for this yet: add the parameters below to the image's URL. Nothing is declared in the app config.

## Config

```bash
curl "https://app.example.com/api/buckets/photos/files/$KEY?width=400" -H "Cookie: $SESSION"            # height follows the aspect ratio
curl "https://app.example.com/api/buckets/photos/files/$KEY?width=400&height=300" -H "Cookie: $SESSION" # fits inside the box, the default
curl "https://app.example.com/api/buckets/photos/files/$KEY?width=400&height=300&fit=fill" -H "Cookie: $SESSION" # stretches to the exact box
```

`width` and `height` resize the image; the original stays untouched and the result is cached. They also work on signed and attachment URLs. Format and quality: **Image Format & Quality**. A named transform: **Image Presets & Caching**.

## Constraints

- Each dimension runs from 1 to 2500 pixels.
- `fit` is `inside` (the default) or `fill`. `inside` keeps the ratio, so a 200 by 200 box over a four-to-one source gives 200 by 50. Size your layout for the box.
- `400`: a dimension outside 1 to 2500, an unknown `fit`, or a transform on a file that is not an image.
- `400`: the crop parameter, or a fit mode that crops or pads. Remove the crop parameter, use `fit: inside`, and frame the image in CSS with `object-fit` instead.
- `422`: a source declaring more than 50,000,000 pixels. The message names its dimensions. Download it without transform parameters.
- A non-numeric dimension such as `width=abc` is ignored and the image comes back untransformed. Validate user input before you put it in a URL.

## Prove it live

`?width=400` on a 1600 by 1200 photo returns a 400 by 300 image; `?width=3000` answers `400`.
