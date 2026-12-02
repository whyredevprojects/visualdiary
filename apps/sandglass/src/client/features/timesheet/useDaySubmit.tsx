/**
 * Submitting one edit dialog's write to a day, with the submitted-period
 * warning (concept §3: "Mark as submitted ... warns on later edits"). The
 * Worker answers 409 period_submitted; the dialog then shows the warning in
 * place with "Change it anyway", which repeats the write with the
 * confirmation. Kept inside the edit dialog rather than a second modal.
 */

import { useCallback, useState } from "react";
import { PERIOD_SUBMITTED } from "../../../shared/api/timesheet";
import { ApiError, errorMessage } from "../../lib/api";
import { type DayWrite, useDayWrite } from "./queries";

export function useDaySubmit(date: string, onDone: () => void) {
  const { mutateAsync } = useDayWrite(date);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [needsConfirm, setNeedsConfirm] = useState<DayWrite | null>(null);

  const reset = useCallback(() => {
    setError(null);
    setNeedsConfirm(null);
  }, []);

  async function submit(write: DayWrite) {
    setBusy(true);
    setError(null);
    setNeedsConfirm(null);
    try {
      await mutateAsync(write);
      onDone();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409 && e.code === PERIOD_SUBMITTED) {
        setNeedsConfirm(write);
      } else {
        setError(errorMessage(e));
      }
    } finally {
      setBusy(false);
    }
  }

  return {
    busy,
    error,
    setError,
    submit: (write: DayWrite) => void submit(write),
    reset,
    /** The warning, with the button that confirms; null when not needed. */
    warning: needsConfirm ? (
      <wa-callout variant="warning" appearance="filled-outlined" size="s" role="alert">
        <wa-icon slot="icon" name="stamp"></wa-icon>
        <div className="wa-stack wa-gap-s">
          <span>
            This day is in a pay period you marked as submitted. Changing it here won't change the
            log you already sent, so correct that too.
          </span>
          <div>
            <wa-button
              size="s"
              variant="neutral"
              loading={busy}
              onClick={() => void submit({ ...needsConfirm, confirmSubmitted: true })}
            >
              Change it anyway
            </wa-button>
          </div>
        </div>
      </wa-callout>
    ) : null,
  };
}
