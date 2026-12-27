import OpenAI from "openai";
import { generateStreamToken, streamClient } from "../lib/stream.js";
import User from "../models/User.js";
import { tavily } from "@tavily/core";

const groqKey = process.env.GROQ_API_KEY?.trim();
const apiKey = groqKey || process.env.OPENAI_API_KEY?.trim();
const model = groqKey
  ? process.env.GROQ_MODEL || "openai/gpt-oss-20b"
  : process.env.OPENAI_MODEL || "gpt-3.5-turbo";
const openai = apiKey ? new OpenAI({
  apiKey,
  baseURL: groqKey ? "https://api.groq.com/openai/v1" : undefined,
}) : null;

// Initialize Tavily for web search
const tavilyClient = process.env.TAVILY_API_KEY ? tavily({ apiKey: process.env.TAVILY_API_KEY }) : null;

// Helper function to detect if query needs web search
const needsWebSearch = (message) => {
  const searchKeywords = [
    'latest', 'recent', 'current', 'today', 'news', 'now', 'this year', '2024', '2025', '2026',
    'what happened', 'update', 'new', 'trending', 'price', 'stock', 'weather'
  ];
  const lowerMessage = message.toLowerCase();
  return searchKeywords.some(keyword => lowerMessage.includes(keyword));
};

// Helper function to perform web search
const performWebSearch = async (query) => {
  if (!tavilyClient) return null;
  
  try {
    const response = await tavilyClient.search(query, {
      maxResults: 3,
      searchDepth: "basic",
    });
    
    if (response.results && response.results.length > 0) {
      const searchSummary = response.results
        .map((r, i) => `${i + 1}. ${r.content}`)
        .join('\n\n');
      return searchSummary;
    }
  } catch (error) {
    console.error("Web search error:", error);
  }
  return null;
};

const sessionMessages = Object.create(null);

async function sendReply(res, history, content, options = {}) {
  const prompt = { role: "user", content };
  try {
    const completion = await openai.chat.completions.create({
      model,
      messages: [...history, prompt],
      ...options,
    });
    const reply = completion.choices?.[0]?.message?.content;
    if (typeof reply !== "string" || !reply.trim()) {
      return res.status(502).json({ message: "The AI provider returned an empty reply. Please try again." });
    }
    history.push(prompt, { role: "assistant", content: reply });
    return res.json({ reply });
  } catch (err) {
    console.error("AI completion failed", { provider: groqKey ? "Groq" : "OpenAI", model, status: err.status, code: err.code, requestId: err.request_id });
    if (err.status === 401 || err.status === 403) {
      return res.status(503).json({ message: "AI provider access was denied. Ask the administrator to check the API key and permissions." });
    }
    if (err.status === 404 || ["model_not_found", "model_decommissioned"].includes(err.code)) {
      return res.status(503).json({ message: "The configured AI model is unavailable. Ask the administrator to check the model setting." });
    }
    if (err.code === "insufficient_quota") {
      return res.status(503).json({ message: "The AI provider quota is exhausted. Ask the administrator to check the account." });
    }
    if (err.status === 429) {
      return res.status(429).json({ message: "The AI request limit was reached. Please try again later." });
    }
    if (err.status === 413 || err.code === "context_length_exceeded") {
      return res.status(413).json({ message: "This conversation is too long for the AI model." });
    }
    return res.status(502).json({ message: "The AI provider could not complete the request. Please try again later." });
  }
}

export const chatWithGPT = async (req, res) => {
  const { message, sessionId } = req.body ?? {};

  if (typeof message !== "string" || !message.trim() || typeof sessionId !== "string" || !sessionId.trim()) {
    return res.status(400).json({ message: "Message and sessionId required" });
  }
  if (!openai) {
    return res.status(503).json({ message: "AI chat needs a provider API key. Contact the administrator." });
  }


  // Initialize session if not present
  if (!sessionMessages[sessionId]) {
    sessionMessages[sessionId] = [
      {
        role: "system",
        content: `You are a friendly and helpful AI assistant. Your role is to:
- Answer questions on any topic clearly and accurately
- Help users learn new languages through conversation
- Explain complex concepts in a simple, understandable way
- Provide helpful information, suggestions, and guidance
- Be patient, supportive, and encouraging
- Keep responses concise yet informative

Be conversational and friendly. Use emojis occasionally to make interactions engaging! 🤖`,
      },
    ];
  }

  return sendReply(res, sessionMessages[sessionId], message);
};
export async function openDirectChat(req, res) {
  const userId = String(req.user._id);
  const friendId = req.params.friendId;
  if (userId === friendId || !req.user.friends.some(id => String(id) === friendId)) {
    return res.status(403).json({ message: "You can open direct chats with your friends." });
  }

  try {
    const friendship = await User.exists({ _id: friendId, friends: userId });
    if (!friendship) {
      return res.status(403).json({ message: "This friendship is no longer active." });
    }
    const participants = [userId, friendId].sort();
    const channelId = participants.join("-");
    const channel = streamClient.channel("messaging", channelId, {
      created_by_id: userId,
      members: participants,
    });
    // Query creates a missing channel and returns the actual membership for existing chats.
    const state = await channel.query({
      watch: false, presence: false, messages: { limit: 0 }, members: { limit: 3 },
    });
    const members = state.members.map(member => member.user_id ?? member.user?.id);
    if (members.some(id => !participants.includes(id))) {
      return res.status(409).json({ message: "This direct chat has unexpected members. Contact the administrator." });
    }
    const missing = participants.filter(id => !members.includes(id));
    if (missing.length) await channel.addMembers(missing);
    return res.json({ channelId });
  } catch (error) {
    console.error("Could not prepare direct chat", error.code ?? error.name);
    return res.status(503).json({ message: "Could not prepare this direct chat. Please retry." });
  }
}

export async function getStreamToken(req, res) {
  try {
    const token = await generateStreamToken(req.user.id); // must be a string!
    res.status(200).json({ token });
  } catch (error) {
    console.log("Error in getStreamToken controller:", error.message);
    res.status(500).json({ message: "Internal Server Error" });
  }
}

// New controller for AI assistant in chat
export const sendAIMessage = async (req, res) => {
  const { message, channelId } = req.body ?? {};

  if (typeof message !== "string" || !message.trim() || typeof channelId !== "string" || !channelId.trim()) {
    return res.status(400).json({ message: "Message and channelId required" });
  }
  if (!openai) {
    return res.status(503).json({ message: "AI chat needs a provider API key. Contact the administrator." });
  }


  // Use channelId as sessionId to maintain context per chat channel
  const sessionId = channelId;

  // Initialize session if not present
  if (!sessionMessages[sessionId]) {
    sessionMessages[sessionId] = [
      {
        role: "system",
        content: `You are a helpful AI assistant integrated into a chat application. 
Answer questions clearly and concisely. Be friendly and helpful. 
You can assist with: general knowledge, coding help, explanations, suggestions, language learning, and more.
When provided with web search results, use them to give accurate, up-to-date information.
Keep responses brief but informative (2-4 sentences unless more detail is needed). Use emojis sparingly. 🤖`,
      },
    ];
  }

  // Check if we need to search the web for current information
  let searchContext = "";
  if (needsWebSearch(message) && tavilyClient) {
    const searchResults = await performWebSearch(message);
    if (searchResults) {
      searchContext = `\n\nWeb Search Results:\n${searchResults}\n\nUse the above information to answer the question accurately.`;
    }
  }

  return sendReply(res, sessionMessages[sessionId], message + searchContext, { max_tokens: 500 });
};
