import * as webpush from "web-push";
import { isUserFocusedOnApp } from "../socket/socket.js";
import userModel from "../models/user.model.js";
import messageModel from "../models/message.model.js";

const MAX_STACKED_MESSAGES = 4;

let vapidConfigured = false;

const ensureVapidConfigured = () => {
    if (vapidConfigured) return true;

    const publicKey = process.env.VAPID_PUBLIC_KEY;
    const privateKey = process.env.VAPID_PRIVATE_KEY;
    const subject = process.env.VAPID_SUBJECT || "mailto:tushar15464@gmail.com";

    if (!publicKey || !privateKey) {
        return false;
    }

    webpush.setVapidDetails(subject, publicKey, privateKey);
    vapidConfigured = true;
    return true;
}

const isSenderMutedByReceiver = (mutedChats = [], senderId) => {
    const now = new Date();
    return mutedChats.some(
        (entry) =>
            entry.userId?.toString() === senderId?.toString() &&
            (entry.mutedUntil === null || new Date(entry.mutedUntil) > now)
    );
};

const buildNotificationBody = (message, maxLength = 120) => {
    const text = message?.message?.trim();
    if (text) {
        return text.length > maxLength ? `${text.slice(0, maxLength - 3)}...` : text;
    }
    switch (message?.messageType) {
        case "image":
            return "📷 Sent a photo";
        case "audio":
            return "🎤 Voice message";
        case "document":
            return "📄 Sent a document";
        case "mixed":
            return "📎 Sent attachments";
        default:
            return "New message";
    }
};

export const sendPushToUser = async ({ receiverId, sender, message }) => {
    try {
        if (!ensureVapidConfigured()) return;
        if (!receiverId || !sender?._id) return;

        // 1. Focus check: if User B currently has Txtro open & focused, skip push
        if (isUserFocusedOnApp(receiverId)) return;

        // 2. Load User B's saved browser subscriptions + mute preferences in 1 query
        const receiver = await userModel
            .findById(receiverId)
            .select("pushSubscriptions mutedChats")
            .lean();

        if (!receiver?.pushSubscriptions?.length) return;

        // 3. Mute check (Feature 18 integration): silent if User B muted User A
        if (isSenderMutedByReceiver(receiver.mutedChats, sender._id)) return;

        // 4. Build WhatsApp-style stacked notification from all unread messages by this sender
        const unreadFilter = {
            senderId: sender._id,
            receiverId,
            status: { $in: ["sent", "delivered"] },
            isDeletedForEveryone: { $ne: true },
            deletedFor: { $ne: receiverId },
            ...(message?.conversationId ? { conversationId: message.conversationId } : {}),
        };

        const [unreadCount, recentUnreadDesc] = await Promise.all([
            messageModel.countDocuments(unreadFilter),
            messageModel
                .find(unreadFilter)
                .sort({ createdAt: -1 })
                .limit(MAX_STACKED_MESSAGES)
                .select("message messageType")
                .lean(),
        ]);

        const senderName = sender.fullname || sender.username || "New Message";
        let title = senderName;
        let body = buildNotificationBody(message, 120);

        if (unreadCount > 1 && recentUnreadDesc.length > 0) {
            const chronologicalLines = recentUnreadDesc
                .reverse()
                .map((msg) => buildNotificationBody(msg, 65));
            const overflowNotice =
                unreadCount > MAX_STACKED_MESSAGES
                    ? `+${unreadCount - MAX_STACKED_MESSAGES} earlier\n`
                    : "";
            title = `${senderName} (${unreadCount} new messages)`;
            body = `${overflowNotice}${chronologicalLines.join("\n")}`;
        }

        const payload = JSON.stringify({
            title,
            body,
            icon: sender.avatarThumb || sender.avatar || "/android-chrome-192x192.png",
            badge: "/android-chrome-192x192.png",
            tag: `chat-${sender._id.toString()}`, // Replaces/groups alerts from the same sender
            data: {
                senderId: sender._id.toString(),
                conversationId: message?.conversationId?.toString() || "",
                url: "/",
            },
        });

        // 5. Send to all of User B's subscribed devices in parallel
        const results = await Promise.allSettled(
            receiver.pushSubscriptions.map((sub) =>
                webpush.sendNotification(
                    {
                        endpoint: sub.endpoint,
                        keys: {
                            p256dh: sub.keys.p256dh,
                            auth: sub.keys.auth
                        }
                    },
                    payload
                )
            )
        );

        // 6. Auto-cleanup stale/revoked browser endpoints (404 Not Found / 410 Gone)
        const staleEndpoints = [];
        results.forEach((result, idx) => {
            if (result.status === "rejected") {
                const statusCode = result.reason?.statusCode;
                if (statusCode === 404 || statusCode === 410) {
                    staleEndpoints.push(receiver.pushSubscriptions[idx].endpoint);
                } else {
                    console.error(
                        `Web Push failed (${statusCode || "unknown"}):`,
                        result.reason?.body || result.reason?.message
                    );
                }
            }
        });

        if (staleEndpoints.length > 0) {
            await userModel.findByIdAndUpdate(receiverId, {
                $pull: { pushSubscriptions: { endpoint: { $in: staleEndpoints } } }
            })
        }
    } catch (error) {
        // Push failure should NEVER crash or break message sending
        console.error("sendPushToUser error:", error.message);
    }
};