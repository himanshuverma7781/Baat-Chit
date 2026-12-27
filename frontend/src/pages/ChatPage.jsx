import { useEffect, useState } from "react";
import { useParams } from "react-router";
import useAuthUser from "../hooks/useAuthUser";
import { useQuery, useMutation } from "@tanstack/react-query";
import { getGroupById, blockUser, unblockUser, checkIfBlocked } from "../lib/api";
import { axiosInstance } from "../lib/axios";
import { useStreamChatClient, useChatConnectionStatus } from "../contexts/StreamChatContext";

import {
  Channel,
  ChannelHeader,
  Chat,
  MessageInput,
  MessageList,
  Thread,
  Window,
} from "stream-chat-react";
import toast from "react-hot-toast";
import { Ban, ShieldOff, Shield } from "lucide-react";

import ChatLoader from "../components/ChatLoader";
import CallButton from "../components/CallButton";
import AIChatHelper from "../components/AIChatHelper";

const ChatPage = () => {
  const { id: targetUserId } = useParams();
  const isGroup = targetUserId.startsWith("group-");
  const groupId = isGroup ? targetUserId.replace("group-", "") : null;

  const [opened, setOpened] = useState(null);

  const { authUser } = useAuthUser();
  const chatClient = useStreamChatClient(); // Use shared client from context
  const { error: connectionError, step } = useChatConnectionStatus();
  const userId = authUser?._id;
  const current = opened?.client === chatClient && opened?.target === targetUserId ? opened : null;
  const channel = current?.channel;
  const progress = chatClient ? "Opening the conversation in Stream Chat" : step;
  const [delayed, setDelayed] = useState(false);
  const waiting = !channel;

  useEffect(() => {
    setDelayed(false);
    if (!waiting) return;
    const timer = window.setTimeout(() => setDelayed(true), 25000);
    return () => window.clearTimeout(timer);
  }, [waiting, targetUserId, progress]);

  // Poll for block status to handle bi-directional blocking in real-time
  const { data: blockStatus, refetch: refetchBlockStatus } = useQuery({
    queryKey: ["blockStatus", targetUserId],
    queryFn: () => checkIfBlocked(targetUserId),
    enabled: !!authUser && !!targetUserId && !isGroup,
    refetchInterval: 3000, // Check every 3 seconds
  });

  // Poll for group data to handle admin-only toggle in real-time
  const { data: groupData } = useQuery({
    queryKey: ["group", groupId],
    queryFn: () => getGroupById(groupId),
    enabled: !!authUser && isGroup && !!groupId,
    refetchInterval: 3000, // Check every 3 seconds
  });

  const blockUserMutation = useMutation({
    mutationFn: blockUser,
    onSuccess: () => {
      toast.success("User blocked successfully");
      refetchBlockStatus();
    },
    onError: (error) => {
      toast.error(error.response?.data?.message || "Failed to block user");
    },
  });

  const unblockUserMutation = useMutation({
    mutationFn: unblockUser,
    onSuccess: () => {
      toast.success("User unblocked successfully");
      refetchBlockStatus();
    },
    onError: (error) => {
      toast.error(error.response?.data?.message || "Failed to unblock user");
    },
  });

  // Derived state from queries
  const isBlocked = blockStatus?.isBlocked || false;
  const isBlockedByTarget = blockStatus?.isBlockedByTarget || false;

  const isAdminOnly = groupData?.adminOnlyMessaging || false;
  // Check if current user is admin (handle both populated object and direct ID)
  const groupAdminId = groupData?.admin?._id || groupData?.admin;
  const amIAdmin = !!groupAdminId && String(groupAdminId) === String(authUser?._id);

  console.log("Chat State Debug:", {
    isBlocked,
    isBlockedByTarget,
    isAdminOnly,
    amIAdmin,
    groupAdminId,
    myId: authUser?._id
  });


  useEffect(() => {
    if (!chatClient || !userId) return;
    let active = true;
    let watched;
    const initChat = async () => {
      try {
        let nextChannel;
        if (isGroup) {
          const group = await getGroupById(groupId);
          if (!active) return;
          const existing = await chatClient.queryChannels(
            { type: "messaging", id: targetUserId }, {}, { watch: false, state: false, limit: 1 }
          );
          if (!active) return;
          const isAdmin = String(group.admin?._id ?? group.admin) === userId;
          const payload = existing.length && !isAdmin ? {} : {
            name: group.name,
            members: group.members.map(member => String(member._id ?? member)),
          };
          nextChannel = chatClient.channel("messaging", targetUserId, payload);
        } else {
          const { data } = await axiosInstance.post(`/chat/direct/${targetUserId}`);
          if (!active) return;
          nextChannel = chatClient.channel("messaging", data.channelId);
        }
        await nextChannel.watch();
        if (active) {
          watched = nextChannel;
          setOpened({ client: chatClient, target: targetUserId, channel: nextChannel });
        }
      } catch (error) {
        if (!active) return;
        const status = error.response?.status ?? error.status;
        const message = status === 403 ? "You do not have access to this conversation."
          : status === 404 ? "This conversation could not be found."
          : `Could not open this conversation${error.code ? ` (code ${error.code})` : ""}.`;
        setOpened({ client: chatClient, target: targetUserId, error: error.response?.data?.message || message });
      }
    };
    initChat();
    return () => {
      active = false;
      watched?.stopWatching().catch(() => {});
    };
  }, [chatClient, userId, targetUserId, isGroup, groupId]);

  // Handle AI message interception using event listener
  useEffect(() => {
    if (!channel) return;

    const handleNewMessage = async (event) => {
      const message = event.message;
      const text = message.text || "";

      // Check if it's from current user and starts with @ai
      if (message.user.id === authUser._id && text.trim().toLowerCase().startsWith("@ai")) {
        // Extract the actual question (remove @ai prefix)
        const question = text.slice(3).trim();

        if (!question) {
          toast.error("Please ask a question after @ai");
          return;
        }

        try {
          // Send to AI endpoint
          const response = await axiosInstance.post("/chat/ai-message", {
            message: question,
            channelId: channel.id,
          });

          // Send AI response to the channel
          await channel.sendMessage({
            text: `🤖 AI Assistant: ${response.data.reply}`,
            ai_response: true,
          });

        } catch (error) {
          console.error("AI message error:", error);
          toast.error(error.response?.data?.message || "Failed to get AI response");
        }
      }
    };

    channel.on("message.new", handleNewMessage);

    return () => {
      channel.off("message.new", handleNewMessage);
    };
  }, [channel, authUser]);

  const handleBlockToggle = () => {
    if (isBlocked) {
      if (confirm("Are you sure you want to unblock this user?")) {
        unblockUserMutation.mutate(targetUserId);
      }
    } else {
      if (confirm("Are you sure you want to block this user? They won't be able to send you messages.")) {
        blockUserMutation.mutate(targetUserId);
      }
    }
  };

  const handleVideoCall = () => {
    if (channel) {
      const callUrl = `${window.location.origin}/call/${channel.id}`;

      channel.sendMessage({
        text: `I've started a video call. Join me here: ${callUrl}`,
      });

      toast.success("Video call link sent successfully!");
    }
  };

  if (waiting) {
    const message = connectionError
      || current?.error
      || (delayed && `${progress} is taking longer than expected.`);
    if (!message) return <ChatLoader message={`${progress}...`} />;
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 p-6">
        <p role="alert">{message}</p>
        <button type="button" className="btn btn-primary" onClick={() => window.location.reload()}>
          Retry chat
        </button>
      </div>
    );
  }

  return (
    <div className="h-[93vh]">
      <Chat client={chatClient}>
        <Channel channel={channel}>
          <div className="w-full relative">
            {/* Call Button - Only show if messaging is allowed */}
            {(!isBlocked && !isBlockedByTarget) && !(isGroup && isAdminOnly && !amIAdmin) && (
              <CallButton handleVideoCall={handleVideoCall} />
            )}

            {/* Block/Unblock button - only for direct messages */}
            {!isGroup && (
              <button
                onClick={handleBlockToggle}
                className={`absolute top-4 right-20 z-10 btn btn-sm ${isBlocked ? "btn-warning" : "btn-ghost"
                  } gap-1`}
                title={isBlocked ? "Unblock user" : "Block user"}
              >
                {isBlocked ? (
                  <>
                    <ShieldOff className="size-4" />
                    Unblock
                  </>
                ) : (
                  <>
                    <Ban className="size-4" />
                    Block
                  </>
                )}
              </button>
            )}

            <Window>
              <ChannelHeader />
              <AIChatHelper />

              {/* Show message if user is blocked */}
              {isBlocked && !isGroup && (
                <div className="alert alert-warning m-4">
                  <Ban className="size-5" />
                  <span>You have blocked this user. Unblock to send messages.</span>
                </div>
              )}

              {/* Show message if blocked by target */}
              {isBlockedByTarget && !isGroup && (
                <div className="alert alert-error m-4">
                  <Ban className="size-5" />
                  <span>You have been blocked by this user. You cannot send messages.</span>
                </div>
              )}

              {/* Show message if admin-only mode and not admin */}
              {isGroup && isAdminOnly && !amIAdmin && (
                <div className="alert alert-info m-4">
                  <Shield className="size-5" />
                  <span>Only admins can send messages in this group.</span>
                </div>
              )}

              <MessageList />

              {/* Conditionally render MessageInput to strictly enforce permissions */}
              {((isBlocked || isBlockedByTarget) && !isGroup) || (isGroup && isAdminOnly && !amIAdmin) ? (
                <div className="p-4 bg-gray-100 dark:bg-gray-800 text-center text-gray-500 text-sm">
                  Messaging is currently disabled
                </div>
              ) : (
                <MessageInput focus />
              )}
            </Window>
          </div>
          <Thread />
        </Channel>
      </Chat>
    </div>
  );
};
export default ChatPage;
