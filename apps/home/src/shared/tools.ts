/**
 * The tools on the home page (docs/home/design.md §5.1), used by the Worker
 * and the client alike. Nothing a request carries is ever rendered in place
 * of these values.
 *
 * Names, production origins and colours come from the suite's app registry
 * (`@workspace/accounts/apps`, which also drives the sign-in `return_to`
 * allowlist and email branding). The home-page copy (label, blurb, note,
 * About and Privacy text), the marks and the dark-scheme text colour are
 * home-only, kept here by app id.
 */
import { APPS, type AppId } from "@workspace/accounts/apps";

export type ToolId = Exclude<AppId, "home">;

/** What only the home page knows about a tool. */
interface ToolCopy {
  /** Label-tab text, shown in mono uppercase: "CARDS". */
  label: string;
  /** One line about the tool, at most 60 characters. */
  blurb: string;
  /** Optional extra line under the blurb. */
  note?: string;
  /** The tool's own favicon, copied unmodified (public/tools). */
  mark: string;
  /** A variant of the colour safe for text on the dark scheme's surfaces. */
  textDark: string;
  /** One paragraph for the About page. */
  about: string;
  /** What the tool stores, for the Privacy page. */
  stores: string;
}

export interface Tool extends ToolCopy {
  id: ToolId;
  /** Display name: "Planning Poker" (registry `name`). */
  name: string;
  /** The tool's own origin; "Open" goes to its landing page (registry `origin`). */
  origin: string;
  /** The colour as the tool uses it: dots, the tab edge, the mark plate (registry `accent`). */
  color: string;
  /** A variant of `color` safe for text on the light scheme's surfaces (registry `accentText`). */
  textLight: string;
}

const COPY: Record<ToolId, ToolCopy> = {
  poker: {
    label: "Cards",
    blurb: "Estimate together, in real time.",
    note: "No account needed for quick rooms.",
    mark: "/tools/poker.svg",
    textDark: "#a5a0fa",
    about:
      "Real-time planning poker for estimating stories as a team. Quick rooms need no account: share the link, vote, reveal. Teams sign in, share one invite link and run named sessions only their members can join.",
    stores:
      "Your teams, their members and invite links, and your team sessions. Quick rooms are not tied to an account.",
  },
  tidemark: {
    label: "Tide table",
    blurb: "A quiet reflection at each end of the working day.",
    mark: "/tools/tidemark.svg",
    textDark: "#8fba9d",
    about:
      "A few minutes at the start and end of each working day: what you mean to do, how it went, and a weekly and monthly look back. Optional reminders, and an optional AI coach that uses your own key.",
    stores:
      "Your entries and reviews, your reminder settings and, if you turn the coach on, your encrypted API key and the coach's notes.",
  },
  sandglass: {
    label: "Timer",
    blurb: "Clock in, count the day down, timesheet filled in.",
    mark: "/tools/sandglass.svg",
    textDark: "#ff8f57",
    about:
      "A personal attendance log. Clock in, see how much of the day is left, and get a pay-period timesheet that is already filled in, with your week's balance kept as you go.",
    stores: "Your work days, the times you clocked in and out, absences, tags and your schedule.",
  },
  sprintdiary: {
    label: "Notebook",
    blurb: "A team sprint diary that becomes your retrospective.",
    mark: "/tools/sprintdiary.svg",
    textDark: "#4cc4b2",
    about:
      "A shared calendar for a team's sprint. Everyone adds what happened, as it happens, marked good, neutral or bad. When the sprint ends the diary becomes the retrospective, so nobody has to remember two weeks back.",
    stores: "Your teams, their sprints and the diary entries you and your teammates write.",
  },
};

/** Every app in the registry except home, in registry order. */
export const TOOLS: readonly Tool[] = APPS.flatMap((app) =>
  app.id === "home"
    ? []
    : [
        {
          ...COPY[app.id],
          id: app.id,
          name: app.name,
          origin: app.origin,
          color: app.accent,
          textLight: app.accentText,
        },
      ],
);

export function toolById(id: string): Tool | undefined {
  return TOOLS.find((t) => t.id === id);
}
