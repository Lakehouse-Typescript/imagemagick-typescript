# ImageMagick TypeScript

Resize photos, composite layers and convert images with TypeScript or an ImageMagick-style CLI in Node.js. The library also works with image bytes in browser bundles.

Node.js 22.15+ · [Quick start](#quick-start) · [Features](https://github.com/Lakehouse-Typescript/imagemagick-typescript/blob/main/FEATURES.md) · [Guide](https://github.com/Lakehouse-Typescript/imagemagick-typescript/blob/main/GUIDE.md) · [Ecosystem](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs) · [Apache 2.0](LICENSE)

![Four versions of a mountain lake generated with the library](examples/contact-sheet.png)

## Quick start

Use the CLI to draw a navy-to-coral gradient. Run these commands from the repository root.

```sh
npm ci
npm run build
node dist/cli.js -size 640x360 gradient:navy-coral banner.png
node dist/cli.js identify -format '%m %wx%h\n' banner.png
```

Open `banner.png` to see the gradient. The `identify` command confirms the format and dimensions with `PNG 640x360`.

To make the landscape comparison above, run `npm run demo` and open `contact-sheet.png`.

## Guides

[Contact sheet example](examples/contact-sheet.mjs) · [Make a thumbnail](GUIDE.md#make-a-square-thumbnail) · [Work with bytes](GUIDE.md#work-with-bytes) · [CLI options](GUIDE.md#use-the-cli)
