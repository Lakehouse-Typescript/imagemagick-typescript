import { inflateExact } from "./zlib.js"
import { zlibSync } from "fflate"
import { allocate, byte, check, concat, dataView, MAX_BYTES, pixels, type Raster } from "../core.js"
export const pngSignature = Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)

const table = Uint32Array.from({ length: 256 }, (_, i) => {
  let crc = i
  for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  return crc
})
function crc32(data: Uint8Array) {
  let crc = -1
  for (const value of data) crc = (crc >>> 8) ^ table[(crc ^ value) & 255]
  return (crc ^ -1) >>> 0
}
function chunk(name: string, data: Uint8Array) {
  const out = new Uint8Array(12 + data.length),
    view = dataView(out)
  view.setUint32(0, data.length)
  for (let i = 0; i < 4; i++) out[i + 4] = name.charCodeAt(i)
  out.set(data, 8)
  view.setUint32(data.length + 8, crc32(out.subarray(4, -4)))
  return out
}
function paeth(left: number, up: number, corner: number) {
  const pa = Math.abs(up - corner),
    pb = Math.abs(left - corner),
    pc = Math.abs(left + up - 2 * corner)
  return pa <= pb && pa <= pc ? left : pb <= pc ? up : corner
}
function predict(filter: number, left: number, up: number, corner: number) {
  switch (filter) {
    case 0:
      return 0
    case 1:
      return left
    case 2:
      return up
    case 3:
      return (left + up) >>> 1
    default:
      return paeth(left, up, corner)
  }
}
// PNG scores the absolute value of each residual as a signed byte.
function cost(delta: number) {
  return Math.abs((delta << 24) >> 24)
}
function chooseFilter(data: Uint8Array, start: number, stride: number) {
  let none = 0,
    sub = 0,
    up = 0,
    average = 0,
    adaptive = 0
  for (let i = 0; i < stride; i++) {
    const k = start + i,
      value = data[k]
    const left = i >= 4 ? data[k - 4] : 0
    const above = start ? data[k - stride] : 0
    const corner = start && i >= 4 ? data[k - stride - 4] : 0
    none += cost(value)
    sub += cost(value - left)
    up += cost(value - above)
    average += cost(value - ((left + above) >>> 1))
    adaptive += cost(value - paeth(left, above, corner))
  }
  // Preserve the first filter on a tie.
  const best = Math.min(none, sub, up, average, adaptive)
  return best === none ? 0 : best === sub ? 1 : best === up ? 2 : best === average ? 3 : 4
}
export function encodePng({ width, height, data }: Raster) {
  const header = new Uint8Array(13)
  const view = dataView(header)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header[8] = 8
  header[9] = 6
  const stride = 4 * width
  const raw = new Uint8Array((stride + 1) * height)
  for (let y = 0; y < height; y++) {
    const start = y * stride,
      dst = y * (stride + 1)
    if (y) {
      // Equal rows have zero Up residual. Only a fully zero row ties
      // with the earlier None or Sub filter. The raw buffer starts at zero.
      let i = 0,
        nonzero = 0
      while (i < stride && data[start + i] === data[start + i - stride]) {
        nonzero |= data[start + i++]
      }
      if (i === stride) {
        raw[dst] = nonzero ? 2 : 0
        continue
      }
    }
    const filter = chooseFilter(data, start, stride)
    raw[dst] = filter
    if (filter === 0) {
      raw.set(data.subarray(start, start + stride), dst + 1)
      continue
    }
    for (let i = 0; i < stride; i++) {
      const k = start + i
      raw[dst + 1 + i] =
        data[k] -
        predict(
          filter,
          i >= 4 ? data[k - 4] : 0,
          y ? data[k - stride] : 0,
          y && i >= 4 ? data[k - stride - 4] : 0,
        )
    }
  }
  return concat([
    pngSignature,
    chunk("IHDR", header),
    chunk("IDAT", zlibSync(raw)),
    chunk("IEND", new Uint8Array()),
  ])
}

// Each Adam7 pass has an independent scanline predictor and byte padding.
const adam7 = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
]
export function decodePng(bytes: Uint8Array, limit: number): Raster {
  const view = dataView(bytes)
  check(
    pngSignature.every((v, i) => bytes[i] === v),
    "Invalid PNG signature",
  )
  const chunks: Uint8Array[] = []
  let header: Uint8Array | undefined, palette: Uint8Array | undefined, alpha: Uint8Array | undefined
  let ended = false,
    finishedData = false
  for (let pos = 8; pos < bytes.length;) {
    check(pos + 12 <= bytes.length, "Truncated PNG chunk")
    const length = view.getUint32(pos),
      end = pos + 8 + length
    check(end + 4 <= bytes.length, "Truncated PNG data")
    const name = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8))
    const data = bytes.subarray(pos + 8, end)
    check(crc32(bytes.subarray(pos + 4, end)) === view.getUint32(end), `Invalid PNG ${name} checksum`)
    check(header || name === "IHDR", "Missing PNG header")
    if (name !== "IDAT" && chunks.length) finishedData = true
    if (name === "IHDR") {
      check(!header && length === 13, "Invalid PNG header")
      header = data
    } else if (name === "PLTE") {
      check(
        !palette && !chunks.length && length > 0 && length % 3 === 0 && length <= 768,
        "Invalid PNG palette",
      )
      palette = data
    } else if (name === "tRNS") {
      check(!alpha && !chunks.length, "Invalid PNG transparency")
      alpha = data
    } else if (name === "IDAT") {
      check(!finishedData && chunks.length < 65536, "Invalid PNG data chunks")
      chunks.push(data)
    } else if (name === "IEND") {
      check(!length, "Invalid PNG end chunk")
      ended = true
      break
    } else check((bytes[pos + 4] & 32) !== 0, `Unknown critical PNG chunk: ${name}`, "UNSUPPORTED")
    pos = end + 4
  }
  check(header && ended && chunks.length, "Incomplete PNG stream")
  const width = dataView(header).getUint32(0),
    height = dataView(header).getUint32(4)
  pixels(width, height, limit)
  const depth = header[8],
    type = header[9],
    interlace = header[12]
  const channels = [1, 0, 3, 1, 2, 0, 4][type]
  check(
    channels &&
      [1, 2, 4, 8, 16].includes(depth) &&
      (depth >= 8 || channels === 1) &&
      !(type === 3 && depth === 16),
    "Invalid PNG color type or depth",
  )
  check(header[10] === 0 && header[11] === 0 && interlace <= 1, "Invalid PNG coding method")
  if (type === 3) check(palette && palette.length <= 3 * (1 << depth), "Invalid indexed PNG palette")
  if (alpha)
    check(
      (type === 3 && alpha.length <= palette!.length / 3) ||
        (type === 0 && alpha.length === 2) ||
        (type === 2 && alpha.length === 6),
      "Invalid PNG transparency",
    )
  const passes = (interlace ? adam7 : [[0, 0, 1, 1]])
    .map(([x, y, dx, dy]) => {
      const cols = Math.ceil((width - x) / dx),
        rows = Math.ceil((height - y) / dy)
      return { x, y, dx, dy, cols, rows, stride: Math.ceil((cols * channels * depth) / 8) }
    })
    .filter((p) => p.cols > 0 && p.rows > 0)
  const size = passes.reduce((sum, p) => sum + (p.stride + 1) * p.rows, 0)
  check(size <= MAX_BYTES + height * 2, "Inflated PNG exceeds size limit", "LIMIT")
  const raw = inflateExact(concat(chunks), size)
  const result = allocate(width, height),
    out = result.data
  const step = Math.ceil((channels * depth) / 8),
    mask = 2 ** depth - 1
  const transparent =
    alpha && type !== 3
      ? Array.from({ length: channels }, (_, i) => dataView(alpha).getUint16(2 * i))
      : undefined
  const values = [0, 0, 0, 0]
  let pos = 0
  for (const pass of passes) {
    const { stride, cols, rows } = pass
    for (let row = 0; row < rows; row++) {
      const filter = raw[pos++]
      check(filter <= 4, "Invalid PNG filter")
      const prev = pos - stride - 1
      if (filter === 2) {
        if (row) for (let i = 0; i < stride; i++) raw[pos + i] += raw[prev + i]
      } else if (filter !== 0) {
        for (let i = 0; i < stride; i++) {
          raw[pos + i] += predict(
            filter,
            i >= step ? raw[pos + i - step] : 0,
            row ? raw[prev + i] : 0,
            row && i >= step ? raw[prev + i - step] : 0,
          )
        }
      }
      if (type === 6 && depth === 8 && pass.dx === 1) {
        out.set(raw.subarray(pos, pos + stride), (pass.y + row * pass.dy) * width * 4)
        pos += stride
        continue
      }
      for (let col = 0; col < cols; col++) {
        const k = ((pass.y + row * pass.dy) * width + pass.x + col * pass.dx) * 4
        for (let c = 0; c < channels; c++) {
          const bit = (col * channels + c) * depth,
            p = pos + (bit >>> 3)
          values[c] = depth === 16 ? (raw[p] << 8) | raw[p + 1] : (raw[p] >>> (8 - depth - (bit % 8))) & mask
        }
        if (type === 3) {
          const index = values[0]
          check(index * 3 + 2 < palette!.length, "Invalid PNG palette index")
          for (let c = 0; c < 3; c++) out[k + c] = palette![index * 3 + c]
          out[k + 3] = alpha?.[index] ?? 255
        } else {
          for (let c = 0; c < 3; c++) out[k + c] = byte((values[channels < 3 ? 0 : c] * 255) / mask)
          out[k + 3] =
            channels % 2 === 0
              ? byte((values[channels - 1] * 255) / mask)
              : transparent?.every((v, i) => values[i] === v)
                ? 0
                : 255
        }
      }
      pos += stride
    }
  }
  return result
}
