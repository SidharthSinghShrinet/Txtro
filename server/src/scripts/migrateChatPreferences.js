import dotenv from "dotenv";
dotenv.config();
import mongoose from "mongoose";
import connectDB from "../config/db.js";
import userModel from "../models/user.model.js";
import userChatPreferenceModel from "../models/userChatPreference.model.js";

const shouldCleanupLegacy = process.argv.includes("--cleanup");

const migrateChatPreferences = async () => {
    await connectDB();

    const now = new Date();
    const usersWithLegacyPrefs = await userModel.collection
        .find(
            {
                $or: [
                    { "pinnedChats.0": { $exists: true } },
                    { "mutedChats.0": { $exists: true } },
                ],
            },
            { projection: { _id: 1, pinnedChats: 1, mutedChats: 1 } }
        )
        .toArray();

    console.log(`Found ${usersWithLegacyPrefs.length} users with legacy pin/mute data.`);

    const bulkOps = [];

    for (const user of usersWithLegacyPrefs) {
        // Merge pin + mute entries per targetId before writing
        const mergedByTarget = new Map();

        for (const pin of user.pinnedChats || []) {
            if (!pin?.userId) continue;
            const key = pin.userId.toString();
            mergedByTarget.set(key, {
                userId: user._id,
                targetId: pin.userId,
                targetType: "user",
                isPinned: true,
                pinnedAt: pin.pinnedAt ? new Date(pin.pinnedAt) : now,
            });
        }

        for (const mute of user.mutedChats || []) {
            if (!mute?.userId) continue;
            const isTimedExpired =
                mute.mutedUntil !== null &&
                mute.mutedUntil !== undefined &&
                new Date(mute.mutedUntil) <= now;

            if (isTimedExpired) continue;

            const key = mute.userId.toString();
            const existing = mergedByTarget.get(key) || {
                userId: user._id,
                targetId: mute.userId,
                targetType: "user",
            };

            mergedByTarget.set(key, {
                ...existing,
                isMuted: true,
                mutedUntil: mute.mutedUntil ? new Date(mute.mutedUntil) : null,
                mutedAt: mute.mutedAt ? new Date(mute.mutedAt) : now,
            });
        }

        for (const pref of mergedByTarget.values()) {
            bulkOps.push({
                updateOne: {
                    filter: { userId: pref.userId, targetId: pref.targetId },
                    update: {
                        $set: {
                            targetType: pref.targetType,
                            ...(pref.isPinned ? { isPinned: true, pinnedAt: pref.pinnedAt } : {}),
                            ...(pref.isMuted
                                ? {
                                    isMuted: true,
                                    mutedUntil: pref.mutedUntil,
                                    mutedAt: pref.mutedAt,
                                }
                                : {}),
                        },
                    },
                    upsert: true,
                },
            });
        }
    }

    if (bulkOps.length > 0) {
        const result = await userChatPreferenceModel.bulkWrite(bulkOps);
        console.log("Migration bulkWrite complete:", {
            upsertedCount: result.upsertedCount,
            modifiedCount: result.modifiedCount,
            matchedCount: result.matchedCount,
        });
    } else {
        console.log("No active pin/mute preferences needed migration.");
    }

    if (shouldCleanupLegacy) {
        const unsetRes = await userModel.collection.updateMany(
            {},
            { $unset: { pinnedChats: "", mutedChats: "" } }
        );
        console.log("Cleaned legacy fields from Users:", unsetRes.modifiedCount);
    } else {
        console.log("Tip: Verify data in MongoDB, then re-run with --cleanup to drop legacy arrays.");
    }

    await mongoose.disconnect();
};

migrateChatPreferences().catch(async (err) => {
    console.error("Migration failed:", err);
    await mongoose.disconnect();
    process.exit(1);
});