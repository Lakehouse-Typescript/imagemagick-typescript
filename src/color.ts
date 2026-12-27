import names from "color-name"
import { allocate, byte, clamp, finite, integer, option, type Color, type Raster, type RGBA } from "./core.js"

export function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const a = s * Math.min(l, 1 - l)
  function channel(n: number) {
    const k = (n + h / 30 + 12) % 12
    return byte(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))))
  }
  return [channel(0), channel(8), channel(4)]
}
function component(part: string, scale: number): number {
  option(/^[+-]?(?:\d+\.?\d*|\.\d+)%?$/.test(part), `Invalid color component: ${part}`)
  return clamp(part.endsWith("%") ? Number(part.slice(0, -1)) / 100 : Number(part) / scale)
}
export function parseColor(value: Color): RGBA {
  if (typeof value !== "string") {
    option(
      Array.isArray(value) && (value.length === 3 || value.length === 4),
      "Expected an RGB or RGBA tuple",
    )
    const [r, g, b, a = 255] = value
    return [
      integer(r, "Red", 0, 255),
      integer(g, "Green", 0, 255),
      integer(b, "Blue", 0, 255),
      integer(a, "Alpha", 0, 255),
    ]
  }
  const text = value.trim().toLowerCase()
  if (text === "transparent" || text === "none") return [0, 0, 0, 0]
  const gray = /^gr[ea]y(\d{1,3})?$/.exec(text)
  if (gray) {
    const v = gray[1]
      ? Math.round(integer(Number(gray[1]), "Gray", 0, 100) * 2.55)
      : text === "gray"
        ? 126
        : 190
    return [v, v, v, 255]
  }
  const key = text.replaceAll(" ", "")
  if (Object.hasOwn(names, key)) return [...names[key], 255]
  if (/^#(?:[a-f\d]{3,4}|[a-f\d]{6}|[a-f\d]{8}|[a-f\d]{12}|[a-f\d]{16})$/.test(text)) {
    const size = text.length - 1
    const step = size % 3 === 0 ? size / 3 : size / 4
    const channel = (n: number) =>
      byte((parseInt(text.slice(1 + n * step, 1 + (n + 1) * step), 16) * 255) / (16 ** step - 1))
    return [channel(0), channel(1), channel(2), size === step * 4 ? channel(3) : 255]
  }
  const match = /^(rgba?|hsla?|graya?)\(([^()]+)\)$/.exec(text)
  option(match, `Unknown color: ${value}`)
  const parts = match[2]
    .trim()
    .replace(/\s*\/\s*/g, " ")
    .split(/\s*,\s*|\s+/)
  const count = match[1].startsWith("gray") ? 1 : 3
  option(parts.length === count || parts.length === count + 1, `Invalid color: ${value}`)
  const a = parts.length === count ? 255 : byte(255 * component(parts[count], 1))
  if (count === 1) {
    const v = byte(component(parts[0], 255) * 255)
    return [v, v, v, a]
  }
  if (match[1].startsWith("hsl")) {
    const h = finite(Number(parts[0].replace(/deg$/, "")), "hue") % 360
    return [...hslToRgb(h, component(parts[1], 1), component(parts[2], 1)), a]
  }
  return [
    byte(255 * component(parts[0], 255)),
    byte(255 * component(parts[1], 255)),
    byte(255 * component(parts[2], 255)),
    a,
  ]
}
export function colorToHex(color: Color, alpha = true): string {
  return (
    "#" +
    parseColor(color)
      .slice(0, alpha ? 4 : 3)
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("")
  )
}
export function solid(width: number, height: number, color: Color = "none"): Raster {
  const out = allocate(width, height)
  const c = parseColor(color)
  const view = new Uint32Array(out.data.buffer)
  out.data.set(c)
  view.fill(view[0])
  return out
}
export type GradientDirection = "horizontal" | "vertical" | "diagonal" | "radial"
export function gradient(
  width: number,
  height: number,
  from: Color = "white",
  to: Color = "black",
  direction: GradientDirection = "vertical",
): Raster {
  option(["vertical", "horizontal", "diagonal", "radial"].includes(direction), "Invalid gradient direction")
  const out = allocate(width, height),
    a = parseColor(from),
    b = parseColor(to)
  const dx = width - 1,
    dy = height - 1
  const scale = Math.max(1, dx * dx + dy * dy)
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const t =
        direction === "vertical"
          ? y / (dy || 1)
          : direction === "horizontal"
            ? x / (dx || 1)
            : direction === "diagonal"
              ? (x * dx + y * dy) / scale
              : clamp(Math.hypot(x * 2 - dx, y * 2 - dy) / Math.max(1, Math.min(dx || dy, dy || dx)))
      const alpha = a[3] * (1 - t) + b[3] * t
      for (let c = 0; c < 3; c++)
        out.data[i++] = alpha ? byte((a[c] * a[3] * (1 - t) + b[c] * b[3] * t) / alpha) : 0
      out.data[i++] = byte(alpha)
    }
  }
  return out
}
