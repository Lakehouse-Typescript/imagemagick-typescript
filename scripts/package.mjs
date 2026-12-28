import { execFileSync } from "node:child_process"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { equal, ok, match } from "node:assert/strict"
import { createContext, runInContext } from "node:vm"
import { buildSync } from "esbuild"

const cwd = mkdtempSync(join(tmpdir(), "imagemagick-typescript-install-"))
const run = (program, args) => execFileSync(program, args, { cwd, encoding: "utf8" })
try {
  const [tar] = JSON.parse(
    execFileSync("npm", ["pack", "--json", "--silent", "--pack-destination", cwd], { encoding: "utf8" }),
  )
  const paths = tar.files.map((f) => f.path)
  for (const path of [
    "dist/index.js",
    "dist/index.d.ts",
    "dist/cli.js",
    "dist/node.js",
    "README.md",
    "GUIDE.md",
    "FEATURES.md",
    "LICENSE",
    "examples/contact-sheet.mjs",
  ])
    ok(paths.includes(path), path)
  ok(paths.every((path) => !/^src\/|^test\/|^scripts\/|^node_modules\//.test(path)))
  writeFileSync(
    join(cwd, "package.json"),
    JSON.stringify({ name: "image-consumer", private: true, type: "module" }),
  )
  run("npm", [
    "install",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "--prefer-offline",
    join(cwd, tar.filename),
  ])
  writeFileSync(join(cwd, "consumer.ts"), readFileSync("test/api.ts"))
  run(resolve("node_modules/.bin/tsc"), [
    "--strict",
    "--noEmit",
    "--target",
    "es2023",
    "--module",
    "nodenext",
    "consumer.ts",
  ])
  const bin = (name) => join(cwd, "node_modules", ".bin", name)
  run(bin("magick-ts"), ["-size", "9x4", "gradient:navy-orange", "demo.png"])
  equal(run(bin("imagemagick-typescript"), ["identify", "-format", "%m %wx%h", "demo.png"]), "PNG 9x4")
  run(process.execPath, [
    "node_modules/imagemagick-typescript/examples/contact-sheet.mjs",
    "contact.png",
    "cycle.gif",
  ])
  equal(run(bin("magick-ts"), ["identify", "-format", "%wx%h", "contact.png"]), "1004x704")
  equal(run(bin("magick-ts"), ["identify", "-format", "%n", "cycle.gif[0]"]), "1")
  match(
    run(process.execPath, [
      "--input-type=module",
      "-e",
      `
    import { readImage, readSequence } from "imagemagick-typescript/node"
    import { decode } from "imagemagick-typescript"
    const image=await readImage("demo.png")
    const result=decode(image.rotate(90).encode("jpeg",{progressive:true}))
    console.log(result.width,result.height,(await readSequence("cycle.gif")).frames.length)
  `,
    ]),
    /4 9 4/,
  )
  // Exercise the installed browser entry in a JS realm without Node globals.
  const result = buildSync({
    absWorkingDir: cwd,
    entryPoints: ["imagemagick-typescript"],
    bundle: true,
    platform: "browser",
    format: "iife",
    globalName: "Magick",
    write: false,
  })
  const browser = createContext({ TextEncoder, TextDecoder })
  runInContext(result.outputFiles[0].text, browser)
  for (const format of ["png", "jpeg", "gif", "tiff", "bmp", "ppm", "pgm", "pbm", "pam"]) {
    const [w, h] = runInContext(
      `(() => {
      const img=Magick.createImage(9,5,"#dd0055").rotate(90)
      const result=Magick.decode(img.encode("${format}"))
      return [result.width,result.height]
    })()`,
      browser,
    )
    equal(w, 5)
    equal(h, 9)
  }
  console.log(
    `Verified ${tar.filename} (${tar.size} bytes), public types, Node API, both CLI names, example and browser bundle`,
  )
} finally {
  rmSync(cwd, { recursive: true, force: true })
}
