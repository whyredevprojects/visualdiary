import { useQueryClient } from "@tanstack/react-query";
import { AccountsRequestError, updateName } from "@workspace/accounts/client/core";
import { type FormEvent, useState } from "react";
import { LIMITS } from "../../shared/domain";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { ErrorNotice } from "./ui/Feedback";
import { TextField } from "./ui/Field";

/**
 * Lets people fix their display name (e.g. one derived from their email).
 * It is their Desk Drawer name, so it changes in every app.
 */
export function ProfileDialog({
  open,
  onClose,
  name,
  email,
}: {
  open: boolean;
  onClose: () => void;
  name: string;
  email: string;
}) {
  return (
    <Dialog open={open} onClose={onClose} title="Your profile" description={email}>
      {open ? <ProfileForm initialName={name} onDone={onClose} /> : null}
    </Dialog>
  );
}

function ProfileForm({ initialName, onDone }: { initialName: string; onDone: () => void }) {
  const queryClient = useQueryClient();
  const [name, setName] = useState(initialName);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return setError("Enter your name");
    setBusy(true);
    try {
      await updateName(trimmed);
    } catch (err) {
      setBusy(false);
      return setError(err instanceof AccountsRequestError ? err.message : "Couldn't save");
    }
    setBusy(false);
    // Names appear in team and board data too.
    await queryClient.invalidateQueries();
    onDone();
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4" noValidate>
      <TextField
        label="Name"
        value={name}
        maxLength={LIMITS.nameMax}
        onChange={(e) => setName(e.target.value)}
        hint="Shown to your teammates, here and in the other Desk Drawer apps."
      />
      {error ? <ErrorNotice error={new Error(error)} /> : null}
      <div className="flex justify-end gap-2">
        <Button onClick={onDone}>Cancel</Button>
        <Button
          type="submit"
          variant="primary"
          busy={busy}
          disabled={!name.trim() || name.trim() === initialName}
        >
          Save
        </Button>
      </div>
    </form>
  );
}
