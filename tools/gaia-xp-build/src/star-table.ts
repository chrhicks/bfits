import { Result } from 'effect'
import { SourceFault } from './errors.ts'
import { type EsaFile, fileNameOf } from './esa-file.ts'
import { cellOfStar, type Tile, tileOfStar } from './healpix.ts'
import { SAMPLE_COUNT } from './spectrum.ts'
import { BAND_COUNT, bandOf, packStar, STAR_BYTES } from './star.ts'

const COLUMNS = 'source_id,solution_id,ra,dec,flux,flux_error'
const NEWLINE = 10
const COMMA = 44
const MINUS = 45
const PLUS = 43
const POINT = 46
const ZERO = 48
const NINE = 57
const HASH = 35
const BIG_E = 69
const SMALL_E = 101
const CLOSING_BRACKET = 93
const BEFORE_FLUX = ',"['
const BETWEEN_ARRAYS = ']","['
const AFTER_ERRORS = ']"'
const MILLIMAGNITUDE_AT = 16
const FIRST_CAPACITY = 1024
const LARGEST_EXPONENT = 60
const POWERS = Float64Array.from({ length: 2 * LARGEST_EXPONENT + 1 }, (_, index) => Number(`1e${index - LARGEST_EXPONENT}`))
const WHOLE_NUMBER = /^\d{1,19}$/
const DECIMAL_NUMBER = /^-?\d+(\.\d+)?(E-?\d+)?$/

export interface TileStars {
  readonly tile: Tile
  readonly bands: ReadonlyArray<number>
  readonly withoutLight: number
  readonly atBandLimit: number
}

export interface StarTable {
  readonly tiles: ReadonlyArray<TileStars>
  readonly stars: Uint8Array
}

interface OpenTile {
  readonly tile: Tile
  readonly bands: Array<number>
  withoutLight: number
  atBandLimit: number
}

export interface StarTableReader {
  readonly push: (chunk: Uint8Array) => void
  readonly finish: () => Result.Result<StarTable, SourceFault>
}

const sortIntoBands = (stars: Buffer, tiles: ReadonlyArray<TileStars>): Uint8Array => {
  const sorted = Buffer.allocUnsafe(stars.length)
  let from = 0
  let blockAt = 0
  for (const { bands } of tiles) {
    const next = bands.map(count => {
      const start = blockAt
      blockAt += count * STAR_BYTES
      return start
    })
    while (from < blockAt) {
      const band = bandOf(stars.readInt16LE(from + MILLIMAGNITUDE_AT))
      stars.copy(sorted, next[band]!, from, from + STAR_BYTES)
      next[band]! += STAR_BYTES
      from += STAR_BYTES
    }
  }

  return sorted
}

export const makeStarTableReader = (file: EsaFile): StarTableReader => {
  const samples = new Float64Array(SAMPLE_COUNT)
  const tiles: Array<OpenTile> = []
  let carried = Buffer.alloc(0)
  let stars = Buffer.allocUnsafe(FIRST_CAPACITY * STAR_BYTES)
  let view = new DataView(stars.buffer, stars.byteOffset, stars.length)
  let starsEnd = 0
  let line = 0
  let previousId = -1n
  let hasColumns = false
  let fault = ''

  const reserveStar = () => {
    if (starsEnd + STAR_BYTES <= stars.length) return

    const larger = Buffer.allocUnsafe(stars.length * 2)
    stars.copy(larger, 0, 0, starsEnd)
    stars = larger
    view = new DataView(stars.buffer, stars.byteOffset, stars.length)
  }

  const openTile = (tile: Tile): OpenTile => {
    const last = tiles.at(-1)
    if (last !== undefined && last.tile === tile) return last

    const opened: OpenTile = { tile, bands: Array.from({ length: BAND_COUNT }, () => 0), withoutLight: 0, atBandLimit: 0 }
    tiles.push(opened)
    return opened
  }

  const readSamples = (bytes: Buffer, start: number, end: number): number => {
    let at = start
    for (let sample = 0; sample < SAMPLE_COUNT; sample += 1) {
      const isNegative = bytes[at] === MINUS
      if (isNegative) at += 1
      let mantissa = 0
      let digits = 0
      let decimals = 0
      let hasPoint = false
      let byte = bytes[at]!
      while (at < end && ((byte >= ZERO && byte <= NINE) || (byte === POINT && !hasPoint))) {
        if (byte === POINT) {
          hasPoint = true
        } else {
          mantissa = mantissa * 10 + (byte - ZERO)
          digits += 1
          if (hasPoint) decimals += 1
        }
        at += 1
        byte = bytes[at]!
      }
      let exponent = 0
      let hasExponent = true
      if (byte === BIG_E || byte === SMALL_E) {
        at += 1
        const isSmall = bytes[at] === MINUS
        if (isSmall || bytes[at] === PLUS) at += 1
        hasExponent = false
        byte = bytes[at]!
        while (at < end && byte >= ZERO && byte <= NINE) {
          exponent = exponent * 10 + (byte - ZERO)
          hasExponent = true
          at += 1
          byte = bytes[at]!
        }
        if (isSmall) exponent = -exponent
      }
      const power = exponent - decimals
      if (digits === 0 || !hasExponent || Math.abs(power) > LARGEST_EXPONENT) {
        fault = `flux value ${sample + 1} of ${SAMPLE_COUNT} is not a number`
        return at
      }

      const value = mantissa * POWERS[power + LARGEST_EXPONENT]!
      samples[sample] = isNegative ? -value : value
      const isLast = sample === SAMPLE_COUNT - 1
      if (byte !== (isLast ? CLOSING_BRACKET : COMMA)) {
        fault = `the spectrum does not have exactly ${SAMPLE_COUNT} values`
        return at
      }
      if (!isLast) at += 1
    }

    return at
  }

  const readStarLine = (bytes: Buffer, start: number, end: number) => {
    const idEnd = bytes.indexOf(COMMA, start)
    const solutionEnd = bytes.indexOf(COMMA, idEnd + 1)
    const rightAscensionEnd = bytes.indexOf(COMMA, solutionEnd + 1)
    const declinationEnd = bytes.indexOf(COMMA, rightAscensionEnd + 1)
    if (idEnd < start || solutionEnd <= idEnd || rightAscensionEnd <= solutionEnd || declinationEnd <= rightAscensionEnd || declinationEnd >= end) {
      fault = 'it does not have six columns'
      return
    }

    const idText = bytes.toString('latin1', start, idEnd)
    const rightAscensionText = bytes.toString('latin1', solutionEnd + 1, rightAscensionEnd)
    const declinationText = bytes.toString('latin1', rightAscensionEnd + 1, declinationEnd)
    if (!WHOLE_NUMBER.test(idText) || !DECIMAL_NUMBER.test(rightAscensionText) || !DECIMAL_NUMBER.test(declinationText)) {
      fault = 'the star number or the position is not a number'
      return
    }

    const sourceId = BigInt(idText)
    const rightAscension = Number(rightAscensionText)
    const declination = Number(declinationText)
    const cell = cellOfStar(sourceId)
    if (sourceId <= previousId) {
      fault = 'the star numbers do not rise'
      return
    }
    if (cell < file.firstCell || cell > file.lastCell) {
      fault = `star ${sourceId} lies outside the cells of this file`
      return
    }
    if (rightAscension < 0 || rightAscension >= 360 || Math.abs(declination) > 90) {
      fault = `star ${sourceId} has an impossible position`
      return
    }
    if (bytes.toString('latin1', declinationEnd, declinationEnd + BEFORE_FLUX.length) !== BEFORE_FLUX) {
      fault = 'the spectrum does not start where it should'
      return
    }

    const fluxEnd = readSamples(bytes, declinationEnd + BEFORE_FLUX.length, end)
    if (fault !== '') return
    if (
      bytes.toString('latin1', fluxEnd, fluxEnd + BETWEEN_ARRAYS.length) !== BETWEEN_ARRAYS ||
      bytes.toString('latin1', end - AFTER_ERRORS.length, end) !== AFTER_ERRORS
    ) {
      fault = 'the line does not end with two arrays'
      return
    }

    previousId = sourceId
    const tile = openTile(tileOfStar(sourceId))
    reserveStar()
    const packing = packStar({ sourceId, rightAscension, declination, samples }, view, starsEnd)
    if (packing === 'without-light') {
      tile.withoutLight += 1
      return
    }
    if (packing === 'packed-at-band-limit') tile.atBandLimit += 1
    tile.bands[bandOf(view.getInt16(starsEnd + MILLIMAGNITUDE_AT, true))]! += 1
    starsEnd += STAR_BYTES
  }

  const readLine = (bytes: Buffer, start: number, end: number) => {
    line += 1
    if (bytes[start] === HASH) return
    if (hasColumns) {
      readStarLine(bytes, start, end)
      return
    }
    if (bytes.toString('latin1', start, end) === COLUMNS) {
      hasColumns = true
      return
    }
    fault = `the columns are not ${COLUMNS}`
  }

  const push = (chunk: Uint8Array) => {
    if (fault !== '') return

    const arrived = Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength)
    const firstEnd = arrived.indexOf(NEWLINE)
    if (firstEnd < 0) {
      carried = Buffer.concat([carried, arrived])
      return
    }

    const first = carried.length === 0 ? arrived.subarray(0, firstEnd) : Buffer.concat([carried, arrived.subarray(0, firstEnd)])
    readLine(first, 0, first.length)
    let start = firstEnd + 1
    let end = arrived.indexOf(NEWLINE, start)
    while (end >= 0 && fault === '') {
      readLine(arrived, start, end)
      start = end + 1
      end = arrived.indexOf(NEWLINE, start)
    }
    carried = Buffer.from(arrived.subarray(start))
  }

  const finish = (): Result.Result<StarTable, SourceFault> => {
    if (fault === '' && carried.length > 0) fault = 'the last line is cut off'
    if (fault === '' && !hasColumns) fault = 'there is no line with column names'
    if (fault !== '') return Result.fail(new SourceFault({ file: fileNameOf(file), line, reason: fault }))

    return Result.succeed({ tiles, stars: sortIntoBands(stars.subarray(0, starsEnd), tiles) })
  }

  return { push, finish }
}
