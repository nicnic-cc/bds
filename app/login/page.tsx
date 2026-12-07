"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Icon } from "@/components/icons";

/**
 * One password field, one button, and a clear error. The form posts with a raw
 * fetch rather than lib/api-client, whose 401 handling would redirect a failed
 * login back to this page and hide the error.
 */
export default function LoginPage() {
  const router = useRouter();
  const [password, setPassword] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setPending(true);
    setError(null);
    try {
      // The server validates `next`; this page never decides where to go.
      const next = new URLSearchParams(window.location.search).get("next") ?? "/";
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password, next }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        redirectTo?: unknown;
        code?: unknown;
      };
      if (res.ok) {
        const target =
          typeof body.redirectTo === "string" ? body.redirectTo : "/";
        router.replace(target);
        router.refresh();
        return;
      }
      setError(
        body.code === "rate_limited"
          ? "Too many attempts. Wait 15 minutes and try again."
          : body.code === "auth_unavailable"
            ? "Login is not configured on the server."
            : "Wrong password.",
      );
    } catch {
      setError("Could not reach the server.");
    } finally {
      setPending(false);
    }
  };

  return (
    <main className="flex min-h-full items-center justify-center bg-[var(--bg)] p-6">
      <form
        onSubmit={submit}
        className="w-full max-w-[360px] rounded-[16px] border border-border bg-[var(--surface)] p-[26px] shadow-[var(--shadow-lg)]"
      >
        <div className="flex flex-col items-center text-center">
          <div className="flex items-center gap-[12px]">
            <div
              className="flex h-[46px] w-[46px] items-center justify-center rounded-[13px] text-brand-ink"
              style={{ background: "var(--brand)" }}
            >
              <Icon name="logo" size={25} />
            </div>
            <span className="text-[32px] font-[700] leading-none tracking-[-.02em] text-[var(--text)]">
              bds
            </span>
          </div>
          <p className="mt-3 text-[13px] text-[var(--text-3)]">
            Enter your password to continue
          </p>
        </div>
        <label className="mt-7 flex flex-col gap-[6px]">
          <span className="sr-only">Password</span>
          <input
            type="password"
            autoFocus
            autoComplete="current-password"
            placeholder="Password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            className="h-[42px] rounded-[10px] border border-border bg-[var(--surface-2)] px-3.5 text-[13.5px] text-[var(--text)] outline-none placeholder:text-[var(--text-3)] focus:border-[var(--brand)]"
          />
        </label>
        {error && (
          <p role="alert" className="mt-3 text-[12px] text-[#ef4444]">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={pending || password.length === 0}
          className="mt-4 h-[42px] w-full rounded-[10px] text-[13.5px] font-semibold text-brand-ink disabled:opacity-50"
          style={{ background: "var(--brand)" }}
        >
          {pending ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </main>
  );
}
