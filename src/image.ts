import { clone, pixelAt, validate, type Color, type Raster, type Size } from "./core.js"
import { gradient, solid, type GradientDirection } from "./color.js"
import { type Filter, type Gravity, type Rectangle, type ResizeGeometry } from "./geometry.js"
import { resize } from "./resize.js"
import {
  autoOrient,
  border,
  crop,
  extent,
  roll,
  rotate,
  transform,
  trim,
  type Transform,
} from "./transform.js"
import * as effects from "./effects.js"
import { quantize } from "./quantize.js"
import {
  append,
  combine,
  composite,
  flattenLayers,
  montage,
  type CompositeOptions,
  type LayoutOptions,
  type MontageOptions,
} from "./composite.js"
import { draw, type Shape } from "./draw.js"
import {
  compare,
  difference,
  histogram,
  identifyRaster,
  statistics,
  type CompareOptions,
} from "./analysis.js"
import {
  decodeRasters,
  encode,
  flatten,
  type DecodeOptions,
  type EncodeOptions,
  type Format,
  type ImageFormat,
} from "./codecs/index.js"
import { encodeTiff } from "./codecs/tiff.js"
import { encodeGif, type GifOptions } from "./codecs/gif.js"

export interface ImageSequence {
  frames: MagickImage[]
  loop?: number
}
export type ImageInput = Uint8Array | ArrayBuffer
/**
 * Each operation returns a new image. The public data view is owned by this
 * image, so applications can also edit its straight-alpha RGBA bytes directly.
 */
export class MagickImage implements Raster {
  readonly width: number
  readonly height: number
  readonly data: Uint8Array
  readonly format: ImageFormat
  readonly orientation: number
  readonly delay?: number
  private constructor(image: Raster, format: ImageFormat = "rgba", orientation = 1, delay?: number) {
    this.width = image.width
    this.height = image.height
    this.data = image.data
    this.format = format
    this.orientation = orientation
    this.delay = delay
  }
  static create(width: number, height: number, color?: Color) {
    return new MagickImage(solid(width, height, color))
  }
  static gradient(width: number, height: number, from?: Color, to?: Color, direction?: GradientDirection) {
    return new MagickImage(gradient(width, height, from, to, direction))
  }
  static fromRGBA(width: number, height: number, data: Uint8Array | Uint8ClampedArray) {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    validate({ width, height, data: bytes })
    return new MagickImage({ width, height, data: bytes.slice() })
  }
  /** Copy a top-down, straight-alpha RGBA8 image. */
  static fromImageData({ width, height, data }: Size & { readonly data: Uint8Array | Uint8ClampedArray }) {
    return MagickImage.fromRGBA(width, height, data)
  }
  static decode(input: ImageInput, options?: DecodeOptions) {
    const [image] = decodeRasters(input, options, true).frames
    return new MagickImage(image, image.format, image.orientation, image.delay)
  }
  static decodeSequence(input: ImageInput, options?: DecodeOptions): ImageSequence {
    const { frames, loop } = decodeRasters(input, options)
    return {
      frames: frames.map((frame) => new MagickImage(frame, frame.format, frame.orientation, frame.delay)),
      loop,
    }
  }
  static append(images: readonly Raster[], direction?: "vertical" | "horizontal", options?: LayoutOptions) {
    return new MagickImage(append(images, direction, options))
  }
  static montage(images: readonly Raster[], options?: MontageOptions) {
    return new MagickImage(montage(images, options))
  }
  static flatten(images: readonly Raster[], background?: Color) {
    return new MagickImage(flattenLayers(images, background))
  }
  static combine(images: readonly Raster[]) {
    return new MagickImage(combine(images))
  }
  private next(image: Raster) {
    return new MagickImage(image, this.format, this.orientation, this.delay)
  }
  clone() {
    return this.next(clone(this))
  }
  pixel(x: number, y: number) {
    return pixelAt(this, x, y)
  }
  toRGBA() {
    return new Uint8Array(this.data)
  }
  toImageData() {
    return { width: this.width, height: this.height, data: new Uint8ClampedArray(this.data) }
  }
  encode(format: Format, options?: EncodeOptions) {
    return encode(this, format, options)
  }
  identify() {
    return identifyRaster(this)
  }
  histogram() {
    return histogram(this)
  }
  statistics() {
    return statistics(this)
  }
  compare(other: Raster, options?: CompareOptions) {
    return compare(this, other, options)
  }
  difference(other: Raster, options?: Parameters<typeof difference>[2]) {
    return this.next(difference(this, other, options))
  }
  resize(geometry: ResizeGeometry, filter?: Filter) {
    return this.next(resize(this, geometry, filter))
  }
  thumbnail(geometry: ResizeGeometry) {
    return this.resize(geometry, "lanczos")
  }
  sample(geometry: ResizeGeometry) {
    return this.resize(geometry, "sample")
  }
  scale(geometry: ResizeGeometry) {
    return this.resize(geometry, "area")
  }
  crop(rect: string | Rectangle, gravity?: Gravity) {
    return this.next(crop(this, rect, gravity))
  }
  extent(rect: string | Rectangle, background?: Color, gravity?: Gravity) {
    return this.next(extent(this, rect, background, gravity))
  }
  border(x: number, y = x, color?: Color) {
    return this.next(border(this, x, y, color))
  }
  trim(fuzz = 0, background?: Color) {
    return this.next(trim(this, fuzz, background))
  }
  roll(x: number, y: number) {
    return this.next(roll(this, x, y))
  }
  rotate(degrees: number, background?: Color) {
    return this.next(rotate(this, degrees, background))
  }
  transform(operation: Transform) {
    return this.next(transform(this, operation))
  }
  flip() {
    return this.transform("flip")
  }
  flop() {
    return this.transform("flop")
  }
  transpose() {
    return this.transform("transpose")
  }
  transverse() {
    return this.transform("transverse")
  }
  autoOrient() {
    return new MagickImage(autoOrient(this, this.orientation), this.format, 1, this.delay)
  }
  strip() {
    return new MagickImage(clone(this), this.format, 1, this.delay)
  }
  grayscale() {
    return this.next(effects.grayscale(this))
  }
  threshold(value = 0.5, channel?: effects.Channel) {
    return this.next(
      channel ? effects.thresholdChannels(this, value, channel) : effects.grayscale(this, value),
    )
  }
  negate(channel?: effects.Channel) {
    return this.next(effects.negate(this, channel))
  }
  solarize(value?: number, channel?: effects.Channel) {
    return this.next(effects.solarize(this, value, channel))
  }
  gamma(value: number, channel?: effects.Channel) {
    return this.next(effects.gamma(this, value, channel))
  }
  level(black: number, white: number, midpoint?: number, channel?: effects.Channel) {
    return this.next(effects.level(this, black, white, midpoint, channel))
  }
  brightnessContrast(brightness: number, contrast?: number, channel?: effects.Channel) {
    return this.next(effects.brightnessContrast(this, brightness, contrast, channel))
  }
  modulate(brightness: number, saturation?: number, hue?: number) {
    return this.next(effects.modulate(this, brightness, saturation, hue))
  }
  autoLevel(options?: effects.HistogramOptions) {
    return this.next(effects.autoLevel(this, false, options))
  }
  equalize(options?: effects.HistogramOptions) {
    return this.next(effects.autoLevel(this, true, options))
  }
  blur(sigma = 1, radius = 0, channel?: effects.Channel) {
    return this.next(effects.blur(this, sigma, radius, channel))
  }
  gaussianBlur(sigma = 1, radius = 0, channel?: effects.Channel) {
    return this.next(effects.gaussianBlur(this, sigma, radius, channel))
  }
  sharpen(sigma = 1, amount = 1, radius = 0, threshold = 0, channel?: effects.Channel) {
    return this.next(effects.sharpen(this, sigma, amount, radius, threshold, channel))
  }
  convolve(kernel: readonly number[], bias?: number, options?: effects.ConvolveOptions) {
    return this.next(effects.convolve(this, kernel, bias, options))
  }
  quantize(colors: number) {
    return this.next(quantize(this, colors))
  }
  opacity(value: number) {
    return this.next(effects.opacity(this, value))
  }
  alpha(mode: Parameters<typeof effects.alpha>[1]) {
    return this.next(effects.alpha(this, mode))
  }
  separate(channel: Parameters<typeof effects.separate>[1]) {
    return this.next(effects.separate(this, channel))
  }
  flatten(background?: Color) {
    return this.next(flatten(this, background))
  }
  replaceColor(from: Color, to: Color, fuzz = 0) {
    return this.next(effects.replaceColor(this, from, to, fuzz))
  }
  transparent(color: Color, fuzz = 0) {
    return this.replaceColor(color, "none", fuzz)
  }
  composite(overlay: Raster, options?: CompositeOptions) {
    validate(overlay)
    if (options?.mask) validate(options.mask)
    return this.next(composite(this, overlay, options))
  }
  draw(shapes: Shape | readonly Shape[]) {
    return this.next(draw(this, shapes))
  }
}

export const createImage = MagickImage.create
export const fromRGBA = MagickImage.fromRGBA
export const decode = MagickImage.decode
export const decodeSequence = MagickImage.decodeSequence
export function identify(input: ImageInput | Raster, options?: DecodeOptions) {
  return "width" in input ? identifyRaster(input) : decode(input, options).identify()
}
export function encodeSequence(
  sequence: ImageSequence | readonly MagickImage[],
  options: GifOptions & { format?: "gif" | "tiff" | "tif" } = {},
) {
  if (options.format === "tiff" || options.format === "tif")
    return encodeTiff("frames" in sequence ? sequence.frames : sequence)
  return "frames" in sequence
    ? encodeGif(sequence.frames, { loop: sequence.loop, ...options })
    : encodeGif(sequence, options)
}
