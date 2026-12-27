import { createContext, useContext, useEffect, useState } from "react";
import { StreamChat } from "stream-chat";
import { useQuery } from "@tanstack/react-query";
import { getStreamToken } from "../lib/api";
import useAuthUser from "../hooks/useAuthUser";

const ChatErrorContext = createContext(null);
export const useChatConnectionError = () => useContext(ChatErrorContext);

const StreamChatContext = createContext(null);

const STREAM_API_KEY = import.meta.env.VITE_STREAM_API_KEY || "nk8t8zxtr6qf";

export const StreamChatProvider = ({ children }) => {
    const [connection, setConnection] = useState(null);
    const { authUser } = useAuthUser();
    const userId = authUser?._id;
    const name = authUser?.fullName;
    const image = authUser?.profilePic;

    const { data, isError, isSuccess } = useQuery({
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
                    await client.connectUser({ id: userId, name, image }, token);
                }
                if (active) setConnection({ userId, client });
            } catch (error) {
                if (!active) return;
                console.error("Stream chat connection failed", error?.code || "unavailable");
                setConnection({ userId, error: "Could not connect to Stream Chat." });
            }
        };
        initClient();
        return () => { active = false; };
    }, [userId, name, image, token]);

    const current = connection?.userId === userId ? connection : null;
    const client = current?.client ?? null;
    const error = !client && (isError || (isSuccess && !token))
        ? "Could not get a chat token from Baat-Chit."
        : current?.error;

    return (
        <StreamChatContext.Provider value={client}>
            <ChatErrorContext.Provider value={error}>
                {children}
            </ChatErrorContext.Provider>
        </StreamChatContext.Provider>
    );
};

export const useStreamChatClient = () => {
    return useContext(StreamChatContext);
};
