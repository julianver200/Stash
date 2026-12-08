import Database from 'better-sqlite3'
import { describe, expect, it } from 'vitest'

describe('native modules under Node', () => {
  it('better-sqlite3 opens an in-memory database', () => {
    const db = new Database(':memory:')
    expect(db.prepare('select 1 as one').get()).toEqual({ one: 1 })
    db.close()
  })
})
