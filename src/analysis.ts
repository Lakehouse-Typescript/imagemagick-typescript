import { allocate, byte, finite, luminance, option, sameSize, type Color, type Raster } from "./core.js"
import { parseColor } from "./color.js"
import { colorDistance } from "./transform.js"

export interface ImageInfo {
  width: number
  height: number
  pixels: number
  depth: 8
  format: string
  channels: "rgb" | "rgba"
  hasAlpha: boolean
  grayscale: boolean
  orientation: number
}
export function identifyRaster(image: Raster & { format?: string; orientation?: number }): ImageInfo {
  let hasAlpha = false,
    grayscale = true
  for (let i = 0; i < image.data.length; i += 4) {
    if (image.data[i + 3] !== 255) hasAlpha = true
    if (image.data[i] !== image.data[i + 1] || image.data[i] !== image.data[i + 2]) grayscale = false
    if (hasAlpha && !grayscale) break
  }
  return {
    width: image.width,
    height: image.height,
    pixels: image.width * image.height,
    depth: 8,
    format: image.format ?? "rgba",
    channels: hasAlpha ? "rgba" : "rgb",
    hasAlpha,
    grayscale,
    orientation: image.orientation ?? 1,
  }
}
export function histogram(image: Raster) {
  const result = {
    red: new Uint32Array(256),
    green: new Uint32Array(256),
    blue: new Uint32Array(256),
    alpha: new Uint32Array(256),
    gray: new Uint32Array(256),
  }
  const d = image.data
  for (let i = 0; i < d.length; i += 4) {
    result.red[d[i]]++
    result.green[d[i + 1]]++
    result.blue[d[i + 2]]++
    result.alpha[d[i + 3]]++
    result.gray[byte(luminance(d[i], d[i + 1], d[i + 2]))]++
  }
  return result
}
function stats(hist: Uint32Array) {
  let min = 255,
    max = 0,
    total = 0,
    sum = 0,
    squares = 0,
    entropy = 0
  for (let i = 0; i < 256; i++) {
    const n = hist[i]
    if (!n) continue
    min = Math.min(min, i)
    max = i
    sum += i * n
    squares += i * i * n
    total += n
  }
  for (const n of hist) if (n) entropy -= (n / total) * Math.log2(n / total)
  const mean = sum / total
  return { min, max, mean, standardDeviation: Math.sqrt(Math.max(0, squares / total - mean * mean)), entropy }
}
export function statistics(image: Raster) {
  const h = histogram(image)
  return {
    red: stats(h.red),
    green: stats(h.green),
    blue: stats(h.blue),
    alpha: stats(h.alpha),
    gray: stats(h.gray),
  }
}
export interface CompareOptions {
  fuzz?: number
  channels?: "rgb" | "rgba" | "auto"
}
export interface Comparison {
  equal: boolean
  /** Count of pixels beyond the specified fuzz. */
  ae: number
  /** Normalized metrics in [0,1]. */
  mae: number
  mse: number
  rmse: number
  pae: number
  /** Peak signal-to-noise ratio in decibels. */
  psnr: number
}
export function compare(a: Raster, b: Raster, options: CompareOptions = {}): Comparison {
  option(sameSize(a, b), "Comparison requires equal image dimensions")
  const fuzz = finite(options.fuzz ?? 0, "fuzz", 0, 1) * 255
  const mode = options.channels ?? "auto"
  option(["rgb", "rgba", "auto"].includes(mode), "Invalid comparison channels")
  const alpha =
    mode === "rgba" || (mode === "auto" && (identifyRaster(a).hasAlpha || identifyRaster(b).hasAlpha))
  const channels = alpha ? 4 : 3
  let ae = 0,
    sum = 0,
    squares = 0,
    max = 0
  for (let i = 0; i < a.data.length; i += 4) {
    let delta = 0
    for (let c = 0; c < channels; c++) {
      const d = Math.abs(a.data[i + c] - b.data[i + c])
      const error = alpha && c < 3 ? (d * Math.min(a.data[i + 3], b.data[i + 3])) / 255 : d
      delta += error * error
      sum += error
      squares += error * error
      max = Math.max(max, error)
    }
    if ((alpha ? colorDistance(a.data, i, b.data, i) : Math.sqrt(delta / 3)) > fuzz) ae++
  }
  const samples = a.width * a.height * channels
  const mse = squares / samples / 65025
  return {
    equal: ae === 0,
    ae,
    mae: sum / samples / 255,
    mse,
    rmse: Math.sqrt(mse),
    pae: max / 255,
    psnr: mse ? -10 * Math.log10(mse) : Infinity,
  }
}
export interface DifferenceOptions {
  fuzz?: number
  highlight?: Color
  lowlight?: Color
}

export function difference(
  a: Raster,
  b: Raster,
  options: DifferenceOptions = {},
) {
  option(sameSize(a, b), "Difference requires equal image dimensions")
  const threshold = finite(options.fuzz ?? 0, "fuzz", 0, 1) * 255
  const high = parseColor(options.highlight ?? "red"),
    low = parseColor(options.lowlight ?? "white")
  const out = allocate(a.width, a.height)
  for (let i = 0; i < a.data.length; i += 4)
    out.data.set(colorDistance(a.data, i, b.data, i) > threshold ? high : low, i)
  return out
}
