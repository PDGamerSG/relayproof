import { useState } from "react";
import { count, errorText, useConnection, type DemoStatus } from "./backend";
import type { Notify } from "./LiveApp";
import { ShadowApiError } from "./shadowClient";

/** The owner token, kept in this browser once it has worked. */
const TOKEN_KEY = "relayproof.ownerToken";

function readToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) ?? "";
  } catch {
    return "";
  }
}

function writeToken(token: string) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    // Storage blocked: the owner types the token again next time.
  }
}

/** The page was opened as /live?owner, which shows the switch before a token is saved. */
function ownerLink(): boolean {
  return new URLSearchParams(window.location.search).has("owner");
}

/**
 * The owner's switch for the hosted demo's daily request cap. Visitors never see
 * it: it shows only on /live?owner or in a browser that already holds a working
 * owner token, and only when the backend has an owner token set (cap_switch).
 */
export function CapSwitch({ status, notify, refresh }: { status?: DemoStatus; notify: Notify; refresh: () => Promise<void> }) {
  const { mode, demo } = useConnection();
  const [saved, setSaved] = useState(readToken);
  const [asking, setAsking] = useState(false);
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  if (mode !== "trial" || !demo || !status?.cap_switch || !status.daily_cap_limit) return null;
  if (!saved && !ownerLink()) return null;

  const on = status.daily_cap_on !== false;
  const limit = status.daily_cap_limit;
  const flip = async (ownerToken: string) => {
    setBusy(true);
    try {
      await demo.cap(!on, ownerToken);
      writeToken(ownerToken);
      setSaved(ownerToken);
      setAsking(false);
      setToken("");
      notify(
        "ok",
        on
          ? "Daily cap is off. Every request now reaches Claude and costs money until you turn the cap back on."
          : `Daily cap is on again: ${count(limit)} requests a day.`,
      );
      await refresh();
    } catch (err) {
      if (err instanceof ShadowApiError && err.status === 403) {
        writeToken("");
        setSaved("");
        setToken("");
        setAsking(true);
        notify("error", "The backend refused that owner token.");
      } else {
        notify("error", errorText(err));
      }
    } finally {
      setBusy(false);
    }
  };
  const label = on ? "Turn cap off" : "Turn cap on";

  return (
    <div className="wrap">
      <div className="lv-capswitch" data-on={on} role="group" aria-label="Owner: daily request cap">
        <p className="small">
          <b>Owner</b> · Daily cap is <b>{on ? "on" : "off"}</b>:{" "}
          <span className="num">{count(status.requests_today ?? 0)}</span>
          {on ? (
            <>
              {" "}
              of <span className="num">{count(limit)}</span> requests used today.
            </>
          ) : (
            <> requests sent today, no limit. Visitors can spend without a stop until you turn it back on.</>
          )}
        </p>
        {asking ? (
          <form
            className="lv-capswitch__form"
            onSubmit={(e) => {
              e.preventDefault();
              if (token.trim()) void flip(token.trim());
            }}
          >
            <label className="lv-field">
              <span className="sr-only">Owner token</span>
              <input
                type="password"
                autoComplete="off"
                placeholder="Owner token"
                value={token}
                onChange={(e) => setToken(e.target.value)}
                autoFocus
              />
            </label>
            <button type="submit" className="btn btn--small btn--sun" disabled={busy || !token.trim()}>
              {busy ? "…" : label}
            </button>
            <button
              type="button"
              className="btn btn--small btn--ghost"
              onClick={() => {
                setAsking(false);
                setToken("");
              }}
            >
              Cancel
            </button>
          </form>
        ) : (
          <button
            type="button"
            className={`btn btn--small ${on ? "btn--ghost" : "btn--sun"}`}
            disabled={busy}
            onClick={() => (saved ? void flip(saved) : setAsking(true))}
          >
            {busy ? "…" : label}
          </button>
        )}
      </div>
    </div>
  );
}
