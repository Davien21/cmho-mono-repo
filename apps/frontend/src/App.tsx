import {
  BrowserRouter,
  Navigate,
  useLocation,
  useNavigate,
} from "react-router-dom";
import { lazy, Suspense } from "react";

import { AppRoutes } from "@/AppRoutes";

import { ModalProvider } from "@/contexts/modal-context";

import { Toaster } from "@/components/ui/sonner";
import { store } from "./store";
import { Provider } from "react-redux";
import { useInactivityTimer } from "@/hooks/use-inactivity-timer";
import { InactivityWarningModal } from "@/components/InactivityWarningModal";
import { useGetCurrentUserQuery, useLogoutMutation } from "@/store/auth-slice";
import { setLockedUser } from "@/lib/locked-user";
import { toast } from "sonner";
import { isCareOnly } from "@/lib/care";

// Lazy load modals to avoid loading them on login page
const Modals = lazy(() =>
  import("@/components/modals").then((module) => ({ default: module.Modals }))
);

function AppContent() {
  const INACTIVITY_TIMEOUT = 30 * 60 * 1000; // 30 minutes
  const WARNING_TIME = 3 * 60 * 1000; // 3 minute warning
  const location = useLocation();
  const navigate = useNavigate();
  const isLoginPage = location.pathname === "/login";
  const isLockedPage = location.pathname === "/locked";
  // The shared modals load salary and inventory data, which home care staff
  // cannot access, and no home care page uses them.
  const isCarePage = location.pathname.startsWith("/care");

  // Get current user data
  const { data: currentUserData } = useGetCurrentUserQuery(undefined, {
    skip: isLoginPage || isLockedPage,
  });

  const [logout] = useLogoutMutation();

  const currentUser = currentUserData?.data;
  const isAuthenticated = !!currentUser;

  const handleLockScreen = async () => {
    if (!currentUser) return;

    try {
      // Store user info for locked screen
      setLockedUser(currentUser.email, currentUser.name);

      // Lock screen (logout from backend)
      await logout().unwrap();

      // Navigate to locked screen
      navigate("/locked");

      toast.info("Screen locked due to inactivity");
    } catch (error) {
      console.error("Failed to lock screen:", error);
      // Even if backend call fails, still lock locally
      setLockedUser(currentUser.email, currentUser.name);
      navigate("/locked");
    }
  };

  const isInactivityTimeEnabled =
    isAuthenticated && !isLoginPage && !isLockedPage && import.meta.env.PROD;

  const { showWarning, resetTimer } = useInactivityTimer({
    timeout: INACTIVITY_TIMEOUT,
    warningTime: WARNING_TIME,
    onTimeout: handleLockScreen,
    enabled: isInactivityTimeEnabled,
  });

  // Care staff only have the Home Care app. Any other address, typed or
  // bookmarked, takes them back to it.
  if (isCareOnly(currentUser) && !isCarePage && !isLoginPage && !isLockedPage)
    return <Navigate to="/care" replace />;

  return (
    <>
      <Toaster position="top-center" duration={3000} />
      <ModalProvider>
        <AppRoutes />
        {!isLoginPage && !isCarePage && (
          <Suspense fallback={null}>
            <Modals />
          </Suspense>
        )}
        {isAuthenticated && !isLockedPage && (
          <InactivityWarningModal
            open={showWarning}
            warningDuration={WARNING_TIME}
            onStayLoggedIn={resetTimer}
            onLogout={handleLockScreen}
          />
        )}
      </ModalProvider>
    </>
  );
}

function App() {
  return (
    <Provider store={store}>
      <BrowserRouter>
        <AppContent />
      </BrowserRouter>
    </Provider>
  );
}
export default App;
