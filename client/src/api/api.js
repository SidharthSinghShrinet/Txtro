import { apiInstance } from "./axiosInstance";


export const registerUserApi = (userData) => {
    return apiInstance.post("/users/register", userData);
}

export const loginUserApi = (userData) => {
    return apiInstance.post("/users/login", userData);
}

export const logoutUserApi = () => {
    return apiInstance.get("/users/logout");
}

export const getLoggedInUserProfile = () => {
    return apiInstance.get("/users/me");
}

export const getAllUsersApi = () => {
    return apiInstance.get("/users/all");
}

export const getAllUsersWithMetadataApi = (page = 1, limit = 20) => {
    return apiInstance.get(`/users/all/metadata?page=${page}&limit=${limit}`)
}

export const searchUsersApi = (query, limit = 20, signal) => {
    const params = new URLSearchParams({ q: query, limit: String(limit) });
    return apiInstance.get(`/users/search?${params.toString()}`, { signal });
}

export const getContactByIdApi = (targetUserId) => {
    return apiInstance.get(`/users/contact/${targetUserId}`);
}

export const getMessagesApi = (userId) => {
    return apiInstance.get(`/messages/${userId}`);
}

export const sendMessageApi = (payload, userId) => {
    // payload can be a string (legacy) or an object: { message, fileUrl, messageType, fileName, fileSize, mimeType }
    const body = typeof payload === "string" ? { message: payload } : payload;
    return apiInstance.post(`/messages/send/${userId}`, body);
}

export const toggleReactionApi = (messageId, emoji) => {
    return apiInstance.post(`/messages/react/${messageId}`, { emoji });
}

export const deleteForMeApi = (messageId) => {
    return apiInstance.delete(`/messages/delete-for-me/${messageId}`);
}

export const deleteForEveryoneApi = (messageId) => {
    return apiInstance.delete(`/messages/delete-for-everyone/${messageId}`);
}

export const editMessageApi = (messageId, message) => {
    return apiInstance.patch(`/messages/edit/${messageId}`, { message });
}

export const getLinkPreviewApi = (url) => {
    return apiInstance.get(`/messages/link-preview?url=${encodeURIComponent(url)}`);
}

export const getAvatarPresignedUrlApi = (originalFileName, mimeType) => {
    return apiInstance.post("/users/avatar-presigned-url", { originalFileName, mimeType });
}

export const updateProfileApi = (profileData) => {
    return apiInstance.put("/users/profile", profileData);
}

export const abortAvatarUploadApi = (payload) => {
    return apiInstance.post("/users/avatar-abort", payload);
}

export const getProfileOptionsApi = () => {
    return apiInstance.get("/users/profile-options");
}

export const searchMessagesApi = (query, options = {}, signal) => {
    const params = new URLSearchParams({ q: query });
    if (options?.before && options?.beforeId) {
        params.set("before", options.before);
        params.set("beforeId", options.beforeId);
    }
    if (options?.limit) {
        params.set("limit", String(options.limit));
    }
    return apiInstance.get(`/messages/search?${params.toString()}`, { signal });
}

export const toggleStarMessageApi = (messageId) => {
    return apiInstance.post(`/messages/star/${messageId}`);
}

export const getStarredMessagesApi = (category = "all", options = {}, signal) => {
    const params = new URLSearchParams({ category });
    if (options?.before && options?.beforeId) {
        params.set("before", options.before);
        params.set("beforeId", options.beforeId);
    }
    if (options?.limit) {
        params.set("limit", String(options.limit));
    }
    return apiInstance.get(`/messages/starred?${params.toString()}`, { signal });
}

export const togglePinChatApi = (targetUserId, payload = {}) => {
    return apiInstance.post(`/users/pin/${targetUserId}`, payload);
}

export const toggleMuteChatApi = (targetUserId, payload = {}) => {
    return apiInstance.post(`/users/mute/${targetUserId}`, payload);
}

export const forwardMessageApi = (sourceMessageId, targetUsersIds = []) => {
    return apiInstance.post("/messages/forward", { sourceMessageId, targetUsersIds });
}

export const getSharedMediaApi = (contactId, tab = "media", options = {}, signal) => {
    const params = new URLSearchParams({ tab });
    if (options?.before && options?.beforeId) {
        params.set("before", options.before);
        params.set("beforeId", options.beforeId);
    }
    if (options?.limit) {
        params.set("limit", String(options.limit));
    }
    return apiInstance.get(`/messages/shared/${contactId}?${params.toString()}`, { signal });
}

export const getVapidPublicKeyApi = () => {
    return apiInstance.get("/users/push/vapid-public-key");
}

export const subscribePushApi = (subscription, userAgent = "") => {
    return apiInstance.post("/users/push/subscribe", { subscription, userAgent });
}

export const unsubscribePushApi = (endpoint) => {
    return apiInstance.post("/users/push/unsubscribe", { endpoint });
}


