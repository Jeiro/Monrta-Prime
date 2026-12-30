import React, { useState } from "react";
import { useClerk } from "@clerk/clerk-react";
import { LogOut, Mail, ShieldOff } from "lucide-react";
import { useSiteSettings } from "../context/domains/SiteSettingsContext";
import { Button, Wordmark } from "../components/ui";

/**
 * The only screen a suspended (or banned) account sees after signing in.
 * The database independently refuses money actions from these accounts
 * (account_suspension.sql), so this is the user-facing half, not the guard.
 */
export const AccountSuspendedPage: React.FC<{ email?: string | null }> = ({ email }) => {
  const { appSettings } = useSiteSettings();
  const { signOut } = useClerk();
  const [signingOut, setSigningOut] = useState(false);

  return (
    <div className="flex min-h-screen items-center justify-center bg-ground px-4 py-12 text-ink">
      <main className="w-full max-w-md rounded-2xl border border-line bg-surface p-6 text-center shadow-sm sm:p-8">
        <Wordmark className="mx-auto" />
        <div className="mx-auto mt-8 flex h-14 w-14 items-center justify-center rounded-full bg-warning-soft text-warning">
          <ShieldOff size={26} aria-hidden="true" />
        </div>
        <h1 className="mt-5 text-2xl font-semibold tracking-tight">Account suspended</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          {email ? <>The account <span className="font-medium text-ink">{email}</span> has</> : "Your account has"} been
          suspended, so you can't access your dashboard, deposit, withdraw, trade or invest right now.
          If you think this is a mistake, please contact our support team.
        </p>

        <div className="mt-7 flex flex-col gap-3">
          {appSettings.supportEmail && (
            <a
              href={`mailto:${appSettings.supportEmail}?subject=${encodeURIComponent("Account suspended")}`}
              className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-accent-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              <Mail size={16} aria-hidden="true" /> Contact support
            </a>
          )}
          <Button
            variant="secondary"
            size="lg"
            block
            icon={LogOut}
            loading={signingOut}
            onClick={async () => {
              setSigningOut(true);
              try {
                await signOut({ redirectUrl: "/" });
              } finally {
                setSigningOut(false);
              }
            }}
          >
            Sign out
          </Button>
        </div>
        {appSettings.supportEmail && (
          <p className="mt-5 text-2xs text-faint">{appSettings.supportEmail}</p>
        )}
      </main>
    </div>
  );
};
