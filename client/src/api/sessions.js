import { api } from "../lib/api.js";

export const sessionsApi = {
  list: () => api("/sessions"),
  revoke: (id) => api(`/sessions/${id}`, { method: "DELETE" }),
  revokeOthers: () => api("/sessions/revoke-others", { method: "POST" }),
};
