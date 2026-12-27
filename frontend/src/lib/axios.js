import axios from "axios";

// The live Vercel site proxies /api to Render so the session cookie stays first-party.
const BASE_URL = import.meta.env.PROD && window.location.hostname === "baatchit-olive.vercel.app"
  ? "/api"
  : (import.meta.env.VITE_API_URL || "http://localhost:5001/api");

export const axiosInstance = axios.create({
  baseURL: BASE_URL,
  withCredentials: true, // send cookies with the request
});









//http://localhost:5001/api