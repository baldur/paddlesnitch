import { describe, expect, it } from 'vitest'
import { missingIds } from './view-batch'

describe('missingIds', () => {
  it('skips views that already have a score, so the next run picks up where the last stopped', () => {
    expect(missingIds(['a', 'b', 'c', 'd'], { a: {}, c: {} }, 1)).toEqual(['b'])
  })
  it('takes every unscored view when there is no limit', () => {
    expect(missingIds(['a', 'b', 'c'], { b: {} })).toEqual(['a', 'c'])
  })
  it('treats a label with no scores yet as all missing', () => {
    expect(missingIds(['a', 'b', 'c'], undefined, 2)).toEqual(['a', 'b'])
  })
  it('returns nothing once every view is scored', () => {
    expect(missingIds(['a'], { a: {} }, 11)).toEqual([])
  })
})
