// Routes and pages call model modules; only model modules know storage keys
// (docs/features/model-modules.md). The checks:
// 1. no file under src/app imports the storage module or spells out a key;
// 2. across the app's lib and every package, each kind of key (courses/…,
//    trials/{id}/entries/…, users/{id}/contact.json, …) is spelled in one
//    file only: the module that owns it. So no module reaches into another's
//    data, and changing how one kind is stored means changing one file;
// 3. account erasure calls every module that keeps data under users/{id}/,
//    so a new kind of per-user data can't be forgotten by it.

import fs from 'fs'
import path from 'path'
import { describe, it, expect } from 'vitest'

const STORAGE_IMPORT = /from\s+['"](@\/lib\/storage|@paddlesnitch\/core\/storage|(\.{1,2}\/)+(lib\/)?storage)['"]/
// The top-level folders of the data bucket.
const FOLDERS = 'courses|trials|users|groups|analysis|devices|device-tokens|device-keys|device-claims|device-claim-codes|firmware|exports|usernames|strava-athletes|pending-invitations|buddies|games|jobs|entry-ids|auth|derived|beta-signups|plans|portages|rate|buddy-invites|buddy-requests|buddy-requests-out|feedback-contacts|firmware-events|jobs-failed|jobs-state|waterways'
const STORAGE_KEY = new RegExp(`[\`'"](${FOLDERS})/`)

function touchesStorage(source: string): boolean {
  return STORAGE_IMPORT.test(source) || STORAGE_KEY.test(source)
}

const APP = path.join(__dirname, '../app')
const SRC = path.join(__dirname, '..')
const PACKAGES = path.join(__dirname, '../../../../packages')

// Every key literal in a source file: a quote or backtick, then a known top-level folder.
const KEY_LITERAL = new RegExp(`[\`'"]((?:${FOLDERS})/[^\`'"\\s]*)`, 'g')

/**
 * Which kind of data a key belongs to. Most top-level folders are one kind.
 * users/{id}/ and trials/{id}/ hold several, told apart by the next name
 * (users/{id}/contact.json, trials/{id}/entries/…); auth/ and waterways/ by
 * the name after them.
 */
function keyKind(literal: string): string {
  const seg = literal.replace(/\$\{[^}]*\}/g, 'X').split('/')
  if (seg[0] === 'users' || seg[0] === 'trials') {
    if (seg.length < 3 || seg[2] === '') return seg.length > 2 ? `${seg[0]}/X/` : `${seg[0]}/`
    return `${seg[0]}/X/${seg[2].replace(/\.json$/, '')}`
  }
  if (seg[0] === 'auth' || seg[0] === 'waterways') return `${seg[0]}/${seg[1].replace(/\.json(\.gz)?$/, '')}`
  return seg[0]
}

/** Every kind of key, and the files (repo-relative) that spell it. storage.ts is the store itself. */
function keyOwners(): Map<string, Set<string>> {
  const files = [...sourceFiles(SRC), ...fs.readdirSync(PACKAGES).flatMap(p => {
    const src = path.join(PACKAGES, p, 'src')
    return fs.existsSync(src) ? sourceFiles(src) : []
  })].filter(f => !f.endsWith(path.join('core', 'src', 'storage.ts')))
  const owners = new Map<string, Set<string>>()
  for (const f of files) {
    for (const m of fs.readFileSync(f, 'utf8').matchAll(KEY_LITERAL)) {
      const kind = keyKind(m[1])
      if (!owners.has(kind)) owners.set(kind, new Set())
      owners.get(kind)!.add(path.relative(path.join(PACKAGES, '..'), f).split(path.sep).join('/'))
    }
  }
  return owners
}

/** How other code imports a module file: apps/web/src/lib/x.ts → @/lib/x, packages/p/src/x.ts → @paddlesnitch/p/x. */
function importPath(repoFile: string): string {
  const noExt = repoFile.replace(/\.tsx?$/, '')
  if (noExt.startsWith('apps/web/src/')) return '@/' + noExt.slice('apps/web/src/'.length)
  const m = /^packages\/([^/]+)\/src\/(.+)$/.exec(noExt)
  return m ? `@paddlesnitch/${m[1]}/${m[2]}` : noExt
}

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return e.name === 'tests' || e.name === 'node_modules' ? [] : sourceFiles(p)
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : []
  })
}

describe('model layout', () => {
  it('flags storage imports and storage keys, not URLs or other imports', () => {
    expect(touchesStorage('getJson(`trials/${id}/metadata.json`)')).toBe(true)
    expect(touchesStorage("import { getJson } from '@/lib/storage'")).toBe(true)
    expect(touchesStorage("import { putJson } from '@paddlesnitch/core/storage'")).toBe(true)
    expect(touchesStorage("import { listKeys } from '../../lib/storage'")).toBe(true)
    expect(touchesStorage("router.push('/att/trials/abc')")).toBe(false)
    expect(touchesStorage("import { NextResponse } from 'next/server'")).toBe(false)
    expect(touchesStorage("import { getLeaderboard } from '@/lib/leaderboard'")).toBe(false)
  })

  it('keeps storage out of routes and pages', () => {
    const offenders = sourceFiles(APP)
      .filter(f => touchesStorage(fs.readFileSync(f, 'utf8')))
      .map(f => path.relative(APP, f).split(path.sep).join('/'))
    expect(offenders, 'these files touch storage directly: move the data behind a model module').toEqual([])
  })

  it('names the kind of data a key belongs to', () => {
    expect(keyKind('courses/${id}/metadata.json')).toBe('courses')
    expect(keyKind('trials/${t}/entries/${u}/${e}/result.json')).toBe('trials/X/entries')
    expect(keyKind('trials/${t}/metadata.json')).toBe('trials/X/metadata')
    expect(keyKind('trials/${t}/')).toBe('trials/X/')
    expect(keyKind('trials/')).toBe('trials/')
    expect(keyKind('users/${id}/contact.json')).toBe('users/X/contact')
    expect(keyKind('users/${id}/')).toBe('users/X/')
    expect(keyKind('auth/google-links/${h}.json')).toBe('auth/google-links')
    expect(keyKind('waterways/published/${v}/${n}.json.gz')).toBe('waterways/published')
  })

  it('spells each kind of key in one module only', () => {
    const owners = keyOwners()
    const shared = [...owners].filter(([, fs]) => fs.size > 1).map(([kind, fs]) => `${kind}: ${[...fs].sort().join(', ')}`)
    expect(shared, 'these keys are spelled in more than one file: call the owning module instead').toEqual([])
    // The check must actually see the stores it guards.
    expect([...owners.keys()]).toEqual(expect.arrayContaining(['courses', 'trials/X/entries', 'users/X/contact', 'groups', 'analysis']))
  })

  it('has account erasure call every module that keeps data under users/{id}/', () => {
    const erasure = fs.readFileSync(path.join(SRC, 'lib/account-erasure.ts'), 'utf8')
    const imported = new Set([...erasure.matchAll(/from\s+'([^']+)'/g)].map(m => m[1]))
    const userKinds = [...keyOwners()].filter(([kind]) => kind.startsWith('users/X/'))
    expect(userKinds.length, 'the check must see the per-user stores').toBeGreaterThan(5)
    const missed = userKinds.flatMap(([kind, files]) => [...files]
      .filter(f => !imported.has(importPath(f)))
      .map(f => `${kind} (${f})`))
    expect(missed, 'account-erasure.ts must call these modules\' erase functions').toEqual([])
  })

  it('knows every top-level folder the stores write to', () => {
    // A store under a folder missing from FOLDERS would escape both checks.
    // Any module that imports storage and spells '<folder>/…' must use a known folder.
    const files = [...sourceFiles(SRC), ...fs.readdirSync(PACKAGES).flatMap(p => {
      const src = path.join(PACKAGES, p, 'src')
      return fs.existsSync(src) ? sourceFiles(src) : []
    })].filter(f => !f.endsWith(path.join('core', 'src', 'storage.ts')))
    const known = new Set(FOLDERS.split('|'))
    const unknown = new Set<string>()
    for (const f of files) {
      const src = fs.readFileSync(f, 'utf8')
      if (!STORAGE_IMPORT.test(src)) continue
      for (const m of src.matchAll(/(?:get|put|delete)(?:Json|Object)\(\s*[`'"]([a-z][a-z0-9-]*)\//g)) {
        if (!known.has(m[1])) unknown.add(`${m[1]} (${path.basename(f)})`)
      }
    }
    expect([...unknown], 'add these folders to FOLDERS').toEqual([])
  })
})
