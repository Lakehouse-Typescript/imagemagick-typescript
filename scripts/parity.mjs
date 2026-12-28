import { execFileSync } from "node:child_process"
import { deepStrictEqual, equal, ok } from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { decode, decodeSequence, fromRGBA, encodeGif, resizeDimensions } from "../dist/index.js"

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url))
const run = (args, input) => execFileSync("magick", args, { input, maxBuffer: 16 * 1024 * 1024 })
const ours = (args, input) => execFileSync(process.execPath, [cli, ...args], { input })
const version = run(["-version"]).toString().split("\n")[0]
console.log(version)
const failures = []
let cases = 0
function check(name, fn) {
  cases++
  try {
    fn()
  } catch (error) {
    failures.push(name)
    console.error(name, error.message.slice(0, 250))
  }
}
function similar(a, b, max = 0, mean = max) {
  equal(a.length, b.length, "Byte counts differ")
  let total = 0,
    worst = 0,
    at = 0
  for (let i = 0; i < a.length; i++) {
    const diff = Math.abs(a[i] - b[i])
    if (diff > worst) {
      worst = diff
      at = i
    }
    total += diff
  }
  const average = total / a.length
  ok(
    worst <= max && average <= mean,
    `max ${worst} at byte ${at} (${a[at]} vs ${b[at]}), mean ${average.toFixed(3)}`,
  )
}
const size = "13x9",
  raw = Buffer.alloc(13 * 9 * 4)
for (let y = 0, k = 0; y < 9; y++)
  for (let x = 0; x < 13; x++) {
    raw[k++] = x * 19
    raw[k++] = y * 29
    raw[k++] = (x * 7 + y * 13) % 256
    raw[k++] = 255
  }
const src = ["-size", size, "-depth", "8", "rgba:-"]
function pixels(args, max = 0, mean = max, input = raw, source = src) {
  check(args.join(" "), () => {
    const command = [...source, ...args, "-depth", "8", "rgba:-"]
    similar(ours(command, input), run(command, input), max, mean)
  })
}
for (const geometry of [
  "3x3",
  "40x20",
  "14x12!",
  "10x10^",
  "31%",
  "200x50%",
  "80x50>",
  "5x5<",
  "50@",
  "1@",
  "x7",
  "22",
  "6x",
  "1x1!",
  "10x18^>",
]) {
  check("geometry " + geometry, () => {
    const { width, height } = resizeDimensions({ width: 13, height: 9 }, geometry)
    equal(
      `${width}x${height}`,
      run([...src, "-resize", geometry, "-format", "%wx%h", "info:"], raw).toString(),
    )
  })
}
for (const name of ["-flip", "-flop", "-transpose", "-transverse", "-negate"]) pixels([name])
for (const n of ["90", "180", "270", "-90", "360"]) pixels(["-rotate", n])
for (const gravity of [
  "NorthWest",
  "North",
  "NorthEast",
  "West",
  "Center",
  "East",
  "SouthWest",
  "South",
  "SouthEast",
]) {
  pixels(["-gravity", gravity, "-crop", "6x4+1+1", "+repage"])
  pixels(["-gravity", gravity, "-background", "navy", "-extent", "18x14+0+0"])
}
for (const geo of ["+3+4", "-1-5", "+24-7"]) pixels(["-roll", geo])
for (const geo of ["7x4!", "4x3", "150%", "100x50%"]) pixels(["-sample", geo])
for (const filter of ["point", "triangle", "box", "catrom", "mitchell", "lanczos"]) {
  for (const geo of ["8x5!", "20x15!"])
    pixels(["-filter", filter, "-resize", geo], filter === "point" ? 0 : 2, filter === "point" ? 0 : 0.7)
}
pixels(["-scale", "7x4!"], 2, 0.8)
pixels(["-colorspace", "Gray"], 1)
pixels(["-threshold", "50%"])
pixels(["-gamma", "2.2"], 1)
pixels(["-modulate", "90,65,110"], 1)
pixels(["-blur", "0x1"], 2)
pixels(["-gaussian-blur", "0x1"], 2)
pixels(["-background", "yellow", "-bordercolor", "lime", "-border", "2x3"])
pixels(["-bordercolor", "white", "-border", "2x2", "-trim", "+repage"])
pixels(["-fill", "red", "-draw", "rectangle 1,1 6,6 point 0,7"])
pixels(["-channel", "red", "-negate", "+channel"])
pixels(["(", "+clone", "-flip", ")", "+append"])
pixels(["(", "+clone", "-flop", ")", "-append"])
for (const op of ["over", "multiply", "screen", "darken", "lighten", "difference", "exclusion", "plus"]) {
  pixels(["(", "-size", "5x3", "xc:#a0804080", ")", "-gravity", "center", "-compose", op, "-composite"], 1)
}
const translucent = Buffer.from(raw)
for (let i = 3; i < translucent.length; i += 4) translucent[i] = 64 + (i % 192)
for (const input of [raw, translucent]) {
  pixels(["-separate"], 0, 0, input)
  pixels(["-separate", "-combine", "-negate"], 0, 0, input)
  pixels(["-channel", "rgba", "-separate", "+channel", "-negate"], 0, 0, input)
  pixels(["-channel", "rgb", "-separate", "+channel", "-combine", "-negate"], 0, 0, input)
  pixels(["-colorspace", "Gray", "-separate"], 1, 1, input)
}
pixels(["-combine"], 1, 1, undefined, ["xc:blue", "xc:red", "xc:lime"])
for (const channel of [[], ["-channel", "rgb"], ["-channel", "red"], ["-channel", "alpha"]]) {
  for (const op of [
    ["-equalize"],
    ["-auto-level"],
    ["-brightness-contrast", "10x20"],
    ["-brightness-contrast", "-30x-50"],
    ["-solarize", "50%"],
    ["-convolve", "1,1,1,1,1,1,1,1,1"],
    ["-convolve", "0,-1,0,-1,5,-1,0,-1,0"],
  ])
    pixels([...channel, ...op, "+channel"], 1, 0.6, translucent)
}
pixels(["-alpha", "off", "-channel", "rgba", "-negate", "+channel"])
pixels(["-alpha", "off", "-convolve", "0,-1,0,-1,4,-1,0,-1,0"])
for (const filter of ["-blur", "-gaussian-blur"]) {
  pixels(["-channel", "alpha", filter, "0x1", "+channel"], 1, 0.25, translucent)
  pixels(["-channel", "red", filter, "3x2", "+channel"], 1, 0.25, translucent)
  pixels([filter, "0x0.5"], 1, 0.7, translucent)
}
for (const op of [
  "over",
  "multiply",
  "screen",
  "darken",
  "lighten",
  "difference",
  "exclusion",
  "plus",
  "overlay",
]) {
  pixels(
    ["(", "-size", "5x3", "xc:#a0804080", ")", "-gravity", "center", "-compose", op, "-composite"],
    1,
    1,
    translucent,
  )
}
for (const op of [
  "src",
  "dstover",
  "srcin",
  "srcout",
  "srcatop",
  "dstin",
  "dstout",
  "dstatop",
  "xor",
  "copyalpha",
]) {
  pixels(
    ["(", "-size", "5x3", "xc:#a0804080", ")", "-gravity", "center", "-compose", op, "-composite"],
    1,
    1,
    translucent,
  )
}
pixels(["-gravity", "center", "-background", "blue", "-extent", "18x14"], 1, 1, translucent)
pixels(["-bordercolor", "lime", "-border", "1"], 1, 1, translucent)
pixels(["-resize", "7x5!"], 2, 0.8)
pixels(["-resize", "13x5!"], 2, 0.8)
pixels(["-resize", "25x19!"], 2, 0.8)
pixels(["-gamma", "1.8"], 1, 1, translucent)
pixels(["-channel", "rgb", "-threshold", "50%", "+channel"], 0, 0, translucent)
for (const fmt of ["png", "png8", "png24", "png32", "png48", "png64"])
  for (const interlace of ["None", "PNG"]) {
    for (const fill of ["gradient:red-blue", "pattern:checkerboard", "gradient:red-none"]) {
      check([fmt, interlace, fill].join(" "), () => {
        const input = run(["-size", "17x9", fill, "-interlace", interlace, fmt + ":-"])
        const decoded = decode(input)
        similar(decoded.data, run(["png:-", "-depth", "8", "rgba:-"], input), 1)
        deepStrictEqual(decode(decoded.encode("png")).data, decoded.data)
      })
    }
  }
for (const format of ["png", "bmp", "tiff", "gif", "ppm", "pgm", "pbm", "pam", "jpeg"]) {
  check("read " + format, () => {
    const bytes = run([...src, format + ":-"], raw)
    const ref = run([format + ":-", "-depth", "8", "rgba:-"], bytes)
    similar(decode(bytes).data, ref, format === "jpeg" ? 12 : 1, format === "jpeg" ? 2 : 1)
  })
  check("write " + format, () => {
    const bytes = fromRGBA(13, 9, raw).encode(format)
    const ref = run([format + ":-", "-depth", "8", "rgba:-"], bytes)
    similar(decode(bytes).data, ref, format === "jpeg" ? 12 : 1, format === "jpeg" ? 2 : 1)
  })
}
for (const compression of ["None", "Zip", "RLE", "LZW"])
  for (const input of [
    "gradient:navy-none",
    "gradient:black-white",
    "gradient:red-blue",
    "pattern:checkerboard",
  ]) {
    check("TIFF " + compression + " " + input, () => {
      const tif = run([
        "-size",
        "63x43",
        input,
        "-define",
        "tiff:rows-per-strip=7",
        "-compress",
        compression,
        "tiff:-",
      ])
      similar(decode(tif).data, run(["tiff:-", "-depth", "8", "rgba:-"], tif), 1)
    })
  }
check("read optimized GIF", () => {
  const input = run([
    "-size",
    "30x20",
    "-delay",
    "16",
    "gradient:red-blue",
    "-delay",
    "23",
    "gradient:yellow-green",
    "-loop",
    "0",
    "-layers",
    "Optimize",
    "-interlace",
    "gif",
    "gif:-",
  ])
  const { frames, loop } = decodeSequence(input)
  equal(loop, 0)
  deepStrictEqual(
    frames.map((f) => f.delay),
    [16, 23],
  )
  similar(
    Buffer.concat(frames.map((f) => f.data)),
    run(["gif:-", "-coalesce", "-depth", "8", "rgba:-"], input),
  )
})
for (const count of [2, 3, 16, 32, 255, 256]) {
  check("GIF dictionary " + count, () => {
    const data = Buffer.alloc(257 * 91 * 4)
    let seed = 1
    for (let i = 0; i < data.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      data[i] = (seed >>> 15) % count
      data[i + 3] = 255
    }
    const image = fromRGBA(257, 91, data)
    const bytes = encodeGif([image])
    similar(data, run(["gif:-", "-depth", "8", "rgba:-"], bytes))
  })
}
console.log(`${cases - failures.length}/${cases} reference cases passed`)
if (failures.length) process.exitCode = 1
