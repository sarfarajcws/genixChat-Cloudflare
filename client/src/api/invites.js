import { api } from "../lib/api.js";

/** Invite tokens are sent in JSON bodies only — never in request URLs. */
export const invitesApi = {
  preview: (token) => api("/invites/preview", { method: "POST", body: { token } }),
  accept: (token) => api("/invites/accept", { method: "POST", body: { token } }),
};
