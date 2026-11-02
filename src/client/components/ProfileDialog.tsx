import { useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { LIMITS } from "../../shared/domain";
import { authClient } from "../lib/auth-client";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";
import { ErrorNotice } from "./ui/Feedback";
import { TextField } from "./ui/Field";

/** Lets people fix their display name (e.g. one derived from a magic-link email). */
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
    const result = await authClient.updateUser({ name: trimmed });
    setBusy(false);
    if (result.error) return setError(result.error.message ?? "Couldn't save");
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
        hint="Shown to your teammates on the board."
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
