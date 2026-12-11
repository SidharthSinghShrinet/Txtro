import expressAsyncHandler from "express-async-handler";
import messageModel from "../models/message.model.js";
import conversationModel from "../models/conversation.model.js";
import ErrorHandler from "../utils/ErrorHandler.util.js";
import ApiResponse from "../utils/ApiResponse.util.js";
import { getReceiverSocketIds, io, linkConversationPresence } from "../socket/socket.js";
import { deleteObjectsFromOCI, generatePreSignedUploadUrl } from "../utils/ociStorage.util.js";
import uploadIntentModel from "../models/uploadIntent.model.js";
import { extractLinkPreview } from "../utils/linkPreview.js";
import mongoose, { mongo } from "mongoose";
import userModel from "../models/user.model.js";
import { Socket } from "socket.io";
import { sendPushToUser } from "../utils/webPush.util.js";


const getUploadUrl = expressAsyncHandler(async (req, res) => {
    const { files = [] } = req.body;
    // Normalize: allow sending either { files: [...] } OR a single { fileName, fileType }
    const fileList = Array.isArray(files) && files.length > 0 ? files : ((req.body.fileName && req.body.fileType ? [{ fileName: req.body.fileName, fileType: req.body.fileType }] : []))
    if (fileList.length === 0) {
        throw new ErrorHandler(400, "At least one file (fileName & fileType) is required");
    };

    if (fileList.length > 10) {
        throw new ErrorHandler(400, "Maximum 10 files allowed per request");
    }

    // Validate Supported Formats (Images, PDFs, Word, Excel, PPT, Archives/ZIP, Text/CSV, Audio)
    const allowedTypes = /^(image\/(jpeg|jpg|png|webp|gif|svg\+xml)|application\/pdf|application\/msword|application\/vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet|presentationml\.presentation)|application\/vnd\.ms-excel|application\/vnd\.ms-powerpoint|application\/(zip|x-zip|x-zip-compressed|x-7z-compressed|x-tar|gzip|x-gzip|vnd\.rar|x-rar-compressed)|text\/(plain|csv)|audio\/(webm|mp3|ogg|wav|mpeg|m4a|aac|x-m4a))$/i;
    const allowedExtensions = /\.(jpg|jpeg|png|webp|gif|svg|pdf|doc|docx|xls|xlsx|ppt|pptx|zip|7z|rar|tar|gz|txt|csv|webm|mp3|ogg|wav|m4a|aac)$/i;

    for (const f of fileList) {
        if (!f.fileName) {
            throw new ErrorHandler(400, "Each file must have fileName");
        }
        const isMimeAllowed = f.fileType && allowedTypes.test(f.fileType);
        const isExtensionAllowed = allowedExtensions.test(f.fileName);

        if (!isMimeAllowed && !isExtensionAllowed) {
            throw new ErrorHandler(400, `Unsupported file format: ${f.fileType || f.fileName}`);
        }
    }
    // Generate pre-signed URLs in parallel
    const uploadTickets = await Promise.all(
        fileList.map((f) => generatePreSignedUploadUrl(f.fileName, f.fileType))
    );

    console.log(uploadTickets)
    // Create the Upload Intent to track these keys
    const intent = await uploadIntentModel.create({
        userId: req.user._id,
        keys: uploadTickets.map((ticket) => ticket.objectKey),
        status: "pending"
    });

    const responseData = {
        uploadIntentId: intent._id,
        // If single file requested, return object for convenience; if array, return array
        tickets: Array.isArray(files) && files.length > 0 ? uploadTickets : uploadTickets[0]
    }

    new ApiResponse(200, true, "Pre-signed upload URL generated successfully", responseData
    ).send(res);
})

const abortUpload = expressAsyncHandler(async (req, res) => {
    const { uploadIntentId, keys = [] } = req.body;
    if (!uploadIntentId && (!keys || keys.length === 0)) {
        throw new ErrorHandler(400, "uploadIntentId or keys are required");
    }
    let keysToDelete = Array.isArray(keys) ? keys : [];
    let intent = null;
    if (uploadIntentId) {
        intent = await uploadIntentModel.findById(uploadIntentId);
        if (intent) {
            // Delete ALL keys authorized by this intent.
            // This guarantees any in-flight files (e.g. 6th image) are also deleted!
            keysToDelete = intent.keys
        }
    }
    // 1. FIRST: Physically purge the files from Oracle Cloud
    if (keysToDelete.length > 0) {
        await deleteObjectsFromOCI(keysToDelete)
    }

    // 2. SECOND: Update the database only after OCI deletion succeeds
    if (intent) {
        intent.status = "aborted";
        await intent.save();
    }

    new ApiResponse(200, true, "Upload aborted and files cleaned up successfully", null).send(res);
});

const sendMessage = expressAsyncHandler(async (req, res, next) => {
    const senderId = req.user._id;
    const receiverId = req.params.id;
    const { message = "", attachments = [], messageType = "text", uploadIntentId, replyTo, linkPreview: clientPreview,
        linkPreviewDismissed = false } = req.body;
    const hasTextMessage = Boolean(message && message.trim());
    const hasAttachments = Array.isArray(attachments) && attachments.length > 0;
    if (!hasTextMessage && !hasAttachments) {
        throw new ErrorHandler(400, "Message Content or File Attachment is required");
    }
    const sortedParticipants = [senderId.toString(), receiverId.toString()].sort();
    const conversation = await conversationModel.findOneAndUpdate(
        { participants: sortedParticipants },
        { $setOnInsert: { participants: sortedParticipants } },
        { upsert: true, new: true }
    );

    const receiverSocketIds = getReceiverSocketIds(receiverId);
    const initialStatus = receiverSocketIds.length > 0 ? "delivered" : "sent";

    let finalMessageType = "text";
    if (hasAttachments) {
        const hasImages = attachments.some((a) => a.mimeType?.startsWith("image/"));
        const hasAudio = attachments.some((a) => a.mimeType?.startsWith("audio/"));
        const hasDocs = attachments.some((a) => !a.mimeType?.startsWith("image/") && !a.mimeType?.startsWith("audio"));

        // If batch contains both images AND documents -> "mixed"
        if (hasImages && hasDocs) {
            finalMessageType = "mixed";
        } else if (hasAudio) {
            finalMessageType = "audio";
        } else if (hasImages) {
            finalMessageType = 'image';
        } else {
            finalMessageType = "document";
        }
    }

    // Build immutable reply snapshot if replying to an existing message (Phase 11)
    let replySnapshot = null;
    if (replyTo) {
        const originalMsg = await messageModel.findById(replyTo).populate("senderId", "fullname username");
        if (originalMsg) {
            replySnapshot = {
                senderId: originalMsg.senderId?._id || originalMsg.senderId,
                senderName: originalMsg.senderId?.fullname || originalMsg.senderId?.username || "User",
                message: originalMsg.message || "",
                messageType: originalMsg.messageType || "text",
                fileUrl: originalMsg.attachments?.[0]?.fileUrl || null,
                fileName: originalMsg.attachments?.[0]?.fileName || null
            }
        }
    }

    // Phase 14: Resolve Link Preview (Pre-flight hit OR Fast-submit fallback)
    let finalLinkPreview = null;
    if (!linkPreviewDismissed) {
        if (clientPreview && clientPreview.url) {
            // Instant hit from client pre-flight
            finalLinkPreview = clientPreview;
        } else if (message && typeof message === "string") {
            // 20ms fast-submit fallback: check cache or scrape
            const urlMatch = message.match(/https?:\/\/[^\s]+/i);
            if (urlMatch) {
                finalLinkPreview = await extractLinkPreview(urlMatch[0]);
            }
        }
    }

    const newMessage = await messageModel.create({
        senderId,
        receiverId,
        conversationId: conversation._id,
        message: message ? message.trim() : "",
        status: initialStatus,
        messageType: finalMessageType,
        attachments: attachments,
        replyTo: replyTo || null,  // <--- // Pointer for jump-to-message
        replySnapshot: replySnapshot,
        linkPreview: finalLinkPreview   // 👈 Save linkPreview
    })
    // If an uploadIntentId was sent, mark it as completed (or delete it)
    if (uploadIntentId) {
        await uploadIntentModel.findByIdAndUpdate(uploadIntentId, { status: "completed" })
    }
    if (!newMessage) {
        throw new ErrorHandler(400, "Failed to send message");
    }
    await conversationModel.findByIdAndUpdate(conversation._id, {
        lastMessage: newMessage._id
    })

    linkConversationPresence(senderId, receiverId);

    receiverSocketIds.forEach((socketId) => {
        io.to(socketId).emit("newMessage", newMessage);
    });

    // Fire-and-forget Web Push notification to User B (if unfocused & unmuted)
    sendPushToUser({
        receiverId,
        sender: req.user,
        message: newMessage,
    });

    new ApiResponse(201, true, "Message sent successfully", newMessage).send(res);
})

const getMessage = expressAsyncHandler(async (req, res, next) => {
    const senderId = req?.user?._id;
    const receiverId = req?.params?.id;
    const sortedParticipants = [senderId.toString(), receiverId.toString()].sort();
    const conversation = await conversationModel.findOne({
        participants: sortedParticipants
    });
    if (!conversation) {
        return new ApiResponse(200, true, "No conversation found", []).send(res);
    }

    //! Old-Way
    // const messages = await messageModel.find({ conversationId: conversation._id, deletedFor: { $ne: senderId } }).sort({ createdAt: 1 });

    //! New-Way (Due to Privacy + Security Upgradation)
    const rawMessages = await messageModel
        .find({ conversationId: conversation._id, deletedFor: { $ne: senderId } })
        .sort({ createdAt: 1 })
        .lean();

    const myId = senderId.toString();
    const messages = rawMessages.map((msg) => ({
        ...msg,
        starredBy: Array.isArray(msg.starredBy) && msg.starredBy.some((id) => id.toString() === myId)
            ? [senderId]
            : []
    }));

    // 1. Mark unread messages sent to me as 'read'
    await messageModel.updateMany({ conversationId: conversation._id, receiverId: senderId, status: { $ne: "read" } }, { status: "read" });

    // 2. Notify the other user (receiver) in real time that their messages were seen
    const otherUserSockets = getReceiverSocketIds(receiverId);
    otherUserSockets.forEach((sId) => {
        io.to(sId).emit("messageSeen", {
            conversationId: conversation._id,
            seenBy: senderId.toString()
        })
    })
    new ApiResponse(200, true, "Message fetched successfully", messages).send(res)
})

/*
& This controller will handle three scenarios:-
^ Scenario 1: Adding a Brand New Reaction on any message 
^ Scenario 2: Removing / Undoing a Reaction (Toggle Off)
^ Scenario 3: Changing Reactions (e.g. 👍 to 😂)
*/
const toggleReaction = expressAsyncHandler(async (req, res) => {
    const { messageId } = req.params;
    const { emoji } = req.body;
    const userId = req.user._id;
    if (!emoji || typeof emoji !== "string") {
        throw new ErrorHandler(400, "Valid Emoji String is required");
    }
    // 1. Check if message exists and find if THIS user already reacted
    const message = await messageModel.findById(messageId).select("senderId receiverId reactions conversationId");
    if (!message) {
        throw new ErrorHandler(404, "Message not found");
    }
    const existingReaction = message.reactions.find((r) => r.userId.toString() === userId.toString());
    let updatedMessage;
    if (existingReaction) {
        if (existingReaction.emoji === emoji) {
            // SCENARIO 2: Clicked same emoji -> ATOMIC REMOVE ($pull)
            updatedMessage = await messageModel.findByIdAndUpdate(messageId,
                { $pull: { reactions: { userId: userId } } },
                { new: true }
            )
        } else {
            // SCENARIO 3: Clicked different emoji -> ATOMIC UPDATE ($set)
            updatedMessage = await messageModel.findOneAndUpdate(
                { _id: messageId, "reactions.userId": userId },
                {
                    $set: { "reactions.$.emoji": emoji }
                },
                {
                    new: true
                }
            )
        }
    } else {
        // SCENARIO 1: First time reacting -> ATOMIC ADD ($push)
        updatedMessage = await messageModel.findByIdAndUpdate(
            messageId,
            { $push: { reactions: { userId: userId, emoji: emoji } } },
            { new: true }
        )
    }

    // 2. Identify the other participant
    const otherUserId = updatedMessage.senderId.toString() === userId.toString()
        ? updatedMessage.receiverId
        : updatedMessage.senderId;


    // 3. Broadcast real-time reaction update to both users (and all their open devices/tabs)
    const allRecipientSockets = [
        ...getReceiverSocketIds(otherUserId),
        ...getReceiverSocketIds(userId)
    ];

    allRecipientSockets.forEach((sId) => {
        io.to(sId).emit("messageReactionUpdated", {
            messageId: updatedMessage._id,
            conversationId: updatedMessage.conversationId,
            reactions: updatedMessage.reactions
        })
    });
    new ApiResponse(200, true, "Reaction Updated Successfully", {
        messageId: updatedMessage._id,
        reactions: updatedMessage.reactions
    }).send(res);
});

//! Message Deletion Controller (Phase/Features 12)
// & Controller 1: Delete For Me
const deleteForMe = expressAsyncHandler(async (req, res) => {
    const { id: messageId } = req.params;
    const userId = req.user._id;
    // Atomic update: $addToSet guarantees no duplicates and zero race conditions
    const updatedMessage = await messageModel.findByIdAndUpdate(messageId, {
        $addToSet: { deletedFor: userId }
    },
        { new: true }
    );
    if (!updatedMessage) {
        throw new ErrorHandler(404, "Message not found");
    }
    new ApiResponse(200, true, "Message deleted for you", {
        messageId,
        deletedType: "me"
    }).send(res);
});

const deleteForEveryone = expressAsyncHandler(async (req, res) => {
    const { id: messageId } = req.params;
    const userId = req.user._id;

    // 1. Fetch message to validate sender & time-window
    const existingMessage = await messageModel.findById(messageId);
    if (!existingMessage) {
        throw new ErrorHandler(404, "Message not found");
    };
    // Authorization: Only sender can delete for everyone
    if (existingMessage.senderId.toString() !== userId.toString()) {
        throw new ErrorHandler(403, "You can only delete your own messages for everyone");
    }
    // Time window: 48 hours
    const messageAgeHours = (Date.now() - new Date(existingMessage.createdAt).getTime()) / (1000 * 60 * 60);
    if (messageAgeHours > 48) {
        throw new ErrorHandler(400, "Messages older than 48 hours cannot be deleted for everyone")
    }
    // Guard: If already deleted, return early
    if (existingMessage.isDeletedForEveryone) {
        return new ApiResponse(200, true, "Message already deleted", { messageId }).send(res);
    }

    // 2. OCI FIRST: Physically delete attachments from Oracle Cloud
    if (Array.isArray(existingMessage.attachments) && existingMessage.attachments.length > 0) {
        const keysToDelete = existingMessage.attachments.map((att) => {
            if (!att.fileUrl) return null;
            const parts = att.fileUrl.split("/o/");
            return parts[1] ? decodeURIComponent(parts[1]) : null;
        }).filter(Boolean);

        if (keysToDelete.length > 0) {
            // If OCI fails, this throws ErrorHandler and DB is NOT touched!
            await deleteObjectsFromOCI(keysToDelete);
        }
    }

    // 3. DATABASE SECOND: Atomic CAS (Compare-And-Swap)
    // Guarantees only one concurrent request can flip isDeletedForEveryone to true
    const tombstonedMessage = await messageModel.findOneAndUpdate(
        {
            _id: messageId,
            senderId: userId,
            isDeletedForEveryone: false // 👈 Atomic lock!
        },
        {
            $set: {
                isDeletedForEveryone: true,
                message: "", // Wipe sensitive text
                attachments: [] // Wipe attachments from DB
            }
        },
        { new: true }
    )
    if (!tombstonedMessage) {
        return new ApiResponse(200, true, "Message already deleted", { messageId }).send(res);
    }

    // 4. Real-time broadcast to the receiver via Socket.IO
    const receiverId = tombstonedMessage.receiverId.toString() === userId.toString()
        ? tombstonedMessage.senderId
        : tombstonedMessage.receiverId;
    const receiverSocketIds = getReceiverSocketIds(receiverId);
    receiverSocketIds.forEach((sId) => {
        io.to(sId).emit("messageDeleted", {
            messageId: tombstonedMessage._id,
            conversationId: tombstonedMessage.conversationId,
            deleteType: "everyone"
        });
    });
    new ApiResponse(200, true, "Message deleted for everyone", {
        messageId: tombstonedMessage._id,
        conversationId: tombstonedMessage.conversationId,
        deleteType: "everyone"
    }).send(res);
});

//! Message Edit Controller (Phase/Features 13)
//! We are following the way: (The Fast-Path + Diagnostic Fallback Pattern (Tier-1))
//! We opted this way because to avoid the race condition and to do the operation in single database query only.
const editMessage = expressAsyncHandler(async (req, res) => {
    const { id: messageId } = req.params;
    const userId = req.user._id;
    const { message: newText } = req.body;

    // 1. Fast application-level check (No DB hit)
    if (!newText || typeof newText !== "string" || !newText.trim()) {
        throw new ErrorHandler(400, "Message content is required and cannot be empty");
    }

    const editedAt = new Date();
    const fifteenMinutesAgo = new Date(Date.now() - 15 * 60 * 1000);

    let editedLinkPreview = null;
    const urlMatch = newText.match(/https?:\/\/[^\s]+/i);
    if (urlMatch) {
        editedLinkPreview = await extractLinkPreview(urlMatch[0]);
    }

    // 2. FAST PATH: Attempt the atomic update in ONE database roundtrip!
    const updatedMessage = await messageModel.findOneAndUpdate(
        {
            _id: messageId,
            senderId: userId,
            messageType: "text",
            isDeletedForEveryone: false,
            createdAt: { $gte: fifteenMinutesAgo }
        },
        {
            $set: {
                message: newText.trim(),
                isEdited: true,
                editedAt: editedAt,
                linkPreview: editedLinkPreview // 👈 Updates or clears preview atomically
            }
        },
        { new: true }
    );

    // 3. 99.9% Happy Path: Done in 1 DB trip!
    if (updatedMessage) {
        // Broadcast via Socket.IO
        const receiverId = updatedMessage.receiverId.toString() === userId.toString()
            ? updatedMessage.senderId
            : updatedMessage.receiverId;
        const receiverSocketIds = getReceiverSocketIds(receiverId);
        receiverSocketIds.forEach((sId) => {
            io.to(sId).emit("messageEdited", {
                messageId: updatedMessage._id,
                conversationId: updatedMessage.conversationId,
                message: updatedMessage.message,
                isEdited: updatedMessage.isEdited,
                editedAt: updatedMessage.editedAt,
                linkPreview: updatedMessage.linkPreview
            });
        });
        return new ApiResponse(200, true, "Message edited successfully", updatedMessage).send(res);
    }

    // 4. DIAGNOSTIC FALLBACK: Only reached if the atomic filter failed (0.1% edge case)
    // Run a single read query to diagnose EXACTLY which guard caused the failure:
    const msg = await messageModel.findById(messageId).select(
        "senderId messageType isDeletedForEveryone createdAt"
    );
    if (!msg) {
        throw new ErrorHandler(404, "Message not found");
    }
    if (msg.senderId.toString() !== userId.toString()) {
        throw new ErrorHandler(403, "You can only edit your own messages");
    }
    if (msg.messageType !== "text") {
        throw new ErrorHandler(400, "Only text messages can be edited");
    }
    if (msg.isDeletedForEveryone) {
        throw new ErrorHandler(400, "Cannot edit a deleted message");
    }
    if (Date.now() - new Date(msg.createdAt).getTime() > 15 * 60 * 1000) {
        throw new ErrorHandler(400, "Messages older than 15 minutes cannot be edited");
    }
    // Fallback safety (e.g. race condition resolved)
    throw new ErrorHandler(409, "Message could not be edited due to a conflict");
})

//& @desc    Pre-flight Link Preview Scraper (Pattern 2 - WhatsApp Standard)
//& @route   GET /api/v1/messages/link-preview?url=...
//& @access  Private
const getLinkPreview = expressAsyncHandler(async (req, res) => {
    const { url } = req.query;
    if (!url || typeof url !== "string") {
        throw new ErrorHandler(400, "URL query parameter is required");
    }

    const preview = await extractLinkPreview(url);
    new ApiResponse(200, true, "Link preview fetched", preview).send(res);
});


//& @desc    Global search across all user's conversations (Cursor-Based Pagination)
//& @route   GET /api/v1/messages/search?q=keyword&before=ISO&beforeId=ObjectId&limit=20
//& @access  Private

const getSearchMessages = expressAsyncHandler(async (req, res) => {
    const userId = req.user._id;
    const rawQuery = (req.query.q || "").trim();
    const { before, beforeId } = req.query;
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));
    // Enforce min 2 chars & max 64 chars
    if (rawQuery.length < 2) {
        return new ApiResponse(200, true, "Query too short", {
            results: [],
            hasMore: false,
            nextCursor: null
        }).send(res);
    }

    // 1. Escape regex metacharacters to prevent ReDoS attacks (e.g. C++, $100, (test))
    const safeQuery = rawQuery.slice(0, 64).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const searchRegex = new RegExp(safeQuery, "i");

    // 2. Scope strictly to conversations this user belongs to (uses participants index)
    const userConversations = await conversationModel
        .find({ participants: userId })
        .select("_id")
        .lean();

    if (userConversations.length === 0) {
        return new ApiResponse(200, true, "No conversations found", {
            results: [],
            hasMore: false,
            nextCursor: null,
        }).send(res);
    }

    const conversationIds = userConversations.map((conv) => conv._id);

    // 3. Build filter with $and so search $or and cursor $or never collide
    const queryFilter = {
        conversationId: { $in: conversationIds },
        isDeletedForEveryone: { $ne: true },
        deletedFor: { $ne: userId },
        $and: [
            {
                $or: [
                    { message: searchRegex },
                    { "attachments.fileName": searchRegex },
                    { "linkPreview.title": searchRegex },
                    { "linkPreview.description": searchRegex },
                    { "linkPreview.siteName": searchRegex },
                    { "linkPreview.url": searchRegex },
                ]
            }
        ]
    }
    // 4. Apply 2-field cursor (createdAt, _id) if loading older pages
    if (before && beforeId && mongoose.Types.ObjectId.isValid(beforeId)) {
        const cursorDate = new Date(before);
        if (!Number.isNaN(cursorDate.getTime())) {
            queryFilter.$and.push({
                $or: [
                    { createdAt: { $lt: cursorDate } },
                    {
                        createdAt: cursorDate,
                        _id: { $lt: new mongoose.Types.ObjectId(beforeId) }
                    }
                ]
            })
        }
    }

    // 5. Fetch limit + 1 to detect hasMore in 1 single query
    const matchedMessages = await messageModel
        .find(queryFilter)
        .sort({ createdAt: -1, _id: - 1 })
        .limit(limit + 1)
        .select("_id conversationId senderId receiverId message messageType attachments.fileName linkPreview.title linkPreview.description linkPreview.siteName linkPreview.url createdAt")
        .maxTimeMS(2000)
        .lean();

    const hasMore = matchedMessages.length > limit;
    const results = hasMore ? matchedMessages.slice(0, limit) : matchedMessages;
    const lastIem = results[results.length - 1];

    const nextCursor = hasMore && lastIem
        ? { before: lastIem.createdAt, beforeId: lastIem._id }
        : null;

    new ApiResponse(200, true, "Message searched successfully", {
        results,
        hasMore,
        nextCursor,
    }).send(res);
});

//& @desc    Toggle star/bookmark on a message
//& @route   POST /api/v1/messages/star/:messageId
//& @access  Private
const toggleStarMessage = expressAsyncHandler(async (req, res) => {
    const userId = req.user._id;
    const { messageId } = req.params;
    if (!mongoose.Types.ObjectId.isValid(messageId)) {
        throw new ErrorHandler(400, "Invalid message ID");
    }
    // Ensure user is a participant and message is not deleted
    const existingMsg = await messageModel.findOne({
        _id: messageId,
        $or: [{ senderId: userId }, { receiverId: userId }],
        isDeletedForEveryone: { $ne: true },
        deletedFor: { $ne: userId }
    });

    if (!existingMsg) {
        throw new ErrorHandler(404, "Message not found");
    }

    const isCurrentStarred = existingMsg.starredBy?.some(
        (id) => id.toString() === userId.toString()
    );

    // Atomic toggle using $pull / $addToSet (concurrency-safe across Phone + Laptop)
    const updateOp = isCurrentStarred
        ? { $pull: { starredBy: userId } }
        : { $addToSet: { starredBy: userId } };

    const updateMsg = await messageModel.findByIdAndUpdate(
        messageId,
        updateOp,
        { new: true, select: "_id conversationId starredBy" }
    );

    const isStarredNow = !isCurrentStarred;

    // Private Multi-Device Sync: emit ONLY to this user's own sockets (not the other contact!)
    const mySocketIds = getReceiverSocketIds(userId);
    mySocketIds.forEach((sId) => {
        io.to(sId).emit("messageStarredUpdated", {
            messageId: updateMsg._id,
            conversationId: updateMsg.conversationId,
            isStarred: isStarredNow,
            starredBy: updateMsg.starredBy,
        });
    });

    new ApiResponse(200, true, isStarredNow ? "Message starred" : "Message unstarred", {
        messageId: updateMsg._id,
        isStarred: isStarredNow,
        starredBy: updateMsg.starredBy
    }).send(res);
});

//& @desc    Get starred messages for the logged-in user
//& @route   GET /api/v1/messages/starred?category=all&before=ISO&beforeId=ObjectId&limit=20
//& @access  Private
const getStarredMessages = expressAsyncHandler(async (req, res) => {
    const userId = req.user._id;
    const { category = "all", before, beforeId } = req.query;
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));

    const queryFilter = {
        starredBy: userId,
        isDeletedForEveryone: { $ne: true },
        deletedFor: { $ne: userId },
        $and: [],
    }

    // Category filters for Vault tabs: all | text | media | docs | links
    if (category === "text") {
        queryFilter.$and.push({
            messageType: "text",
            "linkPreview.url": null,
            message: { $not: /https?:\/\//i },
        });
    } else if (category === "media") {
        queryFilter.$and.push({
            messageType: { $in: ["image", "audio", "mixed"] }
        });
    } else if (category === "docs") {
        queryFilter.$and.push({
            messageType: { $in: ["document", "mixed"] }
        })
    } else if (category === "links") {
        queryFilter.$and.push({
            $or: [
                { "linkPreview.url": { $ne: null } },
                { message: /https?:\/\//i },
            ]
        })
    }

    // Apply 2-field cursor (createdAt, _id) for "Load older starred"
    if (before && beforeId && mongoose.Types.ObjectId.isValid(beforeId)) {
        const cursorDate = new Date(before);
        if (!Number.isNaN(cursorDate.getTime())) {
            queryFilter.$and.push({
                $or: [
                    { createdAt: { $lt: cursorDate } },
                    {
                        createdAt: cursorDate,
                        _id: { $lt: new mongoose.Types.ObjectId(beforeId) },
                    }
                ]
            })
        }
    }

    // Remove empty $and if no extra filter was added
    if (queryFilter.$and.length === 0) {
        delete queryFilter.$and;
    }

    const starredMessages = await messageModel
        .find(queryFilter)
        .sort({ createdAt: -1, _id: -1 })
        .limit(limit + 1)
        .select("_id conversationId senderId receiverId message messageType attachments linkPreview starredBy isEdited createdAt")
        .lean();


    const hasMore = starredMessages.length > limit;
    const results = hasMore ? starredMessages.slice(0, limit) : starredMessages;
    const lastItem = results[results.length - 1];

    const nextCursor = hasMore && lastItem
        ? { before: lastItem.createdAt, beforeId: lastItem._id }
        : null;

    new ApiResponse(200, true, "Starred messages fetched successfully", {
        results,
        hasMore,
        nextCursor,
    }).send(res);
});

//& @desc    Forward a message to 1–5 contacts (zero media re-upload)
//& @route   POST /api/v1/messages/forward
//& @access  Private
const forwardMessage = expressAsyncHandler(async (req, res) => {
    const senderId = req.user._id;
    const { sourceMessageId, targetUsersIds } = req.body || {};
    if (!mongoose.Types.ObjectId.isValid(sourceMessageId)) {
        throw new ErrorHandler(400, "Invalid Source Message ID");
    }
    if (!Array.isArray(targetUsersIds) || targetUsersIds.length === 0) {
        throw new ErrorHandler(400, "Please select at least one contact to forward to");
    }
    // Deduplicate, validate ObjectIds, and prevent self-forwarding
    const uniqueTargetIds = [
        ...new Set(
            targetUsersIds
                .map((id) => id?.toString())
                .filter((id) => mongoose.Types.ObjectId.isValid(id) && id !== senderId.toString())
        )
    ];

    if (uniqueTargetIds.length === 0) {
        throw new ErrorHandler(400, "No Valid target contacts selected");
    }

    if (uniqueTargetIds.length > 5) {
        throw new ErrorHandler(400, "You can forward to up to 5 contacts at once");
    }

    // Security check: ensure user is a participant and message is not deleted
    const sourceMsg = await messageModel
        .findOne({
            _id: sourceMessageId,
            $or: [{ senderId }, { receiverId: senderId }],
            isDeletedForEveryone: { $ne: true },
            deletedFor: { $ne: senderId }
        })
        .lean();

    if (!sourceMsg) {
        throw new ErrorHandler(404, "Source Message not found");
    }

    // Verify target users exist
    const existingTargets = await userModel
        .find({ _id: { $in: uniqueTargetIds } })
        .select("_id")
        .lean();

    if (existingTargets.length === 0) {
        throw new ErrorHandler(404, "Target Contacts not found");
    }

    const clonedAttachments = Array.isArray(sourceMsg.attachments) ? sourceMsg.attachments.map(({ fileUrl, fileName, fileSize, mimeType, duration, waveform }) => ({
        fileUrl,
        fileName,
        fileSize,
        mimeType,
        duration,
        waveform
    })) : [];

    const forwardedMessages = await Promise.all(
        existingTargets.map(async ({ _id: receiverId }) => {
            const sortedParticipants = [senderId.toString(), receiverId.toString()].sort();

            const conversation = await conversationModel.findOneAndUpdate(
                { participants: sortedParticipants },
                { $setOnInsert: { participants: sortedParticipants } },
                { upsert: true, new: true }
            );

            const receiverSocketIds = getReceiverSocketIds(receiverId);
            const initialStatus = receiverSocketIds.length > 0 ? "delivered" : "sent";

            const createdMsg = await messageModel.create({
                senderId,
                receiverId,
                conversationId: conversation._id,
                message: sourceMsg.message || "",
                status: initialStatus,
                messageType: sourceMsg.messageType || "text",
                attachments: clonedAttachments,
                linkPreview: sourceMsg.linkPreview || null,
                replySnapshot: null,
                isForwarded: true
            });

            await conversationModel.findByIdAndUpdate(conversation._id, {
                lastMessage: createdMsg._id
            });

            linkConversationPresence(senderId, receiverId);

            receiverSocketIds.forEach((sId) => {
                io.to(sId).emit("newMessage", createdMsg);
            })

            // Emit to sender's own devices (Phone <-> Laptop sync)
            const senderSocketIds = getReceiverSocketIds(senderId);
            senderSocketIds.forEach((sId) => {
                io.to(sId).emit("newMessage", createdMsg);
            });

            sendPushToUser({
                receiverId,
                sender: req.user,
                message: createdMsg,
            });

            return createdMsg;
        })
    )
    new ApiResponse(201, true, `Message forwarded to ${forwardedMessages.length} ${forwardedMessages.length === 1 ? "chat" : "chats"}`, {
        forwardedMessages,
        count: forwardedMessages.length,
    }).send(res);
});

//& @desc    Get shared Media, Audio, Docs, or Links for a specific conversation (cursor paginated)
//& @route   GET /api/v1/messages/shared/:contactId?tab=media&before=ISO&beforeId=ObjectId&limit=20
//& @access  Private
const getSharedMedia = expressAsyncHandler(async (req, res) => {
    const userId = req.user._id;
    const { contactId } = req.params;
    const { tab = "media", before, beforeId } = req.query;
    const limit = Math.min(50, Math.max(1, parseInt(req.query.limit, 10) || 20));

    if (!mongoose.Types.ObjectId.isValid(contactId)) {
        throw new ErrorHandler(400, "Invalid Contact Id");
    }

    const validTabs = ["media", "audio", "docs", "links"];
    if (!validTabs.includes(tab)) {
        throw new ErrorHandler(400, "Invalid shared tab. Must be media, audio, docs, or links");
    }
    const sortedParticipants = [userId.toString(), contactId.toString()].sort();

    const conversation = await conversationModel
        .findOne({ participants: sortedParticipants })
        .select("_id")
        .lean();

    if (!conversation) {
        return new ApiResponse(200, true, "No shared items found", {
            results: [],
            hasMore: false,
            nextCursor: null
        }).send(res);
    }

    const queryFilter = {
        conversationId: conversation._id,
        isDeletedForEveryone: { $ne: true },
        deletedFor: { $ne: userId },
        $and: []
    };

    if (tab === "media") {
        queryFilter.$and.push({
            messageType: { $in: ["image", "mixed"] },
            "attachments.mimeType": /^image\//i,
        })
    } else if (tab === "audio") {
        queryFilter.$and.push({
            messageType: "audio",
            "attachments.mimeType": /^audio\//i,
        })
    } else if (tab === "docs") {
        queryFilter.$and.push({
            messageType: { $in: ["document", "mixed"] },
        })
    } else if (tab === "links") {
        queryFilter.$and.push({
            $or: [
                { "linkPreview.url": { $ne: null } },
                { message: /https?:\/\/[^\s]+/i }
            ]
        })
    }

    // Apply 2-field cursor (createdAt, _id) for "Load older"
    if (before && beforeId && mongoose.Types.ObjectId.isValid(beforeId)) {
        const cursorDate = new Date(before);
        if (!Number.isNaN(cursorDate.getTime())) {
            queryFilter.$and.push({
                $or: [
                    { createdAt: { $lt: cursorDate } },
                    {
                        createdAt: cursorDate,
                        _id: { $lt: new mongoose.Types.ObjectId(beforeId) }
                    }
                ]
            })
        }
    }

    const matched = await messageModel
        .find(queryFilter)
        .sort({ createdAt: - 1, _id: -1 })
        .limit(limit + 1)
        .select("_id senderId receiverId message messageType attachments linkPreview createdAt")
        .lean();

    const hasMore = matched.length > limit;
    const rawResults = hasMore ? matched.slice(0, limit) : matched;

    // For "mixed" messages, keep only relevant attachments for the active tab
    const results = rawResults.map((msg) => {
        if (tab === "media") {
            return {
                ...msg,
                attachments: (msg.attachments || []).filter((a) => a.mimeType?.startsWith("image/"))
            }
        }
        if (tab === "docs") {
            return {
                ...msg,
                attachments: (msg.attachments || []).filter((a) => (!a.mimeType?.startsWith("image/") && !a.mimeType?.startsWith("audio/")))
            }
        }
        return msg;
    });

    const lastItem = rawResults[rawResults.length - 1];
    const nextCursor = hasMore && lastItem
        ? { before: lastItem.createdAt, beforeId: lastItem._id }
        : null;

    new ApiResponse(200, true, "Shared items fetched successfully", {
        results,
        hasMore,
        nextCursor,
    }).send(res);
});

export { sendMessage, getMessage, getUploadUrl, abortUpload, toggleReaction, deleteForMe, deleteForEveryone, editMessage, getLinkPreview, getSearchMessages, toggleStarMessage, getStarredMessages, forwardMessage, getSharedMedia };