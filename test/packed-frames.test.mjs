import assert from "node:assert/strict"
import { test } from "node:test"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { writeImage, readImage } from "imagemagick-typescript/node"
import { runInNewContext } from "node:vm"
import { inflateSync } from "node:zlib"
import { Image, encode, formats, fromRGBA, MagickError } from "imagemagick-typescript"

test("direct encoding reads only the packed canvas frame, including hidden RGB", () => {
  const pixels = Uint8Array.of(9, 30, 240, 0, 15, 50, 12, 128, 120, 80, 60, 255)
  const base = Image.fromRGBA(3, 1, pixels)
  for (const storage of [
    new Uint8ClampedArray(19),
    new Uint8Array(19),
    Buffer.alloc(19),
    runInNewContext("new Uint8ClampedArray(19)"),
    runInNewContext("new Uint8Array(19)"),
  ]) {
    storage.fill(201)
    const data = storage.subarray(3, 15)
    data.set(pixels)
    const source = { width: 3, height: 1, data }
    for (const format of formats) assert.deepEqual(encode(source, format), base.encode(format), format)
    const frame = Image.decode(encode(source, "png")).toImageData()
    assert.deepEqual(frame.data, new Uint8ClampedArray(pixels))
    assert.deepEqual([...storage], [201, 201, 201, ...pixels, 201, 201, 201, 201])
  }
})

test("copy:false shares only the requested RGBA bytes and default exports stay independent", () => {
  const storage = Uint8ClampedArray.of(11, 1, 2, 3, 0, 4, 5, 6, 128, 12)
  const data = storage.subarray(1, -1)
  const shared = Image.fromImageData({ width: 2, height: 1, data }, { copy: false })
  const alias = shared.toImageData({ copy: false })
  const snapshot = shared.toImageData()
  const owned = shared.clone()
  assert.equal(alias.data.buffer, storage.buffer)
  assert.equal(alias.data.byteOffset, data.byteOffset)
  assert.equal(alias.data.length, data.length)
  alias.data[0] = 270
  shared.data[7] = 77
  assert.deepEqual([...storage], [11, 255, 2, 3, 0, 4, 5, 6, 77, 12])
  assert.deepEqual([...snapshot.data], [1, 2, 3, 0, 4, 5, 6, 128])
  assert.deepEqual(owned.toImageData(), snapshot)
  const source = Buffer.from([33, 1, 2, 3, 4, 44])
  const other = fromRGBA(1, 1, source.subarray(1, -1), { copy: false })
  other.data[0] = 17
  assert.deepEqual([...source], [33, 17, 2, 3, 4, 44])
})

test("packed RGBA requires the exact number of unsigned 8-bit samples", () => {
  for (const data of [
    new Uint16Array(2),
    new Float32Array(1),
    new Int8Array(4),
    new DataView(new ArrayBuffer(4)),
    new Uint8ClampedArray(3),
    new Uint8Array(5),
  ]) {
    const frame = { width: 1, height: 1, data }
    for (const operation of [
      () => encode(frame, "png"),
      () => Image.fromImageData(frame),
      () => fromRGBA(1, 1, data, { copy: false }),
    ])
      assert.throws(operation, (e) => e instanceof MagickError && e.code === "INVALID_ARGUMENT")
  }
})

test("repeated transparent rows keep the first tied PNG filter and nonzero rows use Up", () => {
  const blank = Array(8).fill(0)
  const row = [0, 0, 0, 0, 0, 0, 1, 0]
  const data = Uint8ClampedArray.from([...blank, ...blank, ...row, ...row, ...blank, ...blank])
  const png = encode({ width: 2, height: 6, data }, "png")
  const rows = inflateSync(
    png.subarray(41, 41 + new DataView(png.buffer, png.byteOffset, png.byteLength).getUint32(33)),
  )
  assert.equal(rows[9], 0)
  assert.equal(rows[27], 2)
  assert.equal(rows[45], 0)
  assert.deepEqual(Image.decode(png).toImageData().data, data)
})

test("writing a clamped canvas snapshot preserves transparent colors", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "packed-frame-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const path = join(dir, "frame.png")
  const snapshot = Image.create(1, 1, [30, 60, 90, 0]).toImageData()
  await writeImage(snapshot, path)
  assert.deepEqual((await readImage(path)).pixel(0, 0), [30, 60, 90, 0])
})
