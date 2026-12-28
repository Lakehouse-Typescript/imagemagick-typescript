import test from "node:test"
import assert from "node:assert/strict"
import {
  Image,
  MagickImage,
  MagickError,
  createImage,
  fromRGBA,
  parseColor,
  colorToHex,
  parseGeometry,
  resizeDimensions,
  filters,
  gravities,
  parseDraw,
  compare,
  composeModes,
  identify,
  autoOrient,
  MAX_PIXELS,
} from "imagemagick-typescript"

const rows = (image) =>
  Array.from({ length: image.height }, (_, y) =>
    Array.from({ length: image.width }, (_, x) => image.pixel(x, y)[0]),
  )
const sample = fromRGBA(3, 2, Uint8Array.from([1, 2, 3, 4, 5, 6].flatMap((x) => [x, 0, 0, 255])))
const red = createImage(1, 1, "red"),
  blue = createImage(1, 1, "blue")
function invalid(fn) {
  assert.throws(fn, (error) => error instanceof MagickError && error.code === "INVALID_ARGUMENT")
}
test("image data transfers own straight-alpha pixels at nonzero byte offsets", () => {
  const bytes = Uint8ClampedArray.of(99, 1, 2, 3, 0, 4, 5, 6, 128, 99)
  const image = Image.fromImageData({ width: 2, height: 1, data: bytes.subarray(1, -1) })
  bytes.fill(0)
  const copy = image.toImageData()
  assert.deepEqual(copy, { width: 2, height: 1, data: Uint8ClampedArray.of(1, 2, 3, 0, 4, 5, 6, 128) })
  copy.data.fill(0)
  assert.deepEqual(image.pixel(1, 0), [4, 5, 6, 128])
  invalid(() => Image.fromImageData({ width: 2, height: 1, data: bytes }))
})
test("parses names, short and high-depth hex, percentages and HSL", () => {
  for (const [name, value] of [
    ["none", [0, 0, 0, 0]],
    ["#f008", [255, 0, 0, 136]],
    ["#ffff00008000", [255, 0, 128, 255]],
    ["#12345678", [18, 52, 86, 120]],
    ["rgb(40%,20%,0%)", [102, 51, 0, 255]],
    ["rgba(10 20 30 / 50%)", [10, 20, 30, 128]],
    ["hsl(240,100%,50%)", [0, 0, 255, 255]],
    ["hsla(-120,100%,50%,0.5)", [0, 0, 255, 128]],
    ["gray(25%)", [64, 64, 64, 255]],
    ["Light Steel Blue", [176, 196, 222, 255]],
    ["green", [0, 128, 0, 255]],
    ["gray50", [127, 127, 127, 255]],
  ])
    assert.deepEqual(parseColor(name), value, name)
  assert.equal(colorToHex("red", false), "#ff0000")
  assert.equal(colorToHex([1, 2, 3, 4]), "#01020304")
  for (const color of ["#abcde", "__proto__", "rgb(1,2)", "gray110", [1, 2, 999]])
    invalid(() => parseColor(color))
})
test("images own their data and transformations leave the source intact", () => {
  const data = Buffer.from([1, 2, 3, 4, 5, 6, 7, 8])
  const im = Image.fromRGBA(1, 1, data.subarray(4))
  data.fill(0)
  assert.deepEqual(im.pixel(0, 0), [5, 6, 7, 8])
  const copy = im.clone()
  copy.data.fill(200)
  im.toRGBA().fill(10)
  assert.deepEqual(im.negate().pixel(0, 0), [250, 249, 248, 8])
  assert.deepEqual(im.pixel(0, 0), [5, 6, 7, 8])
  assert.equal(identify(im).hasAlpha, true)
  invalid(() => im.pixel(1, 0))
  invalid(() => fromRGBA(1, 1, new Uint8Array(3)))
  invalid(() => createImage(1.5, 1))
  assert.throws(() => createImage(32768, 32768), { code: "LIMIT" })
  assert.equal(MAX_PIXELS, 67108864)
})
test("geometry follows bounding box, fill, cover, percent, area and size constraints", () => {
  const input = { width: 7, height: 4 }
  for (const [g, w, h] of [
    ["5x5", 5, 3],
    ["5x5^", 9, 5],
    ["5x5!", 5, 5],
    ["50%", 4, 2],
    ["200x50%", 14, 2],
    ["20@", 6, 3],
    ["5x5<", 7, 4],
    ["99x99>", 7, 4],
    ["x2", 4, 2],
    ["3", 3, 2],
    ["5x", 5, 3],
    ["100x2!>", 7, 2],
    [{ width: 5, height: 5, fit: "cover" }, 9, 5],
  ]) {
    assert.deepEqual(resizeDimensions(input, g), { width: w, height: h }, String(g))
  }
  assert.deepEqual(parseGeometry("10x20-3+4"), { width: 10, height: 20, x: -3, y: 4 })
  for (const g of ["", "x", "0x0", "2x3^!", "abc", "2x2@", "-3x4", "3x5><", {}])
    invalid(() => resizeDimensions(input, g))
})
test("rotation, mirrors and EXIF transforms preserve exact pixels", () => {
  const expected = [
    [
      [1, 2, 3],
      [4, 5, 6],
    ],
    [
      [3, 2, 1],
      [6, 5, 4],
    ],
    [
      [6, 5, 4],
      [3, 2, 1],
    ],
    [
      [4, 5, 6],
      [1, 2, 3],
    ],
    [
      [1, 4],
      [2, 5],
      [3, 6],
    ],
    [
      [4, 1],
      [5, 2],
      [6, 3],
    ],
    [
      [6, 3],
      [5, 2],
      [4, 1],
    ],
    [
      [3, 6],
      [2, 5],
      [1, 4],
    ],
  ]
  expected.forEach((data, i) =>
    assert.deepEqual(
      rows(
        Image.fromRGBA(
          autoOrient(sample, i + 1).width,
          autoOrient(sample, i + 1).height,
          autoOrient(sample, i + 1).data,
        ),
      ),
      data,
    ),
  )
  assert.deepEqual(rows(sample.rotate(-90)), expected[7])
  assert.deepEqual(rows(sample.rotate(450)), expected[5])
  assert.deepEqual(rows(sample.flip().flop()), expected[2])
  assert.deepEqual(rows(sample.roll(-1, 1)), [
    [5, 6, 4],
    [2, 3, 1],
  ])
  const im = createImage(7, 7, "red").rotate(45, "transparent")
  assert.deepEqual(im.pixel(0, 0), [0, 0, 0, 0])
  assert.deepEqual(im.pixel(5, 5), [255, 0, 0, 255])
})
test("all gravity positions align crop and extent with signed offsets", () => {
  const nine = fromRGBA(3, 3, Uint8Array.from(Array.from({ length: 9 }, (_, i) => [i, 0, 0, 255]).flat()))
  for (const [idx, g] of gravities.entries()) {
    assert.equal(nine.crop("1x1", g).pixel(0, 0)[0], idx)
    assert.equal(red.extent("3x3", "none", g).pixel(idx % 3, Math.floor(idx / 3))[0], 255)
  }
  assert.deepEqual(rows(sample.crop("3x2-1+0")), [
    [1, 2],
    [4, 5],
  ])
  assert.deepEqual(rows(sample.crop("2x1+1+0", "southeast")), [[4, 5]])
  assert.deepEqual(rows(sample.border(2, 1, "black").trim()), rows(sample))
  assert.equal(red.trim().pixel(0, 0)[3], 0)
  invalid(() => sample.crop("2x1+5+5"))
})
test("resamplers preserve solids and avoid leaking transparent colors", () => {
  const im = createImage(7, 3, [123, 45, 67, 89])
  for (const filter of filters) {
    const result = im.resize("4x11!", filter)
    assert.deepEqual(result.data, createImage(4, 11, [123, 45, 67, 89]).data, filter)
  }
  const src = fromRGBA(2, 1, Uint8Array.of(0, 255, 0, 0, 255, 0, 0, 255))
  assert.deepEqual(src.scale("1x1!").pixel(0, 0), [255, 0, 0, 128])
  assert.deepEqual(src.sample("1x1!").pixel(0, 0), [0, 255, 0, 0])
  assert.deepEqual(src.resize("1x1!", "point").pixel(0, 0), [255, 0, 0, 255])
  assert.deepEqual(src.blur(1).pixel(0, 0).slice(0, 3), [255, 0, 0])
  invalid(() => src.resize("10x10", "missing"))
  invalid(() => src.resize("2x1", ""))
  const copy = src.resize("320x320>")
  assert.deepEqual(copy.data, src.data)
  copy.data.fill(0)
  assert.equal(src.data[4], 255)
})
test("gradients interpolate color in associated alpha and handle single pixels", () => {
  assert.deepEqual(Image.gradient(3, 1, "red", "none", "horizontal").pixel(1, 0), [255, 0, 0, 128])
  assert.deepEqual(Image.gradient(1, 1, "red", "white", "radial").pixel(0, 0), [255, 0, 0, 255])
  assert.deepEqual(rows(Image.gradient(1, 3, "black", "white")), [[0], [128], [255]])
})
test("over, opacity, masks, clipping and arithmetic blends", () => {
  const strip = fromRGBA(3, 1, Uint8Array.of(10, 20, 30, 255, 255, 0, 0, 128, 0, 255, 0, 0))
  const base = createImage(3, 1, "blue")
  assert.deepEqual([...base.composite(strip).data], [10, 20, 30, 255, 128, 0, 127, 255, 0, 0, 255, 255])
  assert.deepEqual(blue.composite(red, { opacity: 0.5 }).pixel(0, 0), [128, 0, 128, 255])
  assert.deepEqual(blue.composite(red, { mask: createImage(1, 1, "black") }).data, blue.data)
  assert.deepEqual(blue.composite(red, { x: -1 }).data, blue.data)
  assert.deepEqual(blue.composite(red, { compose: "screen" }).pixel(0, 0), [255, 0, 255, 255])
  assert.deepEqual(blue.composite(red, { compose: "multiply" }).pixel(0, 0), [0, 0, 0, 255])
  assert.deepEqual(blue.composite(red, { compose: "difference" }).pixel(0, 0), [255, 0, 255, 255])
  for (const compose of composeModes) assert.equal(blue.composite(red, { compose }).data.length, 4)
  invalid(() => red.composite(blue, { opacity: 2 }))
  invalid(() => red.composite(blue, { mask: sample }))
})
test("append, montage and channel lists align independent image sizes", () => {
  assert.deepEqual(rows(Image.append([red, blue], "horizontal", { gap: 1, background: "black" })), [
    [255, 0, 0],
  ])
  assert.deepEqual(
    rows(Image.append([red, sample], "vertical", { gravity: "center", background: "black" })),
    [
      [0, 255, 0],
      [1, 2, 3],
      [4, 5, 6],
    ],
  )
  assert.deepEqual(rows(MagickImage.montage([red, blue, red], { columns: 2, background: "black" })), [
    [255, 0],
    [255, 0],
  ])
  const im = createImage(2, 2, [1, 2, 3, 4])
  assert.deepEqual(Image.combine(["red", "green", "blue", "alpha"].map((c) => im.separate(c))).data, im.data)
  assert.deepEqual(Image.combine([blue, red]).pixel(0, 0), [18, 54, 255, 255])
  assert.deepEqual(Image.combine([red]).pixel(0, 0), [54, 0, 0, 255])
  invalid(() => Image.combine([]))
  invalid(() => Image.combine([blue, sample]))
  invalid(() => Image.combine([blue, red, blue, red, red]))
  invalid(() => Image.append([]))
  invalid(() => Image.montage([sample], { tile: { width: 1, height: 1 } }))
})
test("pixel operations use fractional thresholds and preserve alpha by default", () => {
  const im = createImage(1, 1, [255, 0, 0, 123])
  assert.deepEqual(im.grayscale().pixel(0, 0), [54, 54, 54, 123])
  assert.deepEqual(im.threshold(0.5).pixel(0, 0), [0, 0, 0, 123])
  assert.deepEqual(im.threshold(0.5, "rgba").pixel(0, 0), [255, 0, 0, 0])
  assert.deepEqual(im.alpha("extract").pixel(0, 0), [123, 123, 123, 255])
  assert.deepEqual(im.modulate(100, 0).pixel(0, 0), [128, 128, 128, 123])
  assert.deepEqual(im.opacity(0.5).pixel(0, 0), [255, 0, 0, 62])
  assert.deepEqual(im.flatten("blue").pixel(0, 0), [123, 0, 132, 255])
  assert.deepEqual(im.replaceColor([254, 0, 0, 123], "lime", 0.01).pixel(0, 0), [0, 255, 0, 255])
  assert.deepEqual(im.negate("alpha").pixel(0, 0), [255, 0, 0, 132])
  assert.equal(red.transparent("red").pixel(0, 0)[3], 0)
  assert.equal(createImage(1, 1, [64, 0, 0]).gamma(2).data[0], 128)
  assert.equal(createImage(1, 1, [64, 0, 0]).level(0, 0.5).data[0], 128)
  invalid(() => im.blur(-1))
  invalid(() => im.gamma(0))
  invalid(() => im.threshold(1.1))
  invalid(() => im.level(0.8, 0.1))
})
test("histograms, summary moments, convolution and quantization", () => {
  const gray = Image.gradient(3, 1, "black", "white", "horizontal")
  assert.equal(gray.histogram().red[128], 1)
  assert.equal(gray.statistics().gray.mean, 383 / 3)
  assert.equal(gray.statistics().alpha.standardDeviation, 0)
  assert.equal(gray.statistics().gray.entropy, Math.log2(3))
  assert.deepEqual(gray.convolve([1]).data, gray.data)
  assert.deepEqual(gray.sharpen(1, 0).data, gray.data)
  assert.deepEqual(gray.autoLevel().data, gray.data)
  assert.deepEqual(gray.equalize().data, gray.data)
  assert.deepEqual(gray.brightnessContrast(0, 0).data, gray.data)
  const colors = Image.gradient(257, 1, "navy", "yellow", "horizontal").quantize(8)
  assert.ok(new Set(new Uint32Array(colors.data.buffer)).size <= 8)
  invalid(() => gray.convolve([1, 2]))
})
test("drawing clips primitives and retains stroke-only interiors", () => {
  const im = createImage(12, 12, "white").draw(
    parseDraw("rectangle 0,0 2,2 circle 6,6 8,6 point 10,11", { fill: "red" }),
  )
  for (const [x, y] of [
    [2, 2],
    [6, 6],
    [10, 11],
  ])
    assert.deepEqual(im.pixel(x, y), [255, 0, 0, 255])
  const stroke = im.draw({ type: "rectangle", from: [3, 3], to: [9, 9], stroke: "blue", fill: "none" })
  assert.deepEqual(stroke.pixel(5, 3), [0, 0, 255, 255])
  assert.deepEqual(stroke.pixel(6, 6), im.pixel(6, 6))
  const polygon = im.draw(parseDraw("polygon 1,1 10,1 5,10", { fill: "lime" }))
  assert.deepEqual(polygon.pixel(5, 4), [0, 255, 0, 255])
  assert.deepEqual(
    im.draw({ type: "line", from: [-10, 5], to: [20, 5], stroke: "blue" }).pixel(1, 5),
    [0, 0, 255, 255],
  )
  invalid(() => parseDraw("rectangle 5,2"))
  invalid(() => parseDraw("unknown 0,0"))
})
test("comparison reports normalized metrics, visual differences and fuzz", () => {
  const black = createImage(1, 1, "black")
  const result = compare(red, black)
  assert.equal(result.ae, 1)
  assert.equal(result.mae, 1 / 3)
  assert.equal(result.mse, 1 / 3)
  assert.equal(result.rmse, Math.sqrt(1 / 3))
  assert.equal(result.pae, 1)
  assert.ok(Math.abs(result.psnr - 4.77121) < 0.00001)
  assert.equal(black.compare(black).psnr, Infinity)
  assert.equal(black.compare(createImage(1, 1, "#010101"), { fuzz: 0.01 }).equal, true)
  assert.deepEqual(black.difference(red).data, red.data)
  assert.equal(createImage(1, 1, "#ff000000").compare(createImage(1, 1, "none")).equal, true)
  invalid(() => red.compare(sample))
})
test("extent and border composite translucent pixels over the specified canvas", () => {
  const im = createImage(1, 1, "#ff000080")
  assert.deepEqual(im.extent("3x3", "blue", "center").pixel(1, 1), [128, 0, 127, 255])
  assert.deepEqual(im.border(1, 1, "lime").pixel(1, 1), [128, 127, 0, 255])
  assert.deepEqual(im.extent("3x3", "none", "center").pixel(1, 1), im.pixel(0, 0))
  assert.deepEqual(blue.composite(red, { compose: "copyalpha" }).pixel(0, 0), [0, 0, 255, 54])
  invalid(() => im.transform("unknown"))
})

test("histogram transforms support shared luminance and independent channel curves", () => {
  const source = Uint8Array.of(10, 20, 100, 120, 40, 20, 110, 180, 70, 50, 120, 200, 70, 80, 200, 220)
  const image = fromRGBA(4, 1, source)
  assert.deepEqual(image.autoLevel().pixel(1, 0), [40, 13, 134, 180])
  assert.deepEqual(image.autoLevel({ channel: "rgb" }).pixel(1, 0), [128, 0, 26, 180])
  assert.deepEqual(image.autoLevel({ channel: "rgba", synchronize: true }).pixel(3, 0), [73, 85, 231, 255])
  assert.deepEqual(image.equalize().pixel(1, 0), [128, 0, 255, 180])
  assert.deepEqual(image.equalize({ channel: "rgba" }).pixel(1, 0), [128, 128, 128, 128])
  assert.deepEqual(image.equalize({ channel: "alpha" }).pixel(0, 0), [10, 20, 100, 64])
  assert.deepEqual(image.data, source)
  const flat = createImage(2, 2, [0, 10, 35, 40])
  assert.deepEqual(flat.autoLevel({ channel: "rgb" }).data, flat.data)
  assert.deepEqual(flat.equalize({ channel: "rgb" }).pixel(0, 0), [0, 255, 255, 40])
  invalid(() => image.equalize({ channel: "cyan" }))
})

test("brightness, solarization and detail filters preserve unselected channels", () => {
  const image = fromRGBA(3, 1, Uint8Array.of(10, 20, 100, 120, 40, 20, 110, 180, 70, 50, 120, 200))
  assert.deepEqual(image.brightnessContrast(10, 20).pixel(1, 0), [50, 25, 138, 180])
  assert.deepEqual(image.brightnessContrast(-30, -50, "alpha").pixel(1, 0), [40, 20, 110, 116])
  assert.deepEqual(image.brightnessContrast(0, 100).pixel(2, 0), [0, 0, 0, 200])
  assert.deepEqual(image.solarize(0.5, "alpha").pixel(1, 0), [40, 20, 110, 75])
  for (const changed of [image.blur(1, 0, "red"), image.sharpen(1, 1, 0, 0, "red")]) {
    assert.notEqual(changed.data[0], image.data[0])
    for (let x = 0; x < 3; x++) assert.deepEqual(changed.pixel(x, 0).slice(1), image.pixel(x, 0).slice(1))
  }
})

test("blur integrates across pixels and Gaussian blur samples their centers", () => {
  const impulse = createImage(9, 1, "black").draw({ type: "point", at: [4, 0], fill: "white" })
  assert.deepEqual(rows(impulse.blur(1)), [[0, 1, 15, 62, 98, 62, 15, 1, 0]])
  assert.deepEqual(rows(impulse.gaussianBlur(1)), [[0, 1, 14, 62, 102, 62, 14, 1, 0]])
  assert.deepEqual(impulse.gaussianBlur(0).data, impulse.data)
  invalid(() => impulse.blur(1, 0, "invalid"))
})

test("convolution offers normalized alpha-weighted kernels and preserves raw kernel scaling", () => {
  const image = fromRGBA(2, 1, Uint8Array.of(240, 20, 10, 255, 0, 10, 255, 0))
  const kernel = Array(9).fill(1)
  const options = { channel: "rgba", normalize: true, alphaWeighted: true }
  const filtered = image.convolve(kernel, 0, options)
  assert.deepEqual([...filtered.data], [240, 20, 10, 170, 240, 20, 10, 85])
  assert.deepEqual(image.convolve(kernel, 0, { ...options, channel: "alpha" }).pixel(1, 0), [0, 10, 255, 85])
  assert.deepEqual(image.convolve([2], 1).pixel(0, 0), [255, 41, 21, 255])
  assert.deepEqual(image.convolve([2], 0, { normalize: true }).data, image.data)
  assert.deepEqual(image.convolve([0], 0, options).pixel(0, 0), [0, 0, 0, 0])
  assert.deepEqual(
    image.convolve([0, 0, 0, -1, 1, 0, 0, 0, 0], 0, { normalize: true }).pixel(1, 0),
    [0, 0, 245, 0],
  )
})
