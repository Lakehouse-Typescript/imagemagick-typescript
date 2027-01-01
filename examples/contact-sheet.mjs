// Run `npm run demo` from the repository root.

import { Image } from "imagemagick-typescript"
import { writeImage } from "imagemagick-typescript/node"

// All source pixels are generated here. Run with an output path to pick the format.
const width = 640,
  height = 440
const disk = (x, y, radius, fill) => ({ type: "circle", center: [x, y], radius, fill })
const polygon = (points, fill) => ({ type: "polygon", points, fill })
const rect = (x, y, w, h, fill) => ({ type: "rectangle", from: [x, y], to: [x + w - 1, y + h - 1], fill })
let sky = Image.gradient(width, 300, "#494887", "#ff977c")
sky = sky.draw([disk(411, 158, 74, "#ffd794"), disk(411, 158, 61, "#ffe6b0")])
const stars = []
let seed = 173
function random() {
  seed = Math.imul(seed, 16807) >>> 0
  return seed / 4294967296
}
for (let i = 0; i < 64; i++)
  stars.push(disk(random() * width, random() * 128, 0.4 + random() * 1.4, "#ffe9c5c0"))
sky = sky.draw(stars)
const peaks = [
  polygon(
    [
      [0, 205],
      [106, 143],
      [180, 198],
      [268, 129],
      [326, 179],
      [372, 153],
      [455, 214],
      [543, 122],
      [640, 183],
      [640, 300],
      [0, 300],
    ],
    "#a56585",
  ),
  polygon(
    [
      [0, 229],
      [86, 181],
      [179, 217],
      [292, 165],
      [387, 231],
      [484, 192],
      [542, 217],
      [640, 152],
      [640, 300],
      [0, 300],
    ],
    "#604c79",
  ),
  polygon(
    [
      [0, 167],
      [83, 207],
      [138, 201],
      [243, 248],
      [350, 261],
      [465, 226],
      [498, 234],
      [640, 194],
      [640, 300],
      [0, 300],
    ],
    "#33365f",
  ),
]
const horizon = 270
const scene = sky.draw(peaks).crop({ width, height: horizon })
const lake = Image.gradient(width, height - horizon, "#e58d86", "#5c618e").composite(
  scene
    .flip()
    .crop({ width, height: height - horizon })
    .blur(3),
  { opacity: 0.44 },
)
const reflection = []
for (let i = 0; i < 70; i++) {
  const y = random() ** 2 * (height - horizon),
    x = 405 + (random() - 0.5) * (80 + y * 0.85)
  reflection.push(rect(x, y, random() * 46 + 3, 1 + random(), i % 3 ? "#ffd09788" : "#ffd097cc"))
}
const land = [
  polygon(
    [
      [0, 315],
      [95, 328],
      [180, 368],
      [283, 396],
      [358, 441],
      [0, 441],
    ],
    "#192948",
  ),
  polygon(
    [
      [640, 321],
      [555, 346],
      [502, 385],
      [419, 441],
      [640, 441],
    ],
    "#192948",
  ),
]
function pine(x, y, h) {
  const color = "#152443"
  land.push(rect(x - h * 0.018, y - h * 0.72, h * 0.036, h * 0.73, color))
  for (let i = 0; i < 4; i++) {
    const w = h * (0.075 + i * 0.028),
      top = y - h + i * h * 0.17
    land.push(
      polygon(
        [
          [x, top],
          [x - w, top + h * 0.36],
          [x + w, top + h * 0.36],
        ],
        color,
      ),
    )
  }
}
for (let i = 0; i < 21; i++) {
  const x = random() * 200
  pine(x, 335 + x * 0.32, 32 + random() * 85)
}
pine(59, 341, 187)
pine(109, 364, 133)
pine(562, 384, 147)
pine(610, 375, 189)
pine(520, 401, 89)
const original = Image.append([scene, lake.draw(reflection)])
  .draw(land)
  .resize("480x330", "lanczos")
const cool = original.modulate(105, 88, 73)
const mono = original.grayscale().autoLevel()
const poster = original.quantize(7)
const sheet = Image.montage([original, cool, mono, poster], {
  columns: 2,
  gap: 12,
  padding: 16,
  background: "#fffaef",
})
const output = process.argv[2] ?? "contact-sheet.png"
await writeImage(sheet, output)
console.log(`Wrote ${sheet.width}×${sheet.height} to ${output}`)

const animation = process.argv[3]
if (animation) {
  const { writeSequence } = await import("imagemagick-typescript/node")
  const frames = [original, cool, mono, poster].map((frame) => frame.resize("320x220"))
  await writeSequence({ frames, loop: 0 }, animation, { delay: 100 })
}
