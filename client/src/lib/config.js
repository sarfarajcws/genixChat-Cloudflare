/**
 * Where the backend lives, resolved once at build time.
 *
 * - Development (`vite dev`): always same-origin. Requests go to `/api` and `/socket.io`
 *   on the Vite server, which proxies them to VITE_API_TARGET (see vite.config.js).
 * - Production build: VITE_API_TARGET is the backend origin, e.g. https://api.example.com.
 *   If it is not set, the client stays same-origin (the Express server serving client/dist).
 */
const target = (import.meta.env.VITE_API_TARGET ?? "").trim().replace(/\/+$/, "");

/** Backend origin, or "" for same-origin. */
export const API_ORIGIN = import.meta.env.DEV ? "" : target;

/** Base URL for every REST call: `${API_BASE_URL}/auth/me` etc. */
export const API_BASE_URL = `${API_ORIGIN}/api`;
