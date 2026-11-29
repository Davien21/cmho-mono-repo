import { ReactNode } from "react";
import { Navigate } from "react-router-dom";
import Layout from "@/components/Layout";
import PageLoader from "@/components/PageLoader";
import { hasCareAccess, useCareUser } from "@/lib/care";

interface CarePageProps {
  children: ReactNode;
  managerOnly?: boolean;
}

// Wraps every Home Care page: the shared layout, plus a check that this
// person's role may open the page at all.
export function CarePage({ children, managerOnly }: CarePageProps) {
  const { user, isLoading, isManager } = useCareUser();

  if (user && !hasCareAccess(user)) return <Navigate to="/" replace />;
  if (user && managerOnly && !isManager) return <Navigate to="/care" replace />;

  return <Layout>{isLoading || !user ? <PageLoader /> : children}</Layout>;
}
