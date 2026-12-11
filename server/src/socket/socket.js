import { Server } from "socket.io"
import { instrument } from "@socket.io/admin-ui";
import messageModel from "../models/message.model.js";
import userModel from "../models/user.model.js";
import { corsOptions } from "../config/cors.js";
import mongoose from "mongoose";
import conversationModel from "../models/conversation.model.js";
import userChatPreferenceModel from "../models/userChatPreference.model.js";


let io;

const userSocketMap = {};

const focusedSockets = new Set();

export const isUserFocusedOnApp = (userId) => {
    const sockets = userSocketMap[userId?.toString()];
    if (!sockets || sockets.size === 0) return false;
    for (const sId of sockets) {
        if (focusedSockets.has(sId)) return true;
    }
    return false;
}

export const getReceiverSocketIds = (receiverId) => {
    return userSocketMap[receiverId] ? Array.from(userSocketMap[receiverId]) : [];
}

// When two strangers exchange their very first message, this links both users' live sockets into each other's presence: room permanently
export const linkConversationPresence = (userAId, userBId) => {
    const a = userAId?.toString();
    const b = userBId?.toString();
    if (!a || !b || a === b || !io) return;

    const subscribePair = (ownerId, targetId) => {
        const socketIds = getReceiverSocketIds(ownerId);
        for (const sId of socketIds) {
            const sock = io.sockets?.sockets?.get(sId);
            if (sock) {
                sock.data.permanentPresenceIds?.add(targetId);
                sock.join(`presence:${targetId}`);
            }
        }
    };

    subscribePair(a, b);
    subscribePair(b, a);
}

export const initSocket = (server) => {
    io = new Server(server, {
        cors: corsOptions
    });

    instrument(io, {
        auth: false,
        mode: "development"
    })

    //! {"userId" : ["socketId1", "socketId2"]}

    io.on("connection", async (socket) => {
        const userId = socket?.handshake?.query?.userId;
        console.log(`User connected with userid: ${userId} and socket id: ${socket.id}`);

        if (userId && mongoose.Types.ObjectId.isValid(userId)) {
            if (!userSocketMap[userId]) {
                userSocketMap[userId] = new Set();
            }
            // 1. First, add the new socket
            userSocketMap[userId].add(socket?.id);

            // Build permanent contact set (active conversations + pinned contacts)
            const [userConvs, pinnedPrefs] = await Promise.all([
                conversationModel.find({ participants: userId }).select("participants").lean(),
                userChatPreferenceModel
                    .find({ userId, isPinned: true })
                    .select("targetId")
                    .lean()
            ])

            const permanentSet = new Set();
            for (const conv of userConvs) {
                const partnerId = conv.participants?.find((p) => p.toString() !== userId.toString());
                if (partnerId) {
                    permanentSet.add(partnerId.toString());
                }
            }

            for (const pref of pinnedPrefs) {
                if (pref.targetId) permanentSet.add(pref.targetId.toString());
            }

            socket.data.permanentPresenceIds = permanentSet;
            if (permanentSet.size > 0) {
                socket.join(Array.from(permanentSet, (id) => `presence:${id}`))
            }

            // Send ONLY this user's online contacts back to THIS socket
            const onlineContactIds = Array.from(permanentSet).filter(
                (id) => userSocketMap[id]?.size > 0
            );
            socket.emit("getOnlineUsers", onlineContactIds);

            // If first active socket for this user -> mark online & notify ONLY contacts/watchers
            if (userSocketMap[userId].size === 1) {
                await userModel.findByIdAndUpdate(userId, {
                    isOnline: true
                });
                io.to(`presence:${userId}`).emit("userStatusUpdate", {
                    userId,
                    isOnline: true
                })

                // Mark all pending 'sent' messages as 'delievered'
                const undelieveredMessages = await messageModel.find({
                    receiverId: userId,
                    status: "sent"
                }).select("senderId");

                if (undelieveredMessages.length > 0) {
                    // Update in MongoDB
                    await messageModel.updateMany({
                        receiverId: userId,
                        status: "sent"
                    }, {
                        status: "delivered"
                    })

                    // Notify all unique senders (e.g. User A) that their messages are deilevered
                    const senderIds = [...new Set(undelieveredMessages.map(m => m.senderId.toString()))];
                    senderIds.forEach((uId) => {
                        const receiverSocketIds = getReceiverSocketIds(uId);
                        receiverSocketIds.forEach((sId) => {
                            io.to(sId).emit("messageDelivered", {
                                delieveredTo: userId,

                            })
                        })
                    })
                }
            }
        }

        // Handles live status when opening a chat with a brand-new user from Search (no Conversation yet)
        socket.on("watchUser", async (targetUserId) => {
            if (!targetUserId || !mongoose.Types.ObjectId.isValid(targetUserId)) return;
            const targetStr = targetUserId.toString();
            if (targetStr === userId?.toString()) return;

            socket.join(`presence:${targetStr}`);

            const targetOnline = Boolean(userSocketMap[targetStr]?.size > 0);
            if (targetOnline) {
                socket.emit("userStatusUpdate", { userId: targetStr, isOnline: true })
            } else {
                const targetUser = await userModel
                    .findById(targetStr)
                    .select("lastSeen")
                    .lean();
                socket.emit("userStatusUpdate", {
                    userId: targetStr,
                    isOnline: false,
                    lastSeen: targetUser?.lastSeen || null,
                });
            }
        });

        socket.on("unwatchUser", (targetUserId) => {
            if (!targetUserId) return;
            const targetStr = targetUserId.toString();
            // Never leave room if they are a permanent contact/pinned user
            if (!socket.data.permanentPresenceIds?.has(targetStr)) {
                socket.leave(`presence:${targetStr}`);
            }
        })


        // Detect Typing
        socket.on("typing", ({ receiverId }) => {
            const receiverSockets = getReceiverSocketIds(receiverId);
            receiverSockets.forEach((sId) => {
                io.to(sId).emit("userTyping", { senderId: userId })
            })
        })

        // Detect Stop Typing
        socket.on("stopTyping", ({ receiverId }) => {
            const receiverSockets = getReceiverSocketIds(receiverId);
            receiverSockets.forEach((sId) => {
                io.to(sId).emit("userStoppedTyping", { senderId: userId })
            })
        });

        // Track whether this browser tab/PWA is actively visible & focused
        socket.on("client:visibility", ({ isFocused } = {}) => {
            if (isFocused) {
                focusedSockets.add(socket.id);
            } else {
                focusedSockets.delete(socket.id);
            }
        });

        // Listen when a user reads an incoming message live
        socket.on("markAsRead", async ({ conversationId, senderId }) => {
            await messageModel.updateMany({ conversationId, receiverId: userId, status: { $ne: "read" } }, { status: "read" })

            // Tell the original sender that their messages are seen
            const senderSockets = getReceiverSocketIds(senderId);
            senderSockets.forEach((sId) => {
                io.to(sId).emit("messageSeen", {
                    conversationId,
                    seenBy: userId
                })
            })

        })

        socket.on("disconnect", async () => {
            focusedSockets.delete(socket.id);
            if (userId && userSocketMap[userId]) {
                userSocketMap[userId].delete(socket.id);
                console.log(`User disconnected with userid: ${userId} and socket id: ${socket.id}`);
                if (userSocketMap[userId].size === 0) {
                    delete userSocketMap[userId];
                    const lastSeenTime = new Date();
                    await userModel.findByIdAndUpdate(userId, {
                        isOnline: false,
                        lastSeen: lastSeenTime
                    })
                    io.to(`presence:${userId}`).emit("userStatusUpdate", {
                        userId,
                        isOnline: false,
                        lastSeen: lastSeenTime
                    })
                }
            }
        })
    })

};

export { io };