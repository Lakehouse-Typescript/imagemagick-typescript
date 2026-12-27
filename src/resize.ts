import { allocate, byte, clone, option, sameSize, type Raster } from "./core.js"
import { filters, resizeDimensions, type Filter, type ResizeGeometry } from "./geometry.js"

function sinc(x: number) {
  return x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)
}
function weight(filter: Filter, t: number): number {
  const x = Math.abs(t)
  if (filter === "box") return t >= -0.5 && t < 0.5 ? 1 : 0
  if (filter === "triangle") return Math.max(0, 1 - x)
  if (filter === "lanczos") return x < 3 ? sinc(x) * sinc(x / 3) : 0
  // Mitchell–Netravali cubic family. Catmull–Rom has B=0, C=1/2.
  const b = filter === "mitchell" ? 1 / 3 : 0,
    c = (1 - b) / 2
  if (x < 1) return ((12 - 9 * b - 6 * c) * x ** 3 + (-18 + 12 * b + 6 * c) * x ** 2 + 6 - 2 * b) / 6
  if (x < 2)
    return ((-b - 6 * c) * x ** 3 + (6 * b + 30 * c) * x ** 2 + (-12 * b - 48 * c) * x + 8 * b + 24 * c) / 6
  return 0
}

function nearest(src: Raster, width: number, height: number, sample: boolean): Raster {
  const out = allocate(width, height)
  // -sample selects the preceding pixel on an exact boundary. Point chooses the following one.
  const source = (i: number, a: number, b: number) =>
    Math.floor(((2 * i + 1) * a - (sample ? 1 : 0)) / (2 * b))
  const columns = Uint32Array.from({ length: width }, (_, i) => source(i, src.width, width) * 4)
  for (let y = 0, i = 0; y < height; y++) {
    const start = source(y, src.height, height) * src.width * 4
    for (const column of columns) {
      const j = start + column
      for (let c = 0; c < 4; c++) out.data[i++] = src.data[j + c]
    }
  }
  return out
}

function resample(src: Raster, length: number, horizontal: boolean, filter: Filter): Raster {
  const size = horizontal ? src.width : src.height
  if (size === length && filter !== "mitchell") return src
  const out = allocate(horizontal ? length : src.width, horizontal ? src.height : length)
  const lines = horizontal ? src.height : src.width
  const inputStep = horizontal ? 4 : 4 * src.width,
    outputStep = horizontal ? 4 : 4 * out.width
  const ratio = size / length,
    stretch = Math.max(1, ratio)
  const radius =
    filter === "area"
      ? (ratio + 1) / 2
      : stretch * (filter === "box" ? 0.5 : filter === "triangle" ? 1 : filter === "lanczos" ? 3 : 2)
  const weights = new Float64Array(Math.min(size, Math.ceil(2 * radius) + 2))
  for (let i = 0; i < length; i++) {
    const center = (i + 0.5) * ratio - 0.5
    const first = Math.max(0, Math.ceil(center - radius)),
      last = Math.min(size - 1, Math.floor(center + radius))
    let sum = 0
    for (let j = first; j <= last; j++) {
      const v =
        filter === "area"
          ? Math.max(0, Math.min(j + 1, (i + 1) * ratio) - Math.max(j, i * ratio))
          : weight(filter, (center - j) / stretch)
      weights[j - first] = v
      sum += v
    }
    for (let k = 0; k < lines; k++) {
      let p = (horizontal ? k * src.width : k) * 4 + first * inputStep
      let r = 0,
        g = 0,
        b = 0,
        a = 0
      for (let j = 0; j <= last - first; j++, p += inputStep) {
        const opacity = src.data[p + 3] * weights[j]
        a += opacity
        r += src.data[p] * opacity
        g += src.data[p + 1] * opacity
        b += src.data[p + 2] * opacity
      }
      const q = (horizontal ? k * out.width : k) * 4 + i * outputStep
      if (a > 1e-9) {
        out.data[q] = byte(r / a)
        out.data[q + 1] = byte(g / a)
        out.data[q + 2] = byte(b / a)
        out.data[q + 3] = byte(a / sum)
      }
    }
  }
  return out
}

export function resize(src: Raster, geometry: ResizeGeometry, filter?: Filter): Raster {
  const { width, height } = resizeDimensions(src, geometry)
  filter ??= typeof geometry === "object" ? geometry.filter : undefined
  if (filter !== undefined) option(filters.includes(filter), `Unknown filter: ${filter}`)
  if (sameSize(src, { width, height })) return clone(src)
  if (filter === undefined) {
    filter = width * height > src.width * src.height ? "mitchell" : "lanczos"
    if (filter === "lanczos")
      for (let i = 3; i < src.data.length; i += 4)
        if (src.data[i] !== 255) {
          filter = "mitchell"
          break
        }
  }
  if (filter === "point" || filter === "sample") return nearest(src, width, height, filter === "sample")
  // The smaller intermediate keeps a wide-to-tall resize within the pixel limit.
  if (width * src.height <= src.width * height)
    return resample(resample(src, width, true, filter), height, false, filter)
  return resample(resample(src, height, false, filter), width, true, filter)
}
