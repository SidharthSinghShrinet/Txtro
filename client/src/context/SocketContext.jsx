import { createContext, useContext, useEffect, useState } from "react";
import { io } from "socket.io-client";
import { useAuth } from "./AuthContext";

export const SocketContext = createContext(null);

export const useSocket = () => {
    const context = useContext(SocketContext);
    if (!context) {
        throw new Error("useSocket must be used within a SocketProvider");
    }
    return context;
}

const SOCKET_URL = import.meta.env.VITE_BACKEND_URL.replace("/api/v1", "");

export const SocketProvider = ({ children }) => {
    const [socket, setSocket] = useState(null);
    const [onlineUsers, setOnlineUsers] = useState([]);
    const { user } = useAuth();
    useEffect(() => {
        if (user) {
            const token = localStorage.getItem("token");
            const newSocket = io(SOCKET_URL, {
                withCredentials: true,
                auth: {
                    token
                },
                query: {
                    userId: user?._id,
                    token
                }
            })
            setSocket(newSocket);

            newSocket.on("getOnlineUsers", (users) => {
                setOnlineUsers(users || []);
            });

            // Task 2 (Scoped Presence): Keep onlineUsers synced incrementally via targeted presence rooms
            const handleUserStatusUpdate = ({ userId: targetId, isOnline }) => {
                if (!targetId) return;
                setOnlineUsers((prev) => {
                    if (isOnline) {
                        return prev.includes(targetId) ? prev : [...prev, targetId];
                    }
                    return prev.filter((id) => id !== targetId);
                });
            };
            newSocket.on("userStatusUpdate", handleUserStatusUpdate);

            // Feature 21: Track whether user is actively focused on Txtro to suppress lock-screen pushes
            const sendVisibility = () => {
                if (!newSocket.connected) return;
                const isFocused = document.visibilityState === "visible" && document.hasFocus();
                newSocket.emit("client:visibility", { isFocused });
            };

            newSocket.on("connect", sendVisibility);
            document.addEventListener("visibilitychange", sendVisibility);
            window.addEventListener("focus", sendVisibility);
            window.addEventListener("blur", sendVisibility);

            return () => {
                document.removeEventListener("visibilitychange", sendVisibility);
                window.removeEventListener("focus", sendVisibility);
                window.removeEventListener("blur", sendVisibility);
                newSocket.off("connect", sendVisibility);
                newSocket.off("getOnlineUsers");
                newSocket.off("userStatusUpdate", handleUserStatusUpdate);
                newSocket.close();
                setSocket(null);
            }
        }
        else {
            setOnlineUsers([]);
            if (socket) {
                socket.close();
                setSocket(null);
            }
        }
    }, [user]);
    return (
        <SocketContext.Provider value={{ socket, onlineUsers, setSocket, setOnlineUsers }}>
            {children}
        </SocketContext.Provider>
    )
}