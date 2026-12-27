import { createHash } from 'node:crypto'
import { Effect, FileSystem, Option, Path } from 'effect'
import { CatalogueDamaged } from './errors.ts'
import {
  BLOCK_DIGEST_BYTES,
  blockDigest,
  blockOf,
  type CatalogueIndex,
  type CatalogueName,
  encodeIndex,
  encodeShardHeader,
  INDEX_BYTES,
  NOT_IN_CATALOGUE,
  readIndexEntries,
  sha256,
  SHARD_HEADER_BYTES,
  shardCountsIn,
  shardFileOf,
  starsInBlock,
  starsInBlocks,
} from './format.ts'
import { everyTile, type Shard, shardsOf, type Tile, tilesOf } from './healpix.ts'
import { decodeManifest, type ManifestFile } from './manifest.ts'
import { BAND_COUNT, BAND_EDGES, bandOf, readStar, STAR_BYTES } from './star.ts'

const readExactly = Effect.fnUntraced(function* (file: FileSystem.File, name: string, size: number) {
  const bytes = Buffer.allocUnsafe(size)
  let filled = 0
  while (filled < size) {
    const count = yield* file.read(bytes.subarray(filled))
    if (count === 0) return yield* new CatalogueDamaged({ file: name, reason: 'it is too short' })
    filled += count
  }

  return bytes
})

const checkBlock = Effect.fnUntraced(function* (name: string, block: Uint8Array, tile: Tile, band: number, digest: Uint8Array) {
  const place = `tile ${tile} band ${band}`
  if (!Buffer.from(digest).equals(blockDigest(block))) {
    return yield* new CatalogueDamaged({ file: name, reason: `${place} does not match index.bin` })
  }

  let previousId = -1n
  for (let at = 0; at < block.length; at += STAR_BYTES) {
    const star = readStar(block, at)
    const isInBand =
      star.milliMagnitude >= BAND_EDGES[0]! && star.milliMagnitude <= BAND_EDGES[BAND_COUNT]! && bandOf(star.milliMagnitude) === band
    if (star.sourceId <= previousId) {
      return yield* new CatalogueDamaged({ file: name, reason: `the star numbers of ${place} do not rise at ${star.sourceId}` })
    }
    if (star.tile !== tile) return yield* new CatalogueDamaged({ file: name, reason: `star ${star.sourceId} is not in ${place}` })
    if (!isInBand || Math.abs(star.declination) > 90 || !Number.isFinite(star.peak) || star.peak <= 0 || star.reserved !== 0) {
      return yield* new CatalogueDamaged({ file: name, reason: `star ${star.sourceId} in ${place} has impossible values` })
    }
    previousId = star.sourceId
  }
})

const checkIndex = Effect.fnUntraced(function* (bytes: Uint8Array, name: CatalogueName) {
  const file = 'index.bin'
  if (bytes.length !== INDEX_BYTES) return yield* new CatalogueDamaged({ file, reason: `it does not have ${INDEX_BYTES} bytes` })

  const index = readIndexEntries(bytes)
  if (!Buffer.from(encodeIndex(name, index)).equals(bytes)) {
    return yield* new CatalogueDamaged({ file, reason: 'its head or its checksum is wrong' })
  }
  for (const tile of everyTile()) {
    const counts = index.counts.slice(blockOf(tile, 0), blockOf(tile, BAND_COUNT))
    const absent = counts.filter(count => count === NOT_IN_CATALOGUE).length
    const digests = index.digests.subarray(BLOCK_DIGEST_BYTES * blockOf(tile, 0), BLOCK_DIGEST_BYTES * blockOf(tile, BAND_COUNT))
    if (absent !== 0 && (absent !== BAND_COUNT || digests.some(byte => byte !== 0))) {
      return yield* new CatalogueDamaged({ file, reason: `tile ${tile} is only partly marked as not in this catalogue` })
    }
  }

  return index
})

const tilesInIndex = (index: CatalogueIndex): ReadonlyArray<Tile> =>
  everyTile().filter(tile => index.counts[blockOf(tile, 0)] !== NOT_IN_CATALOGUE)

const checkShard = Effect.fnUntraced(function* (folder: string, name: CatalogueName, index: CatalogueIndex, shard: Shard) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const fileName = shardFileOf(shard)
  const counts = shardCountsIn(index, shard)
  const file = yield* fs.open(path.join(folder, fileName))
  const whole = createHash('sha256')
  const header = yield* readExactly(file, fileName, SHARD_HEADER_BYTES)
  whole.update(header)
  if (!header.equals(encodeShardHeader(name, shard, counts))) {
    return yield* new CatalogueDamaged({ file: fileName, reason: 'its head does not match index.bin' })
  }
  for (const tile of tilesOf(shard)) {
    for (let band = 0; band < BAND_COUNT; band += 1) {
      const block = blockOf(tile, band)
      const count = index.counts[block]!
      if (count === NOT_IN_CATALOGUE) continue

      const stars = yield* readExactly(file, fileName, starsInBlock(count) * STAR_BYTES)
      whole.update(stars)
      yield* checkBlock(fileName, stars, tile, band, index.digests.subarray(BLOCK_DIGEST_BYTES * block, BLOCK_DIGEST_BYTES * (block + 1)))
    }
  }
  if (Option.isSome(yield* file.readAlloc(1))) return yield* new CatalogueDamaged({ file: fileName, reason: 'it is too long' })

  return { name: fileName, bytes: SHARD_HEADER_BYTES + STAR_BYTES * starsInBlocks(counts), sha256: whole.digest('hex') }
}, Effect.scoped)

const checkListed = Effect.fnUntraced(function* (listed: ReadonlyArray<ManifestFile>, found: ManifestFile) {
  const entry = listed.find(({ name }) => name === found.name)
  if (entry === undefined || entry.bytes !== found.bytes || entry.sha256 !== found.sha256) {
    return yield* new CatalogueDamaged({ file: found.name, reason: 'its size or checksum is not the one in manifest.json' })
  }
})

export const verifyCatalogue = Effect.fn('verifyCatalogue')(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const readWhole = Effect.fnUntraced(function* (name: string) {
    const bytes = yield* fs.readFile(path.join(folder, name))

    return { bytes, entry: { name, bytes: bytes.length, sha256: sha256(bytes).toString('hex') } }
  })

  const manifest = yield* decodeManifest(yield* fs.readFileString(path.join(folder, 'manifest.json'))).pipe(
    Effect.catchTag('SchemaError', error => new CatalogueDamaged({ file: 'manifest.json', reason: error.message })),
  )
  const licence = yield* readWhole('LICENSE.txt')
  const indexFile = yield* readWhole('index.bin')
  yield* checkListed(manifest.files, licence.entry)
  yield* checkListed(manifest.files, indexFile.entry)

  const index = yield* checkIndex(indexFile.bytes, manifest.name)
  const tiles = tilesInIndex(index)
  const covered = manifest.coverage.kind === 'all-sky' ? everyTile() : manifest.coverage.tiles
  if (covered.length !== tiles.length || covered.some((tile, at) => tile !== tiles[at])) {
    return yield* new CatalogueDamaged({ file: 'manifest.json', reason: 'its tiles are not the ones in index.bin' })
  }
  if (manifest.stars !== starsInBlocks(index.counts)) {
    return yield* new CatalogueDamaged({ file: 'manifest.json', reason: 'its number of stars is not the one in index.bin' })
  }

  const shards = shardsOf(tiles)
  for (const shard of shards) yield* checkListed(manifest.files, yield* checkShard(folder, manifest.name, index, shard))

  const expected = ['LICENSE.txt', 'index.bin', 'manifest.json', 'shards', ...shards.map(shardFileOf)].sort()
  const present = (yield* fs.readDirectory(folder, { recursive: true })).sort()
  const stray = present.find(name => !expected.includes(name))
  if (stray !== undefined) return yield* new CatalogueDamaged({ file: stray, reason: 'it does not belong to this catalogue' })
  if (manifest.files.length !== shards.length + 2) {
    return yield* new CatalogueDamaged({ file: 'manifest.json', reason: 'it lists files that are not in this catalogue' })
  }

  return {
    name: manifest.name,
    stars: manifest.stars,
    tiles: tiles.length,
    shards: shards.length,
    bytes: manifest.files.reduce((sum, file) => sum + file.bytes, 0),
  }
})
