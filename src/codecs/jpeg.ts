import { decodeJpeg as read, encodeJpeg as write, JpegLimitError, JpegUnsupportedError } from "@jimp/jpeg-js"
import { check, dataView, integer, MagickError, pixels, type Raster } from "../core.js"

function orientation(exif?: Uint8Array): number {
  if (!exif) return 1
  // jpeg-js strips "Exif" and the first of the two NULs from APP1.
  const tiff = exif[0] === 0 ? exif.subarray(1) : exif
  if (tiff.length < 8) return 1
  const v = dataView(tiff),
    le = tiff[0] === 73
  if ((!le && tiff[0] !== 77) || tiff[1] !== tiff[0] || v.getUint16(2, le) !== 42) return 1
  const offset = v.getUint32(4, le)
  if (offset + 2 > tiff.length) return 1
  const count = v.getUint16(offset, le)
  for (let i = 0, p = offset + 2; i < count && p + 12 <= tiff.length; i++, p += 12) {
    if (v.getUint16(p, le) === 274 && v.getUint16(p + 2, le) === 3 && v.getUint32(p + 4, le) === 1) {
      const value = v.getUint16(p + 8, le)
      if (value >= 1 && value <= 8) return value
    }
  }
  return 1
}
export function decodeJpeg(bytes: Uint8Array, limit: number) {
  check(bytes[0] === 255 && bytes[1] === 216, "Invalid JPEG signature")
  let decoded
  try {
    decoded = read(bytes, {
      tolerantDecoding: false,
      maxResolutionInMP: limit / 1e6,
      maxMemoryUsageInMB: 512,
    })
  } catch (error) {
    if (error instanceof JpegLimitError) throw new MagickError("LIMIT", error.message, { cause: error })
    if (error instanceof JpegUnsupportedError)
      throw new MagickError("UNSUPPORTED", error.message, { cause: error })
    throw error
  }
  const { width, height, data } = decoded
  pixels(width, height, limit)
  return { width, height, data, orientation: orientation(decoded.exifBuffer) }
}
export function encodeJpeg(image: Raster, quality = 90, progressive = false): Uint8Array {
  integer(quality, "JPEG quality", 1, 100)
  check(image.width <= 65535 && image.height <= 65535, "JPEG dimensions exceed 65535", "LIMIT")
  return write(image, { quality, progressive })
}
