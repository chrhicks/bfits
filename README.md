# bfits

Astrophotography FITS processing in [Blood](https://github.com/anomalyco/blood):
frame measurement, stretched previews, calibrated deep-sky stacking, full-resolution
incremental live stacking, sky background extraction, noise reduction, plate solving,
spectrophotometric colour calibration, and the Gaia star catalogue it uses, in one
native binary.
No daemon, no temporary FITS files, and no other programs: `bfits` starts none and
needs none.

## Install

```sh
curl -fsSL https://bfits.dev/install.sh | sh
```

This checks the SHA-256 of the latest release and puts `bfits` in `~/.local/bin`.
Prebuilt binaries:

| System | Needs |
| --- | --- |
| Linux x86_64 | glibc 2.34 or newer (Ubuntu 22.04, Debian 12, RHEL 9), and an x86-64-v3 processor (AVX2) |
| Linux arm64 | glibc 2.34 or newer, and any 64-bit Arm processor, such as a Raspberry Pi 4 or 5 |
| macOS Apple Silicon | macOS 15 or newer |

On anything else, [build from source](#build). `BFITS_VERSION` picks a release and
`BFITS_INSTALL_DIR` another folder:

```sh
curl -fsSL https://bfits.dev/install.sh | BFITS_VERSION=v1.3.1 BFITS_INSTALL_DIR="$HOME/bin" sh
```

To install by hand, download the archive for your system and `SHA256SUMS.txt` from the
[releases](https://github.com/chrhicks/bfits/releases) into one folder, then:

```sh
sha256sum --ignore-missing -c SHA256SUMS.txt   # macOS: shasum -a 256 --ignore-missing -c SHA256SUMS.txt
tar -xzf bfits-v1.3.1-linux-x86_64.tar.gz bfits
mkdir -p ~/.local/bin && mv bfits ~/.local/bin/
```

## Build

To build from source you need `blood` `0.0.28`, and a network connection the first
time: `blood pkg fetch` downloads the packages pinned in `package.lock`, `image`,
`http` and `tls.awslc` with what they need, from Blood's own repository. `tls.awslc`
also brings a prebuilt AWS-LC archive with a pinned checksum from `anoma.ly`.

```sh
# Download the packages that aren't in this repository
blood pkg fetch

# Check, lint, and run the release test suite across the workspace
blood check
blood lint src/*.blood packages/*/src/*.blood
blood test --release

# Build the release binary
blood build --release bfits.main -o bfits --lto thin
./bfits --version
```

Link `./bfits` into `~/.local/bin/bfits` (or anywhere on `PATH`) to run it from
other tools. `solve` and `spcc` also need the files under [Data](#data).

## Data

These folders of data are optional: a star catalogue for `solve`, and curves and star
spectra for `spcc`. Every other command works without them. `solve` and `spcc` only
read them.

### Star catalogue for `solve`

`solve` and `spcc --solve` read the star catalogue of ASTAP straight from its
files. ASTAP itself isn't needed.

1. Download `D05`, `D50` or `D80` from [hnsky.org/astap.htm](https://www.hnsky.org/astap.htm). `D05` is the smallest. `D50` and `D80` hold more stars, for fields below 0.25° high.
2. Unpack it into any folder. A complete set is 1,476 files, such as `d50_0101.1476`.
3. Name that folder with `--catalog <DIR>`, or once for all runs:

```sh
export BFITS_CATALOG=/path/to/catalogue
bfits solve light_001.fits
```

### Sensor and filter curves for `spcc`

`spcc` reads the JSON curves of Siril's public
[siril-spcc-database](https://gitlab.com/free-astro/siril-spcc-database). Siril
itself isn't needed. This puts them in the default folder on Linux:

```sh
git clone https://gitlab.com/free-astro/siril-spcc-database.git \
  ~/.local/share/siril/siril-spcc-database
bfits spcc --list-sensors
```

On macOS the default is in the data folder of the Siril app:
`~/Library/Application Support/org.siril.Siril/siril-spcc-database`.

The last command prints the sensor names if the curves are found, and otherwise
the folder it looked in. If `XDG_DATA_HOME` is set, the default is
`$XDG_DATA_HOME/siril/siril-spcc-database` on both systems. For any other folder, pass
`--spcc-db <DIR>` or set `BFITS_SPCC_DB`.

### Star spectra for `spcc`

These need no setup: `spcc` downloads the spectra of a field on its first run and
keeps them. A `bfits-xp` version 1 catalogue is better, on this computer or on a
web server. You already have `bfits`, so just run:

```sh
bfits catalog build --out /path/to/gaia-xp --work /path/to/gaia-xp-work
export BFITS_GAIA_CATALOG=/path/to/gaia-xp
bfits spcc stack-solved.fit --sensor "Sony IMX571" --gaia-source local --out colour.fit
```

It holds the Gaia DR3 spectra down to G 15, every 4 nm from 336 to 1020 nm. GAVO
has one point every 10 nm, which is too coarse for narrow filters: on a dual-band
test stack that put red off by about 1%, and the catalogue takes this error away.
There is no public mirror yet. The whole sky takes 6.8 GB once it is built, and
[`--tiles`](#catalog) builds only the part you need.

The star data is ESA's, under [CC BY-NC 3.0 IGO](https://creativecommons.org/licenses/by-nc/3.0/igo/):
commercial use needs ESA's permission. This covers the data, not `bfits`. Pictures
made with it should carry this credit and cite both papers:

> This work has made use of data from the European Space Agency (ESA) mission
> [Gaia](https://www.cosmos.esa.int/gaia), processed by the Gaia Data Processing and
> Analysis Consortium ([DPAC](https://www.cosmos.esa.int/web/gaia/dpac/consortium)).
> Funding for the DPAC has been provided by national institutions, in particular the
> institutions participating in the Gaia Multilateral Agreement.

- Gaia Collaboration, T. Prusti et al. (2016), [A&A 595, A1](https://doi.org/10.1051/0004-6361/201629272)
- Gaia Collaboration, A. Vallenari et al. (2023), [A&A 674, A1](https://doi.org/10.1051/0004-6361/202243940)

## Commands

`--json <PATH>` writes a report to a file in every command that has it, and
`--json -` prints it to standard output. Use `./-` for a file that is really
named `-`.

### `analyze`, `preview`, and `batch`

Measure one Bayer or mono FITS frame, 16-bit or 32-bit float (sky level, background noise, pixel scale,
star count, median HFD, median elongation) and optionally draw its stretched
RGB PNG preview in the same pass:

```sh
bfits analyze light_001.fits
bfits analyze light_001.fits --json light_001.stats.json --preview light_001.png
bfits preview light_001.fits --bin 2 --out light_001.png
bfits batch nights/2026-11-16/ --out previews/ --files 4 --threads 8
```

Useful flags:

- `--no-stars` skips star detection when only sky, noise, scale, and preview are needed.
- `--list-stars` includes every detected star in the JSON report. `x` and `y` are positions in the FITS array as stored: `y` 0 is the first stored row, whatever `ROWORDER` says. Only previews are turned the right way up.
- `--bin <1..8>` controls preview binning after the 2×2 colour step (default `2`).
- `--snr`, `--shape-snr`, `--max-shaped`, `--saturation`, and `--hot-fraction` tune star detection and hot-pixel rejection. Default hot-pixel rejection keeps undersampled sharp stars (`FWHM` ~1 px) with multi-pixel support, multi-scale binning finds oversampled wide stars (`FWHM` 10–24 px), and the default saturation limit scales down automatically for unscaled 12-bit (`4095`) and 14-bit (`16383`) frames.
- Directory walks in `batch`, `stack`, and `livestack` match `.fits`, `.fit`, and `.fts` in any case, also packed (`.fits.fz`). When a folder holds a frame both plain and packed, the plain file is read.
- `--benchmark` prints per-stage timing as JSON on stderr.

Every command that reads pictures also takes `--hdu` and `--no-trim`, see
[Containers and overscan](#containers-and-overscan).

Exit codes: `0` done, `2` bad arguments, paths or a picture that is refused, `1`
reading or writing failed. `batch` goes on after a frame that fails, names it with
the reason, and ends with `2` if every failure was a refused picture, or `1`
otherwise.

### `stack`

Calibrate, debayer, align (including across 180° meridian pier flips and sparse
10+ star fields), and Winsorized sigma-clip a set of raw light frames into one
32-bit float FITS stack (`NAXIS=3` RGB for Bayer frames, `NAXIS=2` monochrome
for mono frames). Master darks, flats, and dark-flats are built in memory (or
read from pre-built 16-bit / 32-bit float master files); calibration and
stacking stream in tiles within `--max-mem` with zero temporary FITS written to
disk:

```sh
bfits stack lights/ \
  --darks darks/ \
  --flats flats/ \
  --dark-flats dark-flats/ \
  --save-transforms cache/transforms.json \
  --out stack.fit \
  --preview stack.png \
  --json stack.json
```

Useful flags:

- `--load-transforms <PATH>` reuses saved star measurements and alignments when re-stacking a different subset of frames; `bfits` automatically re-measures if calibration inputs, frames, or the reference change.
- `--ref <FILE>` pins the alignment reference frame (automatic sharpest-frame selection by default).
- `--scale stars|mad|none` chooses brightness normalization (default `stars`).
- `--rgb-equal` equalizes channel sky levels; `--output-norm fixed|minmax` sets output scaling (default `fixed`, divide by 65535).
- `--ignore-filter` matches lights and flats without comparing `FILTER` header cards.
- `--uncooled-temp-tolerance <C>` widens dark temperature matching for uncooled cameras without `SET-TEMP` above 0 °C (default `10`). When `--bias` or `--dark-flats` is supplied without `--darks`, the master bias/dark-flat is subtracted from both flats and lights. Hot pixels in darks are detected against a local 5×5 neighborhood so amp glow is not masked.
- Darks with a `CCD-TEMP` near the light's are used before darks without one. Calibration frames with different `OFFSET` values are never averaged: the light's `OFFSET` decides, or the most common one when the light has none, and a note names the choice.
- The header cards of the reference light are copied into the stack, see [Header cards](#header-cards).
- `--max-mem <MiB>` caps stacking memory (default `2048`), including the buffers that unpack `.fits.fz` frames. With less memory `stack` uses fewer threads and files at once. A limit that is too small is refused before any pixel is unpacked, and the message names the least that works. Frames whose headers don't fit the stack are never unpacked.
- `--list <FILE>` reads additional light paths from a newline-delimited file.

### `livestack`

Maintain a running colour stack as frames arrive, at full sensor resolution
(`--accumulate-bin 1`, default) or binned (`2`, `4`), with fast overview renders
and true 1:1 native zoom crops. Alignment uses star-triangle matching directly
on each frame — no external plate solver is needed.

`serve` keeps the accumulator in memory and reads one JSON command per line on
stdin, writing one JSON response per line on stdout:

```sh
bfits livestack serve --accumulate-bin 1 --warp auto --threads 8
```

```json
{"cmd":"add","path":"/path/to/light_001.fits"}
{"cmd":"add","path":"/path/to/light_002.fits.fz","hdu":"SCI","noTrim":true}
{"cmd":"picture","out":"/tmp/overview.png","bin":2}
{"cmd":"crop","out":"/tmp/detail.png","x":2800,"y":1800,"width":512,"height":512}
{"cmd":"save","out":"/tmp/live.fit"}
{"cmd":"status"}
{"cmd":"reset"}
{"cmd":"quit"}
```

`hdu` and `noTrim` are optional and hold for that light only. Without them,
`--hdu` and `--no-trim` of `serve` apply. What was read is told in `notes`.

`run` replays a fixed list of lights in order and writes the final overview,
crops, FITS stack, and JSON report:

```sh
bfits livestack run lights/ \
  --accumulate-bin 1 \
  --out-png live.png \
  --crop 2800,1800,512,512:crop.png \
  --out-fits live.fit \
  --json live.json
```

`--warp auto` (default) uses cubic interpolation at bin `1` and `2`, and
bilinear at bin `4`.

### `background`

Remove sky gradients or uneven illumination from a finished 32-bit float FITS
stack (1 or 3 planes), preserving signed float values (negative sky noise tail
and highlights above 1.0) and stellar photometry:

```sh
bfits background stack.fit --mode gradient --out flat.fit --overwrite
bfits background stack.fit --mode uneven --out flat.fit --overwrite \
  --json diag.json --model sky-model.fit --preview flat.png
```

- `--mode gradient` fits a tilted plane per channel, with adaptive wide-band tilt refitting on emission-filled frames so dark-sky RGB balance holds without subtracting nebulosity.
- `--mode uneven` fits a smooth background surface across masked sky sample boxes (`--boxes`, `--box-size`, `--smoothing`, `--tolerance`).
- `--sky-level neutralize|preserve` either brings RGB channels to one sky level (default `neutralize`) or preserves each channel's own level.
- `-o`, `--out`, and `--output` all name the destination FITS path. Existing outputs are refused unless `--overwrite` is passed; the input file is never overwritten, not even with `--overwrite`.
- A complete sky position is copied to the result, with its TAN-SIP or TPV (`PVi_j`) distortion terms. One that is incomplete is left out as a whole, with a note.

### `denoise`

Lower the noise of a finished, linear 32-bit float FITS stack (1 or 3 planes)
and keep the light of its stars:

```sh
bfits denoise stack.fit --amount 0.4 --out quiet.fit
bfits denoise stack.fit --amount 0.4 --out quiet.fit --overwrite --json report.json
```

- `--amount` is the share of the found noise to take away, from 0 to 1. Every change grows in step with it. At `0` the pixels stay bit for bit as they were.
- `--method starlet-nlm` (default) shrinks starlet details that are no stronger than noise, then averages patches that look alike. `starlet` leaves out the averaging and is faster; `raw-nlm` only averages.
- `--method starlet-nlm-dct` also finds narrow stars, takes their light out while it cleans the rest, and smooths noise 8 to 32 px wide. It leaves less blotchy colour and keeps more light in narrow stars, and it leaves more small specks in empty sky and more grain in a galaxy full of stars. It is slower and is not the default.
- `--stars light` (default) takes the correction back where a found star is brighter than the noise. `none` does nothing for stars.
- The noise is measured in the picture itself, in dark sky away from stars, and followed across the frame, so bright nebulae and unevenly covered edges get their own level. With too little empty sky the run ends with exit code `3` and writes no file.
- `--json` also counts the negative samples in the result and the `NaN` and infinite samples in the input, at `--amount 0` too. If the report can't be written, the run ends with exit code `1` and leaves no result file.
- Samples that are exactly `0`, `NaN` or infinite in any colour count as missing. They stay out of every neighbour's average; `0` stays `0`, and `NaN` and infinite samples become `0`.
- Run it on linear data, after `background` and `spcc` and before any stretch.

### `solve`

Find where on the sky a picture points, from its stars alone. Works on raw 16-bit
frames and 32-bit float stacks, with or without coordinates in the header:

```sh
export BFITS_CATALOG=/path/to/catalogue
bfits solve light_001.fits --json light_001.solve.json
bfits solve stack.fit --out stack-solved.fit --wcs stack.wcs --overwrite
bfits solve stack.fit --ra 23.46 --dec 30.64 --radius 5 --fov 2.24
```

- `--catalog <DIR>` (or `BFITS_CATALOG`) names a folder with the 1,476 `d05_*.1476`, `d50_*.1476`, or `d80_*.1476` star files (the deepest set present is used, and must be complete). They are read directly; there is no index to build.
- `--ra`, `--dec` (decimal degrees) and `--fov` narrow the search, and are taken from the header when absent. In the header, `RA` and `DEC` may be decimal degrees or sexagesimal text (hours and degrees). Without `--radius`, a search that finds nothing within 15° goes on over the whole sky; without explicit `--fov*`, a failed header height falls back to blind FOV search. Explicit `--radius`, `--fov`, `--fov-min` and `--fov-max` are strict limits on the answer.
- `--projection tan-sip` (default) writes third-order lens distortion terms; `tan` writes a plain gnomonic position for programs that can't read them.
- `-o`, `--out`, and `--output` write a copy with the same pixels and cards. The new position replaces an old one as a whole.
- Fields from 0.1° to 60° high are supported (`d50`/`d80` recommended below 0.25°).
- Exit codes: `0` solved, `3` no position found, `2` bad arguments, paths, picture or catalogue, `1` reading or writing failed.

### `spcc`

Give a colour stack true colours. The stars in the picture are compared with the
spectra Gaia took of them, seen through the curves of your sensor and filter, and
red and blue are multiplied so that the chosen white comes out white:

```sh
bfits spcc stack-solved.fit --sensor "Sony IMX571" --out colour.fit --json colour.json
bfits spcc dual-solved.fit --sensor "Sony IMX571" --narrowband 656.3/3,500.7/3 --out colour.fit
bfits spcc stack.fit --solve --catalog /path/to/catalogue --sensor "Sony IMX571" --out colour.fit
bfits spcc --list-sensors
```

- The input is a 32-bit float RGB stack with a TAN, TAN-SIP, or TPV (`PVi_j`) position, from `bfits solve --out` or found on the way with `--solve`. Run `bfits background` first if the sky has a gradient.
- `--spcc-db <DIR>` (or `BFITS_SPCC_DB`) names the folder with the JSON curve files. The default is `siril/siril-spcc-database` in your data folder, or on macOS `~/Library/Application Support/org.siril.Siril/siril-spcc-database`. It is only read.
- `--filter <NAME>` adds a filter in front of a colour camera. A mono sensor takes `--red-filter`, `--green-filter` and `--blue-filter` (common CMOS families such as `Sony IMX571`, `Sony IMX533`, `Sony IMX455`, and `Panasonic MN34230` also resolve their mono family curves when given mono filter flags).
- Some names, such as `Sony IMX585`, are both a colour and a mono sensor. The three mono filters choose the mono one, and anything else the colour one. `--sensor-type osc|mono` says it outright, for example for a mono sensor with `--narrowband`. `--list-sensors` marks each name `[OSC]` or `[MONO]`; the mark is not part of the name.
- `--narrowband <NM/WIDTH,NM/WIDTH>` describes a dual-band filter by its lines and widths in nm, or takes a preset: `hoo` (`656.3/3,500.7/3`), `l-extreme` (`656.3/7,500.7/7`), `l-ultimate` (`656.3/3,500.7/3`), `alp-t` (`656.3/5,500.7/5`), `sv220` (`656.3/7,500.7/7`), or `nbz` (`656.3/12,500.7/12`). If the header looks dual-band and no filter is given, `spcc` warns and goes on.
- `--wb-ref <NAME>` picks what comes out white: `Average Spiral Galaxy` (default), `G2V`, or any name from `--list-wb-refs`.
- `--bg-neutralize` (default) also gives the sky one level in all colours; `--no-bg-neutralize` leaves it alone. Green is never changed by default, nothing is cut at 0 or 1, and aperture photometry scales automatically for oversampled stars (`FWHM > 6 px`).
- `--min-stars <N>` (8 to 1000, default `20`) sets how many usable stars are needed. A picture smaller than 0.25 square degrees may go down to 8. Below 20, their colours must agree closely, and a warning says so.
- `--gaia-catalog <DIR>` (or `BFITS_GAIA_CATALOG`) names a folder with a `bfits-xp` catalogue, see [Star spectra](#star-spectra-for-spcc). It is only read. `--gaia-mirror <URL>` (or `BFITS_GAIA_MIRROR`) names the same files on an `https` server that answers range requests.
- `--gaia-source auto|local|mirror|gavo|zenodo` picks where spectra come from. `auto` (default) tries the local catalogue, the mirror, GAVO and Zenodo in this order. Any other choice uses only that source. The output names the source that was used.
- Without a catalogue or a mirror, spectra come from the GAVO data centre in Heidelberg. If GAVO fails or times out, `spcc` falls back to Siril's published Gaia XP catalogue on Zenodo (record `17988559`, Knagg-Baugh, Richard, Melis, Cass; CC BY-NC 3.0 IGO). Narrow fields with few bright stars also get fainter spectra, G 15 up to and including 17.65, from GAVO only. Without them `spcc` goes on with the brighter stars and warns.
- Downloads are plain `https` requests by `bfits` itself, see [Network](#network), and may take `--network-timeout` seconds in total (default `120`). Requests hold sky tile numbers, brightness limits and file names only, under `bfits/1.3`. What was downloaded stays in `--gaia-cache <DIR>` (or `BFITS_GAIA_CACHE`, default `bfits/gaia-xp` in your cache folder), so later runs need no network. `--offline` never asks.
- Exit codes: `0` written, `3` too few stars or no position found, `2` bad arguments, names, paths or picture, `1` reading, writing or the network failed.

### `catalog`

Build the star catalogue for `spcc` from the Gaia DR3 sampled mean spectra in ESA's
archive, or check one:

```sh
bfits catalog build --out gaia-xp --work gaia-xp-work
bfits catalog build --out gaia-xp-m33 --work gaia-xp-work --tiles 536-539,549,560-561 --name gaia-xp-m33
bfits catalog verify gaia-xp
```

- `--out <DIR>` must be absent or empty. A finished catalogue never changes.
- `--work <DIR>` keeps one finished part per ESA file. After a stop, the same command goes on from there. The parts are deleted once the finished catalogue has been read back and every checksum matches.
- `--tiles <SPEC|FILE>` takes HEALPix level 5 numbers (nested order, 0 to 12287) and spans, or a file that lists them. Only the ESA files that hold those tiles are downloaded: 10 of 3,386 for 24 tiles in five regions. Without it, the whole sky is built.
- `--name <NAME>` is the name inside the files, 1 to 16 ASCII characters (default `gaia-dr3-xp-v1`).
- `--concurrency <N>` files are handled at the same time (default `8`). One file may take `--network-timeout` seconds (default `3600`), and a download that is silent for `--silence-timeout` seconds (default `60`) is tried again.
- `--address <URL>` (or `GAIA_XP_ADDRESS`) names another `https` folder with the same files as ESA's.
- Downloads are plain `https` requests by `bfits` itself, see [Network](#network). Requests hold file names only, under `bfits/1.3`. Every file is checked against ESA's own MD5 list.
- The catalogue is put together in a new folder beside `--out`, named after it with `.staging-` and random characters, and moved into place when it is complete. Only that folder is removed when a build ends. A build that was killed can leave it behind, and it is then safe to delete.
- `verify` reads every byte: the checksums in `manifest.json`, the index, the head of each shard, and each star's number, place, brightness and peak. It prints the number of stars, tiles, shards and bytes.
- Each catalogue carries ESA's licence, credit and citations in `LICENSE.txt` and `manifest.json`, see [Star spectra](#star-spectra-for-spcc). Keep both files when you pass a catalogue on. The brightness of a star is worked out with the G curve of ESA's [Gaia EDR3 passbands](https://www.cosmos.esa.int/web/gaia/edr3-passbands) (Riello et al. 2021, [A&A 649, A3](https://doi.org/10.1051/0004-6361/202039587)).
- Exit codes: `0` built or sound, `2` bad arguments or paths, `1` damaged, or reading, writing or the network failed.

## Network

Only `spcc`, when it has no star spectra for a field yet, and `catalog build` use the
network. Both use Blood's `http` package, with TLS from [AWS-LC](https://github.com/aws/aws-lc)
through Blood's `tls.awslc`:

- Only `https` addresses are asked. Certificates are checked against the certificate authorities that your system trusts, and redirects are not followed.
- AWS-LC is built into the binary, so no OpenSSL is needed. Blood is still pre-alpha, and its bindings to AWS-LC are unaudited. `bfits` uses it for public star data only and never sends a password, a key or anything about your pictures beyond the sky tiles they lie in.
- What arrives is checked again. `catalog build` compares every file with ESA's MD5 list, which comes from the same server. A mirror's files must match the checksums in its own index. GAVO and Zenodo publish none for what `spcc` asks, so their replies are checked for form, size and complete rows.
- Servers must speak TLS 1.3. ESA, GAVO and Zenodo do. A server of your own for `--gaia-mirror` or `--address` also needs a public address: those of a home network are refused.

## Performance

Measured on 8-core x86-64 Linux (Ryzen 7 3800X, 8 threads, warm filesystem
cache) on 26.1 MP (`6248 × 4176`, 50 MB) 16-bit RGGB frames and 313 MB 32-bit
float RGB stacks:

| Workload | `bfits` | Peak RAM | Temp disk | Notes |
|---|---:|---:|---:|---|
| `analyze` (1 frame, stars + stats) | 44 ms | — | 0 | `preview`: 33 ms |
| `batch --no-stars` (50 frames) | 511 ms | — | 0 | 97.8 fps (4.76 GiB/s) |
| `stack` (50 lights + 30 darks + 30 flats + 30 dark-flats) | 15.7 s | 0.99 GiB | 0 | 313 MB written total; 13.0 s with saved transforms |
| `stack` (173 lights across 180° pier flip) | 39.4 s | < 1.0 GiB | 0 | Worst alignment RMS 0.205 px |
| `livestack serve` (1 incoming frame, full `6248 × 4176`) | 217 ms | 547 MiB | 0 | Add + overview + crop; 2.4 ms 512² 1:1 crop |
| `livestack serve` (1 incoming frame, `--accumulate-bin 4`) | 109 ms | 133 MiB | 0 | — |
| `background` (`gradient` / `uneven`, 313 MB float32 RGB) | 0.77–0.92 s | 328 MiB | 0 | Streaming atomic output |
| `denoise` (313 MB float32 RGB) | 5.4 s | 984 MiB | 0 | `--method starlet`: 4.7 s, 925 MiB. `--method starlet-nlm-dct`: about 1.5 times as long, 1.1 GiB. More than 8 threads is slower |
| `solve` (1 raw frame, hinted TAN-SIP / TAN) | 39 / 34 ms | 94 MiB | 0 | 51/51 solved; 0.25 px corner error |
| `solve` (313 MB float32 RGB stack, blind) | 107 ms | 350 MiB | 0 | 0.25–0.35″ RMS; 204 ms with `--out` |
| `spcc` (313 MB float32 RGB stack, spectra in the cache) | 0.8 s | 326 MiB | 0 | 1,219 stars on M 33; 4.7 s with one thread. The first run of a field also downloads 2–3 MB |
| `catalog verify` (whole sky, 34.5 million stars, 6.8 GB) | 1.0 s | — | 0 | 12 s when the files are not in the filesystem cache |

## Input, output, and safety

### Containers and overscan

Every command reads plain FITS files, multi-extension files (MEF), and packed
`.fits.fz` files, without writing an unpacked copy:

- **MEF:** the first part is read if it holds a picture, else the extension named `SCI`, else the first picture. `--hdu <SPEC>` picks another by number (`0` is the first part) or `EXTNAME`. Cards of the first part count for an extension with `INHERIT = T`, also its `TRIMSEC` and `DATASEC` when the extension has neither. A note names the picture that was read when there are several, also when it is the first part.
- **`.fits.fz`:** tile-compressed pictures with `RICE_1`, `GZIP_1`, `GZIP_2`, or `NOCOMPRESS`, 16-bit or 32-bit float, including `SUBTRACTIVE_DITHER_1` and `_2`. `stack` reads packed frames in strips, so memory stays within `--max-mem`.
- **Overscan:** only the part named by `TRIMSEC`, or else `DATASEC`, is read. `CRPIX` and the Bayer pattern move with it, and a note gives the columns and rows. `--no-trim` reads the whole picture. Lights, darks and flats must have the same size after trimming.

### Header cards

`stack`, `livestack`, `background`, `denoise`, `solve` and `spcc` copy the header cards of
their input as they are, also date, observer, site, `HISTORY` and `COMMENT`. For
`stack` and `livestack` that is the reference light. Leave out what you don't want
to share:

```sh
bfits stack lights/ --out stack.fit \
  --exclude-header SITELAT --exclude-header SITELONG --exclude-header OBSERVER
```

- `--exclude-header <CARD>` takes one exact card name in any case. Repeat it for more cards.
- Cards that describe the file or its pixels (`BITPIX`, `NAXIS`, `BZERO`, `ROWORDER` and the like) are written new, not copied, and can't be excluded. Neither can a position found by `solve` or `spcc --solve`, nor the `HISTORY` lines that `bfits` adds itself.
- `stack` and `livestack` don't copy a position, the Bayer pattern or overscan cards from the light. `EXPTIME`, binning and pixel sizes are those of the stack.

### Pictures

- **Frame inputs:** 16-bit unsigned integer FITS (`BITPIX=16`, `BZERO=32768`) with `RGGB`, `BGGR`, `GRBG`, or `GBRG` Bayer pattern (or mono without `BAYERPAT`, plus `COLORTYP` and lowercase `BAYERPAT` aliases), up to 2³² − 1 pixels. 32-bit float lights (`BITPIX=-32`, one plane) are read from 0 to 1 or in camera counts: levels are reported in the frame's own unit, and `NaN` or infinite pixels are left out. The lights of one stack need one pixel format. Signed data (no `BZERO`) is read too when every pixel is 0 or above. Common header aliases (`EXPOSURE`, `PIXSIZE1`, `ISO`, `DARKFLAT`, `Flat Dark`, `MASTER DARK`/`FLAT`/`BIAS`) and pre-built 32-bit float master calibration frames are supported.
- **Refused pixels:** `analyze`, `preview`, `batch`, `stack` and `livestack` work on levels from 0 to 65535. A frame with signed pixels below zero, a `BLANK` card or any other `BZERO` is refused with exit code `2`, never clipped. Among good lights, `stack` and `livestack` leave such a frame out and give the reason in the report (`negative-pixels`, `blank-pixels`); a refused dark or flat that the stack needs stops the run.
- **Row order:** a file without `ROWORDER` is read as `BOTTOM-UP`, the FITS 4.0 convention, by every command. `ROWORDER='TOP-DOWN'` puts the first stored row at the top. The Bayer pattern always starts at the first stored row. Darks and flats need the same row order as the lights.
- **Stack output, `background` and `denoise` I/O:** 32-bit float FITS (`BITPIX=-32`, `NAXIS=3` RGB or `NAXIS=2` mono for monochrome stacks, `background` and `denoise`), `ROWORDER='TOP-DOWN'`, finite values only (no `NaN` or `Inf`).
- **`solve` input:** `NAXIS=2` or `3`, 16-bit integer (signed or unsigned, any `BZERO`/`BSCALE`, `BLANK`) or 32-bit float FITS, 1 or 3 planes.
- **`spcc` input:** 32-bit float FITS with 3 planes and a TAN, TAN-SIP, or TPV position.
- **Path safety:** every command canonicalizes paths and refuses to overwrite input frames, also through links, or to write two outputs to one file. Any other name beside an input is free. Output files are written atomically via temporary sibling files and renamed on completion.
- **Determinism:** `analyze`, `stack`, `livestack`, `background`, `denoise`, `solve`, and `spcc` produce byte-identical outputs across `--threads` counts (`1`, `4`, `8`).

## Workspace

The repository is a ten-package Blood workspace (`workspace.blood`) with no
dependencies beyond Blood's standard library, its `image`, `http` and `tls.awslc`
packages (the last one links AWS-LC) and on Linux `mallopt` from glibc, which keeps
`stack` within `--max-mem`. No command needs another program:

- `src/` — root `bfits` package (`analyze`, `preview`, `batch`, `stack`, `livestack`, CLI dispatch, night grouping, memory budget and file I/O).
- `packages/bfits-core/` — `bfits_core`, the arithmetic behind those commands on byte buffers: star measurement, calibration, registration, warping, Winsorized clipping, live accumulation and rendering. It opens no files and has no CLI or network dependency.
- `packages/bfits-fits/` — `bfits_fits` FITS container library (multi-extension files, tile decompression, row reads, overscan trimming), used by every package that reads pictures.
- `packages/bfits-bg/` — standalone `bfits_bg` library wired into `bfits background` (`bfits_bg.run_background`), usable independently inside any Blood workspace.
- `packages/bfits-denoise/` — standalone `bfits_denoise` noise reduction, wired into `bfits denoise` (`bfits_denoise.run_denoise`).
- `packages/bfits-solve/` — standalone `bfits_solve` plate solver, wired into `bfits solve` (`bfits_solve.run_solve`).
- `packages/bfits-spcc/` — standalone `bfits_spcc` colour calibration, wired into `bfits spcc` (`bfits_spcc.run_spcc`).
- `packages/bfits-catalog/` — standalone `bfits_catalog` star catalogue builder and checker, wired into `bfits catalog` (`bfits_catalog.run_catalog`).
- `packages/bfits-wasm/` — `bfits_wasm`, the same arithmetic as WebAssembly modules that work on byte buffers (see below).
- `packages/bfits-tools/` — `bfits_bg`, `bfits_denoise`, `bfits_solve`, `bfits_spcc` and `bfits_catalog` as programs of their own, such as `blood build --release bfits_tools.solve.main -o bfits-solve`.

### WebAssembly

`packages/bfits-wasm/` holds seven modules that need nothing from their host: no imports, no files, no network.

```sh
for name in fits bg denoise solve spcc stack live; do
  blood build --release bfits_wasm.$name --target wasm32-unknown-unknown --emit cdylib -o bfits-$name.wasm
done
```

| Module | Functions |
| --- | --- |
| `fits` | `bfits_look`, `bfits_unpack`, `bfits_stars`, `bfits_align`, `bfits_png16`, `bfits_jpeg` |
| `bg` | `bfits_background` |
| `denoise` | `bfits_denoise`. `amount` must be given |
| `solve` | `bfits_solve_tiles` names the catalogue files a picture may need, `bfits_solve` takes them. Without `ra`, `dec`, `radius` and `fov` (or `fovMax` up to 15) that is all 1476, 1.3 GB for D80 |
| `spcc` | `bfits_spcc_wanted` names the pieces of the Gaia catalogue, `bfits_spcc` takes them |
| `stack` | `bfits_stack_open`, `_begin`, `_calibration`, `_calibration_rows`, `_light`, `_align`, `_window`, `_draw`, `_combine`, `_finish`, `_pixels`, `_reply`, `_close` |
| `live` | `bfits_live_open`, `_begin`, `_calibration`, `_calibration_rows`, `_light`, `_pixels`, `_weights`, `_picture`, `_reply`, `_close` |

- **Calling:** run `__wasm_call_ctors()` once if it is exported. A buffer is a pointer and a length, from `blood_alloc(bytes, 16)`, where 0 means out of memory. Memory can grow in any call, so make typed array views again after each one. Drop the instance after a trap.
- **Answers:** functions return a length or a count as a BigInt. If `out` is too small, the length needed is returned and nothing is written; `bfits_stack_reply` and `bfits_live_reply` give the last JSON reply of a session again. `-1` means refused, with the reason as text ending in a zero byte in `note`. Options are JSON with the names and defaults of the command line, and unknown names are refused.
- **Calibration:** give the sets in the order darks, offset (dark flats or bias), flats. `_begin` starts a set, `_calibration` takes each whole file, and `_calibration_rows` takes the same 64 rows of all its files, one after the other, until it returns 0. Which dark set fits a light is the caller's choice.
- **Stacking within memory:** `bfits_stack_light` measures one light at a time and keeps none. `bfits_stack_align` picks bands that fit in `maxMebibytes`, and if none do it refuses and names the least MiB that would. For every band, `_window` gives the rows needed of each light, `_draw` takes them and `_combine` clips and averages them, and returns how many bands are left. Only one window of rows is in memory at a time, and the picture is the same for any bands.

## License

[MIT](LICENSE). The binaries contain AWS-LC, under the licences in
[THIRD-PARTY-NOTICES.txt](THIRD-PARTY-NOTICES.txt).
