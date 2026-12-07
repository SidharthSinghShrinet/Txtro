import React, { useMemo } from 'react';
import {
  X,
  Image as ImageIcon,
  Mic,
  FileText,
  Link2,
  Download,
  ArrowUpRight,
  Loader2,
  ExternalLink,
  FolderOpen,
} from 'lucide-react';
import VoiceNotePlayer from './VoiceNotePlayer';
import { useSharedMedia } from '../../hooks/useSharedMedia';

const TABS = [
  { id: 'media', label: 'Media', icon: ImageIcon },
  { id: 'audio', label: 'Audio', icon: Mic },
  { id: 'docs', label: 'Docs', icon: FileText },
  { id: 'links', label: 'Links', icon: Link2 },
];

const formatDateShort = (timestamp) => {
  if (!timestamp) return '';
  try {
    return new Date(timestamp).toLocaleDateString([], {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return '';
  }
};

const formatFileSize = (bytes) => {
  if (!bytes) return '';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
};

const extractFirstUrl = (msg) => {
  if (msg?.linkPreview?.url) return msg.linkPreview.url;
  if (typeof msg?.message === 'string') {
    const match = msg.message.match(/https?:\/\/[^\s]+/i);
    if (match) return match[0];
  }
  return null;
};

const SharedMediaDrawer = ({
  isOpen = false,
  onClose = () => { },
  contact = null,
  currentUserId = null,
  onOpenLightbox = () => { },
  onJumpToMessage = () => { },
}) => {
  const {
    activeTab,
    setActiveTab,
    items,
    hasMore,
    isLoading,
    isLoadingMore,
    loadMore,
  } = useSharedMedia(contact?._id, isOpen);

  // Flatten all image attachments for the 3-column photo grid + YARL Lightbox album
  const flatImages = useMemo(() => {
    if (activeTab !== 'media') return [];
    const list = [];
    for (const msg of items) {
      const atts = Array.isArray(msg.attachments) ? msg.attachments : [];
      atts.forEach((att, idx) => {
        if (att?.fileUrl && att?.mimeType?.startsWith('image/')) {
          list.push({
            ...att,
            _key: `${msg._id}-${idx}`,
            messageId: msg._id,
            createdAt: msg.createdAt,
          });
        }
      });
    }
    return list;
  }, [items, activeTab]);

  if (!isOpen || !contact) return null;

  const handleJump = (messageId) => {
    onJumpToMessage(messageId);
    // Close drawer automatically on mobile viewports so the jumped message is visible
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      onClose();
    }
  };

  return (
    <div
      className="fixed inset-0 md:static md:inset-auto z-40 w-full md:w-80 lg:w-96 h-full bg-white dark:bg-slate-900 border-l border-slate-200 dark:border-slate-800 flex flex-col shrink-0 shadow-2xl md:shadow-none animate-in slide-in-from-right duration-200"
    >
      {/* Header */}
      <div className="h-16 px-4 border-b border-slate-200 dark:border-slate-800/80 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <FolderOpen size={16} />
          </div>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-slate-800 dark:text-slate-100 truncate">
              Shared Media
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
              {contact.fullname}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          title="Close drawer"
          className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <X size={18} />
        </button>
      </div>

      {/* 4 Tabs: Media | Audio | Docs | Links */}
      <div className="px-3 py-2.5 border-b border-slate-200/70 dark:border-slate-800/70 grid grid-cols-4 gap-1 shrink-0">
        {TABS.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`py-1.5 px-2 rounded-xl text-[11px] font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer ${isActive
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/70'
                }`}
            >
              <Icon size={12} className="shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Content Area */}
      <div className="flex-1 overflow-y-auto p-3">
        {isLoading && items.length === 0 ? (
          <div className="py-16 flex flex-col items-center justify-center gap-2 text-slate-400 dark:text-slate-500">
            <Loader2 size={22} className="animate-spin text-indigo-500" />
            <span className="text-xs">Loading shared {activeTab}...</span>
          </div>
        ) : items.length === 0 || (activeTab === 'media' && flatImages.length === 0) ? (
          <div className="py-16 px-4 text-center flex flex-col items-center justify-center gap-2 text-slate-400 dark:text-slate-500">
            <FolderOpen size={28} className="opacity-40" />
            <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
              No shared {activeTab} yet
            </p>
            <p className="text-[11px] max-w-[220px] leading-relaxed">
              {activeTab === 'media' && 'Photos you share with this contact will appear here.'}
              {activeTab === 'audio' && 'Voice notes and audio files in this chat will appear here.'}
              {activeTab === 'docs' && 'PDFs, documents, and archives shared here will appear here.'}
              {activeTab === 'links' && 'Links and URLs shared in this conversation will appear here.'}
            </p>
          </div>
        ) : (
          <>
            {/* TAB 1: 3-Column Photo Grid */}
            {activeTab === 'media' && (
              <div className="grid grid-cols-3 gap-1.5">
                {flatImages.map((img, idx) => (
                  <div
                    key={img._key}
                    onClick={() => onOpenLightbox(flatImages, idx)}
                    className="relative group aspect-square rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-800 border border-slate-200/70 dark:border-slate-700/50 cursor-pointer"
                  >
                    <img
                      src={img.fileUrl}
                      alt={img.fileName || 'Shared photo'}
                      loading="lazy"
                      className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-105"
                    />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleJump(img.messageId);
                      }}
                      title="Jump to message"
                      className="absolute top-1.5 right-1.5 p-1 rounded-lg bg-black/55 hover:bg-black/75 text-white opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                    >
                      <ArrowUpRight size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* TAB 2: Audio / Voice Notes */}
            {activeTab === 'audio' && (
              <div className="space-y-2.5">
                {items.map((msg) => {
                  const audio = (msg.attachments || []).find((a) => a.mimeType?.startsWith('audio/'));
                  if (!audio) return null;
                  const isOutgoing = msg.senderId?.toString() === currentUserId?.toString();

                  return (
                    <div
                      key={msg._id}
                      className="p-2.5 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-semibold text-slate-700 dark:text-slate-200 truncate">
                          {isOutgoing ? 'You' : contact.fullname}
                        </span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <span>{formatDateShort(msg.createdAt)}</span>
                          <button
                            type="button"
                            onClick={() => handleJump(msg._id)}
                            title="Jump to message"
                            className="p-1 rounded-lg text-slate-400 hover:text-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 transition-colors cursor-pointer"
                          >
                            <ArrowUpRight size={13} />
                          </button>
                        </div>
                      </div>

                      <VoiceNotePlayer
                        fileUrl={audio.fileUrl}
                        fileName={audio.fileName}
                        duration={audio.duration || 0}
                        waveform={audio.waveform || []}
                        isOutgoing={false}
                      />
                    </div>
                  );
                })}
              </div>
            )}

            {/* TAB 3: Docs */}
            {activeTab === 'docs' && (
              <div className="space-y-2">
                {items.map((msg) => {
                  const docs = (msg.attachments || []).filter(
                    (a) => !a.mimeType?.startsWith('image/') && !a.mimeType?.startsWith('audio/')
                  );
                  const isOutgoing = msg.senderId?.toString() === currentUserId?.toString();

                  return docs.map((doc, idx) => (
                    <div
                      key={`${msg._id}-${idx}`}
                      className="p-3 rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 flex items-center gap-3"
                    >
                      <div className="w-10 h-10 rounded-xl bg-indigo-50 dark:bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
                        <FileText size={18} />
                      </div>

                      <div className="flex-1 min-w-0">
                        <p
                          className="text-xs font-semibold text-slate-800 dark:text-slate-100 truncate"
                          title={doc.fileName || 'Document'}
                        >
                          {doc.fileName || 'Document'}
                        </p>
                        <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                          {isOutgoing ? 'You' : contact.fullname}
                          {doc.fileSize ? ` • ${formatFileSize(doc.fileSize)}` : ''}
                          {` • ${formatDateShort(msg.createdAt)}`}
                        </p>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleJump(msg._id)}
                          title="Jump to message"
                          className="p-1.5 rounded-lg text-slate-400 hover:text-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 transition-colors cursor-pointer"
                        >
                          <ArrowUpRight size={14} />
                        </button>
                        <a
                          href={doc.fileUrl}
                          download={doc.fileName || 'document'}
                          target="_blank"
                          rel="noopener noreferrer"
                          title="Download file"
                          className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-300 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-700 transition-colors"
                        >
                          <Download size={14} />
                        </a>
                      </div>
                    </div>
                  ));
                })}
              </div>
            )}

            {/* TAB 4: Links */}
            {activeTab === 'links' && (
              <div className="space-y-2.5">
                {items.map((msg) => {
                  const targetUrl = extractFirstUrl(msg);
                  if (!targetUrl) return null;
                  const preview = msg.linkPreview;

                  return (
                    <div
                      key={msg._id}
                      className="rounded-2xl bg-slate-50 dark:bg-slate-800/50 border border-slate-200/80 dark:border-slate-700/60 overflow-hidden"
                    >
                      {preview?.image && (
                        <a
                          href={targetUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block w-full h-28 bg-slate-200 dark:bg-slate-800 overflow-hidden"
                        >
                          <img
                            src={preview.image}
                            alt={preview.title || 'Link preview'}
                            loading="lazy"
                            onError={(e) => {
                              e.currentTarget.parentElement.style.display = 'none';
                            }}
                            className="w-full h-full object-cover"
                          />
                        </a>
                      )}

                      <div className="p-3 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <a
                            href={targetUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline line-clamp-2 break-all flex-1"
                          >
                            {preview?.title || targetUrl}
                          </a>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleJump(msg._id)}
                              title="Jump to message"
                              className="p-1 rounded-lg text-slate-400 hover:text-indigo-500 hover:bg-indigo-50 dark:hover:bg-indigo-500/15 transition-colors cursor-pointer"
                            >
                              <ArrowUpRight size={13} />
                            </button>
                            <a
                              href={targetUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              title="Open link"
                              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                            >
                              <ExternalLink size={13} />
                            </a>
                          </div>
                        </div>

                        {preview?.description && (
                          <p className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                            {preview.description}
                          </p>
                        )}

                        <p className="text-[10px] text-slate-400 dark:text-slate-500 truncate">
                          {targetUrl} • {formatDateShort(msg.createdAt)}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Cursor Pagination: Load older */}
            {hasMore && (
              <div className="pt-4 pb-2 flex justify-center">
                <button
                  type="button"
                  onClick={loadMore}
                  disabled={isLoadingMore}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-indigo-600 dark:text-indigo-400 bg-indigo-50/80 dark:bg-indigo-500/10 hover:bg-indigo-100 dark:hover:bg-indigo-500/20 border border-indigo-200/70 dark:border-indigo-500/20 flex items-center gap-2 transition-colors cursor-pointer disabled:opacity-60"
                >
                  {isLoadingMore && <Loader2 size={13} className="animate-spin" />}
                  {isLoadingMore ? 'Loading...' : 'Load older'}
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

export default SharedMediaDrawer;
