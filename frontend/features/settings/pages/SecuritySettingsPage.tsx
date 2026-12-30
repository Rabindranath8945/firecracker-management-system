"use client";
import { useEffect, useState } from "react";
import SettingsFormLayout from "../components/SettingsFormLayout";
import { getSection } from "../services/phase18-settings.service";
type SecuritySettings = {
  googleLogin: boolean;
  trustedDevices: boolean;
  allowMultipleDevices: boolean;
};
export default function SecuritySettingsPage() {
  const [security, setSecurity] = useState<SecuritySettings | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void getSection<SecuritySettings>("security")
      .then((v) => {
        if (live) setSecurity(v);
      })
      .catch(() => {
        if (live) setError("Unable to load security preferences.");
      });
    return () => {
      live = false;
    };
  }, []);
  return (
    <SettingsFormLayout
      title="Users & Security"
      description="Authentication and session policy"
    >
      <div className="space-y-4 p-6">
        <p>
          Google sign-in is required. The current backend permits one active
          session per account. Employee permissions are managed through
          Employees and Invitations.
        </p>
        {security ? (
          <div className="space-y-2">
            <p>Stored security preferences (read only):</p>
            <p>Google login: {security.googleLogin ? "Enabled" : "Disabled"}</p>
            <p>
              Trusted devices:{" "}
              {security.trustedDevices ? "Enabled" : "Disabled"}
            </p>
            <p>
              Multiple devices preference:{" "}
              {security.allowMultipleDevices ? "Enabled" : "Disabled"}
            </p>
            <p>
              These preferences do not override the enforced session policy.
            </p>
          </div>
        ) : (
          <p role="status">{error || "Loading settings..."}</p>
        )}
      </div>
    </SettingsFormLayout>
  );
}
