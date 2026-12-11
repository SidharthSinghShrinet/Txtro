import React, { useRef, useState } from 'react';
import Sidebar from '../components/chat/Sidebar';
import ChatContainer from '../components/chat/ChatContainer';
import NoChatSelected from '../components/chat/NoChatSelected';
import ProfileEditModal from '../components/chat/ProfileEditModal';
import ContactProfileModal from '../components/chat/ContactProfileModal';
import MuteDurationModal from '../components/chat/MuteDurationModal';
import ForwardMessageModal from '../components/chat/ForwardMessageModal';
import AvatarLightbox from '../components/common/AvatarLightbox';
import { useAuth } from '../context/AuthContext';
import { useSocket } from '../context/SocketContext';
import { useGlobalMessageSearch } from '../hooks/useGlobalMessageSearch';
import { useStarredMessages } from '../hooks/useStarredMessages';
import toast from 'react-hot-toast';
import { getAllUsersWithMetadataApi, searchUsersApi, getContactByIdApi, getMessagesApi, sendMessageApi, toggleReactionApi, toggleStarMessageApi, togglePinChatApi, toggleMuteChatApi, forwardMessageApi, deleteForMeApi, deleteForEveryoneApi, editMessageApi, updateProfileApi, abortAvatarUploadApi, getProfileOptionsApi } from '../api/api';
import { sortContactsByPinAndActivity, syncServerClock, getTrueNowMs, isContactMutedActive } from '../utils/chatPreferences';
import { useEffect } from 'react';
import { uploadFilesDirectlyToCloud, uploadAvatarDirectlyToCloud } from '../utils/fileUpload';
import {
    saveDraftToStorage,
    deleteDraftFromStorage,
    getAllDraftFromStorage,
} from '../utils/draftStorage';
import {
    getCurrentPushSubscription,
    enablePushNotifications,
    disablePushNotifications,
    syncExistingPushSubscription,
    clearChatNotifications,
    unlockAudioContext,
    playIncomingMessageChime,
} from '../utils/pushNotifications';

function HomePage() {
    const { user, setUser, logout } = useAuth();
    const { socket, onlineUsers } = useSocket();
    const [isProfileModalOpen, setIsProfileModalOpen] = useState(false);
    const [isContactModalOpen, setIsContactModalOpen] = useState(false);
    const [isSharedDrawerOpen, setIsSharedDrawerOpen] = useState(false);
    const [muteModalContact, setMuteModalContact] = useState(null);
    const [forwardingMessage, setForwardingMessage] = useState(null);
    const [isForwarding, setIsForwarding] = useState(false);
    const [lightboxAvatarUser, setLightboxAvatarUser] = useState(null);
    const [isUpdatingProfile, setIsUpdatingProfile] = useState(false);
    const [profileOptions, setProfileOptions] = useState({ statusOptions: [], maxBioLength: 120 });

    // Pure UI state placeholders (You can replace/wire with your API data)
    const [selectedUser, setSelectedUser] = useState(null);
    const [pendingJumpMessageId, setPendingJumpMessageId] = useState(null);
    const [searchQuery, setSearchQuery] = useState('');
    const {
        globalSearchResults,
        hasMoreMessages,
        isSearchingMessages,
        isLoadingMoreMessages,
        loadMoreMessages,
        triggerImmediateSearch,
        syncNewMessageInSearch,
        syncDeletedMessageInSearch,
        syncEditedMessageInSearch,
    } = useGlobalMessageSearch(searchQuery);
    const {
        isVaultOpen,
        setIsVaultOpen,
        activeCategory: vaultCategory,
        setActiveCategory: setVaultCategory,
        starredMessages,
        hasMoreStarred,
        isLoadingStarred,
        isLoadingMoreStarred,
        loadMoreStarred,
        syncStarredUpdate,
        syncDeletedStarredMessage,
        syncEditedStarredMessage,
    } = useStarredMessages();
    const [messageInput, setMessageInput] = useState('');
    const [replyingToMessage, setReplyingToMessage] = useState(null);
    const [editingMessage, setEditingMessage] = useState(null);
    const editingMessageRef = useRef(null);
    const draftBeforeEditRef = useRef('');
    const [isTyping, setIsTyping] = useState(false);
    const typingTimeoutRef = useRef(null);
    const [selectedFiles, setSelectedFiles] = useState([]);
    const [isUploading, setIsUploading] = useState(false);
    const [uploadProgress, setUploadProgress] = useState(0);
    const abortUploadRef = useRef(null);
    const [draftsMap, setDraftsMap] = useState({});
    const draftDebounceRef = useRef(null);

    // Refs for mobile browser & hardware back button synchronization
    const selectedUserRef = useRef(selectedUser);
    selectedUserRef.current = selectedUser;
    const messageInputRef = useRef(messageInput);
    messageInputRef.current = messageInput;
    const selectedFilesRef = useRef(selectedFiles);
    selectedFilesRef.current = selectedFiles;
    const hasPushedChatStateRef = useRef(false);

    //All users
    const [users, setUsers] = useState([]);
    const [usersPage, setUsersPage] = useState(1);
    const [hasMoreUsers, setHasMoreUsers] = useState(false);
    const [isLoadingMoreUsers, setIsLoadingMoreUsers] = useState(false);
    const [remoteSearchedUsers, setRemoteSearchedUsers] = useState([]);
    const [isSearchingContacts, setIsSearchingContacts] = useState(false);
    const [isPushEnabled, setIsPushEnabled] = useState(false);
    const [isPushLoading, setIsPushLoading] = useState(false);
    const usersRef = useRef(users);
    usersRef.current = users;
    const handleSelectUserRef = useRef(null);
    const contactSearchAbortRef = useRef(null);

    const upsertContactInList = (prevList, contactObj, patch = {}) => {
        if (!contactObj?._id) return prevList;
        const exists = prevList.some((u) => u._id === contactObj._id);
        const nextList = exists
            ? prevList.map((u) => (u._id === contactObj._id ? { ...u, ...patch } : u))
            : [{ ...contactObj, ...patch }, ...prevList];
        return sortContactsByPinAndActivity(nextList);
    };

    // Load saved drafts from IndexedDB on initial mount
    useEffect(() => {
        async function loadDrafts() {
            try {
                const drafts = await getAllDraftFromStorage();
                setDraftsMap(drafts || {});
            } catch (err) {
                console.warn("Could not load drafts from IndexedDB:", err);
            }
        }
        loadDrafts();
    }, []);

    // Fetch Conversation-First Sidebar contacts (Page 1) & resolve cold push deep-link
    useEffect(() => {
        async function getAllUsers() {
            try {
                const response = await getAllUsersWithMetadataApi(1, 20);
                if (response?.status === 200) {
                    syncServerClock(response?.headers?.date);
                    const fetchedUsers = response?.data?.data || [];
                    const pagination = response?.data?.pagination;
                    setUsers(fetchedUsers);
                    setUsersPage(pagination?.page || 1);
                    setHasMoreUsers(Boolean(pagination?.hasMore));

                    // Feature 21: Deep-link directly to sender chat when opened from lock-screen notification
                    const chatIdFromUrl = new URLSearchParams(window.location.search).get("chat");
                    if (chatIdFromUrl) {
                        let target = fetchedUsers.find((u) => u._id === chatIdFromUrl);
                        if (!target) {
                            try {
                                const contactRes = await getContactByIdApi(chatIdFromUrl);
                                target = contactRes?.data?.data || null;
                                if (target) {
                                    setUsers((prev) => upsertContactInList(prev, target));
                                }
                            } catch {
                                // Contact unavailable; ignore deep link safely
                            }
                        }
                        if (target) {
                            setSelectedUser(target);
                            clearChatNotifications(target._id);
                        }
                        window.history.replaceState({}, "", window.location.pathname);
                    }
                }
            } catch (error) {

                toast.error(error?.response?.data?.message || error?.message);
            }
        }
        getAllUsers();
    }, []);

    const handleLoadMoreUsers = async () => {
        if (!hasMoreUsers || isLoadingMoreUsers) return;
        setIsLoadingMoreUsers(true);
        try {
            const nextPage = usersPage + 1;
            const response = await getAllUsersWithMetadataApi(nextPage, 20);
            if (response?.status === 200) {
                syncServerClock(response?.headers?.date);
                const nextBatch = response?.data?.data || [];
                const pagination = response?.data?.pagination;
                setUsers((prev) => {
                    const existingIds = new Set(prev.map((u) => u._id));
                    const uniqueIncoming = nextBatch.filter((u) => !existingIds.has(u._id));
                    return sortContactsByPinAndActivity([...prev, ...uniqueIncoming]);
                });
                setUsersPage(pagination?.page || nextPage);
                setHasMoreUsers(Boolean(pagination?.hasMore));
            }
        } catch (error) {
            toast.error(error?.response?.data?.message || "Failed to load more chats");
        } finally {
            setIsLoadingMoreUsers(false);
        }
    };

    // Task 2: Debounced Backend User Search across all registered users
    const executeContactSearch = async (queryStr) => {
        const trimmed = (queryStr || "").trim();
        if (contactSearchAbortRef.current) {
            contactSearchAbortRef.current.abort();
        }
        if (!trimmed) {
            setRemoteSearchedUsers([]);
            setIsSearchingContacts(false);
            return;
        }
        const controller = new AbortController();
        contactSearchAbortRef.current = controller;
        setIsSearchingContacts(true);
        try {
            const res = await searchUsersApi(trimmed, 20, controller.signal);
            setRemoteSearchedUsers(res?.data?.data || []);
        } catch (err) {
            if (err?.name !== "CanceledError" && err?.name !== "AbortError") {
                console.warn("Contact search failed:", err);
            }
        } finally {
            if (contactSearchAbortRef.current === controller) {
                setIsSearchingContacts(false);
            }
        }
    };

    useEffect(() => {
        const trimmed = searchQuery.trim();
        if (!trimmed) {
            if (contactSearchAbortRef.current) contactSearchAbortRef.current.abort();
            setRemoteSearchedUsers([]);
            setIsSearchingContacts(false);
            return;
        }
        setIsSearchingContacts(true);
        const timer = setTimeout(() => {
            executeContactSearch(trimmed);
        }, 250);
        return () => {
            clearTimeout(timer);
        };
    }, [searchQuery]);

    // Task 2: Watch active chat user's presence live (auto-recovers on reconnect)
    useEffect(() => {
        const targetId = selectedUser?._id;
        if (!socket || !targetId) return;

        const watchCurrent = () => {
            socket.emit("watchUser", targetId);
        };

        watchCurrent();
        socket.on("connect", watchCurrent);

        return () => {
            socket.off("connect", watchCurrent);
            socket.emit("unwatchUser", targetId);
        };
    }, [socket, selectedUser?._id]);

    // Feature 21: Sync existing Web Push subscription state on login/mount
    useEffect(() => {
        let isMounted = true;
        async function initPushState() {
            if (!user?._id) return;
            try {
                const existingSub = await getCurrentPushSubscription();
                if (isMounted) {
                    setIsPushEnabled(Boolean(existingSub) && Notification.permission === "granted");
                }
                if (existingSub && Notification.permission === "granted") {
                    await syncExistingPushSubscription();
                }
            } catch (err) {
                console.warn("Push init skipped:", err);
            }
        }
        initPushState();
        return () => {
            isMounted = false;
        };
    }, [user?._id]);

    // Feature 21: Unlock Web Audio API on first user gesture so incoming message chimes can play
    useEffect(() => {
        const handleFirstInteraction = () => {
            unlockAudioContext();
        };
        window.addEventListener("pointerdown", handleFirstInteraction, { once: true });
        window.addEventListener("keydown", handleFirstInteraction, { once: true });
        return () => {
            window.removeEventListener("pointerdown", handleFirstInteraction);
            window.removeEventListener("keydown", handleFirstInteraction);
        };
    }, []);

    // Feature 21: Jump straight to sender chat when tapping notification while app is open in background
    useEffect(() => {
        if (!("serviceWorker" in navigator)) return;
        const handleSwMessage = async (event) => {
            if (event.data?.type === "NOTIFICATION_CLICK" && event.data?.senderId) {
                const senderId = event.data.senderId;
                let target = usersRef.current.find((u) => u._id === senderId);
                if (!target) {
                    try {
                        const contactRes = await getContactByIdApi(senderId);
                        target = contactRes?.data?.data || null;
                        if (target) {
                            setUsers((prev) => upsertContactInList(prev, target));
                        }
                    } catch {
                        // Ignore unavailable contact
                    }
                }
                if (target && handleSelectUserRef.current) {
                    handleSelectUserRef.current(target);
                }
            }
        };
        navigator.serviceWorker.addEventListener("message", handleSwMessage);
        return () => {
            navigator.serviceWorker.removeEventListener("message", handleSwMessage);
        };
    }, []);

    // All Messages between LoggedInUser and Selected User
    const [messages, setMessages] = useState([]);
    const [isLoadingMessages, setIsLoadingMessages] = useState(false);

    // Sample messages (Replace with your actual messages from GET /api/v1/messages/:id)
    const selectedUserId = selectedUser?._id;
    useEffect(() => {
        let isCancelled = false;

        async function getMessages() {
            if (!selectedUserId) {
                setIsLoadingMessages(false);
                return;
            }
            setIsLoadingMessages(true);
            setMessages([]);
            try {
                const response = await getMessagesApi(selectedUserId);
                if (isCancelled) return;
                if (response?.status === 200) {
                    const fetchedMessages = response?.data?.data || [];
                    setMessages(fetchedMessages);

                    const latestMessage = fetchedMessages.length > 0
                        ? fetchedMessages[fetchedMessages.length - 1]
                        : null;

                    // Ensure unread counter is reset & lastMessage strictly mirrors DB source of truth
                    setUsers((prev) =>
                        prev.map((u) =>
                            u?._id === selectedUserId
                                ? {
                                    ...u,
                                    unreadCount: 0,
                                    lastMessage: latestMessage,
                                }
                                : u
                        )
                    );
                }
            } catch (error) {
                if (!isCancelled) {
                    toast.error(error?.response?.data?.message || error?.message);
                }
            } finally {
                if (!isCancelled) {
                    setIsLoadingMessages(false);
                }
            }
        }
        getMessages();

        return () => {
            isCancelled = true;
        };
    }, [selectedUserId]);


    // Unified cleanup & state restoration when returning to sidebar
    const performCloseChat = () => {
        const currentActiveUser = selectedUserRef.current;
        if (currentActiveUser) {
            const outgoingText = editingMessageRef.current ? (draftBeforeEditRef.current || "") : messageInputRef.current;
            const outgoingFiles = selectedFilesRef.current;
            saveDraftToStorage(currentActiveUser._id, outgoingText, outgoingFiles);
            setDraftsMap((prev) => {
                const hasDraft = Boolean(outgoingText?.trim()) || outgoingFiles?.length > 0;
                if (!hasDraft) {
                    const copy = { ...prev };
                    delete copy[currentActiveUser._id];
                    return copy;
                }
                return {
                    ...prev,
                    [currentActiveUser._id]: { text: outgoingText, files: outgoingFiles },
                };
            });
        }

        setSelectedUser(null);
        setReplyingToMessage(null);
        setEditingMessage(null);
        editingMessageRef.current = null;
        draftBeforeEditRef.current = '';
        setIsTyping(false);
        if (typingTimeoutRef.current) {
            clearTimeout(typingTimeoutRef.current);
        }
        if (socket && currentActiveUser) {
            socket.emit("stopTyping", { receiverId: currentActiveUser._id });
        }
    };

    // UI Handlers
    const handleSelectUser = (contact) => {
        // 1. Save active draft for previous contact before switching
        if (selectedUser && selectedUser._id !== contact?._id) {
            const outgoingText = editingMessageRef.current ? (draftBeforeEditRef.current || "") : messageInput;
            const outgoingFiles = selectedFiles;
            saveDraftToStorage(selectedUser._id, outgoingText, outgoingFiles);
            setDraftsMap((prev) => {
                const hasDraft = Boolean(outgoingText?.trim()) || outgoingFiles?.length > 0;
                if (!hasDraft) {
                    const copy = { ...prev };
                    delete copy[selectedUser._id];
                    return copy;
                }
                return {
                    ...prev,
                    [selectedUser._id]: { text: outgoingText, files: outgoingFiles },
                };
            });
        }

        // Push mobile history state so Android hardware/gesture back button returns to sidebar instead of closing app
        if (!hasPushedChatStateRef.current) {
            window.history.pushState({ txtroChatOpen: true }, "");
            hasPushedChatStateRef.current = true;
        }

        setSelectedUser(contact);
        setReplyingToMessage(null);
        setEditingMessage(null);
        editingMessageRef.current = null;
        draftBeforeEditRef.current = '';
        setIsTyping(false);
        if (typingTimeoutRef.current) {
            clearTimeout(typingTimeoutRef.current);
        }

        // Restore incoming contact's draft (text + staged files)
        const incomingDraft = draftsMap[contact?._id] || null;
        setMessageInput(incomingDraft?.text || "");
        setSelectedFiles(incomingDraft?.files || []);

        // Always reset unread counter for this contact to 0
        clearChatNotifications(contact?._id);
        setUsers((prev) =>
            prev.map((u) =>
                u?._id === contact?._id
                    ? {
                        ...u,
                        unreadCount: 0,
                        lastMessage: u.lastMessage
                            ? { ...u.lastMessage, status: "read" }
                            : u.lastMessage,
                    }
                    : u
            )
        );
    };
    handleSelectUserRef.current = handleSelectUser;

    // Feature 21: Toggle browser Web Push notifications (Bell icon) & clean unsubscribe on logout
    const handleTogglePushNotifications = async () => {
        if (isPushLoading) return;
        setIsPushLoading(true);
        try {
            if (isPushEnabled) {
                await disablePushNotifications();
                setIsPushEnabled(false);
                toast.success("Push notifications disabled on this device");
            } else {
                const result = await enablePushNotifications();
                if (result.ok) {
                    setIsPushEnabled(true);
                    toast.success("Push notifications enabled!");
                } else if (result.reason === "unsupported") {
                    toast.error("Push notifications are not supported here (on iPhone, Add to Home Screen first)");
                } else if (result.reason === "denied") {
                    toast.error("Notifications are blocked in your browser settings. Please allow them for Txtro.");
                } else {
                    toast("Notification permission was dismissed");
                }
            }
        } catch (error) {
            toast.error(error?.response?.data?.message || error?.message || "Failed to update notifications");
        } finally {
            setIsPushLoading(false);
        }
    };

    const handleLogout = async () => {
        try {
            await disablePushNotifications();
        } catch {
            // Proceed with logout even if unsubscribe fails
        }
        logout();
    };

    // In-app Back Arrow Click Handler (ChatHeader on mobile)
    const handleBackToSidebar = () => {
        if (hasPushedChatStateRef.current) {
            hasPushedChatStateRef.current = false;
            performCloseChat();
            window.history.back();
        } else {
            performCloseChat();
        }
    };

    // Listen for mobile browser & Android hardware/gesture back navigation
    useEffect(() => {
        const handlePopState = () => {
            if (selectedUserRef.current) {
                hasPushedChatStateRef.current = false;
                performCloseChat();
            }
        };

        window.addEventListener("popstate", handlePopState);
        return () => window.removeEventListener("popstate", handlePopState);
    }, []);

    // Handle typing debounce on input change
    const handleMessageInputChange = (e) => {
        const value = e.target.value;
        setMessageInput(value);

        // Auto-save draft to IndexedDB (debounced ~300ms)
        // ⚠️ CRITICAL: Never overwrite/save draft while user is editing an existing message!
        if (selectedUser && !editingMessageRef.current) {
            if (draftDebounceRef.current) clearTimeout(draftDebounceRef.current);
            draftDebounceRef.current = setTimeout(() => {
                saveDraftToStorage(selectedUser._id, value, selectedFiles);
                setDraftsMap((prev) => {
                    const hasDraft = Boolean(value?.trim()) || selectedFiles?.length > 0;
                    if (!hasDraft) {
                        const copy = { ...prev };
                        delete copy[selectedUser._id];
                        return copy;
                    }
                    return {
                        ...prev,
                        [selectedUser._id]: { text: value, files: selectedFiles },
                    };
                });
            }, 300);
        }

        if (!socket || !selectedUser) return;

        // Emit that logged-in user started typing
        socket.emit("typing", { receiverId: selectedUser._id });

        // Reset previous timer
        if (typingTimeoutRef.current) {
            clearTimeout(typingTimeoutRef.current);
        }

        // Emit stopTyping after 2 seconds of inactivity
        typingTimeoutRef.current = setTimeout(() => {
            socket.emit("stopTyping", { receiverId: selectedUser._id });
        }, 2000);
    };

    const handleStartEdit = (msg) => {
        if (!msg || msg.messageType !== "text") return;
        if (draftDebounceRef.current) clearTimeout(draftDebounceRef.current);
        draftBeforeEditRef.current = messageInput;
        setEditingMessage(msg);
        editingMessageRef.current = msg;
        setMessageInput(msg.message || "");
        setReplyingToMessage(null);
    };

    const handleCancelEdit = () => {
        if (draftDebounceRef.current) clearTimeout(draftDebounceRef.current);
        setEditingMessage(null);
        editingMessageRef.current = null;
        const restoredDraft = draftBeforeEditRef.current || "";
        setMessageInput(restoredDraft);
        draftBeforeEditRef.current = "";

        // Synchronize draft state and IndexedDB with the restored draft
        if (selectedUser) {
            const hasDraft = Boolean(restoredDraft?.trim()) || selectedFiles.length > 0;
            if (hasDraft) {
                saveDraftToStorage(selectedUser._id, restoredDraft, selectedFiles);
                setDraftsMap((prev) => ({
                    ...prev,
                    [selectedUser._id]: { text: restoredDraft, files: selectedFiles },
                }));
            } else {
                deleteDraftFromStorage(selectedUser._id);
                setDraftsMap((prev) => {
                    const copy = { ...prev };
                    delete copy[selectedUser._id];
                    return copy;
                });
            }
        }
    };

    const handleSendMessage = async (e, previewPayload = {}) => {
        e.preventDefault();
        if ((!messageInput.trim() && selectedFiles.length === 0) || !selectedUser) return;

        // Stop typing immediately when message is submitted
        if (typingTimeoutRef.current) {
            clearTimeout(typingTimeoutRef.current);
        }
        if (socket && selectedUser) {
            socket.emit("stopTyping", { receiverId: selectedUser._id });
        }

        // Live Message Edit Flow (Phase 13)
        if (editingMessage) {
            if (draftDebounceRef.current) clearTimeout(draftDebounceRef.current);

            const trimmed = messageInput.trim();
            if (!trimmed) {
                toast.error("Message content cannot be empty");
                return;
            }
            const msgId = editingMessage._id;
            const originalText = editingMessage.message;
            const originalIsEdited = editingMessage.isEdited;
            const originalEditedAt = editingMessage.editedAt;
            const nowIso = new Date().toISOString();

            // 1. Optimistic Update (0ms perceived latency)
            setMessages((prev) =>
                prev.map((m) =>
                    m._id === msgId
                        ? { ...m, message: trimmed, isEdited: true, editedAt: nowIso }
                        : m
                )
            );
            setUsers((prev) =>
                prev.map((u) => {
                    if (u._id === selectedUser._id && u.lastMessage?._id === msgId) {
                        return {
                            ...u,
                            lastMessage: {
                                ...u.lastMessage,
                                message: trimmed,
                                isEdited: true,
                                editedAt: nowIso,
                            },
                        };
                    }
                    return u;
                })
            );

            // Exit edit mode & restore prior draft
            setEditingMessage(null);
            editingMessageRef.current = null;
            const restoredDraft = draftBeforeEditRef.current || "";
            setMessageInput(restoredDraft);
            draftBeforeEditRef.current = "";

            // Synchronize draft state and IndexedDB with the restored draft
            if (selectedUser) {
                const hasDraft = Boolean(restoredDraft?.trim()) || selectedFiles.length > 0;
                if (hasDraft) {
                    saveDraftToStorage(selectedUser._id, restoredDraft, selectedFiles);
                    setDraftsMap((prev) => ({
                        ...prev,
                        [selectedUser._id]: { text: restoredDraft, files: selectedFiles },
                    }));
                } else {
                    deleteDraftFromStorage(selectedUser._id);
                    setDraftsMap((prev) => {
                        const copy = { ...prev };
                        delete copy[selectedUser._id];
                        return copy;
                    });
                }
            }

            try {
                const res = await editMessageApi(msgId, trimmed);
                if (res?.data?.data) {
                    const confirmed = res.data.data;
                    setMessages((prev) =>
                        prev.map((m) => (m._id === msgId ? confirmed : m))
                    );
                    syncEditedMessageInSearch(confirmed);
                }
                toast.success("Message edited");
            } catch (err) {
                console.error("Failed to edit message:", err);
                // Rollback optimistic update on error
                setMessages((prev) =>
                    prev.map((m) =>
                        m._id === msgId
                            ? { ...m, message: originalText, isEdited: originalIsEdited, editedAt: originalEditedAt }
                            : m
                    )
                );
                toast.error(err?.response?.data?.message || "Could not edit message");
            }
            return;
        }

        const currentText = messageInput.trim();
        const currentFiles = [...selectedFiles];
        const currentReplyTo = replyingToMessage;

        // 1. Clear input & staging dock immediately (snappy instant feel)
        setMessageInput("");
        setSelectedFiles([]);
        setReplyingToMessage(null);

        // Clear pending debounce timer + active draft from IndexedDB & memory
        if (draftDebounceRef.current) {
            clearTimeout(draftDebounceRef.current);
            draftDebounceRef.current = null;
        }
        if (selectedUser) {
            deleteDraftFromStorage(selectedUser._id);
            setDraftsMap((prev) => {
                const copy = { ...prev };
                delete copy[selectedUser._id];
                return copy;
            });
        }

        // 2. Build local Optimistic Message (0 ms latency!)
        const tempId = `temp-${Date.now()}`;
        const optimisticAttachments = currentFiles.map((file) => ({
            fileUrl: URL.createObjectURL(file), // Instant in-memory blob preview
            fileName: file.name,
            fileSize: file.size,
            mimeType: file.type,
        }));

        const hasImages = currentFiles.some((f) => f.type?.startsWith("image/"));
        const hasAudio = currentFiles.some((f) => f.type?.startsWith("audio/"));
        const hasDocs = currentFiles.some((f) => !f.type?.startsWith("image/") && !f.type?.startsWith("audio/"));

        let optimisticMessageType = "text";
        if (currentFiles.length > 0) {
            if (hasImages && hasDocs) optimisticMessageType = "mixed";
            else if (hasAudio) optimisticMessageType = "audio";
            else if (hasImages) optimisticMessageType = "image";
            else optimisticMessageType = "document";
        }

        const optimisticMessage = {
            _id: tempId,
            senderId: user._id,
            receiverId: selectedUser._id,
            message: currentText,
            status: "sending", // Shows the sleek clock icon
            messageType: optimisticMessageType,
            attachments: optimisticAttachments,
            replyTo: currentReplyTo?._id || null,
            replySnapshot: currentReplyTo ? {
                senderId: currentReplyTo.senderId?._id || currentReplyTo.senderId,
                senderName: (currentReplyTo.senderId?._id || currentReplyTo.senderId) === user._id
                    ? "You"
                    : (selectedUser?.fullname || selectedUser?.username || "User"),
                message: currentReplyTo.message || "",
                messageType: currentReplyTo.messageType || "text",
                fileUrl: currentReplyTo.attachments?.[0]?.fileUrl || null,
                fileName: currentReplyTo.attachments?.[0]?.fileName || null,
            } : null,
            linkPreview: previewPayload?.linkPreview || null,
            createdAt: new Date().toISOString(),
        };

        // Instantly push optimistic bubble into chat stream
        setMessages((prev) => [...prev, optimisticMessage]);

        // Capture previous lastMessage / sidebar presence before optimistic update for clean rollback on error
        const wasInSidebar = users.some((u) => u._id === selectedUser._id);
        const previousLastMessage = users.find((u) => u._id === selectedUser._id)?.lastMessage;

        // Optimistically insert/update last message in sidebar (keeping pinned chats locked at top)
        setUsers((prev) =>
            upsertContactInList(prev, selectedUser, { lastMessage: optimisticMessage })
        );

        try {
            let uploadedAttachments = [];
            let uploadIntentId = null;
            // 3. Upload files to OCI in background with live progress tracking & abort capability
            if (currentFiles.length > 0) {
                setIsUploading(true);
                setUploadProgress(0);
                const uploadResult = await uploadFilesDirectlyToCloud(
                    currentFiles,
                    (percent) => {
                        setUploadProgress(percent);
                    },
                    (abortFn) => {
                        abortUploadRef.current = abortFn;
                    }
                );
                uploadedAttachments = uploadResult?.attachments || [];
                uploadIntentId = uploadResult?.uploadIntentId || null;
            }

            // 4. Send message to backend
            const response = await sendMessageApi({
                message: currentText,
                attachments: uploadedAttachments,
                uploadIntentId,
                replyTo: currentReplyTo?._id || null,
                linkPreview: previewPayload?.linkPreview || null,
                linkPreviewDismissed: Boolean(previewPayload?.linkPreviewDismissed)
            }, selectedUser._id);

            if (response?.status === 200 || response?.status === 201) {
                const confirmedMsg = response?.data?.data;

                // 5. Swap out optimistic message with the confirmed permanent message
                // (If Socket.IO already delivered confirmedMsg first, remove tempId to prevent duplicates)
                setMessages((prev) => {
                    if (prev.some((m) => m._id === confirmedMsg._id)) {
                        return prev.filter((msg) => msg._id !== tempId);
                    }
                    return prev.map((msg) => (msg._id === tempId ? confirmedMsg : msg));
                });

                // Update sidebar with confirmed message (inserts new searched contacts automatically)
                setUsers((prev) =>
                    upsertContactInList(prev, selectedUser, { lastMessage: confirmedMsg })
                );

                // Live-sync confirmed outgoing message into active global search results
                syncNewMessageInSearch(confirmedMsg);

                // Revoke temporary blob URLs to free browser RAM
                optimisticAttachments.forEach((att) => {
                    if (typeof att.fileUrl === "string" && att.fileUrl.startsWith("blob:")) {
                        try { URL.revokeObjectURL(att.fileUrl); } catch { }
                    }
                });
            }
        } catch (error) {
            // Revoke temporary blob URLs if message aborted or failed
            optimisticAttachments.forEach((att) => {
                if (typeof att.fileUrl === "string" && att.fileUrl.startsWith("blob:")) {
                    try { URL.revokeObjectURL(att.fileUrl); } catch { }
                }
            });

            // Revert optimistic lastMessage in sidebar (or remove if contact was newly searched)
            setUsers((prev) =>
                wasInSidebar
                    ? sortContactsByPinAndActivity(
                        prev.map((u) => (u._id === selectedUser._id ? { ...u, lastMessage: previousLastMessage } : u))
                    )
                    : prev.filter((u) => u._id !== selectedUser._id)
            );

            if (error?.message === "Upload aborted by user") {
                toast("Upload cancelled", { icon: "🚫" });
                // Remove the optimistic bubble completely from the stream
                setMessages((prev) => prev.filter((msg) => msg._id !== tempId));
            } else {
                toast.error(error?.response?.data?.message || error?.message || "Failed to send message");
                // Mark optimistic message as failed with a red indicator
                setMessages((prev) =>
                    prev.map((msg) => (msg._id === tempId ? { ...msg, status: "failed" } : msg))
                );
            }
        } finally {
            setIsUploading(false);
            setUploadProgress(0);
            abortUploadRef.current = null;
        }
    };

    const handleSendAudio = async (audioFile, duration, waveform = []) => {
        if (!audioFile || !selectedUser) return;

        if (typingTimeoutRef.current) {
            clearTimeout(typingTimeoutRef.current);
        }
        if (socket && selectedUser) {
            socket.emit("stopTyping", { receiverId: selectedUser._id });
        }

        const currentReplyTo = replyingToMessage;
        setReplyingToMessage(null);

        const tempId = `temp-audio-${Date.now()}`;
        const blobUrl = URL.createObjectURL(audioFile);
        const optimisticAttachment = {
            fileUrl: blobUrl,
            fileName: audioFile.name,
            fileSize: audioFile.size,
            mimeType: audioFile.type || "audio/webm",
            duration: duration || 1,
            waveform: waveform || [],
        };

        const optimisticMessage = {
            _id: tempId,
            senderId: user._id,
            receiverId: selectedUser._id,
            message: "",
            status: "sending",
            messageType: "audio",
            attachments: [optimisticAttachment],
            replyTo: currentReplyTo?._id || null,
            replySnapshot: currentReplyTo ? {
                senderId: currentReplyTo.senderId?._id || currentReplyTo.senderId,
                senderName: (currentReplyTo.senderId?._id || currentReplyTo.senderId) === user._id
                    ? "You"
                    : (selectedUser?.fullname || selectedUser?.username || "User"),
                message: currentReplyTo.message || "",
                messageType: currentReplyTo.messageType || "text",
                fileUrl: currentReplyTo.attachments?.[0]?.fileUrl || null,
                fileName: currentReplyTo.attachments?.[0]?.fileName || null,
            } : null,
            createdAt: new Date().toISOString(),
        };

        setMessages((prev) => [...prev, optimisticMessage]);

        const previousLastMessage = users.find((u) => u._id === selectedUser._id)?.lastMessage;

        setUsers((prev) =>
            sortContactsByPinAndActivity(
                prev.map((u) => (u._id === selectedUser._id ? { ...u, lastMessage: optimisticMessage } : u))
            )
        );

        try {
            setIsUploading(true);
            setUploadProgress(0);

            // Upload audio file directly to Oracle Cloud Infrastructure (OCI)
            const uploadResult = await uploadFilesDirectlyToCloud(
                [audioFile],
                (percent) => setUploadProgress(percent),
                (abortFn) => { abortUploadRef.current = abortFn; }
            );

            const uploadedAttachments = uploadResult?.attachments?.map((att) => ({
                ...att,
                duration: duration || 1,
                waveform: waveform || [],
            })) || [];
            const uploadIntentId = uploadResult?.uploadIntentId || null;

            const response = await sendMessageApi({
                message: "",
                attachments: uploadedAttachments,
                messageType: "audio",
                uploadIntentId,
                replyTo: currentReplyTo?._id || null
            }, selectedUser._id);

            if (response?.status === 200 || response?.status === 201) {
                const confirmedMsg = response?.data?.data;

                setMessages((prev) => {
                    if (prev.some((m) => m._id === confirmedMsg._id)) {
                        return prev.filter((msg) => msg._id !== tempId);
                    }
                    return prev.map((msg) => (msg._id === tempId ? confirmedMsg : msg));
                });

                setUsers((prev) =>
                    prev.map((u) => (u._id === selectedUser._id ? { ...u, lastMessage: confirmedMsg } : u))
                );

                try { URL.revokeObjectURL(blobUrl); } catch { }
            }
        } catch (error) {
            try { URL.revokeObjectURL(blobUrl); } catch { }

            setUsers((prev) =>
                prev.map((u) => (u._id === selectedUser._id ? { ...u, lastMessage: previousLastMessage } : u))
            );

            if (error?.message === "Upload aborted by user") {
                toast("Audio upload cancelled", { icon: "🚫" });
                setMessages((prev) => prev.filter((msg) => msg._id !== tempId));
            } else {
                toast.error(error?.response?.data?.message || error?.message || "Failed to send audio note");
                setMessages((prev) =>
                    prev.map((msg) => (msg._id === tempId ? { ...msg, status: "failed" } : msg))
                );
            }
        } finally {
            setIsUploading(false);
            setUploadProgress(0);
            abortUploadRef.current = null;
        }
    };

    // Toggle Reaction on a Message with 0ms Optimistic UI
    const handleToggleReaction = async (messageId, emoji) => {
        if (!messageId || !emoji || !user?._id) return;

        // 1. Optimistic UI update (0ms perceived latency)
        let previousMessages;
        setMessages((prevMessages) => {
            previousMessages = prevMessages;
            return prevMessages.map((msg) => {
                if (msg._id !== messageId) return msg;

                const currentReactions = Array.isArray(msg.reactions) ? [...msg.reactions] : [];
                const existingIdx = currentReactions.findIndex(
                    (r) => (r.userId?._id || r.userId)?.toString() === user._id.toString()
                );

                if (existingIdx > -1) {
                    if (currentReactions[existingIdx].emoji === emoji) {
                        // Clicked same emoji -> Toggle off (remove)
                        currentReactions.splice(existingIdx, 1);
                    } else {
                        // Clicked different emoji -> Update to new emoji
                        currentReactions[existingIdx] = {
                            ...currentReactions[existingIdx],
                            emoji,
                        };
                    }
                } else {
                    // New reaction from current user
                    currentReactions.push({
                        userId: user._id,
                        emoji,
                    });
                }

                return { ...msg, reactions: currentReactions };
            });
        });

        // 2. Persist to backend
        try {
            const res = await toggleReactionApi(messageId, emoji);
            if (res.data?.data?.reactions) {
                // Synchronize with server confirmation
                setMessages((prev) =>
                    prev.map((m) =>
                        m._id === messageId ? { ...m, reactions: res.data.data.reactions } : m
                    )
                );
            }
        } catch (err) {
            console.error("Failed to toggle reaction:", err);
            // Rollback optimistic update
            if (previousMessages) {
                setMessages(previousMessages);
            }
            toast.error(err?.response?.data?.message || "Could not update reaction");
        }
    };

    // Handle Star / Bookmark Message (Feature 17 - Private per user with optimistic UI)
    const handleToggleStar = async (messageId) => {
        if (!messageId || !user?._id) return;

        const targetMsg =
            messages.find((m) => m._id === messageId) ||
            starredMessages.find((m) => m._id === messageId);
        const currentlyStarred = Boolean(
            targetMsg?.starredBy?.some((id) => (id?._id || id)?.toString() === user._id.toString())
        );
        const nextStarred = !currentlyStarred;
        const previousMessages = [...messages];

        // 1. Optimistic update on active chat messages & Vault
        setMessages((prev) =>
            prev.map((msg) => {
                if (msg._id !== messageId) return msg;
                const prevStars = Array.isArray(msg.starredBy) ? msg.starredBy : [];
                const updatedStars = nextStarred
                    ? [...prevStars.filter((id) => (id?._id || id)?.toString() !== user._id.toString()), user._id]
                    : prevStars.filter((id) => (id?._id || id)?.toString() !== user._id.toString());
                return { ...msg, starredBy: updatedStars };
            })
        );

        syncStarredUpdate({
            messageId,
            isStarred: nextStarred,
            message: targetMsg
                ? { ...targetMsg, starredBy: nextStarred ? [user._id] : [] }
                : null,
        });

        // 2. Persist to backend
        try {
            const res = await toggleStarMessageApi(messageId);
            const serverData = res?.data?.data;
            if (serverData) {
                setMessages((prev) =>
                    prev.map((m) =>
                        m._id === messageId
                            ? { ...m, starredBy: serverData.isStarred ? [user._id] : [] }
                            : m
                    )
                );
                toast.success(serverData.isStarred ? "Message starred" : "Removed from starred");
            }
        } catch (err) {
            console.error("Failed to toggle star:", err);
            setMessages(previousMessages);
            syncStarredUpdate({
                messageId,
                isStarred: currentlyStarred,
                message: targetMsg || null,
            });
            toast.error(err?.response?.data?.message || "Could not update star");
        }
    };

    // Handle Delete Message (Phase 12: Dual Deletion Modes)
    const handleDeleteMessage = async (messageId, deleteType) => {
        if (!messageId || !selectedUser) return;
        syncDeletedMessageInSearch(messageId);
        syncDeletedStarredMessage(messageId);

        const previousMessages = [...messages];
        const targetMsg = messages.find((m) => m._id === messageId);
        if (!targetMsg) return;

        if (deleteType === "me") {
            // 1. Optimistic removal for current user (0ms perceived latency)
            const updatedMessages = messages.filter((m) => m._id !== messageId);
            setMessages(updatedMessages);

            const newLatestMessage = updatedMessages.length > 0 ? updatedMessages[updatedMessages.length - 1] : null;
            setUsers((prev) =>
                prev.map((u) => (u._id === selectedUser._id ? { ...u, lastMessage: newLatestMessage } : u))
            );

            try {
                await deleteForMeApi(messageId);
                toast.success("Message deleted for you");
            } catch (err) {
                console.error("Failed to delete message for me:", err);
                setMessages(previousMessages);
                toast.error(err?.response?.data?.message || "Could not delete message");
            }
        } else if (deleteType === "everyone") {
            // 1. Optimistic tombstone update for everyone (0ms perceived latency)
            setMessages((prev) =>
                prev.map((m) =>
                    m._id === messageId
                        ? { ...m, isDeletedForEveryone: true, message: "", attachments: [] }
                        : m
                )
            );

            setUsers((prev) =>
                prev.map((u) => {
                    if (u._id === selectedUser._id && u.lastMessage?._id === messageId) {
                        return {
                            ...u,
                            lastMessage: {
                                ...u.lastMessage,
                                isDeletedForEveryone: true,
                                message: "",
                                attachments: []
                            }
                        };
                    }
                    return u;
                })
            );

            try {
                await deleteForEveryoneApi(messageId);
                toast.success("Message deleted for everyone");
            } catch (err) {
                console.error("Failed to delete message for everyone:", err);
                setMessages(previousMessages);
                toast.error(err?.response?.data?.message || "Could not delete message for everyone");
            }
        }
    };

    // Listen for Incoming Messages, Read Receipts & Live Typing in real-time
    useEffect(() => {
        if (!socket) return;

        const handleNewMessage = (incomingMessage) => {
            syncNewMessageInSearch(incomingMessage);
            const isFromMe = incomingMessage.senderId?.toString() === user?._id?.toString();
            const contactId = isFromMe ? incomingMessage.receiverId : incomingMessage.senderId;
            const isChatOpen = selectedUser && selectedUser._id === contactId;

            if (isChatOpen) {
                setMessages((prev) => {
                    if (prev.some((m) => m._id === incomingMessage._id)) return prev;
                    if (incomingMessage.clientTempId && prev.some((m) => m._id === incomingMessage.clientTempId)) {
                        return prev.map((m) => (m._id === incomingMessage.clientTempId ? incomingMessage : m));
                    }
                    return [...prev, incomingMessage];
                });

                // Tell server to mark incoming message from contact as read immediately
                if (!isFromMe) {
                    socket.emit("markAsRead", {
                        conversationId: incomingMessage.conversationId,
                        senderId: incomingMessage.senderId,
                    });
                }
            }

            // Feature 21: Play soft incoming chime when chat isn't actively focused & sender isn't muted
            if (!isFromMe) {
                const senderContact = usersRef.current.find((u) => u._id === contactId);
                const isSenderMuted = senderContact ? isContactMutedActive(senderContact) : false;
                const isActivelyViewingThisChat =
                    isChatOpen && document.visibilityState === "visible" && document.hasFocus();

                if (!isSenderMuted && !isActivelyViewingThisChat) {
                    playIncomingMessageChime();
                } else if (isActivelyViewingThisChat) {
                    clearChatNotifications(contactId);
                }
            }

            // Update lastMessage & unreadCount in sidebar, or fetch & prepend if sender is new
            const isKnownContact = usersRef.current.some((u) => u._id === contactId);
            if (isKnownContact) {
                setUsers((prevUsers) =>
                    sortContactsByPinAndActivity(
                        prevUsers.map((u) => {
                            if (u._id === contactId) {
                                return {
                                    ...u,
                                    lastMessage: incomingMessage,
                                    unreadCount: isFromMe
                                        ? (u.unreadCount || 0)
                                        : isChatOpen
                                            ? 0
                                            : (u.unreadCount || 0) + 1,
                                };
                            }
                            return u;
                        })
                    )
                );
            } else if (contactId) {
                getContactByIdApi(contactId)
                    .then((res) => {
                        const freshContact = res?.data?.data;
                        if (!freshContact) return;
                        setUsers((prevUsers) =>
                            upsertContactInList(prevUsers, freshContact, {
                                lastMessage: incomingMessage,
                                unreadCount: isFromMe
                                    ? 0
                                    : isChatOpen
                                        ? 0
                                        : Math.max(1, freshContact.unreadCount || 1),
                            })
                        );
                    })
                    .catch(() => { });
            }
        };

        const handleUserTyping = ({ senderId }) => {
            if (selectedUser && selectedUser._id === senderId) {
                setIsTyping(true);
            }
        };

        const handleUserStoppedTyping = ({ senderId }) => {
            if (selectedUser && selectedUser._id === senderId) {
                setIsTyping(false);
            }
        };

        // When other user opens your chat, turn your sent message ticks to 'read' (blue ticks)
        const handleMessageSeen = ({ seenBy }) => {
            if (selectedUser && selectedUser._id === seenBy) {
                setMessages((prevMessages) =>
                    prevMessages.map((msg) =>
                        msg.senderId === user?._id ? { ...msg, status: "read" } : msg
                    )
                );
            }
        };

        // When Receipient Connects to the Internet, turn your 'sent' ticks(1 ) into 'delivered'(2)
        const handleMessageDelievered = ({ delieveredTo }) => {
            if (selectedUser && selectedUser?._id === delieveredTo) {
                setMessages((prevMessages) =>
                    prevMessages.map((msg) =>
                        msg.senderId === user?._id && msg.status === "sent" ? { ...msg, status: "delivered" } : msg
                    )
                );
            }
        };

        // Listen for when someone goes online or offline in real-time
        const handleUserStatusUpdate = ({ userId, isOnline, lastSeen }) => {
            // 1. Update the chat window if you are currently chatting with this user
            setSelectedUser((prev) => {
                if (prev && prev._id === userId) {
                    return { ...prev, isOnline, lastSeen };
                }
                return prev;
            });
            // 2. Update the contact in the sidebar list
            setUsers((prevUsers) =>
                prevUsers.map((u) =>
                    u._id === userId ? { ...u, isOnline, lastSeen } : u
                )
            );
        };

        // Real-time reactions sync (Phase 10)
        const handleMessageReactionUpdated = ({ messageId, reactions }) => {
            setMessages((prevMessages) =>
                prevMessages.map((msg) =>
                    msg._id === messageId ? { ...msg, reactions } : msg
                )
            );
        };

        // Real-time message deletion sync (Phase 12)
        const handleMessageDeleted = ({ messageId, deleteType }) => {
            syncDeletedMessageInSearch(messageId);
            syncDeletedStarredMessage(messageId);
            if (deleteType === "everyone") {
                setMessages((prevMessages) =>
                    prevMessages.map((msg) =>
                        msg._id === messageId
                            ? { ...msg, isDeletedForEveryone: true, message: "", attachments: [] }
                            : msg
                    )
                );

                setUsers((prevUsers) =>
                    prevUsers.map((u) => {
                        if (u.lastMessage?._id === messageId) {
                            return {
                                ...u,
                                lastMessage: {
                                    ...u.lastMessage,
                                    isDeletedForEveryone: true,
                                    message: "",
                                    attachments: []
                                }
                            };
                        }
                        return u;
                    })
                );
            }
        };

        // Real-time message edit sync (Phase 13 & 14)
        const handleMessageEdited = ({ messageId, conversationId, message: newText, isEdited, editedAt, linkPreview }) => {
            syncEditedStarredMessage(messageId, newText, isEdited);
            syncEditedMessageInSearch({
                _id: messageId,
                message: newText,
                isEdited,
                editedAt,
                ...(linkPreview !== undefined ? { linkPreview } : {}),
            });
            setMessages((prevMessages) =>
                prevMessages.map((msg) =>
                    msg._id === messageId
                        ? { ...msg, message: newText, isEdited, editedAt, linkPreview: linkPreview !== undefined ? linkPreview : msg.linkPreview }
                        : msg
                )
            );

            setUsers((prevUsers) =>
                prevUsers.map((u) => {
                    if (u.lastMessage?._id === messageId) {
                        return {
                            ...u,
                            lastMessage: {
                                ...u.lastMessage,
                                message: newText,
                                isEdited,
                                editedAt,
                            },
                        };
                    }
                    return u;
                })
            );
        };

        const handleUserProfileUpdated = (updatedUser) => {
            if (!updatedUser?._id) return;

            if (updatedUser._id === user?._id) {
                setUser((prev) => (prev ? { ...prev, ...updatedUser } : updatedUser));
            }

            setUsers((prevUsers) =>
                prevUsers.map((u) =>
                    u._id === updatedUser._id ? { ...u, ...updatedUser } : u
                )
            );

            setSelectedUser((prevSelected) =>
                prevSelected?._id === updatedUser._id ? { ...prevSelected, ...updatedUser } : prevSelected
            );
        };

        // Feature 17: Private multi-device star sync (Phone <-> Laptop)
        const handleMessageStarredUpdated = ({ messageId, isStarred }) => {
            if (!messageId || !user?._id) return;
            let matchedMsg = null;

            setMessages((prevMessages) =>
                prevMessages.map((msg) => {
                    if (msg._id !== messageId) return msg;
                    const updated = { ...msg, starredBy: isStarred ? [user._id] : [] };
                    matchedMsg = updated;
                    return updated;
                })
            );

            syncStarredUpdate({
                messageId,
                isStarred,
                message: matchedMsg,
            });
        };

        // Feature 18: Private multi-device pin & mute sync (Phone <-> Laptop)
        const handleChatPreferencesUpdated = ({ targetUserId, isPinned, pinnedAt, isMuted, mutedUntil }) => {
            if (!targetUserId) return;

            setUsers((prevUsers) => {
                const updated = prevUsers.map((u) => {
                    if (u._id !== targetUserId) return u;
                    return {
                        ...u,
                        ...(isPinned !== undefined ? { isPinned, pinnedAt: pinnedAt ?? null } : {}),
                        ...(isMuted !== undefined ? { isMuted, mutedUntil: mutedUntil ?? null } : {}),
                    };
                });
                return isPinned !== undefined ? sortContactsByPinAndActivity(updated) : updated;
            });

            setSelectedUser((prevSelected) => {
                if (!prevSelected || prevSelected._id !== targetUserId) return prevSelected;
                return {
                    ...prevSelected,
                    ...(isPinned !== undefined ? { isPinned, pinnedAt: pinnedAt ?? null } : {}),
                    ...(isMuted !== undefined ? { isMuted, mutedUntil: mutedUntil ?? null } : {}),
                };
            });
        };

        socket.on("newMessage", handleNewMessage);
        socket.on("userTyping", handleUserTyping);
        socket.on("userStoppedTyping", handleUserStoppedTyping);
        socket.on("messageSeen", handleMessageSeen);
        socket.on("userStatusUpdate", handleUserStatusUpdate);
        socket.on("messageDelivered", handleMessageDelievered);
        socket.on("messageReactionUpdated", handleMessageReactionUpdated);
        socket.on("messageDeleted", handleMessageDeleted);
        socket.on("messageEdited", handleMessageEdited);
        socket.on("user:profile_updated", handleUserProfileUpdated);
        socket.on("messageStarredUpdated", handleMessageStarredUpdated);
        socket.on("chatPreferencesUpdated", handleChatPreferencesUpdated);

        return () => {
            socket.off("newMessage", handleNewMessage);
            socket.off("userTyping", handleUserTyping);
            socket.off("userStoppedTyping", handleUserStoppedTyping);
            socket.off("messageSeen", handleMessageSeen);
            socket.off("userStatusUpdate", handleUserStatusUpdate);
            socket.off("messageDelivered", handleMessageDelievered);
            socket.off("messageReactionUpdated", handleMessageReactionUpdated);
            socket.off("messageDeleted", handleMessageDeleted);
            socket.off("messageEdited", handleMessageEdited);
            socket.off("user:profile_updated", handleUserProfileUpdated);
            socket.off("messageStarredUpdated", handleMessageStarredUpdated);
            socket.off("chatPreferencesUpdated", handleChatPreferencesUpdated);
        };
    }, [socket, selectedUser, user?._id, syncStarredUpdate]);

    // Lock window scrolling on mobile devices so virtual keyboard cannot shift the header off-screen
    useEffect(() => {
        const handleWindowScroll = () => {
            if (window.scrollY !== 0 || window.scrollX !== 0) {
                window.scrollTo(0, 0);
            }
        };
        window.addEventListener("scroll", handleWindowScroll, { passive: true });
        return () => window.removeEventListener("scroll", handleWindowScroll);
    }, []);

    // Lazy-load backend profile options only when Edit Profile is opened
    const handleOpenProfileModal = async () => {
        setIsProfileModalOpen(true);
        if (profileOptions.statusOptions.length === 0) {
            try {
                const response = await getProfileOptionsApi();
                if (response?.status === 200 && response?.data?.data) {
                    setProfileOptions(response.data.data);
                }
            } catch (error) {
                console.warn("Could not load profile options:", error);
            }
        }
    };

    // Feature 15: Orchestrate Avatar OCI Upload + Atomic Profile DB Commit + Compensating Rollback
    const handleUpdateProfile = async ({ fullname, bio, customStatus, selectedFile, removeAvatar }) => {
        if (isUpdatingProfile) return;
        setIsUpdatingProfile(true);
        let uploadedIntentId = null;
        let uploadedObjectKey = null;

        try {
            const payload = { fullname, bio, customStatus };

            if (selectedFile) {
                const { avatar, avatarKey, avatarThumb, avatarThumbKey, uploadIntentId } = await uploadAvatarDirectlyToCloud(selectedFile);
                uploadedIntentId = uploadIntentId;
                uploadedObjectKey = avatarKey;
                payload.avatar = avatar;
                payload.avatarKey = avatarKey;
                payload.avatarThumb = avatarThumb;
                payload.avatarThumbKey = avatarThumbKey;
                payload.uploadIntentId = uploadIntentId;
            } else if (removeAvatar) {
                payload.removeAvatar = true;
            }

            const res = await updateProfileApi(payload);
            if (res?.status === 200 && res?.data?.data) {
                const updatedUser = res.data.data;
                setUser((prev) => (prev ? { ...prev, ...updatedUser } : updatedUser));
                toast.success("Profile updated successfully!");
                setIsProfileModalOpen(false);
            }
        } catch (error) {
            if (uploadedIntentId || uploadedObjectKey) {
                abortAvatarUploadApi({
                    uploadIntentId: uploadedIntentId,
                    objectKey: uploadedObjectKey,
                }).catch(() => { });
            }
            toast.error(error?.response?.data?.message || error?.message || "Failed to update profile");
        } finally {
            setIsUpdatingProfile(false);
        }
    };

    const handleSelectGlobalSearchResult = (msg, contact) => {
        if (!contact || !msg?._id) return;
        handleSelectUser(contact);
        setPendingJumpMessageId(msg._id);
    };

    const handleSelectStarredMessage = (msg, contact) => {
        if (!contact || !msg?._id) return;
        handleSelectUser(contact);
        setPendingJumpMessageId(msg._id);
    };

    // Feature 18 / Rollout 3.5: Pin / Unpin Chat (Unlimited pins, explicit action + Optimistic UI + Rollback)
    const handleTogglePin = async (targetUserId) => {
        if (!targetUserId) return;
        const targetContact =
            users.find((u) => u._id === targetUserId) ||
            remoteSearchedUsers.find((u) => u._id === targetUserId);
        const currentlyPinned = Boolean(targetContact?.isPinned);

        const previousUsers = [...users];
        const previousSelected = selectedUser;
        const nextPinned = !currentlyPinned;
        const optimisticPinnedAt = nextPinned ? new Date().toISOString() : null;

        setUsers((prev) =>
            sortContactsByPinAndActivity(
                prev.map((u) =>
                    u._id === targetUserId
                        ? { ...u, isPinned: nextPinned, pinnedAt: optimisticPinnedAt }
                        : u
                )
            )
        );
        if (selectedUser?._id === targetUserId) {
            setSelectedUser((prev) =>
                prev ? { ...prev, isPinned: nextPinned, pinnedAt: optimisticPinnedAt } : prev
            );
        }

        try {
            const res = await togglePinChatApi(targetUserId, {
                action: nextPinned ? "pin" : "unpin",
            });
            const serverData = res?.data?.data;
            if (serverData) {
                setUsers((prev) =>
                    upsertContactInList(prev, targetContact || { _id: targetUserId }, {
                        isPinned: serverData.isPinned,
                        pinnedAt: serverData.pinnedAt,
                    })
                );
                if (selectedUser?._id === targetUserId) {
                    setSelectedUser((prev) =>
                        prev ? { ...prev, isPinned: serverData.isPinned, pinnedAt: serverData.pinnedAt } : prev
                    );
                }
                toast.success(serverData.isPinned ? "Chat pinned" : "Chat unpinned");
            }
        } catch (err) {
            setUsers(previousUsers);
            setSelectedUser(previousSelected);
            toast.error(err?.response?.data?.message || "Could not update pin");
        }
    };

    // Feature 18: Mute / Unmute Chat (Toggle + Timed Duration + Optimistic UI)
    const handleMuteChat = async (targetUserId, payload = {}) => {
        if (!targetUserId) return;
        const previousUsers = [...users];
        const previousSelected = selectedUser;

        const isExplicitUnmute = payload?.action === "unmute" || payload?.duration === "off";
        const optimisticMuted = !isExplicitUnmute && (Boolean(payload?.duration) || !users.find((u) => u._id === targetUserId)?.isMuted);
        let optimisticUntil = null;
        if (optimisticMuted) {
            if (payload?.duration === "8h") {
                optimisticUntil = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString();
            } else if (payload?.duration === "1w") {
                optimisticUntil = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
            } else if (payload?.duration === "custom" && payload?.mutedUntil) {
                optimisticUntil = payload.mutedUntil;
            }
        }

        setUsers((prev) =>
            prev.map((u) =>
                u._id === targetUserId
                    ? { ...u, isMuted: optimisticMuted, mutedUntil: optimisticUntil }
                    : u
            )
        );
        if (selectedUser?._id === targetUserId) {
            setSelectedUser((prev) =>
                prev ? { ...prev, isMuted: optimisticMuted, mutedUntil: optimisticUntil } : prev
            );
        }

        try {
            const res = await toggleMuteChatApi(targetUserId, payload);
            syncServerClock(res?.headers?.date);
            const serverData = res?.data?.data;
            if (serverData) {
                setUsers((prev) =>
                    prev.map((u) =>
                        u._id === targetUserId
                            ? { ...u, isMuted: serverData.isMuted, mutedUntil: serverData.mutedUntil }
                            : u
                    )
                );
                if (selectedUser?._id === targetUserId) {
                    setSelectedUser((prev) =>
                        prev ? { ...prev, isMuted: serverData.isMuted, mutedUntil: serverData.mutedUntil } : prev
                    );
                }
                toast.success(serverData.isMuted ? "Chat muted" : "Chat unmuted");
            }
        } catch (err) {
            setUsers(previousUsers);
            setSelectedUser(previousSelected);
            toast.error(err?.response?.data?.message || "Could not update mute");
        }
    };

    const handleUnmuteChat = (targetUserId) => handleMuteChat(targetUserId, { action: "unmute" });
    const handleQuickToggleMute = (targetUserId) => handleMuteChat(targetUserId, {});

    // Feature 19: Forward message to 1–5 contacts (zero media re-upload)
    const handleConfirmForward = async (targetUsersIds) => {
        if (!forwardingMessage?._id || !Array.isArray(targetUsersIds) || targetUsersIds.length === 0 || isForwarding) {
            return;
        }
        setIsForwarding(true);
        try {
            const res = await forwardMessageApi(forwardingMessage._id, targetUsersIds);
            const forwardedList = res?.data?.data?.forwardedMessages || [];

            if (forwardedList.length > 0) {
                const lastMessageByReceiver = new Map();
                for (const msg of forwardedList) {
                    const rId = msg?.receiverId?.toString();
                    if (rId) lastMessageByReceiver.set(rId, msg);
                    syncNewMessageInSearch(msg);
                }

                // Append to active chat if user forwarded into the currently open conversation
                if (selectedUser?._id && lastMessageByReceiver.has(selectedUser._id.toString())) {
                    const msgForOpenChat = lastMessageByReceiver.get(selectedUser._id.toString());
                    setMessages((prev) =>
                        prev.some((m) => m._id === msgForOpenChat._id) ? prev : [...prev, msgForOpenChat]
                    );
                }

                // Update sidebar lastMessage & keep pinned chats locked at top
                setUsers((prevUsers) =>
                    sortContactsByPinAndActivity(
                        prevUsers.map((u) => {
                            const updatedMsg = lastMessageByReceiver.get(u._id?.toString());
                            return updatedMsg ? { ...u, lastMessage: updatedMsg } : u;
                        })
                    )
                );
            }

            toast.success(
                res?.data?.message ||
                `Forwarded to ${targetUsersIds.length} ${targetUsersIds.length === 1 ? "chat" : "chats"}`
            );
            setForwardingMessage(null);
        } catch (err) {
            toast.error(err?.response?.data?.message || "Failed to forward message");
        } finally {
            setIsForwarding(false);
        }
    };

    // Feature 18: Enterprise 3-layer client expiry (1 batch timer + server clock offset + wakeup events)
    useEffect(() => {
        const clearExpiredMutes = () => {
            const currentMs = getTrueNowMs();
            setUsers((prevUsers) => {
                let changed = false;
                const next = prevUsers.map((u) => {
                    if (!u?.isMuted || !u?.mutedUntil) return u;
                    const expiryMs = new Date(u.mutedUntil).getTime();
                    if (!Number.isNaN(expiryMs) && expiryMs <= currentMs) {
                        changed = true;
                        return { ...u, isMuted: false, mutedUntil: null };
                    }
                    return u;
                });
                return changed ? next : prevUsers;
            });
            setSelectedUser((prevSelected) => {
                if (!prevSelected?.isMuted || !prevSelected?.mutedUntil) return prevSelected;
                const expiryMs = new Date(prevSelected.mutedUntil).getTime();
                return !Number.isNaN(expiryMs) && expiryMs <= currentMs
                    ? { ...prevSelected, isMuted: false, mutedUntil: null }
                    : prevSelected;
            });
        };

        const handleVisibilityChange = () => {
            if (document.visibilityState === 'visible') {
                clearExpiredMutes();
            }
        };

        window.addEventListener('focus', clearExpiredMutes);
        document.addEventListener('visibilitychange', handleVisibilityChange);
        socket?.on('connect', clearExpiredMutes);

        const nowMs = getTrueNowMs();
        let nearestDelayMs = Infinity;
        let hasAlreadyExpired = false;

        for (const u of users) {
            if (!u?.isMuted || !u?.mutedUntil) continue;
            const expiryMs = new Date(u.mutedUntil).getTime();
            if (Number.isNaN(expiryMs)) continue;

            const remaining = expiryMs - nowMs;
            if (remaining <= 0) {
                hasAlreadyExpired = true;
            } else if (remaining < nearestDelayMs) {
                nearestDelayMs = remaining;
            }
        }

        let timerId = null;
        if (hasAlreadyExpired) {
            clearExpiredMutes();
        } else if (nearestDelayMs !== Infinity) {
            // Browser setTimeout max delay is 2^31 - 1 ms (~24.8 days)
            const MAX_TIMEOUT_MS = 2147483647;
            timerId = setTimeout(
                clearExpiredMutes,
                Math.min(nearestDelayMs + 50, MAX_TIMEOUT_MS)
            );
        }

        return () => {
            if (timerId) clearTimeout(timerId);
            window.removeEventListener('focus', clearExpiredMutes);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            socket?.off('connect', clearExpiredMutes);
        };
    }, [users, socket]);

    const filteredLocalUsers = users.filter((u) => u?.fullname?.toLowerCase().includes(searchQuery.toLowerCase()) || u?.username?.toLowerCase().includes(searchQuery.toLowerCase()));
    const localMatchIds = new Set(filteredLocalUsers.map((u) => u._id));
    const filteredUsers = searchQuery.trim()
        ? [
            ...filteredLocalUsers,
            ...remoteSearchedUsers.filter((u) => !localMatchIds.has(u._id)),
        ]
        : users;

    return (
        <div className="fixed inset-0 w-full h-full flex bg-slate-50 dark:bg-slate-950 overflow-hidden select-none transition-colors duration-200">
            {/* Background Ambient Glows */}
            <div className="fixed inset-0 pointer-events-none overflow-hidden">
                <div className="absolute -top-32 -left-32 w-96 h-96 bg-indigo-600/5 dark:bg-indigo-600/10 rounded-full blur-3xl" />
                <div className="absolute -bottom-32 -right-32 w-96 h-96 bg-fuchsia-600/5 dark:bg-fuchsia-600/10 rounded-full blur-3xl" />
            </div>

            {/* Main Chat Layout */}
            <div className="relative z-10 w-full h-full flex overflow-hidden">
                {/* Left Sidebar: Visible on desktop, or on mobile when no chat is open */}
                <div className={`h-full ${selectedUser ? 'hidden md:flex' : 'flex w-full md:w-auto'}`}>
                    <Sidebar
                        currentUser={user}
                        users={filteredUsers}
                        allUsers={users}
                        selectedUser={selectedUser}
                        onSelectUser={handleSelectUser}
                        onlineUsers={onlineUsers || []}
                        searchQuery={searchQuery}
                        onSearchChange={(e) => setSearchQuery(e.target.value)}
                        onSearchKeyDown={(e) => {
                            if (e.key === 'Enter') {
                                triggerImmediateSearch();
                                executeContactSearch(searchQuery);
                            }
                        }}
                        onClearSearch={() => setSearchQuery('')}
                        globalSearchResults={globalSearchResults}
                        hasMoreMessages={hasMoreMessages}
                        isSearchingMessages={isSearchingMessages}
                        isLoadingMoreMessages={isLoadingMoreMessages}
                        onLoadMoreMessages={loadMoreMessages}
                        onSelectMessageResult={handleSelectGlobalSearchResult}
                        onLogout={handleLogout}
                        onOpenProfile={handleOpenProfileModal}
                        onViewAvatar={setLightboxAvatarUser}
                        draftsMap={draftsMap}
                        isPushEnabled={isPushEnabled}
                        isPushLoading={isPushLoading}
                        onTogglePush={handleTogglePushNotifications}
                        isVaultOpen={isVaultOpen}
                        onToggleVault={() => setIsVaultOpen((prev) => !prev)}
                        vaultCategory={vaultCategory}
                        onVaultCategoryChange={setVaultCategory}
                        starredMessages={starredMessages}
                        hasMoreStarred={hasMoreStarred}
                        isLoadingStarred={isLoadingStarred}
                        isLoadingMoreStarred={isLoadingMoreStarred}
                        onLoadMoreStarred={loadMoreStarred}
                        onSelectStarredMessage={handleSelectStarredMessage}
                        onUnstarMessage={handleToggleStar}
                        onTogglePin={handleTogglePin}
                        onOpenMuteModal={setMuteModalContact}
                        onUnmuteChat={handleUnmuteChat}
                        onQuickToggleMute={handleQuickToggleMute}
                        hasMoreUsers={hasMoreUsers}
                        isLoadingMoreUsers={isLoadingMoreUsers}
                        onLoadMoreUsers={handleLoadMoreUsers}
                        isSearchingContacts={isSearchingContacts}
                    />
                </div>

                {/* Right Area: Chat Window or Empty State */}
                <div className={`flex-1 h-full min-w-0 ${!selectedUser ? 'hidden md:flex' : 'flex'}`}>
                    {selectedUser ? (
                        <ChatContainer
                            key={selectedUser?._id}
                            selectedUser={selectedUser}
                            currentUser={user}
                            isOnline={onlineUsers?.includes(selectedUser?._id)}
                            isTyping={isTyping}
                            messages={messages}
                            isLoadingMessages={isLoadingMessages}
                            messageText={messageInput}
                            onMessageChange={handleMessageInputChange}
                            onSendMessage={handleSendMessage}
                            onSendAudio={handleSendAudio}
                            onToggleReaction={handleToggleReaction}
                            onToggleStar={handleToggleStar}
                            onForwardClick={setForwardingMessage}
                            onTogglePin={handleTogglePin}
                            onOpenMuteModal={setMuteModalContact}
                            onUnmuteChat={handleUnmuteChat}
                            isSharedDrawerOpen={isSharedDrawerOpen}
                            onOpenSharedDrawer={() => setIsSharedDrawerOpen(true)}
                            onCloseSharedDrawer={() => setIsSharedDrawerOpen(false)}
                            onDeleteMessage={handleDeleteMessage}
                            onBack={handleBackToSidebar}
                            selectedFiles={selectedFiles}
                            onFilesSelect={(newFiles) => {
                                if (selectedFiles.length + newFiles.length > 10) {
                                    toast.error("You can select up to 10 files at once");
                                    return;
                                }
                                const updatedFiles = [...selectedFiles, ...newFiles];
                                setSelectedFiles(updatedFiles);
                                if (selectedUser) {
                                    saveDraftToStorage(selectedUser._id, messageInput, updatedFiles);
                                    setDraftsMap((prev) => ({
                                        ...prev,
                                        [selectedUser._id]: { text: messageInput, files: updatedFiles },
                                    }));
                                }
                            }}
                            onFileRemove={(indexToRemove) => {
                                const updatedFiles = indexToRemove === 'all'
                                    ? []
                                    : selectedFiles.filter((_, idx) => idx !== indexToRemove);
                                setSelectedFiles(updatedFiles);
                                if (selectedUser) {
                                    saveDraftToStorage(selectedUser._id, messageInput, updatedFiles);
                                    setDraftsMap((prev) => {
                                        const hasDraft = Boolean(messageInput?.trim()) || updatedFiles.length > 0;
                                        if (!hasDraft) {
                                            const copy = { ...prev };
                                            delete copy[selectedUser._id];
                                            return copy;
                                        }
                                        return {
                                            ...prev,
                                            [selectedUser._id]: { text: messageInput, files: updatedFiles },
                                        };
                                    });
                                }
                            }}
                            isUploading={isUploading}
                            uploadProgress={uploadProgress}
                            replyingToMessage={replyingToMessage}
                            onSelectReply={setReplyingToMessage}
                            onCancelReply={() => setReplyingToMessage(null)}
                            editingMessage={editingMessage}
                            onStartEdit={handleStartEdit}
                            onCancelEdit={handleCancelEdit}
                            onOpenContactProfile={() => setIsContactModalOpen(true)}
                            statusOptions={profileOptions.statusOptions}
                            pendingJumpMessageId={pendingJumpMessageId}
                            onClearPendingJump={() => setPendingJumpMessageId(null)}
                            onCancelUpload={() => {
                                if (abortUploadRef.current) {
                                    abortUploadRef.current();
                                }
                            }}
                        />
                    ) : (
                        <NoChatSelected />
                    )}
                </div>
            </div>

            {/* Feature 15: Profile Customization & Contact Info Modals */}
            <ProfileEditModal
                isOpen={isProfileModalOpen}
                onClose={() => setIsProfileModalOpen(false)}
                currentUser={user}
                isSaving={isUpdatingProfile}
                onSaveProfile={handleUpdateProfile}
                onViewAvatar={setLightboxAvatarUser}
                statusOptions={profileOptions.statusOptions}
                maxBioLength={profileOptions.maxBioLength}
            />

            <ContactProfileModal
                isOpen={isContactModalOpen}
                onClose={() => setIsContactModalOpen(false)}
                contact={selectedUser}
                isOnline={onlineUsers?.includes(selectedUser?._id)}
                statusOptions={profileOptions.statusOptions}
                onViewAvatar={setLightboxAvatarUser}
                onOpenSharedMedia={() => setIsSharedDrawerOpen(true)}
            />

            <AvatarLightbox
                user={lightboxAvatarUser}
                onClose={() => setLightboxAvatarUser(null)}
            />

            <MuteDurationModal
                isOpen={Boolean(muteModalContact)}
                contact={muteModalContact}
                onClose={() => setMuteModalContact(null)}
                onConfirmMute={handleMuteChat}
            />

            <ForwardMessageModal
                isOpen={Boolean(forwardingMessage)}
                message={forwardingMessage}
                users={users}
                isForwarding={isForwarding}
                onClose={() => setForwardingMessage(null)}
                onConfirmForward={handleConfirmForward}
            />
        </div>
    );
}

export default HomePage;