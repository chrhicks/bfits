import { Effect, FileSystem } from 'effect'
import { TilesFault } from './errors.ts'
import { Tile, TILE_COUNT } from './healpix.ts'

const TILE_LIST = /^[\d\s,-]+$/
const TILE_SPAN = /^(\d+)(?:-(\d+))?$/

const parseTiles = Effect.fnUntraced(function* (text: string): Effect.fn.Return<ReadonlyArray<Tile>, TilesFault> {
  const tiles = new Set<number>()
  for (const word of text.split(/[\s,]+/).filter(part => part !== '')) {
    const span = TILE_SPAN.exec(word)
    if (span === null) return yield* new TilesFault({ reason: `"${word}" is not a tile number or a span such as 536-539` })

    const first = Number(span[1])
    const last = Number(span[2] ?? span[1])
    if (last < first || last >= TILE_COUNT) {
      return yield* new TilesFault({ reason: `"${word}" is not within 0 to ${TILE_COUNT - 1}` })
    }
    for (let tile = first; tile <= last; tile += 1) tiles.add(tile)
  }
  if (tiles.size === 0) return yield* new TilesFault({ reason: 'it names no tile' })

  return [...tiles].sort((a, b) => a - b).map(tile => Tile(tile))
})

export const readTiles = Effect.fn('readTiles')(function* (listOrFile: string) {
  if (TILE_LIST.test(listOrFile)) return yield* parseTiles(listOrFile)

  const fs = yield* FileSystem.FileSystem

  return yield* parseTiles(yield* fs.readFileString(listOrFile))
})
