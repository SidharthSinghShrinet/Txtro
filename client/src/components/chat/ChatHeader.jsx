import React, { useState, useRef, useEffect } from 'react';
import { ArrowLeft, MoreVertical, Phone, Search, Video, Pin, PinOff, BellOff, Bell, User, FolderOpen } from 'lucide-react';
import { formatLastSeen } from '../../utils/date';
import { isContactMutedActive, formatMuteUntilLabel } from '../../utils/chatPreferences';
import UserAvatar from '../common/UserAvatar';

const STATUS_TEXT_CLASSES = {
  available: 'text-emerald-500 dark:text-emerald-400',
  away: 'text-amber-500 dark:text-amber-400',
  busy: 'text-rose-500 dark:text-rose-400',
  offline: 'text-slate-500 dark:text-slate-400',
};

const ChatHeader = ({
  selectedUser = null,
  isOnline = false,
  isTyping = false,
  onBack = () => { },
  onOpenContactProfile = () => { },
  onToggleSearch = () => { },
  isSearchOpen = false,
  statusOptions = [],
  onTogglePin = () => { },
  onOpenMuteModal = () => { },
  onUnmuteChat = () => { },
  onOpenSharedMedia = () => { },
}) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuRef = useRef(null);

  useEffect(() => {
    setIsMenuOpen(false);
  }, [selectedUser?._id]);

  useEffect(() => {
    if (!isMenuOpen) return;
    const handleOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        setIsMenuOpen(false);
      }
    };
    document.addEventListener('pointerdown', handleOutside);
    return () => document.removeEventListener('pointerdown', handleOutside);
  }, [isMenuOpen]);

  if (!selectedUser) return null;

  const isPinned = Boolean(selectedUser?.isPinned);
  const isMuted = isContactMutedActive(selectedUser);

  const statusKey = selectedUser?.customStatus || 'available';
  const matchedOption = statusOptions.find((opt) => opt.value === statusKey);
  const onlineLabel =
    statusKey === 'available'
      ? 'Online'
      : `Online • ${matchedOption?.label || statusKey}`;
  const statusTextClass = STATUS_TEXT_CLASSES[statusKey] || STATUS_TEXT_CLASSES.available;

  return (
    <div className="relative z-30 h-16 px-3 sm:px-6 border-b border-slate-200 dark:border-slate-800/80 bg-white/80 dark:bg-slate-900/60 backdrop-blur-md flex items-center justify-between shrink-0 transition-colors duration-200 gap-2 w-full min-w-0 max-w-full">
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
        {/* Back button for mobile */}
        <button
          onClick={onBack}
          type="button"
          className="md:hidden p-1.5 -ml-1 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-white dark:hover:bg-slate-800 transition-colors shrink-0"
        >
          <ArrowLeft size={19} />
        </button>

        {/* Clickable Contact Info Area */}
        <button
          type="button"
          onClick={onOpenContactProfile}
          title="View contact info"
          className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 text-left cursor-pointer group rounded-xl py-1 pr-2 hover:bg-slate-100/60 dark:hover:bg-slate-800/40 transition-colors"
        >
          <UserAvatar
            user={selectedUser}
            sizeClass="w-9 h-9 sm:w-10 sm:h-10 text-xs"
            showStatus
            isOnline={isOnline}
          />

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 min-w-0">
              <h2 className="text-sm font-semibold text-slate-800 dark:text-slate-100 leading-tight truncate group-hover:text-indigo-600 dark:group-hover:text-indigo-400 transition-colors">
                {selectedUser?.fullname}
              </h2>
              {isPinned && (
                <Pin size={12} className="text-indigo-500 dark:text-indigo-400 shrink-0 rotate-45" title="Pinned chat" />
              )}
              {isMuted && (
                <BellOff size={12} className="text-slate-400 dark:text-slate-500 shrink-0" title={formatMuteUntilLabel(selectedUser?.mutedUntil)} />
              )}
            </div>
            {isTyping ? (
              <p className="text-xs text-emerald-500 dark:text-emerald-400 font-medium tracking-wide animate-pulse mt-0.5 truncate">
                Typing...
              </p>
            ) : (
              <div className="flex items-center gap-1.5 mt-0.5 min-w-0">
                {isOnline ? (
                  <p className={`text-xs font-medium truncate ${!matchedOption?.label && statusKey !== 'available' ? 'capitalize ' : ''}${statusTextClass}`}>
                    {onlineLabel}
                  </p>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {formatLastSeen(selectedUser?.lastSeen)}
                  </p>
                )}
              </div>
            )}
          </div>
        </button>
      </div>

      {/* Action Buttons (Pure UI Icons) */}
      <div className="flex items-center gap-0.5 sm:gap-1 text-slate-400 dark:text-slate-400 shrink-0">
        <button
          type="button"
          onClick={onToggleSearch}
          title="Search in conversation (Ctrl+F)"
          className={`p-1.5 sm:p-2 rounded-xl transition-colors cursor-pointer ${isSearchOpen
            ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-500/20 dark:text-indigo-400'
            : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-800/60'
            }`}
        >
          <Search size={17} className="sm:w-[18px] sm:h-[18px]" />
        </button>
        <button
          type="button"
          className="p-1.5 sm:p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
          title="Voice call"
        >
          <Phone size={17} className="sm:w-[18px] sm:h-[18px]" />
        </button>
        <button
          type="button"
          className="p-1.5 sm:p-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
          title="Video call"
        >
          <Video size={17} className="sm:w-[18px] sm:h-[18px]" />
        </button>
        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setIsMenuOpen((prev) => !prev)}
            className={`p-1.5 sm:p-2 rounded-xl transition-colors cursor-pointer ${isMenuOpen
              ? 'bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-100'
              : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-200 dark:hover:bg-slate-800/60'
              }`}
            title="More options"
          >
            <MoreVertical size={17} className="sm:w-[18px] sm:h-[18px]" />
          </button>

          {isMenuOpen && (
            <div className="absolute right-0 top-full mt-2 w-56 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-xl py-1.5 z-50 animate-in fade-in zoom-in-95 duration-150">
              <button
                type="button"
                onClick={() => {
                  setIsMenuOpen(false);
                  onTogglePin(selectedUser._id);
                }}
                className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 flex items-center gap-2.5 transition-colors cursor-pointer"
              >
                {isPinned ? <PinOff size={15} className="text-indigo-500" /> : <Pin size={15} className="text-indigo-500" />}
                <span>{isPinned ? 'Unpin chat' : 'Pin chat'}</span>
              </button>

              {isMuted ? (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setIsMenuOpen(false);
                      onUnmuteChat(selectedUser._id);
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 flex items-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <Bell size={15} className="text-emerald-500 shrink-0" />
                    <div className="min-w-0">
                      <p className="truncate">Unmute notifications</p>
                      <p className="text-[10px] text-slate-400 dark:text-slate-500 truncate">
                        {formatMuteUntilLabel(selectedUser?.mutedUntil)}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setIsMenuOpen(false);
                      onOpenMuteModal(selectedUser);
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 flex items-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <BellOff size={15} className="text-amber-500" />
                    <span>Change mute duration</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setIsMenuOpen(false);
                    onOpenMuteModal(selectedUser);
                  }}
                  className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 flex items-center gap-2.5 transition-colors cursor-pointer"
                >
                  <BellOff size={15} className="text-amber-500" />
                  <span>Mute notifications...</span>
                </button>
              )}

              <div className="my-1 border-t border-slate-100 dark:border-slate-800" />

              <button
                type="button"
                onClick={() => {
                  setIsMenuOpen(false);
                  onOpenSharedMedia();
                }}
                className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 flex items-center gap-2.5 transition-colors cursor-pointer"
              >
                <FolderOpen size={15} className="text-indigo-500" />
                <span>Shared media, docs &amp; links</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsMenuOpen(false);
                  onOpenContactProfile();
                }}
                className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800/70 flex items-center gap-2.5 transition-colors cursor-pointer"
              >
                <User size={15} className="text-slate-400" />
                <span>View contact info</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default ChatHeader;
