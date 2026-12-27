import { createHash } from 'node:crypto'
import { Console, Effect, FileSystem, Path } from 'effect'
import packageFile from '../package.json' with { type: 'json' }
import { type EsaFile, holds } from './esa-file.ts'
import {
  BLOCK_COUNT,
  BLOCK_DIGEST_BYTES,
  blockDigest,
  blockOf,
  type CatalogueName,
  encodeIndex,
  encodeShardHeader,
  NOT_IN_CATALOGUE,
  sha256,
  SHARD_HEADER_BYTES,
  shardCountsIn,
  shardFileOf,
  starsInBlocks,
} from './format.ts'
import { type Shard, shardsOf, type Tile, TILE_COUNT, tilesOf } from './healpix.ts'
import { CHANGES, CITATIONS, CREDIT, LICENCE_ADDRESS, LICENCE_NAME, LICENCE_TEXT } from './licence.ts'
import { encodeManifest, type Manifest, type ManifestFile } from './manifest.ts'
import { type Part, type PartSummary, readPart, starsOf } from './part.ts'
import { FIRST_WAVELENGTH, POINT_COUNT, POINT_STEP } from './spectrum.ts'
import { BAND_COUNT, BAND_EDGES, STAR_BYTES } from './star.ts'
import { replaceFile } from './whole-file.ts'

export interface AssemblyPlan {
  readonly folder: string
  readonly work: string
  readonly name: CatalogueName
  readonly tiles: ReadonlyArray<Tile>
  readonly parts: ReadonlyArray<PartSummary>
}

const countStars = (plan: AssemblyPlan) => {
  const counts = Array.from({ length: BLOCK_COUNT }, () => NOT_IN_CATALOGUE)
  for (const tile of plan.tiles) counts.fill(0, blockOf(tile, 0), blockOf(tile, BAND_COUNT))

  const wanted = new Set(plan.tiles)
  const kept = plan.parts.flatMap(part => part.tiles).filter(({ tile }) => wanted.has(tile))
  for (const { bands, tile } of kept) bands.forEach((count, band) => (counts[blockOf(tile, band)]! += count))

  return {
    counts,
    starsWithoutLight: kept.reduce((sum, tile) => sum + tile.withoutLight, 0),
    starsAtBandLimit: kept.reduce((sum, tile) => sum + tile.atBandLimit, 0),
  }
}

const makePartShelf = (work: string, files: ReadonlyArray<EsaFile>) => {
  let shelf: ReadonlyArray<Part> = []

  return Effect.fnUntraced(function* (tile: Tile) {
    const needed = files.filter(file => holds(file, tile))
    shelf = yield* Effect.forEach(
      needed,
      Effect.fnUntraced(function* (file) {
        const shelved = shelf.find(part => part.file === file)

        return shelved === undefined ? yield* readPart(work, file) : shelved
      }),
    )

    return shelf
  })
}

export const assembleCatalogue = Effect.fn('assembleCatalogue')(function* (plan: AssemblyPlan) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const { counts, starsAtBandLimit, starsWithoutLight } = countStars(plan)
  const digests = new Uint8Array(BLOCK_DIGEST_BYTES * BLOCK_COUNT)
  const index = { counts, digests }
  const wanted = new Set(plan.tiles)
  const partsHolding = makePartShelf(plan.work, plan.parts.map(part => part.file))
  yield* fs.makeDirectory(path.join(plan.folder, 'shards'), { recursive: true })

  const writeShard = Effect.fnUntraced(function* (shard: Shard) {
    const name = shardFileOf(shard)
    const shardCounts = shardCountsIn(index, shard)
    const whole = createHash('sha256')
    const file = yield* fs.open(path.join(plan.folder, name), { flag: 'wx' })
    const append = Effect.fnUntraced(function* (bytes: Uint8Array) {
      whole.update(bytes)
      yield* file.writeAll(bytes)
    })
    yield* append(encodeShardHeader(plan.name, shard, shardCounts))
    for (const tile of tilesOf(shard).filter(one => wanted.has(one))) {
      const parts = yield* partsHolding(tile)
      for (let band = 0; band < BAND_COUNT; band += 1) {
        const block = Buffer.concat(parts.map(part => starsOf(part, tile, band)))
        digests.set(blockDigest(block), BLOCK_DIGEST_BYTES * blockOf(tile, band))
        yield* append(block)
      }
    }
    yield* file.sync

    const stars = starsInBlocks(shardCounts)
    yield* Console.log(`${name}: ${stars} stars`)

    return { name, bytes: SHARD_HEADER_BYTES + STAR_BYTES * stars, sha256: whole.digest('hex') }
  }, Effect.scoped)

  const writeSmall = Effect.fnUntraced(function* (name: string, bytes: Uint8Array) {
    yield* replaceFile(path.join(plan.folder, name), bytes)

    return { name, bytes: bytes.length, sha256: sha256(bytes).toString('hex') }
  })

  const shards: ReadonlyArray<ManifestFile> = yield* Effect.forEach(shardsOf(plan.tiles), writeShard)
  const indexFile = yield* writeSmall('index.bin', encodeIndex(plan.name, index))
  const licenceFile = yield* writeSmall('LICENSE.txt', Buffer.from(LICENCE_TEXT))
  const manifest: Manifest = {
    format: 'bfits-xp',
    version: 1,
    name: plan.name,
    gaiaRelease: 3,
    licence: { name: LICENCE_NAME, url: LICENCE_ADDRESS },
    credit: CREDIT,
    citations: CITATIONS,
    changes: CHANGES,
    wavelengths: { unit: 'nm', first: FIRST_WAVELENGTH, step: POINT_STEP, points: POINT_COUNT, encoding: 'square-root' },
    bandEdges: BAND_EDGES.map(edge => edge / 1000),
    coverage: plan.tiles.length === TILE_COUNT ? { kind: 'all-sky' } : { kind: 'regional', tiles: plan.tiles },
    stars: starsInBlocks(counts),
    starsWithoutLight,
    starsAtBandLimit,
    builder: `${packageFile.name} ${packageFile.version}`,
    esaFiles: plan.parts.length,
    files: [indexFile, licenceFile, ...shards],
  }
  yield* replaceFile(path.join(plan.folder, 'manifest.json'), Buffer.from(encodeManifest(manifest)))
})
