# ImageMagick TypeScript — Image editing and conversion in Node.js

Resize photos, composite layers and convert image formats with a TypeScript library and an ImageMagick-style CLI. The library also works with byte arrays in browser bundles.

Node.js 22.15+ · [Quick start](#quick-start) · [Features](https://github.com/Lakehouse-Typescript/imagemagick-typescript/blob/main/FEATURES.md) · [Guide](https://github.com/Lakehouse-Typescript/imagemagick-typescript/blob/main/GUIDE.md) · [Ecosystem](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs) · [Apache 2.0](LICENSE)

![Four versions of a mountain lake generated with the library](examples/contact-sheet.png)

## Quick start

Create a gradient and inspect its format from the repository root.

```sh
npm ci
npm run build
node dist/cli.js -size 640x360 gradient:navy-coral banner.png
node dist/cli.js identify -format '%m %wx%h\n' banner.png
```

The CLI writes `banner.png` and prints `PNG 640x360`. To reproduce the landscape above, run `npm run demo` and open `contact-sheet.png`.

## Guides

[Contact sheet example](examples/contact-sheet.mjs) · [Make a thumbnail](GUIDE.md#make-a-square-thumbnail) · [Work with bytes](GUIDE.md#work-with-bytes) · [CLI options](GUIDE.md#use-the-cli)
