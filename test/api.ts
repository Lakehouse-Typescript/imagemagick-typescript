import {
  MagickImage,
  createImage,
  decode,
  encodeSequence,
  type ImageSequence,
  type Color,
  type ResizeOptions,
  type Raster,
  type Comparison,
  type Shape,
  type ImageInfo,
} from "imagemagick-typescript"
import { readImage, writeImage } from "imagemagick-typescript/node"

const navy: Color = [24, 30, 60, 255]
const rect: Shape = { type: "rectangle", from: [0, 1], to: [2, 3], fill: navy }
const resize: ResizeOptions = { width: 100, height: 50, fit: "cover", filter: "lanczos" }
const image: MagickImage = createImage(10, 10).draw(rect).resize(resize)
const pixels: Raster = image
const info: ImageInfo = decode(image.encode("png")).identify()
const comparison: Comparison = image.compare(pixels)
const sequence: ImageSequence = { frames: [image, image.flop()], loop: 0 }
const data: Uint8Array = encodeSequence(sequence)
void [data, comparison, info, readImage, writeImage]
// @ts-expect-error Fit names form a closed set.
image.resize({ width: 5, fit: "squash" })
// @ts-expect-error Use explicit RGB or RGBA components.
createImage(1, 1, [255, 255])
// @ts-expect-error Encoders use a supported format name.
image.encode("unknown")
