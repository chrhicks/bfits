import { Result, Schema } from 'effect'
import { ListingFault } from './errors.ts'
import { Cell, CELL_COUNT, firstCellOf, lastCellOf, type Tile } from './healpix.ts'

const Md5 = Schema.String.check(Schema.isPattern(/^[0-9a-f]{32}$/)).pipe(Schema.brand('Md5'))
export type Md5 = typeof Md5.Type

const ListingRow = Schema.TemplateLiteralParser([
  Md5,
  '  XpSampledMeanSpectrum_',
  Schema.String.check(Schema.isPattern(/^\d{6}$/)),
  '-',
  Schema.String.check(Schema.isPattern(/^\d{6}$/)),
  '.csv.gz',
])

export interface EsaFile {
  readonly stem: string
  readonly md5: Md5
  readonly firstCell: Cell
  readonly lastCell: Cell
}

export const fileNameOf = (file: EsaFile): string => `${file.stem}.csv.gz`

const readRow = Schema.decodeUnknownResult(ListingRow)

export const readListing = (text: string): Result.Result<ReadonlyArray<EsaFile>, ListingFault> => {
  const files: Array<EsaFile> = []
  let nextCell = 0
  for (const line of text.split('\n').filter(row => row !== '')) {
    const row = readRow(line)
    if (Result.isFailure(row)) return Result.fail(new ListingFault({ reason: `it has an unexpected line, "${line.slice(0, 100)}"` }))

    const [md5, , first, , last] = row.success
    const firstCell = Cell(Number(first))
    const lastCell = Cell(Number(last))
    if (firstCell !== nextCell || lastCell < firstCell) {
      return Result.fail(new ListingFault({ reason: `cell ${nextCell} should start the file that starts at cell ${firstCell}` }))
    }

    files.push({ stem: `XpSampledMeanSpectrum_${first}-${last}`, md5, firstCell, lastCell })
    nextCell = lastCell + 1
  }

  return nextCell === CELL_COUNT
    ? Result.succeed(files)
    : Result.fail(new ListingFault({ reason: `it ends before cell ${nextCell} of ${CELL_COUNT}` }))
}

export const holds = (file: EsaFile, tile: Tile): boolean => file.firstCell <= lastCellOf(tile) && file.lastCell >= firstCellOf(tile)

export const filesHolding = (files: ReadonlyArray<EsaFile>, tiles: ReadonlyArray<Tile>): ReadonlyArray<EsaFile> =>
  files.filter(file => tiles.some(tile => holds(file, tile)))

