import { api } from "../lib/api.js";
import { API_BASE_URL } from "../lib/config.js";

export const profileApi = {
  update: (body) => api("/profile", { method: "PATCH", body }),
  uploadAvatar: (blob) => api("/profile/avatar", { method: "PUT", raw: { data: blob, type: blob.type } }),
  removeAvatar: () => api("/profile/avatar", { method: "DELETE" }),
  getUser: (userId) => api(`/users/${userId}`),
};

/** URL of an uploaded avatar (served only to people who share a room with the user). */
export const avatarUrl = (userId, version) => `${API_BASE_URL}/users/${userId}/avatar?v=${version}`;
