# ImageMagick TypeScript - Resize, composite and convert images in Node.js

Edit photos from an ImageMagick-style CLI in Node.js or work directly with image bytes in TypeScript. The library also runs in browser bundles.

Node.js 22.15+ · [Quick start](#quick-start) · [Install from source](#install-from-source) · [CLI](#command-line) · [Features](https://github.com/Lakehouse-Typescript/imagemagick-typescript/blob/main/FEATURES.md) · [Guide](https://github.com/Lakehouse-Typescript/imagemagick-typescript/blob/main/GUIDE.md) · [Ecosystem](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs) · [Apache 2.0](LICENSE)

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

## Command line

After `npm run build`, use `node dist/cli.js --help` for options or `node dist/cli.js --version` to check the version. The installed command is `magick-ts`.

Run `node dist/cli.js banner.png -resize 320x180 preview.png`, then use `identify` on the smaller copy. The [image exchange example](https://github.com/Lakehouse-Typescript/lakehouse-ecosystem-docs/blob/main/docs/guides/independent-packages.md#exchange-rgba-frames) compares raw pixels across several tools.

## Install from source

### Run the local CLI

After `npm install` and `npm run build` in the repository root, use these commands to see the options and version for `magick-ts`.

```sh
npm run --silent cli -- --help
npm run --silent cli -- --version
```

### Test the npm archive

Pack the checkout and install the archive in a temporary project. The final command prints the version of `magick-ts` from that project.

```sh
npm install
app=$(mktemp -d)
npm pack --silent --pack-destination "$app"
npm --prefix "$app" install "$app"/*.tgz
"$app/node_modules/.bin/magick-ts" --version
```

## Guides

[Contact sheet example](examples/contact-sheet.mjs) · [Make a thumbnail](GUIDE.md#make-a-square-thumbnail) · [Work with bytes](GUIDE.md#work-with-bytes) · [CLI options](GUIDE.md#use-the-cli)
