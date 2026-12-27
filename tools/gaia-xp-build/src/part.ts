import { createHash } from 'node:crypto'
import { Effect, FileSystem, Path } from 'effect'
import { PartDamaged } from './errors.ts'
import type { EsaFile } from './esa-file.ts'
import { Tile } from './healpix.ts'
import { STAR_BYTES } from './star.ts'
import type { StarTable, TileStars } from './star-table.ts'
import { replaceFile } from './whole-file.ts'

const MAGIC = 'BFITSXPP'
const PART_VERSION = 1
const HEADER_BYTES = 72
const TILE_BYTES = 24
const MD5_AT = 24
const DIGEST_AT = 40

export interface PartSummary {
  readonly file: EsaFile
  readonly path: string
  readonly tiles: ReadonlyArray<TileStars>
}

export interface Part extends PartSummary {
  readonly stars: Uint8Array
}

export const starsIn = (tile: TileStars): number => tile.bands.reduce((sum, count) => sum + count, 0)

const encodePart = (file: EsaFile, table: StarTable): Uint8Array => {
  const starsAt = HEADER_BYTES + TILE_BYTES * table.tiles.length
  const bytes = Buffer.alloc(starsAt + table.stars.length)
  bytes.write(MAGIC, 'latin1')
  bytes.writeUInt32LE(PART_VERSION, 8)
  bytes.writeUInt32LE(table.tiles.length, 12)
  bytes.writeUInt32LE(table.stars.length / STAR_BYTES, 16)
  bytes.write(file.md5, MD5_AT, 'hex')
  table.tiles.forEach((tile, index) => {
    const at = HEADER_BYTES + TILE_BYTES * index
    bytes.writeUInt32LE(tile.tile, at)
    tile.bands.forEach((count, band) => bytes.writeUInt32LE(count, at + 4 + 4 * band))
    bytes.writeUInt32LE(tile.withoutLight, at + 16)
    bytes.writeUInt32LE(tile.atBandLimit, at + 20)
  })
  bytes.set(table.stars, starsAt)
  createHash('sha256').update(bytes.subarray(HEADER_BYTES)).digest().copy(bytes, DIGEST_AT)

  return bytes
}

export const partPathOf = Effect.fnUntraced(function* (work: string, file: EsaFile) {
  const path = yield* Path.Path

  return path.join(work, `${file.stem}.part`)
})

export const writePart = Effect.fn('writePart')(function* (work: string, file: EsaFile, table: StarTable) {
  const path = yield* partPathOf(work, file)
  yield* replaceFile(path, encodePart(file, table))

  return { file, path, tiles: table.tiles }
})

export const readPart = Effect.fn('readPart')(function* (work: string, file: EsaFile) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* partPathOf(work, file)
  const content = yield* fs.readFile(path)
  const bytes = Buffer.from(content.buffer, content.byteOffset, content.byteLength)
  if (bytes.length < HEADER_BYTES || bytes.toString('latin1', 0, 8) !== MAGIC || bytes.readUInt32LE(8) !== PART_VERSION) {
    return yield* new PartDamaged({ path, reason: 'it is not a part file of this builder' })
  }
  if (bytes.toString('hex', MD5_AT, DIGEST_AT) !== file.md5) {
    return yield* new PartDamaged({ path, reason: 'it was made from another version of the ESA file' })
  }
  if (!createHash('sha256').update(bytes.subarray(HEADER_BYTES)).digest().equals(bytes.subarray(DIGEST_AT, HEADER_BYTES))) {
    return yield* new PartDamaged({ path, reason: 'its checksum is wrong' })
  }

  const tileCount = bytes.readUInt32LE(12)
  const tiles = Array.from({ length: tileCount }, (_, index): TileStars => {
    const at = HEADER_BYTES + TILE_BYTES * index

    return {
      tile: Tile(bytes.readUInt32LE(at)),
      bands: [bytes.readUInt32LE(at + 4), bytes.readUInt32LE(at + 8), bytes.readUInt32LE(at + 12)],
      withoutLight: bytes.readUInt32LE(at + 16),
      atBandLimit: bytes.readUInt32LE(at + 20),
    }
  })

  return { file, path, tiles, stars: bytes.subarray(HEADER_BYTES + TILE_BYTES * tileCount) }
})

export const starsOf = (part: Part, tile: Tile, band: number): Uint8Array => {
  let at = 0
  for (const one of part.tiles) {
    if (one.tile === tile) {
      const start = at + one.bands.slice(0, band).reduce((sum, count) => sum + count, 0)

      return part.stars.subarray(start * STAR_BYTES, (start + one.bands[band]!) * STAR_BYTES)
    }
    at += starsIn(one)
  }

  return part.stars.subarray(0, 0)
}
