// Helper Function for Pin and Mute (reusable for mute too!)

import userChatPreferenceModel from "../models/userChatPreference.model.js";

export const upsertPreferenceSafe = async (userId, targetId, fieldsToSet) => {
    const filter = { userId, targetId };
    const update = {
        $set: {
            targetType: "user", ...fieldsToSet
        }
    };
    try {
        return await userChatPreferenceModel.findOneAndUpdate(filter, update, {
            upsert: true,
            new: true
        });
    } catch (err) {
        if (err?.code === 11000) {
            return await userChatPreferenceModel.findOneAndUpdate(filter, update, {
                new: true
            });
        }
        throw err;
    }
}