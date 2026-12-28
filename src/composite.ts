import {
  allocate,
  byte,
  clone,
  copyRegion,
  clamp,
  finite,
  integer,
  luminance,
  option,
  pixels,
  sameSize,
  type Color,
  type Raster,
  type Size,
} from "./core.js"
import { solid } from "./color.js"
import { offset, type Gravity, type Placement } from "./geometry.js"

export const composeModes = [
  "over",
  "src",
  "dstover",
  "srcin",
  "srcout",
  "srcatop",
  "dstin",
  "dstout",
  "dstatop",
  "xor",
  "plus",
  "multiply",
  "screen",
  "overlay",
  "darken",
  "lighten",
  "difference",
  "exclusion",
  "copyalpha",
] as const
export type Compose = (typeof composeModes)[number]
export interface CompositeOptions extends Placement {
  compose?: Compose
  opacity?: number
  mask?: Raster
  /** Include destination alpha when computing arithmetic differences. */
  alphaChannel?: boolean
  /** Preserve explicit source alpha metadata for CopyAlpha placement. */
  sourceAlphaChannel?: boolean
}
function blend(a: number, b: number, mode: Compose) {
  switch (mode) {
    case "multiply":
      return (a * b) / 255
    case "screen":
      return 255 - ((255 - a) * (255 - b)) / 255
    case "overlay":
      return a < 127.5 ? (2 * a * b) / 255 : 255 - (2 * (255 - a) * (255 - b)) / 255
    case "darken":
      return Math.min(a, b)
    case "lighten":
      return Math.max(a, b)
    case "difference":
      return Math.abs(a - b)
    case "exclusion":
      return a + b - (2 * a * b) / 255
    default:
      return b
  }
}

/** Blend one RGBA pixel with the selected ImageMagick channel equation. */
export function paint(
  dst: Uint8Array,
  i: number,
  src: ArrayLike<number>,
  j: number,
  opacity: number,
  mode: Compose,
  alphaChannel = true,
) {
  const sa = (src[j + 3] / 255) * opacity,
    da = dst[i + 3] / 255
  if (mode === "copyalpha") {
    dst[i + 3] = byte(luminance(src[j], src[j + 1], src[j + 2]) * opacity)
    return
  }
  // ImageMagick 7 arithmetic operators each define their own channel and alpha equations.
  if (
    mode === "difference" ||
    mode === "screen" ||
    mode === "plus" ||
    mode === "darken" ||
    mode === "multiply" ||
    mode === "lighten" ||
    mode === "exclusion"
  ) {
    const union = sa + da - sa * da
    for (let c = 0; c < 3; c++) {
      const a = da ? dst[i + c] : 0,
        b = sa ? src[j + c] : 0
      const edges = a * da * (1 - sa) + b * sa * (1 - da)
      switch (mode) {
        case "difference":
          dst[i + c] = byte(Math.abs(a - b))
          break
        case "screen":
          dst[i + c] = byte(union * blend(a, b, mode))
          break
        case "plus":
          dst[i + c] = byte(union * Math.min(255, a + b))
          break
        case "darken":
          dst[i + c] = byte(edges + Math.min(a * da, b * sa))
          break
        case "exclusion":
          dst[i + c] = byte(union * (sa * blend(a, b, mode) + (1 - sa) * a))
          break
        default:
          dst[i + c] = byte(edges + sa * da * blend(a, b, mode))
      }
    }
    dst[i + 3] = byte(
      255 * (mode === "difference" && alphaChannel ? Math.abs(sa - da) : mode === "plus" ? sa + da : union),
    )
    return
  }
  let s = sa,
    d = da * (1 - sa),
    mixed = 0
  switch (mode) {
    case "src":
      d = 0
      break
    case "dstover":
      s *= 1 - da
      d = da
      break
    case "srcin":
      s *= da
      d = 0
      break
    case "srcout":
      s *= 1 - da
      d = 0
      break
    case "srcatop":
      s *= da
      break
    case "dstin":
      s = 0
      d = da * sa
      break
    case "dstout":
      s = 0
      break
    case "dstatop":
      s *= 1 - da
      d = da * sa
      break
    case "xor":
      s *= 1 - da
      break
    case "over":
      if (!sa) return
      if (sa === 1) {
        dst[i] = src[j]
        dst[i + 1] = src[j + 1]
        dst[i + 2] = src[j + 2]
        dst[i + 3] = 255
        return
      }
      break
    default:
      s *= 1 - da
      mixed = da * sa
  }
  const alpha = Math.min(1, s + d + mixed)
  if (mode === "dstin" || mode === "dstout") {
    dst[i + 3] = byte(alpha * 255)
    return
  }
  const unassociate = mode === "over" || mode === "dstover" || mode === "overlay" || mode === "src"
  for (let c = 0; c < 3; c++) {
    const background = dst[i + c],
      foreground = src[j + c]
    const color = s * foreground + d * background + (mixed ? mixed * blend(background, foreground, mode) : 0)
    dst[i + c] = unassociate ? (alpha ? byte(color / alpha) : 0) : byte(color)
  }
  dst[i + 3] = byte(alpha * 255)
}

export function compositeInto(dst: Raster, src: Raster, options: CompositeOptions = {}) {
  const { compose = "over", opacity = 1, mask } = options
  option(composeModes.includes(compose), `Unknown compose mode: ${compose}`)
  finite(opacity, "opacity", 0, 1)
  if (mask) option(sameSize(src, mask), "Mask size must match overlay")
  const { x, y } = offset(dst, src, options)
  const left = Math.max(0, x),
    right = Math.min(dst.width, x + src.width),
    top = Math.max(0, y),
    bottom = Math.min(dst.height, y + src.height)
  const alphaChannel =
    options.alphaChannel ?? (compose === "difference" && dst.data.some((v, i) => i % 4 === 3 && v < 255))
  if (compose === "src") {
    // Source composition samples the nearest image edge outside its bounds.
    for (let row = 0; row < dst.height; row++) {
      const srcRow = clamp(row - y, 0, src.height - 1) * src.width
      for (let col = 0; col < dst.width; col++) {
        const j = 4 * (srcRow + clamp(col - x, 0, src.width - 1))
        const i = 4 * (row * dst.width + col)
        const factor = mask
          ? (mask.data[j + 3] * luminance(mask.data[j], mask.data[j + 1], mask.data[j + 2])) / 65025
          : 1
        paint(dst.data, i, src.data, j, opacity * factor, compose)
      }
    }
    return
  }
  const copyAlphaOutside =
    compose === "copyalpha" && (options.sourceAlphaChannel ?? src.data.some((v, i) => i % 4 === 3 && v < 255))
  if (copyAlphaOutside || ["srcin", "srcout", "dstin", "dstatop"].includes(compose)) {
    for (let row = 0, i = 3; row < dst.height; row++)
      for (let col = 0; col < dst.width; col++, i += 4) {
        if (row < top || row >= bottom || col < left || col >= right) dst.data[i] = 0
      }
  }
  for (let row = top; row < bottom; row++) {
    let i = (row * dst.width + left) * 4,
      j = ((row - y) * src.width + left - x) * 4
    for (let col = left; col < right; col++, i += 4, j += 4) {
      const factor = mask
        ? (mask.data[j + 3] * luminance(mask.data[j], mask.data[j + 1], mask.data[j + 2])) / 65025
        : 1
      paint(dst.data, i, src.data, j, opacity * factor, compose, alphaChannel)
    }
  }
}
export function composite(dst: Raster, src: Raster, options?: CompositeOptions): Raster {
  const result = clone(dst)
  compositeInto(result, src, options)
  return result
}

export interface LayoutOptions {
  background?: Color
  gravity?: Gravity
  gap?: number
}
export function append(
  images: readonly Raster[],
  direction: "horizontal" | "vertical" = "vertical",
  options: LayoutOptions = {},
): Raster {
  option(images.length, "At least one image is required")
  option(direction === "horizontal" || direction === "vertical", "Invalid append direction")
  const horizontal = direction === "horizontal"
  const gap = integer(options.gap ?? 0, "Gap")
  const total = images.reduce(
    (n, img) => n + (horizontal ? img.width : img.height),
    gap * (images.length - 1),
  )
  const cross = images.reduce((n, img) => Math.max(n, horizontal ? img.height : img.width), 0)
  const out = solid(horizontal ? total : cross, horizontal ? cross : total, options.background ?? "white")
  let cursor = 0
  for (const img of images) {
    const { x, y } = offset(out, img, options)
    copyRegion(out, img, horizontal ? cursor : x, horizontal ? y : cursor)
    cursor += (horizontal ? img.width : img.height) + gap
  }
  return out
}
export interface MontageOptions extends LayoutOptions {
  columns?: number
  padding?: number
  tile?: Size
}
export function montage(images: readonly Raster[], options: MontageOptions = {}) {
  option(images.length, "At least one image is required")
  const columns = integer(options.columns ?? Math.ceil(Math.sqrt(images.length)), "Columns", 1)
  const rows = Math.ceil(images.length / columns)
  const gap = integer(options.gap ?? 0, "Gap"),
    pad = integer(options.padding ?? 0, "Padding")
  const tile =
    options.tile ??
    images.reduce<Size>(
      (size, img) => ({ width: Math.max(size.width, img.width), height: Math.max(size.height, img.height) }),
      { width: 0, height: 0 },
    )
  pixels(tile.width, tile.height)
  const out = solid(
    columns * tile.width + (columns - 1) * gap + 2 * pad,
    rows * tile.height + (rows - 1) * gap + 2 * pad,
    options.background ?? "white",
  )
  images.forEach((image, i) => {
    option(image.width <= tile.width && image.height <= tile.height, "Tile must contain each image")
    const pos = offset(tile, image, { gravity: options.gravity ?? "center" })
    compositeInto(out, image, {
      x: pad + (i % columns) * (tile.width + gap) + pos.x,
      y: pad + Math.floor(i / columns) * (tile.height + gap) + pos.y,
    })
  })
  return out
}
export function flattenLayers(images: readonly Raster[], background: Color = "white") {
  option(images.length, "At least one layer is required")
  const out = solid(images[0].width, images[0].height, background)
  for (const image of images) compositeInto(out, image)
  return out
}
export function combine(images: readonly Raster[]): Raster {
  option(
    images.length >= 1 && images.length <= 4 && images.every((i) => sameSize(i, images[0])),
    "Combine expects one to four channels of equal size",
  )
  // A partial set of color planes keeps the remaining channels of the first image.
  const out = images.length < 3 ? clone(images[0]) : allocate(images[0].width, images[0].height)
  for (let k = 0; k < out.data.length; k += 4) {
    for (let c = 0; c < images.length; c++) {
      const d = images[c].data
      out.data[k + c] = byte(luminance(d[k], d[k + 1], d[k + 2]))
    }
    if (images.length === 3) out.data[k + 3] = 255
  }
  return out
}
