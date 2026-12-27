import { Console, Effect, FileSystem, Path } from 'effect'
import { assembleCatalogue } from './assemble.ts'
import { collectParts } from './collect.ts'
import { CatalogueExists } from './errors.ts'
import { EsaArchive } from './esa-archive.ts'
import { filesHolding } from './esa-file.ts'
import type { CatalogueName } from './format.ts'
import type { Tile } from './healpix.ts'
import { verifyCatalogue } from './verify.ts'

export interface BuildPlan {
  readonly out: string
  readonly work: string
  readonly name: CatalogueName
  readonly tiles: ReadonlyArray<Tile>
  readonly concurrency: number
}

const syncFolder = Effect.fnUntraced(function* (folder: string) {
  const fs = yield* FileSystem.FileSystem
  const handle = yield* fs.open(folder)
  yield* handle.sync
}, Effect.scoped)

export const buildCatalogue = Effect.fn('buildCatalogue')(function* (plan: BuildPlan) {
  const fs = yield* FileSystem.FileSystem
  const path = yield* Path.Path
  const archive = yield* EsaArchive
  const out = path.resolve(plan.out)
  if ((yield* fs.exists(out)) && (yield* fs.readDirectory(out)).length > 0) return yield* new CatalogueExists({ path: out })

  yield* fs.makeDirectory(plan.work, { recursive: true })
  yield* fs.makeDirectory(path.dirname(out), { recursive: true })
  const listed = yield* archive.listing
  const files = filesHolding(listed, plan.tiles)
  yield* Console.log(`${files.length} of ESA's ${listed.length} files hold the ${plan.tiles.length} tiles`)
  const parts = yield* collectParts(plan.work, files, plan.concurrency)

  const summary = yield* Effect.scoped(
    Effect.gen(function* () {
      const staging = yield* fs.makeTempDirectoryScoped({ directory: path.dirname(out), prefix: `${path.basename(out)}.staging-` })
      const unfinished = path.join(staging, 'catalogue')
      yield* assembleCatalogue({ folder: unfinished, work: plan.work, name: plan.name, tiles: plan.tiles, parts })
      const verified = yield* verifyCatalogue(unfinished)
      yield* syncFolder(path.join(unfinished, 'shards'))
      yield* syncFolder(unfinished)
      yield* fs.rename(unfinished, out)
      yield* syncFolder(path.dirname(out))

      return verified
    }),
  )
  yield* Effect.forEach(parts, part => fs.remove(part.path), { discard: true })

  return summary
})
