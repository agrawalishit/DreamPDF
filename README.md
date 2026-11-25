# DreamPDF

A fully offline PDF toolbox for Windows. Your files never leave your computer.

Merge, split, extract, delete, reorder and rotate pages, add page numbers and watermarks, turn images into pages and pages into images, crop and straighten, enhance scans for printing, compress, lock and unlock with a password, print, read two files side by side, and mark up pages with a pen, highlighter, shapes, text boxes and pictures.

Scans, photos and readable handwriting (English letters) are read automatically, so you can search (Ctrl+F), select and copy their text. Saved PDFs keep it.

## Install

Download the latest `DreamPDF_x.y.z_x64-setup.exe` from [Releases](../../releases/latest) and run it. Windows may warn about an unknown publisher because the app isn't commercially code-signed; choose **More info**, then **Run anyway**.

The app tells you when a new version is available, and installs it with one click.

## Network use

The only thing DreamPDF does online is check GitHub for a new version. That check can be turned off in Settings. Your documents are never sent anywhere.

## Credits

Reading text from scans uses [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR)'s PP-OCRv6 models (Apache 2.0; the alphabet is cut down, see `scripts/make-ocr-models.py`) on [ONNX Runtime](https://github.com/microsoft/onnxruntime) (MIT), bundled with the app so it works offline.

## Development

Requires Node 24, and Rust for the desktop app.

```bash
npm install
```

```bash
npm test
```

```bash
npm run dev -w @dreampdf/desktop
```

The native app runs from `apps/desktop` with `npx tauri dev`. `packages/engine` holds the PDF logic in plain TypeScript; `apps/desktop` holds the React interface and the Tauri shell.
