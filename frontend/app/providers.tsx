"use client";

import { useState } from "react";
import { usePathname } from "next/navigation";
import { GoogleOAuthProvider } from "@react-oauth/google";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { env } from "@/libs/env/env";

export default function Providers({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  const pathname = usePathname();

  if (
    process.env.NEXT_PUBLIC_ONEHUB_NATIVE_DIAGNOSTICS === "true" &&
    pathname === "/"
  ) {
    return <>{children}</>;
  }

  return (
    <GoogleOAuthProvider clientId={env.googleClientId}>
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    </GoogleOAuthProvider>
  );
}
