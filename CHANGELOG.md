# Changelog

All notable changes to Optimus Bot are documented here.

## [Unreleased]

### Downloads moved to tayyab-bot-api

Removed the local download machinery (binary installer, PO token provider,
proxy pool, health probes, third-party downloader clients). Download
commands now call tayyab-bot-api with TAYYAB_API_KEY from the environment.

### 🎨 Message redesign — the "icon rail" card

Every card the bot sends is now a framed box instead of a flat heading + rule:

```
╔═ OPTIMUS · COMMAND_INDEX.SYS ═══════════╗
║ 🤖 218 COMMAND(S) AVAILABLE TO YOU       ║
║ > PICK A CATEGORY:                       ║
║                                          ║
║ [01] 📦 GENERAL    :: 26 CMD · .general  ║
║ [02] 🛡️ ADMIN      :: 50 CMD · .admin   ║
╚══════════════════════════════════════════╝
```

`lib/messageStyle.js` — `card()`/`box()` draw a `╔═ … ═╗` / `║ … ║` / `╚═══╝` rail whose top rail
carries the module name (`OPTIMUS · <MODULE>.SYS`), optionally preceded by a section emoji. The
inner content area is capped at 40 columns (the frame adds 4) and every row is padded so the rails
line up. `commands/general/help.js` now uses the `CATEGORY_ICONS` table that was previously defined
but unused, so each category carries its own emoji in the index rows and in its per-category card;
the index header and hint lines are emoji-led (`🤖` / `ℹ️`) rather than `[SYSTEM]` / `[INFO]`.

The `[TAG]` contract is deliberately unchanged: `tag()` still emits `[PROCESS]`, `[SUCCESS]`,
`[ERROR]`, `[WARNING]`, `[INFO]`, `[SYSTEM]` and `[PROMPT]`, because `lib/notify.js` classifies
outbound messages by that prefix to decide what the governor may coalesce. Progress and completion
lines stay as bare tag lines (never boxed), and every boxed card is multi-line, so the outbound
governor behaves exactly as before. `rule()`/`header()` remain exported as legacy flat primitives.

### ✨ Consistent chat style — no more hand-rolled emoji lines

87 raw `❌ / ⚠️ / ✅ / ⏳` status sends across 52 command files were converted to the shared
`style.error` / `style.warning` / `style.success` helpers, so all replies share one voice. A side
effect is that untagged progress lines such as `⏳ Clearing bot messages...` now carry `[PROCESS]`
again, which restores the outbound governor's coalescing for them (previously they were classified
as essential and bypassed it). `scripts/smoke-style-consistency.js` (12 checks) is a new guard that
fails if any command reintroduces a raw emoji status prefix or calls a style helper without
importing the module.

### 📥 Google Drive + GitHub downloads (local-first)

Adds `.gdrive` (aliases `.gdl`, `.drivedl`) and `.githubdl` (`.gitdl`, `.ghdl`), both wired into
the `.download <link>` auto-router. Neither uses a third-party downloader API: Drive is fetched
over plain HTTPS (including the `confirm`/`uuid` second hop required for large public files), and
GitHub supports repo archives (default branch via the public REST API), release assets, release
tags (first published asset), `blob` links and `raw.githubusercontent.com` URLs.

`lib/safeDownload.js` is the single trust boundary for both: https only, no embedded credentials,
no raw IP hosts, an explicit host allowlist re-checked on **every** redirect hop (manual redirects,
max 5), a hard timeout per hop, cookies carried between hops, and a configurable 64 MiB cap
(`DOWNLOAD_MAX_BYTES`) enforced against both `Content-Length` and the streamed bytes. Private
Drive files/folders, private repos, LFS pointers and GitHub directories fail with an explicit
message rather than sending an HTML page to the chat.

### 🩹 Optional KnightBot API audio fallback (off by default)

Adds a **strictly last-resort** fourth step to the `.song` / `.play` audio chain in `lib/ytAudio.js`:
`yt-dlp` → direct stream URL → RapidAPI → KnightBot API. It is inert unless the operator sets
`KNIGHTBOT_API_ENABLED=1` **and** supplies a private `KNIGHTBOT_API_KEY` (the shared demo key
`knight`, placeholder values and plain-http base URLs are refused). See `.env.example` and
`docs/knightbot-api-assessment.md` for the trade-offs: the service has no uptime guarantee and
logs the URLs it is asked to fetch, so it must never displace the local sources.

`lib/knightbotApi.js` keeps the key in the `X-API-Key` **header** (never a GET query string), applies
a request timeout and at most one retry on 429/5xx/network errors, rejects non-`success` responses,
refuses off-host or plain-http file URLs, disables redirects on the file fetch, and buffers the
audio immediately — hosted `/files/` links expire after ~5 minutes, so no URL is ever handed to a
command. Undocumented job-style responses are polled via `progressId` with a bounded deadline.

`lib/dlHealth.js` gains a seventh probe (`/api/tools/calc` plus remaining quota from `/api/usage`),
but only when the fallback is enabled — a disabled service must not generate a permanent DOWN alert.
Tests: `scripts/smoke-knightbot-api.js` (70 checks, entirely offline with a stubbed HTTP client),
registered in `scripts/run-tests.js`.

### 🔌 Reconnect loop fixed — one socket, one retry

`Stream Errored (ack)` was repeating every few seconds. It is not a logout and not a crash: Baileys v7
maps a stream error whose reason has no code attribute to **500 `badSession`**, and the old handler
treated every status except 401 as "retry", with a fixed 5-second delay, without ever ending the
previous socket.

That combination is self-sustaining:

- the previous socket was never `end()`ed, so a "reconnect" could leave **two live sockets** on one
  credential pair — double message handling and, with the same session used elsewhere, 440 conflicts;
- a close delivered twice (or a close plus a throw in the connect path) scheduled **two** reconnects,
  each of which scheduled two more;
- 440 (`connectionReplaced`) was retried, which is a guaranteed fight with whichever process holds the
  session;
- `fetchLatestBaileysVersion()` ran on every retry, so a slow or failing version lookup delayed the
  very reconnect it was part of.

**`lib/connection.js` (new)** owns the lifecycle, and both entry points use it:

- **One socket.** `adopt()` ends the previous socket and detaches its listeners before the new one is
  registered, so two can never be live at once.
- **One retry.** A close schedules at most one reconnect; a second close while a retry is pending is
  ignored. Updates from a superseded socket are dropped entirely.
- **Codes are respected.** 401 → re-pair (credentials removed, no retry); 403/411/**440** → stop, do
  not reconnect; 500/515/428/408/503 → retry. Credentials are kept for everything except 401 — a bad
  session is usually a transient handshake failure, and re-pairing to fix a flaky socket is the wrong
  trade.
- **Backoff** starts at 3s, doubles to a 60s cap, with downward-only jitter. A connection that stays up
  for 60s resets the budget; a flapping one exhausts it and **stops** instead of looping forever.
- **Real diagnostics:** `CLOSE #n — status 500 · bad session · Stream Errored (ack)` plus the decision
  taken. JIDs and key blobs are redacted; nothing from the session is logged.

**Also fixed:** the reminder scheduler re-scheduled every pending reminder on each reconnect without
clearing the previous timer, so one reminder fired once per connection. `scheduleTimer()` now clears
the existing timer first, and `init()` is idempotent.

Tests: `scripts/smoke-reconnect.js` (87 checks) — classification for every disconnect code, single
retry under duplicate closes, stale-socket rejection, adopt-ends-previous, backoff shape and cap,
budget reset vs exhaustion, shutdown cancelling a pending retry, connect-throw routing, credential
redaction, and the entry-point wiring (creds.update before adopt, no inline reconnect). Plus a Jest
case for the duplicate reminder timer.

### 🔍 Reconnect deep-dive — `Stream Errored (ack)` root-cause check

A second pass traced the failure to the library source rather than the message text, and tested the
hypothesis that an **unhandled incoming `ack`/`class="status"` stanza** was causing it.

Findings (Baileys `7.0.0-rc13`, installed):

- `Stream Errored (ack)` is produced **only** by the server-side `CB:stream:error` handler. The `reason`
  is the child tag of `<stream:error>`; `getErrorCodeFromStreamError()` maps `ack`+no-`code` → **500
  `badSession`**. It is a server-initiated close, not a locally thrown error.
- Incoming node dispatch (`socket.js`) emits each frame and, if **no handler matches, silently drops
  the node** (debug log only). An unhandled `ack`/`class="status"` stanza therefore **cannot** raise a
  stream error in this version — the hypothesised mechanism does not exist in the installed code.
- The only `ack` handler is `CB:ack,class:message` (`handleBadAck`, for server acks of *our* outgoing
  messages). `buildAckStanza` is the client→server ack. A missing `ack class="status"` handler is
  benign, and acking an ack would be a protocol violation — so no handler was added.

**Conclusion:** the literal cause is the server's stream-error reason tag `ack`; the underlying reason
(bad session vs transient restart vs ack-sequence mismatch) **cannot be decided from code alone** and
needs a live trace. The fix therefore extends — rather than assumes — the diagnostics:

- `describeDisconnect()` now also returns `stream`, built by a new `diagnoseStreamError()` that reads the
  `<stream:error>` node Baileys attaches to `error.output.data` and surfaces the **structural labels
  only** — `code`, the child `reason` tag, and its `class`/`type`. Anything that could identify a
  message or account (`id`, `from`, `to`, `participant`, key material) is never read, so this cannot
  leak a session.
- On the next live close the supervisor logs `STREAM-ERROR detail — code=500 · reason=ack · class=status
  · type=retry`, so the true cause becomes observable instead of guessed.
- Per the brief: no `node_modules` patch, no speculative `ack` handler, and **no session deletion on a
  bare 500** — a 500 still maps to `reconnect`, not `reauth`. Evidence of corruption (e.g. a persistent
  500 after the retry budget is exhausted) is required before re-pairing is recommended.

Tests added: `ack`/`status`/`type` capture, `code=515` vs bare-500 distinction, null-code guard, outer-
node fallback, missing/malformed node, and redaction of message ids/JIDs — all in `smoke-reconnect.js`.

### 🖥️ Terminal design system — every message rebuilt

Optimus now speaks like a diagnostic console rather than a chatbot:

```
OPTIMUS / STATUS_CACHE.SYS
━━━━━━━━━━━━━━━━
[01] AUTO-SAVE :: ENABLED
[02] RETENTION :: 24H
[03] ALLOWLIST :: GLOBAL

> CONTACT_ENTRY_01
  NAME       = Bilal Ahmed
  NUMBER     = +923007777777
  ITEMS      = 1
  LAST EVENT = 17 Oct, 12:14

[SYSTEM] 4 CONTACT(S) · 5 ITEM(S) · 0 B
```

**One formatter, not 240 hand-written strings.** `lib/messageStyle.js` was rewritten as the design
system: `card()/box()` (heading + rule + body), `tag()` (`[SYSTEM] [INFO] [SUCCESS] [WARNING]
[ERROR] [PROCESS]`), `quote()` (`> detail`), `field()/fields()` (`KEY = VALUE` with a shared gutter),
`entry()/entries()` (`[01] LABEL :: VALUE`), `record()`, `state()`, `emptyResult()`, `summary()`.

Because every command already went through these helpers, the whole bot changed at once — no command
was left behind, and none can drift back to prose.

- **Module names are derived, not declared.** `box('📸 STATUS CACHE', …)` renders
  `OPTIMUS / STATUS_CACHE.SYS`; emoji and punctuation are stripped, and a label that already ends in
  `.SYS` passes through untouched. No call site had to change to get the new identity.
- **The emoji colour bands are gone.** They were decorative, wide, and inconsistent with the new
  vocabulary; the rule and the tags carry the structure instead.
- **`[SUCCESS]` replaced `✅`.** Same meaning, and the notify classifier now reads tags directly
  (`[PROCESS]` = progress, `[SUCCESS]` = completion), which is far more reliable than guessing from
  wording. Untagged wording heuristics are still there as a fallback.
- **Help is a real index**: `[01] alive :: Check if the bot is online`, grouped per category with a
  `COMMAND_INDEX.SYS` summary. Descriptions, not repeated command names.
- **Settings is the numbered config card** (`CONFIG.SYS`): one `[NN] LABEL :: VALUE` per switch, with
  `ENABLED`/`DISABLED`/`UNAVAILABLE`/`UNKNOWN` instead of ON/OFF prose.
- Restyled: status cache, `.help`/`.menu`, `.settings`, `.alive`, `.dlstatus`, `.dlstatus monitor`,
  `.broadcast`, `.antidelete`, `.study`, `.gptimage`, the bot-online notice, download alerts and the
  debounced notice digest.

**WhatsApp-safe by construction:** no ANSI, no HTML, no images, no dependencies; structural lines are
capped at 24 columns; `splitLong`/`splitBlocks` still chunk anything longer. Body sentences are left
to WhatsApp's own wrapping — the width budget applies to headings, rules, gutters and index rows,
which is what actually breaks on a phone.

Tests: new `scripts/smoke-terminal.js` (66 checks) pins the contract — card shape, module naming,
gutter alignment, empty states, long values, special characters, multiline input, chunking, and that
no ANSI/HTML can appear. Existing design-pinning assertions were updated to the new vocabulary
(they encoded the old look, not the behaviour).

### 🔕 Download-source alerts no longer flap

The background monitor alerted on every single probe flip. That is correct for a source that dies and
stays dead, and useless for one that flickers — and YouTube's *"Sign in to confirm you're not a bot"*
is exactly that: it depends on whether YouTube trusts this host's IP **at that moment**, so the same
probe alternates pass/fail on a datacenter box. The owner got DOWN, RECOVERED an hour later, DOWN the
next hour, indefinitely.

**A state change now has to be both sustained and worth saying:**

- **`FAIL_THRESHOLD` (3, ≈1h)** consecutive failures before DOWN is reported.
- **`RECOVER_THRESHOLD` (3)** consecutive successes before RECOVERED — one lucky check between failures
  can no longer fake a recovery.
- **RECOVERED is only sent for an outage that was actually announced.** "Recovered" for something the
  owner was never told was down is just as confusing as the outage.
- **Repeats muted 6h** (`ALERT_COOLDOWN_MS`) and **capped at 3/day** per source, so a slowly flapping
  source cannot fill the chat either.
- **One message per run**, however many sources changed — including the mixed case (one dies, one
  recovers), which now uses a `🔁 DOWNLOAD SOURCE CHANGED` title.
- The alert body names the streak (`3 checks in a row failed`) and, for the bot-check specifically,
  says it is the host's IP being challenged rather than a fault in this repo.

**`.dlstatus monitor on|off`** is the switch for an owner who wants silence: off stops the probe timer
as well (no point spending bandwidth on eight network probes every 20 minutes if nothing is reported).
Turning it back on clears the "already told them" record, so a source that died while alerts were off
is reported instead of staying silently broken.

The old state file (`{ "probe": true }`) is migrated in place; a legacy `false` is treated as already
reported, so upgrading does not re-announce an outage the owner has seen. Thresholds are overridable
with `DL_HEALTH_FAIL_THRESHOLD`, `DL_HEALTH_RECOVER_THRESHOLD`, `DL_HEALTH_ALERT_COOLDOWN_MS` and
`DL_HEALTH_MAX_ALERTS_PER_DAY`. Smoke test: `scripts/smoke-dlhealth.js`, 35 checks.

### 🔇 Outbound notification governor + readable status cache

**Fewer messages per command, on purpose.** WhatsApp scores a linked number on how much it pushes, and
one `.video` was costing three sends — a "⏳ Downloading…" thumbnail, the video, and a completion line.
None of the extra messages carried anything the user did not already have. The noise was concentrated
in exactly the commands people run repeatedly, which is the pattern that looks automated.

- **`lib/notify.js` (new)** classifies every outbound payload before it leaves the process:
  `essential` (media, menus, errors, usage hints — never touched), `progress`, and `completion`.
  Progress lines coalesce (one per 20s per chat); a completion notice is dropped when a deliverable
  already landed in that chat within 60s, because the media *is* the confirmation. Anything past the
  per-chat budget is queued and flushed as **one** merged digest, so nothing the user was going to
  learn is lost — it just arrives once.
- **Never suppressed:** media, documents, reactions, edits, deletes, status posts, newsletter posts,
  permission denials, errors, usage hints, and any notice carrying counts (`Sent 3/4`) or a failure.
- **`progress()` / `startTyping()`** give commands the zero-message way to say "working": a typing
  indicator, or one message that is *edited* as the job advances instead of five messages.
- **Commands trimmed:** `.video`, `.song`, `.music` and `.savestatus` now send one deliverable instead
  of two or three (2→1, 2→1, 2→1, 3→1). `.savestatus`' privacy reminder moved onto the media caption.
- Config lives in `data/notify.json`; `NOTIFY_ENABLED`, `NOTIFY_MAX_PER_CHAT`, `NOTIFY_WINDOW_MS`,
  `NOTIFY_PROGRESS_COALESCE_MS`, `NOTIFY_COMPLETION_GRACE_MS` override it per process.

**The status cache now says whose status it is.** The `📸 STATUS CACHE` listing printed `entry.number`,
and modern WhatsApp often addresses a poster by **LID** — an opaque digit string — so every row read
like a random number. The cache records the push name, the phone number and the LID, resolves LIDs
through the signal store, and prints `Name (+number)` with a `#N` handle:

```
 #1  Bilal Ahmed (+923007777777)
      1 item · last 17 Oct, 12:14
 #3  unknown contact (ID 998877…4332)
      1 item · last 17 Oct, 12:14
```

- `.status <ref>` and `.status clear <ref>` accept **any** form the listing shows: `#N`, phone number,
  LID, JID or contact name. Ambiguous names are reported with the candidates instead of guessed at, and
  a reference that matches nothing now says so instead of silently deleting zero rows.
- **Existing caches are migrated, not discarded.** Entries written by the old version are normalised on
  read (a LID stored in `number` is demoted to `lid`) and `backfill()` resolves their name and number,
  so an already-populated cache becomes readable.
- **Fixed:** statuses were timestamped from `key.messageTimestamp`, which does not exist in Baileys —
  the value lives on the message. Every entry was therefore stamped with its *arrival* time, so a
  backlog delivered on reconnect reset the 24h retention clock.
- Smoke tests: `scripts/smoke-notify.js` (45 checks) and `scripts/smoke-status.js` (50 checks), both
  wired into `npm test`.

### 🔀 Provider routing — Gemini for speech, OpenAI for auto-reply (v2.4.0)

**Chat is now Groq → OpenAI-compatible.** Gemini was removed from the chat chain because the model it
pointed at, **`gemini-2.5-flash`, is no longer served to new accounts** — every call was returning null
and the fallback had been silently dead. `chatGemini` and `chatGeminiVision` (`.study` on scanned PDFs)
were both using it; they now use the current `geminiNative.model`.

**Speech now runs on Gemini, in both directions:**

- **Text-to-speech is new.** `textToSpeech()` uses `gemini-3.8-flash-tts` and returns **`audio/wav`**
  (verified live), so no PCM packing or container work is needed. `.tts` uses it and falls back to the
  `gtts` path that was previously the *only* provider.
- **Speech-to-text** is now Gemini (inline audio on `gemini-3.8-flash`) → Groq Whisper.
- **Verified round-trip:** `textToSpeech()` produced a 221 KB WAV in 3.9 s, and `speechToText()`
  transcribed the phrase back correctly.

**Groq cannot be the TTS fallback — there is nothing there to fall back to.** `playai-tts` has been
**decommissioned**, and the account lists 11 models with no speech synthesis among them. The TTS
fallback is therefore `gtts` (keyless), and `aiConfig` documents why so nobody re-tries it.

**`.autoreply` runs on the OpenAI-compatible endpoint only** — no Groq, and not the shared chain — so a
Groq outage or rate limit cannot silently change which model is speaking in your chat. A test asserts
`chatGroq` and `chat()` are never called from it.

**Voice notes are transcoded.** Gemini returns WAV; WhatsApp voice notes want OGG/Opus, so `.tovoice`
converts via ffmpeg (`libopus` confirmed present). If the conversion fails the clip is still sent — just
as a normal audio message rather than a voice-note bubble. Losing the bubble beats losing the speech.

**Config:** new `geminiNative` block. It is named that way on purpose — `scripts/smoke-ai-config.js`
guards against a legacy `aiConfig.gemini` provider export coming back, and reusing the name broke that
check. `speech.stt` / `speech.tts` carry the routing; `speech.provider` and `speech.model` are retained
for backward compatibility. Smoke test: **53/53**.

**A note from testing:** Gemini STT returned a transient *"currently experiencing high demand"* during
the live run, and the fallback to Groq caught it without the caller noticing. That is the chain doing
exactly its job.

### 🤖 `.autoreply` — let the AI answer every message in a chat (v2.4.0)

A `.chatbot` command already existed, but it only answers when the bot is **mentioned or replied to**,
and it is `groupOnly`. What was missing was a way to switch the AI on for a chat and have it hold up
that side of the conversation by itself.

| Command | Effect |
| --- | --- |
| `.autoreply on` | the AI answers **every** message in this chat |
| `.autoreply on 923701609799` | answers **only that one person** in this chat |
| `.autoreply off` | stops |
| `.autoreply` | shows whether it is on here, and who it is answering |

Works in **DMs as well as groups** — unlike `.chatbot`, which is group-only. **Owner-only**, because it
speaks with the account's voice.

**Deliberately a separate setting from `.chatbot`.** Sharing one flag between "answer when mentioned"
and "answer everything" would mean switching on a mention-bot and getting a chatterbox. Separate
storage key (`userGroupData.autoReply`), separate command.

**Safety rails, every one deliberate:**

- **Never answers its own messages** (`fromMe`) — that is how bots end up in a loop with themselves.
- **Commands keep working.** The hook only runs on messages that do *not* start with the prefix, so
  `.ping` and friends are untouched.
- **One reply in flight per chat.** A burst would otherwise fire several parallel AI calls and answer
  them out of order. Overlapping messages are dropped rather than queued.
- **Bounded memory:** 12 messages of context per chat, and only 50 chats remembered, so a bot left
  running for weeks cannot grow this without limit.
- **A provider failure is not an error.** If every AI provider fails, the message is simply left
  unanswered — no error spam in the chat.
- **`.chatbot` and `.autoreply` cannot both answer the same message:** if auto-reply handled it, the
  chatbot hook is skipped.

**The persona is honest.** The prompt tells the AI to reply in the person's own language and keep it to
a line or two, but explicitly **not** to claim it is human when asked directly. (The older `.chatbot`
prompt says the opposite — flagged here rather than silently changed.)

**Tests:** 20 assertions with the config store and AI provider stubbed — off by default, replies when
on, `fromMe` ignored, empty text ignored, the single-person filter including device suffixes, DM
support, a provider returning null and one throwing, the in-flight guard, and history bounding.

### 👤 `.getdp` could not find a picture that plainly exists (v2.3.5)

`.getdp <number>` answered *"Profile picture not found for this user"* for a contact whose picture is
visible in the chat list. The lookup was simply too narrow — it made exactly **one** attempt, and that
attempt was the least likely one to succeed.

1. **It only ever asked for `image`.** WA Web itself requests `preview` (the thumbnail), and a
   privacy-gated picture frequently answers for `preview` while refusing `image`.
2. **It only ever asked with a `@s.whatsapp.net` (PN) JID.** Baileys 7 moved to LIDs, and the docs are
   blunt about it: *"Don't try to 'restore' PN JIDs. Migrate your application logic to LIDs — PNs are
   less reliable going forward."* A PN-only lookup can come back empty while the picture is perfectly
   visible in the app.

**Fixed:** a new `fetchProfilePicture()` resolves PN → LID via
`sock.signalRepository.lidMapping.getLIDForPN()`, then tries **LID→image, LID→preview, PN→image,
PN→preview**, returning the first URL that lands. Every failure is swallowed on purpose — one
combination failing says nothing about the next — and it degrades safely when `lidMapping` is missing.

**The error message is now honest.** "Not found" implied no picture existed. It usually does exist; it
is simply not shared with this account. The reply now says that, and names the real cause (privacy set
to *My contacts* or *Nobody*, and this account is not on their list).

- **Tests:** 13 assertions against a fake socket — LID-first ordering, the preview fallback, exhausting
  all four combinations, returning null instead of throwing, working with no `lidMapping`, and the
  number/JID helpers (`+92 341 7360554` parses, device suffixes strip).

### 📸 `.status` — records live, logs captures, and no longer drops your own statuses (v2.3.4)

`.status <number>` answered "Nothing cached" for a contact whose status was plainly visible on the same
account. Two separate things were going on, and **neither was a broken command**:

1. **Statuses are captured LIVE.** The cache itself only arrived in v2.3.3, so a status posted hours
   earlier could never have been in it — and nothing can backfill one. The empty-cache reply said
   nothing about this, so it read as a failure.
2. **A status posted by THIS account was being silently dropped.** Such a message arrives with
   `fromMe: true` and **no `participant`**, so the poster JID resolved to `status@broadcast` and
   `captureMessage()` returned early. Since the bot runs on the owner's own number, that is precisely
   the case you would test with — and it could never work.

**Changes:**

- **Fixed:** a `fromMe` status is now attributed to the account itself instead of being skipped.
- **Every capture is logged:** `[statusCache] saved image status from 923… (48213 bytes)`. Without a
  line like this there is no way to distinguish *"no status has arrived"* from *"the capture path is
  broken"* — both present as an empty cache from inside the chat.
- **The empty-cache replies now lead with the live-only rule** (and the 24h expiry), so the next person
  to hit this gets the actual answer instead of a guess.
- **Tests:** 6 assertions — another person's status, the account's own status, a status with no poster
  at all (still skipped), and the resulting contact list.

**Correction to an earlier note:** this was first blamed on the poster's status-privacy audience. That
was wrong for this setup — the bot runs on the owner's own number, so it *is* in the audience of
everyone whose status the owner can see. The real cause was timing plus the `fromMe` gap.

### 🔐 `.update` no longer wipes `.env` on a non-git panel (v2.3.3)

**The bug.** `.update` has two paths, and only one of them was protecting credentials.

- **Git mode** backs up runtime state and restores it afterwards, so `.env` is safe — it is listed in
  `RUNTIME_BACKUP_PATHS`.
- **ZIP mode** (used when the panel is *not* a git checkout) copies the repo tree file-by-file and calls
  **neither** helper. Its only protection is its own preserve list — and **`.env` was not on it.**

So on a ZIP-mode panel, `.update` copied the repo's **placeholder** `.env` over the real one and silently
wiped every credential in it: all AI provider keys, `CLOUDFLARE_*`, and `WARP=1`. This is the same
failure that previously killed a working WARP tunnel between two boots — the git-mode half was fixed
back then, but the ZIP-mode half was missed.

- **Fixed:** `.env` added to the ZIP preserve list, which is now a named, exported constant
  (`ZIP_PRESERVE_PATHS`) so it can actually be tested.
- **Proved in both directions.** With the old list, a panel `.env` containing real credentials is
  replaced by the repo's empty one — credentials gone. With the new list it survives byte-for-byte,
  `WARP=1` and keys intact, while `.env.example`, `index.js` and `settings.js` still update normally and
  `data/`, `session/` and `baileys_store.json` stay preserved.
- **Documented the trap.** `RUNTIME_BACKUP_PATHS` and `ZIP_PRESERVE_PATHS` are separate lists and will
  **not** warn you if they drift apart. Both now carry a comment saying so, and a test asserts every
  backup path (except `settings.js`, which ZIP mode patches deliberately) is also a preserve path.
- **Tests:** 12 assertions covering credential survival, that documentation and code still update, and
  the two lists staying in sync.

### 🖼️ Cloudflare image generation actually works now — the request body was being rejected (v2.3.2)

**The bug was never the token.** `generateWithCloudflare()` sent `num_steps`, `width` and `height`.
Workers AI's `flux-1-schnell` now **rejects unknown properties outright**:

```
5006  AiError: Bad input: Additional or unevaluated properties
      '/num_steps, /width, /height' at '/' not allowed
```

So the provider failed on **every single call, even with a perfectly valid token** — which made it look
like an authentication problem and sent us chasing tokens and account IDs instead.

- **Fixed:** the body is now `{ prompt, steps: 4 }`. `steps` is the only tuning key it accepts; output
  size is fixed by the model. (`num_steps` is rejected too — it is not an alias.)
- **Verified:** 1024×1024 JPEG in **3.2 s**, no watermark. It now wins the chain on the first attempt
  instead of falling through to AI Horde (13 s, 512×512).

**Clearer failure message.** Cloudflare returns code `10000 "Authentication error"` for *both* a bad
token and a token that merely lacks the Workers AI permission, so the log was actively misleading. A
`403` now says the token is valid but not authorised for Workers AI, and names the two things to check
(`CLOUDFLARE_ACCOUNT_ID` and the token's `Account → Workers AI` permission).

**Two gotchas worth keeping:**
- **A wrong Account ID returns the identical `10000` error as a missing permission.** The two are
  indistinguishable from outside — read the Account ID off the dashboard, never infer it.
- **An empty `GET /accounts` does not mean a broken token.** Listing accounts requires *Account
  Settings: Read*, which a Workers-AI-only token legitimately does not have.

### ⚙️ Memory watchdog is now a setting, default 600 MB (v2.3.1)

`index.js` restarted the bot whenever Node's RSS crossed a **hardcoded 400 MB**. That number was tuned
for a small panel; on a 3 GiB host it capped the bot at roughly **13% of the available RAM**, which
turns a healthy bot into a restart loop under real load.

- **New `settings.maxRssMb`** — default **600**, override with `MAX_RSS_MB` in `.env`. Raise it on a
  roomy host or lower it on a tiny one without a code change and a push.
- **`0` or unset falls back to 600** rather than disabling the guard, so a stray empty value cannot
  silently remove the safety net.
- **The log line is now useful.** It reports the limit *and* the actual usage —
  `⚠️ RAM too high (>600MB, at 712MB), restarting bot...`. It previously named the threshold but not
  where the process actually was, which made the restart look arbitrary.
- Documented in `.env.example` under *Runtime tuning*.

**Not the same number:** the panel's "used memory" and Node's RSS are different things. The guard reads
`process.memoryUsage().rss` — this process only — while the panel's figure includes the OS and every
other process in the container. A container showing 439 MiB does not mean Node is near 400.

### 📸 `.status <number>` — private status saver, and view-once confirmations moved to the DM (v2.3.0)

**`.status <number>` — new.** Saves a contact's WhatsApp status to your DM, privately.

- WhatsApp **pushes** statuses; there is no fetch-on-demand call. `sock.fetchStatus(jid)` is a trap —
  it returns the profile *about* text, not the story. So the only way an on-demand command can work is
  to have recorded the status when it arrived. **`lib/statusCache.js`** now does exactly that, hooked
  into `handleStatus` in `main.js` ahead of the autostatus handler.
- **Never marks the status viewed.** `readMessages()` is what sends the "seen" receipt, and this path
  deliberately never calls it — so the poster never sees that the bot looked. (`.autostatus on` does the
  opposite; the two are independent on purpose.)
- **Everything goes to the DM** — media and confirmation alike — and the target is resolved through the
  new `lib/dmTarget.js`, which can never return a group JID.
- Also: `.status` lists what is cached (contacts, counts, disk use); `.status clear [number]` wipes it.
- **Bounded on purpose:** newest 5 per contact, 30 MB per item, 150 MB total, oldest pruned first with
  the files deleted. Status media lands on disk, so without caps a busy feed would quietly fill the panel.

**View-once confirmations now go to the DM.** Replying "save" to a media in a group used to post
"📥 Saved to your DM." **into the group** — telling everyone what the owner had just kept, which defeats
the entire point of pulling the media out of there. The confirmation now goes to the DM and nothing is
posted back to the source chat. When the trigger is typed in the DM itself it says "📥 Saved." there,
which is accurate.

**`.savestatus` review — the name was lying.** It never saved anybody's status: statuses cannot be quoted
from a normal chat, so it only ever handled the media you replied to or forwarded. Two fixes:

- Description and usage now say what it actually does, and point at `.status <number>` for a real status.
- It could not see **view-once** media at all. A quoted view-once arrives as
  `{ viewOnceMessageV2: { message: { imageMessage } } }`, so looking for `imageMessage` on the wrapper
  found nothing and it reported "reply to an image, video or audio". It now unwraps the envelope first.

**New `lib/dmTarget.js`.** `resolveDmJid()` is the single place that answers "where should this private
send go?". `senderId` is `participant || remoteJid` (`main.js`) and is **not** a DM: a reply from the
owner's own linked device carries no `participant`, so it collapses to the chat — and `fromMe` bypasses
the owner gate, making that path reachable. A group JID is never returned. Both `.status` and the
view-once saver use it so the two cannot drift apart.

**Tests:** 24 assertions — command registration and alias collisions (deduped by command identity, since
`loadCommands()` keys the Map by name *and* alias), envelope unwrapping, prune caps, DM-target
resolution, and the `savestatus` view-once fix. Plus an end-to-end capture test: a `status@broadcast`
upsert is recorded, a re-delivered upsert is not duplicated, a non-status message is ignored, and
`clear()` empties it.

### 🐛 View-Once → DM hijacked ordinary replies, and could leak media into a group (v2.2.1)

**The bug:** replying **"Nice"** to a media message — an ordinary compliment — made the bot forward
that media and post **"📥 Sent to your DM."** Nobody asked it to. Two separate defects combined.

**Cause 1 — the trigger list was full of normal conversation.** It accepted
`good, nice, save, dm, send, keep, download, lovely, cool, wow, fire, beautiful, amazing, love, yes, yep`
and `❤️ 👍 😍 🔥 🥰 ✅ ⭐ 💖 💯`. The comment claimed exact-matching "avoids false positives like
*that's good*" — but it never guarded against the far more common case of simply replying *"nice"*.
Any of those words, in reply to **any** media in **any** chat, silently triggered a save.

**Cause 2 — the "DM" could resolve to the chat itself, or to a group.** The target was
`const dmJid = senderId`, and `senderId` is `message.key.participant || message.key.remoteJid`
(`main.js:135`). A reply sent from the owner's **own linked device** carries **no `participant`**, so
`senderId` collapses to the chat JID — and in a group that is the **GROUP**. That path is reachable
because the owner gate is `message.key.fromMe || senderIsOwnerOrSudo` (`main.js:189`), and `fromMe`
passes unconditionally. Result: the media is posted **publicly into the group** while the bot announces
it went to the DM. The confirmation was a lie, and the module's whole stated purpose — getting the
media *out* of the group — was inverted.

**The fix:**

- **Triggers narrowed to explicit save-intent only:** `save, dm, keep, download, savethis, sendme` plus
  `📥` and `💾`. Every removed word was ordinary conversation. A trigger has to be something a person
  would never type by accident.
- **New `resolveDmJid()`** — the single place that decides where media lands. It **never** returns a
  group JID, returns the account's own chat for a `fromMe` reply, and strips the `:device` suffix
  (`923701609799:12@s.whatsapp.net` → `923701609799@s.whatsapp.net`). If it cannot resolve a safe
  target it sends nothing rather than guessing.
- **The confirmation no longer lies.** When the trigger was typed inside the DM itself the media has
  simply appeared in that chat, so it says **"📥 Saved."**; otherwise **"📥 Sent to your DM."**
- Help text updated (`commands/general/viewonce.js`) and the call-site comment in `main.js` now warns
  that `fromMe` messages carry no `participant`.
- **Tests:** 41 assertions — the 24 former noisy triggers must *not* fire, the 11 real triggers must
  fire, and DM resolution is checked for `fromMe`-in-group, group-JID refusal, in-DM reply, device
  suffix, and `@lid`.

### 🖼️ Image generation — chain repaired, AI Horde added (v2.2.0)

**The bug:** `.imagine` was returning **watermarked** images. The watermark was Pollinations' — meaning
the chain had fallen through *two* providers to reach the last resort. All three were broken:

- **Gemini `gemini-3.1-flash-image` was dead as primary.** Every Gemini image model
  (`gemini-3.1-flash-image`, `-flash-lite-image`, `gemini-2.5-flash-image`, `gemini-3-pro-image`)
  returns `429 — limit: 0 input tokens per minute on Free Tier`. Image output is **paid-only** on
  Gemini, so as primary it burned 1–3s on every call and *always* failed. Verified against all four
  models.
- **Cloudflare returned `401 Authentication error`** — the stored `CLOUDFLARE_API_TOKEN` is dead.
  The account ID and `flux-1-schnell` model are fine; only the token needs replacing.
- **Pollinations is now paywalled.** Uncached generations return `402 Payment Required` carrying an
  x402 challenge — **$0.01 USDC per image**. Only cached prompts still answer free, and
  `nologo=true` no longer suppresses the watermark.

**The fix:**

- **New provider: AI Horde** (`stablehorde.net`) — crowd-sourced, genuinely free, **needs no key at
  all**. Anonymous requests use the documented ten-zeros key; `settings.hordeApiKey` is optional and
  only buys queue priority. Async submit → poll → fetch, with a 90s deadline so a command can never
  hang, and the job is cancelled on early exit so it never squats on a worker slot.
- **Chain reordered to what actually works:** Cloudflare → **AI Horde** → Pollinations → Gemini.
  Gemini is now *last* so a free-tier key never costs a wasted round-trip before a working provider.
- **Anonymous requests are sized for the kudos rule.** Anonymous clients start at **-50 kudos** and
  the Horde *rejects* anything over 600×600 or an equivalent sampler budget
  (*"This request requires 20.03 kudos to fulfil"*). The anonymous path therefore asks for
  **512×512 @ 20 steps**; a registered key with kudos gets 1024×1024 @ 25. A rejected 1024 request is
  worth less than a delivered 512 one.
- **`nsfw: false` + `censor_nsfw: true`** — the Horde's model list is heavily NSFW/anime, and this bot
  posts into arbitrary chats, so it must never be routed there. A censored placeholder is treated as
  a failure and falls through.
- **`settings.hordeApiKey`** added (env `HORDE_API_KEY`, optional).
- **Verified end-to-end** through `generateImage()` — 512×512 WebP in ~13s, no watermark.

**Note for local runs:** the repo `.env` has `GEMINI_API_KEY`, `CLOUDFLARE_ACCOUNT_ID` and
`CLOUDFLARE_API_TOKEN` **empty**, so a local run skips both silently and lands on AI Horde. The real
credentials live only on the panel. A dead-but-present Cloudflare token is *not* skipped — it is
tried and 401s — so refresh it in the Cloudflare dashboard to get the faster primary back.

### 📖 `.dictionary` — new (Free Dictionary API, keyless)

- **New `commands/utility/dictionary.js`** — `.dictionary <word>` (aliases `.dict`, `.define`, `.meaning`)
  looks up an English word on the **Free Dictionary API** (dictionaryapi.dev) and returns definitions,
  phonetics, example sentences, synonyms and antonyms in the standard boxed card. It also sends the
  **pronunciation audio** as a separate WhatsApp audio message when the API provides one.
- **No API key, no `.env` entry.** The API is free and keyless (community-run, best-effort), so it slots
  in beside `.ddg` — another zero-config public-API command — rather than needing a credential.
- **Word-not-found is handled, not treated as an error.** A 404 (or any non-array body) returns a clean
  *"not found"* card instead of a stack trace; other failures get the generic lookup-failed message.
- **Long replies are split safely** (`style.splitLong`, 3500-char chunks) so a word with many senses still
  arrives intact.
- Source/inspiration: freeapihub.com/apis/free-dictionary-api.
- **Bumped to v2.1.5.**

### 📖 `.quran` — new (Al Quran Cloud, keyless, with recitation audio)

- **New `commands/islamic/quran.js`** — `.quran <surah>` (or `.quran <surah>:<ayah>`, aliases
  `.surah`, `.ayah`) looks up the Quran on **Al Quran Cloud** (free, no key). It returns the Arabic
  (Uthmani) text with the Muhammad Asad English translation, boxed per the standard card style.
- **Recitation audio.** For a single ayah (`.quran 2:255`) the ayah's recitation MP3 is sent as a
  separate WhatsApp audio message; for a whole surah the full-recitation URL is linked in the header
  (a full surah MP3 is large, so it is a link, not an auto-send).
- **Robust fetching.** Two single-edition calls (`quran-uthmani`, `en.asad`) run in parallel via
  `Promise.allSettled`, so the command still works if the translation edition is briefly unavailable
  (Arabic-only), and avoids the multi-edition URL-format ambiguity. A 404 / non-200 → clean
  *"not found"* card; other failures → generic lookup-failed.
- **Long surahs are windowed.** Surahs longer than 40 ayahs render the first 40 with a pointer to
  `.quran <surah>:<ayah>`, so a 286-ayah surah does not flood the chat.
- New `islamic` command category (auto-discovered by the loader, like the others).
- Source: freeapihub.com/apis (the full directory the user pointed at); this was the clear keyless
  standout for the bot's audience.
- **Bumped to v2.1.6.**

### 🍔 `.food` and 🔎 `.anime` — two more keyless APIs (from the freeapihub directory)

- **`.food`** (`commands/fun/food.js`) — sends a random food photo from **Foodish** (free, no key).
  `.food <category>` (pizza, dessert, biryani…) picks a category; an unknown category falls back to a
  plain random image instead of erroring. Sent as a WhatsApp image with a caption.
- **`.anime`** (`commands/anime/animesearch.js`) — searches anime by title on **Kitsu** (free, no key)
  and returns the top 3 matches: title, type, status, episode count, ★ rating and a truncated synopsis,
  plus the #1 result's poster image. Kitsu is JSON:API, so the request sends `Accept:
  application/vnd.api+json` (otherwise it answers 406).
- Both are keyless like `.ddg` / `.dictionary` / `.quran` — no `.env` entry needed.
- **Note:** the existing `commands/anime/anime.js` is `.animu` (reaction stickers) — unrelated; `.anime`
  is a new search command in a separate file, no name clash.
- Source: user picked Foodish + Kitsu Anime from the freeapihub catalog.
- **Bumped to v2.1.7.**

### 🎬 `.gif` — attribution added, and it explains itself when unconfigured

- **Added the "Powered by GIPHY" attribution** Giphy's terms require. Results were previously sent with
  no attribution at all, which is a terms requirement rather than a cosmetic detail.
- **A missing or placeholder `GIPHY_API_KEY` now says so.** Previously the request went out with the
  committed `YOUR_GIPHY_API_KEY` placeholder, Giphy answered 401, and the user got a bare
  *"Failed to fetch GIF. Please try again later."* — which pointed at nothing they could fix. It now says
  where to get a free key and what to set.
- **401/403 and 429 are handled distinctly** instead of one generic failure: a rejected key tells you to
  check the key (beta keys are refused on some endpoints), and a rate-limit hit says beta keys are limited
  and suggests a production key.
- Also added a 20s request timeout. The MP4 rendition + `gifPlayback` behaviour is unchanged — WhatsApp
  needs MP4 or the animation arrives broken.
- **Bumped to v2.1.4.**

### 🧹 Env cleanup, WARP enabled, credits

- **`.env` cleaned up.** Dropped the leftover inline placeholder text; every entry is now a bare
  `KEY=` with a section header. Added the API keys the code actually reads that were missing
  (`OPENAI_*`, `TMDB_API_KEY`, `NASA_API_KEY`, `PIXAZO_API_KEY`, `SPORTSDB_KEY`, `TRACE_MOE_API_KEY`,
  `NEXORACLE_API_KEY`) and kept the requested ones (`TELEGRAM_BOT_TOKEN`, `GIPHY_API_KEY`). Removed
  nothing the bot reads — the list was checked against `process.env.*` usage across the source.
- **`WARP=1` is now the default in the template**, so a fresh clone gets a working YouTube path out of
  the box on an IP-blocked host. Enabling it downloads the usque binary (checksum-verified) and
  registers a free Cloudflare account, accepting Cloudflare's ToS on the user's behalf — that is now
  stated plainly in the file rather than buried in `lib/warpProxy.js`.
- **Credits section added** to `.env`: naming/layout follows comparable Baileys bots (Knightbot-MD,
  Shadow-style); usque (Diniboy1123, MIT) credited for the WARP integration.
- **No third-party keys were added.** Values are placeholders only; real credentials stay in the
  server's `.env`, which `.update` preserves. See the note below on why.
- **Dependencies audited, not removed:** 15 of 49 declared packages are unreferenced in source, but
  `libsignal`/`ws` arrive via Baileys and the rest cannot be runtime-verified from here, so
  `package.json` is unchanged rather than risking the WhatsApp transport.
- **Bumped to v2.1.3.**

### 🔐 `.update` no longer wipes your `.env` (and `.env` ships with placeholders)

- **Fixed: an update silently destroyed the panel's real `.env`.** `.update` backs up runtime state with
  `RUNTIME_BACKUP_PATHS` — but that list was `['data', 'baileys_store.json', 'settings.js']`, and **`.env`
  was not on it**. Because the repo now ships a tracked `.env`, `git reset --hard` checked that out over the
  server's copy and wiped every credential in it. This is what made a working WARP tunnel vanish between two
  boots: `WARP=1` was in `.env` one boot, gone the next.
- **`.env` is now backed up and restored across updates**, so config (and any key in it) survives. Locked in
  by a test so it cannot silently regress.
- **The committed `.env` now ships with placeholder values** — every key listed, no real secrets — so it
  works as a starter template for a fresh clone. `.env.example` remains the fully documented version.
- **Bumped to v2.1.2.**

### 🔧 WARP tunnel: fix connect timeouts (DNS) and stop proxying what isn't blocked

- **Fixed: every request through the WARP tunnel timed out.** On the panel the tunnel came up fine
  (`Connected to MASQUE server`) yet yt-dlp reported `Connection ... timed out (connect timeout=20)` for
  **both** YouTube and SoundCloud — a connect-stage failure, not a YouTube block. Cause: usque's `socks`
  mode sends DNS **through the tunnel** (9.9.9.9, default 2s), and when that can't resolve, every SOCKS
  connect hangs until the client gives up. YouTube's error was a giveaway: it went from
  `Sign in to confirm you're not a bot` (IP block) to `timeout`, i.e. it never reached YouTube at all.
  The proxy now runs with **`-l --system-dns`** so names resolve with the host's own resolver.
- **`--always-reconnect`** added: usque dropped the tunnel when idle and only reconnected on the next
  outbound request, so the first request after a quiet period paid for a fresh handshake — and often
  timed out waiting for it.
- **The tunnel is now used for YouTube only.** With `PROXIES` set, *every* yt-dlp call was proxied, which
  broke SoundCloud (it worked direct, then started timing out) and wasted tunnel bandwidth on traffic that
  was never blocked. Non-YouTube hosts stay direct; only the actually-blocked host uses the tunnel.
- **Bumped to v2.1.1.**

### 🏷️ Versioning — the bot now reports what it is running

- **The version is bumped on every push**, and `settings.js` + `package.json` are kept **in sync**
  (they had drifted apart: `1.0.0` vs `2.0.0`). Policy: patch = fix, minor = feature, major = breaking.
- **`.dlstatus` now leads with the version** (`🤖 Optimus Bot v2.1.0 · commit 9cf6b12`) so the operator
  can confirm the panel is running the pushed code before trusting any of the probes below.
- **It also prints the short git commit** (`settings.gitCommit`, read once at load, falls back to
  `unknown` when there is no `.git`, so it can never break startup). A version number alone cannot prove
  `.update` actually landed — the commit hash can.
- The version was already shown in `.alive`, `.ping`, `.uptime` and the startup banner; the banner now
  includes the commit too.
- **Bumped to v2.1.0.**

### 🌐 Free WARP tunnel for IP-blocked hosts (opt-in, `WARP=1`)

- **New `lib/warpProxy.js`** — a **free, unlimited** way to get YouTube working on a host whose IP is
  blocked, with **no residential proxy and no root**. It runs [usque](https://github.com/Diniboy1123/usque)
  (a userspace Cloudflare WARP / MASQUE client) as a local SOCKS5 proxy. Cloudflare's egress IPs are **not**
  blocked by YouTube (verified: yt-dlp downloads through WARP), and because usque needs no TUN device or
  root, it works inside an unprivileged Pterodactyl container where the official `warp-cli` cannot.
- **Opt in with `WARP=1` in `.env`.** On first start it (1) downloads the right usque build for the host,
  (2) **checksum-verifies** it against the published `checksums.txt`, (3) extracts it with a dependency-free
  ZIP reader (no system `unzip`), (4) registers a free Cloudflare account — accepting Cloudflare's Terms of
  Service on your behalf — and (5) starts the SOCKS5 proxy and points the bot at it via `PROXIES`.
- **The proxy is bound to `127.0.0.1` only** (usque's default is `0.0.0.0`); it is never exposed on a
  shared host. It auto-restarts if it dies, so the bot does not silently lose YouTube again.
- **Registration is now robust.** `register` answers the Terms-of-Service prompt by watching the output
  stream (instead of the earlier `spawnSync` that swallowed the error), and **retries up to 4× on transient
  network failures** (`unexpected EOF`, timeouts, resets) with a clear manual-fallback message — a single
  flaky attempt no longer kills bot startup. Verified: the prompt is answered and output is captured (the
  `unexpected EOF` seen in some egress environments is a network quirk, not a code defect).
- **Escape hatches:** `WARP_PORT` (default `1080`) for a different local port, and `WARP_HTTP2=1` to force
  HTTP/2-over-TCP when a host blocks the default UDP/QUIC tunnel.
- **WARP is owned by `index.js`, not `bootstrap.js`.** The panel launches the bot via `npm start`
  (`node index.js`), where bootstrap's WARP startup was never reached — so `WARP=1` was silently ignored.
  WARP now starts inside the bot process itself, so it works no matter how the bot is launched
  (`npm start`, the panel's start command, or `node bootstrap.js`, which only spawns the bot). bootstrap's
  duplicate block was removed to avoid two processes racing for port 1080.
- **`settings.proxies` is now a live getter** that reads `process.env.PROXIES` at call time. Previously it
  was cached at module load, so a proxy assigned *after* `settings.js` was required (which is exactly when
  the WARP tunnel sets `PROXIES`) was never seen by yt-dlp. Now yt-dlp picks up the tunnel on its next call.
- The failure is non-fatal — the bot starts without the tunnel and YouTube stays blocked, rather than crashing.
- `/.warp/` is gitignored (the binary + the free account config it registers).
- **Tests:** `__tests__/warp-proxy.test.js` — asset selection per platform/arch, the ZIP reader (stored +
  deflated + missing-entry + non-zip), proxy-URL format, the register-retry decision, and `waitForPort`
  against a real local TCP socket.

### 🩺 RapidAPI fallback for IP-blocked hosts

- **New `lib/rapidApi.js`** — a **last-resort** YouTube fallback for hosts whose IP is blocked. yt-dlp
  fetches from *this* host's IP; on a flagged datacenter IP every client is refused, and no client, cookie
  or plugin choice fixes that. This service fetches from **its own** IPs, so it works where yt-dlp cannot —
  it even returned a video yt-dlp reported as *"unavailable"* (region-restricted).
- Wired in **only after yt-dlp fails**, in both `lib/ytAudio.js` (`.song`, `.music`) and
  `commands/media/video.js` (`.video`). Verified against a live response: 21 video tracks and 12 audio
  tracks for a real video.
- **Video is capped at the best *muxed* mp4** (often 360p) because that path has no ffmpeg merge step, and
  WhatsApp cannot play a video-only stream. Audio prefers an m4a track for a clean mp3 transcode.
- **Configured via `RAPIDAPI_KEY`** (in `.env`, never the repo). `RAPIDAPI_HOST` is optional.
- **The caveats are documented rather than hidden:** the free tier is **100 requests/month** (about three a
  day), so this is a safety net and not a primary source; it is a third-party dependency and will
  eventually rot, as the three before it did; and it only exists because a proxy costs money.
- **Tests:** `__tests__/rapidapi.test.js`, 15 assertions against a captured-response fixture.

### 🎵 TikTok

- **Expired short links now say so.** A TikTok short link (`vt.`/`vm.`) that has expired 302-redirects to
  **`https://www.tiktok.com/?_r=1`** — the homepage. yt-dlp then fails with
  `Unexpected response from webpage request`, which tells the user nothing. `.tiktok` now resolves the
  redirect itself first: an expired link gets a plain *"that link is invalid or has expired"*, and a valid
  one is handed to yt-dlp as the canonical URL so it skips a redirect hop. Non-short URLs are passed
  through untouched with no extra request.
- **Tests:** `__tests__/tiktok-link.test.js`.

### 🔬 `.ytdiag` — find out which YouTube client works from this host

- **New owner command.** "Sign in to confirm you're not a bot" is an IP problem, but that does not mean
  nothing can be done — YouTube tolerates different player clients differently depending on the IP. Rather
  than guessing, `.ytdiag` probes each client (`default`, `mweb`, `tv`, `web_safari`, `ios`, `android_vr`)
  against a video and reports which actually work **here**, plus the yt-dlp version, its path, and whether
  a PO-token plugin is available.
- **The answer is decisive:** if some client works, pin it and the bot works with no proxy; if nothing
  works — not even the default — the IP is blocked and a proxy is the only remaining fix.
- **`.ytdiag` now compares IPv4 and IPv6, and `YTDLP_EXTRA_ARGS` exists to act on it.** A host blocked on
  one address family is often fine on the other — they are different addresses — and that is a **free**
  fix, so it is tested before anyone buys a proxy. If IPv6 works while IPv4 does not, the command says so
  and tells you to set `YTDLP_EXTRA_ARGS=-6`.
- **New `YTDLP_EXTRA_ARGS` env var** — whitespace-separated arguments applied to every yt-dlp call, so a
  host can apply a fix without waiting for a code change. Documented in `.env.example`.
- **`.ytdiag` also tests a configured proxy.** When the direct sweep fails, the question becomes "would
  a proxy fix this?" — so if `PROXIES` is set, one probe is run through it and reported (credentials
  masked). The conclusion now distinguishes three cases: a client works directly / the proxy works / neither
  works, in which case it says plainly that a **datacenter** proxy won't help either and a residential one
  is needed.
- **`PROXIES` is now properly documented in `.env.example`**, including the part that costs people money:
  free and cheap proxy lists are datacenter IPs, already abused and already blocked — residential or mobile
  is what works.
- `.ytdiag <url>` probes a specific video instead of the built-in stable one.
- **Measured while building it:** the default client took **6.9s** and `mweb` **33.7s** on the same video
  (mweb round-trips to the PO-token provider). Worth knowing on a slow panel, and why the per-client
  timeout is 45s rather than something tighter.
- **Tests:** `__tests__/ytdiag.test.js`.

### 🎬 YouTube downloads on hosts without Python

- **The bot-check error is now explained instead of misdiagnosed.** `Sign in to confirm you're not a bot`
  was reported to users as *"it may be private, age-restricted, or region-locked"* — three things it is
  not. It means **YouTube distrusts this server's IP**, which is normal on a datacenter host and has a
  known fix. Other yt-dlp failures — no formats, unavailable, private, age-restricted, not installed —
  get their own messages too, and the raw yt-dlp reason is captured rather than discarded.
- **The bot-check error now carries the setup steps, for people who are not technical.** "Run .dlstatus" is
  useless advice to someone who does not know what RapidAPI or an `.env` file is. The message now names
  `rapidapi.com`, the free plan, the exact line to add (`RAPIDAPI_KEY=…`) and where to put it — and when a
  fallback *is* configured it says the failure is unexpected instead, so nobody is sent on a pointless
  signup. 17 assertions cover it.

- **Fixed: `.video` / `.song` failing with "Sign in to confirm you're not a bot" on a host with no Python.**
  The bot pinned `youtube:player_client=mweb`, which *requires* a PO token. That token is produced by a
  **Python** plugin, so on a Python-less host the client was pinned with no way to satisfy it, and YouTube
  returned no usable formats at all. Measured with the standalone yt-dlp against a real video: `mweb` →
  `Requested format is not available`; yt-dlp's own default clients → a working `googlevideo` URL. mweb is
  now only pinned when a PO-token plugin can actually serve it (`ytdlp.potPluginPossible()`), with
  `YTDLP_FORCE_MWEB=1` / `YTDLP_NO_POT_PLUGIN=1` overrides.
- **New `ytdlp.diagnose()`** — reports the resolved binary path (PATH entries resolved to a real file),
  existence, size, execute bit, platform/arch, libc, TMPDIR, exit code and full stderr. This is what turns
  a bare "yt-dlp is not installed" into an actual reason.
- **TMPDIR is now set for every yt-dlp spawn.** PyInstaller onefile builds — which the standalone yt-dlp
  is — unpack into the temp dir on *every* run, so a noexec / read-only / tiny `/tmp` breaks the binary
  while the rest of the bot keeps working. `TMPDIR`/`TEMP`/`TMP` point at `<repo>/.tools/tmp`
  (override with `OPTIMUS_TMP_DIR`).
- **`bootstrap.js`** prints a full diagnosis block whenever a yt-dlp binary will not run, and verifies an
  existing binary before trusting it.
- **`.dlstatus`** renders the yt-dlp diagnosis (owner-only). **`lib/dlHealth.js`**'s yt-dlp probe now runs
  the full diagnosis — its old 20s ceiling could report a working binary as dead.
- **Tests:** `__tests__/ytdlp-helpers.test.js`.

### 🛡️ Antidelete media recovery

- **Fixed: `Cannot derive from empty media key` for lottie stickers.** `lottieStickerMessage` is a
  `FutureProofMessage` — `{ message: { stickerMessage } }` — so the mediaKey sits one level deeper than
  the code unwrapped. It handed `downloadContentFromMessage()` a wrapper, which destructures `mediaKey`
  from the **top level**, so the key came back empty. It now unwraps both levels.
- **Failures now explain themselves.** Instead of a bare `mediaKey=MISSING` mystery, a failed fetch logs
  one line saying whether the key and URL were present and which fields the node actually carried —
  enough to tell a *wrong node* from a *genuinely keyless message*. Repeats are deduplicated per minute,
  so a burst of the same failure no longer floods the console.
- **A keyless node is no longer treated as an error.** Such a message is not retryable (WhatsApp sent a
  stub), so it now degrades quietly and the rest of the message — caption, text, sender — is still
  stored, which is what the recovery path already promised.
- **Fixed: importing `commands/owner/antidelete.js` held the process open.** A module-level
  `setInterval` had no `unref()`, so any process that required it — tests, CLI helpers, one-shot scripts
  — never exited. Now unref'd.
- **Tests:** `__tests__/antidelete-media.test.js`.

### 🔗 Linking WhatsApp without the panel

- **`.pair` now mints codes locally — the third-party service is gone.** The command already existed but
  called `settings.pairCodeService` (an external endpoint modelled on Knightbot-MD's
  `knight-bot-paircode.onrender.com/code?number=...`). That hands the phone number to a third party, and
  the code is generated by **their** Baileys instance — so the session it creates belongs to them, not to
  you. `.pair <number>` now opens its own **unregistered** socket, requests the code itself, and writes the
  result to `./session-pair`.
- **Why a separate socket is required:** `requestPairingCode()` only works on a socket that is *not yet
  registered*. The running bot is already registered, so it cannot mint a code for itself — which is the
  whole reason the external service existed in the first place.
- **The result is never activated automatically.** A pairing writes a session for whichever number you
  pair, which is usually not the account the bot is running as. Copy `./session-pair` into `./session` and
  restart when you actually want to switch. `.pair status` and `.pair cancel` are available, and the
  socket closes itself after 5 minutes (codes expire).
- **Security:** `/session-pair/` is gitignored — it holds real credentials, exactly like `./session`.
- `settings.pairCodeService` is now **unused** and marked deprecated rather than deleted, so existing
  configs keep loading. Do not point it at anyone's service.
- **Tests:** `__tests__/pair-command.test.js`.

- **The bot now says what its session actually is, at startup:**
  `[session] creds.json: 1889 bytes · registered: true · linked as 923417360554`. This answers the most
  confusing question about linking — *"it has creds.json, why is it still asking for a number?"* — because
  **a creds.json FILE is not a LINKED session.** Baileys writes one with freshly generated keys as soon as
  the socket connects, so the file can exist (and be rewritten) while `registered` is still false. The
  file's presence proves nothing; only `registered` matters. Logic lives in `lib/sessionInfo.js` so it is
  testable without starting the bot.
- **Fixed: a reconnect re-issued the pairing code, invalidating the one being typed.** The pairing block
  sits inside `startXeonBotInc()`, and the reconnect path calls that again — so a flapping connection
  re-prompted and requested a *new* code each time, and pairing could never complete. A code is now issued
  once per run; a reconnect logs that the existing code still stands. If the request itself fails, the
  guard resets so a later reconnect can retry.
- **New `botNumber` setting.** `settings.js` had `botOwner` (a name) and `ownerNumber` (who *commands* the
  bot) but nothing for the account the bot *is*. The pairing prompt therefore offered `ownerNumber`, so
  pairing with it would link your personal WhatsApp as the bot. Pairing now prefers `settings.botNumber`
  and falls back to `ownerNumber`, and the prompt says so.
- **Fixed: pip bootstrap on Debian/Ubuntu panels (PEP 668).** `get-pip.py` aborted with
  `error: externally-managed-environment`, so no pip was ever obtained and the host fell back to the
  plugin-less standalone binary. It now retries with `--break-system-packages` (the override the error
  message itself suggests, and safe in a container whose python exists only for this bot), and a **venv
  install** (`./.venv`, gitignored) was added as a further fallback — a venv sidesteps PEP 668 entirely
  and still gives yt-dlp its PO-token plugin, because both live in the same environment. Both the venv
  binary and the standalone are now searched for, with the venv preferred since only it has the plugin.
- **Fixed: the pairing prompt looked like it was waiting for input on a panel.** In a non-interactive
  console `question()` resolves immediately from settings, so the "Please type your WhatsApp number"
  line was printed but never waited on — confusing when the number was already configured. It now says
  `[pair] Using 923417360554 from settings — non-interactive console, nothing to type.`
- **The pairing code is now also written to `data/pairing-code.txt`** (and removed once linked). On a panel
  the console scrolls and is awkward to read back — and missing the code means restarting, which issues a
  *new* code and invalidates the one you had. The file can be opened any time from the panel's Files tab.
  `data/*` is gitignored.
- **New `scripts/test-pairing.js`** (`npm run pair:test`) — an end-to-end pairing test that runs the real
  sequence in three phases: **pair** (code or `--qr`) → **persist** (the session is written and reports
  `registered: true`) → **reconnect** (a *fresh* socket opens from the on-disk session with no pairing at
  all, which is what actually proves persistence). It uses its own `./.pairtest` directory and **never
  touches your real `./session`**; `npm run pair:clean` removes it.
- **Security: `.pairtest/` is now gitignored**, and a bare `creds.json` pattern was added so a stray
  credentials file is ignored **at any depth**. A test pairing writes real credentials, and they were
  committable before this.
- **Clarification worth recording:** WhatsApp pairing is **not** a local-network protocol. There is no
  device discovery, no mDNS and no LAN handshake — the phone and the bot never talk to each other; both
  connect outbound to WhatsApp's servers and the link is brokered there. No local permissions are needed
  and the two devices do not have to share a network. The only requirement is outbound internet.
- **New `scripts/pair.js`** (`npm run pair`) — links WhatsApp on your own machine and writes
  `./session/creds.json`, the exact directory the bot reads at startup. Copy that folder to the host and
  the bot connects **with no phone number in `settings.js` and nothing typed into a panel console**.
  Pairing code by default, or `npm run pair:qr` for a QR. If the session is already linked it says so and
  exits without touching anything.
- **Fixed: `--qr` never actually showed a QR.** Baileys v7 deprecated `printQRInTerminal` — it only logs a
  warning and emits nothing — so `index.js` received the `qr` string, printed *"QR Code generated"*, and
  rendered nothing scannable. It now renders the QR with `qrcode-terminal` (already a dependency, unused).
- **Fixed: pairing rejected valid numbers.** `awesome-phonenumber`'s `isValid()` was a hard gate with
  `process.exit(1)`, but its metadata lags reality: `+923701609799` is a working Pakistani number whose
  `370` prefix it does not recognise, so linking with it failed immediately. Validation is now a warning —
  WhatsApp is the authority and rejects a genuinely wrong number with a clear error.
- **Security:** generate `creds.json` on your own machine. Pairing is cryptographically bound to the
  instance that calls `requestPairingCode`, so a `creds.json` produced by a third-party "pair code"
  service is a copy of *their* session — they keep working access to the account. There is no safe way to
  have someone else mint one for you. Details in the header comment of `scripts/pair.js`.

### 🍪 Optional cookie support (off by default)

- yt-dlp is now passed `--cookies <file>` when a cookie jar exists at `.tools/cookies.txt` (or at the
  path in `YTDLP_COOKIES`). `.tools/` is gitignored, so a jar can never be committed.
- **A single cookie value is not enough** — yt-dlp needs a whole Netscape-format cookie file.
- Only useful for age-restricted or "confirm you're not a bot" content, and it carries real risk: driving
  a logged-in account from a datacenter IP is exactly what gets accounts flagged. Prefer a throwaway
  account, and expect the jar to expire within days. **Try the client fallback first** — most of the time
  it makes cookies unnecessary.
- `.dlstatus` reports whether cookies are configured (never the contents).

### 🔄 `.update` — ZIP mode works without hand-configuration

- **ZIP mode no longer needs hand-configuration.** `.update` falls back to a ZIP archive URL derived
  from the same repo/branch git mode uses (`<repo>/archive/refs/heads/<branch>.zip`), so a panel that is
  not a git checkout works without setting `UPDATE_ZIP_URL`. `settings.updateZipUrl` and the env var
  still take precedence, and `UPDATE_BRANCH` is honoured.
- Reminder of how it deploys: **git mode** when a `.git` directory and `git` are present
  (`git reset --hard` → `git clean -fd` → `npm install` → restart); **ZIP mode** otherwise (download,
  extract, copy over, preserving `node_modules`, `session`, `data`, `settings.js`).
- `data/`, `baileys_store.json` and `settings.js` are backed up and restored around a git update, so
  runtime state survives. `.update check` previews without touching the working tree (git mode only).

### 🚀 Deploy / bootstrap

- `bootstrap.js` installs yt-dlp automatically: pip variants → `ensurepip` → the official `get-pip.py`
  → a **verified** standalone binary chosen by CPU architecture *and* libc (glibc vs musl).
- `settings.js` is committed with placeholders only; real credentials live in `.env` (gitignored).
- A fresh clone no longer crashes on a missing `data/owner.json`.
- On a panel, the startup **Main File** must be `bootstrap.js` — with `node index.js` nothing is installed.

## [v2.0.0] — 2026-09-27

### 🌐 Free Keyless APIs (no signup, no API key)

- **`.weather <city>`** — rewritten on **Open-Meteo** (was hardcoded OpenWeatherMap key). Now shows full conditions card (temp, feels-like, humidity, wind + compass, pressure, cloud, visibility, UV, rain, sunrise/sunset) **plus a 4-day forecast**.
- **`.aqi <city>`** (`air`, `airquality`) — **new**. US + European AQI, PM2.5 / PM10 / O₃ / NO₂ / SO₂ / CO with colour-banded category. Powered by Open-Meteo Air Quality.
- **`.sun <city>`** (`sunrise`, `sunset`, `suntimes`) — **new**. Sunrise, sunset, day length, max UV, rain. Powered by Open-Meteo.
- **`.nameinfo <name>`** (`nameage`, `guessname`, `namelook`) — **new**. Predicts gender, age, and likely nationality from a first name (agify + genderize + nationalize, each failure-tolerant).
- **`.news`** (`headlines`) — rewritten on **Google News RSS** (was hardcoded NewsAPI key, US-only). Now supports Pakistan-edition top headlines, topic sections (`.news world`/`business`/`tech`/`sports`/…), and keyword search (`.news cricket`).
- **`lib/weatherApi.js`** — new shared helper: geocoding, forecast, air-quality, WMO weather-code descriptions, AQI categories.
- **`lib/news.js`** — new shared helper: Google News RSS parser with `cleanTitle()` and topic/search routing.
- All live-tested with real network calls (14/14 weather/AQI/sun/nameinfo tests, 10/10 news tests).

### ⏰ Reminders upgraded + Scheduled Messages

- **`.remind`** — now accepts relative (`10m`), absolute (`5pm`, `17:30`), `tomorrow 9am`, and recurring (`daily 9am`, `weekly mon 9am`) time specs. Recurring reminders auto-reschedule after firing.
- **`.schedule <time> <message>`** (`sched`, `schedulemsg`) — **new**. Bot posts the message as-is at the set time. Supports all time formats including recurring.
- **`.snooze <id> <time>`** (`snoozeremind`) — **new**. Pushes a reminder back. Works on pending and recently-fired reminders.
- **`.reminders`** — now lists both reminders and scheduled messages with `🔔 Reminder` / `📨 Message` tags and `🔁` recurrence markers.
- **`lib/productivity/timeParse.js`** — new shared time parser (relative/absolute/recurring) + time-vs-message split helper.
- **`lib/productivity/reminderStore.js`** — gained `recurring`, `weeklyDay`, `kind` fields; `markDelivered()` and `rescheduleReminder()`.
- **`lib/productivity/scheduler.js`** — kind-aware delivery (reminder prefix vs raw message) + recurring reschedule.
- 27/27 tests pass (time parsing, store, all command flows).

### 🔄 `.update` command improved

- **`.update check`** — **new dry-run mode**. Fetches upstream and shows changelog (commits + changed files) without touching the working tree.
- **Changelog now displayed** — `summarizeChanges()` formats git log/diff into readable lines (was fetched but discarded).
- **Configurable repo URL + branch** — `settings.updateRepoUrl` / `settings.updateBranch` or `UPDATE_REPO_URL` / `UPDATE_BRANCH` env vars (was hardcoded).
- Removed duplicate restart message.
- 12/12 unit tests + smoke-update pass.

### 🔒 Security hardening for GitHub

- **`settings.js`** added to `.gitignore` — real API keys never committed.
- **`settings.example.js`** — new template file with placeholder values for all configuration fields.
- **`session/`** cleared and gitignored — WhatsApp credentials never pushed.
- **`data/`** contents gitignored (except `.gitkeep`) — all runtime state excluded.
- **`.gitignore`** updated: `data/*`, `settings.js`, `baileys_store.json`, `session/`, `.env`.

### 📊 Stats

- Commands: 144 → **230** across 10 categories
- Smoke tests: 24 → **25** suites
- Jest tests: **363 passing** (was 112)

---

## [Unreleased] — AI Provider Routing + Multi-Provider Image Generation

### Added
- **`lib/imageGeneration.js`** — Image generation service with Gemini → Cloudflare → Pollinations fallback chain
- **Cloudflare Workers AI** as image fallback provider (`@cf/black-forest-labs/flux-1-schnell`)
- **Pollinations** as final image fallback provider (`flux`)
- **`settings.js`** fields: `cloudflareAccountId`, `cloudflareApiToken`
- **`__tests__/ai.test.js`** — 76 smoke tests covering config, image generation fallback chain, text providers, STT, aistatus command, malformed responses, HTTP errors, and provider isolation

### Changed
- **`lib/ai.js`** — Image generation delegated to `imageGeneration.js` service (Gemini → Cloudflare → Pollinations)
- **`lib/aiConfig.js`** — Restructured to capability-based layout (`text`, `speech`, `image`, `isProviderReady()`, `timeouts`)
- **`commands/owner/aistatus.js`** — Shows all 4 providers with readiness indicators and masked credentials
- Gemini image uses Interactions API (`/v1beta/interactions`) instead of legacy `generateContent`
- Image generation chain: Gemini → Cloudflare → Pollinations (was: Pixazo → Gemini)

### Preserved
- All existing AI commands, aliases, permissions, prompts, and branding unchanged
- `generateImagePixazo()` retained for backward compatibility (no longer in primary chain)

### Architecture
- **Provider specialization**: Each AI capability uses its optimal provider
- **Timeout safety**: Gemini 60s, Cloudflare 60s, Pollinations 45s
- **Graceful degradation**: Missing Cloudflare config falls through to Pollinations
- **No secret leakage**: `.aistatus` masks API keys, tests mock all providers

---

## [v1.0.0-ui-stable] — 2026-08-18

### 🎨 Unified UI / Message Styling

- Central `lib/messageStyle.js` formatting system across all 144 commands
- Consistent box, header, error, success, and processing visual patterns
- Dynamic Help/Menu system with category-based navigation
- Branding centralized through `settings.botName` — no hardcoded bot names

### 🔄 Command Category Migrations

All command categories migrated to the unified visual system:
- Admin (33 commands)
- Owner (21 commands)
- Media/Downloader (14 commands)
- AI (10 commands)
- Fun & Games (23 commands)
- General (26 commands)
- Anime (1 command)
- Textmaker (1 command, 19 font styles)

### 🛡️ Error & Security Hardening

- Raw API error output removed from user-facing messages
- Internal filesystem paths no longer leaked to users
- Stack traces suppressed in user-visible responses
- Provider-specific technical failures replaced with friendly messages

### ⚡ Hot-Path Performance

- `isBanned()` — in-memory Set cache, zero sync reads after initialization
- AFK state — in-memory cache with write-through invalidation
- `userGroupData` — shared cache across antibadword, antilink, warnings, chatbot, welcome/goodbye, sudo, and auto-reaction features
- Mode state — in-memory cache with legacy migration support
- Cross-feature cache coherence verified (chatbot → antibadword → antilink visibility)

### 🧠 AI Model Updates

- Migrated from deprecated/shut-down model IDs:
  - Groq: `llama-3.3-70b-versatile` → `openai/gpt-oss-120b`
  - Gemini text: `gemini-2.0-flash` → `gemini-2.5-flash`
  - Gemini image: `gemini-2.0-flash-exp` → `gemini-3.1-flash-image`
- Centralized model configuration in `lib/aiConfig.js`
- Owner-only `.aistatus` diagnostic command

### 🧪 Test Coverage

- 24 smoke-test suites (from 0 in original codebase)
- Command registry verification (144 commands, 322 triggers, 0 duplicates)
- Help/menu coverage enforcement
- Cache behavior regression tests
- Model availability validation
- AI configuration structure verification
- Migration safety checks
- Game routing, prefix swap, and dispatch smoke tests

### 🏗️ Infrastructure

- Dynamic command loader with duplicate detection
- Centralized message configuration (`lib/messageConfig.js`)
- Message statistics with caching (`lib/messageStats.js`)
- Group statistics with caching (`lib/groupstats.js`)
- Mode system with public/private toggle (`lib/mode.js`)
- JID resolver for WhatsApp identifiers
