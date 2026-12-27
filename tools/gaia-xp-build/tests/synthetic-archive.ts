import { createHash } from 'node:crypto'
import { gzipSync } from 'node:zlib'
import { Effect, Layer, Ref } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'
import { NodeServices } from '@effect/platform-node'
import { CollectSettings } from '../src/collect.ts'
import { ArchiveSettings, EsaArchive } from '../src/esa-archive.ts'
import { magnitudeOf, SAMPLE_COUNT } from '../src/spectrum.ts'

export interface SyntheticStar {
  readonly sourceId: bigint
  readonly rightAscension: number
  readonly declination: number
  readonly flux: ReadonlyArray<number>
}

export const starNumber = (cell: number, count: number): bigint => (BigInt(cell) << 43n) + BigInt(count)

const shape = Float64Array.from({ length: SAMPLE_COUNT }, (_, sample) => {
  const wavelength = 336 + 2 * sample
  const slope = 1 + 0.4 * Math.sin(wavelength / 90)
  const line = 0.5 * Math.exp(-(((wavelength - 656.3) / 2.5) ** 2))

  return 1e-16 * slope * (1 - line)
})

export const fluxOf = (magnitude: number): ReadonlyArray<number> => {
  const scale = 10 ** (-0.4 * (magnitude - magnitudeOf(shape)))

  return Array.from(shape, value => Number((value * scale).toPrecision(8)))
}

export const starAt = (cell: number, count: number, magnitude: number): SyntheticStar => ({
  sourceId: starNumber(cell, count),
  rightAscension: (cell * 0.137 + count * 0.001) % 360,
  declination: ((cell * 0.071 + count * 0.001) % 180) - 90,
  flux: fluxOf(magnitude),
})

const numberText = (value: number): string => (value === 0 ? '0.0' : value.toExponential().replace('e', 'E'))

export const csvOf = (stars: ReadonlyArray<SyntheticStar>): string => {
  const lines = stars.map(star => {
    const flux = star.flux.map(numberText).join(',')

    return `${star.sourceId},4545469030156206081,${star.rightAscension},${star.declination},"[${flux}]","[${flux}]"`
  })

  return ['# %ECSV 1.0', '# ---', 'source_id,solution_id,ra,dec,flux,flux_error', ...lines, ''].join('\n')
}

export interface SyntheticFile {
  readonly name: string
  readonly bytes: Uint8Array
  readonly md5: string
}

export const fileOf = (cells: string, text: string): SyntheticFile => {
  const bytes = gzipSync(text)

  return { name: `XpSampledMeanSpectrum_${cells}.csv.gz`, bytes, md5: createHash('md5').update(bytes).digest('hex') }
}

export const syntheticFiles: ReadonlyArray<SyntheticFile> = [
  fileOf('000000-034600', csvOf([starAt(34_559, 1, 11), starAt(34_560, 1, 14.5), starAt(34_560, 7, 12.25), starAt(34_600, 2, 13.4)])),
  fileOf(
    '034601-035200',
    csvOf([
      starAt(34_601, 3, 12.9),
      { ...starAt(34_602, 4, 12), flux: Array.from({ length: SAMPLE_COUNT }, () => 0) },
      starAt(34_603, 5, 15.004),
      starAt(34_610, 6, 12.9997),
      { ...starAt(34_611, 8, 12), flux: fluxOf(13.7).map((value, sample) => (sample < 4 ? -value / 10 : value)) },
      starAt(34_700, 1, 14),
    ]),
  ),
  fileOf('035201-786431', csvOf([starAt(35_300, 1, 10), starAt(786_431, 1, 9.5)])),
]

export interface ArchiveReply {
  readonly status: number
  readonly bytes: Uint8Array
}

export const listingOf = (files: ReadonlyArray<SyntheticFile>): string => files.map(({ md5, name }) => `${md5}  ${name}\n`).join('')

export const serve =
  (files: ReadonlyArray<SyntheticFile>) =>
  (name: string): ArchiveReply => {
    if (name === '_MD5SUM.txt') return { status: 200, bytes: Buffer.from(listingOf(files)) }

    const file = files.find(one => one.name === name)

    return file === undefined ? { status: 404, bytes: new Uint8Array() } : { status: 200, bytes: file.bytes }
  }

export interface ArchiveRequest {
  readonly name: string
  readonly headers: Readonly<Record<string, string>>
}

export const syntheticArchive = (reply: (name: string, earlier: number) => ArchiveReply, requests: Ref.Ref<ReadonlyArray<ArchiveRequest>>) => {
  const client = HttpClient.make((request, url) =>
    Effect.gen(function* () {
      const name = url.pathname.split('/').at(-1) ?? ''
      const earlier = (yield* Ref.get(requests)).filter(one => one.name === name).length
      yield* Ref.update(requests, all => [...all, { name, headers: { ...request.headers } }])
      const { bytes, status } = reply(name, earlier)

      return HttpClientResponse.fromWeb(request, new Response(new Uint8Array(bytes), { status }))
    }),
  )

  return Layer.mergeAll(
    Layer.succeed(CollectSettings, { retries: 2, firstWait: 0, textBytes: 1000 }),
    EsaArchive.layer.pipe(Layer.provide([Layer.succeed(HttpClient.HttpClient, client), ArchiveSettings.layer])),
  ).pipe(Layer.provideMerge(NodeServices.layer))
}
