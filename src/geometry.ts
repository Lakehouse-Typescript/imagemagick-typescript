import { finite, integer, option, pixels, type Size } from "./core.js"

export const gravities = [
  "northwest",
  "north",
  "northeast",
  "west",
  "center",
  "east",
  "southwest",
  "south",
  "southeast",
] as const
export type Gravity = (typeof gravities)[number]
export interface Placement {
  x?: number
  y?: number
  gravity?: Gravity
}
export interface Rectangle extends Size, Placement {}
export interface ResizeOptions {
  width?: number
  height?: number
  fit?: "contain" | "cover" | "fill"
  withoutEnlargement?: boolean
  withoutReduction?: boolean
  filter?: Filter
}
export const filters = [
  "point",
  "sample",
  "box",
  "triangle",
  "mitchell",
  "catrom",
  "lanczos",
  "area",
] as const
export type Filter = (typeof filters)[number]
export type ResizeGeometry = string | ResizeOptions

export function parseGeometry(text: string): Rectangle {
  const m = /^(\d+)x(\d+)(?:([+-]\d+)([+-]\d+)?)?$/i.exec(text)
  option(m, `Expected WxH or WxH+X+Y, received ${text}`)
  const width = Number(m[1]),
    height = Number(m[2])
  pixels(width, height)
  return {
    width,
    height,
    x: integer(Number(m[3] ?? 0), "X offset", -Number.MAX_SAFE_INTEGER),
    y: integer(Number(m[4] ?? 0), "Y offset", -Number.MAX_SAFE_INTEGER),
  }
}

export function offset(outer: Size, inner: Size, { gravity = "northwest", x = 0, y = 0 }: Placement = {}) {
  const index = gravities.indexOf(gravity)
  option(index >= 0, `Unknown gravity: ${gravity}`)
  integer(x, "X offset", -Number.MAX_SAFE_INTEGER)
  integer(y, "Y offset", -Number.MAX_SAFE_INTEGER)
  function axis(diff: number, alignment: number, shift: number) {
    return alignment === 0 ? shift : alignment === 2 ? diff - shift : Math.trunc(diff / 2) + shift
  }
  return {
    x: axis(outer.width - inner.width, index % 3, x),
    y: axis(outer.height - inner.height, Math.floor(index / 3), y),
  }
}

export function resizeDimensions(image: Size, geometry: ResizeGeometry): Size {
  const w = image.width,
    h = image.height
  pixels(w, h)
  let width: number | undefined, height: number | undefined
  let fit: ResizeOptions["fit"],
    shrink = false,
    enlarge = false
  if (typeof geometry === "string") {
    const m = /^(\d*\.?\d+)?(%?)(?:x(\d*\.?\d+)?(%?))?([!^<>@]*)$/i.exec(geometry)
    option(m && (m[1] || m[3]), `Invalid resize geometry: ${geometry}`)
    width = m[1] ? Number(m[1]) : undefined
    height = m[3] ? Number(m[3]) : undefined
    const flags = m[5]
    option(
      new Set(flags).size === flags.length &&
        !(flags.includes("<") && flags.includes(">")) &&
        !(flags.includes("!") && flags.includes("^")),
      `Conflicting geometry flags: ${geometry}`,
    )
    shrink = flags.includes(">")
    enlarge = flags.includes("<")
    fit = flags.includes("!") ? "fill" : flags.includes("^") ? "cover" : "contain"
    if (m[2] || m[4]) {
      option(!flags.includes("@"), "Choose percent or pixel area")
      const sx = width ?? height!,
        sy = height ?? width!
      width = (w * sx) / 100
      height = (h * sy) / 100
      fit = "fill"
    } else if (flags.includes("@")) {
      option(width !== undefined && height === undefined && fit === "contain", "Expected area@")
      const scale = Math.sqrt(width / (w * h))
      width = w * scale
      height = h * scale
      fit = "fill"
    }
  } else {
    ;({
      width,
      height,
      fit = "contain",
      withoutEnlargement: shrink = false,
      withoutReduction: enlarge = false,
    } = geometry)
    option(["contain", "cover", "fill"].includes(fit), `Unknown fit: ${fit}`)
    option(!shrink || !enlarge, "Conflicting size constraints")
  }
  option(width !== undefined || height !== undefined, "Width or height is required")
  if (width !== undefined) finite(width, "width", Number.MIN_VALUE)
  if (height !== undefined) finite(height, "height", Number.MIN_VALUE)
  if (fit !== "fill" || width === undefined || height === undefined) {
    const scale =
      width === undefined
        ? height! / h
        : height === undefined
          ? width / w
          : fit === "cover"
            ? Math.max(width / w, height / h)
            : Math.min(width / w, height / h)
    width = w * scale
    height = h * scale
  }
  const size = (v: number, old: number) =>
    Math.max(1, Math.round(shrink ? Math.min(v, old) : enlarge ? Math.max(v, old) : v))
  const result = { width: size(width, w), height: size(height, h) }
  pixels(result.width, result.height)
  return result
}
