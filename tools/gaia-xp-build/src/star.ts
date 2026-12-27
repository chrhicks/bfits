import { type Tile, tileOfStar } from './healpix.ts'
import { fitPoints, magnitudeOf, packPoint, peakOf, POINT_COUNT } from './spectrum.ts'

export const STAR_BYTES = 196
export const BAND_COUNT = 3
export const BAND_EDGES: ReadonlyArray<number> = [-5000, 13_000, 14_000, 15_000]

const SPECTRUM_AT = 24
const RIGHT_ASCENSION_STEPS = 2 ** 32
const DECLINATION_STEPS = 2 ** 30
const FAINTEST = BAND_EDGES[BAND_COUNT]!
const BRIGHTEST = BAND_EDGES[0]!

export interface StarReading {
  readonly sourceId: bigint
  readonly rightAscension: number
  readonly declination: number
  readonly samples: Float64Array
}

export type Packing = 'packed' | 'packed-at-band-limit' | 'without-light'

export const bandOf = (milliMagnitude: number): number => {
  if (milliMagnitude < BAND_EDGES[1]!) return 0

  return milliMagnitude < BAND_EDGES[2]! ? 1 : 2
}

const points = new Float64Array(POINT_COUNT)

export const packStar = (star: StarReading, view: DataView, at: number): Packing => {
  fitPoints(star.samples, points)
  const peak = peakOf(points)
  const magnitude = magnitudeOf(star.samples)
  if (!(peak > 0) || !Number.isFinite(peak) || !Number.isFinite(magnitude)) return 'without-light'

  const milliMagnitude = Math.round(magnitude * 1000)
  const limited = Math.min(FAINTEST, Math.max(BRIGHTEST, milliMagnitude))
  const declination = Math.round((star.declination / 90) * DECLINATION_STEPS)
  view.setBigUint64(at, star.sourceId, true)
  view.setUint32(at + 8, Math.round((star.rightAscension / 360) * RIGHT_ASCENSION_STEPS) % RIGHT_ASCENSION_STEPS, true)
  view.setInt32(at + 12, Math.min(DECLINATION_STEPS, Math.max(-DECLINATION_STEPS, declination)), true)
  view.setInt16(at + 16, limited, true)
  view.setUint16(at + 18, 0, true)
  view.setFloat32(at + 20, peak, true)
  for (let point = 0; point < POINT_COUNT; point += 1) view.setUint8(at + SPECTRUM_AT + point, packPoint(points[point]!, peak))

  return limited === milliMagnitude ? 'packed' : 'packed-at-band-limit'
}

export interface PackedStar {
  readonly sourceId: bigint
  readonly tile: Tile
  readonly rightAscension: number
  readonly declination: number
  readonly milliMagnitude: number
  readonly reserved: number
  readonly peak: number
  readonly spectrum: Uint8Array
}

export const readStar = (bytes: Uint8Array, at: number): PackedStar => {
  const view = new DataView(bytes.buffer, bytes.byteOffset + at, STAR_BYTES)
  const sourceId = view.getBigUint64(0, true)

  return {
    sourceId,
    tile: tileOfStar(sourceId),
    rightAscension: (view.getUint32(8, true) / RIGHT_ASCENSION_STEPS) * 360,
    declination: (view.getInt32(12, true) / DECLINATION_STEPS) * 90,
    milliMagnitude: view.getInt16(16, true),
    reserved: view.getUint16(18, true),
    peak: view.getFloat32(20, true),
    spectrum: bytes.subarray(at + SPECTRUM_AT, at + STAR_BYTES),
  }
}
