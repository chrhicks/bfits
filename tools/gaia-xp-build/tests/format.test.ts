import { assert, describe, it } from '@effect/vitest'
import { Effect } from 'effect'
import { NodeServices } from '@effect/platform-node'
import { CatalogueName, encodeIndex, encodeShardHeader, NOT_IN_CATALOGUE, readIndexEntries, sha256 } from '../src/format.ts'
import { Shard } from '../src/healpix.ts'
import { packStar, readStar } from '../src/star.ts'
import { readTiles } from '../src/tiles.ts'
import { fluxOf } from './synthetic-archive.ts'

const name = CatalogueName.make('gaia-dr3-xp-v1')
const absent = NOT_IN_CATALOGUE

describe('shard head', () => {
  it('has every field at its offset', () => {
    const counts = Array.from({ length: 192 }, (_, block) => (block < 3 ? [5, 0, 7][block]! : absent))
    const bytes = Buffer.from(encodeShardHeader(name, Shard(8), counts))
    assert.strictEqual(bytes.length, 1024)
    assert.strictEqual(bytes.toString('latin1', 0, 8), 'BFITSXP1')
    assert.deepStrictEqual([8, 12, 16, 24, 40, 44].map(at => bytes.readUInt32LE(at)), [1, 1024, 196, 8, 172, 1])
    assert.deepStrictEqual([20, 22, 28, 30].map(at => bytes.readUInt16LE(at)), [2, 5, 3, 3])
    assert.deepStrictEqual([32, 36].map(at => bytes.readFloatLE(at)), [336, 4])
    assert.strictEqual(bytes.readBigUInt64LE(48), 12n)
    assert.strictEqual(bytes.toString('latin1', 56, 72), 'gaia-dr3-xp-v1\0\0')
    assert.deepStrictEqual([72, 74, 76, 78].map(at => bytes.readInt16LE(at)), [-5000, 13_000, 14_000, 15_000])
    assert.isTrue(bytes.subarray(80, 96).equals(Buffer.alloc(16)))
    assert.deepStrictEqual([96, 100, 104, 108, 860].map(at => bytes.readUInt32LE(at)), [5, 0, 7, absent, absent])
    assert.isTrue(bytes.subarray(864, 992).equals(Buffer.alloc(128)))
    assert.isTrue(bytes.subarray(992).equals(sha256(bytes.subarray(0, 992))))
  })
})

describe('index.bin', () => {
  it('has every field at its offset and reads back', () => {
    const counts = Array.from({ length: 36_864 }, (_, block) => (block === 1 ? 9 : absent))
    const digests = new Uint8Array(36_864 * 8).fill(0)
    digests.set([1, 2, 3, 4, 5, 6, 7, 8], 8)
    const bytes = Buffer.from(encodeIndex(name, { counts, digests }))
    assert.strictEqual(bytes.length, 442_464)
    assert.strictEqual(bytes.toString('latin1', 0, 8), 'BFITSXI1')
    assert.strictEqual(bytes.readUInt32LE(8), 1)
    assert.deepStrictEqual([12, 14].map(at => bytes.readUInt16LE(at)), [2, 5])
    assert.deepStrictEqual([16, 20].map(at => bytes.readUInt32LE(at)), [12_288, 3])
    assert.strictEqual(bytes.toString('latin1', 24, 40), 'gaia-dr3-xp-v1\0\0')
    assert.isTrue(bytes.subarray(40, 64).equals(Buffer.alloc(24)))
    assert.strictEqual(bytes.toString('hex', 64, 76), 'ffffffff0000000000000000')
    assert.strictEqual(bytes.toString('hex', 76, 88), '090000000102030405060708')
    assert.isTrue(bytes.subarray(442_432).equals(sha256(bytes.subarray(0, 442_432))))
    const read = readIndexEntries(bytes)
    assert.deepStrictEqual(read.counts, counts)
    assert.isTrue(Buffer.from(read.digests).equals(digests))
  })
})

describe('one star', () => {
  const pack = (rightAscension: number, declination: number) => {
    const bytes = new Uint8Array(196)
    const samples = Float64Array.from(fluxOf(13.5))
    packStar({ sourceId: 304_081_313_735_209_984n, rightAscension, declination, samples }, new DataView(bytes.buffer), 0)

    return Buffer.from(bytes)
  }

  it('has every field at its offset', () => {
    const bytes = pack(180, -45)
    assert.strictEqual(bytes.readBigUInt64LE(0), 304_081_313_735_209_984n)
    assert.strictEqual(bytes.readUInt32LE(8), 2 ** 31)
    assert.strictEqual(bytes.readInt32LE(12), -(2 ** 29))
    assert.strictEqual(bytes.readInt16LE(16), 13_500)
    assert.strictEqual(bytes.readUInt16LE(18), 0)
    assert.isAbove(bytes.readFloatLE(20), 0)
    assert.strictEqual(Math.max(...bytes.subarray(24)), 255)
  })

  it('wraps the right ascension at 360 degrees and reaches both poles', () => {
    assert.strictEqual(pack(359.999_999_99, 90).readUInt32LE(8), 0)
    assert.strictEqual(pack(0, 90).readInt32LE(12), 2 ** 30)
    assert.strictEqual(pack(0, -90).readInt32LE(12), -(2 ** 30))
  })

  it('keeps positions within 0.16 milliarcseconds', () => {
    const star = readStar(pack(27.584_191_715_485_99, 30.571_258_489_695_93), 0)
    assert.isBelow(Math.abs(star.rightAscension - 27.584_191_715_485_99) * 3.6e6, 0.16)
    assert.isBelow(Math.abs(star.declination - 30.571_258_489_695_93) * 3.6e6, 0.16)
    assert.strictEqual(star.tile, 540)
  })
})

describe('--tiles', () => {
  it.effect('reads numbers and spans, sorted and without repeats', () =>
    Effect.gen(function* () {
      assert.deepStrictEqual((yield* readTiles('539, 536-538,537')).map(Number), [536, 537, 538, 539])
    }).pipe(Effect.provide(NodeServices.layer)),
  )

  it.effect('refuses what is not a tile', () =>
    Effect.gen(function* () {
      for (const text of ['12288', '9-3', '-5', ',']) {
        assert.strictEqual((yield* Effect.flip(readTiles(text)))._tag, 'TilesFault')
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  )
})
