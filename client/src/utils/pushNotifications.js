import { getVapidPublicKeyApi, subscribePushApi, unsubscribePushApi } from "../api/api";

const SOUND_STORAGE_KEY = "txtro_sound_enabled";

let sharedAudioCtx = null;
let audioUnlocked = false;

const urlBase64ToUint8Array = (base64String) => {
    const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; i += 1) {
        outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
};

export const isPushSupported = () => {
    return (
        typeof window !== "undefined" &&
        "serviceWorker" in navigator &&
        "PushManager" in window &&
        "Notification" in window
    );
};

export const registerServiceWorker = async () => {
    if (!isPushSupported()) return null;
    await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    return navigator.serviceWorker.ready;
};

export const getCurrentPushSubscription = async () => {
    if (!isPushSupported()) return null;
    const registration = await registerServiceWorker();
    if (!registration) return null;
    return registration.pushManager.getSubscription();
}

export const enablePushNotifications = async () => {
    if (!isPushSupported()) {
        return { ok: false, reason: "unsupported" };
    }

    if (Notification.permission === "denied") {
        return { ok: false, reason: "denied" };
    }

    const permission = await Notification.requestPermission();
    if (permission !== "granted") {
        return { ok: false, reason: "dismissed" };
    }

    const registration = await registerServiceWorker();
    let subscription = await registration.pushManager.getSubscription();

    if (!subscription) {
        const res = await getVapidPublicKeyApi();
        const publicKey = res?.data?.data?.publicKey;
        if (!publicKey) {
            throw new Error("Missing VAPID public key from server");
        }

        subscription = await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlBase64ToUint8Array(publicKey)
        });
    }

    await subscribePushApi(subscription.toJSON(), navigator.userAgent);
    return { ok: true, subscription };
};


export const disablePushNotifications = async () => {
    const subscription = await getCurrentPushSubscription();
    if (!subscription) {
        return { ok: true };
    }

    try {
        await unsubscribePushApi(subscription.endpoint);
    } finally {
        await subscription.unsubscribe();
    }
    return { ok: true };
};

export const syncExistingPushSubscription = async () => {
    if (!isPushSupported() || Notification.permission !== "granted") {
        return false;
    }

    try {
        const subscription = await getCurrentPushSubscription();
        if (!subscription) return false;
        await subscribePushApi(subscription.toJSON(), navigator.userAgent);
        return true;
    } catch (error) {
        console.error("Failed to sync push subscription:", error);
        return false;
    }
}

export const clearChatNotifications = async (contactId) => {
    if (!contactId || !isPushSupported()) return;
    try {
        const registration = await navigator.serviceWorker.getRegistration("/");
        if (!registration?.getNotifications) return;
        const notifications = await registration.getNotifications({
            tag: `chat-${contactId}`,
        });
        notifications.forEach((n) => n.close());
    } catch (error) {
        console.error("Failed to clear chat notifications:", error);
    }
};


// ---------------- Foreground Synthesized Audio Chime ----------------

export const isSoundEnabled = () => {
    if (typeof window === "undefined") return true;
    return localStorage.getItem(SOUND_STORAGE_KEY) !== "false";
};

export const setSoundEnabled = (enabled) => {
    if (typeof window === "undefined") return;
    localStorage.setItem(SOUND_STORAGE_KEY, enabled ? "true" : "false");
};

const getAudioContext = () => {
    if (typeof window === "undefined") return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!sharedAudioCtx) {
        sharedAudioCtx = new AudioCtx();
    }
    return sharedAudioCtx;
};

export const unlockAudioContext = () => {
    if (audioUnlocked) return;
    const ctx = getAudioContext();
    if (!ctx) return;

    if (ctx.state === "suspended") {
        ctx.resume().catch(() => { });
    }
    audioUnlocked = true;
};

export const playIncomingMessageChime = () => {
    if (!isSoundEnabled()) return;
    const ctx = getAudioContext();
    if (!ctx || ctx.state !== "running") return;

    try {
        const now = ctx.currentTime;

        const playNote = (frequency, startOffset, duration) => {
            const osc = ctx.createOscillator();
            const gain = ctx.createGain();
            osc.type = "sine";
            osc.frequency.setValueAtTime(frequency, now + startOffset);

            gain.gain.setValueAtTime(0.001, now + startOffset);
            gain.gain.exponentialRampToValueAtTime(0.08, now + startOffset + 0.015);
            gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);

            osc.connect(gain);
            gain.connect(ctx.destination);

            osc.start(now + startOffset);
            osc.stop(now + startOffset + duration);
        };

        // Soft two-note glass chime (E6 -> B6)
        playNote(1318.5, 0, 0.14);
        playNote(1975.5, 0.085, 0.18);
    } catch (error) {
        console.error("Audio chime skipped:", error);
    }
};