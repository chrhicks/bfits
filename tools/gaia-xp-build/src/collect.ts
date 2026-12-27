import { createHash } from 'node:crypto'
import { createGunzip } from 'node:zlib'
import { NodeStream } from '@effect/platform-node'
import { Config, Console, Context, Effect, Layer, Ref, Schedule, Schema, Stream } from 'effect'
import { type ArchiveUnreachable, DamagedDownload } from './errors.ts'
import { EsaArchive } from './esa-archive.ts'
import { type EsaFile, fileNameOf } from './esa-file.ts'
import { type PartSummary, readPart, starsIn, writePart } from './part.ts'
import { makeStarTableReader } from './star-table.ts'

const CollectConfig = Config.all({
  retries: Config.schema(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({ description: 'Further tries for a file that arrives damaged or not at all' }),
    'GAIA_XP_RETRIES',
  ).pipe(Config.withDefault(2)),
  firstWait: Config.schema(
    Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)).annotate({ description: 'Milliseconds before the first further try. It doubles each time' }),
    'GAIA_XP_FIRST_WAIT',
  ).pipe(Config.withDefault(2000)),
  textBytes: Config.schema(
    Schema.Int.check(Schema.isGreaterThan(0)).annotate({ description: 'Bytes of unpacked text handled at a time' }),
    'GAIA_XP_TEXT_BYTES',
  ).pipe(Config.withDefault(1_048_576)),
})

export class CollectSettings extends Context.Service<CollectSettings, Config.Success<typeof CollectConfig>>()(
  'gaia-xp-build/CollectSettings',
) {
  static readonly layer = Layer.effect(
    CollectSettings,
    Effect.gen(function* () {
      return yield* CollectConfig
    }),
  )
}

const isWorthRetrying = (error: ArchiveUnreachable | DamagedDownload): boolean =>
  error._tag === 'DamagedDownload' || error.isWorthRetrying

const fetchStars = Effect.fn('fetchStars')(function* (file: EsaFile) {
  const archive = yield* EsaArchive
  const { textBytes } = yield* CollectSettings
  const md5 = createHash('md5')
  const reader = makeStarTableReader(file)
  yield* archive.download(file).pipe(
    Stream.tap(chunk => Effect.sync(() => md5.update(chunk))),
    NodeStream.pipeThroughDuplex({
      evaluate: () => createGunzip({ chunkSize: textBytes }),
      onError: error => new DamagedDownload({ file: fileNameOf(file), reason: `it cannot be unpacked, ${String(error)}` }),
    }),
    Stream.runForEach(chunk => Effect.sync(() => reader.push(chunk))),
  )
  if (md5.digest('hex') !== file.md5) {
    return yield* new DamagedDownload({ file: fileNameOf(file), reason: 'its MD5 is not the one in the list of files' })
  }

  return reader.finish()
})

const collectPart = Effect.fn('collectPart')(function* (work: string, file: EsaFile) {
  const { firstWait, retries } = yield* CollectSettings
  const table = yield* fetchStars(file).pipe(
    Effect.retry({ while: isWorthRetrying, times: retries, schedule: Schedule.exponential(firstWait) }),
    Effect.flatMap(Effect.fromResult),
  )

  return yield* writePart(work, file, table)
})

const reusePart = Effect.fn('reusePart')(
  function* (work: string, file: EsaFile) {
    const { path, tiles } = yield* readPart(work, file)

    return { file, path, tiles }
  },
)

export const collectParts = Effect.fn('collectParts')(function* (work: string, files: ReadonlyArray<EsaFile>, concurrency: number) {
  const finished = yield* Ref.make(0)

  return yield* Effect.forEach(
    files,
    Effect.fnUntraced(function* (file) {
      const part: PartSummary & { readonly isReused: boolean } = yield* reusePart(work, file).pipe(
        Effect.map(reused => ({ ...reused, isReused: true })),
        Effect.catchTags({
          PartDamaged: fault =>
            Console.log(`${fault.path}: ${fault.reason}, so the file is fetched again`).pipe(
              Effect.andThen(collectPart(work, file)),
              Effect.map(collected => ({ ...collected, isReused: false })),
            ),
          PlatformError: fault =>
            fault.reason._tag === 'NotFound'
              ? collectPart(work, file).pipe(Effect.map(collected => ({ ...collected, isReused: false })))
              : Effect.fail(fault),
        }),
      )
      const count = yield* Ref.updateAndGet(finished, sum => sum + 1)
      const stars = part.tiles.reduce((sum, tile) => sum + starsIn(tile), 0)
      yield* Console.log(`${count} of ${files.length}: ${file.stem}, ${stars} stars${part.isReused ? ', already there' : ''}`)

      return part
    }),
    { concurrency },
  )
})
