# Model modules: one owner per kind of data

All platform data is JSON in one S3 bucket. There's no database, and nothing to pay when the site is idle. To keep that choice reversible, each kind of data has one **model module** that owns its storage keys. Routes and pages call the module's functions and never see a key.

```ts
// apps/web/src/lib/leaderboard.ts: the only code that knows where leaderboards live
getLeaderboard(trialId)      // LeaderboardEntry[], [] when there is none
rebuildLeaderboard(trialId)  // recompute from the trial's entries and store
```

## Rules

- **Only model modules import storage** (`@/lib/storage`, `@paddlesnitch/core/storage`) or spell out a key such as `trials/${id}/metadata.json`.
- Functions are named for what they do (`getTrial`, `saveTrial`, `listCourses`) and return typed objects, not raw JSON. The record types come from the data model ([`data-model.md`](data-model.md)).
- Tests of what a module does go through its functions; only tests about storage itself (erasure completeness, migrations, old shapes, layout) read keys.
- Callers ask for what they mean, not for everything and a filter: `listCourseTrials(courseId)`, `listOpenTrials()`, `listTrialsCreatedBy(userId)`, `getUserDeviceSession(userId, sessionId)`. A later index then changes one function, not every caller. Permission filters (`canViewTrial`, `isListedForViewer`) stay with the callers.
- A module used by more than one app or package lives in `packages/` as a server-only subpath (as `analysis-store` does). Otherwise it stays in `apps/web/src/lib`.
- `apps/web/src/tests/model-layout.test.ts` enforces this in three ways:
  - A file under `src/app` that imports storage or contains a key fails the test.
  - Across `apps/web/src` and every package, each kind of key may be spelled in one file only: its owner. A kind is a top-level folder (`courses/`, `groups/`, …), or one name inside a shared folder: `users/{id}/contact.json`, `trials/{id}/entries/`, `auth/google-links/`, `waterways/published/`. So account export and erasure call `getUserContact`, `eraseProfile`, `eraseExports` and so on, instead of reading other modules' files. A store under a folder the test doesn't know also fails it.
  - Account erasure must import every module that spells a `users/{id}/…` key, so each one erases its own per-user data. Erasure itself touches no storage; a backstop (`eraseUserFolderLeftovers` in core `user-folder`) then deletes anything still in `users/{id}/`, such as a kind of data the code no longer names.

## Changing the storage later

A cache, a search index or a database goes **inside the model module**, behind the same functions. For example, `getLeaderboard` could read from a cache first, or `listCourses` from a search index. Routes and pages don't change.

## Known limits (accepted, not fixed)

(Listings are not one of them: `listKeys` and `listPrefixes` follow S3's pages past 1,000 keys, since #303, tested in `storage-s3.test.ts`.)

- `rebuildLeaderboard` can race: two uploads to one trial at the same time can each rebuild from a slightly different set of entries, and the last write wins. The next upload or rebuild corrects it.

## Progress

Done one kind of data per PR. Since the last one, no route or page touches storage.

- Leaderboards: `apps/web/src/lib/leaderboard.ts` (#1013), then the guard test (#1014).
- Courses: `getCourse`, `saveCourse`, `listCourses` in `apps/web/src/lib/catalogue.ts`, typed over `@paddlesnitch/core/catalogue` (which the analysis package uses too).
- Trials: `getTrial`, `saveTrial`, `listTrials` in the same module. Trial invitations are a field on the trial, so the invitation routes moved with it.
- Entries and failed uploads: `@paddlesnitch/core/entry-store` owns their keys and the permalink index. It hands out records and `EntryRef`s (`{ trialId, userId, entryId }`), never keys. `apps/web/src/lib/entries.ts` adds the entry type on top. The leaderboard rebuild, the course lock, profiles, account export and erasure, and the analysis package all go through it. Whole-trial deletes are `eraseTrials` in the catalogue.
- One owner per kind (the guard's second check): export and erasure now go through `contact.ts`, `tos.ts`, `email-proven.ts`, `profile.ts` (`getProfileRecord`, `eraseProfile`), `account-export.ts` (`eraseExports`), core `games.ts` (`getGameKit`) and the new `strava-legacy.ts`, which owns what's left of Strava.
- Erasure through the owners (December 2026): every module with data under `users/{id}/` has its own erase function (`eraseContact`, `eraseEmailProof`, `eraseTosConsent`, `eraseLinkSessions`, `eraseSavedSections`, `eraseGameKit`, `erasePlans`, `eraseProfile`, `eraseLegacyStrava`; buddies, devices, groups and portages delete their own `users/{id}/` files too). Erasure calls them in parallel instead of deleting the folder itself.
- The rest: the account export link (`prepareExportDownload` in `account-export.ts`), the Connect Google note (`clearLinkNote` in `google-link.ts`), and the local stand-in for S3 downloads (`readDevDownload` in `dev-download.ts`).
- Intent-shaped lookups (December 2026): `listCourseTrials`, `listOpenTrials`, `listTrialsCreatedBy`, `listCoursesCreatedBy` in core `catalogue`, and `getUserDeviceSession` in core `devices` (reads one recording, not all of them). Pages, the trials API, account export and erasure, and the course lock call these instead of filtering `listTrials()`.
