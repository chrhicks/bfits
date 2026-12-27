import { assert, describe, it } from '@effect/vitest'
import { fitPoints, magnitudeOf, packPoint, peakOf, POINT_COUNT, SAMPLE_COUNT, unpackPoint } from '../src/spectrum.ts'

const sampled = (flux: (wavelength: number) => number): Float64Array =>
  Float64Array.from({ length: SAMPLE_COUNT }, (_, sample) => flux(336 + 2 * sample))

const fitted = (samples: Float64Array): Float64Array => {
  const points = new Float64Array(POINT_COUNT)
  fitPoints(samples, points)

  return points
}

const lineBetween = (points: Float64Array, sample: number): number =>
  sample % 2 === 0 ? points[sample / 2]! : (points[(sample - 1) / 2]! + points[(sample + 1) / 2]!) / 2

const sum = (values: ReadonlyArray<number>): number => values.reduce((total, value) => total + value, 0)

const lightWithin = (values: (sample: number) => number, first: number, last: number): number =>
  sum(Array.from({ length: SAMPLE_COUNT }, (_, sample) => (336 + 2 * sample >= first && 336 + 2 * sample <= last ? values(sample) : 0)))

const withNarrowLines = sampled(wavelength => {
  const hydrogen = 0.4 * Math.exp(-(((wavelength - 656.3) / 5) ** 2))
  const oxygen = 0.3 * Math.exp(-(((wavelength - 500.7) / 5) ** 2))

  return 1e-15 * (1 + 0.3 * Math.sin(wavelength / 120)) * (1 - hydrogen - oxygen)
})

describe('fitting 172 points', () => {
  it('gives back a curve that is already straight between the points', () => {
    const points = fitted(sampled(wavelength => 3 + Math.abs(wavelength - 600) / 100))
    points.forEach((value, point) => assert.closeTo(value, 3 + Math.abs(336 + 4 * point - 600) / 100, 1e-12))
  })

  it('leaves no error that any point could still reduce', () => {
    const samples = sampled(wavelength => 1 + Math.sin(wavelength * 1.7) + Math.cos(wavelength / 31))
    const points = fitted(samples)
    const errors = Array.from(samples, (value, sample) => lineBetween(points, sample) - value)
    for (let point = 0; point < POINT_COUNT; point += 1) {
      const slope = errors[2 * point]! + ((errors[2 * point - 1] ?? 0) + (errors[2 * point + 1] ?? 0)) / 2
      assert.closeTo(slope, 0, 1e-12)
    }
  })

  it('keeps the light around H-alpha and O-III within 0.02 percent, which picking every second value does not', () => {
    const points = fitted(withNarrowLines)
    const picked = Float64Array.from({ length: POINT_COUNT }, (_, point) => withNarrowLines[2 * point]!)
    for (const centre of [656, 500]) {
      const truth = lightWithin(sample => withNarrowLines[sample]!, centre - 20, centre + 20)
      const error = lightWithin(sample => lineBetween(points, sample), centre - 20, centre + 20) / truth - 1
      const pickedError = lightWithin(sample => lineBetween(picked, sample), centre - 20, centre + 20) / truth - 1
      assert.isBelow(Math.abs(error), 0.0002)
      assert.isAbove(Math.abs(pickedError), Math.abs(error))
    }
  })
})

describe('one byte per point', () => {
  it('stays within half a square-root step', () => {
    const points = fitted(withNarrowLines)
    const peak = peakOf(points)
    points.forEach(value => {
      const unpacked = unpackPoint(packPoint(value, peak), peak)
      assert.isAtMost(Math.abs(Math.sqrt(unpacked / peak) - Math.sqrt(value / peak)), 0.5 / 255 + 1e-7)
    })
    assert.strictEqual(Math.max(...points.map(value => packPoint(value, peak))), 255)
  })

  it('turns negative light into 0', () => assert.strictEqual(packPoint(-1e-18, 1e-16), 0))
})

describe('G from the spectrum', () => {
  it('agrees with the AB zero point that ESA publishes for the same filter', () => {
    const magnitude = 12
    const vegaMinusAb = 25.687_366_8671 - 25.801_044_6445
    const lightSpeed = 299_792_458
    const flat = 3631e-26 * 10 ** (-0.4 * magnitude)
    const samples = sampled(wavelength => (flat * lightSpeed) / (wavelength * 1e-9) ** 2 / 1e9)
    assert.closeTo(magnitudeOf(samples), magnitude + vegaMinusAb, 0.005)
  })

  it('rises by 2.5 for a tenth of the light', () => {
    const fainter = withNarrowLines.map(value => value / 10)
    assert.closeTo(magnitudeOf(fainter) - magnitudeOf(withNarrowLines), 2.5, 1e-12)
  })
})
