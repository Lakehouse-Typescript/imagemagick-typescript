# Image and command reference

[Project overview](README.md) · [Quick start](README.md#quick-start) · [CLI](README.md#command-line) · [Guide](GUIDE.md)

[Pixel model](#pixel-model) · [Formats](#formats) · [Geometry](#geometry) · [Editing](#editing) · [Inspection and comparison](#inspection-and-comparison) · [Execution limits](#execution-limits)

## Pixel model

Images use straight-alpha, row-major RGBA8 in sRGB. Coordinates start at the upper left. Angles increase clockwise. RGB and RGBA tuples use integer components from 0 through 255. Color strings accept named colors, `none`, `transparent`, hexadecimal RGB and RGBA, `rgb()`, `rgba()`, `gray()`, `hsl()` and `hsla()`.

Every processing step produces 8-bit channels. Interpolation and Gaussian blur weight colors by alpha to keep transparent edges clean. Writers produce fresh pixel data. JPEG and TIFF input orientation is available as `image.orientation`. Apply `autoOrient()` to bake that orientation into the pixels. GIF frame delays and loop counts travel with decoded sequences.

## Formats

| Format | Reading                                                                                                                                                                            | Writing                                                                                              |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| PNG    | Grayscale, indexed, RGB and alpha, 1 through 16 bits as defined by PNG, Adam7, transparency keys, chunk and zlib checksums                                                         | RGBA8 with adaptive scanline filters                                                                 |
| JPEG   | Baseline and progressive JPEG with EXIF orientation                                                                                                                                | Baseline or progressive, quality 1–100, default 90                                                   |
| GIF    | GIF87a and GIF89a, local and global palettes, interlacing, full-canvas frames, disposal and timing                                                                                 | One or more equal-size frames, 2–256 colors, binary transparency, centisecond delay and repeat count |
| TIFF   | Classic TIFF in either byte order, interleaved strips, unsigned 1/2/4/8/16-bit gray, palette or RGB samples, alpha, horizontal prediction, uncompressed, PackBits, LZW and DEFLATE | One or more RGBA8 pages with uncompressed strips and unassociated alpha                              |
| BMP    | Windows bitmap headers, 1/4/8-bit palettes, 24-bit BGR and 32-bit BGRX or standard BGRA masks                                                                                      | 32-bit V4 BGRA with explicit alpha                                                                   |
| Netpbm | ASCII and binary PBM, PGM and PPM, plus grayscale and RGB PAM with optional alpha, up to 16 bits                                                                                   | Binary PBM, PGM, PPM and RGBA PAM                                                                    |
| Raw    | `rgb`, `rgba` and `gray` with explicit width and height                                                                                                                            | Packed 8-bit samples                                                                                 |

`decode` detects file signatures and reads the first image. `decodeSequence` returns every GIF frame or TIFF page. `encodeSequence` writes GIF by default and accepts `{ format: "tiff" }` for a document. `writeImage` and `writeSequence` infer the format from the file extension. JPEG, PBM, PGM and PPM flatten transparency against the selected background, white by default.

## Geometry

| Example                  | Result                                                                    |
| ------------------------ | ------------------------------------------------------------------------- |
| `640x480`                | Fit within a box and keep aspect ratio                                    |
| `640x480^`               | Cover the box and keep aspect ratio                                       |
| `640x480!`               | Set both dimensions independently                                         |
| `640x` or `x480`         | Fix one dimension and scale the other                                     |
| `50%` or `200x50%`       | Scale both axes together or separately                                    |
| `640x480>` or `640x480<` | Shrink only or enlarge only                                               |
| `10000@`                 | Scale toward the requested pixel area, rounding each dimension            |
| `80x60+12+8`             | Place an 80 by 60 rectangle at an offset relative to the selected gravity |

Use `resize({ width, height, fit, filter, withoutEnlargement, withoutReduction })` for typed settings. Fit values are `contain`, `cover` and `fill`. Filters include point, sample, box, area, triangle, Catmull–Rom (`catrom`), Mitchell and Lanczos. `sample` and `point` follow distinct tie rules at exact pixel boundaries.

`crop` returns a single rectangle clipped to the source. `extent` expands or crops a canvas. Both accept signed offsets and all nine gravity positions. The other spatial operations are `trim`, `border`, `roll`, `flip`, `flop`, `transpose`, `transverse`, `rotate` and `autoOrient`. Right-angle rotations remap pixels exactly. Other rotations use inverse mapping with bilinear sampling on an expanded canvas.

## Editing

| Group           | Methods and settings                                                                                                        |
| --------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Tone            | `grayscale`, `threshold`, `negate`, `solarize`, `gamma`, `level`, `autoLevel`, `equalize`, `brightnessContrast`, `modulate` |
| Detail          | `blur`, `gaussianBlur`, `sharpen`, `convolve` with an odd square kernel                                                     |
| Color and alpha | `quantize`, `opacity`, `replaceColor`, `transparent`, `flatten`, `alpha`, `separate`, `Image.combine`                       |
| Drawing         | Points, lines, rectangles, circles, full ellipses, polygons and polylines with fill, stroke, width and antialiasing         |
| Layers          | `composite` with gravity, offsets, mask and opacity, `Image.append`, `Image.flatten` and `Image.montage`                    |
| Measurement     | `identify`, `pixel`, `histogram`, `statistics`, `compare` and `difference`                                                  |

Composition modes are `over`, `src`, `dstover`, `srcin`, `srcout`, `srcatop`, `dstin`, `dstout`, `dstatop`, `xor`, `plus`, `multiply`, `screen`, `overlay`, `darken`, `lighten`, `difference`, `exclusion` and `copyalpha`. An optional mask uses its luminance times its alpha. Arithmetic modes use ImageMagick 7 channel conventions. A mask has the same dimensions as its overlay.

Library thresholds, opacity and fuzz use fractions from 0 to 1. CLI threshold and fuzz accept percentages or 16-bit quantum values. `modulate` uses percentages with 100 as the neutral value. The library defaults to RGB for color adjustments. The CLI tracks active alpha for operations such as `-negate`. Use `-channel RGB` to select just the color channels.

`autoLevel()` uses a shared range and `equalize()` uses a shared luminance histogram. To stretch channels independently, use `image.autoLevel({ channel: "rgb" })` or `-channel RGB -auto-level +channel`. For a shared curve that includes alpha, use `{ channel: "rgba", synchronize: true }`. Brightness and contrast both use values from −100 to 100.

`blur(sigma, radius)` samples across each pixel and `gaussianBlur(sigma, radius)` samples pixel centers. A radius of zero selects the support automatically. Both methods take an optional third channel argument. For a weighted average that preserves clean transparent edges, use `image.convolve(kernel, 0, { normalize: true, alphaWeighted: true, channel: "rgba" })`. The CLI normalizes kernels and weights colors by active alpha. The library's two-argument form applies the supplied coefficients and bias to RGB.

`-separate` emits an opaque grayscale image for each active channel, including alpha when present. Use `-channel RGB -separate +channel` for color planes only. `Image.combine` and `-combine` use the intensity of each input in red, green, blue, alpha order. Three planes give opaque RGB. Four planes restore RGBA. With one or two planes, the remaining channels come from the first image.

## Inspection and comparison

`identify -json` returns an array of image descriptions. `-verbose` adds channel statistics. Format strings accept `%f`, `%i`, `%t`, `%e`, `%m`, `%w`, `%h`, `%z`, `%k`, `%n`, `%p`, `%s`, `%T`, `%[channels]`, `%[colorspace]`, `%[opaque]`, `%[orientation]`, `%[mean]`, `%[hex:p{0,0}]` and `%[pixel:p{0,0}]`.

Comparisons take equally sized images. `ae` counts pixels beyond fuzz. `mae`, `mse`, `rmse` and `pae` are normalized. `psnr` is in decibels and reaches infinity for identical samples. `difference` highlights changed pixels in red and matches in white. The CLI reports normalized errors alongside their 16-bit equivalents.

## Execution limits

The engine accepts up to 256 MiB of input bytes, 67,108,864 pixels per image or decoded sequence, 1,000,000 pixels per axis, and 4,096 frames. Individual formats have additional layout limits. Decode options can lower the pixel budget. In-memory transformations allocate output and temporary buffers, so peak memory depends on the workload.

The CLI reads local paths, explicit raw data, standard input and generated canvases. Output targets include local paths, numbered file patterns, format-prefixed standard output, `info:` and `null:`. GIF frames are coalesced when read. Crops start a fresh canvas. The CLI reports a specific diagnostic for options and formats outside the supported set.

The [reference suite](scripts/parity.mjs) checks the selected operations against ImageMagick 7. It uses exact comparisons for integer remapping and explicit per-case tolerances for resampling, color conversion and codecs. These checks describe the tested cases. The implementation uses its own RGBA8 pipeline, resampling choices, palette generation and encoders.
