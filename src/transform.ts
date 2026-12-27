import {
  allocate,
  byte,
  clone,
  copyRegion,
  finite,
  integer,
  option,
  pixelAt,
  pixels,
  type Color,
  type Raster,
} from "./core.js"
import { compositeInto } from "./composite.js"
import { parseColor, solid } from "./color.js"
import { offset, parseGeometry, type Gravity, type Rectangle } from "./geometry.js"

export type Transform = "flip" | "flop" | "transpose" | "transverse" | "rotate90" | "rotate180" | "rotate270"
export function transform(src: Raster, operation: Transform): Raster {
  option(
    ["flip", "flop", "transpose", "transverse", "rotate90", "rotate180", "rotate270"].includes(operation),
    "Unknown transform",
  )
  const { width: w, height: h } = src
  const swap = operation !== "flip" && operation !== "flop" && operation !== "rotate180"
  const out = swap ? allocate(h, w) : allocate(w, h)
  const reverseX = ["flop", "rotate180", "rotate270", "transverse"].includes(operation)
  const reverseY = ["flip", "rotate180", "rotate90", "transverse"].includes(operation)
  for (let y = 0, i = 0; y < h; y++) {
    const v = reverseY ? h - 1 - y : y
    for (let x = 0; x < w; x++) {
      const u = reverseX ? w - 1 - x : x
      let j = (swap ? u * h + v : v * w + u) * 4
      for (let c = 0; c < 4; c++) out.data[j++] = src.data[i++]
    }
  }
  return out
}

export function autoOrient(src: Raster, orientation: number): Raster {
  integer(orientation, "EXIF orientation", 1, 8)
  const ops = [
    undefined,
    undefined,
    "flop",
    "rotate180",
    "flip",
    "transpose",
    "rotate90",
    "transverse",
    "rotate270",
  ] as const
  const op = ops[orientation]
  return op ? transform(src, op) : clone(src)
}
export function rotate(src: Raster, degrees: number, background: Color = "white"): Raster {
  const angle = ((finite(degrees, "rotation") % 360) + 360) % 360
  if (angle === 0) return clone(src)
  if (angle % 90 === 0)
    return transform(src, angle === 90 ? "rotate90" : angle === 180 ? "rotate180" : "rotate270")
  const c = Math.cos((angle * Math.PI) / 180),
    s = Math.sin((angle * Math.PI) / 180)
  const w = Math.ceil(Math.abs(src.width * c) + Math.abs(src.height * s))
  const h = Math.ceil(Math.abs(src.width * s) + Math.abs(src.height * c))
  const out = allocate(w, h),
    bg = parseColor(background)
  for (let y = 0, k = 0; y < h; y++) {
    const dy = y - (h - 1) / 2
    for (let x = 0; x < w; x++) {
      const dx = x - (w - 1) / 2
      const u = c * dx + s * dy + (src.width - 1) / 2,
        v = -s * dx + c * dy + (src.height - 1) / 2
      const x0 = Math.floor(u),
        y0 = Math.floor(v)
      let a = 0,
        r = 0,
        g = 0,
        b = 0
      for (let j = y0; j <= y0 + 1; j++)
        for (let i = x0; i <= x0 + 1; i++) {
          const inside = i >= 0 && j >= 0 && i < src.width && j < src.height
          const p = inside ? (j * src.width + i) * 4 : 0,
            d = inside ? src.data : bg
          const f = (1 - Math.abs(u - i)) * (1 - Math.abs(v - j)) * d[p + 3]
          r += d[p] * f
          g += d[p + 1] * f
          b += d[p + 2] * f
          a += f
        }
      out.data[k++] = a ? byte(r / a) : 0
      out.data[k++] = a ? byte(g / a) : 0
      out.data[k++] = a ? byte(b / a) : 0
      out.data[k++] = byte(a)
    }
  }
  return out
}

export function crop(src: Raster, geometry: string | Rectangle, gravity?: Gravity): Raster {
  const rect = typeof geometry === "string" ? parseGeometry(geometry) : geometry
  pixels(rect.width, rect.height)
  const { x, y } = offset(src, rect, { ...rect, gravity: gravity ?? rect.gravity })
  const x0 = Math.max(0, x),
    y0 = Math.max(0, y)
  const w = Math.min(src.width, x + rect.width) - x0,
    h = Math.min(src.height, y + rect.height) - y0
  option(w > 0 && h > 0, "Crop rectangle lies outside the image")
  const out = allocate(w, h)
  copyRegion(out, src, -x0, -y0)
  return out
}
export function extent(
  src: Raster,
  geometry: string | Rectangle,
  background: Color = "white",
  gravity?: Gravity,
): Raster {
  const rect = typeof geometry === "string" ? parseGeometry(geometry) : geometry
  const out = solid(rect.width, rect.height, background)
  const { x, y } = offset(src, rect, { ...rect, gravity: gravity ?? rect.gravity })
  compositeInto(out, src, { x: -x, y: -y })
  return out
}
export function border(src: Raster, x: number, y = x, color: Color = "#dfdfdf"): Raster {
  integer(x, "Border width")
  integer(y, "Border height")
  return extent(src, { width: src.width + 2 * x, height: src.height + 2 * y, x: -x, y: -y }, color)
}
export function roll(src: Raster, x: number, y: number): Raster {
  const out = allocate(src.width, src.height)
  x = integer(x, "X offset", -Number.MAX_SAFE_INTEGER) % src.width
  y = integer(y, "Y offset", -Number.MAX_SAFE_INTEGER) % src.height
  if (x < 0) x += src.width
  if (y < 0) y += src.height
  for (const u of [x, x - src.width]) for (const v of [y, y - src.height]) copyRegion(out, src, u, v)
  return out
}
export function colorDistance(a: ArrayLike<number>, i: number, b: ArrayLike<number>, j: number): number {
  const sa = a[i + 3] / 255,
    sb = b[j + 3] / 255
  const dr = a[i] * sa - b[j] * sb,
    dg = a[i + 1] * sa - b[j + 1] * sb,
    db = a[i + 2] * sa - b[j + 2] * sb
  return Math.sqrt((dr * dr + dg * dg + db * db) / 3 + (a[i + 3] - b[j + 3]) ** 2)
}
export function trim(src: Raster, fuzz = 0, background: Color = pixelAt(src, 0, 0)): Raster {
  finite(fuzz, "fuzz", 0, 1)
  const bg = parseColor(background)
  let left = src.width,
    top = src.height,
    right = -1,
    bottom = -1
  for (let y = 0, k = 0; y < src.height; y++)
    for (let x = 0; x < src.width; x++, k += 4) {
      if (colorDistance(src.data, k, bg, 0) <= fuzz * 255) continue
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  if (right < 0) return allocate(1, 1)
  return crop(src, { x: left, y: top, width: right - left + 1, height: bottom - top + 1 })
}
