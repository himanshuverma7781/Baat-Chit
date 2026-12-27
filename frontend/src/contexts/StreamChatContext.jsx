import { createContext, useContext, useEffect, useState } from "react";
import { StreamChat } from "stream-chat";
import { useQuery } from "@tanstack/react-query";
import { getStreamToken } from "../lib/api";
import useAuthUser from "../hooks/useAuthUser";

const ChatStatusContext = createContext(null);
export const useChatConnectionStatus = () => useContext(ChatStatusContext);

const StreamChatContext = createContext(null);

const STREAM_API_KEY = import.meta.env.VITE_STREAM_API_KEY || "nk8t8zxtr6qf";

export const StreamChatProvider = ({ children }) => {
    const [connection, setConnection] = useState(null);
    const { authUser } = useAuthUser();
    const userId = authUser?._id;

    const { data, error: tokenError, isError, isSuccess } = useQuery({
        queryKey: ["streamToken", userId],
        queryFn: getStreamToken,
        enabled: !!userId,
        retry: 1,
    });
    const token = data?.token;

    useEffect(() => {
        if (!token || !userId) return;
        let active = true;
        const initClient = async () => {
            try {
                const client = StreamChat.getInstance(STREAM_API_KEY, {
                    enableWSFallback: true,
                });
                if (client.userID && client.userID !== userId) {
                    await client.disconnectUser();
                }
                if (!active) return;
                // Stream sets userID before its initial connection completes.
                if (client.userID === userId && client.setUserPromise) {
                    await client.setUserPromise;
                } else {
                    // Stream puts these fields in the connection URL. Profiles are synced by the backend.
                    await client.connectUser({ id: userId }, token);
                }
                if (active) setConnection({ userId, client });
            } catch (error) {
                if (!active) return;
                console.error("Stream chat connection failed", error?.code || "unavailable");
                const code = error?.code;
                setConnection({ userId, error: code
                    ? `Stream Chat rejected the connection (code ${code}).`
                    : "Could not establish a connection to Stream Chat." });
            }
        };
        initClient();
        return () => { active = false; };
    }, [userId, token]);

    const current = connection?.userId === userId ? connection : null;
    const client = current?.client ?? null;
    const error = !client && (isError || (isSuccess && !token))
        ? (tokenError?.response?.status === 401
            ? "Your sign-in session has expired. Sign in again to open chat."
            : "Baat-Chit could not issue a chat token.")
        : current?.error;

    return (
        <StreamChatContext.Provider value={client}>
            <ChatStatusContext.Provider value={{ error, step: token ? "Connecting to Stream Chat" : "Requesting a chat token" }}>
                {children}
            </ChatStatusContext.Provider>
        </StreamChatContext.Provider>
    );
};

export const useStreamChatClient = () => {
    return useContext(StreamChatContext);
};
