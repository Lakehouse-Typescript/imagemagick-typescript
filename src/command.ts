import { readFileSync } from "node:fs"
import { check, finite, integer, MAX_FRAMES, option } from "./core.js"
import { MagickImage } from "./image.js"
import { composeModes } from "./composite.js"
import { filters, gravities, parseGeometry } from "./geometry.js"
import { formats } from "./codecs/index.js"
import { parseColor } from "./color.js"
import { formatInfo, readInput, writeOutput, type Entry } from "./cli-io.js"
import type { Channel } from "./effects.js"
import { type Settings, choice, number, fraction, placement, operation } from "./operation.js"

const invokedName = process.argv[1]?.split(/[\\/]/).pop()
export const cliName = invokedName === "imagemagick-typescript" ? invokedName : "magick-ts"

const help = `Usage:
  ${cliName} [convert] [settings] input [operators] output
  ${cliName} identify [-format string | -verbose | -json] input ...
  ${cliName} compare [-metric AE|MAE|MSE|RMSE|PAE|PSNR] a b difference.png
  ${cliName} composite overlay background [-gravity Center] [-geometry +X+Y] output
  ${cliName} montage input ... [-tile CxR] [-geometry WxH+X+Y] output

Inputs     file, file[index], -, png:-, -size WxH xc:color, gradient:from-to,
           radial-gradient:from-to, pattern:checkerboard, rgb:-, rgba:-
Geometry   -resize WxH[!^<>%@] -sample -scale -thumbnail -crop WxH+X+Y
           -gravity -extent -trim -border -roll -rotate -flip -flop -auto-orient
Color      -channel RGB|RGBA|Red|Green|Blue|Alpha +channel -colorspace Gray
           -negate -threshold -solarize -gamma -level -auto-level -equalize -colors
           -modulate -brightness-contrast -alpha -transparent -opaque -fuzz
Effects    -blur RxS -gaussian-blur RxS -sharpen RxS -unsharp RxS+A+T -convolve
Drawing    -fill -stroke -strokewidth -draw 'rectangle 0,0 99,49'
Sequences  ( ... ) +clone -clone N -delete N -reverse -compose -composite
           -append +append -flatten -combine -separate -delay -loop -write
Output     file, frame-%03d.png, info:, null:, format:-, -quality 1..100
Formats    ${formats.join(", ")}

  -h, --help     Show this help
  -v, --version  Print the installed version

Examples
  ${cliName} -size 320x180 gradient:navy-coral banner.png
  ${cliName} photo.jpg -auto-orient -resize '800x800>' -quality 88 small.jpg
  ${cliName} identify -format '%m %wx%h\\n' small.jpg
`

function compose(entries: Entry[], s: Settings, overlayFirst = false): Entry {
  option(
    entries.length === 2 || entries.length === 3,
    "Composite requires a base, an overlay and an optional mask",
  )
  const [base, source, mask] = overlayFirst ? [entries[1], entries[0], entries[2]] : entries
  const { x, y, resize } = placement(s.geometry)
  const overlay = resize ? source.image.resize(resize, s.filter) : source.image
  return {
    ...base,
    grayChannel: false,
    alphaChannel: base.alphaChannel || s.compose === "copyalpha" || undefined,
    image: base.image.composite(overlay, {
      x,
      y,
      gravity: s.gravity,
      compose: s.compose,
      alphaChannel: base.alphaChannel,
      sourceAlphaChannel: source.alphaChannel,
      mask: mask?.image,
    }),
  }
}
function separateEntry(entry: Entry, selected?: Channel): Entry[] {
  const hasAlpha = entry.alphaChannel ?? entry.image.identify().hasAlpha
  const planes: Exclude<Channel, "rgba" | "rgb">[] = entry.grayChannel ? ["red"] : ["red", "green", "blue"]
  if (hasAlpha && selected !== "rgb") planes.push("alpha")
  const result = planes.filter(
    (c) => !selected || selected === "rgb" || selected === "rgba" || selected === c,
  )
  const gray = (image: MagickImage) => ({ ...entry, image, alphaChannel: false, grayChannel: true })
  if (!result.length) return [gray(MagickImage.create(entry.image.width, entry.image.height, "black"))]
  return result.map((channel) => gray(entry.image.separate(channel)))
}

function combineEntries(entries: Entry[]) {
  const image = MagickImage.combine(entries.map((e) => e.image))
  return {
    ...entries[0],
    image,
    alphaChannel: entries.length < 3 ? entries[0].alphaChannel : entries.length === 4,
    grayChannel: entries.length === 1 && entries[0].grayChannel,
  }
}
function montage(entries: Entry[], s: Settings) {
  const m = /^(\d*)x(\d*)$/.exec(s.tile ?? "x")
  option(m, "Expected -tile CxR")
  const cols = m[1] ? integer(Number(m[1]), "Columns", 1) : undefined,
    rows = m[2] ? integer(Number(m[2]), "Rows", 1) : undefined
  const columns = cols ?? (rows ? Math.ceil(entries.length / rows) : undefined)
  if (cols && rows) option(entries.length <= cols * rows, "Tile grid is too small")
  const { x, y, resize } = placement(s.geometry)
  option(x >= 0 && y >= 0, "Montage padding must be positive or zero")
  const tile = resize ? parseGeometry(resize.replace(/[!^<>]$/, "")) : undefined
  const images = entries.map(({ image }) => (resize ? image.resize(resize, s.filter) : image))
  const width = tile?.width ?? Math.max(...images.map((img) => img.width)),
    height = tile?.height ?? Math.max(...images.map((img) => img.height))
  const cells = images.map((img) =>
    img.extent({ width: width + 2 * x, height: height + 2 * y }, s.background, s.gravity),
  )
  return MagickImage.montage(cells, { columns, background: s.background })
}
function selected(value: string, entries: Entry[]) {
  const index = (n: number) => integer(n < 0 ? entries.length + n : n, "Image index", 0, entries.length - 1)
  return value.split(",").flatMap((part) => {
    const m = /^(-?\d+)(?:-(-?\d+))?$/.exec(part)
    option(m, `Invalid image selector: ${value}`)
    const a = index(Number(m[1])),
      b = index(Number(m[2] ?? m[1]))
    return Array.from({ length: Math.abs(b - a) + 1 }, (_, i) => a + Math.sign(b - a) * i)
  })
}

export async function run(args: string[]) {
  if (!args.length || ["-help", "--help", "help", "-h"].includes(args[0])) {
    process.stdout.write(help)
    return 0
  }
  if (["-version", "--version", "-v"].includes(args[0])) {
    const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"))
    process.stdout.write(`imagemagick-typescript ${version}\n`)
    return 0
  }
  if (args.length === 1 && args[0].startsWith("--")) {
    option(false, `Unknown option ${args[0]}. Run ${cliName} --help for usage.`)
  }
  if (args[0] === "-list") {
    const list = choice(args[1] ?? "", ["format", "filter", "gravity", "compose"] as const, "list")
    process.stdout.write(
      { format: formats, filter: filters, gravity: gravities, compose: composeModes }[list].join("\n") + "\n",
    )
    return 0
  }
  const argv = args.slice()
  const mode = ["identify", "compare", "composite", "montage", "convert"].includes(argv[0])
    ? argv.shift()!
    : "convert"
  const output = mode === "identify" ? undefined : argv.pop()
  if (mode !== "identify")
    option(output && (!output.startsWith("-") || output === "-"), "Expected an output path")
  let entries: Entry[] = []
  let s: Settings = {
    gravity: mode === "montage" ? "center" : "northwest",
    background: "white",
    borderColor: "#dfdfdf",
    fuzz: 0,
    compose: "over",
    draw: {},
    metric: "rmse",
  }
  const stack: { entries: Entry[]; settings: Settings }[] = []
  const requireImages = () => option(entries.length, "Expected an input image before this operation")
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i],
      flag = token.toLowerCase()
    const arg = () => {
      option(++i < argv.length, `Missing argument for ${token}`)
      return argv[i]
    }
    const color = () => {
      const v = arg()
      parseColor(v)
      return v
    }
    switch (flag) {
      case "(":
        stack.push({ entries, settings: s })
        entries = []
        s = { ...s, draw: { ...s.draw } }
        break
      case ")": {
        const previous = stack.pop()
        option(previous, "Unexpected closing parenthesis")
        requireImages()
        entries = previous.entries.concat(entries)
        s = previous.settings
        break
      }
      case "-size":
        s.size = parseGeometry(arg())
        break
      case "+size":
        s.size = undefined
        break
      case "-interlace":
        s.progressive = choice(arg(), ["none", "plane", "jpeg"] as const, "JPEG interlace") !== "none"
        break
      case "-quality":
        s.quality = integer(number(arg()), "Quality", 1, 100)
        break
      case "-depth":
        option(number(arg()) === 8, "The processing depth is 8 bits")
        break
      case "-filter":
        s.filter = choice(arg(), filters, "filter")
        break
      case "+filter":
        s.filter = undefined
        break
      case "-gravity":
        s.gravity = choice(arg(), gravities, "gravity")
        break
      case "+gravity":
        s.gravity = "northwest"
        break
      case "-geometry": {
        const geometry = arg()
        if (mode === "convert" && entries.length === 1 && !/^[+-]/.test(geometry)) {
          const [entry] = entries
          const parts = /^([^+-]+)([+-]\d+[+-]\d+)?$/.exec(geometry)
          option(parts, "Invalid geometry")
          entries = [{ ...entry, image: entry.image.resize(parts[1], s.filter) }]
          s.geometry = parts[2]
        } else s.geometry = geometry
        break
      }
      case "+geometry":
        s.geometry = undefined
        break
      case "-tile":
        s.tile = arg()
        break
      case "-background":
        s.background = color()
        break
      case "-bordercolor":
        s.borderColor = color()
        break
      case "-fill":
        s.draw.fill = color()
        break
      case "-stroke":
        s.draw.stroke = color()
        break
      case "-strokewidth":
        s.draw.strokeWidth = number(arg())
        break
      case "-antialias":
      case "+antialias":
        s.draw.antialias = flag[0] === "-"
        break
      case "-highlight-color":
        s.highlight = color()
        break
      case "-lowlight-color":
        s.lowlight = color()
        break
      case "-compose":
        s.compose = choice(
          arg()
            .replace(/[-_]/g, "")
            .replace(/^copyopacity$/i, "copyalpha")
            .replace(/^srcover$/i, "over"),
          composeModes,
          "compose mode",
        )
        break
      case "-channel":
        s.channel = choice(
          arg()
            .replace(/^r$/i, "red")
            .replace(/^g$/i, "green")
            .replace(/^b$/i, "blue")
            .replace(/^a$/i, "alpha"),
          ["red", "green", "blue", "alpha", "rgb", "rgba"] as const,
          "channel",
        )
        break
      case "+channel":
        s.channel = undefined
        break
      case "-fuzz":
        s.fuzz = finite(fraction(arg()), "fuzz", 0, 1)
        break
      case "-format":
        s.formatString = arg()
        break
      case "-verbose":
        s.verbose = true
        break
      case "-json":
      case "--json":
        s.json = true
        break
      case "-metric":
        s.metric = choice(arg(), ["ae", "mae", "mse", "rmse", "pae", "psnr"] as const, "metric")
        break
      case "-adjoin":
      case "+adjoin":
        s.adjoin = flag[0] === "-"
        break
      case "-delay":
        s.delay = integer(number(arg()), "Delay", 0, 65535)
        break
      case "-loop":
        s.loop = integer(number(arg()), "Loop", 0, 65535)
        break
      case "+repage":
      case "-coalesce":
        requireImages()
        break
      case "-reverse":
        requireImages()
        entries.reverse()
        break
      case "-delete":
      case "+delete": {
        requireImages()
        const indices = new Set(selected(flag === "+delete" ? "-1" : arg(), entries))
        entries = entries.filter((_, idx) => !indices.has(idx))
        break
      }
      case "-clone":
      case "+clone": {
        const source = stack.at(-1)?.entries ?? entries
        const indices = selected(flag === "+clone" ? "-1" : arg(), source)
        entries = entries.concat(indices.map((idx) => ({ ...source[idx] })))
        break
      }
      case "+swap":
      case "-swap": {
        requireImages()
        const indices = selected(flag === "+swap" ? "-2,-1" : arg(), entries)
        option(indices.length === 2, "Swap requires two indices")
        const [a, b] = indices
        ;[entries[a], entries[b]] = [entries[b], entries[a]]
        break
      }
      case "-composite":
        entries = [compose(entries, s)]
        break
      case "-append":
      case "+append":
      case "-flatten": {
        requireImages()
        const images = entries.map((e) => e.image)
        const image =
          flag === "-flatten"
            ? MagickImage.flatten(images, s.background)
            : MagickImage.append(images, flag === "-append" ? "vertical" : "horizontal", s)
        const info = image.identify()
        const alphaChannel = (flag !== "-flatten" && entries.some((e) => e.alphaChannel)) || info.hasAlpha
        entries = [
          {
            ...entries[0],
            image,
            alphaChannel,
            grayChannel: entries.every((e) => e.grayChannel) && info.grayscale,
          },
        ]
        break
      }
      case "-combine":
        requireImages()
        entries = [combineEntries(entries)]
        break
      case "-separate": {
        requireImages()
        entries = entries.flatMap((entry) => separateEntry(entry, s.channel))
        break
      }
      case "-write":
      case "+write":
        await writeOutput(entries, arg(), { ...s, delay: undefined })
        break
      default: {
        if (token === "-" || !/^[-+]/.test(token)) {
          const images = await readInput(token, s.size)
          entries.push(...images.map((entry) => ({ ...entry, delay: s.delay ?? entry.delay })))
        } else {
          const argIndex = i + 1
          const apply = operation(flag, arg, s)
          option(apply, `Unsupported option: ${token}`)
          requireImages()
          entries = entries.map((entry) => {
            const image = apply(entry.image, entry.alphaChannel ?? entry.image.identify().hasAlpha)
            let alphaChannel = entry.alphaChannel
            let grayChannel = entry.grayChannel
            if (flag === "-colorspace" || flag === "-type")
              grayChannel = /^(?:gr[ae]y|grayscale|bilevel)$/i.test(argv[argIndex])
            if (flag === "-grayscale" || (flag === "-alpha" && argv[argIndex].toLowerCase() === "extract"))
              grayChannel = true
            if (flag === "-alpha")
              alphaChannel = !["off", "remove", "extract"].includes(argv[argIndex].toLowerCase())
            if (
              flag === "-transparent" ||
              flag === "-opaque" ||
              flag === "-extent" ||
              flag === "-rotate" ||
              flag === "-draw"
            )
              alphaChannel = alphaChannel || image.identify().hasAlpha
            return { ...entry, image, alphaChannel, grayChannel }
          })
        }
      }
    }
    check(entries.length <= MAX_FRAMES, "Too many images", "LIMIT")
  }
  option(!stack.length, "Unclosed image stack")
  requireImages()
  if (mode === "identify") {
    if (s.json || s.verbose) {
      const result = entries.map((e) => ({
        name: e.name,
        ...e.image.identify(),
        delay: e.delay,
        loop: e.loop,
        ...(s.verbose ? { statistics: e.image.statistics() } : {}),
      }))
      process.stdout.write(JSON.stringify(result, null, 2) + "\n")
    } else
      entries.forEach((entry, i) =>
        process.stdout.write(formatInfo(entry, i, entries.length, s.formatString)),
      )
    return 0
  }
  let status = 0
  if (mode === "compare") {
    option(entries.length === 2, "Compare requires two input images")
    const [a, b] = entries.map((e) => e.image),
      result = a.compare(b, { fuzz: s.fuzz })
    const metric = result[s.metric as Exclude<keyof typeof result, "equal">]
    const display =
      s.metric === "ae" || s.metric === "psnr"
        ? String(metric)
        : `${Number((metric * 65535).toPrecision(6))} (${Number(metric.toPrecision(6))})`
    process.stderr.write(display + "\n")
    status = result.equal ? 0 : 1
    if (output === "null:") return status
    entries = [{ ...entries[0], image: a.difference(b, s) }]
  } else if (mode === "composite") entries = [compose(entries, s, true)]
  else if (mode === "montage") entries = [{ ...entries[0], image: montage(entries, s) }]
  await writeOutput(entries, output!, { ...s, delay: undefined })
  return status
}
