import { open, writeFile } from "node:fs/promises"
import { extname } from "node:path"
import { option, check, MAX_BYTES, type ImageDataLike } from "./core.js"
import { decode, decodeSequence, encodeSequence, type ImageSequence } from "./image.js"
import { encode, parseFormat, type DecodeOptions, type EncodeOptions, type Format } from "./codecs/index.js"
import type { GifOptions } from "./codecs/gif.js"

export function formatFromPath(path: string) {
  return parseFormat(extname(path).slice(1))
}
export async function readBytes(path: string): Promise<Uint8Array> {
  const file = await open(path, "r")
  try {
    const stat = await file.stat()
    check(stat.size <= MAX_BYTES, "Input exceeds byte limit", "LIMIT")
    return await file.readFile()
  } finally {
    await file.close()
  }
}
export async function readImage(path: string, options?: DecodeOptions) {
  return decode(await readBytes(path), options)
}
export async function readSequence(path: string, options?: DecodeOptions) {
  return decodeSequence(await readBytes(path), options)
}
export async function writeImage(
  image: ImageDataLike,
  path: string,
  options: EncodeOptions & { format?: Format } = {},
) {
  await writeFile(path, encode(image, options.format ?? formatFromPath(path), options))
}
export async function writeSequence(sequence: ImageSequence, path: string, options?: GifOptions) {
  const format = formatFromPath(path)
  option(format === "gif" || format === "tiff", "Sequence output uses GIF or TIFF")
  await writeFile(path, encodeSequence(sequence, { ...options, format }))
}
