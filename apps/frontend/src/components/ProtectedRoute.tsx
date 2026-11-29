import { didChooseToSignOut, useVerifyQuery } from "@/store/auth-slice";
import { useNavigate } from "react-router-dom";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import PageLoader from "@/components/PageLoader";

interface ProtectedRouteProps {
  children: React.ReactNode;
}

export default function ProtectedRoute({ children }: ProtectedRouteProps) {
  const navigate = useNavigate();
  const { isLoading, isError, isSuccess } = useVerifyQuery();
  const wasSignedIn = useRef(false);

  useEffect(() => {
    if (isSuccess) wasSignedIn.current = true;
    if (!isError) return;

    // Signed in a moment ago and now refused: the session timed out, or a
    // manager signed this person out from another device.
    if (wasSignedIn.current && !didChooseToSignOut())
      toast.info("You have been signed out. Sign in again to continue.", {
        id: "signed-out",
      });

    navigate("/login", { replace: true });
  }, [isError, isSuccess, navigate]);

  if (isLoading) return <PageLoader />;

  if (isError) return null; // Will redirect in useEffect

  if (isSuccess) return <>{children}</>;

  return null;
}
