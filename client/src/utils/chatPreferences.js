let serverClockOffsetMs = 0;

export const syncServerClock = (serverDateHeader) => {
  if (!serverDateHeader) return;
  const serverMs = new Date(serverDateHeader).getTime();
  if (!Number.isNaN(serverMs)) {
    serverClockOffsetMs = serverMs - Date.now();
  }
};

export const getTrueNowMs = () => Date.now() + serverClockOffsetMs;

export const isContactMutedActive = (contact) => {
  if (!contact?.isMuted) return false;
  if (contact.mutedUntil === null || contact.mutedUntil === undefined) return true;
  const expiry = new Date(contact.mutedUntil);
  return !Number.isNaN(expiry.getTime()) && expiry.getTime() > getTrueNowMs();
};

export const formatMuteUntilLabel = (mutedUntil) => {
  if (!mutedUntil) return 'Muted Always';
  const date = new Date(mutedUntil);
  if (Number.isNaN(date.getTime())) return 'Muted';

  const now = new Date();
  const isToday = date.toDateString() === now.toDateString();
  const timeStr = date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  if (isToday) {
    return `Muted until ${timeStr}`;
  }
  const dateStr = date.toLocaleDateString([], { month: 'short', day: 'numeric' });
  return `Muted until ${dateStr}, ${timeStr}`;
};

export const sortContactsByPinAndActivity = (contacts = []) => {
  return [...contacts].sort((a, b) => {
    const aPinned = Boolean(a?.isPinned);
    const bPinned = Boolean(b?.isPinned);
    if (aPinned !== bPinned) {
      return aPinned ? -1 : 1;
    }
    const timeA = a?.lastMessage?.createdAt ? new Date(a.lastMessage.createdAt).getTime() : 0;
    const timeB = b?.lastMessage?.createdAt ? new Date(b.lastMessage.createdAt).getTime() : 0;
    return timeB - timeA;
  });
};
