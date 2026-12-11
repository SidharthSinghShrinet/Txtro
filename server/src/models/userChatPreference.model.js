import mongoose from "mongoose";

const userChatPreferenceModel = new mongoose.Schema(
    {
        userId: {
            type: mongoose.Schema.Types.ObjectId,
            ref: "User",
            required: true
        },
        targetId: {
            type: mongoose.Schema.Types.ObjectId,
            required: true
        },
        targetType: {
            type: String,
            enum: ["user", "group"],
            default: "user"
        },
        isPinned: {
            type: Boolean,
            default: false
        },
        pinnedAt: {
            type: Date,
            default: null
        },
        isMuted: {
            type: Boolean,
            default: false
        },
        mutedUntil: {
            type: Date,
            default: null    // null + isMuted:true = Muted Always; future Date = Timed Mute
        },
        mutedAt: {
            type: Date,
            default: null
        }
    },
    {
        timestamps: true
    }
);


// 1. Guarantees 1 unique settings doc per (userId, targetId) + O(1) lookup
userChatPreferenceModel.index({ userId: 1, targetId: 1 }, { unique: true });

// 2. Speeds up sidebar pinned queries & 3:00 AM mute cleanup
userChatPreferenceModel.index({ userId: 1, isPinned: 1 })
userChatPreferenceModel.index({ isMuted: 1, mutedUntil: 1 })

// Shared single-source-of-truth helper for checking if mute is currently active
export const isPreferenceMutedActive = (pref, now = new Date()) => {
    if (!pref || !pref.isMuted) return false;
    if (pref.mutedUntil === null || pref.mutedUntil === undefined) return true;
    return new Date(pref.mutedUntil) > now;
}

export default mongoose.model("UserChatPreference", userChatPreferenceModel);