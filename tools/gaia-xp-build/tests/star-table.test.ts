import { assert, describe, it } from '@effect/vitest'
import { Result } from 'effect'
import { type EsaFile, readListing } from '../src/esa-file.ts'
import { makeStarTableReader } from '../src/star-table.ts'
import { csvOf, listingOf, starAt, syntheticFiles } from './synthetic-archive.ts'

const files = Result.getOrThrow(readListing(listingOf(syntheticFiles)))
const file: EsaFile = files[1]!

const read = (text: string, chunkBytes = 777) => {
  const reader = makeStarTableReader(file)
  const bytes = Buffer.from(text)
  for (let at = 0; at < bytes.length; at += chunkBytes) reader.push(bytes.subarray(at, at + chunkBytes))

  return reader.finish()
}

const reasonOf = (text: string): string => Result.match(read(text), { onFailure: fault => fault.reason, onSuccess: () => 'accepted' })

const good = csvOf([starAt(34_601, 1, 12), starAt(34_602, 1, 13)])

describe('reading an ESA file', () => {
  it('gives the same stars however the bytes arrive', () => {
    const whole = Result.getOrThrow(read(good, 1_000_000))
    for (const chunkBytes of [1, 13, 4096]) assert.deepStrictEqual(Result.getOrThrow(read(good, chunkBytes)), whole)
  })

  it('refuses a file that differs from what is expected, and says why', () => {
    const backwards = csvOf([starAt(34_602, 1, 13), starAt(34_601, 1, 12)])
    const short = csvOf([{ ...starAt(34_601, 1, 12), flux: starAt(34_601, 1, 12).flux.slice(1) }])
    const long = csvOf([{ ...starAt(34_601, 1, 12), flux: [...starAt(34_601, 1, 12).flux, 1] }])
    assert.deepStrictEqual(
      [
        good,
        backwards,
        csvOf([starAt(34_600, 1, 12)]),
        short,
        long,
        good.replace('"[', '"[NaN,'),
        good.replace('source_id,', 'id,'),
        good.slice(0, -100),
        csvOf([{ ...starAt(34_601, 1, 12), declination: 91 }]),
        '',
      ].map(reasonOf),
      [
        'accepted',
        'the star numbers do not rise',
        `star ${starAt(34_600, 1, 12).sourceId} lies outside the cells of this file`,
        'the spectrum does not have exactly 343 values',
        'the spectrum does not have exactly 343 values',
        'flux value 1 of 343 is not a number',
        'the columns are not source_id,solution_id,ra,dec,flux,flux_error',
        'the last line is cut off',
        `star ${starAt(34_601, 1, 12).sourceId} has an impossible position`,
        'there is no line with column names',
      ],
    )
  })
})

describe('the list of files', () => {
  it('refuses a gap, a cut list and an unknown line', () => {
    const [first, second, third] = syntheticFiles
    for (const text of [listingOf([first!, third!]), listingOf([first!, second!]), `${listingOf(syntheticFiles)}hello\n`]) {
      assert.isTrue(Result.isFailure(readListing(text)))
    }
  })
})
