# Model modules: one owner per kind of data

All platform data is JSON in one S3 bucket. There's no database, and nothing to pay when the site is idle. To keep that choice reversible, each kind of data has one **model module** that owns its storage keys. Routes and pages call the module's functions and never see a key.

```ts
// apps/web/src/lib/leaderboard.ts: the only code that knows where leaderboards live
getLeaderboard(trialId)      // LeaderboardEntry[], [] when there is none
rebuildLeaderboard(trialId)  // recompute from the trial's entries and store
```

## Rules

- **Only model modules import storage** (`@/lib/storage`, `@paddlesnitch/core/storage`) or spell out a key such as `trials/${id}/metadata.json`.
- Functions are named for what they do (`getTrial`, `saveTrial`, `listCourses`) and return typed objects, not raw JSON.
- A module used by more than one app or package lives in `packages/` as a server-only subpath (as `analysis-store` does). Otherwise it stays in `apps/web/src/lib`.
- `apps/web/src/tests/model-layout.test.ts` enforces this. It fails when a file under `src/app` imports storage or contains a key.

## Changing the storage later

A cache, a search index or a database goes **inside the model module**, behind the same functions. For example, `getLeaderboard` could read from a cache first, or `listCourses` from a search index. Routes and pages don't change.

## Known limits (accepted, not fixed)

- `listKeys` reads at most 1,000 keys per call.
- `rebuildLeaderboard` can race: two uploads to one trial at the same time can each rebuild from a slightly different set of entries, and the last write wins. The next upload or rebuild corrects it.

## Progress

Done one kind of data per PR. Since the last one, no route or page touches storage.

- Leaderboards: `apps/web/src/lib/leaderboard.ts` (#1013), then the guard test (#1014).
- Courses: `getCourse`, `saveCourse`, `listCourses` in `apps/web/src/lib/catalogue.ts`, typed over `@paddlesnitch/core/catalogue` (which the analysis package uses too).
- Trials: `getTrial`, `saveTrial`, `listTrials` in the same module. Trial invitations are a field on the trial, so the invitation routes moved with it.
- Entries and failed uploads: `@paddlesnitch/core/entry-store` owns their keys and the permalink index. It hands out records and `EntryRef`s (`{ trialId, userId, entryId }`), never keys. `apps/web/src/lib/entries.ts` adds the entry type on top. The leaderboard rebuild, the course lock, profiles, account export and erasure, and the analysis package all go through it. Whole-trial deletes are `eraseTrials` in the catalogue.
- The rest: the account export link (`prepareExportDownload` in `account-export.ts`), the Connect Google note (`clearLinkNote` in `google-link.ts`), and the local stand-in for S3 downloads (`readDevDownload` in `dev-download.ts`).
