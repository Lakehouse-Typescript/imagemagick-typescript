import {
  allocate,
  byte,
  check,
  integer,
  luminance,
  MagickError,
  MAX_BYTES,
  MAX_PIXELS,
  option,
  pixels,
  rasterView,
  type ImageDataLike,
  type Color,
  type Raster,
} from "../core.js"
import { parseColor } from "../color.js"
import { decodeTiff, encodeTiff } from "./tiff.js"
import { decodeJpeg, encodeJpeg } from "./jpeg.js"
import { decodePng, encodePng, pngSignature } from "./png.js"
import { decodeBmp, decodePortable, encodeBmp, encodePortable } from "./portable.js"
import { decodeGif, encodeGif, type GifOptions } from "./gif.js"

export const formats = [
  "png",
  "jpeg",
  "gif",
  "bmp",
  "tiff",
  "pbm",
  "pgm",
  "ppm",
  "pam",
  "rgba",
  "rgb",
  "gray",
] as const
export type ImageFormat = (typeof formats)[number]
export type Format = ImageFormat | "jpg" | "pnm" | "tif"
export interface DecodeOptions {
  format?: Format
  width?: number
  height?: number
  maxPixels?: number
}
export interface EncodeOptions extends GifOptions {
  quality?: number
  progressive?: boolean
  background?: Color
}
export interface Decoded extends Raster {
  format: ImageFormat
  orientation?: number
  delay?: number
}

export function parseFormat(value: string): ImageFormat {
  const key = value.toLowerCase()
  if (key === "jpg" || key === "jpe" || key === "jfif") return "jpeg"
  if (key === "tif") return "tiff"
  if (key === "pnm") return "ppm"
  const format = formats.find((f) => f === key)
  check(format, `Unsupported image format: ${value}`, "UNSUPPORTED")
  return format
}
export function detectFormat(bytes: Uint8Array): ImageFormat {
  if (pngSignature.every((v, i) => bytes[i] === v)) return "png"
  if (bytes[0] === 255 && bytes[1] === 216) return "jpeg"
  if (bytes[0] === 66 && bytes[1] === 77) return "bmp"
  if ((bytes[0] === 73 || bytes[0] === 77) && bytes[0] === bytes[1]) return "tiff"
  if (bytes[0] === 71 && bytes[1] === 73 && bytes[2] === 70) return "gif"
  if (bytes[0] === 80 && bytes[1] >= 49 && bytes[1] <= 55)
    return (["pbm", "pgm", "ppm", "pbm", "pgm", "ppm", "pam"] as const)[bytes[1] - 49]
  throw new MagickError("UNSUPPORTED", "Unrecognized image signature")
}

function decodeRaw(
  bytes: Uint8Array,
  format: "rgb" | "rgba" | "gray",
  { width, height }: DecodeOptions,
  limit: number,
) {
  option(width !== undefined && height !== undefined, "Raw input requires width and height")
  const count = pixels(width, height, limit),
    channels = format === "rgba" ? 4 : format === "rgb" ? 3 : 1
  check(bytes.length === count * channels, `Expected ${count * channels} bytes of ${format} data`)
  const result = allocate(width, height)
  if (channels === 4) result.data.set(bytes)
  else
    for (let i = 0, k = 0; i < count; i++) {
      for (let c = 0; c < 3; c++) result.data[k++] = bytes[channels === 1 ? i : i * 3 + c]
      result.data[k++] = 255
    }
  return result
}
export function decodeRasters(
  input: Uint8Array | ArrayBuffer,
  options: DecodeOptions = {},
  firstOnly = false,
): { frames: Decoded[]; loop?: number } {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  check(bytes.length > 0, "Empty image input")
  check(bytes.length <= MAX_BYTES, "Input exceeds byte limit", "LIMIT")
  const limit = integer(options.maxPixels ?? MAX_PIXELS, "Pixel limit", 1, MAX_PIXELS)
  const format =
    !options.format || options.format === "pnm" ? detectFormat(bytes) : parseFormat(options.format)
  if (options.format === "pnm")
    check(["pbm", "pgm", "ppm", "pam"].includes(format), "Expected a Netpbm image")
  try {
    if (format === "tiff")
      return { frames: decodeTiff(bytes, limit, firstOnly).map((page) => ({ ...page, format })) }
    if (format === "gif") {
      const { frames, loop } = decodeGif(bytes, limit, firstOnly)
      return { frames: frames.map((frame) => ({ ...frame, format })), loop }
    }
    const image =
      format === "png"
        ? decodePng(bytes, limit)
        : format === "jpeg"
          ? decodeJpeg(bytes, limit)
          : format === "bmp"
            ? decodeBmp(bytes, limit)
            : format === "rgb" || format === "rgba" || format === "gray"
              ? decodeRaw(bytes, format, options, limit)
              : decodePortable(bytes, limit)
    return { frames: [{ ...image, format }] }
  } catch (error) {
    if (error instanceof MagickError && error.code !== "INVALID_ARGUMENT") throw error
    if ((format === "rgba" || format === "rgb" || format === "gray") && error instanceof MagickError)
      throw error
    const message = error instanceof Error ? error.message : String(error)
    throw new MagickError("INVALID_DATA", `Cannot decode ${format}: ${message}`, { cause: error })
  }
}

export function flatten(image: Raster, background: Color = "white"): Raster {
  const bg = parseColor(background),
    result = allocate(image.width, image.height)
  for (let i = 0; i < image.data.length; i += 4) {
    const a = image.data[i + 3] / 255
    for (let c = 0; c < 3; c++) result.data[i + c] = byte(a * image.data[i + c] + (1 - a) * bg[c])
    result.data[i + 3] = 255
  }
  return result
}
export function encode(input: ImageDataLike, format: Format, options: EncodeOptions = {}): Uint8Array {
  const image = rasterView(input)
  const normalized = parseFormat(format)
  switch (normalized) {
    case "png":
      return encodePng(image)
    case "tiff":
      return encodeTiff([image])
    case "gif":
      return encodeGif([image], options)
    case "bmp":
      return encodeBmp(image)
    case "pam":
      return encodePortable(image, "pam")
    case "rgba":
      return new Uint8Array(image.data)
    case "rgb":
    case "gray": {
      const bytes = new Uint8Array(image.width * image.height * (normalized === "rgb" ? 3 : 1))
      for (let i = 0, k = 0; i < image.data.length; i += 4) {
        if (normalized === "gray")
          bytes[k++] = byte(luminance(image.data[i], image.data[i + 1], image.data[i + 2]))
        else for (let c = 0; c < 3; c++) bytes[k++] = image.data[i + c]
      }
      return bytes
    }
    case "jpeg":
      return encodeJpeg(flatten(image, options.background), options.quality, options.progressive)
    default:
      return encodePortable(flatten(image, options.background), normalized)
  }
}
