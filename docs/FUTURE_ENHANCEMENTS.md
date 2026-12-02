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

### 3. Sender Multi-Device Sync for `sendMessage`
- **Target:** Optional consistency pass (already implemented for `forwardMessage`)
- **Goal:** Emit `"newMessage"` to `getReceiverSocketIds(senderId)` inside `sendMessage` as well so regular outgoing messages also sync live across `Phone <-> Laptop` (the frontend `handleNewMessage` in `HomePage.jsx` already supports `isFromMe` deduplication).
