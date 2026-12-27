# ImageMagick TypeScript — Image editing and conversion

Resize photos, draw on a canvas, composite layers, compare pixels and process image sequences in TypeScript. The ESM library works with byte arrays in Node.js and browser bundles. The Node CLI accepts familiar ImageMagick geometry, image stacks, files and pipes.

Node.js 22.15+ · [Quick start](#quick-start) · [Features](FEATURES.md) · [Examples](examples) · [Development](#development) · [License](#license)

The processing engine runs in JavaScript. It uses TypeScript implementations of image operations and file formats, with JavaScript libraries for JPEG, DEFLATE and color names. ImageMagick 7 serves as a local reference for the optional parity suite.

![Four versions of a mountain lake generated with the library](examples/contact-sheet.png)

[Run the contact sheet example](examples/contact-sheet.mjs) to draw the landscape, reflect the skyline, and create color, grayscale and seven-color variants.

## Quick start

Run the following commands from the project directory.

```sh
npm ci
npm run build
node dist/cli.js -size 640x360 gradient:navy-coral banner.png
node dist/cli.js identify -format '%m %wx%h\n' banner.png
npm run demo
```

The CLI prints `PNG 640x360`. The demo writes `contact-sheet.png`. For an animated version, run `node examples/contact-sheet.mjs sheet.png cycle.gif`.

Run `npm pack` to create a local tarball. From a consuming project, install that tarball with `npm install /path/to/imagemagick-typescript-0.1.0.tgz`. Both `magick-ts` and `imagemagick-typescript` run the CLI.

## Make a square thumbnail

Apply orientation before resizing so the crop uses the displayed dimensions.
The `^` in `320x320^` scales the image to cover the square. The centered crop
then removes the excess along the longer edge.

```ts
import { readImage, writeImage } from "imagemagick-typescript/node"

const photo = await readImage("photo.jpg")
const thumbnail = photo.autoOrient().resize("320x320^").crop("320x320", "center")

await writeImage(thumbnail, "thumbnail.jpg", { quality: 88, progressive: true })
```

Use `"320x320>"` to fit inside the box while keeping smaller photos at their original size.

Try both layouts with the banner from the quick start.

```sh
node dist/cli.js banner.png -resize '320x320^' -gravity center -crop 320x320 square.png
node dist/cli.js banner.png -resize '320x320>' fitted.png
node dist/cli.js identify -format '%f %wx%h\n' square.png fitted.png
```

```text
square.png 320x320
fitted.png 320x180
```

## Work with bytes

```ts
import { Image, decode, identify } from "imagemagick-typescript"

const badge = Image.create(48, 48, "none").draw({
  type: "circle",
  center: [23.5, 23.5],
  radius: 21,
  fill: "#ffb453",
})
const banner = Image.gradient(480, 160, "#22254d", "#49519e", "horizontal")
const composite = banner.composite(badge, {
  gravity: "southeast",
  x: 12,
  y: 12,
})
const png = composite.encode("png")
console.log(identify(png))
console.log(composite.compare(decode(png)).ae) // 0
```

Each operation returns a new image. `image.data` exposes the image's own RGBA bytes for direct edits. `image.toRGBA()` returns a copy. `Image.fromRGBA(width, height, bytes)` copies an existing byte array, including a canvas's `Uint8ClampedArray`.

Use `Image.fromImageData({ width, height, data })` to import a packed RGBA snapshot and `image.toImageData()` to share a fresh copy with a browser canvas, Skia, OpenCV or FFmpeg.

For an interlaced palette PNG, `Image.decode(bytes).toImageData()` expands each index into four RGBA bytes and carries the palette’s opacity into the alpha channel. Hand that snapshot directly to `cv.fromImageData` in OpenCV or `Image.fromImageData` in Skia. Use `Image.decode(bytes).encode("png")` for a portable 8-bit RGBA file.

Use `decode(bytes, { maxPixels: 12_000_000 })` to set a smaller decode budget. The library processes images synchronously in memory. Workers can run CPU-intensive pipelines away from a UI thread.

## Edit an animation or a document

```ts
import { readSequence, writeSequence } from "imagemagick-typescript/node"

const sequence = await readSequence("animation.gif")
const frames = sequence.frames.map((frame) => frame.resize("640x480>"))
await writeSequence({ ...sequence, frames }, "small.gif")
await writeSequence({ frames }, "pages.tiff")
```

GIF frames are full canvases with the original display delay in hundredths of a second. The sequence carries the loop count. TIFF pages can have different dimensions. The in-memory equivalents are `decodeSequence` and `encodeSequence`.

## Use the CLI

```sh
magick-ts photo.jpg -auto-orient -resize '320x320^' -gravity center -crop 320x320 thumbnail.png
magick-ts -size 480x160 xc:navy -fill orange -draw 'circle 436,116 457,116' badge.png
magick-ts photo.jpg badge.png -gravity southeast -geometry +12+12 -composite result.png
magick-ts photo.jpg \( +clone -colorspace Gray \) +append pair.jpg
magick-ts montage a.png b.png c.png d.png -tile 2x2 -geometry 160x120+4+4 grid.png
magick-ts -delay 12 a.png b.png -loop 0 animation.gif
magick-ts animation.gif 'frame-%03d.png'
magick-ts identify -format '%f %m %wx%h\n' 'animation.gif[0]'
magick-ts compare -metric RMSE expected.png actual.png difference.png
magick-ts photo.jpg -resize '50%' png:- | magick-ts identify -
```

The CLI processes arguments from left to right. Operators apply to the current list of images. Wrap a separate branch in parentheses to isolate its images and settings. Quote geometry that contains shell metacharacters.

`compare` sends the selected metric to `stderr`. Use `null:` for a metrics-only comparison. In scripts, use exit status 0 for a match at the selected fuzz, 1 for a difference beyond the threshold, and 2 to flag a command or input that needs review.

See [supported formats, operations and precision](FEATURES.md) for the compatibility scope. Run `magick-ts --help` or `magick-ts -list format` for a quick reference.

## Development

| Command                | Checks                                                                       |
| ---------------------- | ---------------------------------------------------------------------------- |
| `npm test`             | Strict build, consumer types, pixel math, formats, file workflows and CLI    |
| `npm run test:parity`  | Generated fixtures compared with the local ImageMagick 7 `magick` executable |
| `npm run test:package` | Clean tarball install, declarations, both CLI names, browser bundle and demo |

## License

[Apache License 2.0](LICENSE). This independent implementation follows a subset of the [ImageMagick command conventions](https://imagemagick.org/command-line-processing/).
