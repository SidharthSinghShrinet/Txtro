# Txtro — Rollout 3.5 Technical Architecture & Production Documentation

---

# Task 1: Normalized `UserChatPreference` Collection, Unlimited Pinned Chats, Atomic Upserts & Zero-Loss Migration

---

## Table of Contents
1. [Executive Summary & Core Objectives](#1-executive-summary--core-objectives)
2. [Strategic Sequencing Debate: Why Foundation First Beats Rushing Rollout 4](#2-strategic-sequencing-debate-why-foundation-first-beats-rushing-rollout-4)
3. [Domain Modeling Debate: User vs. Conversation vs. UserChatPreference](#3-domain-modeling-debate-user-vs-conversation-vs-userchatpreference)
4. [Schema Design, Indexing & The TTL Index Trap](#4-schema-design-indexing--the-ttl-index-trap)
5. [Concurrency Analysis & The Strategic Shift to Unlimited Pins](#5-concurrency-analysis--the-strategic-shift-to-unlimited-pins)
6. [Atomic Upsert Resilience & Global Error Middleware Repair](#6-atomic-upsert-resilience--global-error-middleware-repair)
7. [Controller, Web Push & 3:00 AM Sweeper Refactoring](#7-controller-web-push--300-am-sweeper-refactoring)
8. [Zero-Loss Two-Phase Data Migration & Schema Cleanup](#8-zero-loss-two-phase-data-migration--schema-cleanup)
9. [End-to-End Execution Flow & Sequence Diagram](#9-end-to-end-execution-flow--sequence-diagram)
10. [Real Engineering Bugs Caught & Resolved During Task 1](#10-real-engineering-bugs-caught--resolved-during-task-1)
11. [Old vs. New Architectural & Performance Comparison (Rollout 3 vs. Task 1)](#11-old-vs-new-architectural--performance-comparison-rollout-3-vs-task-1)
12. [Database Schema, Helpers, API Contracts & Component Inventory](#12-database-schema-helpers-api-contracts--component-inventory)
13. [Conclusion: Task 1 Architectural Verdict](#13-conclusion-task-1-architectural-verdict)

---

## 1. Executive Summary & Core Objectives

At the conclusion of **Rollout 3 (Features 15–21)**, Txtro persisted each user's **Pinned Chats** (`pinnedChats[]`) and **Muted Chats** (`mutedChats[]`) directly inside the `User` MongoDB document (`server/src/models/user.model.js`). While effective for early 1-on-1 MVP development, preparing Txtro for **Rollout 4** (WebRTC Voice/Video Calling, Screen Sharing, Disappearing Messages, Contact Blocking, Clear Chat History, Custom Wallpapers, Export Chat & Offline Queueing) and **Rollout 6+** (Group Chats & Communities) exposed serious structural risks if more per-chat arrays kept accumulating inside `User`.

Rather than rushing into Rollout 4 and suffering multi-collection migrations later, we introduced **`Rollout 3.5 — Core Architecture Foundation`** on branch `feat/rollout-3.5-foundation` (commit `046516f`). **Task 1** establishes a clean, normalized, group-ready data architecture without changing existing UI behavior.

### Primary Engineering Outcomes

1. **Clean Domain Separation (`UserChatPreference` Collection):** Extracted `pinnedChats` and `mutedChats` (`-32` lines from `user.model.js`) into a dedicated collection (`server/src/models/userChatPreference.model.js`) keyed uniquely on `(userId, targetId)` with `targetType: "user" | "group"`.
2. **Unlimited Pinned Chats ("Super Premium Standard"):** Eliminated WhatsApp's artificial `3`-pin ceiling across both backend (`togglePinChat`) and frontend (`HomePage.jsx`), reducing pin latency to **1 atomic database write** and eliminating distributed max-count lock contention completely.
3. **Collision-Safe Upserts (`upsertPreferenceSafe` + `error.middleware.js` Fix):** Created a reusable `E11000` retry wrapper (`server/src/utils/pinMuteChat.util.js`) and repaired `server/src/middlewares/error.middleware.js` where `err.status` was previously ignored in favor of `err.statusCode`, misreporting `400`/`409` errors as HTTP `500`.
4. **Silent Background Integration (`webPush.util.js` & `sweeper.util.js`):** Replaced nested `$filter` + `$concatArrays` MongoDB pipelines with crisp `$set` field updates, parallelized Web Push mute lookups (`Promise.all`), and eliminated 3:00 AM row-deletion hazards that could later erase Rollout 4 `isBlocked`, `clearedAt`, or `wallpaper` data.
5. **Zero-Loss Two-Phase Migration:** Built and executed an idempotent `bulkWrite` backfill script (`server/src/scripts/migrateChatPreferences.js`) with `--cleanup` separation, verified cleanly against MongoDB (`upsertedCount: 1` $\rightarrow$ `matchedCount: 1`, `Cleaned legacy fields from Users: 1`).

---

## 2. Strategic Sequencing Debate: Why Foundation First Beats Rushing Rollout 4

Before writing a single line of code in Rollout 3.5, we evaluated **three execution sequences** against our planned Rollout 4 (`Features 22–28`) and our Oracle Cloud `VM.Standard.E2.1.Micro` (`1 OCPU / 1 GB RAM`) production constraints:

1. **Option 1 — Core Foundation First (`Rollout 3.5`) $\rightarrow$ Rollout 4 (`22–28`) $\rightarrow$ Pure Horizontal Cluster Scale** *(Chosen)*
2. **Option 2 — Build Rollout 4 First $\rightarrow$ Refactor Architecture Later**
3. **Option 3 — Combine Redis/BullMQ, IndexedDB, Presence Refactors, and All 7 Rollout 4 Features at Once**

### Why Option 2 (`Rollout 4 First`) Guarantees Painful Rework

| Feature in Rollout 4 (`22–28`) | What Goes Wrong If Built Before Foundation Upgrades |
| :--- | :--- |
| **F25 Disappearing, F26 Block/Clear, F27 Wallpapers** | Keeping embedded `User` arrays forces adding 3–4 more arrays (`blockedUsers`, `clearedChats`, `wallpapers`) inside `User`—making future migration to `UserChatPreference` **3x harder** across 10+ endpoints. |
| **F26 Block / Unblock (Hiding Online & Last Seen)** | Writing block checks over global `io.emit("getOnlineUsers")` broadcasts creates throwaway filter logic that must be rewritten once presence becomes Contact-Scoped (`Task 2`). |
| **F22–23 WebRTC Calling (`Phone <-> Laptop`)** | Without Per-Device Push Focus Pairing & Multi-Device Socket Sync (`Task 3`), an open Laptop tab silently blocks locked-Phone call alerts, and edits/deletes/calls desync across tabs. |
| **F28 Offline Queue (`IndexedDB`)** | Conversely, building a separate `IndexedDB` Sidebar cache *before* Feature 28 would cause double IndexedDB schema migrations—so `IndexedDB` and OCI `refCount` (needed for F25 Disappearing TTL over F19 Forwarded files) stay grouped naturally inside **Rollout 4**! |

### Why Option 3 (`Everything Blindly Together`) Is Too Risky
Mixing Redis/BullMQ deployment on a `1 GB RAM` micro VM, IndexedDB offline caching, presence refactors, and 7 major features (including WebRTC STUN/TURN ICE calling) inside one massive PR creates high regression blast radius and hides root causes during debugging.

### Final Strategic Split
- **Phase 1 (`Rollout 3.5`):** Task 1 (`UserChatPreference`) $\rightarrow$ Task 2 (Scoped Presence + Conversation-First Sidebar + Backend Search) $\rightarrow$ Task 3 (Multi-Device Sync + Per-Device Focus Pairing).
- **Phase 2 (`Rollout 4 Features 22–28`):** Built directly on clean permanent rails, introducing unified `IndexedDB` (F28) and OCI `refCount` (F25) exactly once.
- **Phase 3 (`1,000+` Concurrent / Multi-VM):** Plug in `@socket.io/redis-adapter` + BullMQ worker queues behind thin service wrappers without rewriting controllers or bloating `1 GB RAM` prematurely.

---

## 3. Domain Modeling Debate: User vs. Conversation vs. UserChatPreference

During design, we analyzed a crucial architectural question using WhatsApp's real **Disappearing Messages** behavior:

> *"If User A enables Disappearing Messages in a 1-on-1 chat, it applies to User B as well (`Off | 24h | 7d | 90d` — 'all new messages will disappear from this chat for everyone... Anyone in the chat can change this setting'). Shouldn't disappearing timers live inside `Conversation`, and what if we kept `User` as-is?"*

That distinction uncovered the exact boundary separating **Account Identity**, **Shared Room State**, and **Private Relationship State**.

### Shared State vs. Private Relationship State Matrix

| Feature / Setting | Who Does It Affect? | Exists Before First Message? | Permanent MongoDB Home | Why Other Homes Fail at Scale |
| :--- | :--- | :--- | :--- | :--- |
| **Auth, Profile, `pushSubscriptions`** | Global Account | Always | **`User`** | Keeps every `verifyJWT` lookup small (`< 1–2 KB`) and free of chat-array bloat. |
| **F25: Disappearing Messages** (`24h`/`7d`/`90d`/`Off`) | **Shared by BOTH users** (or all group members) | Only inside a chat | **`Conversation`** (`disappearingSeconds`, `disappearingUpdatedBy`) | Storing per-user copies creates two-source desync bugs. One shared field on `Conversation` guarantees Ram and John never disagree. |
| **F18: Pin & Mute** | **Private to ONE user** | **Yes** (pin/mute contact anytime) | **`UserChatPreference`** | `User` arrays don't scale cleanly to Groups (`targetType: "group"`). `Conversation` fails if no `Conversation` doc exists yet. |
| **F26: Block / Unblock** | **Private / One-Way (`A -> B`)** | **Yes** (must block strangers before texting!) | **`UserChatPreference`** (`isBlocked`, `blockedAt`) | Cannot live inside `Conversation` (you must block a spammer before any `Conversation` exists!). |
| **F26: Clear Chat History** | **Private to ONE user (`A` clears; `B` keeps)** | After chat starts | **`UserChatPreference`** (`clearedAt`) | Putting `clearedBy[]` inside a `500`-member Group `Conversation` bloats the hottest-write document updated on every message (`lastMessage`). |
| **F27: Custom Chat Wallpapers** | **Private to ONE user** | **Yes** | **`UserChatPreference`** (`wallpaper`) | Same as above: zero bloat on `User` or `Conversation`, scales cleanly per chat/group. |
| **F25: Expiration Clock (`expiresAt`)** | Time-series per message | Per message | **`Message`** (`expiresAt` TTL Index) | MongoDB's background TTL monitor automatically purges individual expired messages cleanly. |

### Why "Just Keep `User` Model As-Is" Was Rejected for Long-Term Scale

Although keeping `pinnedChats` (`max 3`) and `mutedChats` embedded on `User` worked acceptably for Rollout 3's 1-on-1 MVP, keeping them permanently creates **three long-term traps**:
1. **Group Migration Friction (Rollout 6):** `User.pinnedChats` typed subdocuments specifically around `userId` (`ref: "User"`), requiring polymorphic refactoring once users pin Groups/Channels.
2. **Unbounded Array Accumulation:** Adding `blockedUsers`, `clearedChats`, and `chatWallpapers` onto `User` forces multi-field array pipelines (`$filter`/`$concatArrays`) and swells every authenticated request payload.
3. **One-Time Migration Window Now vs. Multi-Array Migration Later:** Migrating `2` arrays (`pinnedChats`, `mutedChats`) right now took **1 idempotent script** (`0` downtime); waiting until `5–6` arrays accumulated across live users would make migration far riskier.

### Concrete `UserChatPreference` Document Examples (`Ram -> John` vs. `Ram -> Sidharth`)

Each document in the **`userchatpreferences`** collection represents **one logged-in user's private settings for one target chat/contact**:

```json
// Document 1: Ram's private settings for John (Pinned + Muted for 1 week)
{
  "_id": { "$oid": "6b1ab5b5ace4bb3d61d97ccc" },
  "userId": { "$oid": "6af2cac4c24af004b8e385db" },     // Ram (Preference owner)
  "targetId": { "$oid": "6af2caecc24af004b8e385dc" },   // John (Chat target)
  "targetType": "user",
  "isPinned": false,
  "pinnedAt": null,
  "isMuted": true,
  "mutedUntil": { "$date": "2026-12-17T14:29:10.499Z" },
  "mutedAt": { "$date": "2026-12-10T14:29:10.499Z" },
  "createdAt": { "$date": "2026-12-10T14:22:45.597Z" },
  "updatedAt": { "$date": "2026-12-10T14:29:33.497Z" },
  "__v": 0
}
```
- **Ram's settings for Sidharth** create a separate document (`{ userId: Ram, targetId: Sidharth }`)—mutating John's row never touches Sidharth's row or `User`.
- **John's settings for Ram** live in a completely separate document (`{ userId: John, targetId: Ram }`)—Ram pinning/muting/blocking/clearing John never alters anything on John's screen.

---

## 4. Schema Design, Indexing & The TTL Index Trap

Inside [userChatPreference.model.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/models/userChatPreference.model.js#L1-L60), the collection uses **3 indexes** and **1 shared mute-evaluation helper**:

| Index Definition | Purpose & Query Pattern |
| :--- | :--- |
| **`{ userId: 1, targetId: 1 }` (`unique: true`)** | Enforces strict `1`-doc-per-relationship uniqueness at DB engine level; powers `O(1)` lookup in `webPush.util.js`, `togglePinChat`, and `toggleMuteChat`, plus `{ userId: 1 }` prefix scans in Sidebar metadata fetches. |
| **`{ userId: 1, isPinned: 1 }`** | Fast filtered retrieval of a user's active pinned contacts (also used by `socket.js` on connect to join permanent presence rooms). |
| **`{ isMuted: 1, mutedUntil: 1 }`** | Allows the 3:00 AM `sweeper.util.js` job to locate strictly expired timed mutes without scanning unmuted preference documents. |

### Shared Single Source of Truth (`isPreferenceMutedActive`)
```js
export const isPreferenceMutedActive = (pref, now = new Date()) => {
  if (!pref || !pref.isMuted) return false;
  if (pref.mutedUntil === null || pref.mutedUntil === undefined) return true;
  return new Date(pref.mutedUntil) > now;
};
```
Both `user.controller.js` (`getAllUsersWithMetadata`) and `webPush.util.js` (`sendPushToUser`) import this helper directly so mute-expiry logic never drifts between Sidebar UI and background Web Push alerts.

### Critical Design Catch: Why `mutedUntil` MUST NOT Use a MongoDB TTL Index

Early roadmap notes (`docs/FUTURE_ENHANCEMENTS.md`, line `16`) considered attaching a MongoDB TTL index (`expireAfterSeconds: 0`) on `mutedUntil`. During Task 1 design, we uncovered a **silent data-loss bug** with that approach:
- MongoDB's TTL background thread **deletes the entire document** when the indexed timestamp expires—it cannot `$unset` individual fields!
- If Ram **Pinned** Priya (`isPinned: true`) AND **Muted** her for `8h` (`mutedUntil`), a MongoDB TTL index on `mutedUntil` would **delete the entire `UserChatPreference` document after 8 hours—silently unpinning Priya** (and in Rollout 4, wiping `isBlocked`, `clearedAt`, and `wallpaper`!).

#### Safe Solution Enforced in Task 1
1. **Zero-Delay Read Accuracy:** `isPreferenceMutedActive(pref, now)` treats timed mutes as inactive the exact millisecond `mutedUntil <= now`.
2. **Field-Only Sweeper Reset (`sweeper.util.js`):** The 3:00 AM cron job executes `updateMany(..., { $set: { isMuted: false, mutedUntil: null, mutedAt: null } })`—leaving `isPinned` (and future fields) 100% untouched.
3. **No `deleteMany` Sweeping:** We intentionally removed `userChatPreferenceModel.deleteMany({ isPinned: false, isMuted: false })` from `sweeper.util.js`, because an unpinned/unmuted row (`~200 bytes`) in Rollout 4 might still hold active `isBlocked`, `clearedAt`, or `wallpaper` data!

---

## 5. Concurrency Analysis & The Strategic Shift to Unlimited Pins

### How `Max 3` Concurrency Behaves Across Separate Documents

In Rollout 3, `"pinnedChats.2": { $exists: false }` enforced the `max 3` cap inside **one atomic `User` document lock**—making a 4th pin physically impossible for even `1 microsecond`. Moving pins into separate `UserChatPreference` documents changed that dynamic:

| Concurrency Design for `Max 3` | Atomicity Model | Trade-Offs Evaluated |
| :--- | :--- | :--- |
| **1. `countDocuments` + `upsert` + `(pinnedAt, _id)` Tie-Breaker Rollback** | Optimistic Concurrency Control (`3–4` DB calls) | Works on standalone MongoDB & Atlas without transactions, **but** leaves a `~1 ms` window where 4 pinned rows briefly exist before index `>= 3` rolls itself back. |
| **2. `pinSlot: 1 \| 2 \| 3` Partial Unique Index** | True DB-Lock Atomic (`{ userId: 1, pinSlot: 1 }`) | Guarantees `<= 3` at the WiredTiger lock level, **but** requires scanning occupied slots `[1, 2, 3]` and adding `E11000` slot-collision retry loops. |
| **3. ACID Replica-Set Transaction + Counter** | Full ACID Multi-Doc Lock | Fails completely on local standalone `mongod` instances without a Replica Set and adds unnecessary transaction overhead. |

### The "Super Premium Unlimited Pin" Decision

Reviewing those drawbacks led to a clean **Product + Engineering alignment**:
- WhatsApp restricts users to `3` pinned chats; **Telegram Premium (`10+`), Slack (`Unlimited`), and Discord (`Unlimited`)** treat flexible pinning as a power-user advantage.
- By lifting the `3`-pin cap completely:
  1. **End-User Gain:** Users can pin `4, 5, 10+` priority contacts (family, work, friends) without hitting frustrating error toasts.
  2. **Backend Gain:** All `countDocuments`, `(pinnedAt, _id)` rollback queries, `pinSlot` retries, and `~1 ms` inconsistent windows **disappear completely**!
  3. **Idempotent Action Protocol (`{ action: "pin" | "unpin" }`):** Passing explicit `action` from [HomePage.jsx](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/client/src/pages/HomePage.jsx#L1468-L1470) via [api.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/client/src/api/api.js#L102-L104) turns every UI Pin/Unpin click into **one single idempotent database write**—preventing rapid double-clicks or out-of-order Phone ↔ Laptop requests from accidentally flipping state backward (while keeping the empty-body toggle fallback intact for REST/Swagger callers).

---

## 6. Atomic Upsert Resilience & Global Error Middleware Repair

### Why Concurrent First-Time Upserts Can Throw `E11000`
Suppose **Ram** has never pinned or muted **John** before (zero document exists yet in `userchatpreferences`), and two clicks arrive at the exact same microsecond (`upsert: true`). Both queries check `{ userId: Ram, targetId: John }`, both see *"not found"*, and both attempt to insert `{ userId: Ram, targetId: John }`. Our unique index `{ userId: 1, targetId: 1 }` blocks the second insert with MongoDB error **`E11000`**.

### Auditing [error.middleware.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/middlewares/error.middleware.js#L1-L39) Uncovered 2 Bugs
1. **HTTP `500` Bug (`lines 4 & 12`):** `error.middleware.js` previously set **`err.status = 400`** (for `ValidationError`) and **`err.status = 409`** (for `E11000`), while **line 30** checked **`err.statusCode || 500`**—so duplicate-key and validation failures accidentally returned **HTTP `500 Internal Server Error`**! Plus `err.errorResponse.keyValue` threw if `errorResponse` was missing.
   - **Fix (`lines 3–16`):** Updated both to assign **`err.statusCode`** (`400` / `409`) and safely read `err.keyValue || err.errorResponse?.keyValue || {}`.
2. **UX Bug on Race Collision:** Even with `409` fixed, `error.middleware.js` *fails* the request (`"Provided ... is already in use"`). For duplicate username registration, returning `409` is right—for Pin/Mute concurrent upserts, popping an error toast is wrong.

### Shared Retry Wrapper (`server/src/utils/pinMuteChat.util.js`)
```js
export const upsertPreferenceSafe = async (userId, targetId, fieldsToSet) => {
  const filter = { userId, targetId };
  const update = { $set: { targetType: "user", ...fieldsToSet } };
  try {
    return await userChatPreferenceModel.findOneAndUpdate(filter, update, {
      upsert: true,
      new: true,
    });
  } catch (err) {
    if (err?.code === 11000) {
      return await userChatPreferenceModel.findOneAndUpdate(filter, update, {
        new: true,
      });
    }
    throw err;
  }
};
```
If the first insert wins the race at the microsecond level, the second request catches `err?.code === 11000`, retries without `upsert`, applies `$set`, and succeeds cleanly with **`200 OK`**.

---

## 7. Controller, Web Push & 3:00 AM Sweeper Refactoring

### 1. `togglePinChat` & `toggleMuteChat` ([user.controller.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/controllers/user.controller.js#L460-L636))
- **`togglePinChat` (`lines 460–530`):** Validates `targetUserId` + `action` (`"pin"` | `"unpin"`), executes `$set: { isPinned: false, pinnedAt: null }` on unpin, `upsertPreferenceSafe` on pin, or conditional atomic unpin $\rightarrow$ pin fallback when `action` is omitted. Emits identical `"chatPreferencesUpdated"` events to all of the user's open devices.
- **`toggleMuteChat` (`lines 535–636`):** Replaces ~40 lines of nested `$concatArrays` + `$filter` aggregation pipelines with three clean branches:
  - **Case A (`action === "unmute" || duration === "off"`):** `$set: { isMuted: false, mutedUntil: null, mutedAt: null }` (leaves `isPinned` completely untouched!).
  - **Case B (1-click toggle when no `action`/`duration`/`customMutedUntil` passed):** Atomically tries matching an *active* mute (`isMuted: true`, `$or: [{ mutedUntil: null }, { mutedUntil: { $gt: now } }]`) to unmute; otherwise calls `upsertPreferenceSafe` with `mutedUntil: null`.
  - **Case C (`action === "mute"` or `"8h" | "1w" | "always" | "custom"`):** Validates future date/duration and calls `upsertPreferenceSafe` cleanly. (Explicitly handles `{ action: "mute" }` without accidentally toggling off an active mute!)

### 2. Background Web Push Mute Parity ([webPush.util.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/utils/webPush.util.js#L54-L68))
In `sendPushToUser({ receiverId, sender, message })`, **John (`sender`)** texts **Ram (`receiverId`)**:
```js
const [receiver, senderpref] = await Promise.all([
  userModel.findById(receiverId).select("pushSubscriptions").lean(),
  userChatPreferenceModel
    .findOne({ userId: receiverId, targetId: sender._id })
    .select("isMuted mutedUntil")
    .lean(),
]);

if (!receiver || !receiver?.pushSubscriptions || receiver.pushSubscriptions.length === 0) return;
if (isPreferenceMutedActive(senderpref)) return;
```
- **Why `{ userId: receiverId, targetId: sender._id }`:** `userId` identifies **who owns the preference** (Ram, whose phone is about to alert), and `targetId` identifies **who Ram muted** (John).
- **Parallel Speed:** `Promise.all` fetches Ram's push devices and Ram's mute status for John simultaneously in 1 network round-trip (`~1–2 ms`). Later in Rollout 4 (Feature 26), selecting `isBlocked` on that exact `findOne` blocks notifications from blocked users with **0 extra DB queries**.

### 3. Safe 3:00 AM Sweeper ([sweeper.util.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/utils/sweeper.util.js#L32-L44))
Resets only `isMuted`, `mutedUntil`, and `mutedAt` on expired timed-mute rows (`{ isMuted: true, mutedUntil: { $ne: null, $lte: now } }`), never deleting rows or touching `isPinned` or Rollout 4 fields.

---

## 8. Zero-Loss Two-Phase Data Migration & Schema Cleanup

Because live MongoDB records already stored pins & mutes inside `User.pinnedChats` and `User.mutedChats`, we built [migrateChatPreferences.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/scripts/migrateChatPreferences.js#L1-L121) using four safety guarantees:

1. **Raw Driver Collection Access (`userModel.collection.find`):** Reads `pinnedChats` and `mutedChats` directly from MongoDB's native collection handle so the script keeps working even after those paths are removed from Mongoose's schema.
2. **In-Memory Merge (`Map` per `targetId`):** If a user both pinned *and* muted the same contact, merges both into one unified `bulkWrite` `$set` operation (`upsert: true`), automatically skipping already-expired timed mutes (`new Date(mute.mutedUntil) <= now`).
3. **100% Idempotent Re-Runs:** Filtering on `{ userId, targetId }` guarantees zero duplicate rows even if executed repeatedly.
4. **Opt-In `--cleanup` Flag (`$unset` Separation):** Running without `--cleanup` copies data while keeping original `User` arrays intact as a safe backup; running `--cleanup` performs the copy *and then* unsets legacy `pinnedChats` & `mutedChats` fields once verified.

### Observed Production Execution Output
```text
PS ...\server> node src/scripts/migrateChatPreferences.js
MongoDB connected successfully.
Found 1 users with legacy pin/mute data.
Migration bulkWrite complete: { upsertedCount: 1, modifiedCount: 0, matchedCount: 0 }

PS ...\server> node src/scripts/migrateChatPreferences.js --cleanup
MongoDB connected successfully.
Found 1 users with legacy pin/mute data.
Migration bulkWrite complete: { upsertedCount: 0, modifiedCount: 1, matchedCount: 1 }
Cleaned legacy fields from Users: 1
```
After verifying the migrated document in MongoDB Compass and confirming live UI badges (`"Muted until Dec 17, 07:59 PM"`), `pinnedChats` and `mutedChats` (`32` lines) were cleanly removed from [user.model.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/models/user.model.js).

---

## 9. End-to-End Execution Flow & Sequence Diagram

```text
[Ram Phone (Client)]        [Express API: user.controller.js]        [MongoDB: userchatpreferences]        [Ram Laptop (Socket.IO)]
         |                                   |                                      |                                |
         | 1. POST /users/pin/:johnId        |                                      |                                |
         |    { action: "pin" } (0 cap check)|                                      |                                |
         |---------------------------------->|                                      |                                |
         |                                   | 2. upsertPreferenceSafe()            |                                |
         |                                   |    findOneAndUpdate({upsert:true})   |                                |
         |                                   |------------------------------------->|                                |
         |                                   |  (If E11000 race: retry $set update) |                                |
         |                                   |<-------------------------------------|                                |
         |                                   |                                      |                                |
         |                                   | 3. Emit to getReceiverSocketIds(Ram) |                                |
         |                                   |--------------------------------------------------------------------->|
         | 4. 200 OK { isPinned, pinnedAt }  |                                      |  chatPreferencesUpdated        |
         |<----------------------------------|                                      |  (Laptop sorts John to top)    |
         |                                   |                                      |                                |
[John Sends Msg -> Ram Offline]              |                                      |                                |
         |                           [webPush.util.js: sendPushToUser]              |                                |
         |                                   | 5. Promise.all: User subs +          |                                |
         |                                   |    Pref({userId:Ram, targetId:John}) |                                |
         |                                   |------------------------------------->|                                |
         |                                   | 6. isPreferenceMutedActive(pref)     |                                |
         |                                   |    (Silent abort if mutedUntil > now)|                                |
         |                                   |                                      |                                |
[3:00 AM Cron: sweeper.util.js]              |                                      |                                |
         |                                   | 7. updateMany(mutedUntil <= now)     |                                |
         |                                   |    $set: {isMuted:false, until:null} |                                |
         |                                   |------------------------------------->|                                |
         |                                   |    (isPinned / Rollout 4 intact)     |                                |
```

---

## 10. Real Engineering Bugs Caught & Resolved During Task 1

Every item below reflects an actual bug caught during code review and pre-runtime checks before committing `046516f`:

| Bug Caught | Exact File & Line | Root Cause & Impact | Verified Fix Applied |
| :--- | :--- | :--- | :--- |
| **`req.params` Object Not Destructured** | `user.controller.js:461` | `const targetUserId = req.params;` passed `{ targetUserId: "..." }` into `ObjectId.isValid()`, failing every pin request with `400`. | Changed to `const { targetUserId } = req.params;` (`line 462`). |
| **Broken HTTP Status Codes in Error Middleware** | `error.middleware.js:4, 12–15` | Set `err.status` (`400`/`409`) while line `30` read `err.statusCode \|\| 500`, turning duplicate/validation errors into HTTP `500`, plus unguarded `err.errorResponse.keyValue`. | Fixed to `err.statusCode = 400 / 409` with `err.keyValue \|\| err.errorResponse?.keyValue \|\| {}` fallback. |
| **Missing `.js` Import & Catch Variable Mismatch** | `pinMuteChat.util.js:3, 17–23` | Missing `.js` crashed Node ESM boot (`ERR_MODULE_NOT_FOUND`), and `catch (error) { ... throw err; }` threw `ReferenceError`. | Added `.js` extension and unified `catch (err) { ... throw err; }`. |
| **Wrong Query Key `target` + Dead Mute Fallback** | `webPush.util.js:70, 80` | Queried `{ target: sender._id }` instead of `{ targetId: sender._id }`, returning `null` always, alongside leftover `isSenderMutedByReceiver(receiver.mutedChats, ...)` call. | Fixed to `targetId: sender._id` and removed dead `isSenderMutedByReceiver` function & call. |
| **`const` Reassignment Crash in `toggleMuteChat`** | `user.controller.js:560–561` | Declared `const isMuted = false; const mutedUntil = null;`—every mute branch reassigning them threw `TypeError: Assignment to constant variable`. | Changed both declarations to `let`. |
| **Accidental 3:00 AM Row Deletion Hazard** | `sweeper.util.js:45–49` | `deleteMany({ isPinned: false, isMuted: false })` risked permanently erasing Rollout 4 `isBlocked`, `clearedAt`, and `wallpaper` data at 3:00 AM. | Removed `deleteMany` and unused `userModel` import completely (`lines 4, 45–49`). |
| **Frontend `3`-Pin UI Blocker** | `HomePage.jsx:1446–1451` | Frontend kept checking `pinnedCount >= 3` and calling `togglePinChatApi(targetUserId)` without `action`. | Removed 3-pin block and passed `{ action: nextPinned ? "pin" : "unpin" }` via `api.js`. |

---

## 11. Old vs. New Architectural & Performance Comparison (Rollout 3 vs. Task 1)

| Aspect | **Old (`Rollout 3` — Embedded on `User`)** | **New (`Task 1` — `UserChatPreference` + Unlimited Pins)** | **Observed Trade-Off & Impact** |
| :--- | :--- | :--- | :--- |
| **`User` Document Growth** | Grew with every muted/pinned contact (`pinnedChats[]` + `mutedChats[]`), and would bloat further with Rollout 4 arrays. | Strictly identity + auth + `pushSubscriptions` (`-32` schema lines removed). | **Long-term win:** Keeps `verifyJWT` / profile fetches lightweight forever. |
| **`toggleMuteChat` Write Complexity** | Nested MongoDB aggregation update pipeline (`$filter` + `$concatArrays`) scanning & rewriting entire `User.mutedChats` array. | **`O(1)` indexed document update** via `upsertPreferenceSafe` (`$set`). | **Cleaner & faster:** Zero array rewrites or `$concatArrays` pipeline overhead. |
| **`togglePinChat` Concurrency & Cap** | `"pinnedChats.2": { $exists: false }` (`max 3` cap). | **Unlimited pins** (`1` single write when `action` sent; `E11000` auto-retry safe). | **Faster + Better UX:** Zero artificial limit, zero multi-step tie-breakers. |
| **`webPush.util.js` Lookup** | **1 query** (`User.findById` reading `pushSubscriptions` + `mutedChats`). | **2 parallel queries** inside `Promise.all` (`User` + `UserChatPreference.findOne`). | **Same wall-clock latency (`~1–2 ms` in parallel), +1 small indexed read.** Worthwhile because Feature 26 `isBlocked` later piggybacks on that exact `findOne`. |
| **3:00 AM Sweeper (`sweeper.util.js`)** | Unindexed array `$pull` across `users` (`{ "mutedChats.mutedUntil": ... }`). | **Indexed `updateMany`** using `{ isMuted: 1, mutedUntil: 1 }` resetting mute fields only. | **Faster & Rollout-4 safe:** Won't drop `isBlocked`/`clearedAt`/`wallpaper`. |
| **Multi-Tab Double-Click Safety** | Blind toggle only on Pin; rapid clicks could flip state unpredictably. | Frontend sends explicit `{ action: "pin" \| "unpin" }`. | **100% idempotent** across rapid clicks and Phone $\leftrightarrow$ Laptop sync. |
| **Group Chat Readiness (Rollout 6)** | Requires polymorphic `User` array overhaul. | Ready natively (`targetType: "user" \| "group"`). | **Zero future schema redesign.** |

---

## 12. Database Schema, Helpers, API Contracts & Component Inventory

### Modified & Created Files in Task 1 (Part of Commit `046516f`)

| File | Symbol / Responsibility | Verified Lines / Details |
| :--- | :--- | :--- |
| **[userChatPreference.model.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/models/userChatPreference.model.js)** | Schema + 3 indexes + `isPreferenceMutedActive` | `lines 1–60`; unique `{ userId: 1, targetId: 1 }`, `{ userId: 1, isPinned: 1 }`, `{ isMuted: 1, mutedUntil: 1 }`. |
| **[pinMuteChat.util.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/utils/pinMuteChat.util.js)** | `upsertPreferenceSafe(userId, targetId, fieldsToSet)` | `lines 1–25`; silent `E11000` concurrent upsert retry helper. |
| **[migrateChatPreferences.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/scripts/migrateChatPreferences.js)** | Idempotent `bulkWrite` backfill + `--cleanup` | `lines 1–121`; merges `pinnedChats` + unexpired `mutedChats` via raw `collection`. |
| **[user.model.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/models/user.model.js)** | Cleaned `User` identity & `pushSubscriptions` schema | `lines 1–101`; `pinnedChats` & `mutedChats` removed after `--cleanup`. |
| **[error.middleware.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/middlewares/error.middleware.js)** | Fixed `err.statusCode` (`400` / `409`) handling | `lines 1–39`; safe `err.keyValue \|\| err.errorResponse?.keyValue` check. |
| **[user.controller.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/controllers/user.controller.js)** | `togglePinChat`, `toggleMuteChat` | `lines 460–636`; unlimited atomic pin + 3-case `UserChatPreference` mute. |
| **[webPush.util.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/utils/webPush.util.js)** | `sendPushToUser` parallel mute check | `lines 54–68`; checks `isPreferenceMutedActive(senderpref)`. |
| **[sweeper.util.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/utils/sweeper.util.js)** | `initSweeperJob` mute-field reset | `lines 32–44`; `$set` resets expired mutes without `deleteMany`. |
| **[api.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/client/src/api/api.js)** | `togglePinChatApi(targetUserId, payload = {})` | `lines 102–104`; forwards optional `{ action }` payload. |
| **[HomePage.jsx](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/client/src/pages/HomePage.jsx)** | `handleTogglePin` unlimited pins | `lines 1441–1471`; removed `pinnedCount >= 3` check + sends `{ action }`. |

---

## 13. Conclusion: Task 1 Architectural Verdict

**Task 1** cleanly decoupled private chat relationship preferences from global user identity (`User`) and shared room state (`Conversation`), turning every pin, mute, block, clear, and wallpaper preference into a single indexed `(userId, targetId)` record while upgrading Txtro to **1-query unlimited pinning**. With zero frontend regressions, verified zero-loss migration, and `error.middleware.js` / `sweeper.util.js` hardened against edge-case failures, Txtro's persistence layer is permanently prepared for **Task 2 (Scoped Presence, Conversation-First Sidebar & Backend User Search)**, **Task 3 (Multi-Device Sync & Per-Device Push Pairing)**, and **Rollout 4 (`Features 22–28`)**.

---

# Task 2: Contact-Scoped Presence (`presence:<id>` Rooms), Pure Conversation-Only Sidebar & Global Backend User Search

---

## Table of Contents (Task 2)
1. [Task 2 Executive Summary & Core Objectives](#1-task-2-executive-summary--core-objectives)
2. [Eliminating the $O(N^2)$ Presence Storm via Socket.IO Rooms](#2-eliminating-the-on2-presence-storm-via-socketio-rooms)
3. [Temporary Watchers, Permanent Rooms & The Leave-Room Trap](#3-temporary-watchers-permanent-rooms--the-leave-room-trap)
4. [Sidebar Architecture Debate: Pure Conversation-Only vs. Directory Fill](#4-sidebar-architecture-debate-pure-conversation-only-vs-directory-fill)
5. [Clean Backend Separation: `userMetadata.util.js` vs. Lean Controllers](#5-clean-backend-separation-usermetadatautiljs-vs-lean-controllers)
6. [Two-Sided First-Contact Discovery & Live UI Synchronization](#6-two-sided-first-contact-discovery--live-ui-synchronization)
7. [Complete User-Journey Matrix & Sequence Diagram (`UI <-> Backend <-> Socket`)](#7-complete-user-journey-matrix--sequence-diagram-ui---backend---socket)
8. [Real Engineering Bugs Caught & Resolved During Task 2](#8-real-engineering-bugs-caught--resolved-during-task-2)
9. [Comprehensive Old vs. New Comparison (Rollout 3 vs. Rollout 3.5 Tasks 1 & 2)](#9-comprehensive-old-vs-new-comparison-rollout-3-vs-rollout-35-tasks-1--2)
10. [Task 2 API Contracts, Socket Events & Component Inventory](#10-task-2-api-contracts-socket-events--component-inventory)
11. [Rollout 4 & Enterprise Scale Readiness Audit](#11-rollout-4--enterprise-scale-readiness-audit)
12. [Conclusion: Task 2 Architectural Verdict & Monday Bookmark (Task 3)](#12-conclusion-task-2-architectural-verdict--monday-bookmark-task-3)

---

## 1. Task 2 Executive Summary & Core Objectives

While **Task 1** eliminated MongoDB schema bloat inside `User`, running Txtro on an Oracle Cloud Free Tier `VM.Standard.E2.1.Micro` (`1 OCPU / 1 GB RAM`) at `5,000+` registered users exposed **four critical real-time and discovery bottlenecks**:

1. **Global $O(N^2)$ Presence Broadcasts (`socket.js`):** Every connect/disconnect blasted `io.emit("getOnlineUsers", Object.keys(userSocketMap))` and `io.emit("userStatusUpdate", ...)` to every stranger connected to Txtro.
2. **Signup-Order Sidebar Pagination (`"Page 245"` Bug):** `getAllUsersWithMetadata` used `.skip(skip).limit(limit)` in raw database order—burying newly active User `#4,912` on Page 245 instead of Page 1.
3. **Client-Only RAM Contact Search:** Filtering `users` strictly in React state searched only the first `20` loaded profiles.
4. **Dropped Live Stranger Messages:** `handleNewMessage` only updated contacts already present in `usersRef.current`, silently ignoring first-time messages from un-loaded senders until page refresh.

**Task 2** replaces all four simultaneously with **Contact-Scoped `presence:<id>` Rooms**, a **Pure Conversation-Only Sidebar**, a **Global Debounced Backend Contact Search (`GET /api/v1/users/search`)**, and **Automatic First-Contact Promotion** across backend and frontend (`commit 046516f`).

---

## 2. Eliminating the $O(N^2)$ Presence Storm via Socket.IO Rooms

### How Old Broadcasts Broke at `5,000` Users
Previously, `server/src/socket/socket.js` ran `io.emit("getOnlineUsers", Object.keys(userSocketMap))` on every single connect and disconnect:
- Imagine a hotel with `5,000` guests where stepping into the lobby broadcasts a complete `5,000`-name guest list to all `5,000` rooms simultaneously.
- At `26 bytes` per MongoDB ID string: `5,000` connections $\times$ `5,000` recipients $\times$ `26 B` $\approx$ **`~650 MB` of outbound JSON frames** saturating a single `1 OCPU / 1 GB RAM` event loop.

### What `presence:<id>` Actually Is
A room named `"presence:<userId>"` (for example, `"presence:6af2caecc24af004b8e385dc"`) is **neither a database table nor a URL**—it is strictly an **in-memory named subscription list inside Socket.IO**:

1. **Namespace Prefix Safety:** Prefixing with `"presence:"` ensures status rooms never collide with future `"chat:<groupId>"` or `"call:<callId>"` rooms in Rollouts 4 & 6.
2. **Scoped Connect Handshake (`socket.js:67–115`):**
   - Queries the connecting user's active `Conversation` partners + pinned `UserChatPreference` targets in parallel (`Promise.all`), stores them in `socket.data.permanentPresenceIds`, and executes `socket.join(Array.from(permanentSet, (id) => \`presence:${id}\`))`.
   - Filters `permanentSet` against `userSocketMap` and sends `socket.emit("getOnlineUsers", onlineContactIds)` **strictly to the connecting socket** (`~1 KB` for `40` contacts instead of `~130 KB` for `5,000` strangers).
   - Emits `{ userId, isOnline: true }` **only to `io.to(\`presence:${userId}\`)`**.
3. **Zero-Query Disconnects (`socket.js:222–241`):**
   - Updates `isOnline: false, lastSeen` on `User` and runs `io.to(\`presence:${userId}\`).emit("userStatusUpdate", ...)` strictly in RAM (`0` conversation queries on disconnect; `~40 × 80 B = ~3.2 KB` total instead of `650 KB`–`650 MB`).
4. **Why Server Restarts Self-Heal Automatically:**
   - Although Socket.IO rooms reside in RAM and reset on `pm2 restart`, every connected browser automatically reconnects within `1–3 seconds`, triggering `io.on("connection")` to rebuild `permanentSet` and rejoin every `presence:<id>` room—while `HomePage.jsx` (`line 254`) re-emits `watchUser` on `"connect"` so even temporarily viewed search profiles stay synced!

### Bandwidth Math Comparison (`5,000` Users, Avg `40` Contacts Each)

| Traffic Event | Old (`io.emit` Global) | New (`presence:<id>` Rooms) | Reduction Factor |
| :--- | :--- | :--- | :--- |
| **`5,000` Login Wave (`getOnlineUsers`)** | `~650 MB` | `~5.2 MB` | **`~125x` smaller** |
| **`1` User Disconnect Status + List** | `~650 KB` (`getOnlineUsers` + `userStatusUpdate` to all `5,000`) | `~3.2 KB` (`userStatusUpdate` to `40` contacts only) | **`~200x` smaller** |
| **React State Count (`Sidebar.jsx:239`)** | `{onlineUsers.length} Online` included random strangers | `{onlineUsers.length} Online` accurately reflects **your online contacts** | **100% signal accuracy** |

---

## 3. Temporary Watchers, Permanent Rooms & The Leave-Room Trap

When Ram searches for a brand-new user **Arjun** (with whom zero `Conversation` exists yet) and clicks Arjun to check if he is online before texting him, Arjun isn't inside Ram's `permanentSet`.

### `watchUser` & `unwatchUser` Flow (`socket.js:147–179`)
1. **Subscribe (`watchUser`):** Frontend emits `socket.emit("watchUser", targetUserId)`. Server validates `mongoose.Types.ObjectId.isValid(targetUserId)`, joins `presence:<targetStr>`, checks `userSocketMap[targetStr]`, and replies immediately with `{ userId, isOnline, lastSeen }`.
2. **Unsubscribe (`unwatchUser`) — Avoiding the Permanent-Contact Trap:**
   - Suppose Ram leaves **John's** chat (an existing contact!) to open Shyam's chat. React's `useEffect` cleanup emits `unwatchUser(John)`.
   - If the server blindly ran `socket.leave("presence:" + John)`, **Ram would silently stop receiving John's future live status updates!**
   - **Solution (`socket.js:172–179`):** `unwatchUser` executes `socket.leave(\`presence:${targetStr}\`)` **ONLY if `!socket.data.permanentPresenceIds?.has(targetStr)`**.
3. **Permanent Promotion (`linkConversationPresence`, `socket.js:31–49`):**
   - The moment Ram sends his first message (or forwards) to Arjun in [message.controller.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/controllers/message.controller.js#L187) (`sendMessage` line `187`, `forwardMessage` line `842`), `linkConversationPresence(senderId, receiverId)` adds each user's ID to all active sockets' `permanentPresenceIds` `Set` and joins `presence:<otherId>` for both sides—converting temporary watchers into permanent presence rooms without waiting for a reconnect.
4. **Keeping `onlineUsers` Live in React (`SocketContext.jsx:36–60`):**
   - Previously `SocketContext.jsx` only updated `onlineUsers` on `"getOnlineUsers"`. Because global `"getOnlineUsers"` broadcasts were removed, [SocketContext.jsx](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/client/src/context/SocketContext.jsx#L40-L52) now listens incrementally to `"userStatusUpdate"`, adding or removing `userId` inside `onlineUsers` state (and clearing `setOnlineUsers([])` on logout).

---

## 4. Sidebar Architecture Debate: Pure Conversation-Only vs. Directory Fill

While designing `getAllUsersWithMetadata`, we evaluated two Sidebar population models:

1. **Two-Tier Hybrid (`Tier 1: Active Chats -> Tier 2: Random DB Users filling Page 1`):** Guaranteed a new user wouldn't see an empty sidebar on Day 1, but still leaked `20` random strangers into the permanent Sidebar list and still needed `userModel.countDocuments()` + `$nin` queries over `5,000+` users.
2. **Pure Conversation-Only Sidebar (`WhatsApp / Telegram Model` — Chosen):**
   - **Sidebar loads strictly chatted + pinned contacts (`Online + Offline`)**, zero random strangers.
   - New accounts with `0` chats see a clear empty prompt ([Sidebar.jsx:262](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/client/src/components/chat/Sidebar.jsx#L262)): `"No chats yet — search a name or @username above to start messaging"`.
   - New strangers appear in Search results (`GET /api/v1/users/search`) only—never entering your permanent Sidebar unless a first message is actually sent or received!

### Architectural Wins of Going Pure Conversation-Only
- Eliminates `userModel.countDocuments({ _id: { $ne: loggedInUserId } })` and Tier 2 `$nin` queries completely (`totalUsers` is simply `sortedIds.length`).
- Locks **Sidebar Contacts** and **Scoped Presence Rooms** (`permanentSet`) 1-to-1 with zero mismatch.

---

## 5. Clean Backend Separation: `userMetadata.util.js` vs. Lean Controllers

Because **three** controllers (`getAllUsersWithMetadata`, `searchUsers`, and `getContactById`) all needed identical sidebar card hydration (`lastMessage`, `unreadCount`, `isPinned`, `pinnedAt`, `isMuted`, `mutedUntil`), we isolated all reusable business helpers into [userMetadata.util.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/utils/userMetadata.util.js#L1-L148):

| Helper Export | Responsibility |
| :--- | :--- |
| **`USER_CARD_SELECT`** | Canonical public profile projection (`username fullname isOnline lastSeen avatar avatarThumb bio customStatus`). |
| **`escapeRegex(str)`** | Sanitizes regex metacharacters before building case-insensitive search queries (`searchUsers`). |
| **`sortPartnerIdsByPinAndActivity(...)`** | Sorts `Tier 1` partner IDs before fetching `User` docs (`isPinned` first $\rightarrow$ newest `lastMessage.createdAt` / `updatedAt` / `pinnedAt` descending). |
| **`enrichUsersWithMetadata(loggedInUserId, rawUsers, prefetchedConvs, prefetchedPrefs)`** | Hydrates metadata for any batch of users. Uses pre-fetched data on Sidebar loads (`0` redundant queries) or scopes `conversationModel.find` + `userChatPreferenceModel.find` + `messageModel.aggregate` strictly to `targetIds` / `matchedConvIds` during search & single-contact lookups! |

Inside [user.controller.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/controllers/user.controller.js), all three endpoints stay under ~35–75 clean lines and preserve exact sorted order (`orderedUsers = pageIds.map((id) => docMap.get(id))`, compensating for MongoDB `$in` unordered returns).

---

## 6. Two-Sided First-Contact Discovery & Live UI Synchronization

Wiring Pure Conversation-Only Sidebar + Global Search across [HomePage.jsx](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/client/src/pages/HomePage.jsx) and [Sidebar.jsx](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/client/src/components/chat/Sidebar.jsx) covered **five subtle UI edge cases**:

1. **Shared `upsertContactInList` Helper (`HomePage.jsx:113`):** Updates an existing contact or prepends a newly discovered contact, then immediately runs `sortContactsByPinAndActivity`.
2. **Hybrid Zero-Latency + `250 ms` Debounced Search (`HomePage.jsx:204–245`, `1829–1837`):**
   - Typing immediately filters already-loaded `users` (`0 ms` feedback) while firing an `AbortController`-guarded `searchUsersApi` call after `250 ms` (or immediately on `Enter` at `line 1862`).
   - Merges `[...filteredLocalUsers, ...remoteSearchedUsers.filter((u) => !localMatchIds.has(u._id))]` cleanly without duplicates.
3. **Outgoing First Message + Error Rollback (`HomePage.jsx:795–860`):**
   - Captures `wasInSidebar` before optimistic insert so sending a first message to a searched user puts them in the Sidebar immediately—while an aborted/failed upload removes them cleanly instead of leaving a ghost contact!
4. **Incoming First Message From New Stranger (`handleNewMessage`, `HomePage.jsx:1210–1290`):**
   - If `isKnownContact` is `true`, updates synchronously; if `false`, calls `getContactByIdApi(contactId)` asynchronously and prepends the brand-new sender straight to the top of `users` with `unreadCount >= 1`.
5. **Cold/Warm Push Deep-Link Fallbacks & Pagination (`HomePage.jsx:154`, `178`, `311`; `Sidebar.jsx:546`):**
   - If `/?chat=<senderId>` or Service Worker `NOTIFICATION_CLICK` targets a contact on Page 2+, falls back to `getContactByIdApi` so lock-screen notification taps always open cleanly.
   - `handleLoadMoreUsers` appends Page `N+1` contacts (`hasMoreUsers`) deduplicated by `_id` via the `Load more chats` button in `Sidebar.jsx`.

---

## 7. Complete User-Journey Matrix & Sequence Diagram (`UI <-> Backend <-> Socket`)

```text
[Ram Browser]                  [Socket.IO + Express]                 [MongoDB]                 [John / Stranger Arjun]
      |                                   |                              |                                |
      | 1. Connect + GET /all/metadata    |                              |                                |
      |---------------------------------->| 2. Query Convs + Pins ONLY   |                                |
      |                                   |----------------------------->|                                |
      |                                   |  socket.join(presence:John)  |                                |
      |  socket.emit("getOnlineUsers",    |                              |                                |
      |     [John]) + Page 1 contacts     |                              |                                |
      |<----------------------------------|                              |                                |
      |                                   |                              |  3. John disconnects           |
      |                                   |<--------------------------------------------------------------|
      |  io.to("presence:John")           |  0 DB reads for partner list |                                |
      |  -> userStatusUpdate(false)       |                              |                                |
      |<----------------------------------|                              |                                |
      |                                   |                              |                                |
      | 4. Type "Arjun" -> GET /search?q  |----------------------------->| (Matched Arjun card returned)  |
      | 5. Click Arjun -> watchUser(Arjun)|  join("presence:Arjun")      |                                |
      |---------------------------------->|  reply live isOnline/lastSeen|                                |
      |                                   |                              |                                |
      | 6A. Leave without texting         |                              |                                |
      |     -> unwatchUser(Arjun)         |  !permanentPresenceIds? Leave!                                |
      |                                   |                              |                                |
      | 6B. Send Message #1 to Arjun      |                              |                                |
      |---------------------------------->|  linkConversationPresence()  |                                |
      |  upsertContactInList (Sidebar)    |  (Permanent join both sides) |  newMessage -> Arjun calls     |
      |                                   |----------------------------->|  /contact/:Ram -> prepends Ram |
```

---

## 8. Real Engineering Bugs Caught & Resolved During Task 2

| Bug Caught | Exact File & Line | Root Cause & Impact | Verified Fix Applied |
| :--- | :--- | :--- | :--- |
| **`Arary.from` Typo Crash** | `socket.js:101` | Misspelled `Array` threw `ReferenceError: Arary is not defined` on every login. | Corrected to `Array.from(permanentSet)`. |
| **Inverted `watchUser` ID Guard** | `socket.js:150` | `if (!targetUserId \|\| mongoose.Types.ObjectId.isValid(targetUserId)) return;` exited early on all **valid** IDs. | Added `!` negation: `!mongoose.Types.ObjectId.isValid(targetUserId)`. |
| **`lastseen` Case Typo** | `socket.js:162` | `.select("lastseen")` didn't match schema field `lastSeen`, returning `null` for offline watched contacts. | Fixed to `.select("lastSeen")`. |
| **Commented Global Broadcast Line** | `socket.js:146` | Leftover `// io.emit("getOnlineUsers", ...)` contradicted scoped presence. | Deleted cleanly. |
| **Missing `.js` Extensions in Utility** | `userMetadata.util.js:1–3` | Relative imports lacked `.js` (`ERR_MODULE_NOT_FOUND` on Node ESM startup). | Fixed all 3 imports to `.model.js`. |
| **Export Name Typo & Missing Response** | `user.controller.js:15, 187, 193` | Imported/called non-existent `enrichedUsersWithMetadata` AND omitted `new ApiResponse(...).send(res)` in `getAllUsersWithMetadata` (causing hang). | Unified on `enrichUsersWithMetadata` and added `ApiResponse` + pagination send (`lines 194–201`). |
| **Frozen Live `onlineUsers` Dots** | `SocketContext.jsx:40–52` | Without global `getOnlineUsers` pushes, `onlineUsers` never updated on subsequent connects/disconnects. | Added incremental `userStatusUpdate` listener + `setOnlineUsers([])` logout reset. |

---

## 9. Comprehensive Old vs. New Comparison (Rollout 3 vs. Rollout 3.5 Tasks 1 & 2)

| Dimension | **Old (`Rollout 3` — `main`)** | **New (`Rollout 3.5` Tasks 1 & 2 — `046516f`)** | **Net Verdict** |
| :--- | :--- | :--- | :--- |
| **Presence Scope & Wave Cost (`5,000` users)** | Global `io.emit` (`~650 MB` per login wave). | `presence:<id>` rooms (`~5.2 MB` login wave; `~3.2 KB` per disconnect). | **`125x–200x` less network traffic** |
| **Sidebar Initial Query (`getAllUsersWithMetadata`)** | `countDocuments()` over all users + signup-order `.skip().limit()` + full-user unread aggregation (**Page 245 bug**). | Conversations + pins only, sorted before fetching user docs, unread aggregation scoped strictly to `matchedConvIds`. | **Zero stranger scans; active chats always Page 1** |
| **Sidebar Contact Model** | Showed `20` random DB strangers even with 0 chats. | Strict **Chatted + Pinned only** (`Online + Offline`). New signups see guided empty state (`Sidebar.jsx:262`). | **WhatsApp privacy & zero clutter** |
| **Contact Search** | Client RAM filter on `20` loaded contacts (`0` results for User `#4,912`). | Hybrid `0 ms` local filter + `250 ms` debounced `GET /api/v1/users/search` across DB. | **Finds anyone out of `5,000+` users** |
| **New Stranger Messages (`handleNewMessage`)** | Ignored sender if not already in `users` until refresh. | Auto-fetches via `/users/contact/:id` and prepends live + promotes presence (`linkConversationPresence`). | **Zero dropped incoming chats** |
| **Pin & Mute Architecture (`Task 1`)** | Embedded `User` arrays (`max 3` cap, `$concatArrays` pipeline). | Normalized `UserChatPreference` + Unlimited Pins + `1`-write idempotent `{ action }` + safe sweeper. | **Cleaner `User`, faster writes, Group-ready** |
| **Known Remaining Gap (Target: Task 3)** | Missing `Phone <-> Laptop` edit/delete/send sync & Focused Laptop silencing locked Phone pushes. | Unchanged in Tasks 1–2 (deliberately scoped to **Task 3**). | **Scheduled next on Monday** |

---

## 10. Task 2 API Contracts, Socket Events & Component Inventory

### REST Endpoints (`server/src/routes/user.routes.js`)

| Route | Controller (`user.controller.js`) | Responsibility |
| :--- | :--- | :--- |
| **`GET /api/v1/users/all/metadata?page=1&limit=20`** | `getAllUsersWithMetadata` (`lines 116–202`) | Conversation-first + pinned pagination strictly across user's contacts. |
| **`GET /api/v1/users/search?q=...&limit=20`** | `searchUsers` (`lines 678–712`) | Regex-escaped search across DB (`username`/`fullname`) enriched with chat metadata. |
| **`GET /api/v1/users/contact/:targetUserId`** | `getContactById` (`lines 717–736`) | Single enriched contact card for live new-stranger messages & notification deep-links. |

### Socket.IO Events (`server/src/socket/socket.js` & `SocketContext.jsx`)

- **`getOnlineUsers` (`server -> connecting socket`):** Emits ONLY `onlineContactIds` (intersection of user's `permanentPresenceIds` and `userSocketMap`).
- **`userStatusUpdate` (`server -> io.to("presence:<id>")`):** Scoped `{ userId, isOnline, lastSeen }` consumed by `SocketContext.jsx` (`onlineUsers`) & `HomePage.jsx` (`selectedUser` / `users`).
- **`watchUser` / `unwatchUser` (`client -> server`):** Temporary presence room subscription for un-messaged search profiles, protected by `permanentPresenceIds` guard.

### Modified & Created Files (Commit `046516f`)
- **Backend:** [socket.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/socket/socket.js), [userMetadata.util.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/utils/userMetadata.util.js), [user.controller.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/controllers/user.controller.js), [user.routes.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/routes/user.routes.js), [message.controller.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/server/src/controllers/message.controller.js).
- **Frontend:** [SocketContext.jsx](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/client/src/context/SocketContext.jsx), [api.js](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/client/src/api/api.js), [Sidebar.jsx](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/client/src/components/chat/Sidebar.jsx), [HomePage.jsx](file:///d:/Self%20Study/NODE_DEEP_DIVE/SOCKET_PRACTICE/client/src/pages/HomePage.jsx).

---

## 11. Rollout 4 & Enterprise Scale Readiness Audit

1. **Feature 26 (`Block / Unblock`) Ready:** Checking `isBlocked` inside `presence:` joins, `watchUser`, and `searchUsers` takes 2 lines inside one scoped engine—no global broadcasts to patch.
2. **Feature 22/23 (`WebRTC Calling`) Ready:** Scoped presence guarantees call signaling and `CallLog` updates sort cleanly inside `getAllUsersWithMetadata`.
3. **Phase 3 Horizontal Clustering (`@socket.io/redis-adapter`):** Because all status broadcasts emit cleanly to native rooms (`io.to("presence:" + userId)`), adding `@socket.io/redis-adapter` scales across multi-node clusters without altering event emitters. *(At `100k+` user directories later, `searchUsers` regex can upgrade cleanly to a MongoDB Atlas Search / prefix index.)*

---

## 12. Conclusion: Task 2 Architectural Verdict & Monday Bookmark (Task 3)

**Task 2** verified cleanly end-to-end—backend ESM module loading passed (`ESM_IMPORTS_OK`), and `npm --prefix client run build` succeeded (`2063` modules transformed in `16.71 s`) before pushing commit `046516f` to `origin/feat/rollout-3.5-foundation`.

### Next Bookmark: **Task 3 — Multi-Device Sync & Per-Device Push Pairing**
1. Complete `sendMessage` (`clientTempId`), `editMessage`, `deleteForMe`, and `deleteForEveryone` multi-device socket reconciliation (`Phone <-> Laptop`).
2. Pair `socket.id` with device Web Push `endpoint` + `navigator.setAppBadge` so a focused Laptop tab never silences locked-Phone notifications or Rollout 4 incoming WebRTC calls.
