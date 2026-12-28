import {
  allocate,
  byte,
  clamp,
  clone,
  finite,
  integer,
  luminance,
  option,
  validate,
  type Color,
  type Raster,
} from "./core.js"
import { hslToRgb, parseColor } from "./color.js"
import { colorDistance } from "./transform.js"

export type Channel = "red" | "green" | "blue" | "alpha" | "rgb" | "rgba"
function channels(channel: Channel) {
  const indices = { red: [0], green: [1], blue: [2], alpha: [3], rgb: [0, 1, 2], rgba: [0, 1, 2, 3] }
  option(Object.hasOwn(indices, channel), `Invalid channel: ${channel}`)
  return indices[channel]
}
function lookup(src: Raster, channel: Channel, transfer: (value: number) => number): Raster {
  const lut = Uint8Array.from({ length: 256 }, (_, i) => byte(transfer(i)))
  const out = clone(src)
  for (const c of channels(channel))
    for (let k = c; k < out.data.length; k += 4) out.data[k] = lut[out.data[k]]
  return out
}
export function negate(src: Raster, channel: Channel = "rgb") {
  return lookup(src, channel, (v) => 255 - v)
}
export function solarize(src: Raster, level = 0.5, channel: Channel = "rgb") {
  finite(level, "solarize threshold", 0, 1)
  return lookup(src, channel, (v) => (v > level * 255 ? 255 - v : v))
}
export function gamma(src: Raster, value: number, channel: Channel = "rgb") {
  finite(value, "gamma", Number.MIN_VALUE)
  return lookup(src, channel, (v) => 255 * (v / 255) ** (1 / value))
}
export function level(src: Raster, black: number, white: number, midpoint = 1, channel: Channel = "rgb") {
  finite(black, "black point", 0, 1)
  finite(white, "white point", 0, 1)
  finite(midpoint, "midpoint", Number.MIN_VALUE)
  option(white > black, "White point must exceed black point")
  return lookup(src, channel, (v) => 255 * clamp((v / 255 - black) / (white - black)) ** (1 / midpoint))
}
export function brightnessContrast(src: Raster, brightness: number, contrast = 0, channel: Channel = "rgb") {
  finite(brightness, "brightness", -100, 100)
  finite(contrast, "contrast", -100, 100)
  const slope = contrast < 0 ? 1 + contrast / 100 : 100 / Math.max(1e-12, 100 - contrast)
  return lookup(src, channel, (v) => 127.5 + (v - 127.5 + (brightness * 255) / 100) * slope)
}
export function thresholdChannels(src: Raster, threshold: number, channel: Channel): Raster {
  finite(threshold, "threshold", 0, 1)
  return lookup(src, channel, (v) => (v > threshold * 255 ? 255 : 0))
}
export function grayscale(src: Raster, threshold?: number): Raster {
  if (threshold !== undefined) finite(threshold, "threshold", 0, 1)
  const out = clone(src),
    d = out.data
  for (let i = 0; i < d.length; i += 4) {
    const y = luminance(d[i], d[i + 1], d[i + 2])
    d[i] = d[i + 1] = d[i + 2] = threshold === undefined ? byte(y) : y > threshold * 255 ? 255 : 0
  }
  return out
}
export function separate(src: Raster, channel: Exclude<Channel, "rgba" | "rgb">): Raster {
  const [c] = channels(channel)
  const out = allocate(src.width, src.height)
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = out.data[i + 1] = out.data[i + 2] = src.data[i + c]
    out.data[i + 3] = 255
  }
  return out
}
export function alpha(
  src: Raster,
  mode: "on" | "off" | "opaque" | "transparent" | "extract" | "copy" | "set",
): Raster {
  if (mode === "extract") return separate(src, "alpha")
  const out = clone(src),
    d = out.data
  if (mode === "on" || mode === "set") return out
  option(["off", "opaque", "transparent", "copy"].includes(mode), "Invalid alpha mode")
  for (let i = 0; i < d.length; i += 4)
    d[i + 3] = mode === "copy" ? byte(luminance(d[i], d[i + 1], d[i + 2])) : mode === "transparent" ? 0 : 255
  return out
}
export function opacity(src: Raster, value: number) {
  finite(value, "opacity", 0, 1)
  return lookup(src, "alpha", (v) => v * value)
}
export function replaceColor(src: Raster, from: Color, to: Color, fuzz = 0) {
  finite(fuzz, "fuzz", 0, 1)
  const out = clone(src),
    match = parseColor(from),
    replacement = parseColor(to)
  for (let i = 0; i < out.data.length; i += 4)
    if (colorDistance(src.data, i, match, 0) <= fuzz * 255) out.data.set(replacement, i)
  return out
}
export function modulate(src: Raster, brightness = 100, saturation = 100, hue = 100): Raster {
  finite(brightness, "brightness", 0)
  finite(saturation, "saturation", 0)
  finite(hue, "hue")
  const out = clone(src),
    d = out.data
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i] / 255,
      g = d[i + 1] / 255,
      b = d[i + 2] / 255
    const max = Math.max(r, g, b),
      min = Math.min(r, g, b),
      delta = max - min
    const l = (max + min) / 2,
      s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1))
    const h =
      delta === 0 ? 0 : max === r ? (g - b) / delta : max === g ? 2 + (b - r) / delta : 4 + (r - g) / delta
    const values = hslToRgb(
      (h * 60 + (hue - 100) * 1.8) % 360,
      clamp((s * saturation) / 100),
      clamp((l * brightness) / 100),
    )
    d[i] = values[0]
    d[i + 1] = values[1]
    d[i + 2] = values[2]
  }
  return out
}
export interface HistogramOptions {
  channel?: Channel
  /** Share a transfer curve across selected channels. Defaults to true when channel is omitted. */
  synchronize?: boolean
}

export function autoLevel(src: Raster, equalize = false, options: HistogramOptions = {}): Raster {
  validate(src)
  const selected = channels(options.channel ?? "rgb")
  const sync = options.synchronize ?? options.channel === undefined
  const out = clone(src),
    d = src.data
  for (const group of sync ? [selected] : selected.map((c) => [c])) {
    const hist = new Uint32Array(256)
    if (equalize && sync) {
      // A channel value includes all intensities at or below it in the Q16 cumulative histogram.
      for (let i = 0; i < d.length; i += 4) {
        const intensity = Math.round(luminance(d[i], d[i + 1], d[i + 2]) * 257)
        hist[Math.ceil(intensity / 257)]++
      }
    } else {
      for (const c of group) for (let i = c; i < d.length; i += 4) hist[d[i]]++
    }
    const lut = new Uint8Array(256)
    if (equalize) {
      const range = src.width * src.height - hist[0]
      if (!range) continue
      let cumulative = 0
      for (let i = 1; i < 256; i++) {
        cumulative += hist[i]
        lut[i] = byte((255 * cumulative) / range)
      }
    } else {
      let min = 0,
        max = 255
      while (!hist[min]) min++
      while (!hist[max]) max--
      if (min === max) continue
      for (let i = min; i <= max; i++) lut[i] = byte((255 * (i - min)) / (max - min))
    }
    for (const c of group) for (let i = c; i < d.length; i += 4) out.data[i] = lut[d[i]]
  }
  return out
}

function gaussianPass(src: Raster, weights: Float64Array, horizontal: boolean): Raster {
  const radius = weights.length - 1,
    step = horizontal ? 4 : src.width * 4
  const length = horizontal ? src.width : src.height
  const result = allocate(src.width, src.height),
    out = result.data
  for (let y = 0, i = 0; y < src.height; y++)
    for (let x = 0; x < src.width; x++, i += 4) {
      const base = horizontal ? x : y
      let r = 0,
        g = 0,
        b = 0,
        a = 0
      for (let k = -radius; k <= radius; k++) {
        const j = i + (clamp(base + k, 0, length - 1) - base) * step
        const alpha = src.data[j + 3] * weights[Math.abs(k)]
        r += src.data[j] * alpha
        g += src.data[j + 1] * alpha
        b += src.data[j + 2] * alpha
        a += alpha
      }
      if (a > 1e-9) {
        out[i] = byte(r / a)
        out[i + 1] = byte(g / a)
        out[i + 2] = byte(b / a)
        out[i + 3] = byte(a)
      }
    }
  return result
}
function filteredBlur(src: Raster, sigma: number, radius: number, channel: Channel, gaussian: boolean) {
  finite(sigma, "sigma", 0, 1024)
  integer(radius, "Blur radius", 0, 4096)
  const selected = channels(channel)
  if (!sigma) return clone(src)
  const density = (x: number) => Math.exp(-0.5 * (x / sigma) ** 2)
  if (!radius) {
    // Stop before the first outer tap below the Q16 cutoff. The 2D kernel is separable.
    let total = 1 + 2 * density(1)
    radius = 1
    while (radius < 4096) {
      const edge = density(radius + 1)
      total += 2 * edge
      if (edge * 65535 < (gaussian ? total * total : total)) break
      radius++
    }
  }
  // Blur integrates three samples across each pixel. Gaussian blur samples pixel centers.
  const weights = Float64Array.from({ length: radius + 1 }, (_, i) =>
    gaussian ? density(i) : density(i - 1 / 3) + density(i) + density(i + 1 / 3),
  )
  const sum = 2 * weights.reduce((a, b) => a + b) - weights[0]
  for (let i = 0; i < weights.length; i++) weights[i] /= sum
  const horizontal = gaussianPass(src, weights, true)
  if (!gaussian && !selected.includes(3))
    for (let i = 3; i < src.data.length; i += 4) horizontal.data[i] = src.data[i]
  const result = gaussianPass(horizontal, weights, false)
  for (let c = 0; c < 4; c++) {
    if (selected.includes(c)) continue
    for (let i = c; i < src.data.length; i += 4) result.data[i] = src.data[i]
  }
  return result
}
export function blur(src: Raster, sigma = 1, radius = 0, channel: Channel = "rgba"): Raster {
  return filteredBlur(src, sigma, radius, channel, false)
}
export function gaussianBlur(src: Raster, sigma = 1, radius = 0, channel: Channel = "rgba"): Raster {
  return filteredBlur(src, sigma, radius, channel, true)
}
export function sharpen(
  src: Raster,
  sigma = 1,
  amount = 1,
  radius = 0,
  threshold = 0,
  channel: Channel = "rgb",
) {
  finite(amount, "sharpen amount", 0)
  finite(threshold, "sharpen threshold", 0, 1)
  const soft = blur(src, sigma, radius),
    result = clone(src)
  for (const c of channels(channel))
    for (let i = c; i < src.data.length; i += 4) {
      const delta = src.data[i] - soft.data[i]
      if (Math.abs(delta) >= threshold * 255) result.data[i] = byte(src.data[i] + amount * delta)
    }
  return result
}
export interface ConvolveOptions {
  channel?: Channel
  /** Divide coefficients by their sum, preserving zero-sum kernels. */
  normalize?: boolean
  /** Weight colors by opacity and recover straight RGB after filtering. */
  alphaWeighted?: boolean
}

export function convolve(
  src: Raster,
  kernel: readonly number[],
  bias = 0,
  options: ConvolveOptions = {},
): Raster {
  const side = Math.sqrt(kernel.length)
  option(
    Number.isInteger(side) && side % 2 === 1 && side <= 63 && kernel.every(Number.isFinite),
    "Expected a finite odd square kernel up to 63×63",
  )
  finite(bias, "bias")
  const selected = channels(options.channel ?? "rgb")
  const [red, green, blue, alpha] = [0, 1, 2, 3].map((c) => selected.includes(c))
  const sum = options.normalize
    ? finite(
        kernel.reduce((n, w) => n + w, 0),
        "kernel sum",
      )
    : 1
  const divisor = Math.abs(sum) < 1e-12 ? 1 : sum
  const weighted = options.alphaWeighted ?? false
  const radius = side >> 1,
    out = clone(src)
  for (let y = 0, i = 0; y < src.height; y++)
    for (let x = 0; x < src.width; x++, i += 4) {
      let r = 0,
        g = 0,
        b = 0,
        a = 0,
        k = 0
      for (let v = -radius; v <= radius; v++) {
        const row = clamp(y + v, 0, src.height - 1) * src.width
        for (let u = -radius; u <= radius; u++) {
          const j = (row + clamp(x + u, 0, src.width - 1)) * 4,
            coefficient = kernel[k++],
            opacity = coefficient * src.data[j + 3],
            w = weighted ? opacity : coefficient
          a += opacity
          r += w * src.data[j]
          g += w * src.data[j + 1]
          b += w * src.data[j + 2]
        }
      }
      // A zero alpha sum can also come from a signed edge kernel.
      const scale = weighted ? (Math.abs(a) < 1e-12 ? 1e12 : 1 / a) : 1 / divisor
      if (red) out.data[i] = byte(r * scale + bias)
      if (green) out.data[i + 1] = byte(g * scale + bias)
      if (blue) out.data[i + 2] = byte(b * scale + bias)
      if (alpha) out.data[i + 3] = byte(a / divisor + bias)
    }
  return out
}
