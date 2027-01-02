/** Packed, straight-alpha RGBA8 frames in row order, starting at the upper left. */
export interface ImageDataLike {
  readonly width: number
  readonly height: number
  readonly data: Uint8Array | Uint8ClampedArray
}

/** Working raster with editable sRGB bytes. */
export interface Raster extends ImageDataLike {
  readonly data: Uint8Array
}

export type Size = Pick<Raster, "width" | "height">
export type RGBA = [red: number, green: number, blue: number, alpha: number]
export type Color = string | readonly [number, number, number] | Readonly<RGBA>
export type ErrorCode = "INVALID_ARGUMENT" | "INVALID_DATA" | "UNSUPPORTED" | "LIMIT"

export class MagickError extends Error {
  override name = "MagickError"
  constructor(
    readonly code: ErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options)
  }
}
export function check(value: unknown, message: string, code: ErrorCode = "INVALID_DATA"): asserts value {
  if (!value) throw new MagickError(code, message)
}
export function option(value: unknown, message: string): asserts value {
  check(value, message, "INVALID_ARGUMENT")
}
export function integer(value: number, label: string, min = 0, max = Number.MAX_SAFE_INTEGER): number {
  option(
    Number.isSafeInteger(value) && value >= min && value <= max,
    `${label} must be an integer from ${min} to ${max}`,
  )
  return value
}
export function finite(value: number, label: string, min = -Infinity, max = Infinity): number {
  option(Number.isFinite(value) && value >= min && value <= max, `Invalid ${label}: ${value}`)
  return value
}
export const MAX_PIXELS = 64 * 1024 * 1024
export const MAX_FRAMES = 4096
export const MAX_BYTES = 256 * 1024 * 1024
export function pixels(width: number, height: number, limit = MAX_PIXELS): number {
  integer(width, "Width", 1)
  integer(height, "Height", 1)
  integer(limit, "Pixel limit", 1)
  check(
    width <= 1_000_000 && height <= 1_000_000 && width * height <= Math.min(limit, MAX_PIXELS),
    `Image dimensions exceed limit: ${width}x${height}`,
    "LIMIT",
  )
  return width * height
}
export function validate(image: ImageDataLike): asserts image is Raster {
  const count = pixels(image.width, image.height)
  option(
    image.data instanceof Uint8Array && image.data.length === 4 * count,
    `Expected ${4 * count} RGBA bytes`,
  )
}
/** Borrow a packed view for synchronous readers, retaining the exact byte range. */
export function rasterView(image: ImageDataLike): Raster {
  const { width, height, data } = image
  if (data instanceof Uint8Array) {
    validate(image)
    return image
  }
  // A canvas frame can originate in another realm.
  option(
    ArrayBuffer.isView(data) &&
      ["[object Uint8Array]", "[object Uint8ClampedArray]"].includes(Object.prototype.toString.call(data)),
    "Expected Uint8Array or Uint8ClampedArray RGBA bytes",
  )
  const view = { width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }
  validate(view)
  return view
}
export function allocate(width: number, height: number): Raster {
  return { width, height, data: new Uint8Array(pixels(width, height) * 4) }
}
export function clone({ width, height, data }: Raster): Raster {
  return { width, height, data: new Uint8Array(data) }
}
export function clamp(n: number, min = 0, max = 1) {
  return Math.max(min, Math.min(max, n))
}
export function byte(n: number) {
  return clamp(Math.round(n), 0, 255)
}
export function luminance(r: number, g: number, b: number) {
  return 0.212656 * r + 0.715158 * g + 0.072186 * b
}
export function pixelAt(image: Raster, x: number, y: number): RGBA {
  integer(x, "x", 0, image.width - 1)
  integer(y, "y", 0, image.height - 1)
  const i = (y * image.width + x) * 4,
    d = image.data
  return [d[i], d[i + 1], d[i + 2], d[i + 3]]
}
export function sameSize(a: Size, b: Size) {
  return a.width === b.width && a.height === b.height
}
export function dataView(data: Uint8Array) {
  return new DataView(data.buffer, data.byteOffset, data.byteLength)
}
export function concat(parts: Uint8Array[]) {
  const size = parts.reduce((n, part) => n + part.length, 0)
  const result = new Uint8Array(size)
  let pos = 0
  for (const part of parts) {
    result.set(part, pos)
    pos += part.length
  }
  return result
}

export function copyRegion(dst: Raster, src: Raster, x: number, y: number) {
  const x0 = Math.max(0, -x),
    x1 = Math.min(src.width, dst.width - x)
  const y0 = Math.max(0, -y),
    y1 = Math.min(src.height, dst.height - y)
  if (x0 >= x1) return
  for (let row = y0; row < y1; row++) {
    const p = (row * src.width + x0) * 4
    dst.data.set(src.data.subarray(p, p + (x1 - x0) * 4), ((row + y) * dst.width + x + x0) * 4)
  }
}

export function isMagickError<Value extends MagickError['code']>(
  error: unknown, code: Value, ...others: Value[]
): error is MagickError & { readonly code: Value }
export function isMagickError(error: unknown, ...codes: MagickError['code'][]): error is MagickError
export function isMagickError(error: unknown, ...codes: MagickError['code'][]): error is MagickError {
  return error instanceof MagickError &&
    (codes.length === 0 || codes.includes(error.code))
}
