/**
 * Tag management (route /tags). Concept
 * §3 "Tags": list with colour, icon, use count and total lost time;
 * create, rename, recolour, change icon, reorder, archive (archived tags
 * stay in history and stats but leave the chip row) and merge. Lunch is
 * built in: it can be renamed but not archived or merged away.
 */

import "../styles/stats.css";
import type WaRadioGroup from "@awesome.me/webawesome/dist/components/radio-group/radio-group.js";
import { useState } from "react";
import type { TagDto } from "../../shared/api";
import type { TagUsageDto } from "../../shared/api/stats";
import { type DisplayPrefs, TAG_COLORS, TAG_NAME_MAX, type TagColor } from "../../shared/domain";
import { TAG_ICONS } from "../../shared/stats/icons";
import { Dialog, EmptyState, LoadError, PageHeader, SkeletonCards } from "../components/ui";
import { cssVars, hoursText, plural, TAG_COLOR_NAMES } from "../features/stats/format";
import {
  useCreateTag,
  useMergeTag,
  useReorderTags,
  useTagUsage,
  useUpdateTag,
} from "../features/stats/queries";
import { usePageTitle } from "../hooks/usePageTitle";
import { ApiError, errorMessage } from "../lib/api";
import { useMeData, useTags } from "../lib/queries";
import { showToast } from "../lib/toast";

type HoursPrefs = Pick<DisplayPrefs, "hoursFormat" | "decimalPlaces">;

type Editing = { mode: "create" } | { mode: "edit"; tag: TagDto } | null;

export function TagsPage() {
  usePageTitle("Tags");
  const tags = useTags();
  const usage = useTagUsage();
  const reorder = useReorderTags();
  const [editing, setEditing] = useState<Editing>(null);
  const [merging, setMerging] = useState<TagDto | null>(null);

  const list = tags.data ?? [];
  const active = list.filter((t) => !t.archived);
  const archived = list.filter((t) => t.archived);
  const usageOf = (id: string) => usage.data?.find((u) => u.tagId === id);

  const move = (index: number, by: -1 | 1) => {
    const ids = active.map((t) => t.id);
    const j = index + by;
    const a = ids[index];
    const b = ids[j];
    if (a === undefined || b === undefined) return;
    ids[index] = b;
    ids[j] = a;
    reorder.mutate(ids, {
      onError: (e) => showToast(`Couldn't reorder: ${errorMessage(e)}`, "circle-info"),
    });
  };

  return (
    <div className="wa-stack wa-gap-l sg-stats-page">
      <PageHeader eyebrow="Settings" title="Tags">
        <p className="wa-body-m sg-quiet">
          Why you were away. Tags power "lost time by tag" in Stats.
        </p>
        <div className="wa-cluster wa-gap-xs">
          <wa-button variant="brand" size="s" onClick={() => setEditing({ mode: "create" })}>
            <wa-icon slot="start" name="plus"></wa-icon>
            New tag
          </wa-button>
        </div>
      </PageHeader>

      {tags.isPending ? (
        <SkeletonCards count={2} />
      ) : tags.isError ? (
        <LoadError message="Couldn't load your tags." onRetry={() => void tags.refetch()} />
      ) : (
        <>
          <wa-card>
            {active.length === 0 ? (
              <EmptyState icon="tag">
                No active tags. Create one to start sorting time away.
              </EmptyState>
            ) : (
              <ul className="sg-stats-taglist" aria-label="Active tags">
                {active.map((t, i) => (
                  <TagRow
                    key={t.id}
                    tag={t}
                    usage={usageOf(t.id)}
                    usageLoaded={usage.isSuccess}
                    onEdit={() => setEditing({ mode: "edit", tag: t })}
                    onUp={i > 0 ? () => move(i, -1) : null}
                    onDown={i < active.length - 1 ? () => move(i, 1) : null}
                  />
                ))}
              </ul>
            )}
          </wa-card>

          {archived.length > 0 ? (
            <wa-details summary={`Archived (${archived.length})`}>
              <p className="wa-body-s sg-quiet">
                Archived tags stay in history and stats but leave the chip row.
              </p>
              <ul className="sg-stats-taglist" aria-label="Archived tags">
                {archived.map((t) => (
                  <TagRow
                    key={t.id}
                    tag={t}
                    usage={usageOf(t.id)}
                    usageLoaded={usage.isSuccess}
                    onEdit={() => setEditing({ mode: "edit", tag: t })}
                    onUp={null}
                    onDown={null}
                  />
                ))}
              </ul>
            </wa-details>
          ) : null}
        </>
      )}

      <TagDialog
        editing={editing}
        allTags={list}
        onClose={() => setEditing(null)}
        onMerge={(t) => {
          setEditing(null);
          setMerging(t);
        }}
      />
      <MergeDialog source={merging} allTags={list} onClose={() => setMerging(null)} />
    </div>
  );
}

function TagChip({ tag }: { tag: Pick<TagDto, "icon" | "color"> }) {
  return (
    <span
      className="sg-stats-chip"
      style={cssVars({ "--sg-stats-color": `var(--sg-${tag.color})` })}
    >
      <wa-icon name={tag.icon}></wa-icon>
    </span>
  );
}

function usageText(u: TagUsageDto | undefined, loaded: boolean, prefs: HoursPrefs): string {
  if (!loaded) return "";
  if (!u || u.uses === 0) return "Not used yet";
  const parts = [plural(u.uses, "use")];
  parts.push(u.lostMs > 0 ? `${hoursText(u.lostMs, prefs)} lost` : "no time lost");
  if (u.shortfallMs > 0) parts.push(`${hoursText(u.shortfallMs, prefs)} short`);
  return parts.join(" · ");
}

function TagRow({
  tag,
  usage,
  usageLoaded,
  onEdit,
  onUp,
  onDown,
}: {
  tag: TagDto;
  usage: TagUsageDto | undefined;
  usageLoaded: boolean;
  onEdit: () => void;
  onUp: (() => void) | null;
  onDown: (() => void) | null;
}) {
  const prefs = useMeData().settings.display;
  return (
    <li className="sg-stats-tagrow wa-flank wa-gap-s" data-tag={tag.name}>
      <TagChip tag={tag} />
      <div className="wa-split wa-gap-s">
        <div className="wa-stack wa-gap-3xs">
          <span className="wa-cluster wa-gap-2xs">
            <strong className="wa-body-m">{tag.name}</strong>
            {tag.builtin === "lunch" ? (
              <wa-badge variant="neutral" appearance="outlined">
                Built in
              </wa-badge>
            ) : null}
          </span>
          <span className="wa-body-s sg-stats-usage">{usageText(usage, usageLoaded, prefs)}</span>
        </div>
        <div className="wa-cluster wa-gap-3xs">
          {onUp || onDown ? (
            <>
              <wa-button
                size="s"
                appearance="plain"
                variant="neutral"
                disabled={!onUp}
                onClick={() => onUp?.()}
              >
                <wa-icon name="arrow-up" label={`Move ${tag.name} up`}></wa-icon>
              </wa-button>
              <wa-button
                size="s"
                appearance="plain"
                variant="neutral"
                disabled={!onDown}
                onClick={() => onDown?.()}
              >
                <wa-icon name="arrow-down" label={`Move ${tag.name} down`}></wa-icon>
              </wa-button>
            </>
          ) : null}
          <wa-button size="s" appearance="outlined" variant="neutral" onClick={onEdit}>
            <wa-icon slot="start" name="pen"></wa-icon>
            Edit<span className="wa-visually-hidden"> {tag.name}</span>
          </wa-button>
        </div>
      </div>
    </li>
  );
}

function radioValue(e: Event): string {
  return String((e.target as WaRadioGroup).value ?? "");
}

const iconLabel = (name: string) => name.replace(/-/g, " ");

function TagDialog({
  editing,
  allTags,
  onClose,
  onMerge,
}: {
  editing: Editing;
  allTags: readonly TagDto[];
  onClose: () => void;
  onMerge: (tag: TagDto) => void;
}) {
  const open = editing !== null;
  const tag = editing?.mode === "edit" ? editing.tag : null;
  // Re-seed the form each time the dialog opens for another tag.
  const seedKey = editing === null ? "closed" : (tag?.id ?? "new");
  return (
    <Dialog
      open={open}
      label={tag ? `Edit ${tag.name}` : "New tag"}
      onClose={onClose}
      className="sg-stats-dialog"
    >
      {open ? (
        <TagForm key={seedKey} tag={tag} allTags={allTags} onDone={onClose} onMerge={onMerge} />
      ) : null}
    </Dialog>
  );
}

function TagForm({
  tag,
  allTags,
  onDone,
  onMerge,
}: {
  tag: TagDto | null;
  allTags: readonly TagDto[];
  onDone: () => void;
  onMerge: (tag: TagDto) => void;
}) {
  const unused = TAG_COLORS.find((c) => !allTags.some((t) => !t.archived && t.color === c));
  const [name, setName] = useState(tag?.name ?? "");
  const [color, setColor] = useState<TagColor>(tag?.color ?? unused ?? "tag-6");
  const [icon, setIcon] = useState(tag?.icon ?? "ellipsis");
  const [error, setError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const create = useCreateTag();
  const update = useUpdateTag();
  const busy = create.isPending || update.isPending;
  const isLunch = tag?.builtin === "lunch";

  const fail = (e: unknown) => {
    if (e instanceof ApiError && e.fields?.name) {
      setNameError(e.message);
      return;
    }
    setError(errorMessage(e));
  };

  const submit = () => {
    const trimmed = name.trim();
    setError(null);
    setNameError(null);
    if (trimmed === "") return setNameError("Give the tag a name.");
    const clash = allTags.find(
      (t) =>
        t.id !== tag?.id &&
        t.name.localeCompare(trimmed, undefined, { sensitivity: "accent" }) === 0,
    );
    if (clash) {
      return setNameError(
        `There's already a tag called ${clash.name}${clash.archived ? " (archived)" : ""}.`,
      );
    }
    if (tag) {
      update.mutate(
        { id: tag.id, name: trimmed, color, icon },
        { onSuccess: onDone, onError: fail },
      );
    } else {
      create.mutate({ name: trimmed, color, icon }, { onSuccess: onDone, onError: fail });
    }
  };

  const setArchived = (archived: boolean) => {
    if (!tag) return;
    update.mutate(
      { id: tag.id, archived },
      {
        onSuccess: onDone,
        onError: fail,
      },
    );
  };

  return (
    <form
      className="wa-stack wa-gap-l"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      {error ? (
        <wa-callout variant="warning" appearance="filled-outlined" size="s" role="alert">
          <wa-icon slot="icon" name="circle-info"></wa-icon>
          {error}
        </wa-callout>
      ) : null}
      <wa-input
        label="Name"
        value={name}
        maxlength={TAG_NAME_MAX}
        required
        autofocus
        hint={nameError ?? (isLunch ? "Lunch is built in: rename it freely." : "")}
        {...(nameError ? { className: "sg-invalid" } : {})}
        onInput={(e) => setName((e.target as HTMLInputElement).value)}
      ></wa-input>

      <wa-radio-group
        label="Colour"
        orientation="horizontal"
        value={color}
        className="sg-stats-icon-grid"
        onChange={(e) => {
          const v = radioValue(e);
          if ((TAG_COLORS as readonly string[]).includes(v)) setColor(v as TagColor);
        }}
      >
        {TAG_COLORS.map((c) => (
          <wa-radio key={c} value={c} appearance="button" size="s">
            <span
              className="sg-stats-swatch"
              style={cssVars({ "--sg-stats-color": `var(--sg-${c})` })}
              aria-hidden="true"
            ></span>
            <span className="wa-visually-hidden">{TAG_COLOR_NAMES[c]}</span>
          </wa-radio>
        ))}
      </wa-radio-group>

      <wa-radio-group
        label="Icon"
        orientation="horizontal"
        value={icon}
        className="sg-stats-icon-grid"
        onChange={(e) => {
          const v = radioValue(e);
          if (TAG_ICONS.includes(v)) setIcon(v);
        }}
      >
        {TAG_ICONS.map((name) => (
          <wa-radio key={name} value={name} appearance="button" size="s">
            <wa-icon name={name} label={iconLabel(name)}></wa-icon>
          </wa-radio>
        ))}
      </wa-radio-group>

      <div className="wa-cluster wa-gap-s">
        <span className="wa-body-s sg-quiet">Preview</span>
        <TagChip tag={{ icon, color }} />
        <span className="wa-body-m">{name.trim() || "Tag name"}</span>
      </div>

      <div className="wa-split wa-gap-s">
        <div className="wa-cluster wa-gap-xs">
          {tag && !isLunch ? (
            <>
              <wa-button
                size="s"
                appearance="outlined"
                variant="neutral"
                disabled={busy}
                onClick={() => setArchived(!tag.archived)}
              >
                <wa-icon slot="start" name={tag.archived ? "box-open" : "box-archive"}></wa-icon>
                {tag.archived ? "Unarchive" : "Archive"}
              </wa-button>
              <wa-button
                size="s"
                appearance="outlined"
                variant="neutral"
                disabled={busy}
                onClick={() => onMerge(tag)}
              >
                <wa-icon slot="start" name="code-merge"></wa-icon>
                Merge…
              </wa-button>
            </>
          ) : null}
        </div>
        <div className="wa-cluster wa-gap-xs">
          <wa-button appearance="plain" variant="neutral" onClick={onDone}>
            Cancel
          </wa-button>
          <wa-button type="submit" variant="brand" loading={busy}>
            {tag ? "Save" : "Create tag"}
          </wa-button>
        </div>
      </div>
    </form>
  );
}

function MergeDialog({
  source,
  allTags,
  onClose,
}: {
  source: TagDto | null;
  allTags: readonly TagDto[];
  onClose: () => void;
}) {
  const merge = useMergeTag();
  const [into, setInto] = useState("");
  const [error, setError] = useState<string | null>(null);
  const targets = allTags.filter((t) => t.id !== source?.id);
  const target = targets.find((t) => t.id === into);
  const close = () => {
    setInto("");
    setError(null);
    onClose();
  };
  return (
    <Dialog
      open={source !== null}
      label={source ? `Merge ${source.name}` : "Merge"}
      onClose={close}
      footer={
        <>
          <wa-button appearance="plain" variant="neutral" onClick={close}>
            Cancel
          </wa-button>
          <wa-button
            variant="brand"
            disabled={!target || merge.isPending}
            loading={merge.isPending}
            onClick={() => {
              if (!source || !target) return;
              merge.mutate(
                { id: source.id, into: target.id },
                {
                  onSuccess: close,
                  onError: (e) => setError(errorMessage(e)),
                },
              );
            }}
          >
            Merge
          </wa-button>
        </>
      }
    >
      {source ? (
        <div className="wa-stack wa-gap-m">
          <p className="wa-body-m">
            Every absence and early leave tagged {source.name} moves to the tag you pick, and{" "}
            {source.name} goes away. This can't be undone.
          </p>
          {error ? (
            <wa-callout variant="warning" appearance="filled-outlined" size="s" role="alert">
              <wa-icon slot="icon" name="circle-info"></wa-icon>
              {error}
            </wa-callout>
          ) : null}
          <wa-select
            label="Merge into"
            value={into}
            placeholder="Pick a tag"
            onChange={(e) => setInto(String((e.target as HTMLSelectElement).value ?? ""))}
          >
            {targets.map((t) => (
              <wa-option key={t.id} value={t.id}>
                {t.name}
                {t.archived ? " (archived)" : ""}
              </wa-option>
            ))}
          </wa-select>
        </div>
      ) : null}
    </Dialog>
  );
}
