// Format v1-v3 schema and connection settings, byte for byte from ADR 0003 sections 1 and 2
// (SQL schema unchanged in v2 and v3 per ADR 0004 section 1 and ADR 0006).
import type Database from 'better-sqlite3'

export const FORMAT_VERSION = 3
export const SUPPORTED_VERSION = 3
export const APPLICATION_ID = 0x53544153 // "STAS"
export const MAGIC = 'stash-vault'
export const SQLITE_SIGNATURE = Buffer.from('SQLite format 3\0', 'latin1')
export const MAX_IMPORT_BYTES = 100 * 1024 * 1024

export const VAULT_META_DDL = `CREATE TABLE vault_meta (
  singleton      INTEGER PRIMARY KEY CHECK (singleton = 1),
  magic          TEXT    NOT NULL CHECK (magic = 'stash-vault'),
  format_version INTEGER NOT NULL CHECK (format_version >= 1),
  vault_kind     INTEGER NOT NULL CHECK (vault_kind IN (1, 2)),        -- 1 vault, 2 export
  vault_id       BLOB    NOT NULL CHECK (length(vault_id) = 16),
  kdf_alg        INTEGER NOT NULL CHECK (kdf_alg = 1),                 -- 1 = Argon2id v1.3
  kdf_m_kib      INTEGER NOT NULL CHECK (kdf_m_kib BETWEEN 65536 AND 262144),
  kdf_t          INTEGER NOT NULL CHECK (kdf_t BETWEEN 3 AND 10),
  kdf_p          INTEGER NOT NULL CHECK (kdf_p = 4),
  kdf_salt       BLOB    NOT NULL CHECK (length(kdf_salt) = 32),
  dek_wrap       BLOB    NOT NULL CHECK (length(dek_wrap) = 60),       -- nonce 12 || ct 32 || tag 16
  recovery_pk    BLOB CHECK (recovery_pk  IS NULL OR length(recovery_pk)  = 32),
  recovery_enc   BLOB CHECK (recovery_enc IS NULL OR length(recovery_enc) = 32),
  recovery_ct    BLOB CHECK (recovery_ct  IS NULL OR length(recovery_ct)  = 48),
  seal_count     INTEGER NOT NULL DEFAULT 0 CHECK (seal_count >= 0),
  header_mac     BLOB    NOT NULL CHECK (length(header_mac) = 32),     -- HMAC-SHA256, section 4
  CHECK ((recovery_pk IS NULL) = (recovery_enc IS NULL) AND (recovery_enc IS NULL) = (recovery_ct IS NULL)),
  CHECK (vault_kind = 1 OR recovery_pk IS NULL)
) STRICT`

export const ITEMS_DDL = `CREATE TABLE items (
  id     BLOB PRIMARY KEY CHECK (length(id) = 16),                     -- UUIDv4 bytes, never reused
  meta   BLOB NOT NULL CHECK (length(meta)   >= 92),                   -- nonce 12 || ct (>= 64) || tag 16
  secret BLOB NOT NULL CHECK (length(secret) >= 92)
) STRICT, WITHOUT ROWID`

export interface SchemaRow {
  type: string
  name: string
  tbl_name: string
  sql: string | null
}

/** `SELECT type, name, tbl_name, sql FROM sqlite_schema ORDER BY name` for user_version 1. */
export const EXPECTED_SCHEMA_V1: SchemaRow[] = [
  { type: 'table', name: 'items', tbl_name: 'items', sql: ITEMS_DDL },
  { type: 'table', name: 'vault_meta', tbl_name: 'vault_meta', sql: VAULT_META_DDL },
]

export const EXPECTED_SCHEMA: Record<number, SchemaRow[]> = {
  1: EXPECTED_SCHEMA_V1,
  2: EXPECTED_SCHEMA_V1,
  3: EXPECTED_SCHEMA_V1,
}

/** ADR 0003 section 1 pragmas. trusted_schema is always the first statement on a connection. */
export function applyPragmas(db: Database.Database): void {
  db.pragma('trusted_schema = OFF')
  if (!db.readonly) db.pragma('journal_mode = DELETE')
  db.pragma('synchronous = FULL')
  db.pragma('secure_delete = ON')
  db.pragma('cell_size_check = ON')
  db.pragma('temp_store = MEMORY')
  db.pragma('foreign_keys = ON')
}
