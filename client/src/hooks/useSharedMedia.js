import { useState, useEffect, useCallback, useRef } from 'react';
import { getSharedMediaApi } from '../api/api';

const SHARED_PAGE_LIMIT = 20;

/**
 * Manages Shared Media, Audio, Docs & Links Drawer state and 2-field cursor pagination.
 */
export function useSharedMedia(contactId, isOpen) {
    const [activeTab, setActiveTab] = useState('media');
    const [items, setItems] = useState([]);
    const [hasMore, setHasMore] = useState(false);
    const [nextCursor, setNextCursor] = useState(null);
    const [isLoading, setIsLoading] = useState(false);
    const [isLoadingMore, setIsLoadingMore] = useState(false);

    const abortControllerRef = useRef(null);

    const fetchPage = useCallback(async (targetId, tab, cursor = null, append = false) => {
        if (!targetId) return;

        if (!append && abortControllerRef.current) {
            abortControllerRef.current.abort();
        }

        const controller = new AbortController();
        if (!append) {
            abortControllerRef.current = controller;
            setIsLoading(true);
        } else {
            setIsLoadingMore(true);
        }

        try {
            const response = await getSharedMediaApi(
                targetId,
                tab,
                {
                    before: cursor?.before,
                    beforeId: cursor?.beforeId,
                    limit: SHARED_PAGE_LIMIT,
                },
                controller.signal
            );

            if (response?.status === 200) {
                const payload = response?.data?.data || {};
                const incoming = Array.isArray(payload.results) ? payload.results : [];

                setItems((prev) => {
                    if (!append) return incoming;
                    const existingIds = new Set(prev.map((m) => m._id));
                    const uniqueIncoming = incoming.filter((m) => !existingIds.has(m._id));
                    return [...prev, ...uniqueIncoming];
                });
                setHasMore(Boolean(payload.hasMore));
                setNextCursor(payload.nextCursor || null);
            }
        } catch (err) {
            if (err?.name === 'CanceledError' || err?.name === 'AbortError') return;
            console.error('Failed to fetch shared media:', err);
        } finally {
            if (!append) {
                setIsLoading(false);
            } else {
                setIsLoadingMore(false);
            }
        }
    }, []);

    useEffect(() => {
        if (!isOpen || !contactId) {
            if (abortControllerRef.current) {
                abortControllerRef.current.abort();
            }
            return;
        }

        fetchPage(contactId, activeTab, null, false);

        return () => {
            if (abortControllerRef.current) {
                abortControllerRef.current.abort();
            }
        };
    }, [isOpen, contactId, activeTab, fetchPage]);

    const loadMore = useCallback(() => {
        if (!contactId || !hasMore || isLoadingMore || !nextCursor) return;
        fetchPage(contactId, activeTab, nextCursor, true);
    }, [contactId, hasMore, isLoadingMore, nextCursor, activeTab, fetchPage]);

    return {
        activeTab,
        setActiveTab,
        items,
        hasMore,
        isLoading,
        isLoadingMore,
        loadMore,
    };
}
