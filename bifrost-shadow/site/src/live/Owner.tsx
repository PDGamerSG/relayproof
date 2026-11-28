import { useState } from "react";
import { Dialog } from "../components/Dialog";
import { errorText, TRIAL_BASE, trialConnection, useConnection, type DemoStatus } from "./backend";
import type { Notify } from "./LiveApp";
import { ShadowApiError } from "./shadowClient";

/**
 * The owner's password: the hosted backend's OWNER_TOKEN. Live data on the
 * hosted demo needs it, and it turns the daily cap off and on. Kept in this
 * browser once the backend has accepted it.
 */
const TOKEN_KEY = "relayproof.ownerToken";

export function readOwnerToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

export function writeOwnerToken(token: string) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage blocked: the owner types the password again next time.
  }
}

/**
 * Tells the hosted demo the owner stopped watching, so its background traffic
 * stops now instead of minutes later. keepalive lets it finish while the page
 * closes. Failures are ignored: the traffic then stops on its own timer.
 */
export function unwatchHosted(token: string, keepalive = false): Promise<void> {
  return fetch(`${TRIAL_BASE}/api/demo/unwatch`, { method: "POST", headers: { "X-Owner-Token": token }, keepalive }).then(
    () => undefined,
    () => undefined,
  );
}

function passwordError(err: unknown): string {
  if (err instanceof ShadowApiError) {
    if (err.status === 403) return "Wrong password.";
    if (err.status === 429) return "Too many wrong passwords. Wait a minute and try again.";
    if (err.status === 404) return "The hosted demo has no password set yet, so Live data stays off.";
  }
  return errorText(err);
}

/** Asks for the owner password before Live data turns on; the backend checks it. */
export function LivePasswordDialog({ onClose, onUnlocked }: { onClose: () => void; onUnlocked: (token: string) => void }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const submit = async () => {
    const token = password.trim();
    if (!token) return;
    setBusy(true);
    setError(undefined);
    try {
      await trialConnection().demo!.owner(token);
      onUnlocked(token);
    } catch (err) {
      setError(passwordError(err));
      setPassword("");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      variant="modal"
      title="Turn Live data on"
      subtitle="Live data calls real Claude models and costs money, so it needs the owner's password. Everyone else sees a read-only view."
    >
      <form
        className="lv-password"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label className="lv-field">
          <span className="small">Password</span>
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "lv-password-error" : undefined}
            autoFocus
          />
        </label>
        {error && (
          <p className="lv-password__error small" id="lv-password-error" role="alert">
            {error}
          </p>
        )}
        <div className="lv-password__row">
          <button type="submit" className="btn btn--small btn--sun" disabled={busy || !password.trim()}>
            {busy ? "Checking…" : "Turn Live data on"}
          </button>
          <button type="button" className="btn btn--small btn--ghost" onClick={onClose}>
            Cancel
          </button>
        </div>
      </form>
    </Dialog>
  );
}

/**
 * The owner's bar on the hosted demo: turns the daily request cap off and on,
 * and locks Live data again. Only someone who entered the password sees it.
 */
export function OwnerBar({
  status,
  token,
  notify,
  refresh,
  onLock,
}: {
  status?: DemoStatus;
  token: string;
  notify: Notify;
  refresh: () => Promise<void>;
  /** Forget the password and go back to the recorded run. */
  onLock: (reason?: string) => void;
}) {
  const { mode, demo } = useConnection();
  const [busy, setBusy] = useState(false);
  if (mode !== "trial" || !demo || !token) return null;

  const canSwitch = !!status?.cap_switch && !!status.daily_cap_limit;
  const on = status?.daily_cap_on !== false;
  const flip = async () => {
    setBusy(true);
    try {
      await demo.cap(!on, token);
      notify(
        "ok",
        on
          ? "Daily cap is off. Every request now reaches Claude and costs money until you turn the cap back on."
          : "Daily cap is on again.",
      );
      await refresh();
    } catch (err) {
      if (err instanceof ShadowApiError && err.status === 403) onLock("The password has changed. Live data is off; turn it on again with the new password.");
      else notify("error", passwordError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="wrap">
      <div className="lv-capswitch" data-on={on} role="group" aria-label="Owner controls">
        <p className="small">
          <b>Owner</b>
          {canSwitch && (
            <>
              {" "}
              · Daily request cap is <b>{on ? "on" : "off"}</b>
              {!on && <>. Nothing stops spend until you turn it back on.</>}
            </>
          )}
        </p>
        <div className="lv-capswitch__form">
          {canSwitch && (
            <button type="button" className={`btn btn--small ${on ? "btn--ghost" : "btn--sun"}`} disabled={busy} onClick={() => void flip()}>
              {busy ? "…" : on ? "Turn cap off" : "Turn cap on"}
            </button>
          )}
          <button type="button" className="btn btn--small btn--ghost" onClick={() => onLock()}>
            Lock Live data
          </button>
        </div>
      </div>
    </div>
  );
}
