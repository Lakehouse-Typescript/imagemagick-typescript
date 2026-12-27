import {
  allocate,
  byte,
  check,
  dataView,
  integer,
  MAX_BYTES,
  MAX_FRAMES,
  MAX_PIXELS,
  pixels,
  validate,
  type Raster,
} from "../core.js"
import { decodeLzw } from "./lzw.js"
import { inflateExact } from "./zlib.js"

function unpackBits(input: Uint8Array, size: number) {
  const output = new Uint8Array(size)
  let pos = 0
  for (let i = 0; i < input.length && pos < size;) {
    const run = input[i++]
    if (run === 128) continue
    const n = run < 128 ? run + 1 : 257 - run
    check(pos + n <= size && i + (run < 128 ? n : 1) <= input.length, "Invalid TIFF PackBits run")
    if (run < 128) {
      output.set(input.subarray(i, i + n), pos)
      i += n
    } else output.fill(input[i++], pos, pos + n)
    pos += n
  }
  check(pos === size, "Truncated TIFF PackBits strip")
  return output
}
function readStrip(input: Uint8Array, compression: number, size: number) {
  check(size <= MAX_BYTES, "TIFF strip exceeds byte limit", "LIMIT")
  switch (compression) {
    case 1:
      check(input.length >= size, "Truncated TIFF strip")
      return input.subarray(0, size)
    case 5:
      return decodeLzw(input, 8, size, true)
    case 8:
    case 32946:
      return inflateExact(input, size)
    case 32773:
      return unpackBits(input, size)
    default:
      throw new Error(`Unsupported TIFF compression: ${compression}`)
  }
}
interface Page extends Raster {
  orientation: number
}
export function decodeTiff(input: Uint8Array, limit: number, firstOnly: boolean) {
  const v = dataView(input),
    le = input[0] === 73
  check(
    input.length >= 8 && (le || input[0] === 77) && input[1] === input[0] && v.getUint16(2, le) === 42,
    "Invalid TIFF signature",
  )
  const u16 = (p: number) => v.getUint16(p, le),
    u32 = (p: number) => v.getUint32(p, le)
  const pages: Page[] = [],
    seen = new Set<number>()
  let total = 0
  for (let ifd = u32(4); ifd;) {
    check(!seen.has(ifd) && ifd + 2 <= input.length, "Invalid TIFF directory chain")
    seen.add(ifd)
    check(pages.length < MAX_FRAMES, "Too many TIFF pages", "LIMIT")
    const count = u16(ifd)
    check(ifd + 2 + count * 12 + 4 <= input.length, "Truncated TIFF directory")
    const fields = new Map<number, number>()
    for (let i = 0, p = ifd + 2; i < count; i++, p += 12) fields.set(u16(p), p)
    function values(tag: number, max = 1): number[] {
      const p = fields.get(tag)
      if (p === undefined) return []
      const type = u16(p + 2),
        n = u32(p + 4),
        size = type === 3 ? 2 : type === 4 ? 4 : 0
      check(size && n > 0 && n <= max, `Invalid TIFF field ${tag}`)
      const start = n * size <= 4 ? p + 8 : u32(p + 8)
      check(start + n * size <= input.length, `Truncated TIFF field ${tag}`)
      return Array.from({ length: n }, (_, i) => (size === 2 ? u16(start + i * 2) : u32(start + i * 4)))
    }
    const field = (tag: number, fallback: number) => values(tag)[0] ?? fallback
    const width = field(256, 0),
      height = field(257, 0),
      samples = field(277, 1)
    total += pixels(width, height, limit)
    check(total <= limit, "TIFF sequence exceeds pixel limit", "LIMIT")
    const bits = values(258, 4),
      depth = bits[0] ?? 1,
      photo = field(262, 1),
      compression = field(259, 1)
    const channels = photo === 2 ? 3 : 1,
      alpha = samples === channels + 1 ? field(338, 2) : 0
    const predictor = field(317, 1),
      orientation = field(274, 1),
      rows = field(278, height)
    check(
      [1, 5, 8, 32946, 32773].includes(compression),
      `Unsupported TIFF compression: ${compression}`,
      "UNSUPPORTED",
    )
    check(
      photo <= 3 &&
        (samples === channels || samples === channels + 1) &&
        [0, 1, 2].includes(alpha) &&
        [1, 2, 4, 8, 16].includes(depth) &&
        bits.every((n) => n === depth) &&
        values(339, 4).every((n) => n === 1),
      "Unsupported TIFF color or sample layout",
      "UNSUPPORTED",
    )
    check(
      field(284, 1) === 1 && field(266, 1) === 1 && [1, 2].includes(predictor) && !fields.has(324),
      "Expected interleaved TIFF strips",
      "UNSUPPORTED",
    )
    check(orientation >= 1 && orientation <= 8 && rows > 0, "Invalid TIFF page geometry")
    const stripCount = Math.ceil(height / rows)
    const offsets = values(273, stripCount),
      lengths = values(279, stripCount)
    check(offsets.length === stripCount && lengths.length === stripCount, "Invalid TIFF strip table")
    const stride = Math.ceil((width * depth * samples) / 8)
    const range = 2 ** depth - 1,
      palette = values(320, 3 * (range + 1))
    if (photo === 3) check(palette.length === 3 * (range + 1), "Invalid TIFF color map")
    const image = allocate(width, height),
      out = image.data
    for (let strip = 0; strip < stripCount; strip++) {
      const pos = offsets[strip],
        end = pos + lengths[strip]
      const n = Math.min(rows, height - strip * rows)
      check(end <= input.length, "Truncated TIFF strip data")
      const data = readStrip(input.subarray(pos, end), compression, stride * n),
        view = dataView(data)
      for (let y = 0; y < n; y++) {
        const sample = [0, 0, 0, 0]
        let k = (strip * rows + y) * width * 4
        for (let x = 0; x < width; x++, k += 4) {
          for (let c = 0; c < samples; c++) {
            const bit = (x * samples + c) * depth,
              p = y * stride + (bit >>> 3)
            const value = depth === 16 ? view.getUint16(p, le) : (data[p] >>> (8 - depth - (bit % 8))) & range
            sample[c] = predictor === 2 ? (sample[c] + value) & range : value
          }
          const a = alpha ? sample[channels] / range : 1
          for (let c = 0; c < 3; c++) {
            const v =
              photo === 3
                ? palette[c * (range + 1) + sample[0]] / 65535
                : photo === 2
                  ? sample[c] / range
                  : photo === 0
                    ? 1 - sample[0] / range
                    : sample[0] / range
            out[k + c] = byte((255 * v) / (alpha === 1 && a ? a : 1))
          }
          out[k + 3] = byte(a * 255)
        }
      }
    }
    pages.push({ ...image, orientation })
    if (firstOnly) break
    ifd = u32(ifd + 2 + count * 12)
  }
  check(pages.length, "TIFF contains no pages")
  return pages
}

/** Classic little-endian TIFF with one interleaved straight-alpha strip per page. */
export function encodeTiff(pages: readonly Raster[]) {
  integer(pages.length, "TIFF page count", 1, MAX_FRAMES)
  const tags = 15,
    directorySize = 2 + 12 * tags + 4,
    overhead = directorySize + 8 + 16
  let bytes = 8
  for (const page of pages) {
    validate(page)
    bytes += overhead + page.data.length
  }
  check(bytes <= Math.min(MAX_PIXELS * 4, MAX_BYTES), "TIFF output exceeds byte limit", "LIMIT")
  const out = new Uint8Array(bytes),
    view = dataView(out)
  const u16 = (p: number, n: number) => view.setUint16(p, n, true),
    u32 = (p: number, n: number) => view.setUint32(p, n, true)
  out.set([73, 73, 42, 0, 8, 0, 0, 0])
  let ifd = 8
  for (const page of pages) {
    const extra = ifd + directorySize,
      pixels = ifd + overhead,
      next = pixels + page.data.length
    u16(ifd, tags)
    let p = ifd + 2
    function field(tag: number, type: number, value: number, count = 1) {
      u16(p, tag)
      u16(p + 2, type)
      u32(p + 4, count)
      u32(p + 8, value)
      p += 12
    }
    field(256, 4, page.width)
    field(257, 4, page.height)
    field(258, 3, extra, 4)
    field(259, 3, 1)
    field(262, 3, 2)
    field(273, 4, pixels)
    field(274, 3, 1)
    field(277, 3, 4)
    field(278, 4, page.height)
    field(279, 4, page.data.length)
    field(282, 5, extra + 8)
    field(283, 5, extra + 16)
    field(284, 3, 1)
    field(296, 3, 2)
    field(338, 3, 2)
    u32(p, next === bytes ? 0 : next)
    for (let i = 0; i < 4; i++) u16(extra + 2 * i, 8)
    for (const i of [8, 16]) {
      u32(extra + i, 72)
      u32(extra + i + 4, 1)
    }
    out.set(page.data, pixels)
    ifd = next
  }
  return out
}
