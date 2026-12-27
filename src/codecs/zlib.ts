import { unzlibSync } from "fflate"
import { check, dataView, MAX_BYTES } from "../core.js"
function adler32(data: Uint8Array) {
  let a = 1,
    b = 0
  for (let i = 0; i < data.length;) {
    const end = Math.min(i + 5552, data.length)
    while (i < end) {
      a += data[i++]
      b += a
    }
    a %= 65521
    b %= 65521
  }
  return (b * 65536 + a) >>> 0
}

export function inflateExact(compressed: Uint8Array, size: number) {
  check(size <= MAX_BYTES + 2_000_000, "Inflated image exceeds byte limit", "LIMIT")
  check(compressed.length >= 6, "Missing compressed pixel data")
  const raw = unzlibSync(compressed, { out: new Uint8Array(size + 1) })
  check(
    raw.length === size && adler32(raw) === dataView(compressed).getUint32(compressed.length - 4),
    "Invalid compressed image data",
  )
  return raw
}
