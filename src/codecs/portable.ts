import { allocate, byte, check, concat, dataView, luminance, pixels, type Raster } from "../core.js"

export type PortableFormat = "pbm" | "pgm" | "ppm" | "pam"
function white(b: number) {
  return b === 32 || (b >= 9 && b <= 13)
}
export function decodePortable(bytes: Uint8Array, limit: number): Raster {
  const kind = bytes[1] - 48
  check(bytes[0] === 80 && kind >= 1 && kind <= 7 && white(bytes[2]), "Invalid Netpbm signature")
  let pos = 2
  function token() {
    while (pos < bytes.length) {
      if (white(bytes[pos])) pos++
      else if (bytes[pos] === 35) while (pos < bytes.length && bytes[pos] !== 10 && bytes[pos] !== 13) pos++
      else break
    }
    const start = pos
    while (pos < bytes.length && !white(bytes[pos]) && bytes[pos] !== 35) pos++
    check(pos > start && pos - start < 128, "Invalid or missing Netpbm token")
    return String.fromCharCode(...bytes.subarray(start, pos))
  }
  function number() {
    const t = token()
    check(/^\d+$/.test(t), "Invalid Netpbm number")
    return Number(t)
  }
  let width = 0,
    height = 0,
    channels = 0,
    max = 0
  const mono = kind === 1 || kind === 4
  if (kind === 7) {
    for (let field = token(); field !== "ENDHDR"; field = token()) {
      if (field === "WIDTH") width = number()
      else if (field === "HEIGHT") height = number()
      else if (field === "DEPTH") channels = number()
      else if (field === "MAXVAL") max = number()
      else if (field === "TUPLTYPE") {
        check(
          [
            "BLACKANDWHITE",
            "BLACKANDWHITE_ALPHA",
            "GRAYSCALE",
            "GRAYSCALE_ALPHA",
            "RGB",
            "RGB_ALPHA",
          ].includes(token()),
          "Unsupported PAM tuple type",
          "UNSUPPORTED",
        )
      } else check(false, `Unsupported PAM field: ${field}`, "UNSUPPORTED")
    }
    check(channels >= 1 && channels <= 4, "Invalid PAM depth")
  } else {
    width = number()
    height = number()
    channels = kind % 3 === 0 ? 3 : 1
    max = mono ? 1 : number()
  }
  const count = pixels(width, height, limit)
  check(max > 0 && max <= 65535, "Invalid Netpbm maximum")
  const stride = Math.ceil(width / 8)
  if (kind >= 4) {
    check(white(bytes[pos]), "Missing Netpbm data separator")
    pos += bytes[pos] === 13 && bytes[pos + 1] === 10 ? 2 : 1
    const expected = kind === 4 ? height * stride : count * channels * (max >= 256 ? 2 : 1)
    check(bytes.length - pos >= expected, "Truncated Netpbm raster")
  } else check(bytes.length - pos >= count * channels, "Truncated ASCII Netpbm raster")
  const result = allocate(width, height),
    out = result.data
  function sample() {
    const v = kind < 4 ? number() : max < 256 ? bytes[pos++] : (bytes[pos++] << 8) | bytes[pos++]
    check(v <= max, "Netpbm sample exceeds maximum")
    return byte(((mono ? 1 - v : v) * 255) / max)
  }
  for (let i = 0, k = 0; i < count; i++, k += 4) {
    const gray =
      kind === 4
        ? (bytes[pos + Math.floor(i / width) * stride + ((i % width) >>> 3)] >> (7 - ((i % width) % 8))) & 1
          ? 0
          : 255
        : sample()
    out[k] = gray
    out[k + 1] = channels < 3 ? gray : sample()
    out[k + 2] = channels < 3 ? gray : sample()
    out[k + 3] = channels % 2 === 0 ? sample() : 255
  }
  return result
}
export function encodePortable(src: Raster, format: PortableFormat) {
  const { width, height, data } = src
  const channels = format === "ppm" ? 3 : format === "pgm" ? 1 : format === "pam" ? 4 : 0
  const header =
    format === "pam"
      ? `P7\nWIDTH ${width}\nHEIGHT ${height}\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n`
      : `P${channels === 3 ? 6 : channels === 1 ? 5 : 4}\n${width} ${height}\n` + (channels ? "255\n" : "")
  const bytes = new TextEncoder().encode(header)
  if (channels === 4) return concat([bytes, data])
  const stride = Math.ceil(width / 8)
  const out = new Uint8Array(bytes.length + height * (channels ? width * channels : stride))
  out.set(bytes)
  for (let y = 0, i = 0, k = bytes.length; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      if (channels === 3) {
        out[k++] = data[i]
        out[k++] = data[i + 1]
        out[k++] = data[i + 2]
      } else {
        const v = luminance(data[i], data[i + 1], data[i + 2])
        if (channels === 1) out[k++] = byte(v)
        else if (v < 127.5) out[k + y * stride + (x >>> 3)] |= 128 >>> (x % 8)
      }
    }
  }
  return out
}

export function decodeBmp(bytes: Uint8Array, limit: number): Raster {
  check(bytes.length >= 54 && bytes[0] === 66 && bytes[1] === 77, "Invalid BMP header")
  const v = dataView(bytes)
  const start = v.getUint32(10, true),
    dib = v.getUint32(14, true),
    width = v.getInt32(18, true),
    h = v.getInt32(22, true),
    height = Math.abs(h)
  const depth = v.getUint16(28, true),
    compression = v.getUint32(30, true)
  check(dib >= 40 && start >= 14 + dib && v.getUint16(26, true) === 1, "Invalid BMP layout")
  pixels(width, height, limit)
  const masks = depth === 32 && (compression === 3 || compression === 6)
  check(
    (compression === 0 && [1, 4, 8, 24, 32].includes(depth)) || masks,
    "Unsupported BMP depth or compression",
    "UNSUPPORTED",
  )
  const stride = Math.ceil((width * depth) / 32) * 4
  check(start + stride * height <= bytes.length, "Truncated BMP raster")
  let alpha = false
  if (masks) {
    check(
      start >= 66 &&
        v.getUint32(54, true) === 0xff0000 &&
        v.getUint32(58, true) === 0xff00 &&
        v.getUint32(62, true) === 0xff,
      "Unsupported BMP channel masks",
      "UNSUPPORTED",
    )
    alpha = start >= 70 && v.getUint32(66, true) === 0xff000000
  }
  const paletteSize = depth <= 8 ? v.getUint32(46, true) || 1 << depth : 0
  check(14 + dib + paletteSize * 4 <= start, "Truncated BMP palette")
  const result = allocate(width, height),
    out = result.data
  for (let y = 0, k = 0; y < height; y++) {
    const row = start + (h < 0 ? y : height - y - 1) * stride
    for (let x = 0; x < width; x++) {
      let p = row + ((x * depth) >>> 3)
      if (depth <= 8) {
        const index = (bytes[p] >>> (8 - depth - ((x * depth) % 8))) & ((1 << depth) - 1)
        check(index < paletteSize, "Invalid BMP palette index")
        p = 14 + dib + index * 4
      }
      out[k++] = bytes[p + 2]
      out[k++] = bytes[p + 1]
      out[k++] = bytes[p]
      out[k++] = alpha ? bytes[p + 3] : 255
    }
  }
  return result
}
export function encodeBmp({ width, height, data }: Raster) {
  // BITMAPV4HEADER makes the fourth channel explicit for readers that ignore unused BGRX bytes.
  const start = 122,
    out = new Uint8Array(start + data.length),
    v = dataView(out)
  function word(pos: number, value: number) {
    v.setUint32(pos, value, true)
  }
  out.set([66, 77])
  word(2, out.length)
  word(10, start)
  word(14, 108)
  word(18, width)
  word(22, height)
  v.setUint16(26, 1, true)
  v.setUint16(28, 32, true)
  word(30, 3)
  word(34, data.length)
  word(54, 0xff0000)
  word(58, 0xff00)
  word(62, 0xff)
  word(66, 0xff000000)
  word(70, 0x73524742)
  for (let y = height - 1, k = start; y >= 0; y--)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      out[k++] = data[i + 2]
      out[k++] = data[i + 1]
      out[k++] = data[i]
      out[k++] = data[i + 3]
    }
  return out
}
