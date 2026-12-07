# Txtro — Future Enhancements & Scale Roadmap

This document tracks planned architectural optimizations and follow-up enhancements deferred for later phases so current rollouts stay lean, fast, and shippable.

---

## Feature 18 (Pinned & Muted Chats) — Scale & UX Enhancements

### 1. Client-Side Local-First Cache (IndexedDB)
- **Target:** Future performance pass (post-Rollout 3)
- **Goal:** Cache the contact list, `lastMessage`, `isPinned`, `isMuted`, and `mutedUntil` metadata in IndexedDB so opening Txtro renders the Sidebar in `< 16ms` before the network (`GET /api/v1/users/all/metadata`) even responds.
- **Notes:** Hydrate UI immediately from IndexedDB, then reconcile silently when fresh API metadata arrives.

### 2. Normalized `UserChatPreference` Collection + MongoDB TTL Index
- **Target:** Future massive-scale / Group Edition (Rollout 4+ when a single user has thousands of chats/channels)
- **Goal:** Extract `pinnedChats` and `mutedChats` out of the `User` document into a dedicated `UserChatPreference` collection (`{ userId, targetId, isPinned, pinnedAt, mutedUntil }`) with compound index `{ userId: 1, targetId: 1 }` and a MongoDB TTL index on `mutedUntil`.
- **Why Deferred:** At 1-to-1 chat scale, keeping them embedded on `User` is faster (0 extra collection queries for Feature 21 Web Push) and nowhere near MongoDB's 16 MB document limit. Once normalized with a TTL index, MongoDB will also auto-delete expired mute records without needing the 3:00 AM `node-cron` sweeper.

### 3. Server-Side & Foreground Mute Integration (Web Push + Sound Chimes)
- **Target:** **Feature 21** (Web Push Notifications & Audio Chimes)
- **Goal:**
  - **Foreground:** Skip playing incoming audio chimes when `isContactMutedActive(sender)` is `true`.
  - **Background / Browser Closed:** In `sendMessage`, read `receiver.mutedChats` alongside `receiver.pushSubscriptions` in the same `User` query, and suppress Web Push delivery when `mutedUntil === null || mutedUntil > now`.
- **Implementation Note:** Encapsulate the backend mute check in a small reusable helper so any future migration to `UserChatPreference` only touches one place.

---

## Feature 19 (Message Forwarding) — Future Enhancements

### 1. Multi-Message Selection & Batch Forwarding
- **Target:** Future UX polish (post-Rollout 3)
- **Goal:** Allow users to enter selection mode in chat, check multiple messages (text, photos, docs), and forward them together to 1–5 contacts in one action.

### 2. Cloud Media Reference Counting (`refCount`)
- **Target:** Future storage optimization (only needed if `deleteForEveryone` begins physically purging OCI objects)
- **Goal:** Track a reference count per OCI `fileKey` across original and forwarded messages so deleting an original message never breaks `fileUrl`s in forwarded chats, and OCI objects are purged only when `refCount === 0`.

---

## Multi-Device Sync (`Phone <-> Laptop`) — Deferred Rollout 1–2 Actions

- **Already Live:** Profile updates (`user:profile_updated`), Pin/Mute (`chatPreferencesUpdated`), Starred messages (`messageStarredUpdated`), Message Forwarding (`newMessage` to `senderSocketIds`), and Reactions (`messageReactionUpdated`).
- **Deferred for Dedicated Sync Pass:**
  - `sendMessage`: Emit `"newMessage"` to `senderSocketIds` with `clientTempId` reconciliation (or exclude the originating `socketId`) so outgoing messages sync live to other open devices without optimistic flicker.
  - `deleteForMe`: Emit `"messageDeleted"` (`deleteType: "me"`) to `getReceiverSocketIds(userId)` + handle `deleteType === "me"` in `HomePage.jsx`.
  - `deleteForEveryone`: Include `senderSocketIds` in `"messageDeleted"` broadcast.
  - `editMessage`: Include `senderSocketIds` in `"messageEdited"` broadcast.

---

## Feature 20 (Shared Media, Audio, Docs & Links Drawer) — Future Enhancements

### 1. Compound Message-Type Index (`{ conversationId: 1, messageType: 1, createdAt: -1 }`)
- **Target:** 100k+ messages per conversation scale
- **Goal:** Add `{ conversationId: 1, messageType: 1, createdAt: -1 }` on `messageModel` so querying 5 PDFs or 10 voice notes inside a 100,000-text-message chat skips all text documents directly via index and executes in `~2ms`.

### 2. Per-Tab In-Memory Cache (`useSharedMedia`)
- **Target:** Future UX / speed polish
- **Goal:** Cache fetched pages per `(contactId, tab)` in a `Map` (similar to `useGlobalMessageSearch`'s `cacheRef`), invalidated on `newMessage`, `messageDeleted`, or `messageEdited`, for `0ms` instant switching back and forth between `Media`, `Audio`, `Docs`, and `Links`.

### 3. Local-First Storage (IndexedDB / SQLite)
- **Target:** Future offline-first / PWA pass
- **Goal:** Cache shared media metadata locally in IndexedDB alongside conversation history so the Shared Media Drawer opens instantaneously offline and reconciles only newer items via delta sync.

---

## Feature 21 (Web Push Notifications) & High-Scale Infrastructure — Future Enhancements

### 1. Redis + BullMQ Push Worker Queue (Rollout 4 Groups & 5,000+ Users)
- **Target:** Rollout 4 (Group Chats) or high-concurrency 1-to-1 traffic (1,000+ pushes/sec)
- **Problems Solved:**
  1. **Protects Node.js Event Loop:** Offloads CPU-heavy `ECDH + AES-GCM` Web Push encryptions and outbound HTTPS FCM/APNs calls from the Express API server into separate background Worker processes.
  2. **Crash-Proof Persistence & Auto-Retries:** Jobs stay safe in Redis across `pm2 restart` and retry automatically with exponential backoff on temporary Google/Apple `500` / `429` errors.
  3. **Rate Limiting (`429` Protection):** Throttles push bursts smoothly instead of flooding FCM/APNs with thousands of concurrent requests.
  4. **Delayed Jobs:** Enables future **Scheduled Messages** and **Disappearing Messages** without losing timers on server restarts.

### 2. Horizontal Socket.IO Scaling (`@socket.io/redis-adapter`), Scoped Presence & 5,000+ User Sidebar Architecture
- **Target:** Scale & Infrastructure Milestone (Rollout 4+ / 5,000+ registered & concurrent users — implement together as one cohesive upgrade after Rollout 3 ships)
- **Why Bundled Together:** Contact-scoped Socket.IO presence, conversation-first Sidebar pagination, backend user search, `watchUser` watch rooms, and Redis/BullMQ all depend on each other; doing them together avoids half-migrated edge cases.
- **Goals:**
  1. **Multi-Server Socket.IO (`@socket.io/redis-adapter`):** Replace single-process `userSocketMap` with `@socket.io/redis-adapter` + Redis presence store so users connected across multiple Node.js instances can message seamlessly.
  2. **Contact-Scoped Presence (Eliminate $O(N^2)$ `getOnlineUsers` Broadcasts):**
     - Remove global `io.emit("getOnlineUsers", Object.keys(userSocketMap))` on connect/disconnect in `server/src/socket/socket.js`.
     - On connect, emit `socket.emit("getOnlineUsers", onlineContactIds)` **only to the connecting socket** (filtered to existing `Conversation` partners).
     - Emit tiny `50 B` `"userStatusUpdate"` events **only to that user's active conversation partners + sockets inside room `presence:<userId>`** (instead of broadcasting to thousands of strangers).
     - Update `client/src/context/SocketContext.jsx` to add/remove `userId` in `onlineUsers` on `"userStatusUpdate"`.
  3. **`watchUser` / `unwatchUser` Temporary Presence Room (New 1-on-1 Stranger Chats):**
     - When a user opens a chat with someone they have **never messaged before** (no `Conversation` document yet), frontend emits `socket.emit("watchUser", targetUserId)` to join room `presence:<targetUserId>` and receive live status updates only while viewing that chat, and `unwatchUser` when switching away.
     - Once the first message is sent, MongoDB creates the `Conversation` document and both users automatically become permanent presence contacts.
  4. **Conversation-First Sidebar Pagination (`getAllUsersWithMetadata`) & Backend User Search:**
     - Refactor `GET /api/v1/users/all/metadata` so Page 1 always prioritizes **Pinned Chats + Active Conversations** (sorted by newest `lastMessage`), rather than `.skip(skip).limit(limit)` returning oldest registered accounts (`Users #1–#20`).
     - Add a debounced backend user search endpoint (`GET /api/v1/users/search?q=...`) so users can find any registered user out of 5,000+ without loading all accounts into browser memory.
     - Update `handleNewMessage` in `client/src/pages/HomePage.jsx` to prepend a brand-new sender into `users` (if not yet present in `prevUsers`) so incoming first-time messages always surface immediately at the top of the receiver's Sidebar.

### 3. Per-Device Endpoint Focus Pairing + App Icon Badging
- **Target:** Future multi-device UX polish
- **Goal:**
  - Pair each Socket.IO `socket.id` with that browser's push `endpoint` so a **focused Laptop** never suppresses Web Push notifications for a **locked Phone** in the user's pocket.
  - Add `navigator.setAppBadge(unreadCount)` inside `sw.js` and `HomePage.jsx` for OS app-icon unread badges.
