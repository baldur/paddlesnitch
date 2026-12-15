# Data model

✅ 2026-12 (the time-trial records, then paddles, recordings, saved sections and saved plans, then portages). One definition of each kind of record the platform keeps, shared by the server, the website and the phone apps.

## Why

The same records were described several times: the app's types, partial copies in the analysis package, and nothing the phones could use. The phones are starting to keep data locally and will want to work on it offline. If their local storage mirrors the server's records (same names, keys and links between them), syncing and offline work stay simple, and all three agree on what a record is.

## Where it lives

- `packages/core/src/model.ts` (`@paddlesnitch/core/model`, pure): a zod schema per record and per shared part, and `modelEntities`, which says how the records relate. It owns the registry and the helpers (`named`, `timestamp`, `day`, the `Entity` type).
- A package whose records core can't import keeps its own `src/model.ts`: `@paddlesnitch/analysis/model` (Paddle, SavedSection, and the analysis parts) and `@paddlesnitch/waterways/model` (SavedPlan, Portage). They register their schemas in core's registry and export their entities (`analysisModelEntities`, `waterwaysModelEntities`). `allModelEntities` in `apps/web/src/lib/mobile-contract.ts` joins them, so there is still one `model.json`. A new package with records does the same and is added there.
- The packages' own types are aliases too: `AnalysisSession`, `AnalysisSource`, `AnalysisResult` and its parts, `SavedSection`, `PlanInput`, `PlanShape`, `SavedPlan`, `PortageContribution` and its parts, and `DeviceSessionMeta` (= `Recording`). They import the model as types only, so a client bundle never loads zod. Types that live in a package without zod (`NoPaddleReason` in timing, `GnssPlacement`) are checked equal instead (`_ModelChecks`, `_AnalysisModelChecks`).
- The server's types come from it. `CourseMetadata`, `TrialMetadata`, `LeaderboardEntry`, `GroupMetadata` (in `apps/web/src/lib/types.ts`) and `StoredEntry` (in `lib/entries.ts`) are now aliases of `Course`, `Trial`, `LeaderboardRow`, `Group` and `Entry`. The catalogue and the entry store return these types instead of taking a type argument. Type checks at the bottom of `model.ts` keep the schemas equal to the timing and boat-class types.
- `pnpm mobile:contract` writes `mobile/contract/model/`: a JSON Schema per record and part, and `model.json`. The apps generate their local types from these, as they already do for `api/`.

## model.json

For each entity:

| Field | Meaning |
|---|---|
| `schema` | Its JSON Schema file |
| `key` | The fields that identify one record |
| `scope` | Key fields that come from where the record lives, not from the record itself. An `Entry` doesn't store its `trialId`; it lives under a trial |
| `refs` | Fields that name another entity's record, or a `User` |
| `restricted` | Fields only some people see: `owner`, `organisers` or `admins`. Everyone else gets the record without them, so an app must treat them as optional |
| `derivedFrom` | Worked out from other records and never written directly. `LeaderboardRow` is rebuilt from a trial's entries |
| `lookups` | Fields records are commonly found by, besides the key: worth an index in local storage |

Entities so far: `Course`, `Trial`, `Entry`, `LeaderboardRow`, `Group`, `JoinRequest`, `GroupInvitation`, `ProfileSettings`, `TosConsent`, `Recording`, `Paddle`, `SavedSection`, `SavedPlan`, `Portage`.

A `Paddle` seen by anyone but its owner (a buddy, a share link) is `othersView` in the paddles router: the restricted fields left out, `source` cut to `type` and `phone`, and `result.insight` replaced by the plain summary, because the AI one is written from private notes. `source.phone` is added by the server on the way out and never stored. A shared `SavedPlan` shows everything, notes included, so it has no restricted fields.

A `Portage` seen by anyone but its author is `PublicPortage`: no `userId`, `status`, `verdict` or `reviewRef`. Its author's own copy has `status` and `verdict` (why a note is held) but never `reviewRef`, the name of its review issue, which only the server keeps. Flags and review marks are moderation records the server keeps for itself, so they aren't in the model.

## Rules

- Change a record's shape in `model.ts` only, then run `pnpm mobile:contract`. `pnpm test` fails while the committed files differ.
- Fields are only ever added. The apps ignore fields they don't know and never fail on an unknown enum value (the same rules as `api/`).
- Not validated at runtime: stored records go back years and some lack fields. `src/tests/data-model.test.ts` creates a group, course, trial and entry through the real routes, and a paddle (through the pipeline, then a note, boat and share), a recording, a saved section, a shared plan with notes, and a portage live and held through their stores (plus the checked-in surveys), and checks that each record fits its schema. It also checks that `model.json` names only real fields and entities.
- The model describes records, not storage. Keys in S3 stay the model modules' business ([`model-modules.md`](model-modules.md)).
