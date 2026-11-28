import { api } from "../lib/api.js";

const r = (code) => `/rooms/${encodeURIComponent(code)}`;

export const roomsApi = {
  list: (opts) => api("/rooms", opts),
  create: (body) => api("/rooms", { method: "POST", body }),
  join: (body) => api("/rooms/join", { method: "POST", body }),
  get: (code) => api(r(code)),
  updateSettings: (code, body) => api(r(code), { method: "PATCH", body }),
  leave: (code) => api(`${r(code)}/leave`, { method: "POST" }),
  remove: (code) => api(r(code), { method: "DELETE" }),
  kick: (code, userId) => api(`${r(code)}/members/${userId}/kick`, { method: "POST" }),
  ban: (code, userId) => api(`${r(code)}/members/${userId}/ban`, { method: "POST" }),
  bans: (code) => api(`${r(code)}/bans`),
  unban: (code, userId) => api(`${r(code)}/bans/${userId}`, { method: "DELETE" }),
  invites: (code) => api(`${r(code)}/invites`),
  createInvite: (code, body) => api(`${r(code)}/invites`, { method: "POST", body }),
  revokeInvite: (code, inviteId) => api(`${r(code)}/invites/${inviteId}`, { method: "DELETE" }),
};
