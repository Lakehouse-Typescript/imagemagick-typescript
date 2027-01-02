import { finite, integer, option, type Size } from "./core.js"
import { MagickImage } from "./image.js"
import type { Compose } from "./composite.js"
import { parseGeometry, type Filter, type Gravity } from "./geometry.js"
import { parseColor } from "./color.js"
import { parseDraw, type DrawStyle } from "./draw.js"
import type { OutputOptions } from "./cli-io.js"
import type { Channel } from "./effects.js"

export interface Settings extends OutputOptions {
  size?: Size
  filter?: Filter
  gravity: Gravity
  background: string
  borderColor: string
  fuzz: number
  compose: Compose
  geometry?: string
  draw: DrawStyle
  channel?: Channel
  tile?: string
  verbose?: boolean
  json?: boolean
  metric: string
  highlight?: string
  lowlight?: string
}

export function choice<T extends string>(value: string, choices: readonly T[], label: string): T {
  const match = choices.find((c) => c === value.toLowerCase())
  option(match, `Unknown ${label}: ${value}`)
  return match
}

export function number(text: string) {
  option(
    typeof text === "string" && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(text),
    `Invalid number: ${text}`,
  )
  return finite(Number(text), "number")
}

export function fraction(text: string) {
  return text.endsWith("%") ? number(text.slice(0, -1)) / 100 : number(text) / 65535
}

function pair(text: string) {
  const m = /^(\d+)(?:x(\d+))?$/.exec(text)
  option(m, "Expected a size or WxH")
  return [Number(m[1]), Number(m[2] ?? m[1])] as const
}

export function placement(geometry?: string) {
  if (!geometry) return { x: 0, y: 0 }
  const match = /^(?:(\d+x\d+[!^<>]?))?(?:([+-]\d+)([+-]\d+))?$/.exec(geometry)
  option(match, `Invalid placement: ${geometry}`)
  return { resize: match[1], x: Number(match[2] ?? 0), y: Number(match[3] ?? 0) }
}

function pieces(text: string, max: number) {
  const values = text.split(/[,x]/)
  option(values.length <= max, `Too many values: ${text}`)
  return values
}

export function operation(
  flag: string,
  arg: () => string,
  s: Settings,
): ((img: MagickImage, alpha: boolean) => MagickImage) | undefined {
  const selectedChannels =
    (apply: (img: MagickImage, channel: Channel, alpha: boolean) => MagickImage) =>
    (img: MagickImage, alpha: boolean) => {
      if (!alpha && s.channel === "alpha") return img
      const channel = !s.channel || s.channel === "rgba" ? (alpha ? "rgba" : "rgb") : s.channel
      return apply(img, channel, alpha)
    }
  switch (flag) {
    case "-resize":
    case "-thumbnail":
    case "-sample":
    case "-scale": {
      const geometry = arg(),
        filter =
          flag === "-sample"
            ? "sample"
            : flag === "-scale"
              ? "area"
              : (s.filter ?? (flag === "-thumbnail" ? "lanczos" : undefined))
      return (img, alpha) => img.resize(geometry, filter ?? (alpha ? "mitchell" : undefined))
    }
    case "-crop":
    case "-extent": {
      const rect = parseGeometry(arg())
      return (img) =>
        flag === "-crop" ? img.crop(rect, s.gravity) : img.extent(rect, s.background, s.gravity)
    }
    case "-rotate": {
      const degrees = number(arg())
      return (img) => img.rotate(degrees, s.background)
    }
    case "-roll": {
      const { x, y } = placement(arg())
      return (img) => img.roll(x, y)
    }
    case "-trim":
      return (img) => img.trim(s.fuzz)
    case "-border": {
      const [x, y] = pair(arg())
      return (img) => img.border(x, y, s.borderColor)
    }
    case "-flip":
    case "-flop":
    case "-transpose":
    case "-transverse": {
      const op = flag.slice(1) as "flip" | "flop" | "transpose" | "transverse"
      return (img) => img.transform(op)
    }
    case "-strip":
      return (img) => img.strip()
    case "-auto-orient":
      return (img) => img.autoOrient()
    case "-colorspace":
    case "-type": {
      const type = choice(
        arg(),
        ["gray", "grey", "grayscale", "srgb", "truecolor", "truecoloralpha", "bilevel"] as const,
        "colorspace",
      )
      if (type === "bilevel") return (img) => img.threshold()
      if (type === "srgb" || type.startsWith("truecolor")) return (img) => img
      return (img) => img.grayscale()
    }
    case "-grayscale":
      choice(arg(), ["rec709luma"] as const, "grayscale method")
      return (img) => img.grayscale()
    case "-threshold":
    case "-solarize": {
      const value = fraction(arg())
      return selectedChannels((img, channel, alpha) => {
        if (flag === "-solarize") return img.solarize(value, channel)
        const result = img.threshold(value, s.channel && channel)
        return !s.channel && alpha ? result.alpha("copy") : result
      })
    }
    case "-negate":
      return selectedChannels((img, channel) => img.negate(channel))
    case "-gamma": {
      const value = number(arg())
      return selectedChannels((img, channel) => img.gamma(value, channel))
    }
    case "-level": {
      const values = pieces(arg(), 3)
      const black = fraction(values[0]),
        white = values[1] ? fraction(values[1]) : 1 - black,
        mid = values[2] ? number(values[2]) : 1
      return selectedChannels((img, channel) => img.level(black, white, mid, channel))
    }
    case "-modulate":
    case "-brightness-contrast": {
      const [a, b, c] = pieces(arg(), flag === "-modulate" ? 3 : 2).map(number)
      if (flag === "-modulate") return (img) => img.modulate(a, b, c)
      return selectedChannels((img, channel) => img.brightnessContrast(a, b, channel))
    }
    case "-auto-level":
      return selectedChannels((img, channel) => {
        // Independent auto-level stretches color channels only.
        if (channel === "alpha") return img
        const colors = s.channel && channel === "rgba" ? "rgb" : channel
        return img.autoLevel({ channel: colors, synchronize: !s.channel })
      })
    case "-equalize":
      return selectedChannels((img, channel) => img.equalize({ channel, synchronize: !s.channel }))
    case "-transparent":
    case "-opaque": {
      const color = arg()
      parseColor(color)
      return (img) => img.replaceColor(color, flag === "-opaque" ? (s.draw.fill ?? "black") : "none", s.fuzz)
    }
    case "-alpha": {
      const mode = choice(
        arg(),
        ["remove", "on", "off", "opaque", "transparent", "extract", "copy", "set"] as const,
        "alpha operation",
      )
      return (img) => (mode === "remove" ? img.flatten(s.background) : img.alpha(mode))
    }
    case "-blur":
    case "-gaussian-blur":
    case "-sharpen":
    case "-unsharp": {
      const value = arg()
      const match = /^(\d*)(?:x([\d.]+))?(?:\+([\d.]+)(?:\+([\d.]+))?)?$/.exec(value)
      option(match && (match[1] || match[2]), `Invalid radius and sigma: ${value}`)
      const radius = Number(match[1]),
        sigma = number(match[2] ?? "1"),
        amount = number(match[3] ?? "1"),
        threshold = number(match[4] ?? "0")
      return selectedChannels((img, channel) => {
        if (flag === "-blur") return img.blur(sigma, radius, channel)
        if (flag === "-gaussian-blur") return img.gaussianBlur(sigma, radius, channel)
        return img.sharpen(sigma, amount, radius, threshold, channel)
      })
    }
    case "-convolve": {
      const kernel = arg()
        .trim()
        .split(/[,\s]+/)
        .map(number)
      return selectedChannels((img, channel, alpha) =>
        img.convolve(kernel, 0, { channel, normalize: true, alphaWeighted: alpha }),
      )
    }
    case "-colors": {
      const colors = integer(number(arg()), "Colors", 2, 256)
      s.colors = colors
      return (img) => img.quantize(colors)
    }
    case "-draw": {
      const shapes = parseDraw(arg(), s.draw)
      return (img) => img.draw(shapes)
    }
    default:
      return undefined
  }
}
