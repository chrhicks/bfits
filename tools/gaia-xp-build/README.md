# gaia-xp-build

Builds the star catalogue that `bfits spcc` reads: ESA's Gaia DR3 sampled mean spectra, down to magnitude 15, as `bfits-xp` version 1 files. It is a separate program and not part of `bfits`.

Needs Node.js 24 or newer and pnpm.

```
pnpm install
node src/main.ts --out DIR --work DIR                              the whole sky
node src/main.ts --out DIR --work DIR --tiles tiles/corpus.txt \
  --name gaia-xp-regional                                          only some tiles
node src/main.ts --out DIR --verify-only                           check a catalogue
pnpm check && pnpm test
```

- `--work` keeps one finished part per ESA file. The same command goes on from there after a stop. The parts are deleted once the finished catalogue has been read back and every checksum matches.
- `--out` must be empty or absent. A finished catalogue never changes.
- `--tiles` takes HEALPix level 5 numbers and spans, such as `527,536-539`, or a file that lists them. Only the ESA files that hold those tiles are downloaded.

The star data is licensed under CC BY-NC 3.0 IGO. Each catalogue carries the licence, the credit and the citations in `LICENSE.txt` and `manifest.json`.

`data/gaia-g-passband.json` is the G filter curve from ESA's Gaia EDR3 passbands.
