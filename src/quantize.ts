import { allocate, byte, integer, type Raster } from "./core.js"

interface Bin {
  index: number
  r: number
  g: number
  b: number
  count: number
}
type Channel = "r" | "g" | "b"
function box(bins: Bin[]) {
  const bounds = { r: [255, 0], g: [255, 0], b: [255, 0] }
  const channels: Channel[] = ["r", "g", "b"]
  let total = 0
  for (const bin of bins) {
    total += bin.count
    for (const c of channels) {
      bounds[c][0] = Math.min(bounds[c][0], bin[c])
      bounds[c][1] = Math.max(bounds[c][1], bin[c])
    }
  }
  const range = (c: Channel) => bounds[c][1] - bounds[c][0]
  const channel = channels.reduce((a, b) => (range(a) >= range(b) ? a : b))
  return { bins, total, channel, score: range(channel) * Math.sqrt(total) }
}

function indexOf(r: number, g: number, b: number) {
  return (r >> 3) * 1024 + (g >> 3) * 32 + (b >> 3)
}
/** Preserve exact colors when possible, then split a bounded RGB histogram by weighted median. */
export function indexed(src: Raster, colors: number, gif: boolean) {
  integer(colors, "Colors", 2, 256)
  const d = src.data,
    indices = new Uint8Array(d.length / 4)
  let transparent = -1
  if (gif)
    for (let i = 3; i < d.length; i += 4)
      if (d[i] < 128) {
        transparent = 0
        break
      }
  const first = transparent === 0 ? 1 : 0
  const palette: number[] = first ? [0, 0, 0] : []
  const exact = new Map<number, number>()
  let overflow = false
  for (let i = 0; i < d.length; i += 4) {
    if (gif && d[i + 3] < 128) continue
    const key = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]
    let idx = exact.get(key)
    if (idx === undefined) {
      idx = first + exact.size
      if (idx === colors) {
        overflow = true
        break
      }
      palette.push(d[i], d[i + 1], d[i + 2])
      exact.set(key, idx)
    }
    indices[i / 4] = idx
  }
  if (!overflow) return { palette, indices, transparent }
  palette.length = first * 3
  const bins = new Map<number, Bin>()
  for (let i = 0; i < d.length; i += 4) {
    if (gif && d[i + 3] < 128) continue
    const index = indexOf(d[i], d[i + 1], d[i + 2])
    let bin = bins.get(index)
    if (!bin) {
      bin = { index, r: 0, g: 0, b: 0, count: 0 }
      bins.set(index, bin)
    }
    bin.r += d[i]
    bin.g += d[i + 1]
    bin.b += d[i + 2]
    bin.count++
  }
  for (const bin of bins.values()) {
    bin.r /= bin.count
    bin.g /= bin.count
    bin.b /= bin.count
  }
  const boxes = [box([...bins.values()])]
  while (boxes.length < colors - first) {
    let idx = 0
    for (let i = 1; i < boxes.length; i++) if (boxes[i].score > boxes[idx].score) idx = i
    const current = boxes[idx]
    if (!current.score) break
    const sorted = current.bins.sort((a, b) => a[current.channel] - b[current.channel])
    let count = 0,
      mid = 0
    while (mid < sorted.length - 1 && count < current.total / 2) count += sorted[mid++].count
    boxes[idx] = box(sorted.slice(0, mid))
    boxes.push(box(sorted.slice(mid)))
  }
  const lookup = new Uint8Array(32768)
  for (const group of boxes) {
    let r = 0,
      g = 0,
      b = 0
    for (const bin of group.bins) {
      r += bin.r * bin.count
      g += bin.g * bin.count
      b += bin.b * bin.count
    }
    palette.push(byte(r / group.total), byte(g / group.total), byte(b / group.total))
  }
  // Median splits choose the palette. Reassign bins to their nearest representative
  // so two nearly identical colors on a split boundary stay visually close.
  for (const bin of bins.values()) {
    let best = Infinity
    for (let j = first * 3; j < palette.length; j += 3) {
      const distance =
        (bin.r - palette[j]) ** 2 + (bin.g - palette[j + 1]) ** 2 + (bin.b - palette[j + 2]) ** 2
      if (distance < best) {
        best = distance
        lookup[bin.index] = j / 3
      }
    }
  }
  for (let i = 0; i < d.length; i += 4)
    indices[i / 4] = gif && d[i + 3] < 128 ? 0 : lookup[indexOf(d[i], d[i + 1], d[i + 2])]
  return { palette, indices, transparent }
}
export function quantize(src: Raster, colors: number): Raster {
  const { palette, indices } = indexed(src, colors, false)
  const out = allocate(src.width, src.height)
  for (let i = 0; i < indices.length; i++) {
    for (let c = 0; c < 3; c++) out.data[4 * i + c] = palette[3 * indices[i] + c]
    out.data[4 * i + 3] = src.data[4 * i + 3]
  }
  return out
}
