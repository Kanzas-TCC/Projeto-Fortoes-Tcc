import { Spinner } from "@/components/ui/spinner";
import { Navigate, Outlet } from "react-router-dom";

interface Props {
  session: boolean | null;
}

export function ProtectedRoute({ session }: Props) {
  if (session === null) {
    return <Spinner className="size-8 absolute top-1/2 left-1/2"/>;
  }

  if (!session) {
    return <Navigate to="/login" replace />;
  }

  return <Outlet />;
}