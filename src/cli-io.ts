import { writeFile } from "node:fs/promises"
import { basename, extname } from "node:path"
import { check, integer, MAX_BYTES, option, type Size } from "./core.js"
import { MagickImage, decodeSequence } from "./image.js"
import { encodeTiff } from "./codecs/tiff.js"
import { encodeGif } from "./codecs/gif.js"
import { encode, formats, parseFormat, type EncodeOptions, type ImageFormat } from "./codecs/index.js"
import { formatFromPath, readBytes } from "./node.js"
import { colorToHex } from "./color.js"

export interface Entry {
  image: MagickImage
  name: string
  delay?: number
  loop?: number
  alphaChannel?: boolean
  grayChannel?: boolean
}
export interface OutputOptions extends EncodeOptions {
  formatString?: string
  adjoin?: boolean
}
function fileSpec(value: string): { path: string; format?: ImageFormat } {
  const m = /^([a-z0-9]+):(.*)$/i.exec(value)
  if (m && [...formats, "jpg", "pnm", "tif"].includes(m[1].toLowerCase()))
    return { path: m[2], format: parseFormat(m[1]) }
  return { path: value }
}
async function stdin() {
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of process.stdin) {
    length += chunk.length
    check(length <= MAX_BYTES, "Standard input exceeds byte limit", "LIMIT")
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}
export async function readInput(name: string, size?: Size): Promise<Entry[]> {
  const { width = 1, height = 1 } = size ?? {}
  const source = /^(xc|canvas|gradient|radial-gradient|pattern):(.*)$/i.exec(name)
  if (source) {
    const kind = source[1].toLowerCase(),
      value = source[2]
    if (kind === "xc" || kind === "canvas") {
      const image = MagickImage.create(width, height, value || "white")
      return [
        {
          image,
          name,
          grayChannel: /^gr[ae]y(?:\d+|a?\(.*\))?$/i.test(value),
          alphaChannel:
            image.data[3] < 255 ||
            /^(?:#[a-f0-9]{4}|#[a-f0-9]{8}|#[a-f0-9]{16}|(?:rgb|hsl|gray)a\(.*\)|none|transparent)$/i.test(
              value,
            ),
        },
      ]
    }
    if (kind === "pattern") {
      option(value === "checkerboard", "Expected pattern:checkerboard")
      const image = MagickImage.create(width, height, "white")
      for (let y = 0, k = 0; y < height; y++)
        for (let x = 0; x < width; x++, k += 4) {
          image.data[k] =
            image.data[k + 1] =
            image.data[k + 2] =
              (Math.floor(x / 15) + Math.floor(y / 15)) % 2 ? 102 : 153
        }
      return [{ image, name }]
    }
    const [a, b] = value.split(/-(?![^()]*\))/)
    const image = MagickImage.gradient(
      width,
      height,
      a || "white",
      b || "black",
      kind === "radial-gradient" ? "radial" : "vertical",
    )
    return [{ image, name }]
  }
  const selector = /^(.*)\[(\d+)\]$/.exec(name)
  const { path, format } = fileSpec(selector?.[1] ?? name)
  const bytes = path === "-" ? await stdin() : await readBytes(path)
  const { frames, loop } = decodeSequence(bytes, { format, ...size })
  const images = selector
    ? [frames[integer(Number(selector[2]), "Frame index", 0, frames.length - 1)]]
    : frames
  return images.map((image) => ({
    image,
    name: path,
    delay: image.delay,
    loop,
    grayChannel:
      ["gray", "pgm", "pbm"].includes(image.format) ||
      (image.format === "png" && (bytes[25] === 0 || bytes[25] === 4)),
    alphaChannel:
      image.format === "rgba" ||
      (image.format === "png" && (bytes[25] === 4 || bytes[25] === 6)) ||
      image.identify().hasAlpha,
  }))
}

export function formatInfo(entry: Entry, index: number, count: number, template?: string) {
  const { image, name } = entry
  const info = image.identify(),
    fmt = info.format.toUpperCase(),
    file = basename(name),
    ext = extname(file)
  if (template === undefined)
    return `${name}${count > 1 ? `[${index}]` : ""} ${fmt} ${info.width}x${info.height} 8-bit ${info.grayscale ? "Gray" : "sRGB"} ${info.channels}\n`
  const data: Record<string, string | number> = {
    w: image.width,
    h: image.height,
    m: fmt,
    f: file,
    t: basename(file, ext),
    e: ext.slice(1),
    i: name,
    n: count,
    p: index,
    s: index,
    T: entry.delay ?? 0,
    z: 8,
    pixels: info.pixels,
    "%": "%",
    width: info.width,
    height: info.height,
    channels: info.channels,
    colorspace: info.grayscale ? "Gray" : "sRGB",
    opaque: String(!info.hasAlpha),
    orientation: info.orientation,
  }
  return template.replace(
    /\\([nrt\\])|%(?:\[([^\]]+)\]|(.))/g,
    (_, escape: string, key: string, short: string) => {
      if (escape) return escape === "n" ? "\n" : escape === "r" ? "\r" : escape === "t" ? "\t" : "\\"
      const prop = key ?? short
      if (Object.hasOwn(data, prop)) return String(data[prop])
      if (prop === "mean") return String(image.statistics().gray.mean * 257)
      if (prop === "k") {
        // A packed, sorted copy bounds storage at four bytes per pixel.
        const colors = new Uint32Array(image.toRGBA().buffer)
        colors.sort()
        let unique = 1
        for (let i = 1; i < colors.length; i++) if (colors[i] !== colors[i - 1]) unique++
        return String(unique)
      }
      const pixel = /^(?:hex|pixel):p\{(\d+),(\d+)\}$/.exec(prop)
      if (pixel) {
        const c = image.pixel(Number(pixel[1]), Number(pixel[2]))
        if (prop.startsWith("hex")) return colorToHex(c, info.hasAlpha).slice(1).toUpperCase()
        return info.hasAlpha
          ? `srgba(${c[0]},${c[1]},${c[2]},${c[3] / 255})`
          : `srgb(${c[0]},${c[1]},${c[2]})`
      }
      throw new Error(`Unknown format property: ${prop}`)
    },
  )
}

function sceneName(path: string, i: number) {
  return path.replace(/%0?(\d{0,2})d/g, (_, n: string) => String(i).padStart(Number(n), "0"))
}
export async function writeOutput(entries: Entry[], name: string, options: OutputOptions) {
  option(entries.length, "Expected at least one image")
  if (name === "null:") return
  if (name === "info:" || name === "info:-") {
    entries.forEach((entry, i) =>
      process.stdout.write(formatInfo(entry, i, entries.length, options.formatString)),
    )
    return
  }
  const { path, format } = fileSpec(name)
  const type =
    format ??
    (path === "-"
      ? entries[0].image.format === "rgba"
        ? "png"
        : entries[0].image.format
      : formatFromPath(path))
  const numbered = /%0?\d{0,2}d/.test(path)
  const write = async (dest: string, data: Uint8Array) => {
    if (dest === "-") process.stdout.write(data)
    else await writeFile(dest, data)
  }
  if (type === "tiff" && !numbered && options.adjoin !== false) {
    await write(path, encodeTiff(entries.map((e) => e.image)))
    return
  }
  if (type === "gif" && !numbered && options.adjoin !== false) {
    const frames = entries.map(({ image, delay }) => ({
      width: image.width,
      height: image.height,
      data: image.data,
      delay,
    }))
    await write(path, encodeGif(frames, { ...options, loop: options.loop ?? entries[0].loop }))
    return
  }
  if (entries.length > 1 && !numbered && path === "-") {
    option(
      ["rgb", "rgba", "gray"].includes(type),
      "Use GIF, TIFF, raw output, or one image for standard output",
    )
  }
  const ext = extname(path)
  for (let i = 0; i < entries.length; i++) {
    const target = numbered
      ? sceneName(path, i)
      : entries.length > 1 && path !== "-"
        ? `${path.slice(0, path.length - ext.length)}-${i}${ext}`
        : path
    await write(target, encode(entries[i].image, type, options))
  }
}
