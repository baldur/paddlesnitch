# mobile/contract

What the Android and iPhone apps share with the server and with each other
([`docs/features/mobile-apps.md`](../../docs/features/mobile-apps.md)). It is
language-neutral: each app generates its own Kotlin or Swift from these files,
and neither app's source is ever the reference.

| Folder | What | Made by |
|---|---|---|
| `api/` | JSON Schema (draft-07) for every procedure the apps call, plus `procedures.json` | `pnpm mobile:contract`, from `packages/api/src/contract.ts` |
| `model/` | The data model: JSON Schema for each kind of record the platform keeps (course, trial, entry, group, paddle, recording, saved section, saved plan, …), plus `model.json` with each one's key, links and restricted fields. Model local storage on these | `pnpm mobile:contract`, from `packages/core/src/model.ts` and the packages' `src/model.ts` ([`data-model.md`](../../docs/features/data-model.md)) |
| `tokens/` | Colours, radii and font families | `pnpm mobile:contract`, from `packages/ui/src/tokens.css` |
| `fixtures/api/` | Golden answers per procedure, which both apps must decode | By hand, from synthetic paddles run through the real analysis; checked against the schemas by `pnpm test` |
| `fixtures/tracker/` | The tracker's Bluetooth protocol: UUIDs, layout, what each item replies, what each write sends, DATA pages, upload receipts, the waits | By hand, from `firmware/include/ble_about.h`, `firmware/src/ble.cpp` and the website's `lib/tracker-ble.ts`; checked against all three by `pnpm test`. See its README |
| `telemetry.md` + `fixtures/telemetry/` | The `x-paddlesnitch-app` header on every request, `app_open`, and crash reports sent on the next start | By hand; replayed against the real endpoint by `pnpm test` |
| `fixtures/` (rest) | Recording CSV | Phase C3 (not yet). The CSV and motion sidecar the phones write are pinned byte for byte by `recorder-core/fixtures/` (motion-core; format in its README) |

**Don't edit `api/`, `model/` or `tokens/` by hand.** Change the source, run
`pnpm mobile:contract`, commit the result. `pnpm test` fails while they differ.

## api/

- One `<Type>.schema.json` per named type. Types refer to each other by file
  name (`"$ref": "BoatClass.schema.json"`).
- `procedures.json` maps each tRPC path to `{ kind, auth, input, output }`:
  `kind` is `query` or `mutation`, `auth` is `public` or `user` (needs
  `Authorization: Bearer <Cognito ID token>`), and `input`/`output` name a type
  (`input: null` = takes nothing).
- Timestamps are strings with `"format": "date-time"` (ISO 8601). Whole
  numbers (counts, seat numbers, Strava ids) are `"type": "integer"`; every
  other number is a double.

### Rules both apps follow

1. **Ignore fields you don't know.** Unnamed fields are allowed everywhere; the
   server only ever adds fields.
2. **Never throw on an unknown enum value or union kind.** A newer server may
   add a source type, a boat class, a segment kind or a `NoPaddleReason`. Decode
   it into an `unknown` case and carry on. `fixtures/api/paddles.get.unknown-values.json`
   has one of each (plus an unknown field); both apps' tests must decode it.
3. **Unions of objects are discriminated by `kind`.** Every `oneOf` variant is an
   object with a `kind` string constant, so it maps to a Kotlin sealed type or a
   Swift enum with associated values. `pnpm test` enforces this. Two
   shapes are mapped by hand instead: the `[lat, lng]` tuples (arrays with
   `items: [...]`) and `Seat` (`integer` or `"C"`).

### Calling a procedure

Plain JSON over HTTPS, no batching:

```
query     GET  /api/trpc/paddles.get?input=<url-encoded JSON of the input>
mutation  POST /api/trpc/<path>   body: the input as JSON
answer    200  { "result": { "data": <output> } }
error     4xx/5xx  { "error": { "message": …, "code": …, "data": { "code": "NOT_FOUND" | "UNAUTHORIZED" | … } } }
```

A query with no input omits `?input=`.

## Same outing

One outing recorded twice (a tracker and a phone, say) is one card, and each
other recording links to the comparison, as on the website.

- **Paddles list.** Inside the card, under its own row, one row per entry in
  `sameOuting`: a `border` divider above, "Also recorded by <who>" in `muted`
  at the leading edge, "Compare →" in `primary-text` at the trailing edge. Each
  row is a tap target of its own, separate from the card's tap that opens the
  paddle, full width and at least 44 pt (iOS) or 48 dp (Android) high. It opens
  Compare with the card's paddle as `a` and the entry as `b`.
- **Paddle page.** On your own paddle (when buddies' and shared paddles come
  to the apps, they get no links), call `paddles.sameOuting` with its id. Each
  entry is a link "Also recorded by <who> →" in `primary-text`, body-small
  size, full width and at least 44 pt or 48 dp high. They go after the summary
  (after the note when there's no summary) and before Efforts and rests, and
  open Compare with this paddle as `a`. An empty list shows nothing. So does a
  failed call: the links are extra, never an error on the page.
- **<who>** comes from the entry: `phone: true` is "the phone"; otherwise by
  `sourceType`, `device` "the tracker", `strava` "Strava", `trial`
  "a time trial", and `file` or any other value "a file" (rule 2). The website
  uses the same words (`alsoRecordedBy` in `packages/core/src/paddles.ts`).
- **Screen readers.** Each row or link is one element, a button, read as
  "Compare with the recording from <who>". The arrow is not read.
- **Compare** isn't native yet (both apps' phase P4). Until then, ask web-code
  for `/paddles/compare?a=<a>&b=<b>` (§ Signing in, "Website pages, signed
  in") and open the `url` it answers in the in-app browser: on Android a Custom
  Tab with ephemeral browsing where the browser supports it
  (`CustomTabsClient.isEphemeralBrowsingSupported`), opened through the helper
  that names the browser, so the redirect to `/paddles/…` doesn't come back
  into the app; on iOS `SFSafariViewController`. Never prefetch the `url`. While web-code is asked, the tapped
  row or link shows a small spinner and takes no more taps (each code works
  once). If it fails, show "Couldn't open Compare. Please try again." as a
  snackbar (Android) or a short alert (iOS), and leave the page as it was. The
  website's own header and tab bar show inside the browser; Done or the close
  button brings the person back.
- **The in-app browser's bar** is the app's dark background (`bg`) on both
  phones, for every page the app opens this way (Compare, the guide, Terms,
  Privacy, Report an issue). Android sets it on every Custom Tab through one
  shared builder; Custom Tabs can't tint the controls, so they stay the
  browser's own. iOS sets `preferredBarTintColor` to `bg` and
  `preferredControlTintColor` to `primaryText`.

Tests each app adds: a card with two rows (`paddles.list.with-phone`) where a
row tap asks for Compare and doesn't open the paddle; the paddle page with
`paddles.sameOuting` and with `paddles.sameOuting.none`; and a failed web-code
showing the message. Snapshots at the largest text size.

Fixtures: `paddles.sameOuting` (the answer for `pdl-tracker`: its phone
recording, as on its card in `paddles.list.with-phone`) and
`paddles.sameOuting.none` (`[]`).

## Adding a paddle from a file

`POST /paddles/api/analyse` with `Authorization: Bearer`, as `multipart/form-data`
with one part, `file` (GPX, FIT, TCX, CSV, SpeedCoach CSV, or a zip of one; the
file name's extension picks the parser). In `rest.json` its `input` is `null`
for that reason. The answer is the whole analysis; the apps need only
`Analysed`: the paddle's `id`, and `duplicate: true` when that paddle was
already there (the existing one is returned, nothing is added). 422 is a file
that can't be read, with the reason in `error`.

**Size:** a request can be at most about 4.6 MB (AWS's limit, before our code
runs: the answer is a 413 that is not an `ApiError`). Do what the website does
(`apps/web/src/lib/trace-upload.ts`): gzip a GPX, TCX or CSV file of 1 MB or
more and send it as `<name>.gz` (the server unpacks it; text traces shrink
about ten times), and stop anything still over 4,400,000 bytes on the phone
with the website's words: "That file is too big to upload. Export the activity
as FIT, which is much smaller, or as a Garmin .zip." Treat a 413 the same way.

## Signing in

REST, not tRPC. Send `x-paddlesnitch-app: <platform>/<version>` (e.g.
`android/0.1.0`) on every sign-in call: the answer then carries `idToken` and
`refreshToken` instead of setting cookies. Keep the refresh token in the
platform's secure storage; send the ID token as `Authorization: Bearer` on
every API call.

The types are in `api/` like the rest (`SignIn`, `OtpSession`, `Refreshed`,
`Ok`, `ApiError`; inputs `Login`, `OtpRequest`, `OtpVerify`, `Signup`,
`RefreshToken`, `GoogleAppToken`, `SignInOptions`), and `api/rest.json` maps each `"<METHOD> <path>"` to its
`auth` (`user` = send `Authorization: Bearer`), input, output and the statuses
that answer an `ApiError`. Golden answers:
`fixtures/api/auth.*.json` (sign-up: `auth.signup.json`, `auth.login.needs-code.json`, `auth.too-many-codes.json`). `needsTerms` is missing on sign-up (the account has
just accepted the Terms).

| Call | Body | Answer |
|---|---|---|
| `POST /att/api/auth/login` | `{email, password}` | `{id, email, displayName, needsTerms, idToken, refreshToken}`; 401 wrong password; 403 with `needsCode: true` = right password but the sign-up code was never entered: a new one has gone out, ask for it and POST signup/confirm |
| `POST /att/api/auth/otp-request` | `{email, website: "", elapsedMs}` | `{session}`: emails a 6-digit code (makes the account if new) |
| `POST /att/api/auth/otp-verify` | `{email, session, code}` | as login; 400 with a new `session` if the code was wrong but tries remain |
| `POST /att/api/auth/signup` | `{email, displayName, password, acceptedTosVersion}` | 202 `{needsCode: true, email}`: a 6-digit code has gone to the email, nothing is signed in yet (#702). 409 = a confirmed account has this email; 422 if `acceptedTosVersion` isn't current. Calling it again sends a new code |
| `POST /att/api/auth/signup/confirm` | `{email, code, password, acceptedTosVersion?}` | 201, as login. 500 "Your email is confirmed. Please sign in." = confirmed but the sign-in failed: go back to the Sign in form with that message (sending a new code would now answer 409). 429 never here; signup and login answer 429 with `auth.too-many-codes.json` (show it as an error, don't restart the pause). Send `acceptedTosVersion` when the Terms were just ticked (Create account); leave it out when the code step came from a 403 sign-in, and then follow `needsTerms`. 400 = wrong or expired code (ask again, or send a new code by repeating the sign-up or sign-in) |
| `GET /att/api/auth/options` | | `{google, strava}`: whether to show Google besides email. Ask each time the sign-in screen opens; if the call fails, show email only. `strava` is always false (Strava was removed in 2026-11); kept so older app builds still decode |
| `POST /att/api/auth/google/app-token` | `{code, verifier}` | as login; 401 = the code is spent, expired or not from this verifier: start again |
| `POST /att/api/auth/refresh` | `{refreshToken}` | `{idToken}`; 401 = sign in again |
| `POST /att/api/auth/logout` | `{refreshToken}` | `{ok: true}`; the refresh token stops working |
| `POST /att/api/auth/password-reset/request` | `{email, website: "", elapsedMs}` | `{ok: true}` whether or not the account exists (it never says); if it does, a 6-digit code goes to that email |
| `POST /att/api/auth/password-reset/confirm` | `{email, code, password}` | `{ok: true, signedIn: true, idToken, refreshToken}`: signed in with the new password (then ask `me` for the name). Every other session of the account ends, so other devices' refresh tokens stop working (#702). `signedIn: false` = set, but sign in again. 400 with `error` for a wrong or expired code or a weak password |

**Website pages, signed in.** For a page only the website has (account
details, delete account…), `POST /att/api/auth/web-code {next: "/account#delete"}`
with the Bearer token answers `{url}`; open it in the in-app browser within a
minute. It works once and signs the website in as the app's user. That
sign-in lasts an hour: on Android the browser keeps its cookies after the app
signs out, and the app's sign-out doesn't end it. Never prefetch the `url` (no
`mayLaunchUrl`): fetching it spends the code. `next` must be a page: a server route (`/api/…`, `/att/api/…`) opens the home page instead.

**Google.** Show it only when `options` says `google: true`. Make a PKCE
verifier (32 random bytes, base64url without padding) and its challenge
(`base64url(sha256(verifier))`, 43 characters). Open
`/att/api/auth/google/init?challenge=<challenge>` in the system's in-app
browser (Android Custom Tab, iOS `ASWebAuthenticationSession` with callback
scheme `com.paddlesnitch.app`). It first shows a page with a
"Sign in with Google" button, so a link alone can't finish a sign-in for the app;
the person taps it once. It ends on
`com.paddlesnitch.app:/signin/google?code=<code>` or `?error=<key>`, and you
swap the code and verifier at `google/app-token` (within 5 minutes, once; a
wrong verifier spends it). The app's own scheme, not an app link, so it works
in debug builds; the verifier is what makes a code caught by another app
useless (RFC 8252).
The keys and what to say for them, as on the website:

| `error` | Say |
|---|---|
| `google_account_exists` | You already have an account with this email. Sign in with your email instead. |
| `google_no_email` | Couldn’t sign in with Google, because Google didn’t share a confirmed email address. Please sign up with your email instead. |
| `google_denied` | You cancelled the Google sign-in. |
| `google_failed` | Couldn’t sign in with Google. Please try again. |
| `google_not_configured` | Google sign-in isn’t available right now. |
| `google_linked` | Google is now connected to your account. Sign in with Google again. (Someone who started Connect Google on the website and then signed in with Google: start Google sign-in again, and it opens their account.) |

A Google account has no password here: don't offer "Forgot password" for it.
Ignore a `?code=` or `?error=` on that address when the app didn't start a
Google sign-in.

**Accounts made with Strava.** Sign in with Strava was removed (2026-11).
Accounts made with it have a placeholder email (`placeholderEmail: true` from
`GET /api/account/contact`) and can't sign in again until we move them to a
real email. Do as the website does:
- Sign in tab (not Create account): "Made your account with Strava? Email us
  and we’ll move it to your email.", with "Email us" opening
  `mailto:privacy@paddlesnitch.com`. Not Report an issue: reports are public,
  and people would put their name and email in them.
- Sign out asks first: "You made this account with Strava, so you can’t sign
  back in until we move it to your email." with Email us
  (`mailto:privacy@paddlesnitch.com`), Sign out anyway, and Cancel.
- Delete account, instead of Sign in again: "An account made with Strava can’t
  sign in again here. Email us and we’ll delete it." with Email us:
  `mailto:privacy@paddlesnitch.com` with subject "Delete my account" and the
  Support ID (the account id) in the body.
- If `options` fails, show the email form and "Couldn’t load the other ways to
  sign in." with Try again, so a Strava-made account can still reach the line
  above.

`website` and `elapsedMs` are the anti-bot fields the website's forms send: an
empty honeypot, and the milliseconds since the form appeared. A call that
fills `website` or arrives under 2 s is dropped while looking like a success,
so send the real time. `needsTerms: true` means an older account must accept
the current Terms before going on (the website's flow; the apps open it).
Every error answer has a human-readable `error`.

## Account

The Account screens (phase C5) call the website's `/api/account` routes with
`Authorization: Bearer` and no cookie. JSON in, JSON out; a GET's input goes in
the query string. Every refusal is an `ApiError`, and 401 means the ID token
is missing or expired: refresh it and try once more. Types are in `rest.json`;
golden answers are `fixtures/api/account.*.json`.

| Call | Body | Answer |
|---|---|---|
| `GET /api/account/tos` | | `{currentVersion, accepted, acceptances[]}` |
| `POST /api/account/tos` | `{version}`: `api/constants.json` `tosVersion` | `{acceptances[]}`; 422 if the version isn't current (the app is out of date) |
| `POST /api/account/export` | | `{url}`: a link to the whole file, valid 5 minutes, any size. Fetch it with no token (it carries its own permission) at once and hand it to the save dialog or share sheet. Locally it points at the dev server instead of S3, same shape |
| `GET /api/account` | | `{recentSignIn}`: ask when "Delete account" is tapped. False: show "For your safety, deleting your account needs a recent sign-in. Sign in again and you’ll come straight back here." and a Sign in again button (sign out, then sign in again with the email prefilled; a `placeholderEmail` account can't: see Accounts made with Strava), then come back to delete. True: ask them to type DELETE |
| `DELETE /api/account` | `{refreshToken}` | `{ok: true}`: everything is erased (safe to send again if the answer was lost) and the refresh token stops working. Drop the stored tokens and go to sign-in. 403 `{error, reauth: true}` when there's no real sign-in from the last 10 minutes (it ran out while they typed): go to the Sign in again step above. A silent token refresh doesn't count, and neither does a session a web-code link made |
| `GET /api/account/profile` | | `{public, handle?}` |
| `PATCH /api/account/profile` | `{public}` | as GET |
| `GET /api/account/handle?check=<handle>` | | `{available, slug?}` or `{available: false, reason}`: show `reason` as it is |
| `PUT /api/account/handle` | `{handle}` | as profile; 400 with the reason if it's taken or not allowed |
| `DELETE /api/account/handle` | | as profile, without `handle` |
| `GET /api/account/contact` | | `{contact: {email, addedAt} \| null, placeholderEmail}`: show "Contact email" only when `placeholderEmail` is true (the account was made with Strava, which never shared an email: the contact email is where we move it), as the website does |
| `POST /api/account/contact` | `{email}` | as GET; 400 if it doesn't look like an email |
| `DELETE /api/account/contact` | | `{ok: true}` |
| `GET /api/account/devices` | | `{devices: Tracker[], stableVersion, summaries: TrackerSummary[]}`: each tracker, the version it should run (`targetVersion`; `beta: true` may be ahead of stable), its last report (`health`) and last crash. **Show the cards from `summaries`**: already in order, removed trackers that still have recordings included (`linked: false`), with the counts, `firmwareState`, `quiet` (over 2 days silent) and `crash` (last 7 days) worked out by the server, the same rules the website uses. Don't recompute them |
| `DELETE /api/account/devices` | `{deviceId}` | `{ok: true}`: removed; it stops syncing and can be added again. Its recordings and paddles stay. 404 if it isn't this person's |
| `POST /api/account/devices/phone` | `{installId, model}` | `Phone`: this phone added to the account. See **Phone recording** below |
| `POST /api/account/devices/{deviceId}/sessions?filename=` | the file | `Uploaded`: a phone's recording. See **Phone recording** below |
| `GET /api/account/devices/sessions` | | `{sessions: Recording[]}`: every recording the person's trackers uploaded, newest upload first (an old paddle synced late comes first), including removed trackers'. A recording with usable GPS also becomes a paddle in `paddles.list`; a desk test or one with no fix doesn't. Each also carries the owner's `userId`. `paddleId` on each recording that became a paddle (open it with `paddles.get`); none = too short or no track |
| `GET /api/account/devices/sessions/{sessionId}?deviceId=` | | `RecordingMotion`: a tracker paddle's boat motion. See **Boat motion** below. 404 if it isn't this person's recording |

### Boat motion

The website's `/paddles/[id]/motion`. **Offer it only on your own paddle** (the
route is owner-only; a buddy's paddle has no Motion button, as on the website)
whose `paddles.get` has `source.type === "device"` with `deviceId` and
`deviceSessionId`. Call
`GET /api/account/devices/sessions/<deviceSessionId>?deviceId=<deviceId>`
(URL-encode both). Every number comes from the server; the app draws. With
the `x-paddlesnitch-app` header the answer is only `{attitude, cadence}` (the
website also gets its technical details, with raw GPS rows the apps don't need).
Ignore `cadence` on this screen: the Stroke rate tile uses the paddle's own
`result.avgSR`. It sends an `ETag` (and `Vary: x-paddlesnitch-app`): send it
back as `If-None-Match` and a 304 with no body means "what you have is
current". 401 is handled as on every account route. The back link reads
"← Paddle", as on the website; its Technical details panel is not part of the
app screen. Quote the words exactly as they are here, apostrophes included:
they are the website's.

| State | What to show (the website's words) |
|---|---|
| Paddle not from a tracker | Title "No boat motion for this paddle", body "This paddle didn't come from a paddlesnitch tracker. Boat motion needs one fixed in the boat.", buttons Back to the paddle and About the tracker (`/guide`, through web-code). Don't call the route |
| `paddles.get` fails or finds nothing | Title "We can't find this paddle", button Back to Paddles |
| Loading | "Loading" |
| Call failed (network, 5xx) | "Couldn’t read this recording." with a Try again button under it that calls the route again (as on the website; pull-to-refresh too if you like). If Try again fails too, move accessibility focus back to the error |
| 404 | Title "We can't find this recording", button Back to the paddle. No Try again: it would fail every time |
| `attitude` null, or `attitude.available` false | "No boat motion for this recording." (as the box's title) then `noMotionCopy` (format.json: no `attitude`, or an empty `reason` = the motion file hasn't arrived; a `reason` = it couldn't be measured). When the file hasn't arrived, add an "Open tracker" button ("Open phone" when the recording is a phone's: the paddle's `source.phone` in the apps, `isPhoneDeviceId` on the website) to where it can be synced; not when it couldn't be measured. On the website that is the device's page (`/devices/{deviceId}`). The apps have no screen for one device, so Open tracker goes to the app's Trackers list and Open phone to the Paddles list, whose upload lines send a phone's recordings; not the website, which can't sync a tracker over Bluetooth. It is a way there, not a promise: an older recording never had motion. Never show `reason` itself: it is the engine's English, for engineers |
| `attitude.available` | The tiles, the three charts and the two notes below, in that order |

Page title "Boat motion", with the paddle's `paddledAt` as `fmtDayTime` above it.

**Tiles**, two columns on a phone (four from 640 pt wide), each a card
(`surface`, `border`, the control radius). Label as a mono uppercase
eyebrow (`muted`), value in mono, larger, `fg`, note under it in small
`muted`. Labels wrap at large text sizes; never truncate them. Each tile is
one accessibility element, read as label, value, note, with "°" spoken as
"degrees" and "spm" as "strokes per minute".
- Side-to-side roll: `rollRmsDeg` + "°", "typical lean"
- Bow-to-stern pitch: `pitchRmsDeg` + "°", "typical tilt"
- Evenness: `fmtEvenness(symmetry.imbalancePct)`, "uneven"; `symmetry` null: "—" and no note
- Stroke rate: the paddle's `result.avgSR` rounded, "spm"; null: "—", "not measured"

**On the paddle** (#866): your own tracker or phone paddle's page also shows
the balance part, between the summary and Efforts and rests. Call the same
route; on the website it asks with `&motion=1` for the same slim answer the
apps get with their header. Only when `attitude.available`: a heading "Boat
motion" with a link "All charts →" (a 44 pt tap target) to the Boat motion
screen, then two tiles in one row, exactly as on that screen: Evenness first,
then Side-to-side roll. At accessibility text sizes the two tiles stack, one
per row, so a label never squeezes into half the width. In every other state (loading, no motion, 404,
failure) show nothing: the paddle's Boat motion button still leads to the
screen, which explains. Not on a buddy's paddle.

**Charts**: each a square-cornered panel (`surface`, `border`) with its title
as a heading above the chart and its caption (small, `muted`) below. Each
chart is one image element with the accessibility label given below; its
axis text is hidden from the screen reader. Colours by token: roll `split`,
pitch `green`, the mirrored line `red`, gridlines `border`, the zero line and
all chart text `muted` (mono). Angles in degrees, `t` in milliseconds. The
website draws each chart as wide as the panel, 260 pt high (the histogram
230), with chart text at 11 pt whatever the width: never scale the text down
with the chart, or it can't be read on a phone. Legend swatches (the filled
squares) are filled at 0.8 opacity, not the opacity of what they stand for,
so each stays visible. Every chart has a legend, kept in a 34 pt band above
the plot and centred vertically in the band, so it never covers the tallest
band, line or bar. Roll and pitch never differ by colour alone: pitch is
always dashed (4 pt on, 3 pt off) and roll solid, in the chart and in its key.
Both roll/pitch legends put their words at the same x: "pitch" ends at the
plot's right edge, and "roll" ends 8 pt before where pitch's 18 pt line key
starts (so on "Through the session" there's more room before the pitch
swatch). Word widths are measured (the website draws "pitch" end-anchored
and takes Plex Mono as 0.6 em a character for the rest). Key sizes and gaps
follow each app's own chart text: Android's is 11 sp, so they grow with the
font size; iOS and the website keep chart text at a fixed 11 pt, so their
keys and gaps are fixed too.
Y-axis ticks are `axisTicks`
(format.json) of the chart's bound, labelled with the plain number and "°"
(a hyphen for minus: "-6°"); only the histogram's left label uses U+2212.
- "Through the session" from `envelope`: a band per bucket from min to max
  (roll at 0.5 opacity over pitch at 0.28), each band outlined at full colour
  in 1.2 pt, roll solid and pitch dashed (4 pt on, 3 pt off), both outlines
  over both fills. y from −`plotBoundDeg` to
  +`plotBoundDeg` (10 when null), values beyond clamped to the edge, and then
  a note under the chart (small, `muted`, outside the chart image) "A few
  moments went past ±N° and are clipped at the chart’s edge.". X labels from
  `envelopeXLabels` (format.json): "0 min" and the length in whole minutes,
  or seconds under two minutes. Legend "roll" and "pitch", top right: each
  key a 10 pt swatch outlined like its band (pitch's outline dashed), 4 pt
  before its word.
  Accessibility label: "Roll and pitch through the session, reaching about N degrees" (N = the bound, rounded).
  Caption: "The shaded band shows how far the boat rolled and pitched through the recording. Roll is the side-to-side lean, pitch the bow rising and falling."
- "Stroke shape" from `excerpt`: roll and pitch lines at full opacity (roll
  solid, 1.8 pt; pitch dashed, 4 pt on, 3 pt off, 1.2 pt), y bound = the
  largest absolute value (at least 1°) ×1.1. Legend "roll" and "pitch", top
  right, placed as above. Keys are 18 pt lines, the same width, dash and
  colour as their series, 6 pt before their word. X-axis label "<seconds,
  rounded> s at <sampleRateHz> Hz" (leave out " at … Hz" when
  `sampleRateHz` is null).
  Accessibility label: "Thirty seconds of roll and pitch at full sample rate".
  Caption: "30 seconds of typical paddling. An even stroke crosses the centre line equally on both sides."
- "Where the boat spent its time" from `rollHistogram`: bars by `centreDeg`
  (`split` at 0.45), plus a dashed `red` line of the same counts flipped
  about 0 (each bin takes the count of the bin nearest `-centreDeg`). The x
  range is ±N, N = the largest `|centreDeg|` plus half of `binWidthDeg`, at
  least 1, so the edge bars sit inside the frame. Each bar is 0.86 of
  `binWidthDeg` wide, in the chart's degrees. Labels "level" at 0, "−N°"
  (U+2212) at the left edge and "+N°" at the right (N rounded), legend
  "actual" and "mirrored".
  Accessibility label: "Distribution of boat lean, with the mirrored distribution overlaid to show evenness".
  Caption: "Bars show how often the boat leaned each way. The dashed line is the same, flipped. If they match, your roll is even."

A chart with fewer than 2 points (histogram: no bins) draws nothing, but its
panel, title and caption stay, as on the website.

**Notes** under the charts, one card (`surface`, `border`, control radius),
small `muted` text with the lead-in in `fg`:
- "**Reading this.** Rowing: aim for little roll, so the boat stays level. Kayak: the boat should rock with the stroke; what matters is that it rocks evenly."
- "**What this can't tell you.** We can't tell port from starboard, and a tracker or phone mounted slightly crooked looks like a steady lean." and, when `axisConfident` is false, " Roll and pitch were hard to tell apart in this recording."

Never call the sides left and right (`sideADeg`/`sideBDeg`): the tracker can't tell which is which.

Your name and sign-in email come from `me`. Adding a tracker and syncing it
are in `fixtures/tracker/README.md`. Forgot password is under Signing in.

## Phone recording

A phone records a paddle through the recorder core, then uploads it like a
tracker (C3, #761). The server makes the paddle the tracker's way, so it gets
stroke rate and boat motion with no app maths. Owner's decisions, 2026-11-01:
the phone is a device on the account, listed on Devices; the phone deletes its
copy once the server has it; uploads go on any network.

### Calls

| Call | Send | Answer |
|---|---|---|
| `POST /api/account/devices/phone` | `{installId, model}` | 201 `Phone` `{deviceId, name, model}`. `installId`: random, made once per install and kept with the app's own settings (16–64 of `A–Z a–z 0–9 _ -`), never the platform's advertising or hardware ID. `model`: `phone-android` or `phone-ios`. The same install and account always get the same `deviceId`. 409: the account has 10 phones (show `error`). 400: show `error` |
| `POST /api/account/devices/{deviceId}/sessions?filename=` | the file itself | The tracker's upload, as the signed-in owner: same pieces, compression and answers (`docs/features/device-uplink.md`). 201 `Uploaded`. 409 `already_uploaded`: the server has it already, so treat it as sent. 404: this phone isn't on the account (removed on Devices). Phones get no `receipt`. The rest are below the table |

Every other answer to an upload:

| Answer | Meaning | The app |
|---|---|---|
| 422 `no_points` (track) | no GPS fix at all; the server keeps nothing | counts as sent: delete the track and its motion file |
| 422 `no_motion_rows` (motion file) | nothing in it; the server keeps nothing | counts as sent: delete it |
| 409 `track_not_uploaded` (motion file) | its track isn't there yet | send the track, then this again |
| 409 `parts_missing` (`missing: […]`) | pieces lost on the way | send the missing pieces, then the last again |
| 422 `sha256_mismatch` | the pieces don't make the file | send the whole file again from piece 1, once; a second mismatch is as below |
| 410 with `accountDeleted: true` in the body (either phone call) | the account was deleted, on the website or elsewhere (a 410 without it is not ours: retry later) | delete that account's recordings folder on the phone and sign out; never upload them; show the server's `error` on the sign-in screen |
| 503 (either phone call) | the account is being deleted, or the server is busy | keep the files; retry later (`Retry-After`) |
| other 5xx, timeout, no network | not our answer | retry later, with backoff |
| any other 4xx (`bad_filename`, `too_large`, `bad_encoding`, a second `sha256_mismatch`) | the server will never take it | keep the file, stop retrying it, show "Couldn’t upload this recording. It’s kept on this phone." |

The upload body is the file's bytes (not multipart). Send files of 64 KB or
more in 64 KB pieces (`&part=N&parts=M&sha256=<hex of the whole file>`, as the
tracker does), optionally zlib-compressed per piece with `&enc=zlib` and
`Content-Type: application/octet-stream`. `GET` on the same address with
`?filename=` answers `HeldParts` `{parts: […]}`: the pieces the server already
holds from a broken upload, so send only the rest. Fixtures:
`account.phone*.json`, `account.phone-upload*.json` (each `*.account-deleted.json` is the 410, `account.phone-upload.erasing.json` the 503), `account.devices.with-phone.json`.

### Files and names

- The core writes `track_<stamp>.csv` and `track_<stamp>_i10.csv` (and a raw
  `_imu.csv` the phone keeps only while debugging). Upload the track first, then
  the `_i10.csv` **under the name `track_<stamp>_imu.csv`**, as the tracker does
  (`firmware/src/naming.cpp`). The server takes a motion file only after its
  track (409 `track_not_uploaded` otherwise).
- A second recording in the same second is `track_<stamp>_1` (the tracker's rule).
- Delete the phone's copy of a file once the server answered 201 or 409
  `already_uploaded` for it, and the recording's folder once both files are gone.
- A track the server refuses with 422 `no_points` (no GPS fix at all) counts as
  sent: the server keeps nothing, so delete it and its motion and location-detail files.

### The location-detail file (`_gnss.csv`, Android, an experiment)

Phones over-read distance by 5–18% against a Garmin and a GoPro on the same
outings. This file records what Android knows about each fix, so we can find out
why. Nothing on screen reads it. Remove it when the experiment ends.

Upload it after the track and motion file, as `track_<stamp>_gnss.csv`. The
answers are 201 (`account.phone-upload.gnss.json`), 409 `track_not_uploaded`,
422 `no_gnss_rows` when it has no `gps` row, and 413 `too_large` over 8 MB. It
must never hold a recording back: on any of those but 201, delete it and carry
on. Unlike the motion file, a 409 is final here.

Only a build made with the experiment switched on writes this file. A build for
anyone else must not: the privacy page doesn't describe this data yet.

```
# placement=deck
# full_tracking=1
# sdk=34
kind,utc_ms,rt_ms,lat,lon,alt_m,h_acc_m,v_acc_m,speed_ms,speed_acc_ms,course_deg,course_acc_deg,sats_used,sats_view,cn0_mean,cn0_top4,dual_freq
gps,1793955385000,211528415,51.5000000,-0.1200000,52.6,3.8,5.1,2.71,0.32,255.7,11.4,,,,,
fused,1793955385100,211528515,51.5000009,-0.1200007,52.6,4.2,,2.65,,254.9,,,,,,
sky,,211528600,,,,,,,,,,17,31,27.4,38.1,1
```

- `placement`: `deck`, `pocket`, `dry_bag`, `body` or `not_set`. It's the last choice
  made, which may be from an earlier recording; `not_set` means none has ever been made.
- `full_tracking`: `1` if Android accepted full GNSS tracking for this recording, `0` if
  not. It's requested on alternate recordings, Android 12 and up.
- `gps`: one row for every fix `GPS_PROVIDER` delivers, not one per second.
- `fused`: one row for every fix `FUSED_PROVIDER` delivers (Android 12 and up), requested at high accuracy.
- `sky`: at most about once a second, from `GnssStatus`. `cn0_mean` is the mean dB-Hz of the
  satellites used, and `cn0_top4` the mean of the four strongest of them.
  `dual_freq` is `1` if any used satellite is outside the L1 band (1559-1610 MHz),
  and empty if none reports a carrier frequency.
- `alt_m` here is Android's `getAltitude()`, above the ellipsoid, because `v_acc_m`
  describes that. It differs from `track.csv`, which is above sea level.
- `rt_ms` is `elapsedRealtime` in ms. Leave a cell empty when Android doesn't have
  that value. Lat and lon have 7 decimals.

### The phone on the account

- A phone's paddle has `sourceType` `device`, like a tracker's. The card
  (`paddles.list`), each `sameOuting` entry and the paddle's `source`
  (`paddles.get`, `writeSummary`, a buddy's paddle, a share link) carry
  `phone: true` for a phone: label it **Phone** (list: "· Phone"; same outing:
  "Also recorded by the phone"; the paddle's own label: Phone), never Tracker.
  When a tracker and a phone recorded one outing, the tracker's card leads.
  Examples: `fixtures/api/paddles.list.with-phone.json` and
  `fixtures/api/paddles.get.with-phone.json`. The website says the
  same (#789).

- Add the phone (`POST …/phone`) before the first upload and keep `deviceId`
  with the account's recordings. Ask again after every sign-in: it's the same
  phone for the same account and install.
- A 404 on upload means the owner removed the phone on Devices. Stop uploading
  and keep the files. Add the phone again only when the owner next starts a
  recording, then upload what's waiting. Never add it again in the background.
- A 404 also shows on Paddles, where recordings waiting to upload show, as one
  line with the count: "This phone was removed from your account. 2 recordings
  are waiting." with an **Add phone again** button that adds the phone and uploads
  what's waiting.
- `GET /api/account/devices` lists phones too, with `kind: "phone"` (no firmware,
  never `quiet`). **Both apps leave phones out of their trackers screens** (filter
  on `kind` before the app first calls `…/phone`): phones are listed and removed
  on the website's Devices page. Removing one keeps its recordings and paddles, as
  for a tracker.

### Where recordings live

- In a folder per account (`recordings/<user id>/`), so one person's tracks never
  upload to another account. Signing out keeps the folder (it may be the only
  copy); deleting the account in the app deletes it.
- Out of cloud and device backup. iPhone: encrypted while the phone is locked,
  except while a file is open.
- Every line on Paddles about recordings is a full sentence with a full stop.
- The install ID stays out of device backup where the platform allows (iOS:
  Keychain, this device only; Android: excluded from backup), so a phone restored
  from a backup is a new phone.
- Upload on any network, in the background when the platform allows, retrying
  with backoff. Never upload while the recording is still running.

### After Stop

- Back to Paddles. Each recording waiting to upload shows there in one line, with
  its start before it ("1 Nov 2026, 07:02 · "): "Uploading…" only for the one being
  sent, "Waiting to upload" for the rest (and while offline or between retries),
  until the server has it; then the paddle appears in the list as any other
  (`paddles.list`). The no-GPS line and the couldn’t-upload line each have a
  Dismiss button. Dates take the website's `fmtDayTime` form: day, short month,
  year, 24-hour time, in the phone's time zone ("1 Nov 2026, 07:02"), never the
  system's short date.
- A track the server refuses with 422 `no_points`: one line in the same place,
  "No GPS fix, so this didn’t become a paddle.", until dismissed.
- Any other 4xx: "Couldn’t upload this recording. It’s kept on this phone." in the
  same place, with Report an issue. The app never retries that file by itself.

### Recording screen

Both apps, laid out the same (design-usability, #767):

- Record on Paddles (signed in). The recording screen has a **Hide** button while
  it records, with "Recording carries on." muted under it: it hides the screen and
  keeps recording. Every screen then shows "Recording · h:mm:ss" at the top, and
  tapping that line opens the recording screen again.
- Big elapsed time, then stroke rate ("—" until live values arrive; never a
  number the app works out itself), then the GPS line below. A problem (a failed
  write) shows in place of the "Recording" heading.
- Stop: a filled red button; hold for 1.5 s, a lighter fill sweeping across it as
  you hold. It stops, with a haptic, the moment the fill completes, with the
  finger still down: never wait for the lift. A tap, or letting go before it
  fills, says "Keep holding to stop." (#880) Stop in the Android notification needs an unlock
  (`setAuthenticationRequired`). Hold to stop is pinned to the bottom.
- Hold to stop has a named accessibility action, "Stop recording" (VoiceOver
  custom action; Android `customActions`), which stops at once. Its label is
  "Hold to stop"; screen readers never hear the fill.
- Start doesn't wait for a GPS fix: the GPS line says "Waiting for GPS".
- Before Start, without location permission (or with location services off):
  say so in place of Record, with a button to the setting. Recording needs
  location all the time (Android: foreground service of type `location`;
  iPhone: Always, or While using with background location).
- No motion sensors: record anyway (GPS only), with "No motion sensors on this
  phone, so no stroke rate" under the stroke rate.
- Location off on the phone: "Location is off on this phone. Turn it on to record."
  with the button "Open location settings" (Android) or "Open Settings" (iPhone,
  which can only open the app's own page).
- No location permission: iPhone (needs Always): "Recording needs your location
  all the time. Allow it in Settings."; Android (While using the app, with the
  foreground service; never asks for background location): "Recording needs your
  location. Allow it in Settings." Both with the button "Open Settings".
- Above Start: "Records your route and boat motion. Each recording uploads after
  you stop it."
- A failed write, in place of the heading: "Couldn’t save the rest of this
  recording. Stop to upload what’s saved."
- Adding the phone failed with no words from the server: on Paddles, in the line
  of the recordings waiting, which then has Add phone again: "Couldn’t add this
  phone to your account. Tap Add phone again to try again."
- "Waiting for GPS" is muted; only "GPS lost…" is red.

GPS line, from `rc_phone_live` ("The GPS state (fix, since_fix_s) is the latest
tick's, not the latest row written"; `rc_live_values.fix` is "1: the latest row
has a GPS fix", `since_fix_s` "0 while there's a fix, NAN before the first"):

| State | Shown | Accessibility label | Announced once |
|---|---|---|---|
| `since_fix_s` NaN | Waiting for GPS | Waiting for GPS | nothing |
| `fix` = 1 | GPS fix | GPS fix | "GPS back" (only after a loss) |
| `fix` = 0, under 1 s | GPS lost | GPS lost | "GPS lost" |
| `fix` = 0, 1–59 s | GPS lost 40 s ago | GPS lost 40 seconds ago | nothing |
| `fix` = 0, 60 s or more | GPS lost 2 min ago (whole minutes, rounded down) | GPS lost 2 minutes ago | nothing |

The line is not a live region.

### Motion line (live trace)

Under the stroke rate, above the GPS line: a small live trace of the motion the
recorder is writing, so the paddler can see the sensors work (owner, 2026-11-01).
From `rc_phone_trace` (recorder-core 0.6.0, `recorder_phone.h`), called after
each tick. The core decides everything; the app draws what it returns and works
out nothing.

- **Order on both apps:** elapsed time, stroke rate, the trace, its status line,
  then the GPS line. (Android today draws GPS above the stroke rate; it moves
  under the trace, as iOS has it.)
- **The trace:** full width, always 48 dp/pt tall, also at large text: the box
  keeps its space in every status, empty when there's nothing to draw, so nothing
  below it jumps when the sensor starts or drops out. One line, 2 dp/pt wide with
  round joins, in primary text blue (`text-primary-text`); no axes, numbers, grid
  or fill. x is `ago_ms`: newest at the right edge, 10 s across. y is
  `dps / scale_dps` (−1 to 1, 0 in the middle).
- Join the samples as they are: no smoothing and no animation between ticks, so
  Reduce Motion changes nothing. It moves on in steps as the phone's sensor
  batches arrive (0.5–2 s), and its height is rescaled to the last 10 s each
  tick, so a gentle wobble and hard paddling look the same size. The scale
  never goes under ±5 deg/s (`scale_dps`), so a phone lying still draws almost
  flat. Both are on purpose: the line says "the sensor sees movement", not how
  much.
- **The status line,** under the trace, in the same style and size as the GPS
  line (muted; wraps at large text), by `status`:

| `status` | Trace | Shown |
|---|---|---|
| `RC_TRACE_STARTING` | none | Starting motion sensor |
| `RC_TRACE_MOTION` | drawn | Motion sensor working |
| `RC_TRACE_STILL` | drawn | Motion sensor working, phone still |
| `RC_TRACE_NO_SAMPLES` | none | Couldn’t read the motion sensor. Stroke rate pauses until it’s back. (red) |

- `STILL` can come back after `MOTION` (the phone put down during a rest), so
  its words fit either way. `NO_SAMPLES` can clear too (Android may pause
  sensor delivery and resume), and stroke rate carries on from the new samples.
- **Accessibility:** the trace is hidden from screen readers. The status line is
  read as it is. Like the GPS line, two changes are announced once each time they
  happen: "Couldn’t read the motion sensor. Stroke rate pauses until it’s back."
  on entering `NO_SAMPLES`, and "Motion sensor back" on leaving it. It isn't a live region otherwise.
- **No motion sensors on the phone** (the app knows before Start and passes no
  motion to the core): don't call `rc_phone_trace` and show no trace or motion
  line; the existing "No motion sensors on this phone, so no stroke rate" stays.
  (The core would report `STARTING`, then `NO_SAMPLES`, which would wrongly read
  as a fault.)
- **Tests:** the core's fixtures `trace_phone_flat` and `trace_phone_paddle` (golden
  `trace.csv`, format in `recorder-core/fixtures/README.md`). Each app's fixture
  runner takes the `trace_phone_` prefix, compares `trace.csv`, and fails if it
  finds no `trace_phone_` case (a count of all cases would pass without them). Screenshot
  tests draw each status from a fixture, plus one at the largest text size and one
  on the smallest phone each app supports (iPhone SE; Android font scale 2.0).

### Altitude

Height above sea level, as the tracker (`recorder_phone.h`, `alt_m`: "above
MEAN SEA LEVEL, as the tracker's receiver gives it"). Android:
`getMslAltitudeMeters()` when `hasMslAltitude()` (API 34+), otherwise not valid,
never `getAltitude()`. iPhone: `CLLocation.altitude` when `verticalAccuracy > 0`.

### Release

Each app's C3 PR removes the debug switch and makes these changes. It merges on
green checks and recorded reviews; the owner tests it live (owner, 2026-11-01). Android then declares its own location permissions and a foreground
service of type `location`, deletes the release manifest's location removal,
updates `releasePermissions` and Play's data safety form. iPhone: the background
location reason, for App Review.

## fixtures/api/

**`index.json` says what each fixture is:** file name → `{call, schema}`.
`call` is a tRPC path or a `"<METHOD> <path>"` from `rest.json` (`null` for a
refusal every route in a group shares), and `schema` is the type to decode it
as: the call's output, or `ApiError` for a refusal. `fits: false` marks the one
fixture that deliberately breaks its schema (rule 2). Read this instead of
working it out from the file name; `pnpm test` keeps it complete.

`<procedure>[.<case>].json`, each the `data` of one answer: `me.signed-in`,
`me.signed-out`, `paddles.list`, `paddles.get` (`pdl-river`), `paddles.writeSummary` (`pdl-river` with its summary written),
`paddles.sameOuting`(`.none`) (§ Same outing),
`paddles.get.strava` (`pdl-strava`), `paddles.get.motion-only` (`pdl-motion`, a
paddle whose GPS failed: `result.noGps`), and `paddles.get.unknown-values`
(rule 2; deliberately does **not** fit the schema). The paddles are synthetic.

Sign-in answers are `auth.<route>[.<case>].json`: the answer of
`POST /att/api/auth/<route>` (`rest.json` gives its type). A fixture with an
`error` field is that route's `ApiError` instead (`auth.otp-verify.retry`: a
wrong code with tries left). `auth.error.json` is the refusal every sign-in
route shares. So far: `auth.login`, `auth.login.needs-terms`,
`auth.otp-verify.retry`, `auth.refresh`, `auth.error`.

Account answers are `account.<route>[-<what>][.<case>].json`: `account.tos`,
`account.tos-accepted`, `account.export`, `account.profile`(`.private`),
`account.handle-check`(`.taken`), `account.contact`(`.none`),
`account.devices`(`.none`), `account.devices-sessions`,
`account.devices-session` (boat motion: `.json` measured, `.no-motion` no motion
file yet, `.motion-unusable` measured nothing, `.not-found` the 404; made from
synthetic data by `tracker-fixtures.ts`, as every fixture here must be: this repo is public), and
`account.error` (the 401 every account route shares).

`paddles.list` is the Paddles screen as the website draws it, worked out on the
server: one card per outing (`pdl-river-watch`, the same outing from Strava,
sits under `pdl-river` in `sameOuting` and has no card of its own), the note,
`noGps` (draw the "no GPS" tag, never the route: a paddle that lost its GPS
part-way still has a route from before), the totals, and the `logbook` (12
weeks oldest first, weeks start Monday UTC). Totals and logbook count every
recording, as the website does.
Add a fixture whenever a real answer turns out to have a shape these don't.

`api/constants.json`: values the apps send exactly as the server expects:
`tosVersion`, the Terms version a new account agrees to (`Signup.acceptedTosVersion`).

## format/

`format.json`: how the website writes the numbers, dates and messages both
apps show. Function name → cases of `{ "in", "out" }`, where each `out` is what
the website's own function returned for `in` when `pnpm mobile:contract` ran.
Port each function and run it over every case. The inputs sit at the edges
where ports go wrong: rounding at :59.5, `toFixed` on 1.005 (round the exact
binary value, as JavaScript does, not the shortest decimal), `toFixed` on an
exact tie like 0.125 or 2.25 (JavaScript rounds up; C's printf rounds to
even), 22.5° on the compass.

| Function | `in` | What it is |
|---|---|---|
| `fmtDur` | seconds | `m:ss`, rounded first; minutes go past 59 |
| `fmtClock` | seconds | `m:ss`, or `h:mm:ss` from an hour |
| `split500` | speed, m/s | pace per 500 m via `fmtDur`; `—` at 0.2 m/s or slower |
| `fmtWeekday` | ISO timestamp | `Sun, 13 Sep 2026` in UTC; unparseable → as given |
| `fmtMonth` | ISO timestamp | `Sep 2026` in UTC; unparseable → as given |
| `paddleKm` | `{distanceKm, noGps?}` | `4.25 km`; `—` for a paddle without a map |
| `compassPoint` | degrees the wind blows from | one of N, NE … NW |
| `noPaddleMessage` | `{reason, hasMotion}` | why a recording has no route (`reason` is a `NoPaddleReason`) |
| `noMotionCopy` | the answer's `attitude` (null, or one with `available: false`) | why a tracker or phone paddle has no boat motion |
| `fmtEvenness` | `symmetry.imbalancePct` | the Evenness tile: its size, rounded, with % |
| `axisTicks` | a chart's ±bound, degrees | the y-axis ticks: every multiple of the step (2°, 3° past 6°, 5° past 12°) within the bound |
| `envelopeXLabels` | the recording's length in ms (last `envelope` `t` minus first) | "Through the session"'s two x labels: seconds under two minutes, else whole minutes |

## tokens/

`tokens.json`: `color` (hex), `radius` (px), `font` (family names; the apps
bundle IBM Plex themselves). The platform theme is dark.
