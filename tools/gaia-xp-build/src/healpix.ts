import { Brand } from 'effect'

export type Cell = number & Brand.Brand<'Cell'>
export type Tile = number & Brand.Brand<'Tile'>
export type Shard = number & Brand.Brand<'Shard'>

export const Cell = Brand.nominal<Cell>()
export const Tile = Brand.nominal<Tile>()
export const Shard = Brand.nominal<Shard>()

export const CELL_COUNT = 786_432
export const TILE_COUNT = 12_288
export const SHARD_COUNT = 192
export const TILES_PER_SHARD = 64
export const SHARD_LEVEL = 2
export const TILE_LEVEL = 5

const CELLS_PER_TILE = 64
const CELL_SHIFT = 43n
const TILE_SHIFT = 49n

export const cellOfStar = (sourceId: bigint): Cell => Cell(Number(sourceId >> CELL_SHIFT))
export const tileOfStar = (sourceId: bigint): Tile => Tile(Number(sourceId >> TILE_SHIFT))
export const firstCellOf = (tile: Tile): Cell => Cell(tile * CELLS_PER_TILE)
export const lastCellOf = (tile: Tile): Cell => Cell(tile * CELLS_PER_TILE + CELLS_PER_TILE - 1)
export const shardOf = (tile: Tile): Shard => Shard(Math.floor(tile / TILES_PER_SHARD))

export const tilesOf = (shard: Shard): ReadonlyArray<Tile> =>
  Array.from({ length: TILES_PER_SHARD }, (_, index) => Tile(shard * TILES_PER_SHARD + index))

export const everyTile = (): ReadonlyArray<Tile> => Array.from({ length: TILE_COUNT }, (_, index) => Tile(index))

export const shardsOf = (tiles: ReadonlyArray<Tile>): ReadonlyArray<Shard> => [...new Set(tiles.map(shardOf))].sort((a, b) => a - b)
