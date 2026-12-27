import passband from '../data/gaia-g-passband.json' with { type: 'json' }

export const SAMPLE_COUNT = 343
export const POINT_COUNT = 172
export const FIRST_WAVELENGTH = 336
export const POINT_STEP = 4

const SAMPLE_STEP = 2
const PLANCK = 6.626_070_15e-34
const LIGHT_SPEED = 299_792_458
const NANOMETRES_PER_METRE = 1e9
const FULL_BYTE = 255

const NEIGHBOUR_SHARE = 0.5
const DIAGONAL = 1 + 2 * NEIGHBOUR_SHARE ** 2
const EDGE_DIAGONAL = 1 + NEIGHBOUR_SHARE ** 2
const OFF_DIAGONAL = NEIGHBOUR_SHARE ** 2

const eliminate = () => {
  const pivots = new Float64Array(POINT_COUNT)
  const ratios = new Float64Array(POINT_COUNT)
  let ratio = 0
  for (let point = 0; point < POINT_COUNT; point += 1) {
    const isEdge = point === 0 || point === POINT_COUNT - 1
    const pivot = (isEdge ? EDGE_DIAGONAL : DIAGONAL) - OFF_DIAGONAL * ratio
    ratio = OFF_DIAGONAL / pivot
    pivots[point] = pivot
    ratios[point] = ratio
  }

  return { pivots, ratios }
}

const { pivots, ratios } = eliminate()

export const fitPoints = (samples: Float64Array, points: Float64Array): void => {
  let previous = 0
  for (let point = 0; point < POINT_COUNT; point += 1) {
    const at = 2 * point
    const below = point === 0 ? 0 : samples[at - 1]!
    const above = point === POINT_COUNT - 1 ? 0 : samples[at + 1]!
    previous = (samples[at]! + NEIGHBOUR_SHARE * (below + above) - OFF_DIAGONAL * previous) / pivots[point]!
    points[point] = previous
  }
  for (let point = POINT_COUNT - 2; point >= 0; point -= 1) {
    previous = points[point]! - ratios[point]! * previous
    points[point] = previous
  }
}

const photonWeights = (): Float64Array => {
  const weights = new Float64Array(SAMPLE_COUNT)
  const lastWavelength = FIRST_WAVELENGTH + SAMPLE_STEP * (SAMPLE_COUNT - 1)
  const scale = passband.apertureSquareMetres / (PLANCK * LIGHT_SPEED * NANOMETRES_PER_METRE)
  passband.transmissivity.forEach((transmissivity, index) => {
    const wavelength = passband.firstWavelength + passband.step * index
    if (wavelength < FIRST_WAVELENGTH || wavelength > lastWavelength) return

    const isEdge = wavelength === FIRST_WAVELENGTH || wavelength === lastWavelength
    const photons = scale * wavelength * transmissivity * passband.step * (isEdge ? 0.5 : 1)
    const position = (wavelength - FIRST_WAVELENGTH) / SAMPLE_STEP
    const sample = Math.min(Math.floor(position), SAMPLE_COUNT - 2)
    const share = position - sample
    weights[sample]! += photons * (1 - share)
    weights[sample + 1]! += photons * share
  })

  return weights
}

const weights = photonWeights()

export const magnitudeOf = (samples: Float64Array): number => {
  let electrons = 0
  for (let sample = 0; sample < SAMPLE_COUNT; sample += 1) electrons += weights[sample]! * samples[sample]!

  return electrons > 0 ? passband.zeroPoint - 2.5 * Math.log10(electrons) : Number.NaN
}

export const peakOf = (points: Float64Array): number => {
  let peak = 0
  for (let point = 0; point < POINT_COUNT; point += 1) peak = Math.max(peak, points[point]!)

  return Math.fround(peak)
}

export const packPoint = (flux: number, peak: number): number =>
  Math.min(FULL_BYTE, Math.round(FULL_BYTE * Math.sqrt(Math.max(0, flux) / peak)))

export const unpackPoint = (byte: number, peak: number): number => peak * (byte / FULL_BYTE) ** 2
