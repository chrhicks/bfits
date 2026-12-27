import { Config, Context, Duration, Effect, Layer, Schema, Stream } from 'effect'
import { HttpClient, type HttpClientError, HttpClientRequest, HttpClientResponse } from 'effect/http'
import { ArchiveUnreachable, type ListingFault } from './errors.ts'
import { type EsaFile, fileNameOf, readListing } from './esa-file.ts'

const LISTING = '_MD5SUM.txt'
const TOO_MANY_REQUESTS = 429
const FIRST_SERVER_ERROR = 500

const ArchiveConfig = Config.all({
  address: Config.schema(
    Schema.String.annotate({ description: 'Folder with the sampled mean spectra of Gaia DR3' }),
    'GAIA_XP_ADDRESS',
  ).pipe(Config.withDefault('https://cdn.gea.esac.esa.int/Gaia/gdr3/Spectroscopy/xp_sampled_mean_spectrum')),
  userAgent: Config.schema(
    Schema.String.annotate({ description: 'Name of this program in every request' }),
    'GAIA_XP_USER_AGENT',
  ).pipe(Config.withDefault('bfits/1.0')),
  longestSilence: Config.schema(
    Schema.Int.check(Schema.isGreaterThan(0)).annotate({ description: 'Seconds without a byte after which a download counts as broken' }),
    'GAIA_XP_LONGEST_SILENCE',
  ).pipe(Config.withDefault(60)),
})

export class ArchiveSettings extends Context.Service<ArchiveSettings, Config.Success<typeof ArchiveConfig>>()(
  'gaia-xp-build/ArchiveSettings',
) {
  static readonly layer = Layer.effect(
    ArchiveSettings,
    Effect.gen(function* () {
      return yield* ArchiveConfig
    }),
  )
}

const unreachable = (file: string) => (error: HttpClientError.HttpClientError) => {
  const status = error.response?.status

  return new ArchiveUnreachable({
    file,
    reason: status === undefined ? error.reason._tag : `status ${status}`,
    isWorthRetrying: status === undefined || status === TOO_MANY_REQUESTS || status >= FIRST_SERVER_ERROR,
  })
}

const silent = (file: string, seconds: number) =>
  new ArchiveUnreachable({ file, reason: `nothing arrived for ${seconds} seconds`, isWorthRetrying: true })

export class EsaArchive extends Context.Service<EsaArchive, {
  readonly listing: Effect.Effect<ReadonlyArray<EsaFile>, ArchiveUnreachable | ListingFault>
  readonly download: (file: EsaFile) => Stream.Stream<Uint8Array, ArchiveUnreachable>
}>()('gaia-xp-build/EsaArchive') {
  static readonly layer = Layer.effect(
    EsaArchive,
    Effect.gen(function* () {
      const settings = yield* ArchiveSettings
      const client = (yield* HttpClient.HttpClient).pipe(
        HttpClient.mapRequest(request =>
          request.pipe(
            HttpClientRequest.prependUrl(settings.address),
            HttpClientRequest.setHeaders({ 'user-agent': settings.userAgent, 'accept-encoding': 'identity' }),
          ),
        ),
        HttpClient.filterStatusOk,
      )
      const withoutTracing = Effect.provideService(HttpClient.TracerPropagationEnabled, false)

      const listing = client.get(`/${LISTING}`).pipe(
        Effect.flatMap(response => response.text),
        Effect.mapError(unreachable(LISTING)),
        Effect.timeoutOrElse({
          duration: Duration.seconds(settings.longestSilence),
          orElse: () => Effect.fail(silent(LISTING, settings.longestSilence)),
        }),
        Effect.flatMap(text => Effect.fromResult(readListing(text))),
        withoutTracing,
      )

      const download = (file: EsaFile) =>
        client.get(`/${fileNameOf(file)}`).pipe(
          withoutTracing,
          HttpClientResponse.stream,
          Stream.mapError(unreachable(fileNameOf(file))),
          Stream.timeoutOrElse({
            duration: Duration.seconds(settings.longestSilence),
            orElse: () => Stream.fail(silent(fileNameOf(file), settings.longestSilence)),
          }),
        )

      return EsaArchive.of({ listing, download })
    }),
  )
}
