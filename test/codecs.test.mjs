import test from "node:test"
import assert from "node:assert/strict"
import { inflateSync } from "node:zlib"
import {
  createImage,
  decode,
  decodeSequence,
  detectFormat,
  encode,
  encodeGif,
  encodeSequence,
  fromRGBA,
  identify,
  Image,
  MagickError,
  parseFormat,
} from "imagemagick-typescript"

function pixels(width, height, alpha = true) {
  const data = new Uint8Array(width * height * 4)
  let v = 42
  for (let i = 0; i < data.length; i++) {
    v = (Math.imul(v, 1664525) + 1013904223) >>> 0
    data[i] = !alpha && i % 4 === 3 ? 255 : v >>> 24
  }
  return fromRGBA(width, height, data)
}
const rgb = pixels(13, 7, false),
  rgba = pixels(17, 15)
test("RGBA codecs preserve deterministic random samples and subarray offsets", () => {
  for (const image of [rgba, createImage(1, 1, "#ff001180"), pixels(1, 57), pixels(53, 1)]) {
    for (const format of ["png", "bmp", "pam"]) {
      const encoded = encode(image, format)
      const prefixed = Buffer.concat([Buffer.alloc(37), encoded, Buffer.alloc(7)])
      const bytes = prefixed.subarray(37, 37 + encoded.length)
      assert.equal(detectFormat(bytes), format)
      assert.equal(identify(bytes).format, format)
      const result = decode(bytes)
      assert.deepEqual(result.data, image.data, format)
      assert.deepEqual(
        decode(encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength)).data,
        image.data,
      )
    }
  }
})
test("PNG filters preserve signed byte costs and select the first tied predictor", () => {
  const row = [255, 128, 129, 1, 254, 127, 130, 2]
  const data = Uint8Array.from([...Array(8).fill(0), ...row, ...row])
  const png = fromRGBA(2, 3, data).encode("png")
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength)
  const rows = inflateSync(png.subarray(41, 41 + view.getUint32(33)))
  assert.deepEqual(
    [...rows],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 255, 128, 129, 1, 255, 255, 1, 1, 2, 0, 0, 0, 0, 0, 0, 0, 0],
  )
})
test("Adam7 RGBA rows retain channel values, alpha and row order", () => {
  const png = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAMAAAACCAYAAAHqc1aMAAAAH0lEQVQI12OQnyHYxfA84WYQA3PN1zzG0y57zZ5AAQCmVQ7KgOPsjQAAAABJRU5ErkJggg==",
    "base64",
  )
  const image = decode(png)
  const expected = Uint8Array.from({ length: 24 }, (_, i) => i * 121 + 31)
  assert.deepEqual(image.data, expected)
})
test("raw RGB, RGBA and grayscale accept explicit dimensions and own bytes", () => {
  for (const format of ["rgb", "rgba", "gray"]) {
    const options = { format, width: 13, height: 7 }
    const bytes = rgb.encode(format)
    const result = decode(bytes, options)
    bytes.fill(0)
    assert.deepEqual(result.data, format === "gray" ? rgb.grayscale().data : rgb.data)
    assert.throws(() => decode(bytes, { format }), { code: "INVALID_ARGUMENT" })
    assert.throws(() => decode(bytes.subarray(1), options), { code: "INVALID_DATA" })
  }
})
test("Netpbm binary and text modes support comments, padding, small max values and 16-bit samples", () => {
  for (const [input, values] of [
    ["P1\n3 1\n1 0 1\n", [0, 255, 0]],
    ["P2\n# comment\n2 1\n15\n4 15\n", [68, 255]],
    ["P3\n2 1\n255\n1 2 3 4 5 6\n", [1, 4]],
    [Buffer.concat([Buffer.from("P4\n3 2\n"), Buffer.from([0xa0, 0x40])]), [0, 255, 0, 255, 0, 255]],
    [Buffer.concat([Buffer.from("P5\n2 1\n65535\n"), Buffer.from([0, 1, 0x80, 0])]), [0, 128]],
    [Buffer.concat([Buffer.from("P6\r\n2 1\r\n255\r\n"), Buffer.from([32, 0, 0, 10, 10, 10])]), [32, 10]],
    [
      Buffer.concat([
        Buffer.from("P7\nWIDTH 1\nHEIGHT 1\nDEPTH 2\nMAXVAL 255\nTUPLTYPE GRAYSCALE_ALPHA\nENDHDR\n"),
        Buffer.from([10, 123]),
      ]),
      [10],
    ],
  ]) {
    const image = decode(Buffer.from(input))
    assert.deepEqual(Array.from(image.data.filter((_, i) => i % 4 === 0)), values)
  }
  assert.deepEqual(decode(rgb.encode("pnm")).data, rgb.data)
  assert.deepEqual(decode(rgb.encode("pgm")).data, rgb.grayscale().data)
  assert.deepEqual(decode(rgb.encode("pbm")).data, rgb.threshold().data)
  assert.deepEqual(
    decode(createImage(1, 1, "none").encode("ppm", { background: "lime" })).pixel(0, 0),
    [0, 255, 0, 255],
  )
})
test("BMP top-down 24-bit rows respect stride padding", () => {
  const data = Buffer.alloc(62)
  data.write("BM")
  data.writeUInt32LE(data.length, 2)
  data.writeUInt32LE(54, 10)
  data.writeUInt32LE(40, 14)
  data.writeInt32LE(1, 18)
  data.writeInt32LE(-2, 22)
  data.writeUInt16LE(1, 26)
  data.writeUInt16LE(24, 28)
  data.set([1, 2, 3, 99, 4, 5, 6, 99], 54)
  assert.deepEqual([...decode(data).data], [3, 2, 1, 255, 6, 5, 4, 255])
})
test("JPEG quality, flattening and EXIF orientation survive the bytes-to-image workflow", () => {
  const image = Image.gradient(24, 16, "navy", "orange", "horizontal")
  const encoded = image.encode("jpg", { quality: 96 })
  assert.equal(parseFormat("JPG"), "jpeg")
  assert.ok(decode(encoded).compare(image).rmse < 0.02)
  const matte = decode(createImage(8, 8, "none").encode("jpeg", { background: "red" }))
  assert.ok(matte.pixel(0, 0)[0] > 250)
  for (const le of [true, false]) {
    const exif = Buffer.alloc(36)
    exif.set([255, 225, 0, 34])
    exif.write("Exif\0\0", 4)
    const view = new DataView(exif.buffer, exif.byteOffset + 10)
    exif.write(le ? "II" : "MM", 10)
    view.setUint16(2, 42, le)
    view.setUint32(4, 8, le)
    view.setUint16(8, 1, le)
    view.setUint16(10, 274, le)
    view.setUint16(12, 3, le)
    view.setUint32(14, 1, le)
    view.setUint16(18, 6, le)
    const oriented = decode(Buffer.concat([encoded.subarray(0, 2), exif, encoded.subarray(2)]))
    assert.equal(oriented.orientation, 6)
    assert.deepEqual(oriented.autoOrient().data, decode(encoded).rotate(90).data)
    assert.equal(oriented.strip().orientation, 1)
    assert.equal(oriented.autoOrient().autoOrient().width, 16)
  }
  assert.throws(() => image.encode("jpeg", { quality: 101 }), { code: "INVALID_ARGUMENT" })
})
test("GIF preserves local palettes, transparency, delay and repetition", () => {
  const first = createImage(9, 7, "none").draw({ type: "rectangle", from: [1, 1], to: [3, 3], fill: "lime" })
  const second = first.flop().replaceColor("lime", "red")
  const input = encodeGif(
    [
      { ...first, delay: 5 },
      { ...second, delay: 17 },
    ],
    { loop: 3 },
  )
  const { frames, loop } = decodeSequence(input)
  assert.equal(loop, 3)
  assert.deepEqual(
    frames.map((f) => f.delay),
    [5, 17],
  )
  assert.deepEqual(frames[0].data, first.data)
  assert.deepEqual(frames[1].data, second.data)
  assert.deepEqual(decode(input).data, first.data)
  const restored = decodeSequence(encodeSequence({ frames, loop }))
  assert.deepEqual(
    restored.frames.map((f) => f.delay),
    [5, 17],
  )
  assert.equal(restored.loop, 3)
  assert.throws(() => decodeSequence(input, { maxPixels: 64 }), { code: "LIMIT" })
  assert.throws(() => encodeGif([first, rgb]), { code: "INVALID_ARGUMENT" })
  assert.throws(() => encodeGif([]), { code: "INVALID_ARGUMENT" })
})
test("GIF LZW grows, resets, preserves exact palettes and bounds quantization", () => {
  const data = pixels(400, 150, false)
  const gray = data.grayscale()
  assert.deepEqual(decode(gray.encode("gif")).data, gray.data)
  const limited = decode(data.encode("gif", { colors: 32 }))
  assert.ok(new Set(new Uint32Array(limited.data.buffer)).size <= 32)
  const palette = fromRGBA(3, 1, Uint8Array.of(255, 0, 0, 255, 254, 0, 0, 255, 0, 0, 0, 0))
  assert.deepEqual(decode(palette.encode("gif", { colors: 3 })).data, palette.data)
})
test("bad signatures, impossible dimensions, short inputs and inconsistent data fail clearly", () => {
  assert.throws(() => decode(new Uint8Array()), { code: "INVALID_DATA" })
  assert.throws(() => decode(Uint8Array.of(123, 0)), { code: "UNSUPPORTED" })
  assert.throws(() => decode(Buffer.from("P2\n1 1\n3\n4")), { code: "INVALID_DATA" })
  assert.throws(() => decode(Buffer.from("P6\n500000 500000\n255\n")), { code: "LIMIT" })
  assert.throws(() => decode(Buffer.from("P6\n0 1\n255\n")), { code: "INVALID_DATA" })
  assert.throws(() => decode(Buffer.from("P6\n1 1\n255\nabc"), { format: "png" }), { code: "INVALID_DATA" })
  assert.throws(() => encode({ ...rgb, width: 2 }, "png"), { code: "INVALID_ARGUMENT" })
  for (const format of ["png", "bmp", "pbm", "pgm", "ppm", "pam", "gif", "jpeg"]) {
    const bytes = rgb.encode(format)
    assert.throws(() => decode(bytes.subarray(0, Math.floor(bytes.length / 2))), MagickError, format)
    assert.throws(() => decode(bytes, { maxPixels: 16 }), { code: "LIMIT" }, format)
  }
})
test("PNG validates checksums and rejects partial frames", () => {
  const png = rgb.encode("png")
  png[40] ^= 1
  assert.throws(() => decode(png), /checksum/)
  assert.throws(() => decode(rgb.encode("png").subarray(0, -12)), /Incomplete/)
})
test("multi-page TIFF round-trips arbitrary page sizes and rejects inconsistent directories", () => {
  const data = encodeSequence([rgb, rgba], { format: "tiff" })
  assert.equal(detectFormat(data), "tiff")
  const pages = decodeSequence(data)
  assert.equal(pages.frames.length, 2)
  assert.deepEqual(pages.frames[0].data, rgb.data)
  assert.deepEqual(pages.frames[1].data, rgba.data)
  assert.deepEqual(decode(data).data, rgb.data)
  assert.throws(() => decodeSequence(data, { maxPixels: 256 }), { code: "LIMIT" })
  assert.throws(() => decodeSequence(data.subarray(0, -1)), { code: "INVALID_DATA" })
  const cycle = data.slice()
  new DataView(cycle.buffer).setUint32(8 + 2 + 15 * 12, 8, true)
  assert.throws(() => decodeSequence(cycle), /directory chain/)
})
