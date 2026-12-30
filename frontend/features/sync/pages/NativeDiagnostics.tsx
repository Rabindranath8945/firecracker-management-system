"use client";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { runNativeProbe } from "@/libs/offline/v2/native-probe";

export default function NativeDiagnostics() {
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<string[]>([]);
  const [error, setError] = useState("");
  async function run(create: boolean) {
    if (busy) return;
    setBusy(true);
    setError("");
    setResults([]);
    try {
      setResults(await runNativeProbe(create));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Native diagnostics failed.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col justify-center gap-5 p-6">
      <h1 className="text-2xl font-bold">OneHub native SQLite check</h1>
      <p className="text-sm text-muted-foreground">
        Diagnostic-only build. No sign-in, backend request or business records.
        Two tiny synthetic databases remain on the device for restart
        verification.
      </p>
      <Button disabled={busy} onClick={() => void run(true)}>
        {busy ? "Checking…" : "Run initial native checks"}
      </Button>
      <Button variant="outline" disabled={busy} onClick={() => void run(false)}>
        Verify after app restart
      </Button>
      {results.length > 0 && (
        <section role="status" className="space-y-2 rounded-lg border p-4">
          <h2 className="font-semibold">All selected native checks passed</h2>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {results.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </section>
      )}
      {error && (
        <p
          role="alert"
          className="rounded-lg border border-red-400 p-3 text-sm"
        >
          Failed: {error}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        For the restart check, fully stop and reopen the app without clearing
        app data. Do not uninstall your existing client app.
      </p>
    </main>
  );
}
