import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { authApi } from "../api/auth.js";
import { onUnauthorized } from "../lib/api.js";

const AuthContext = createContext(null);

/**
 * Signed-in user + current session. The session itself is an HTTP-only cookie backed by a
 * server-side sessions row; this context only mirrors who is signed in.
 */
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [session, setSession] = useState(null);
  const [status, setStatus] = useState("loading"); // loading | authenticated | guest
  const [notice, setNotice] = useState(null); // why the user was signed out, shown on the login screen

  useEffect(() => {
    let cancelled = false;
    authApi
      .me()
      .then(({ user, session }) => {
        if (cancelled) return;
        setUser(user);
        setSession(session);
        setStatus("authenticated");
      })
      .catch(() => {
        if (cancelled) return;
        setUser(null);
        setStatus("guest");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /** Local sign-out after the server ended the session (expired, revoked elsewhere, logged out). */
  const expire = useCallback((reason) => {
    setUser((current) => {
      if (current && reason) setNotice(reason);
      return null;
    });
    setSession(null);
    setStatus("guest");
  }, []);

  useEffect(() => onUnauthorized(() => expire("Your session has ended. Log in again.")), [expire]);

  const login = useCallback(async (credentials) => {
    const { user } = await authApi.login(credentials);
    const me = await authApi.me().catch(() => null);
    setUser(user);
    setSession(me?.session ?? null);
    setNotice(null);
    setStatus("authenticated");
    return user;
  }, []);

  const signup = useCallback((data) => authApi.signup(data), []);

  const logout = useCallback(async () => {
    try {
      await authApi.logout(); // revokes this device's session on the server
    } finally {
      setUser(null);
      setSession(null);
      setStatus("guest");
    }
  }, []);

  /** Apply a profile change returned by the API. */
  const updateUser = useCallback((next) => setUser((u) => (u ? { ...u, ...next } : u)), []);

  const value = useMemo(
    () => ({ user, session, status, notice, login, signup, logout, expire, updateUser, clearNotice: () => setNotice(null) }),
    [user, session, status, notice, login, signup, logout, expire, updateUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
