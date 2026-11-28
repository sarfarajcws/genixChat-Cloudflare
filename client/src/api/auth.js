import { api } from "../lib/api.js";

export const authApi = {
  me: () => api("/auth/me"),
  signup: (body) => api("/auth/signup", { method: "POST", body }),
  login: (body) => api("/auth/login", { method: "POST", body }),
  logout: () => api("/auth/logout", { method: "POST" }),
};
