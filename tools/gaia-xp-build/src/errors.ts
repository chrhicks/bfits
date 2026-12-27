import { Schema } from 'effect'

export class ArchiveUnreachable extends Schema.TaggedError<ArchiveUnreachable>()('ArchiveUnreachable', {
  file: Schema.String,
  reason: Schema.String,
  isWorthRetrying: Schema.Boolean,
}) {
  override get message() {
    return `ESA's archive did not deliver ${this.file}: ${this.reason}. Finished parts are kept, so run the same command again`
  }
}

export class ListingFault extends Schema.TaggedError<ListingFault>()('ListingFault', {
  reason: Schema.String,
}) {
  override get message() {
    return `ESA's list of files cannot be used: ${this.reason}`
  }
}

export class DamagedDownload extends Schema.TaggedError<DamagedDownload>()('DamagedDownload', {
  file: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return `${this.file} arrived damaged: ${this.reason}`
  }
}

export class SourceFault extends Schema.TaggedError<SourceFault>()('SourceFault', {
  file: Schema.String,
  line: Schema.Int,
  reason: Schema.String,
}) {
  override get message() {
    return `${this.file} line ${this.line}: ${this.reason}. The checksum is right, so ESA's file differs from what this builder expects`
  }
}

export class PartDamaged extends Schema.TaggedError<PartDamaged>()('PartDamaged', {
  path: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return `${this.path} is damaged: ${this.reason}. Delete it and run the same command again`
  }
}

export class CatalogueDamaged extends Schema.TaggedError<CatalogueDamaged>()('CatalogueDamaged', {
  file: Schema.String,
  reason: Schema.String,
}) {
  override get message() {
    return `${this.file} is damaged: ${this.reason}`
  }
}

export class CatalogueExists extends Schema.TaggedError<CatalogueExists>()('CatalogueExists', {
  path: Schema.String,
}) {
  override get message() {
    return `${this.path} already holds files. A finished catalogue never changes, so choose another folder`
  }
}

export class TilesFault extends Schema.TaggedError<TilesFault>()('TilesFault', {
  reason: Schema.String,
}) {
  override get message() {
    return `--tiles cannot be used: ${this.reason}`
  }
}

export class MissingWorkFolder extends Schema.TaggedError<MissingWorkFolder>()('MissingWorkFolder', {}) {
  override get message() {
    return '--work is needed to build a catalogue. Only --verify-only works without it'
  }
}
