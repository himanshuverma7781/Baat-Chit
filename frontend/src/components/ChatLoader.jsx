
import { LoaderIcon } from "lucide-react";

function ChatLoader({ message = "Connecting to chat..." }) {
  return (
    <div className="h-screen flex flex-col items-center justify-center p-4">
      <LoaderIcon className="animate-spin size-10 text-primary" />
      <p className="mt-4 text-center text-lg font-mono">{message}</p>
    </div>
  );
}

export default ChatLoader;
