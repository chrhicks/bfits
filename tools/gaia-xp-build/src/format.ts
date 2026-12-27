import { createHash } from 'node:crypto'
import { Schema } from 'effect'
import { SHARD_LEVEL, type Shard, type Tile, TILE_COUNT, TILE_LEVEL, TILES_PER_SHARD } from './healpix.ts'
import { FIRST_WAVELENGTH, POINT_COUNT, POINT_STEP } from './spectrum.ts'
import { BAND_COUNT, BAND_EDGES, STAR_BYTES } from './star.ts'

export const FORMAT_VERSION = 1
export const GAIA_RELEASE = 3
export const SQUARE_ROOT_ENCODING = 1
export const SHARD_HEADER_BYTES = 1024
export const BLOCK_DIGEST_BYTES = 8
export const BLOCKS_PER_SHARD = TILES_PER_SHARD * BAND_COUNT
export const BLOCK_COUNT = TILE_COUNT * BAND_COUNT
export const NOT_IN_CATALOGUE = 0xffff_ffff

const SHARD_MAGIC = 'BFITSXP1'
const INDEX_MAGIC = 'BFITSXI1'
const NAME_BYTES = 16
const DIGEST_BYTES = 32
const SHARD_COUNTS_AT = 96
const INDEX_HEADER_BYTES = 64
const INDEX_ENTRY_BYTES = 12
export const INDEX_BYTES = INDEX_HEADER_BYTES + INDEX_ENTRY_BYTES * BLOCK_COUNT + DIGEST_BYTES

export const CatalogueName = Schema.String.check(
  Schema.isPattern(/^[a-z0-9][a-z0-9.-]{0,15}$/, { message: 'Expected 1 to 16 small letters, digits, dots or hyphens' }),
).pipe(Schema.brand('CatalogueName'))
export type CatalogueName = typeof CatalogueName.Type

export const sha256 = (bytes: Uint8Array): Buffer => createHash('sha256').update(bytes).digest()

export const blockDigest = (block: Uint8Array): Uint8Array => sha256(block).subarray(0, BLOCK_DIGEST_BYTES)

export const starsInBlock = (count: number): number => (count === NOT_IN_CATALOGUE ? 0 : count)

export const starsInBlocks = (counts: ReadonlyArray<number>): number => counts.reduce((sum, count) => sum + starsInBlock(count), 0)

export const blockOf = (tile: Tile, band: number): number => tile * BAND_COUNT + band

export const shardFileOf = (shard: Shard): string => `shards/${String(shard).padStart(3, '0')}.xp`

export const encodeShardHeader = (name: CatalogueName, shard: Shard, counts: ReadonlyArray<number>): Uint8Array => {
  const bytes = Buffer.alloc(SHARD_HEADER_BYTES)
  bytes.write(SHARD_MAGIC, 'latin1')
  bytes.writeUInt32LE(FORMAT_VERSION, 8)
  bytes.writeUInt32LE(SHARD_HEADER_BYTES, 12)
  bytes.writeUInt32LE(STAR_BYTES, 16)
  bytes.writeUInt16LE(SHARD_LEVEL, 20)
  bytes.writeUInt16LE(TILE_LEVEL, 22)
  bytes.writeUInt32LE(shard, 24)
  bytes.writeUInt16LE(GAIA_RELEASE, 28)
  bytes.writeUInt16LE(BAND_COUNT, 30)
  bytes.writeFloatLE(FIRST_WAVELENGTH, 32)
  bytes.writeFloatLE(POINT_STEP, 36)
  bytes.writeUInt32LE(POINT_COUNT, 40)
  bytes.writeUInt32LE(SQUARE_ROOT_ENCODING, 44)
  bytes.writeBigUInt64LE(BigInt(starsInBlocks(counts)), 48)
  bytes.write(name, 56, NAME_BYTES, 'latin1')
  BAND_EDGES.forEach((edge, index) => bytes.writeInt16LE(edge, 72 + 2 * index))
  counts.forEach((count, block) => bytes.writeUInt32LE(count, SHARD_COUNTS_AT + 4 * block))
  sha256(bytes.subarray(0, SHARD_HEADER_BYTES - DIGEST_BYTES)).copy(bytes, SHARD_HEADER_BYTES - DIGEST_BYTES)

  return bytes
}

export interface CatalogueIndex {
  readonly counts: ReadonlyArray<number>
  readonly digests: Uint8Array
}

export const encodeIndex = (name: CatalogueName, index: CatalogueIndex): Uint8Array => {
  const bytes = Buffer.alloc(INDEX_BYTES)
  bytes.write(INDEX_MAGIC, 'latin1')
  bytes.writeUInt32LE(FORMAT_VERSION, 8)
  bytes.writeUInt16LE(SHARD_LEVEL, 12)
  bytes.writeUInt16LE(TILE_LEVEL, 14)
  bytes.writeUInt32LE(TILE_COUNT, 16)
  bytes.writeUInt32LE(BAND_COUNT, 20)
  bytes.write(name, 24, NAME_BYTES, 'latin1')
  index.counts.forEach((count, block) => {
    const at = INDEX_HEADER_BYTES + INDEX_ENTRY_BYTES * block
    bytes.writeUInt32LE(count, at)
    bytes.set(index.digests.subarray(BLOCK_DIGEST_BYTES * block, BLOCK_DIGEST_BYTES * (block + 1)), at + 4)
  })
  sha256(bytes.subarray(0, INDEX_BYTES - DIGEST_BYTES)).copy(bytes, INDEX_BYTES - DIGEST_BYTES)

  return bytes
}

export const readIndexEntries = (bytes: Uint8Array): CatalogueIndex => {
  const buffer = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const digests = Buffer.alloc(BLOCK_DIGEST_BYTES * BLOCK_COUNT)
  const counts = Array.from({ length: BLOCK_COUNT }, (_, block) => {
    const at = INDEX_HEADER_BYTES + INDEX_ENTRY_BYTES * block
    buffer.copy(digests, BLOCK_DIGEST_BYTES * block, at + 4, at + INDEX_ENTRY_BYTES)

    return buffer.readUInt32LE(at)
  })

  return { counts, digests }
}

export const shardCountsIn = (index: CatalogueIndex, shard: Shard): ReadonlyArray<number> =>
  index.counts.slice(shard * BLOCKS_PER_SHARD, (shard + 1) * BLOCKS_PER_SHARD)
