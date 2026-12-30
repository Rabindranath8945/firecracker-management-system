import SplashScreen from "@/features/onboarding/components/SplashScreen";
import NativeDiagnostics from "@/features/sync/pages/NativeDiagnostics";

export default function HomePage() {
  // An explicitly selected diagnostic build bypasses login/bootstrap entirely.
  if (process.env.NEXT_PUBLIC_ONEHUB_NATIVE_DIAGNOSTICS === "true") {
    return <NativeDiagnostics />;
  }
  return <SplashScreen />;
}
