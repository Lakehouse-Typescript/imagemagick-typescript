import { clamp, clone, finite, option, type Color, type Raster } from "./core.js"
import { parseColor } from "./color.js"
import { paint } from "./composite.js"

export type Point = readonly [x: number, y: number]
export interface DrawStyle {
  fill?: Color
  stroke?: Color
  strokeWidth?: number
  antialias?: boolean
}
export type Shape = (
  | { type: "point"; at: Point }
  | { type: "line" | "rectangle"; from: Point; to: Point }
  | { type: "circle"; center: Point; radius: number }
  | { type: "ellipse"; center: Point; rx: number; ry: number }
  | { type: "polygon" | "polyline"; points: readonly Point[] }
) &
  DrawStyle

function segmentDistance(x: number, y: number, [x1, y1]: Point, [x2, y2]: Point) {
  const dx = x2 - x1,
    dy = y2 - y1
  const t = clamp(((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy || 1))
  return Math.hypot(x - x1 - dx * t, y - y1 - dy * t)
}
function shapeInto(image: Raster, shape: Shape) {
  const line = shape.type === "line" || shape.type === "polyline"
  const fill = parseColor(shape.fill ?? "black")
  const stroke = parseColor(shape.stroke ?? (line ? fill : "none"))
  const half = finite(shape.strokeWidth ?? 1, "stroke width", 0) / 2
  function point([x, y]: Point) {
    finite(x, "x", -1e9, 1e9)
    finite(y, "y", -1e9, 1e9)
  }
  if (shape.type === "point") {
    point(shape.at)
    const x = Math.round(shape.at[0]),
      y = Math.round(shape.at[1])
    if (x >= 0 && x < image.width && y >= 0 && y < image.height)
      paint(image.data, (y * image.width + x) * 4, fill, 0, 1, "over")
    return
  }
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity
  let distance: (x: number, y: number) => number
  if (shape.type === "circle" || shape.type === "ellipse") {
    const [cx, cy] = shape.center
    point(shape.center)
    const rx = shape.type === "circle" ? shape.radius : shape.rx,
      ry = shape.type === "circle" ? shape.radius : shape.ry
    finite(rx, "horizontal radius", Number.MIN_VALUE)
    finite(ry, "vertical radius", Number.MIN_VALUE)
    left = cx - rx
    right = cx + rx
    top = cy - ry
    bottom = cy + ry
    distance = (x, y) => (Math.hypot((x - cx) / rx, (y - cy) / ry) - 1) * Math.min(rx, ry)
  } else {
    const points = "points" in shape ? shape.points : [shape.from, shape.to]
    option(points.length >= (shape.type === "polygon" ? 3 : 2), "Too few points")
    for (const p of points) {
      point(p)
      left = Math.min(left, p[0])
      right = Math.max(right, p[0])
      top = Math.min(top, p[1])
      bottom = Math.max(bottom, p[1])
    }
    if (shape.type === "rectangle") {
      distance = (x, y) => Math.max(left - x, x - right, top - y, y - bottom)
    } else {
      distance = (x, y) => {
        let inside = false,
          d = Infinity
        for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
          const [a, b] = points[i],
            [c, e] = points[j]
          if (i || !line) d = Math.min(d, segmentDistance(x, y, points[i], points[j]))
          if (!line && b > y !== e > y && x < ((c - a) * (y - b)) / (e - b) + a) inside = !inside
        }
        return inside ? -d : d
      }
    }
  }
  const edge = half + 1
  const x0 = Math.max(0, Math.floor(left - edge)),
    x1 = Math.min(image.width - 1, Math.ceil(right + edge))
  const y0 = Math.max(0, Math.floor(top - edge)),
    y1 = Math.min(image.height - 1, Math.ceil(bottom + edge))
  const coverage = (d: number) => (shape.antialias === false ? Number(d <= 0) : clamp(0.5 - d))
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const d = distance(x, y),
        i = (y * image.width + x) * 4
      if (!line && fill[3])
        paint(image.data, i, fill, 0, coverage(d - (shape.type === "rectangle" ? 0.5 : 0)), "over")
      if (stroke[3] && half) paint(image.data, i, stroke, 0, coverage(Math.abs(d) - half), "over")
    }
}
export function draw(src: Raster, shapes: Shape | readonly Shape[]): Raster {
  const out = clone(src)
  for (const shape of Array.isArray(shapes) ? shapes : [shapes]) shapeInto(out, shape)
  return out
}

/** Parse the coordinate-based subset of ImageMagick's drawing language. */
export function parseDraw(value: string, style: DrawStyle = {}): Shape[] {
  const tokens = value.match(/[a-z]+|[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?|[^,\s]+/gi) ?? []
  let pos = 0
  const result: Shape[] = []
  function n() {
    return finite(Number(tokens[pos++]), "draw coordinate")
  }
  function p(): Point {
    return [n(), n()]
  }
  while (pos < tokens.length) {
    const type = tokens[pos++].toLowerCase()
    if (type === "point") result.push({ ...style, type, at: p() })
    else if (type === "rectangle" || type === "line") result.push({ ...style, type, from: p(), to: p() })
    else if (type === "circle") {
      const center = p(),
        edge = p()
      result.push({ ...style, type, center, radius: Math.hypot(center[0] - edge[0], center[1] - edge[1]) })
    } else if (type === "ellipse") {
      const center = p(),
        rx = n(),
        ry = n()
      if (Number.isFinite(Number(tokens[pos])))
        option(n() === 0 && n() === 360, "Ellipse supports a full 0,360 arc")
      result.push({ ...style, type, center, rx, ry })
    } else if (type === "polygon" || type === "polyline") {
      const points: Point[] = []
      while (Number.isFinite(Number(tokens[pos]))) points.push(p())
      result.push({ ...style, type, points })
    } else option(false, `Unsupported draw primitive: ${type}`)
  }
  option(result.length, "Expected a draw primitive")
  return result
}
