import { Navigate, Outlet, useLocation } from "react-router-dom";
import { useAuth } from "../../context/AuthContext.jsx";
import FullScreenLoader from "./FullScreenLoader.jsx";

export function RequireAuth() {
  const { status } = useAuth();
  const location = useLocation();
  if (status === "loading") return <FullScreenLoader />;
  // Keep the hash so an invite link (#token, never sent to servers) survives signing in.
  if (status === "guest") return <Navigate to="/login" replace state={{ from: location.pathname + location.hash }} />;
  return <Outlet />;
}

export function GuestOnly() {
  const { status } = useAuth();
  const location = useLocation();
  if (status === "loading") return <FullScreenLoader />;
  if (status === "authenticated") return <Navigate to={location.state?.from ?? "/"} replace />;
  return <Outlet />;
}
