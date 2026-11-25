# OCR

How DreamPDF reads scans and photos, what has been measured, and what is left. Update this file with every change to OCR.

## Where things are

- `apps/desktop/src/lib/ocrEngine.ts`: the engine (since 2026-11-25): PP-OCRv6's two small networks, with our own code around them. One network finds lines of text at any angle (`findLines`), the other reads each line (`readBoxes`). `orient` reads a few lines both ways round and turns the page's lines the surer way, so sideways and upside-down pages work. `toLine` turns the reading network's timesteps into word positions. Pure: the networks are passed in.
- `apps/desktop/src/lib/ocrLayout.ts`: reading order (columns, tables, rows), along the direction the text runs in. Pure.
- `apps/desktop/src/lib/ocrRules.ts`: which lines are kept, and the white-border cut. Pure. The benchmark runs these three files as they are.
- `apps/desktop/src/lib/ocrWorker.ts`: runs the networks with ONNX Runtime Web (WebAssembly) in a worker.
- `apps/desktop/src/lib/ocr.ts`: which pages need reading, the queue (nearest page to the one being read first; only pages of open documents), rendering at 300 DPI (9 MP at most), turning lines into PDF user space (`HiddenLine`, with each word's place).
- `apps/desktop/ocr-models/`: the models (Apache 2.0, from huggingface.co/PaddlePaddle). `find-*` finds lines, `read-*` reads them; `small` on the PC, `tiny` on the phone. `scripts/make-ocr-models.py` made them from the originals: weights in half precision (half the size, same benchmark scores), and for `read-*` the alphabet cut from 18,708 characters to about 525 (Latin, Greek, maths, symbols). `scripts/copy-ocr-assets.mjs` copies them and the engine to `public/ocr`.
- `PageText` / `appendReadLines` in `ReadView.tsx`: lays the words over the page as invisible spans, on top of any real text. Pieces on one row are joined by a tab when far apart, so a copied table lands in Excel's columns.
- `drawHiddenText` in `packages/engine/src/export.ts`: writes the lines invisibly (text rendering mode 3) into saved PDFs, inside marked content tagged `DreamPDFText`. A page with that tag, or with 25+ characters of other text, isn't read again: **bad text saved once stays bad**.
- `lib/search.ts` searches the words.

The app must stay offline: no CDN, no cloud OCR.

## Threads, and why they are fussy

Reading is about 2x faster with 4 threads. They need a cross-origin isolated page: `src-tauri/tauri.windows.conf.json` (headers, Windows only) and `vite.config.ts` in dev. ONNX Runtime starts each thread as a worker from inside our worker; WebView2 never answers such a request to `tauri.localhost` (no error, it just hangs; the browser is fine), so the script is handed over as a blob. If the engine doesn't start within 20 s, or fails, `ocr.ts` goes on with one thread for the rest of the session. **Test OCR changes in the built app too, not only in the browser.** Android isn't isolated, so it uses one thread and the tiny models.

## The benchmark

`node scripts/ocr-bench/run.mjs` reads 31 made-up pages with the app's own files and compares with `baseline.json`. About 4 minutes (one thread, because Node can't start the threads). Options are at the top of the file: `--only`, `--show`, `--phone`, `--side`, `--real file.pdf 1-3`, `--save`.

- `chars`: characters right **and in the right order**. `words`: words found anywhere. `extra`: words that shouldn't be there.
- Save a new baseline only when the change is kept. The layout was tuned on these same pages, so check real files too.
- Seconds are only a rough guide: on the user's PC identical work sometimes takes 5x longer for minutes (Windows slows background work, and after long builds).
- Real files stay outside the repo (it's public). Useful ones on the user's PC: `apps/desktop/.testfiles/exp6.pdf` (circuit diagrams with mirrored writing showing through: must keep only the real labels), `exp8.pdf` (lab handwriting) and `~/Downloads/College Things/` (`DLD op till registers.pdf` neat notes with diagrams and tables, `DSA NOTES.pdf` neat handwriting on two pages side by side, `mosfet.arpit.edc.pdf` fast cursive and Hinglish, `dldNotesIshit.pdf` mostly diagrams, `3rd_Sem_all_PYQs.pdf` has real text to compare with). Read only, never change them.
- The benchmark doesn't check *where* the words land. Check that in the app by colouring `.textLayer span`.

## Baseline, 2026-11-25 (Tesseract before, in brackets)

| Pages | Characters right, in order |
|---|---|
| Clean print of any kind | 100% (99-100%) |
| Exam questions, clean / photo / bad photo | 100% / 100% / 98% (82% / 93% / 0%) |
| Letter or invoice, photo / bad photo | 100% / 99-100% (100% / 0%) |
| Strong shadow | 100% (0%) |
| Tilted 3° / 8° / 15° | 100% / 100% / 97% (99% / 81% / untested) |
| Sideways either way, upside down | 100% (0%) |
| Two columns: clean, photo, tilted, under a title | 100% (36%) |
| Tables, dense page | 100% |
| Average of all 31, PC / phone models | 100% / 99% (67% on the first 23) |

Real files: neat and lab handwriting reads at roughly 90-95% of words (counted by eye on a few pages), fast cursive less, Hinglish partly. Diagram pages keep their labels and little junk. About 3 s a dense page in the installed app on the user's PC (i5-13450HX), 1-2 s a light one.

## Findings

- **Handwriting is worth keeping now.** Before 2026-11-25 (Tesseract) it was all dropped. It is never perfect: one writer's `r` reads as `u` ("Expeuiment").
- **Confidence separates right from wrong per line**: right lines 85-100, drawings and show-through 25-85; 1-3 characters need 95. A page averaging 97+ is print (bad photos included) and keeps lines from 70.
- **Word spaces** are the commonest mistake in handwriting ("item ina tree", "Drainto"): the network leaves them out.
- **`0` and `O`** get mixed up in lone table cells and formulas.
- PP-OCRv6 small beat v5 English clearly on handwriting and bad photos (words 99% v 97%) and equals it in speed. The tiny line finder is nearly as good as the small one; the tiny reader is 5x faster but drops spaces.
- Cutting the alphabet changed no score, took 9 MB off and made it 10% faster.
- pdf.js splits the words of a slanting line into separate lines when words are drawn one by one or stretched differently (`Tz`), so `drawHiddenText` writes one run per line at one size and places words with spacing (`TJ`).
- Scans with a stamp or footer (25-400 characters of real text covering under 20% of the page's height, pictures covering over half of it) are read too, minus what the real text already says.
- Speed in the installed app, 2026-11-25, 13 pages of `DSA NOTES.pdf`: Tesseract 93 s, now about 34 s. Scrolling while it reads: 144 fps with no pause over 50 ms since reading waits for the app to be still. Memory: main process 180 MB 9 s after finishing. The whole app's peak (2.4 GB) is mostly the WebView's graphics process (1.0-1.6 GB; 250 MB 9 s after reading, but 0.9 GB after scrolling quickly through the whole file); ideas not tried: emptying replaced reader canvases (width = 0), smaller OCR pictures (6 MP).
- The user's laptop throttles long background work (a release build took 4 to 17 minutes): don't trust one timing.
- Tesseract's problems, for the record: one black/white cut-off per picture, columns read straight across, 30+ s on noise.
- In the browser pane, a hidden page renders slowly, so OCR looks stuck there. It isn't.

## Ideas, not started

1. Put back missing spaces in handwriting from the gaps between characters.
2. Click a wrong word to correct it; mark unsure words (each `Word` has a confidence; `HiddenLine` doesn't keep it yet).
3. Read a page again, or replace bad old hidden text (DreamPDF's own is tagged).
4. Finish reading before saving: a file saved early has no text on the pages not yet read.
5. Keeping results after DreamPDF closes (now they last for the session).
6. Reading order on pages with many boxes (diagram notes) is only roughly right.
7. Hindi: PaddlePaddle has a Devanagari reading model (8 MB), but mixed pages need choosing per line, and the export fonts can't write Hindi.
8. Maths; handwriting in scripts other than Latin.
9. Phone: measure speed and battery; Google's ML Kit (on-device) might be faster there.
