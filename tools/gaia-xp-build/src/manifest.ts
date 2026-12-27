import { Schema } from 'effect'
import { CatalogueName, FORMAT_VERSION, GAIA_RELEASE } from './format.ts'
import { FIRST_WAVELENGTH, POINT_COUNT, POINT_STEP } from './spectrum.ts'

const Count = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))

const ManifestFile = Schema.Struct({
  name: Schema.String.check(Schema.isPattern(/^(index\.bin|LICENSE\.txt|shards\/\d{3}\.xp)$/)),
  bytes: Count,
  sha256: Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/)),
})
export type ManifestFile = typeof ManifestFile.Type

export const Manifest = Schema.Struct({
  format: Schema.Literal('bfits-xp'),
  version: Schema.Literal(FORMAT_VERSION),
  name: CatalogueName,
  gaiaRelease: Schema.Literal(GAIA_RELEASE),
  licence: Schema.Struct({ name: Schema.String, url: Schema.String }),
  credit: Schema.String,
  citations: Schema.Array(Schema.String),
  changes: Schema.String,
  wavelengths: Schema.Struct({
    unit: Schema.Literal('nm'),
    first: Schema.Literal(FIRST_WAVELENGTH),
    step: Schema.Literal(POINT_STEP),
    points: Schema.Literal(POINT_COUNT),
    encoding: Schema.Literal('square-root'),
  }),
  bandEdges: Schema.Array(Schema.Finite),
  coverage: Schema.Union([
    Schema.Struct({ kind: Schema.Literal('all-sky') }),
    Schema.Struct({ kind: Schema.Literal('regional'), tiles: Schema.Array(Schema.Int) }),
  ]),
  stars: Count,
  starsWithoutLight: Count,
  starsAtBandLimit: Count,
  builder: Schema.String,
  esaFiles: Count,
  files: Schema.Array(ManifestFile),
})
export type Manifest = typeof Manifest.Type

export const encodeManifest = (manifest: Manifest): string => `${JSON.stringify(manifest, null, 2)}\n`

export const decodeManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(Manifest))
