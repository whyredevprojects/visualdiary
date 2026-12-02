/**
 * Tag chips and a "Why?" note: the step-out sheet (a bottom drawer that
 * opens after the clock has stopped and never blocks it), the editor under
 * "Back to work", the gap after clocking in again, and the "Left early"
 * reason. Dismissing leaves things untagged.
 */

import type WaDrawer from "@awesome.me/webawesome/dist/components/drawer/drawer.js";
import type WaInput from "@awesome.me/webawesome/dist/components/input/input.js";
import type WaRadioGroup from "@awesome.me/webawesome/dist/components/radio-group/radio-group.js";
import { useState } from "react";
import type { TagDto } from "../../../shared/api/common";
import { TAG_COLORS, TAG_NAME_MAX, type TagColor } from "../../../shared/domain";
import { useDeselectable } from "../../components/ui";
import { useWaEvent } from "../../hooks/useWaEvent";
import { errorMessage } from "../../lib/api";
import { useCreateTag } from "../stats/queries";

/**
 * Active tags, most used first (then display order); Lunch only when asked
 * for. `uses` maps tag id to its use count (GET /tags/usage); without it
 * the display order alone applies.
 */
export function chipTags(
  tags: readonly TagDto[],
  includeLunch: boolean,
  uses?: ReadonlyMap<string, number>,
): TagDto[] {
  const used = (t: TagDto) => uses?.get(t.id) ?? 0;
  return tags
    .filter((t) => !t.archived && (includeLunch || t.builtin !== "lunch"))
    .sort((a, b) => used(b) - used(a) || a.sortOrder - b.sortOrder);
}

/** The colour a new tag gets: the one fewest active tags use. */
function freshColor(tags: readonly TagDto[]): TagColor {
  const count = (c: TagColor) => tags.filter((t) => !t.archived && t.color === c).length;
  return [...TAG_COLORS].sort((a, b) => count(a) - count(b))[0] ?? "tag-6";
}

/**
 * "New tag" inline: a name field that creates the tag (default icon,
 * least-used colour) and selects it. Rename or recolour it later in Tags.
 */
function NewTagField({
  tags,
  onCreated,
}: {
  tags: readonly TagDto[];
  onCreated: (tag: TagDto) => void;
}) {
  const create = useCreateTag();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (!open) {
    return (
      <wa-button
        size="s"
        appearance="plain"
        variant="neutral"
        className="sg-now-new-tag"
        onClick={() => setOpen(true)}
      >
        <wa-icon slot="start" name="plus"></wa-icon>
        New tag
      </wa-button>
    );
  }
  const submit = () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setError(null);
    create.mutate(
      { name: trimmed, color: freshColor(tags), icon: "tag" },
      {
        onSuccess: (tag) => {
          setName("");
          setOpen(false);
          onCreated(tag);
        },
        onError: (e) => setError(errorMessage(e)),
      },
    );
  };
  return (
    <div className="wa-stack wa-gap-2xs">
      <div className="wa-cluster wa-gap-xs wa-align-items-end">
        <wa-input
          label="New tag"
          size="s"
          maxlength={TAG_NAME_MAX}
          value={name}
          autofocus
          onInput={(e) => setName(String((e.target as WaInput).value ?? ""))}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          }}
        ></wa-input>
        <wa-button size="s" variant="neutral" loading={create.isPending} onClick={submit}>
          Add
        </wa-button>
        <wa-button size="s" appearance="plain" variant="neutral" onClick={() => setOpen(false)}>
          Cancel
        </wa-button>
      </div>
      {error ? (
        <p className="wa-caption-m sg-now-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Optional tag chips (a radio group of button radios showing icon and
 * name in the tag's colour); tapping the chosen one clears it.
 */
export function TagChips({
  tags,
  value,
  onChange,
  label,
}: {
  tags: readonly TagDto[];
  value: string | null;
  onChange: (tagId: string | null) => void;
  label: string;
}) {
  const deselect = useDeselectable();
  return (
    <wa-radio-group
      label={label}
      orientation="horizontal"
      size="s"
      value={value ?? ""}
      className="sg-chips sg-hide-label sg-now-chips"
      onChange={(e) => {
        const next = String((e.target as WaRadioGroup).value ?? "");
        deselect.markChanged();
        if (next !== "") onChange(next);
      }}
    >
      {tags.map((t) => (
        <wa-radio
          key={t.id}
          value={t.id}
          appearance="button"
          className="sg-now-chip"
          style={{ "--sg-now-tag": `var(--sg-${t.color})` }}
          onClick={() => {
            if (deselect.clickClears(value === t.id)) onChange(null);
          }}
          onKeyDown={(e) => {
            if ((e.key === " " || e.key === "Enter") && value === t.id) {
              e.preventDefault();
              onChange(null);
            }
          }}
        >
          <wa-icon name={t.icon} className="sg-now-chip-icon"></wa-icon> {t.name}
        </wa-radio>
      ))}
    </wa-radio-group>
  );
}

export interface TagNoteValue {
  tagId: string | null;
  note: string;
}

/** Chips plus the one-line note. */
export function TagNoteFields({
  tags,
  value,
  onChange,
  chipsLabel,
  noteLabel = "Why?",
}: {
  tags: readonly TagDto[];
  value: TagNoteValue;
  onChange: (value: TagNoteValue) => void;
  chipsLabel: string;
  noteLabel?: string;
}) {
  return (
    <div className="wa-stack wa-gap-s">
      <TagChips
        tags={tags}
        value={value.tagId}
        label={chipsLabel}
        onChange={(tagId) => onChange({ ...value, tagId })}
      />
      <NewTagField tags={tags} onCreated={(tag) => onChange({ ...value, tagId: tag.id })} />
      <wa-input
        label={noteLabel}
        size="s"
        maxlength={280}
        value={value.note}
        onInput={(e) => onChange({ ...value, note: String((e.target as WaInput).value ?? "") })}
      ></wa-input>
    </div>
  );
}

/**
 * The bottom sheet. `initial` is read when it mounts: give each sheet its
 * own React `key`. Save stays busy until `onSave` settles.
 */
export function TagSheet({
  open,
  label,
  tags,
  initial,
  chipsLabel,
  onSave,
  onClose,
}: {
  open: boolean;
  label: string;
  tags: readonly TagDto[];
  initial: TagNoteValue;
  chipsLabel: string;
  onSave: (value: TagNoteValue) => Promise<void>;
  onClose: () => void;
}) {
  const [drawer, setDrawer] = useState<WaDrawer | null>(null);
  const [value, setValue] = useState<TagNoteValue>(initial);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useWaEvent(drawer, "wa-hide", (event) => {
    if (event.target === drawer) onClose();
  });

  return (
    <wa-drawer
      ref={setDrawer}
      open={open}
      label={label}
      placement="bottom"
      className="sg-now-sheet"
    >
      <TagNoteFields tags={tags} value={value} onChange={setValue} chipsLabel={chipsLabel} />
      {error ? (
        <p className="wa-caption-m sg-now-error" role="alert">
          {error}
        </p>
      ) : null}
      <div slot="footer" className="wa-cluster wa-gap-s wa-justify-content-end">
        <wa-button appearance="plain" variant="neutral" onClick={onClose}>
          Skip
        </wa-button>
        <wa-button
          variant="brand"
          loading={saving}
          onClick={async () => {
            setSaving(true);
            setError(null);
            try {
              await onSave(value);
              onClose();
            } catch (e) {
              setError(e instanceof Error ? e.message : "Couldn't save that.");
            } finally {
              setSaving(false);
            }
          }}
        >
          Save
        </wa-button>
      </div>
    </wa-drawer>
  );
}
