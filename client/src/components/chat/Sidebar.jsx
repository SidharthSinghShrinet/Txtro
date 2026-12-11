import React, { useMemo, useState, useRef, useEffect } from 'react';
import { Search, LogOut, MessageSquare, Users, Sun, Moon, Image as ImageIcon, FileText, Mic, FolderOpen, Ban, Pencil, X, Star, Pin, PinOff, BellOff, Bell, MoreVertical, Loader2 } from 'lucide-react';
import { useTheme } from '../../context/ThemeContext';
import { isContactMutedActive, formatMuteUntilLabel } from '../../utils/chatPreferences';
import UserAvatar from '../common/UserAvatar';
import GlobalSearchResults from './GlobalSearchResults';
import StarredMessagesVault from './StarredMessagesVault';

const Sidebar = ({
  currentUser = null,
  users = [],
  allUsers = [],
  selectedUser = null,
  onSelectUser = () => { },
  onlineUsers = [],
  searchQuery = '',
  onSearchChange = () => { },
  onSearchKeyDown = () => { },
  onClearSearch = () => { },
  globalSearchResults = [],
  hasMoreMessages = false,
  isSearchingMessages = false,
  isLoadingMoreMessages = false,
  onLoadMoreMessages = () => { },
  onSelectMessageResult = () => { },
  onLogout = () => { },
  onOpenProfile = () => { },
  onViewAvatar = () => { },
  draftsMap = {},
  isVaultOpen = false,
  onToggleVault = () => { },
  vaultCategory = 'all',
  onVaultCategoryChange = () => { },
  starredMessages = [],
  hasMoreStarred = false,
  isLoadingStarred = false,
  isLoadingMoreStarred = false,
  onLoadMoreStarred = () => { },
  onSelectStarredMessage = () => { },
  onUnstarMessage = () => { },
  onTogglePin = () => { },
  onOpenMuteModal = () => { },
  onUnmuteChat = () => { },
  onQuickToggleMute = () => { },
  isPushEnabled = false,
  isPushLoading = false,
  onTogglePush = () => { },
  hasMoreUsers = false,
  isLoadingMoreUsers = false,
  onLoadMoreUsers = () => { },
  isSearchingContacts = false,
}) => {
  const { theme, toggleTheme } = useTheme();
  const [openMenuUserId, setOpenMenuUserId] = useState(null);
  const menuContainerRef = useRef(null);
  const longPressTimerRef = useRef(null);
  const suppressNextClickRef = useRef(false);

  useEffect(() => {
    if (!openMenuUserId) return;
    const handleOutside = (e) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target)) {
        setOpenMenuUserId(null);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, [openMenuUserId]);

  const usersMap = useMemo(() => {
    const map = {};
    const source = allUsers.length > 0 ? allUsers : users;
    source.forEach((u) => {
      if (u?._id) map[u._id] = u;
    });
    return map;
  }, [allUsers, users]);

  const formatLastMessageTime = (timestamp) => {
    if (!timestamp) return '';
    const date = new Date(timestamp);
    const now = new Date();
    const isToday = date.toDateString() === now.toDateString();

    return isToday
      ? date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  };

  const getDraftSnippet = (draft) => {
    if (!draft) return '';
    if (draft.text?.trim()) return draft.text.trim();

    const files = draft.files || [];
    if (files.length === 0) return '';

    const hasImages = files.some((f) => f.type?.startsWith('image/'));
    const hasDocs = files.some((f) => !f.type?.startsWith('image/'));

    if (hasImages && hasDocs) {
      return `${files.length} Files`;
    }
    if (hasDocs) {
      return files.length > 1 ? `${files.length} Documents` : (files[0]?.name || 'Document');
    }
    return files.length > 1 ? `${files.length} Photos` : 'Photo';
  };

  return (
    <aside className="w-full md:w-80 lg:w-96 h-full flex flex-col bg-white/80 dark:bg-slate-900/40 border-r border-slate-200 dark:border-slate-800/80 backdrop-blur-xl shrink-0 transition-colors duration-200">
      {/* Top Header: Current User & Actions */}
      <div className="p-4 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onOpenProfile}
          title="Edit Profile"
          className="flex items-center gap-3 min-w-0 flex-1 text-left group rounded-xl p-1 -ml-1 hover:bg-slate-100/80 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
        >
          <div className="relative shrink-0">
            <UserAvatar
              user={currentUser}
              sizeClass="w-10 h-10 text-xs"
              showStatus
              isOnline
            />
            <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-indigo-600 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shadow-sm">
              <Pencil size={9} />
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100 truncate">
              {currentUser?.fullname || 'My Profile'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
              {currentUser?.bio?.trim() || `@${currentUser?.username || 'user'}`}
            </p>
          </div>
        </button>

        {/* Action Buttons: Push Notifications, Starred Vault, Theme Toggle & Logout */}
        <div className="flex items-center gap-1">
          <button
            onClick={onTogglePush}
            disabled={isPushLoading}
            type="button"
            title={isPushEnabled ? 'Notifications On (Click to disable)' : 'Enable Push Notifications'}
            className={`p-2 rounded-xl transition-all cursor-pointer disabled:opacity-50 ${isPushEnabled
              ? 'text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/30'
              : 'text-slate-500 hover:text-indigo-500 dark:text-slate-400 dark:hover:text-indigo-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 border border-transparent'
              }`}
          >
            {isPushLoading ? (
              <Loader2 size={18} className="animate-spin" />
            ) : isPushEnabled ? (
              <Bell size={18} />
            ) : (
              <BellOff size={18} />
            )}
          </button>

          <button
            onClick={onToggleVault}
            type="button"
            title={isVaultOpen ? 'Close Starred Vault' : 'Starred Messages Vault'}
            className={`p-2 rounded-xl transition-all cursor-pointer ${isVaultOpen
              ? 'text-amber-500 bg-amber-50 dark:bg-amber-500/15 border border-amber-200 dark:border-amber-500/30'
              : 'text-slate-500 hover:text-amber-500 dark:text-slate-400 dark:hover:text-amber-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 border border-transparent'
              }`}
          >
            <Star size={18} className={isVaultOpen ? 'fill-amber-400 text-amber-500' : ''} />
          </button>

          <button
            onClick={toggleTheme}
            type="button"
            title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            className="p-2 rounded-xl text-slate-500 hover:text-amber-500 dark:text-slate-400 dark:hover:text-amber-300 hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-all cursor-pointer"
          >
            {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>

          <button
            onClick={onLogout}
            type="button"
            title="Log out"
            className="p-2 rounded-xl text-slate-500 hover:text-rose-500 dark:text-slate-400 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 border border-transparent hover:border-rose-200 dark:hover:border-rose-500/20 transition-all cursor-pointer"
          >
            <LogOut size={18} />
          </button>
        </div>
      </div>

      {isVaultOpen ? (
        <StarredMessagesVault
          activeCategory={vaultCategory}
          onCategoryChange={onVaultCategoryChange}
          starredMessages={starredMessages}
          hasMore={hasMoreStarred}
          isLoading={isLoadingStarred}
          isLoadingMore={isLoadingMoreStarred}
          onLoadMore={onLoadMoreStarred}
          currentUserId={currentUser?._id}
          usersMap={usersMap}
          formatTime={formatLastMessageTime}
          onSelectStarredMessage={onSelectStarredMessage}
          onUnstarMessage={onUnstarMessage}
          onClose={onToggleVault}
        />
      ) : (
        <>
          {/* Search Bar */}
          <div className="p-3 border-b border-slate-200/80 dark:border-slate-800/50">
            <div className="relative flex items-center">
              <Search size={16} className="absolute left-3.5 text-slate-400 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={onSearchChange}
                onKeyDown={onSearchKeyDown}
                placeholder="Search contacts or messages..."
                className="w-full h-10 pl-10 pr-8 text-xs font-medium text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800/50 border border-slate-200 dark:border-slate-700/60 rounded-xl outline-none placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500/30 transition-all"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={onClearSearch}
                  title="Clear search"
                  className="absolute right-2.5 p-0.5 rounded-full text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          {/* Contacts List Header */}
          <div className="px-4 py-2.5 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <span className="flex items-center gap-1.5">
              <Users size={13} className="text-indigo-500 dark:text-indigo-400" />
              Contacts
            </span>
            <span className="text-slate-400 dark:text-slate-500">
              {onlineUsers.length} Online
            </span>
          </div>

          {/* Contacts Scrollable List */}
          <div className="flex-1 overflow-y-auto p-2 space-y-1">
            {users.length === 0 ? (
              <div className="p-8 text-center text-slate-400 dark:text-slate-500 flex flex-col items-center gap-2">
                {isSearchingContacts ? (
                  <>
                    <Loader2 size={22} className="animate-spin text-indigo-500" />
                    <p className="text-xs">Searching contacts...</p>
                  </>
                ) : (
                  <>
                    <MessageSquare size={24} className="opacity-40" />
                    <p className="text-xs">
                      {searchQuery.trim()
                        ? 'No matching contacts found'
                        : 'No chats yet — search a name or @username above to start messaging'}
                    </p>
                  </>
                )}
              </div>
            ) : (
              users.map((contact) => {
                const isSelected = selectedUser?._id === contact._id;
                const isOnline = onlineUsers.includes(contact._id);
                const isPinned = Boolean(contact.isPinned);
                const isMuted = isContactMutedActive(contact);
                const isMenuOpen = openMenuUserId === contact._id;

                return (
                  <div
                    key={contact._id}
                    ref={isMenuOpen ? menuContainerRef : undefined}
                    onClick={() => {
                      if (suppressNextClickRef.current) {
                        suppressNextClickRef.current = false;
                        return;
                      }
                      onSelectUser(contact);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setOpenMenuUserId((prev) => (prev === contact._id ? null : contact._id));
                    }}
                    onTouchStart={() => {
                      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
                      longPressTimerRef.current = setTimeout(() => {
                        suppressNextClickRef.current = true;
                        setOpenMenuUserId(contact._id);
                      }, 380);
                    }}
                    onTouchMove={() => {
                      if (longPressTimerRef.current) {
                        clearTimeout(longPressTimerRef.current);
                        longPressTimerRef.current = null;
                      }
                    }}
                    onTouchEnd={() => {
                      if (longPressTimerRef.current) {
                        clearTimeout(longPressTimerRef.current);
                        longPressTimerRef.current = null;
                      }
                    }}
                    className={`relative group/contact w-full p-3 rounded-2xl flex items-center gap-3 transition-all cursor-pointer select-none text-left
                  ${isSelected
                        ? 'bg-indigo-50 dark:bg-indigo-600/15 border border-indigo-200 dark:border-indigo-500/30 text-indigo-950 dark:text-white shadow-sm dark:shadow-lg dark:shadow-indigo-950/40'
                        : 'hover:bg-slate-100 dark:hover:bg-slate-800/50 border border-transparent text-slate-700 dark:text-slate-300'
                      }
                `}
                  >
                    {/* Avatar with Online Status (Click avatar with photo to open Lightbox) */}
                    <div
                      onClick={(e) => {
                        if (contact.avatar || contact.avatarThumb) {
                          e.stopPropagation();
                          onViewAvatar(contact);
                        }
                      }}
                      title={contact.avatar || contact.avatarThumb ? 'View profile photo' : undefined}
                      className={contact.avatar || contact.avatarThumb ? 'cursor-zoom-in rounded-xl transition-transform hover:scale-105' : ''}
                    >
                      <UserAvatar
                        user={contact}
                        sizeClass="w-11 h-11 text-xs"
                        gradientClass={
                          isSelected
                            ? 'bg-gradient-to-tr from-indigo-500 to-violet-500 text-white shadow-md shadow-indigo-500/25'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700/60'
                        }
                        showStatus
                        isOnline={isOnline}
                        dotBorderClass="border-2 border-white dark:border-slate-900"
                      />
                    </div>

                    {/* Contact Info */}
                    <div className="flex-1 min-w-0">
                      {/* Row 1: Contact Fullname, Pin/Mute Icons & Last Message Timestamp */}
                      <div className="flex items-center justify-between mb-0.5 gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <h3 className={`text-sm truncate ${contact.unreadCount > 0 && !isSelected ? 'font-bold text-slate-950 dark:text-white' : 'font-semibold text-slate-800 dark:text-slate-200'} ${isSelected ? 'text-indigo-950 dark:text-white' : ''}`}>
                            {contact.fullname}
                          </h3>
                          {isMuted && (
                            <BellOff
                              size={12}
                              className="text-slate-400 dark:text-slate-500 shrink-0"
                              title={formatMuteUntilLabel(contact.mutedUntil)}
                            />
                          )}
                        </div>

                        <div className="flex items-center gap-1 shrink-0 ml-1">
                          {isPinned && (
                            <Pin
                              size={11}
                              className="text-indigo-500 dark:text-indigo-400 rotate-45 shrink-0"
                              title="Pinned chat"
                            />
                          )}
                          {contact.lastMessage?.createdAt && (
                            <span className="text-[10px] text-slate-400 dark:text-slate-500">
                              {formatLastMessageTime(contact.lastMessage.createdAt)}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuUserId((prev) => (prev === contact._id ? null : contact._id));
                            }}
                            title="Chat options"
                            className={`p-0.5 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 transition-all cursor-pointer ${isMenuOpen ? 'opacity-100' : 'md:opacity-0 md:group-hover/contact:opacity-100'}`}
                          >
                            <MoreVertical size={13} />
                          </button>
                        </div>
                      </div>

                      {/* Row 2: Last Message Snippet (or @username) & Unread Badge */}
                      <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 gap-2">
                        <div className={`flex-1 min-w-0 truncate flex items-center gap-1 ${contact.unreadCount > 0 && !isSelected ? 'font-semibold text-slate-900 dark:text-slate-100' : ''}`}>
                          {draftsMap[contact._id] && (draftsMap[contact._id].text?.trim() || draftsMap[contact._id].files?.length > 0) ? (
                            <span className="inline-flex items-center gap-1 font-medium truncate">
                              <span className="text-green-500 dark:text-green-500 font-semibold shrink-0">Draft:</span>
                              <span className="text-slate-500 dark:text-slate-400 truncate font-normal">
                                {getDraftSnippet(draftsMap[contact._id])}
                              </span>
                            </span>
                          ) : contact.lastMessage ? (
                            <>
                              {contact.lastMessage.isDeletedForEveryone ? (
                                <span className="inline-flex items-center gap-1 text-slate-400 dark:text-slate-500 italic truncate">
                                  <Ban size={12} className="shrink-0 opacity-70" />
                                  <span className="truncate">This message was deleted</span>
                                </span>
                              ) : (
                                <>
                                  {contact.lastMessage.senderId === currentUser?._id && (
                                    <span className="text-slate-400 dark:text-slate-500 font-normal shrink-0">You: </span>
                                  )}

                                  {/* Media Type Badges */}
                                  {contact.lastMessage.messageType === 'mixed' || (contact.lastMessage.attachments?.some(a => a.mimeType?.startsWith('image/')) && contact.lastMessage.attachments?.some(a => !a.mimeType?.startsWith('image/'))) ? (
                                    <span className="inline-flex items-center gap-1 text-violet-600 dark:text-violet-400 truncate">
                                      <FolderOpen size={13} className="shrink-0" />
                                      <span className="truncate">
                                        {contact.lastMessage.message || `${contact.lastMessage.attachments?.length || 0} Files`}
                                      </span>
                                    </span>
                                  ) : contact.lastMessage.messageType === 'image' || contact.lastMessage.attachments?.some(a => a.mimeType?.startsWith('image/')) ? (
                                    <span className="inline-flex items-center gap-1 text-indigo-600 dark:text-indigo-400 truncate">
                                      <ImageIcon size={13} className="shrink-0" />
                                      <span className="truncate">
                                        {contact.lastMessage.message || (
                                          (contact.lastMessage.attachments?.filter(a => a.mimeType?.startsWith('image/')).length || 1) > 1
                                            ? `${contact.lastMessage.attachments.filter(a => a.mimeType?.startsWith('image/')).length} Photos`
                                            : 'Photo'
                                        )}
                                      </span>
                                    </span>
                                  ) : contact.lastMessage.messageType === 'audio' || contact.lastMessage.attachments?.some(a => a.mimeType?.startsWith('audio/')) ? (
                                    <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400 truncate">
                                      <Mic size={13} className="shrink-0" />
                                      <span className="truncate">Voice note</span>
                                    </span>
                                  ) : contact.lastMessage.messageType === 'document' || contact.lastMessage.attachments?.some(a => !a.mimeType?.startsWith('image/') && !a.mimeType?.startsWith('audio/')) ? (
                                    <span className="inline-flex items-center gap-1 text-slate-700 dark:text-slate-300 truncate">
                                      <FileText size={13} className="shrink-0" />
                                      <span className="truncate">
                                        {contact.lastMessage.message || contact.lastMessage.attachments?.[0]?.fileName || 'Document'}
                                      </span>
                                    </span>
                                  ) : (
                                    <span className="truncate">{contact.lastMessage.message}</span>
                                  )}
                                </>
                              )}
                            </>
                          ) : (
                            <span className="truncate">@{contact.username}</span>
                          )}
                        </div>

                        {/* Unread Message Count Badge (muted slate if chat is muted) */}
                        {contact.unreadCount > 0 && !isSelected && (
                          <span
                            className={`ml-1 px-1.5 py-0.5 min-w-[18px] text-[10px] font-bold text-center text-white rounded-full shrink-0 shadow-sm ${isMuted
                              ? 'bg-slate-400 dark:bg-slate-600'
                              : 'bg-indigo-600 shadow-indigo-600/40'
                              }`}
                          >
                            {contact.unreadCount}
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Pin & Mute Context Menu */}
                    {isMenuOpen && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="absolute right-3 top-11 z-40 w-52 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl py-1.5 animate-in fade-in zoom-in-95 duration-150"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setOpenMenuUserId(null);
                            onTogglePin(contact._id);
                          }}
                          className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 flex items-center gap-2.5 cursor-pointer"
                        >
                          {isPinned ? <PinOff size={14} className="text-indigo-500" /> : <Pin size={14} className="text-indigo-500" />}
                          <span>{isPinned ? 'Unpin chat' : 'Pin chat'}</span>
                        </button>

                        {isMuted ? (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuUserId(null);
                                onUnmuteChat(contact._id);
                              }}
                              className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 flex items-center gap-2.5 cursor-pointer"
                            >
                              <Bell size={14} className="text-emerald-500 shrink-0" />
                              <div className="min-w-0">
                                <p className="truncate">Unmute</p>
                                <p className="text-[10px] text-slate-400 dark:text-slate-500 truncate">
                                  {formatMuteUntilLabel(contact.mutedUntil)}
                                </p>
                              </div>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuUserId(null);
                                onOpenMuteModal(contact);
                              }}
                              className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 flex items-center gap-2.5 cursor-pointer"
                            >
                              <BellOff size={14} className="text-amber-500" />
                              <span>Change mute time...</span>
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuUserId(null);
                                onQuickToggleMute(contact._id);
                              }}
                              className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 flex items-center gap-2.5 cursor-pointer"
                            >
                              <BellOff size={14} className="text-amber-500" />
                              <span>Mute (Always)</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuUserId(null);
                                onOpenMuteModal(contact);
                              }}
                              className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 flex items-center gap-2.5 cursor-pointer"
                            >
                              <BellOff size={14} className="text-indigo-500" />
                              <span>Mute for duration...</span>
                            </button>
                          </>
                        )}
                      </div>
                    )}

                  </div>
                );
              })
            )}

            {!searchQuery.trim() && hasMoreUsers && (
              <div className="pt-1 pb-2 flex justify-center">
                <button
                  type="button"
                  onClick={onLoadMoreUsers}
                  disabled={isLoadingMoreUsers}
                  className="px-3.5 py-1.5 rounded-xl text-xs font-medium text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-500/10 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 border border-indigo-200/70 dark:border-indigo-500/20 transition-colors cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                >
                  {isLoadingMoreUsers ? (
                    <>
                      <Loader2 size={13} className="animate-spin" />
                      <span>Loading chats...</span>
                    </>
                  ) : (
                    <span>Load more chats</span>
                  )}
                </button>
              </div>
            )}

            {/* Feature 16: Global Message Search Results */}
            <GlobalSearchResults
              searchQuery={searchQuery}
              results={globalSearchResults}
              isSearching={isSearchingMessages}
              hasMore={hasMoreMessages}
              isLoadingMore={isLoadingMoreMessages}
              onLoadMore={onLoadMoreMessages}
              currentUserId={currentUser?._id}
              usersMap={usersMap}
              formatTime={formatLastMessageTime}
              onSelectResult={onSelectMessageResult}
            />
          </div>
        </>
      )}
    </aside>
  );
};

export default Sidebar;
