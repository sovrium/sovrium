# Image Resize & Fit

> Resizing a stored image at request time from query parameters on the ordinary download URL, and why cropping is a `400` rather than a fallback.

Add `width` and `height` to an image's download URL to resize it. The original stays untouched and the result is cached.

```http
GET /api/buckets/photos/files/{key}?width=400                      # height follows the aspect ratio
GET /api/buckets/photos/files/{key}?width=400&height=300           # fits inside the box, the default
GET /api/buckets/photos/files/{key}?width=400&height=300&fit=fill  # stretches to the exact box
```

They also work on signed and attachment URLs. Each dimension runs from 1 to 2500 pixels.

`inside` keeps the ratio, so a 200 by 200 box over a four-to-one source gives 200 by 50. Size your layout for the box.

:::details When a transform answers an error

- `400`: a dimension outside 1 to 2500, an unknown `fit`, or a transform on a file that is not an image.
- `400`: the crop parameter, or a fit mode that crops or pads. Remove the crop parameter, use `fit: inside`, and frame the image in CSS with `object-fit` instead.
- `422`: a source declaring more than 50,000,000 pixels. The message names its dimensions. Download it without transform parameters.
- A non-numeric dimension such as `width=abc` is ignored and the image comes back untransformed. Validate user input before you put it in a URL.

:::
