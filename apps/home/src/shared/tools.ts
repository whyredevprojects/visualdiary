/**
 * The tool registry (docs/home/design.md §5.1): the only source of tool
 * names, colours, origins and marks on any page of the home app, used by the
 * Worker and the client alike. Nothing a request carries is ever rendered in
 * place of these values.
 *
 * Kept local for now. The suite-wide app registry planned in
 * docs/accounts/central-login-plan.md §2.4 (`packages/accounts/src/apps.ts`,
 * which also drives the sign-in `return_to` allowlist) will very likely
 * replace the `id`, `name` and `origin` fields here once it lands; the
 * home-page copy (label, blurb, note) and the text colours stay home-only.
 */

export type ToolId = "poker" | "tidemark" | "sandglass" | "sprintdiary";

export interface Tool {
  id: ToolId;
  /** Display name: "Planning Poker". */
  name: string;
  /** Label-tab text, shown in mono uppercase: "CARDS". */
  label: string;
  /** One line about the tool, at most 60 characters. */
  blurb: string;
  /** Optional extra line under the blurb. */
  note?: string;
  /** The tool's own origin; "Open" goes to its landing page. */
  origin: string;
  /** The tool's own favicon, copied unmodified (public/tools). */
  mark: string;
  /** The colour as the tool uses it: dots, the tab edge, the mark plate. */
  color: string;
  /** A variant of `color` safe for text on the light scheme's surfaces. */
  textLight: string;
  /** A variant of `color` safe for text on the dark scheme's surfaces. */
  textDark: string;
  /** One paragraph for the About page. */
  about: string;
  /** What the tool stores, for the Privacy page. */
  stores: string;
}

export const TOOLS: readonly Tool[] = [
  {
    id: "poker",
    name: "Planning Poker",
    label: "Cards",
    blurb: "Estimate together, in real time.",
    note: "No account needed for quick rooms.",
    origin: "https://poker.deskdrawer.work",
    mark: "/tools/poker.svg",
    color: "#4f46e5",
    textLight: "#4f46e5",
    textDark: "#a5a0fa",
    about:
      "Real-time planning poker for estimating stories as a team. Quick rooms need no account: share the link, vote, reveal. Teams sign in, share one invite link and run named sessions only their members can join.",
    stores:
      "Your teams, their members and invite links, and your team sessions. Quick rooms are not tied to an account.",
  },
  {
    id: "tidemark",
    name: "Tidemark",
    label: "Tide table",
    blurb: "A quiet reflection at each end of the working day.",
    origin: "https://tidemark.deskdrawer.work",
    mark: "/tools/tidemark.svg",
    color: "#487a5a",
    textLight: "#356246",
    textDark: "#8fba9d",
    about:
      "A few minutes at the start and end of each working day: what you mean to do, how it went, and a weekly and monthly look back. Optional reminders, and an optional AI coach that uses your own key.",
    stores:
      "Your entries and reviews, your reminder settings and, if you turn the coach on, your encrypted API key and the coach's notes.",
  },
  {
    id: "sandglass",
    name: "Sandglass",
    label: "Timer",
    blurb: "Clock in, count the day down, timesheet filled in.",
    origin: "https://sandglass.deskdrawer.work",
    mark: "/tools/sandglass.svg",
    color: "#f86505",
    textLight: "#a83c00",
    textDark: "#ff8f57",
    about:
      "A personal attendance log. Clock in, see how much of the day is left, and get a pay-period timesheet that is already filled in, with your week's balance kept as you go.",
    stores: "Your work days, the times you clocked in and out, absences, tags and your schedule.",
  },
  {
    id: "sprintdiary",
    name: "Sprint Diary",
    label: "Notebook",
    blurb: "A team sprint diary that becomes your retrospective.",
    origin: "https://sprintdiary.deskdrawer.work",
    mark: "/tools/sprintdiary.svg",
    color: "#1f9e8c",
    textLight: "#0a6f61",
    textDark: "#4cc4b2",
    about:
      "A shared calendar for a team's sprint. Everyone adds what happened, as it happens, marked good, neutral or bad. When the sprint ends the diary becomes the retrospective, so nobody has to remember two weeks back.",
    stores: "Your teams, their sprints and the diary entries you and your teammates write.",
  },
];

export function toolById(id: string): Tool | undefined {
  return TOOLS.find((t) => t.id === id);
}
