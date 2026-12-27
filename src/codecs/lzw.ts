import { check } from "../core.js"

export function decodeLzw(data: Uint8Array, bits: number, count: number, tiff = false) {
  check(bits >= 2 && bits <= 8, "Invalid LZW code size")
  const clear = 1 << bits,
    end = clear + 1,
    out = new Uint8Array(count)
  const prefix = new Uint16Array(4096),
    suffix = new Uint8Array(4096),
    stack = new Uint8Array(4097)
  let size = bits + 1,
    next = end + 1,
    previous = -1,
    first = 0,
    bit = 0,
    pos = 0
  while (bit + size <= data.length * 8) {
    const i = bit >>> 3
    // TIFF packs high bits first and increases the code width one symbol earlier than GIF.
    const packed = tiff
      ? ((data[i] << 16) | (data[i + 1] << 8) | data[i + 2]) >>> (24 - size - (bit % 8))
      : (data[i] | (data[i + 1] << 8) | (data[i + 2] << 16)) >>> (bit % 8)
    const code = packed & ((1 << size) - 1)
    bit += size
    if (code === end) break
    if (code === clear) {
      size = bits + 1
      next = end + 1
      previous = -1
      continue
    }
    check(code < next || (code === next && previous >= 0), "Invalid LZW code")
    let k = code,
      top = 0
    if (code === next) {
      stack[top++] = first
      k = previous
    }
    while (k >= clear) {
      check(k > end && k < next && top < 4096, "Invalid LZW dictionary chain")
      stack[top++] = suffix[k]
      k = prefix[k]
    }
    first = k
    stack[top++] = first
    check(pos + top <= count, "LZW image data exceeds dimensions")
    while (top) out[pos++] = stack[--top]
    if (previous !== -1 && next < 4096) {
      prefix[next] = previous
      suffix[next++] = first
      if (next === (1 << size) - (tiff ? 1 : 0) && size < 12) size++
    }
    previous = code
  }
  check(pos === count, "Truncated LZW image data")
  return out
}
