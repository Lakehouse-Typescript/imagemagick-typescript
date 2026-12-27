import { decodeLzw } from "./lzw.js"
import {
  allocate,
  check,
  clone,
  concat,
  dataView,
  integer,
  MAX_BYTES,
  MAX_FRAMES,
  MAX_PIXELS,
  option,
  pixels,
  sameSize,
  validate,
  type Raster,
} from "../core.js"
import { indexed } from "../quantize.js"

export interface GifFrame extends Raster {
  /** Display time in hundredths of a second. */
  delay?: number
}
export interface GifOptions {
  /** NETSCAPE repetition count. Zero repeats indefinitely. */
  loop?: number
  delay?: number
  colors?: number
}
export function decodeGif(bytes: Uint8Array, limit = MAX_PIXELS, firstOnly = false) {
  check(
    bytes.length >= 13 && ["GIF89a", "GIF87a"].includes(String.fromCharCode(...bytes.subarray(0, 6))),
    "Invalid GIF signature",
  )
  const view = dataView(bytes)
  let pos = 6
  function take(n: number) {
    check(pos + n <= bytes.length, "Truncated GIF block")
    const start = pos
    pos += n
    return bytes.subarray(start, pos)
  }
  function octet() {
    check(pos < bytes.length, "Truncated GIF stream")
    return bytes[pos++]
  }
  function word() {
    const p = pos
    take(2)
    return view.getUint16(p, true)
  }
  function blocks() {
    const start = pos
    let length = 0
    for (let n = octet(); n; n = octet()) {
      length += n
      take(n)
    }
    const out = new Uint8Array(length)
    for (let p = start, i = 0; bytes[p];) {
      const n = bytes[p++]
      out.set(bytes.subarray(p, p + n), i)
      p += n
      i += n
    }
    return out
  }
  function palette(flags: number) {
    return flags & 128 ? take(3 * (2 << (flags & 7))) : undefined
  }
  const width = word(),
    height = word(),
    count = pixels(width, height, limit)
  const packed = octet(),
    bg = octet()
  octet()
  const global = palette(packed)
  const canvas = allocate(width, height),
    frames: GifFrame[] = []
  let delay = 0,
    disposal = 0,
    transparent = -1,
    loop: number | undefined
  function clearRect(x: number, y: number, w: number, h: number) {
    const p = bg * 3,
      solid = transparent === -1 && global && p < global.length
    for (let row = y; row < y + h; row++) {
      let k = (row * width + x) * 4
      if (!solid) canvas.data.fill(0, k, k + w * 4)
      else
        for (let i = 0; i < w; i++) {
          canvas.data[k++] = global![p]
          canvas.data[k++] = global![p + 1]
          canvas.data[k++] = global![p + 2]
          canvas.data[k++] = 255
        }
    }
  }
  while (true) {
    const marker = octet()
    if (marker === 0x3b) break
    if (marker === 0x21) {
      const label = octet()
      if (label === 0xf9) {
        check(octet() === 4, "Invalid GIF control extension")
        const flags = octet()
        disposal = (flags >> 2) & 7
        delay = word()
        const index = octet()
        transparent = flags & 1 ? index : -1
        check(octet() === 0, "Invalid GIF extension terminator")
      } else if (label === 0xff) {
        const name = String.fromCharCode(...take(octet())),
          data = blocks()
        if ((name === "NETSCAPE2.0" || name === "ANIMEXTS1.0") && data.length >= 3 && data[0] === 1)
          loop = data[1] | (data[2] << 8)
      } else blocks()
      continue
    }
    check(marker === 0x2c, "Unexpected GIF block")
    check(
      frames.length < MAX_FRAMES && count * (frames.length + 1) <= Math.min(MAX_PIXELS, limit),
      "GIF sequence exceeds pixel or frame limit",
      "LIMIT",
    )
    const x = word(),
      y = word(),
      w = word(),
      h = word(),
      flags = octet()
    check(w && h && x + w <= width && y + h <= height, "Invalid GIF frame bounds")
    const colors = palette(flags) ?? global
    check(colors, "Missing GIF palette")
    const bits = octet(),
      indices = decodeLzw(blocks(), bits, w * h)
    if (!frames.length) clearRect(0, 0, width, height)
    const previous = disposal === 3 ? canvas.data.slice() : undefined
    let index = 0
    for (const [first, step] of flags & 64
      ? [
          [0, 8],
          [4, 8],
          [2, 4],
          [1, 2],
        ]
      : [[0, 1]]) {
      for (let row = first; row < h; row += step)
        for (let col = 0; col < w; col++) {
          const color = indices[index++]
          if (color === transparent) continue
          const k = ((y + row) * width + x + col) * 4,
            p = color * 3
          check(p + 2 < colors.length, "Invalid GIF palette index")
          canvas.data[k] = colors[p]
          canvas.data[k + 1] = colors[p + 1]
          canvas.data[k + 2] = colors[p + 2]
          canvas.data[k + 3] = 255
        }
    }
    frames.push({ ...clone(canvas), delay })
    if (firstOnly) break
    if (disposal === 2) clearRect(x, y, w, h)
    if (previous) canvas.data.set(previous)
    disposal = 0
    delay = 0
    transparent = -1
  }
  check(frames.length, "GIF contains no frames")
  return { frames, loop }
}
function compress(indices: Uint8Array, bits: number) {
  const clear = 1 << bits,
    end = clear + 1
  const dictionary = new Map<number, number>()
  const out = new Uint8Array(Math.ceil(indices.length * 1.6) + 32)
  let next = end + 1,
    size = bits + 1,
    pos = 0,
    buffer = 0,
    used = 0
  function emit(code: number) {
    buffer |= code << used
    used += size
    while (used >= 8) {
      out[pos++] = buffer & 255
      buffer >>>= 8
      used -= 8
    }
    // The decoder adds a dictionary entry one code later than the encoder.
    if (next === 1 << size && size < 12) size++
  }
  emit(clear)
  let current = indices[0]
  for (let i = 1; i < indices.length; i++) {
    const key = (current << 8) | indices[i],
      match = dictionary.get(key)
    if (match !== undefined) {
      current = match
      continue
    }
    emit(current)
    if (next < 4096) dictionary.set(key, next++)
    else {
      emit(clear)
      dictionary.clear()
      next = end + 1
      size = bits + 1
    }
    current = indices[i]
  }
  emit(current)
  emit(end)
  if (used) out[pos++] = buffer
  const blocks = new Uint8Array(pos + Math.ceil(pos / 255) + 2)
  blocks[0] = bits
  for (let i = 0, k = 1; i < pos; i += 255) {
    const n = Math.min(pos - i, 255)
    blocks[k++] = n
    blocks.set(out.subarray(i, i + n), k)
    k += n
  }
  return blocks
}
export function encodeGif(frames: readonly GifFrame[], options: GifOptions = {}): Uint8Array {
  integer(frames.length, "Frame count", 1, MAX_FRAMES)
  const { width, height } = frames[0]
  check(
    width <= 65535 && height <= 65535 && width * height * frames.length <= MAX_PIXELS,
    "GIF exceeds dimension or pixel limit",
    "LIMIT",
  )
  const parts: Uint8Array[] = [
    Uint8Array.of(71, 73, 70, 56, 57, 97, width, width >> 8, height, height >> 8, 0x70, 0, 0),
  ]
  if (options.loop !== undefined) {
    const n = integer(options.loop, "Loop count", 0, 65535)
    parts.push(Uint8Array.of(33, 255, 11, ...new TextEncoder().encode("NETSCAPE2.0"), 3, 1, n, n >> 8, 0))
  }
  for (const frame of frames) {
    validate(frame)
    option(sameSize(frame, frames[0]), "GIF frames must have equal dimensions")
    const delay = integer(options.delay ?? frame.delay ?? 0, "Frame delay", 0, 65535)
    const { palette, indices, transparent } = indexed(frame, options.colors ?? 256, true)
    const bits = Math.max(1, Math.ceil(Math.log2(palette.length / 3)))
    const padded = new Uint8Array(3 << bits)
    padded.set(palette)
    parts.push(
      Uint8Array.of(
        33,
        249,
        4,
        8 + (transparent >= 0 ? 1 : 0),
        delay,
        delay >> 8,
        0,
        0,
        44,
        0,
        0,
        0,
        0,
        width,
        width >> 8,
        height,
        height >> 8,
        128 + bits - 1,
      ),
      padded,
      compress(indices, Math.max(2, bits)),
    )
  }
  parts.push(Uint8Array.of(59))
  const out = concat(parts)
  check(out.length <= MAX_BYTES, "GIF exceeds byte limit", "LIMIT")
  return out
}
