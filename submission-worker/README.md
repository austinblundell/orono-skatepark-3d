# Crown clip submissions

Open a crown on the park map, tap **Upload a clip** at the top of its leaderboard, and choose a video. Enter the **Trick name** and **Skater name** (both required), then tap **Post clip**. The form no longer asks for a suggested score; the Worker still accepts one from older pages. Visitors can use a built-in crown or a community spot submitted to the map. St. Cloud's built-in crowns (`st-cloud.html`) share the same queue: their spot ids carry a `st-cloud:` prefix, and the review queue and emails name them with "(St. Cloud)". A visitor can send an MP4, MOV or WebM without signing in. The Worker checks the uploaded media's video track, packet timing and duration before storing it.

**No owner review (default).** Unless the Worker variable `REVIEW_CLIPS` is `on`, a clip is published the moment its upload finishes: it goes on its crown with the submitted trick and the 300 provisional points, votes settle its score, and the owner gets one heads-up email per upload (skater, trick, crown, a link to watch it and a sign-in link for taking it down; retried until Resend accepts it). Clips still waiting when review was turned off are published on the next start. The owner pages below still work for taking a clip down. **Riders remove and flag clips.** The ticket reply carries a `removeKey` (an HMAC of the clip id); the uploading phone keeps it in `localStorage` (`mob-my-clips`) and its clip cards show *Remove my clip*, which posts `{id, key}` to `POST /clips/remove` and deletes the clip and its footage. Everyone else sees *Flag this clip* (`POST /clips/flag`, reasons wrong-crown, not-skating, offensive, duplicate). Flags from three different networks hide a clip (state `hidden`: off the feed, votes and playback) until the owner restores it (it then stays up) or deletes it from the clip list. Both share the visitor limit of 5 a minute per network.

Orono's old GitHub spot approval is hidden the same way (`reviewSpots` in `crowns/crown-suggestions.js`), and rider crowns are never reviewed: three flags take one down.

With `REVIEW_CLIPS` set to `on`, the original review flow below applies. **Score pending review** shows the number of clips awaiting a decision on that crown. Only the owner can watch pending footage and see its submitted trick. Tap **Open review queue** in the submission email to sign in on a phone or computer. Each email link works once, expires in seven days, and opens a seven-day session. The [review queue](https://orono-crown-submissions.submission-worker.workers.dev/review) also offers **Use owner password** with username `owner`. The review form starts with the submitted trick and 300 provisional points. The owner can edit either field before tapping **Publish score & clip**. Each 300-point provisional entry displays **Provisional score, awaiting votes** beside its score. The leaderboard lists clips by their original upload time, newest first. Editing a score preserves that order. Clips uploaded before these fields were introduced can still be scored. The reviewer sees the original submitted trick and suggested score alongside the editable fields. Under **Published clips**, **Save changes** updates the leaderboard entry and keeps its footage. Clips without a suggested score (all new ones) show **Not provided**. **Reject clip** deletes the footage. The owner can also pause intake and remove a published clip.

## Crown voting

Every published clip on the site is scored by votes on `vote.html`: a skater picks the better of two clips, once per pair, and never on a pair with their own clip. A voter is a skater name saved on the phone, with no account. Every upload is tied to the phone's profile, and the upload form makes one from the skater name if the phone has none. A clip also counts as the voter's own if its skater name matches theirs, ignoring case, spaces and punctuation. Each vote counts right away. One fit of all the votes (Bradley–Terry, in `crown-votes.mjs`) finds the scores that best explain every result. Clips start from their trick's average, matched by trick name, or from the score the reviewer typed when publishing or editing. A clip shows **Unscored** with the votes it still needs until it has 15 votes, then shows its score, marked as settling until 30. Points are half as steep as vote odds: chance A beats B = A² / (A² + B²), and 300 points is the site average. The next pair offered is the one whose vote would shrink the uncertainty in every score the most. One person casts at most 5 votes on any one clip, so a score always comes from at least 3 people; the ballot route refuses a sixth. The daily goal is 15 votes from the phone’s local midnight. The ballot shows progress, encourages voters every five votes and celebrates at 15. Extra votes are optional. If eligible pairs run out early, the ballot shows that the voter is caught up. The service still reports site-wide demand separately, and the ballot keeps those numbers out of the voter’s view. The matchup response includes each clip’s public skater name. “My votes” shows today’s count and votes on current clips for the profile saved in this browser. Each voter sees a clip at most twice in any 5 matchups in a row and never twice in a row, unless every pair they have left breaks that, as on a board of a few clips. Each spot's crown is its best scored clip, or its first clip until one has a score. The owner's `/review/voting` page lists every clip's current estimate and likely range, every vote and a reset. Test profiles were removed when real voting began; the upgrade tag no-testers-2026-12-11 deleted the old ones and their votes.

Each vote refits every clip at once, and the cost grows with the cube of the number of published clips: about 1 ms at 50 clips, 5 ms at 100 and 30 ms at 200 on a laptop. Past roughly 100 clips, check the queue's CPU time in the Cloudflare dashboard against the plan's limits, and make the fit incremental before it gets close.

## Community crowns

The Google 3D crowns page (`crowns-3d/`) lets anyone place and name a crown at any park. It is live for everyone at once and shows the name the rider typed as credit. `GET /crowns?park=<id>` lists a park's crowns, `POST /crowns` places one (name up to 60 characters, credit up to 40) and `POST /crowns/flag` flags one as not a real obstacle, a duplicate, the wrong spot or a bad name. Before saving a new or edited crown, the Worker checks the name and credit for links, long character repeats and directional overrides. An obstacle name must include a letter or number. It also rejects a matching rider crown name within one metre in the same park, ignoring case, spacing and punctuation. Built-in obstacles are outside this duplicate check. A park holds at most 100 crowns. Three flags from different networks (an IPv6 /64 counts as one) hide a crown. The owner sees flagged, hidden and recent crowns at [/review/crowns](https://orono-crown-submissions.submission-worker.workers.dev/review/crowns) after signing in at /review, and can hide, restore or delete any of them. A restored crown stays up even if it is flagged again. Crowns live in their own SQLite Durable Object (`CrownBoard`), apart from the clip queue. Placing and flagging share the visitor limit of 5 a minute per network; new crowns are also capped at 25 a minute across everyone.

## Capacity and email

A single SQLite Durable Object holds the shared clip queue for all parks. Visitors can submit successive clips from the same network for as long as the files fit.

| Limit | Default |
| --- | --- |
| File | 30 seconds, 50 MB (50,000,000 bytes) |
| Concurrent reservations | 2, valid for 5 minutes |
| Storage budget | 1 GB (1,000,000,000 bytes) for the shared database |
| Email | One alert as soon as each clip is accepted |

Before transfer, the queue checks SQLite's occupied bytes plus space held for in-flight files. Failed transfers release their reservations, and abandoned tickets expire. Publishing a score keeps the footage. Rejecting a pending clip or removing a published one frees space. If a file exceeds the remaining budget or the backend reports full storage, the form shows a storage error.

`CLIP_STORAGE_LIMIT_BYTES` in `wrangler.jsonc` sets the budget in bytes for this deployment. The current value follows Cloudflare's documented Workers Free single-object limit. Set it to the storage allocation for a different deployment, or omit it to let the provider enforce its own limit. Cloudflare also enforces account-wide quotas. [Durable Objects storage limits](https://developers.cloudflare.com/durable-objects/platform/limits/#what-happens-when-a-durable-object-exceeds-its-storage-limit)

Ticket requests, file transfers and playback each have a separate one-minute burst limit (120 requests per network and 600 across visitors at each edge location). Pending and published clip counts have no effect on admission.

Resend sends directly to the owner's configured address. Each accepted clip gets its own email and private review link. A durable alarm retries failed deliveries individually, including when the clip has already been reviewed. The review queue shows when the provider has accepted the alert. Video stays in the queue and the email contains a link to review it.

The production design uses Workers Free with SQLite-backed Durable Objects. On that plan, exhaustion can interrupt availability until limits reset. Switching the account to a metered plan changes the billing behavior for incoming requests, including requests refused by the app. [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) · [Durable Objects pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)

## Service setup

Run `npm ci` in this directory. For a fresh deployment configure these Worker secrets with `wrangler secret put NAME` or a private JSON file passed to `wrangler deploy --secrets-file`.

| Name | Purpose |
| --- | --- |
| `REVIEW_PASSWORD` | A long random password for the owner's review page |
| `RESEND_API_KEY` | A sending-only Resend key |
| `REVIEW_EMAIL` | Destination for all clip alerts |
| `REVIEW_FROM` | Optional verified sender. The default is `onboarding@resend.dev` for delivery to the email address on the Resend account |
| `GITHUB_TOKEN` | Existing spot suggestion service and community crown lookup |

Run `npm test` with Node 22.13+ and ffmpeg, then `wrangler deploy --keep-vars`. The Wrangler migration provisions the SQLite queue. In local development, use test secrets and a test mail transport or mailbox.
