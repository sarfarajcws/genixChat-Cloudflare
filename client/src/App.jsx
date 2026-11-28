import { lazy, Suspense } from "react";
import { Route, Routes, useParams } from "react-router-dom";
import FullScreenLoader from "./components/layout/FullScreenLoader.jsx";
import { GuestOnly, RequireAuth } from "./components/layout/RouteGuards.jsx";
import { AuthProvider } from "./context/AuthContext.jsx";
import { SocketProvider } from "./context/SocketContext.jsx";
import { ToastProvider } from "./context/ToastContext.jsx";
import HomePage from "./pages/HomePage.jsx";
import LoginPage from "./pages/LoginPage.jsx";
import NotFoundPage from "./pages/NotFoundPage.jsx";
import SignupPage from "./pages/SignupPage.jsx";

// Heavier screens load on demand.
const RoomPage = lazy(() => import("./pages/RoomPage.jsx"));
const SettingsPage = lazy(() => import("./pages/SettingsPage.jsx"));
const InvitePage = lazy(() => import("./pages/InvitePage.jsx"));

/** Remount the room screen when switching rooms so no state leaks between rooms. */
function KeyedRoomPage() {
  const { code } = useParams();
  return <RoomPage key={code} />;
}

export default function App() {
  return (
    <ToastProvider>
      <AuthProvider>
        <SocketProvider>
          <Suspense fallback={<FullScreenLoader />}>
            <Routes>
              <Route element={<GuestOnly />}>
                <Route path="/login" element={<LoginPage />} />
                <Route path="/signup" element={<SignupPage />} />
              </Route>
              <Route element={<RequireAuth />}>
                <Route path="/" element={<HomePage />} />
                <Route path="/r/:code" element={<KeyedRoomPage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/invite" element={<InvitePage />} />
              </Route>
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </Suspense>
        </SocketProvider>
      </AuthProvider>
    </ToastProvider>
  );
}
