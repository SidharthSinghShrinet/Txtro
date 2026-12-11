import conversationModel from "../models/conversation.model.js";
import messageModel from "../models/message.model.js";
import userChatPreferenceModel, { isPreferenceMutedActive } from "../models/userChatPreference.model.js";

export const USER_CARD_SELECT =
    "username fullname isOnline lastSeen avatar avatarThumb bio customStatus";

export const escapeRegex = (str = "") =>
    str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Sorts partner IDs cleanly: Pinned first -> newest message / activity descending
export const sortPartnerIdsByPinAndActivity = (
    partnerIds = [],
    convByPartner = new Map(),
    pinnedByPartner = new Map()
) => {
    return [...partnerIds].sort((aId, bId) => {
        const aPinned = pinnedByPartner.has(aId);
        const bPinned = pinnedByPartner.has(bId);
        if (aPinned !== bPinned) return aPinned ? -1 : 1;

        const aConv = convByPartner.get(aId);
        const bConv = convByPartner.get(bId);

        const aTime = aConv?.lastMessage?.createdAt
            ? new Date(aConv.lastMessage.createdAt).getTime()
            : aConv?.updatedAt
                ? new Date(aConv.updatedAt).getTime()
                : pinnedByPartner.get(aId)?.pinnedAt
                    ? new Date(pinnedByPartner.get(aId).pinnedAt).getTime()
                    : 0;

        const bTime = bConv?.lastMessage?.createdAt
            ? new Date(bConv.lastMessage.createdAt).getTime()
            : bConv?.updatedAt
                ? new Date(bConv.updatedAt).getTime()
                : pinnedByPartner.get(bId)?.pinnedAt
                    ? new Date(pinnedByPartner.get(bId).pinnedAt).getTime()
                    : 0;

        return bTime - aTime;
    });
};

// Attaches lastMessage, unreadCount, isPinned, pinnedAt, isMuted, mutedUntil to any user card list
export const enrichUsersWithMetadata = async (
    loggedInUserId,
    rawUsers = [],
    prefetchedConvs = null,
    prefetchedPrefs = null
) => {
    if (!rawUsers.length) return [];

    const targetIds = rawUsers.map((u) => u._id);

    // Use pre-fetched data if passed (Sidebar), else query scoped strictly to targetIds (Search / Single Contact)
    const [conversations, prefs] = await Promise.all([
        prefetchedConvs
            ? Promise.resolve(prefetchedConvs)
            : conversationModel
                .find({
                    $and: [
                        { participants: loggedInUserId },
                        { participants: { $in: targetIds } },
                    ],
                })
                .populate({
                    path: "lastMessage",
                    select:
                        "message senderId receiverId createdAt status messageType attachments",
                })
                .select("participants lastMessage updatedAt")
                .lean(),
        prefetchedPrefs
            ? Promise.resolve(prefetchedPrefs)
            : userChatPreferenceModel
                .find({
                    userId: loggedInUserId,
                    targetId: { $in: targetIds },
                    $or: [{ isPinned: true }, { isMuted: true }],
                })
                .select("targetId isPinned pinnedAt isMuted mutedUntil")
                .lean(),
    ]);

    const conversationMap = new Map();
    const matchedConvIds = [];
    for (const conv of conversations) {
        const otherId = conv.participants.find(
            (id) => id.toString() !== loggedInUserId.toString()
        );
        if (otherId) {
            conversationMap.set(otherId.toString(), conv);
            matchedConvIds.push(conv._id);
        }
    }

    // Count unread messages ONLY for conversations present in this batch
    const unreadAggregations =
        matchedConvIds.length > 0
            ? await messageModel.aggregate([
                {
                    $match: {
                        conversationId: { $in: matchedConvIds },
                        receiverId: loggedInUserId,
                        status: { $ne: "read" },
                    },
                },
                {
                    $group: {
                        _id: "$conversationId",
                        unreadCount: { $sum: 1 },
                    },
                },
            ])
            : [];

    const unreadCountMap = new Map(
        unreadAggregations.map((item) => [item._id.toString(), item.unreadCount])
    );

    const pinnedMap = new Map();
    const mutedMap = new Map();
    const now = new Date();
    for (const pref of prefs || []) {
        const key = pref.targetId.toString();
        if (pref.isPinned) pinnedMap.set(key, pref);
        if (isPreferenceMutedActive(pref, now)) mutedMap.set(key, pref);
    }

    return rawUsers.map((user) => {
        const key = user._id.toString();
        const conv = conversationMap.get(key);
        const unreadCount = conv ? unreadCountMap.get(conv._id.toString()) || 0 : 0;
        const pinEntry = pinnedMap.get(key);
        const muteEntry = mutedMap.get(key);

        return {
            ...user,
            lastMessage: conv?.lastMessage || null,
            unreadCount,
            isPinned: Boolean(pinEntry),
            pinnedAt: pinEntry?.pinnedAt || null,
            isMuted: Boolean(muteEntry),
            mutedUntil: muteEntry?.mutedUntil ?? null,
        };
    });
};