import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises"
import { createImage, decode, decodeSequence } from "imagemagick-typescript"
import { readImage, readSequence, writeImage, writeSequence } from "imagemagick-typescript/node"

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url))
function run(args, { input, status = 0, cwd } = {}) {
  const result = spawnSync(process.execPath, [cli, ...args], { input, cwd, timeout: 15000 })
  if (result.error) throw result.error
  assert.equal(result.status, status, `${args.join(" ")}\n${result.stderr}`)
  return { out: result.stdout, err: result.stderr.toString() }
}
async function fixture(t) {
  const cwd = await mkdtemp(join(tmpdir(), "magick-ts-"))
  t.after(() => rm(cwd, { recursive: true, force: true }))
  return cwd
}
test("help, version and lists are discoverable", () => {
  assert.match(String(run(["--help"]).out), /magick-ts identify/)
  assert.match(String(run(["-version"]).out), /imagemagick-typescript \d+\./)
  assert.match(String(run(["-list", "format"]).out), /png\njpeg\ngif/)
})
test("binary streams keep diagnostics separate, with raw and encoded input", () => {
  const input = Buffer.from([1, 2, 3, 255, 8, 9, 10, 255])
  const { out, err } = run(["-size", "2x1", "rgba:-", "-flop", "png:-"], { input })
  assert.equal(err, "")
  assert.deepEqual(decode(out).pixel(0, 0), [8, 9, 10, 255])
  const data = run(["-", "-flop", "rgba:-"], { input: out }).out
  assert.deepEqual(data, input)
  assert.equal(
    String(run(["identify", "-format", "%m %wx%h %[hex:p{0,0}]\\n", "-"], { input: out }).out),
    "PNG 2x1 08090A\n",
  )
  const json = JSON.parse(run(["identify", "-json", "-"], { input: out }).out)
  assert.equal(json[0].width, 2)
})
test("scoped settings, cloning and ordered pipeline operations", () => {
  const result = run([
    "-size",
    "3x2",
    "xc:red",
    "(",
    "+clone",
    "-channel",
    "rgb",
    "-negate",
    ")",
    "-flop",
    "+append",
    "-crop",
    "4x2+1+0",
    "+repage",
    "png:-",
  ])
  const im = decode(result.out)
  assert.equal(im.width, 4)
  assert.deepEqual(im.pixel(1, 1), [255, 0, 0, 255])
  assert.deepEqual(im.pixel(2, 1), [0, 255, 255, 255])
  const order = run(["xc:red", "xc:blue", "xc:lime", "-delete", "1", "+swap", "+append", "rgb:-"])
  assert.deepEqual([...order.out], [0, 255, 0, 255, 0, 0])
  const combined = run(["xc:#abcdef", "-separate", "-combine", "rgb:-"])
  assert.deepEqual([...combined.out], [171, 205, 239])
})
test("draw, gravity, background, extent and compositing", () => {
  const result = run([
    "-size",
    "5x5",
    "xc:white",
    "-fill",
    "red",
    "-draw",
    "rectangle 1,1 3,3",
    "(",
    "-size",
    "1x1",
    "xc:blue",
    ")",
    "-gravity",
    "center",
    "-composite",
    "-background",
    "yellow",
    "-extent",
    "7x7",
    "png:-",
  ])
  const im = decode(result.out)
  assert.deepEqual(im.pixel(0, 0), [255, 255, 0, 255])
  assert.deepEqual(im.pixel(2, 2), [255, 0, 0, 255])
  assert.deepEqual(im.pixel(3, 3), [0, 0, 255, 255])
  const overlay = decode(
    run([
      "composite",
      "xc:blue",
      "-size",
      "4x4",
      "xc:red",
      "-gravity",
      "southeast",
      "-geometry",
      "+1+1",
      "png:-",
    ]).out,
  )
  assert.deepEqual(overlay.pixel(2, 2), [0, 0, 255, 255])
  assert.deepEqual(overlay.pixel(3, 3), [255, 0, 0, 255])
})
test("compare distinguishes equal, different and invalid input", () => {
  assert.equal(run(["compare", "-metric", "AE", "xc:red", "xc:red", "null:"]).err, "0\n")
  const diff = run(["compare", "-metric", "AE", "xc:red", "xc:green", "png:-"], { status: 1 })
  assert.equal(diff.err, "1\n")
  assert.deepEqual(decode(diff.out).pixel(0, 0), [255, 0, 0, 255])
  assert.match(
    run(["compare", "xc:red", "-size", "3x1", "xc:red", "null:"], { status: 2 }).err,
    /equal image dimensions/,
  )
})
test("files, scoped write, montage and templates", async (t) => {
  const cwd = await fixture(t)
  run(["-size", "8x4", "gradient:red-blue", "-write", "full.png", "-resize", "4x4", "half.png"], { cwd })
  assert.equal((await readImage(join(cwd, "full.png"))).width, 8)
  assert.equal((await readImage(join(cwd, "half.png"))).width, 4)
  run(["montage", "full.png", "half.png", "-tile", "2x1", "-geometry", "8x8+1+2", "sheet.png"], { cwd })
  const sheet = await readImage(join(cwd, "sheet.png"))
  assert.deepEqual([sheet.width, sheet.height], [20, 12])
  run(["xc:red", "xc:blue", "frame-%03d.png"], { cwd })
  assert.deepEqual((await readdir(cwd)).sort(), [
    "frame-000.png",
    "frame-001.png",
    "full.png",
    "half.png",
    "sheet.png",
  ])
  await writeImage(sheet, join(cwd, "output.ppm"))
  assert.deepEqual((await readImage(join(cwd, "output.ppm"))).data, sheet.data)
})
test("GIF input selection, multi-frame transforms and file helpers", async (t) => {
  const cwd = await fixture(t)
  run(["-size", "3x2", "-delay", "10", "xc:red", "-delay", "15", "xc:blue", "-loop", "0", "anim.gif"], {
    cwd,
  })
  const sequence = await readSequence(join(cwd, "anim.gif"))
  assert.equal(sequence.loop, 0)
  assert.deepEqual(
    sequence.frames.map((f) => f.delay),
    [10, 15],
  )
  const single = run(["anim.gif[1]", "png:-"], { cwd })
  assert.deepEqual(decode(single.out).data, createImage(3, 2, "blue").data)
  const result = decodeSequence(run(["anim.gif", "-rotate", "90", "gif:-"], { cwd }).out)
  assert.deepEqual(
    result.frames.map((f) => [f.width, f.height, f.delay]),
    [
      [2, 3, 10],
      [2, 3, 15],
    ],
  )
  await writeSequence(result, join(cwd, "copy.gif"))
  assert.equal(decodeSequence(await readFile(join(cwd, "copy.gif"))).loop, 0)
})
test("invalid input and unknown options report errors without emitting output", async (t) => {
  const cwd = await fixture(t)
  for (const args of [
    ["xc:red", "-fake", "x.png"],
    ["-resize", "3x3", "x.png"],
    ["(", "xc:red", "x.png"],
    ["xc:red", "-crop", "2x2+5+0", "x.png"],
    ["-size", "99000x99000", "xc:red", "x.png"],
    ["xc:bad-color", "x.png"],
    ["xc:red", "x.heic"],
    ["-", "x.png"],
  ]) {
    const result = run(args, { status: 2, input: Buffer.from("invalid"), cwd })
    assert.match(result.err, /^magick-ts/)
    assert.doesNotMatch(result.err, /\n +at /)
    assert.equal(result.out.length, 0)
  }
  assert.deepEqual(await readdir(cwd), [])
})
test("multi-page TIFF output, page addressing and splitting", async (t) => {
  const cwd = await fixture(t)
  run(["-size", "3x2", "xc:red", "-size", "2x1", "xc:blue", "pages.tif"], { cwd })
  const pages = await readSequence(join(cwd, "pages.tif"))
  assert.deepEqual(
    pages.frames.map((f) => [f.width, f.height]),
    [
      [3, 2],
      [2, 1],
    ],
  )
  await writeSequence(pages, join(cwd, "copy.tiff"))
  assert.equal(String(run(["identify", "-format", "%m %wx%h", "copy.tiff[1]"], { cwd }).out), "TIFF 2x1")
  run(["pages.tif", "+adjoin", "page-%d.png"], { cwd })
  assert.deepEqual((await readImage(join(cwd, "page-1.png"))).pixel(0, 0), [0, 0, 255, 255])
})
test("standalone geometry, channel aliases and active source alpha", () => {
  const changed = run([
    "-size",
    "10x8",
    "xc:blue",
    "-geometry",
    "50%",
    "-channel",
    "R",
    "-negate",
    "+channel",
    "-format",
    "%wx%h %k %[hex:p{0,0}]",
    "info:",
  ])
  assert.equal(String(changed.out), "5x4 1 FF00FF")
  const result = run([
    "-size",
    "3x1",
    "xc:red",
    "(",
    "-size",
    "1x1",
    "xc:#808080ff",
    ")",
    "-gravity",
    "center",
    "-compose",
    "CopyOpacity",
    "-composite",
    "rgba:-",
  ])
  assert.deepEqual([...result.out], [255, 0, 0, 0, 255, 0, 0, 128, 255, 0, 0, 0])
})

test("selected channels respect active alpha and +channel restores synchronized tone operations", () => {
  const input = Buffer.from([10, 20, 100, 120, 40, 20, 110, 180, 70, 50, 120, 200, 70, 80, 200, 220])
  const first = (...args) => [
    ...run(["-size", "4x1", "rgba:-", ...args, "rgba:-"], { input }).out.subarray(0, 4),
  ]
  assert.deepEqual(first("-channel", "rgb", "-auto-level"), [0, 0, 0, 120])
  assert.deepEqual(first("-channel", "red", "-equalize"), [64, 20, 100, 120])
  assert.deepEqual(first("-channel", "red", "+channel", "-equalize"), [0, 0, 255, 255])
  assert.deepEqual(first("-channel", "alpha", "-solarize", "40%"), [10, 20, 100, 135])
  assert.deepEqual(first("-channel", "red", "-brightness-contrast", "10x20"), [13, 20, 100, 120])
  assert.deepEqual(first("-channel", "blue", "-convolve", "1,1,1,1,1,1,1,1,1"), [10, 20, 104, 120])
  assert.deepEqual(first("-alpha", "off", "-channel", "alpha", "-negate"), [10, 20, 100, 255])
  assert.deepEqual(first("-alpha", "off", "-channel", "rgba", "-negate"), [245, 235, 155, 255])
})

test("separate and combine track active alpha independently of opacity", () => {
  for (const alpha of [255, 128]) {
    const input = Buffer.from([5, 11, 59, alpha])
    const image = (...args) => [...run(["-size", "1x1", "rgba:-", ...args, "rgba:-"], { input }).out]
    assert.deepEqual(image("-separate"), [
      5,
      5,
      5,
      255,
      11,
      11,
      11,
      255,
      59,
      59,
      59,
      255,
      alpha,
      alpha,
      alpha,
      255,
    ])
    assert.deepEqual(image("-separate", "-combine"), [...input])
    assert.deepEqual(image("-separate", "-combine", "-negate"), [250, 244, 196, 255 - alpha])
    assert.deepEqual(
      image("-channel", "rgb", "-separate", "+channel", "-combine", "-negate"),
      [250, 244, 196, 255],
    )
    assert.deepEqual(image("-channel", "alpha", "-separate", "+channel", "-negate"), [
      255 - alpha,
      255 - alpha,
      255 - alpha,
      255,
    ])
    assert.equal(image("-colorspace", "Gray", "-separate").length, 8)
  }
  assert.deepEqual([...run(["xc:blue", "xc:red", "xc:lime", "-combine", "rgba:-"]).out], [18, 54, 182, 255])
  assert.deepEqual([...run(["xc:red", "-channel", "alpha", "-separate", "rgba:-"]).out], [0, 0, 0, 255])
  assert.equal(run(["xc:red", "-channel", "rgba", "-separate", "rgba:-"]).out.length, 12)
})
