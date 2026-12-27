import { NodeHttpClient, NodeRuntime, NodeServices } from '@effect/platform-node'
import { Console, Effect, Layer, Option, Schema } from 'effect'
import { Command, Flag } from 'effect/cli'
import packageFile from '../package.json' with { type: 'json' }
import { buildCatalogue } from './build.ts'
import { CollectSettings } from './collect.ts'
import { MissingWorkFolder } from './errors.ts'
import { ArchiveSettings, EsaArchive } from './esa-archive.ts'
import { CatalogueName } from './format.ts'
import { everyTile } from './healpix.ts'
import { readTiles } from './tiles.ts'
import { verifyCatalogue } from './verify.ts'

const command = Command.make(
  packageFile.name,
  {
    out: Flag.String('out').pipe(Flag.withMetavar('DIR'), Flag.withDescription('Folder of the finished catalogue. It must be empty or absent')),
    work: Flag.String('work').pipe(
      Flag.withMetavar('DIR'),
      Flag.withDescription('Folder for finished parts. The same folder resumes a build that stopped'),
      Flag.optional,
    ),
    tiles: Flag.String('tiles').pipe(
      Flag.withMetavar('LIST|FILE'),
      Flag.withDescription('HEALPix level 5 tiles of a regional catalogue, such as 527,536-539, or a file that lists them. If absent, the whole sky'),
      Flag.optional,
    ),
    concurrency: Flag.Int('concurrency').pipe(
      Flag.withMetavar('N'),
      Flag.withDescription('ESA files handled at the same time'),
      Flag.withSchema(Schema.Int.check(Schema.isGreaterThan(0))),
      Flag.withDefault(8),
    ),
    name: Flag.String('name').pipe(
      Flag.withMetavar('CATALOG_NAME'),
      Flag.withDescription('Name inside the files, at most 16 characters'),
      Flag.withSchema(CatalogueName),
      Flag.withDefault(CatalogueName.make('gaia-dr3-xp-v1')),
    ),
    verifyOnly: Flag.Boolean('verify-only').pipe(Flag.withDescription('Only check the catalogue in --out'), Flag.withDefault(false)),
  },
  Effect.fn(function* ({ concurrency, name, out, tiles, verifyOnly, work }) {
    if (!verifyOnly && Option.isNone(work)) return yield* new MissingWorkFolder()

    const summary =
      verifyOnly || Option.isNone(work)
        ? yield* verifyCatalogue(out)
        : yield* buildCatalogue({
            out,
            work: work.value,
            name,
            tiles: Option.isSome(tiles) ? yield* readTiles(tiles.value) : everyTile(),
            concurrency,
          })
    yield* Console.log(
      `${summary.name} is complete: ${summary.stars} stars, ${summary.tiles} tiles, ${summary.shards} shards, ${summary.bytes} bytes. Every checksum matches`,
    )
  }),
).pipe(Command.withDescription('Build the bfits-xp catalogue of Gaia DR3 star spectra from ESA files'))

const services = Layer.mergeAll(
  CollectSettings.layer,
  EsaArchive.layer.pipe(Layer.provide([ArchiveSettings.layer, NodeHttpClient.layerNodeHttp])),
).pipe(Layer.provideMerge(NodeServices.layer))

const fail = (error: { readonly message: string }) =>
  Console.error(`${packageFile.name}: ${error.message}`).pipe(
    Effect.andThen(
      Effect.sync(() => {
        process.exitCode = 1
      }),
    ),
  )

const USAGE_EXIT_CODE = 2

const failUsage = () =>
  Effect.sync(() => {
    process.exitCode = USAGE_EXIT_CODE
  })

const main: Effect.Effect<void, never> = command.pipe(
  Command.run({ version: packageFile.version }),
  Effect.provide(services),
  Effect.catchTag(
    [
      'DuplicateOption',
      'InvalidValue',
      'MissingArgument',
      'MissingOption',
      'ShowHelp',
      'UnexpectedArgument',
      'UnknownSubcommand',
      'UnrecognizedOption',
      'UserError',
      'ValidationError',
    ],
    failUsage,
  ),
  Effect.catchTags({
    ArchiveUnreachable: fail,
    CatalogueDamaged: fail,
    CatalogueExists: fail,
    ConfigError: fail,
    DamagedDownload: fail,
    ListingFault: fail,
    MissingWorkFolder: fail,
    PartDamaged: fail,
    PlatformError: fail,
    SourceFault: fail,
    TilesFault: fail,
  }),
)

NodeRuntime.runMain(main)
