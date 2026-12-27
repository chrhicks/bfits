import { NodeServices } from '@effect/platform-node'
import { assert, expect, layer } from '@effect/vitest'
import { Effect, Fiber, FileSystem, Layer, Ref } from 'effect'
import { HttpClient } from 'effect/http'
import { TestClock } from 'effect/testing'
import { buildCatalogue } from '../src/build.ts'
import { ArchiveSettings, EsaArchive } from '../src/esa-archive.ts'
import { CatalogueName, NOT_IN_CATALOGUE, readIndexEntries, sha256 } from '../src/format.ts'
import { Tile } from '../src/healpix.ts'
import { readStar, STAR_BYTES } from '../src/star.ts'
import { readTiles } from '../src/tiles.ts'
import { verifyCatalogue } from '../src/verify.ts'
import { type ArchiveReply, type ArchiveRequest, csvOf, fileOf, serve, starAt, syntheticArchive, syntheticFiles } from './synthetic-archive.ts'

const name = CatalogueName.make('regional-test')
const tiles = [Tile(539), Tile(540), Tile(543)]
const healthy = serve(syntheticFiles)

const makeBench = Effect.fnUntraced(function* (reply: (name: string, earlier: number) => ArchiveReply) {
  const requests = yield* Ref.make<ReadonlyArray<ArchiveRequest>>([])

  return { requests, archive: syntheticArchive(reply, requests) }
})

const planIn = (folder: string) => ({ out: `${folder}/catalogue`, work: `${folder}/work`, name, tiles, concurrency: 2 })

const namesOf = (requests: ReadonlyArray<ArchiveRequest>) => requests.map(request => request.name).sort()

const scratch = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem

  return yield* fs.makeTempDirectoryScoped()
})

const describeCatalogue = Effect.fnUntraced(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem
  const index = readIndexEntries(yield* fs.readFile(`${folder}/index.bin`))
  const shard = Buffer.from(yield* fs.readFile(`${folder}/shards/008.xp`))
  const starCount = (shard.length - 1024) / STAR_BYTES

  return {
    files: (yield* fs.readDirectory(folder, { recursive: true })).sort(),
    manifest: JSON.parse(yield* fs.readFileString(`${folder}/manifest.json`)),
    indexSha256: sha256(yield* fs.readFile(`${folder}/index.bin`)).toString('hex'),
    presentBlocks: index.counts.flatMap((stars, block) =>
      stars === NOT_IN_CATALOGUE
        ? []
        : [{ tile: Math.floor(block / 3), band: block % 3, stars, digest: Buffer.from(index.digests).toString('hex', block * 8, block * 8 + 8) }],
    ),
    shardHead: shard.toString('hex', 0, 96),
    stars: Array.from({ length: starCount }, (_, star) => {
      const { reserved, spectrum, ...rest } = readStar(shard, 1024 + STAR_BYTES * star)

      return { ...rest, sourceId: String(rest.sourceId), spectrum: Buffer.from(spectrum).toString('hex') }
    }),
  }
})

layer(NodeServices.layer)('building a catalogue', it => {
  it.effect('writes exactly the expected files', () =>
    Effect.gen(function* () {
      const { archive, requests } = yield* makeBench(healthy)
      const folder = yield* scratch
      yield* Effect.gen(function* () {
        const plan = planIn(folder)
        const summary = yield* buildCatalogue(plan)
        assert.deepStrictEqual(yield* verifyCatalogue(plan.out), summary)

        const sent = yield* Ref.get(requests)
        assert.deepStrictEqual(namesOf(sent), [syntheticFiles[0]!.name, syntheticFiles[1]!.name, '_MD5SUM.txt'].sort())
        for (const { headers } of sent) assert.deepStrictEqual(headers, { 'accept-encoding': 'identity', 'user-agent': 'bfits/1.0' })

        const fs = yield* FileSystem.FileSystem
        assert.deepStrictEqual(yield* fs.readDirectory(plan.work), [])
        const report = { summary, ...(yield* describeCatalogue(plan.out)) }
        yield* Effect.promise(() => expect(`${JSON.stringify(report, null, 2)}\n`).toMatchFileSnapshot('golden/regional.json'))
      }).pipe(Effect.provide(archive))
    }),
  )

  it.effect('leaves a folder beside the catalogue alone, whatever its name', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const folder = yield* scratch
      const beside = `${folder}/xp.unfinished`
      yield* fs.makeDirectory(beside)
      yield* fs.writeFileString(`${beside}/tiles.txt`, '539,540\n543\n')
      yield* fs.writeFileString(`${beside}/notes.txt`, 'mine')
      const plan = { out: `${folder}/xp`, work: `${folder}/xp-work`, name, tiles: yield* readTiles(`${beside}/tiles.txt`), concurrency: 2 }
      const untouched = Effect.gen(function* () {
        assert.deepStrictEqual((yield* fs.readDirectory(beside)).sort(), ['notes.txt', 'tiles.txt'])
        assert.strictEqual(yield* fs.readFileString(`${beside}/tiles.txt`), '539,540\n543\n')
        assert.strictEqual(yield* fs.readFileString(`${beside}/notes.txt`), 'mine')
      })

      const { archive } = yield* makeBench(healthy)
      const summary = yield* buildCatalogue(plan).pipe(Effect.provide(archive))
      assert.deepStrictEqual(yield* verifyCatalogue(plan.out), summary)
      assert.strictEqual((yield* fs.stat(plan.out)).mode & 0o777, (yield* fs.stat(beside)).mode & 0o777)
      yield* untouched
      assert.deepStrictEqual((yield* fs.readDirectory(folder)).sort(), ['xp', 'xp-work', 'xp.unfinished'])
    }),
  )

  it.effect('clears only its own staging folder when the last step fails', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const folder = yield* scratch
      const plan = planIn(folder)
      const earlier = `${plan.out}.staging-earlier`
      yield* fs.makeDirectory(earlier)
      yield* fs.writeFileString(`${earlier}/notes.txt`, 'mine')
      const { archive } = yield* makeBench(healthy)
      const blocked = FileSystem.make({
        ...fs,
        rename: (from, to) => (to === plan.out ? fs.rename(`${from}/absent`, to) : fs.rename(from, to)),
      })
      const error = yield* Effect.flip(
        buildCatalogue(plan).pipe(Effect.provideService(FileSystem.FileSystem, blocked), Effect.provide(archive)),
      )
      assert.strictEqual(error._tag, 'PlatformError')
      assert.deepStrictEqual((yield* fs.readDirectory(folder)).sort(), ['catalogue.staging-earlier', 'work'])
      assert.strictEqual(yield* fs.readFileString(`${earlier}/notes.txt`), 'mine')
      assert.strictEqual((yield* fs.readDirectory(plan.work)).length, 2)
    }),
  )

  it.effect('covers the whole sky with 192 shards and no absent block', () =>
    Effect.gen(function* () {
      const { archive } = yield* makeBench(healthy)
      const folder = yield* scratch
      const everything = Array.from({ length: 12_288 }, (_, tile) => Tile(tile))
      const summary = yield* buildCatalogue({ ...planIn(folder), tiles: everything }).pipe(Effect.provide(archive))
      assert.deepStrictEqual(summary, { name, stars: 11, tiles: 12_288, shards: 192, bytes: summary.bytes })
      const fs = yield* FileSystem.FileSystem
      const index = readIndexEntries(yield* fs.readFile(`${folder}/catalogue/index.bin`))
      assert.isFalse(index.counts.includes(NOT_IN_CATALOGUE))
    }),
  )

  it.effect('resumes with finished parts, and fetches a damaged or outdated part again', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const plan = { ...planIn(yield* scratch), concurrency: 1 }
      const [first, second] = syntheticFiles
      const broken = yield* makeBench(asked => (asked === second!.name ? { status: 404, bytes: new Uint8Array() } : healthy(asked)))
      const stopped = yield* Effect.flip(buildCatalogue(plan).pipe(Effect.provide(broken.archive)))
      assert.strictEqual(stopped._tag, 'ArchiveUnreachable')
      assert.isFalse(yield* fs.exists(plan.out))
      assert.strictEqual(namesOf(yield* Ref.get(broken.requests)).filter(asked => asked === second!.name).length, 1)
      assert.deepStrictEqual(yield* fs.readDirectory(plan.work), ['XpSampledMeanSpectrum_000000-034600.part'])

      const partPath = `${plan.work}/XpSampledMeanSpectrum_000000-034600.part`
      const part = yield* fs.readFile(partPath)
      yield* fs.writeFile(`${plan.work}/XpSampledMeanSpectrum_034601-035200.part.unfinished`, new Uint8Array(10))
      const resumed = yield* makeBench(healthy)
      yield* buildCatalogue(plan).pipe(Effect.provide(resumed.archive))
      assert.deepStrictEqual(namesOf(yield* Ref.get(resumed.requests)), [second!.name, '_MD5SUM.txt'])

      yield* fs.writeFile(partPath, part.with(part.length - 1, part.at(-1)! ^ 1))
      const repaired = yield* makeBench(healthy)
      const again = { ...plan, out: `${plan.out}-again` }
      yield* buildCatalogue(again).pipe(Effect.provide(repaired.archive))
      assert.isTrue(namesOf(yield* Ref.get(repaired.requests)).includes(first!.name))
      assert.deepStrictEqual(yield* fs.readFile(`${again.out}/manifest.json`), yield* fs.readFile(`${plan.out}/manifest.json`))

      yield* fs.writeFile(partPath, part)
      const renewedFile = fileOf('000000-034600', csvOf([starAt(34_560, 1, 11)]))
      const renewed = yield* makeBench(serve([renewedFile, ...syntheticFiles.slice(1)]))
      const summary = yield* buildCatalogue({ ...plan, out: `${plan.out}-renewed` }).pipe(Effect.provide(renewed.archive))
      assert.isTrue(namesOf(yield* Ref.get(renewed.requests)).includes(first!.name))
      assert.strictEqual(summary.stars, 5)
    }),
  )

  it.effect('tries a damaged download three times', () =>
    Effect.gen(function* () {
      const [first] = syntheticFiles
      const cut = { status: 200, bytes: first!.bytes.slice(0, -20) }
      const plan = planIn(yield* scratch)
      const unlucky = yield* makeBench((asked, earlier) => (asked === first!.name && earlier < 2 ? cut : healthy(asked)))
      yield* buildCatalogue(plan).pipe(Effect.provide(unlucky.archive))

      const hopeless = yield* makeBench(asked => (asked === first!.name ? { status: 200, bytes: syntheticFiles[2]!.bytes } : healthy(asked)))
      const error = yield* Effect.flip(buildCatalogue({ ...plan, out: `${plan.out}-again` }).pipe(Effect.provide(hopeless.archive)))
      assert.strictEqual(error._tag, 'DamagedDownload')
      assert.strictEqual(namesOf(yield* Ref.get(hopeless.requests)).filter(asked => asked === first!.name).length, 3)
    }),
  )

  it.effect('stops at once when a sound file breaks a rule, and never touches a finished catalogue', () =>
    Effect.gen(function* () {
      const plan = planIn(yield* scratch)
      const outside = fileOf('000000-034600', csvOf([starAt(34_601, 1, 11)]))
      const strange = yield* makeBench(serve([outside, ...syntheticFiles.slice(1)]))
      const error = yield* Effect.flip(buildCatalogue(plan).pipe(Effect.provide(strange.archive)))
      assert.strictEqual(error._tag, 'SourceFault')
      assert.strictEqual(namesOf(yield* Ref.get(strange.requests)).filter(asked => asked === outside.name).length, 1)

      const { archive, requests } = yield* makeBench(healthy)
      yield* buildCatalogue(plan).pipe(Effect.provide(archive))
      yield* Ref.set(requests, [])
      const refused = yield* Effect.flip(buildCatalogue(plan).pipe(Effect.provide(archive)))
      assert.strictEqual(refused._tag, 'CatalogueExists')
      assert.deepStrictEqual(yield* Ref.get(requests), [])
    }),
  )

  it.effect('finds one changed byte in every part of every file, a cut file and a stray file', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem
      const plan = planIn(yield* scratch)
      const { archive } = yield* makeBench(healthy)
      yield* buildCatalogue(plan).pipe(Effect.provide(archive))
      const refusal = Effect.flip(verifyCatalogue(plan.out)).pipe(
        Effect.map(error => (error._tag === 'CatalogueDamaged' ? error.file : error._tag)),
      )

      const spots: ReadonlyArray<readonly [string, ReadonlyArray<number>]> = [
        ['LICENSE.txt', [0]],
        ['index.bin', [0, 8, 24, 63, 64, 64 + 12 * 539 * 3, 442_463]],
        ['shards/008.xp', [0, 48, 56, 96, 900, 1023, 1024, 1024 + 16, 1024 + 20, 1024 + 195]],
      ]
      for (const [file, places] of spots) {
        const path = `${plan.out}/${file}`
        const bytes = yield* fs.readFile(path)
        for (const at of places) {
          yield* fs.writeFile(path, bytes.with(at, bytes[at]! ^ 1))
          assert.strictEqual(yield* refusal, file, `${file} byte ${at}`)
        }
        yield* fs.writeFile(path, bytes.slice(0, -1))
        assert.strictEqual(yield* refusal, file)
        yield* fs.writeFile(path, bytes)
      }

      yield* fs.writeFileString(`${plan.out}/stray.txt`, 'hello')
      assert.strictEqual(yield* refusal, 'stray.txt')
      yield* fs.remove(`${plan.out}/stray.txt`)
      yield* verifyCatalogue(plan.out)
    }),
  )

  it.effect('gives up on a server that falls silent', () =>
    Effect.gen(function* () {
      const silent = EsaArchive.layer.pipe(
        Layer.provide([Layer.succeed(HttpClient.HttpClient, HttpClient.make(() => Effect.never)), ArchiveSettings.layer]),
      )
      const listing = yield* EsaArchive.pipe(
        Effect.flatMap(archive => archive.listing),
        Effect.provide(silent),
        Effect.flip,
        Effect.forkChild,
      )
      yield* TestClock.adjust('60 seconds')
      assert.strictEqual((yield* Fiber.join(listing))._tag, 'ArchiveUnreachable')
    }),
  )
})
