import React, { useState, useMemo, useEffect } from 'react';
import { X, Search, Check, Forward, Loader2, Image as ImageIcon, FileText, Mic, Link2 } from 'lucide-react';
import UserAvatar from '../common/UserAvatar';

const MAX_FORWARD_CONTACTS = 5;

const ForwardMessageModal = ({
  isOpen = false,
  message = null,
  users = [],
  isForwarding = false,
  onClose = () => { },
  onConfirmForward = () => { },
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedIds, setSelectedIds] = useState([]);

  useEffect(() => {
    if (isOpen) {
      setSearchTerm('');
      setSelectedIds([]);
    }
  }, [isOpen, message?._id]);

  const filteredUsers = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u?.fullname?.toLowerCase().includes(q) ||
        u?.username?.toLowerCase().includes(q)
    );
  }, [users, searchTerm]);

  if (!isOpen || !message) return null;

  const toggleContact = (userId) => {
    if (isForwarding) return;
    setSelectedIds((prev) => {
      if (prev.includes(userId)) {
        return prev.filter((id) => id !== userId);
      }
      if (prev.length >= MAX_FORWARD_CONTACTS) {
        return prev;
      }
      return [...prev, userId];
    });
  };

  const renderMessagePreview = () => {
    const attachments = Array.isArray(message.attachments) ? message.attachments : [];
    const firstImage = attachments.find((a) => a.mimeType?.startsWith('image/'));
    const firstAudio = attachments.find((a) => a.mimeType?.startsWith('audio/'));
    const firstDoc = attachments.find(
      (a) => !a.mimeType?.startsWith('image/') && !a.mimeType?.startsWith('audio/')
    );

    return (
      <div className="mx-4 mt-3 p-2.5 rounded-xl bg-slate-100/90 dark:bg-slate-800/60 border border-slate-200/80 dark:border-slate-700/60 flex items-center gap-2.5">
        {firstImage && (
          <img
            src={firstImage.fileUrl}
            alt={firstImage.fileName || 'Photo'}
            className="w-10 h-10 rounded-lg object-cover shrink-0 border border-slate-200 dark:border-slate-700"
          />
        )}
        {!firstImage && firstAudio && (
          <div className="w-9 h-9 rounded-lg bg-emerald-100 dark:bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <Mic size={16} />
          </div>
        )}
        {!firstImage && !firstAudio && firstDoc && (
          <div className="w-9 h-9 rounded-lg bg-indigo-100 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <FileText size={16} />
          </div>
        )}
        {!firstImage && !firstAudio && !firstDoc && message.linkPreview?.url && (
          <div className="w-9 h-9 rounded-lg bg-indigo-100 dark:bg-indigo-500/20 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <Link2 size={16} />
          </div>
        )}

        <div className="min-w-0 flex-1">
          {firstImage && (
            <p className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 flex items-center gap-1">
              <ImageIcon size={11} />
              {attachments.filter((a) => a.mimeType?.startsWith('image/')).length > 1
                ? `${attachments.filter((a) => a.mimeType?.startsWith('image/')).length} Photos`
                : 'Photo'}
            </p>
          )}
          {firstAudio && !firstImage && (
            <p className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
              Voice note
            </p>
          )}
          {firstDoc && !firstImage && !firstAudio && (
            <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-200 truncate">
              {firstDoc.fileName || 'Document'}
            </p>
          )}
          {message.message ? (
            <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
              {message.message}
            </p>
          ) : (
            message.linkPreview?.url && (
              <p className="text-xs text-slate-600 dark:text-slate-300 truncate">
                {message.linkPreview.title || message.linkPreview.url}
              </p>
            )
          )}
        </div>
      </div>
    );
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (selectedIds.length === 0 || isForwarding) return;
    onConfirmForward(selectedIds);
  };

  return (
    <div
      onClick={() => !isForwarding && onClose()}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[85vh] animate-in zoom-in-95 duration-150"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200/80 dark:border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Forward size={18} />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                Forward message
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Select up to {MAX_FORWARD_CONTACTS} contacts ({selectedIds.length}/{MAX_FORWARD_CONTACTS})
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => !isForwarding && onClose()}
            disabled={isForwarding}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
          >
            <X size={16} />
          </button>
        </div>

        {/* Message Preview Strip */}
        {renderMessagePreview()}

        {/* Search Input */}
        <div className="px-4 pt-3 pb-2 shrink-0">
          <div className="relative flex items-center">
            <Search size={15} className="absolute left-3 text-slate-400 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search contacts..."
              className="w-full h-9 pl-9 pr-8 text-xs font-medium text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/70 rounded-xl outline-none focus:border-indigo-500"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                className="absolute right-2.5 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 cursor-pointer"
              >
                <X size={13} />
              </button>
            )}
          </div>
        </div>

        {/* Contact Multi-Select List */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto px-3 py-1 space-y-1">
            {filteredUsers.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-400 dark:text-slate-500">
                No contacts found
              </p>
            ) : (
              filteredUsers.map((contact) => {
                const isChecked = selectedIds.includes(contact._id);
                const isLimitReached = !isChecked && selectedIds.length >= MAX_FORWARD_CONTACTS;

                return (
                  <button
                    key={contact._id}
                    type="button"
                    onClick={() => toggleContact(contact._id)}
                    disabled={isLimitReached || isForwarding}
                    className={`w-full p-2.5 rounded-xl flex items-center gap-3 transition-all text-left cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${isChecked
                      ? 'bg-indigo-50 dark:bg-indigo-500/15 border border-indigo-200 dark:border-indigo-500/40'
                      : 'hover:bg-slate-100 dark:hover:bg-slate-800/60 border border-transparent'
                      }`}
                  >
                    <UserAvatar
                      user={contact}
                      sizeClass="w-9 h-9 text-xs"
                      gradientClass="bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300"
                    />

                    <div className="flex-1 min-w-0">
                      <p className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {contact.fullname}
                      </p>
                      <p className="text-[11px] text-slate-400 dark:text-slate-500 truncate">
                        @{contact.username}
                      </p>
                    </div>

                    <div
                      className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 transition-colors ${isChecked
                        ? 'bg-indigo-600 border-indigo-600 text-white'
                        : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800'
                        }`}
                    >
                      {isChecked && <Check size={13} strokeWidth={3} />}
                    </div>
                  </button>
                );
              })
            )}
          </div>

          {/* Footer */}
          <div className="p-4 border-t border-slate-200/80 dark:border-slate-800 flex items-center justify-end gap-2 shrink-0">
            <button
              type="button"
              onClick={onClose}
              disabled={isForwarding}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={selectedIds.length === 0 || isForwarding}
              className="px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white shadow-sm shadow-indigo-600/30 transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
            >
              {isForwarding ? (
                <>
                  <Loader2 size={14} className="animate-spin" />
                  <span>Forwarding...</span>
                </>
              ) : (
                <>
                  <Forward size={14} />
                  <span>
                    Forward{selectedIds.length > 0 ? ` (${selectedIds.length})` : ''}
                  </span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};

export default ForwardMessageModal;
