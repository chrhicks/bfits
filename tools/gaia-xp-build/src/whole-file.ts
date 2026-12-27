import { Effect, FileSystem } from 'effect'

export const replaceFile = Effect.fn('replaceFile')(function* (path: string, bytes: Uint8Array) {
  const fs = yield* FileSystem.FileSystem
  const unfinished = `${path}.unfinished`
  yield* Effect.scoped(
    Effect.gen(function* () {
      const file = yield* fs.open(unfinished, { flag: 'w' })
      yield* file.writeAll(bytes)
      yield* file.sync
    }),
  )
  yield* fs.rename(unfinished, path)
})
