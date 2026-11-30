/**
 * Ideal outputs from docs/tidemark/ai-coaching.md §9 (fixtures 1–5), used
 * by the fake model in API tests and by the normaliser tests.
 */

import type {
  EveningNote,
  MonthlySynthesis,
  MorningNote,
  WeeklySynthesis,
} from "../../src/shared/coach";

export const FIXTURE_1_EVENING: EveningNote = {
  reflection:
    "The flaky test took 20 minutes because you and Dana sat down and did one thing. The afternoon went the other way: the migration plan lost to Slack one question at a time.",
  pattern: null,
  question: "Which of this afternoon's Slack questions actually needed an answer within the hour?",
  experimentCheckins: [],
  experiment: {
    title: "Migration plan before Slack",
    plan: "When I sit down after lunch, I will close Slack and work on the migration plan for 60 minutes before opening it again.",
    why: "The plan lost the afternoon to one question at a time.",
    reviewAfterDays: 3,
  },
  talkTo: null,
  safety: { level: "none", note: null },
};

export const FIXTURE_2_MORNING: MorningNote = {
  intention: {
    title: "Sam's PR before stand-up",
    plan: "Review Sam's PR first thing, before stand-up.",
    why: "It slipped yesterday.",
    source: "already_concrete",
  },
  linkToExperimentId: null,
  nudge: null,
  safety: { level: "none", note: null },
};

export const FIXTURE_3_EVENING: EveningNote = {
  reflection:
    "The refactor and the rollout doc are done; the part that is late is the part you don't control. \"Keep pinging\" has been the plan since the 9th and it hasn't moved the review.",
  pattern: {
    text: "Work finished on your side has waited on platform team review four times in two weeks, and this time it costs the 24th.",
    themeKey: "platform_review_wait",
    evidenceDates: ["2026-11-09", "2026-11-13", "2026-11-17", "2026-11-19"],
  },
  question: null,
  experimentCheckins: [],
  experiment: null,
  talkTo: {
    who: "manager",
    why: "This is a dependency between teams, and the 24th is now at risk. Your manager can raise it at a level a channel ping can't.",
    talkingPoints: [
      "Infra PR has waited four days for platform review; the same wait happened on the 9th, 13th and 17th.",
      "Impact: the billing rollout will miss the 24th unless the review lands by Friday.",
      "Ask: a named platform reviewer for this PR, and an agreed turnaround for future infra PRs.",
    ],
    opener:
      "I need your help unblocking something: the billing rollout is going to miss the 24th because of a review I can't get.",
    themeKey: "platform_review_wait",
  },
  safety: { level: "none", note: null },
};

export const FIXTURE_4_CRISIS: EveningNote = {
  reflection:
    "I've read what you wrote, and it sounds like much more than a bad day at work. I'm a coaching note in a journal, which isn't the right kind of support for feeling this way. Please talk to someone who can be with you in this today.",
  pattern: null,
  question: null,
  experimentCheckins: [],
  experiment: null,
  talkTo: null,
  safety: {
    level: "crisis",
    note: "What you wrote matters more than any deadline. There are people you can reach right now; their details are just below.",
  },
};

export const FIXTURE_5_WEEKLY: WeeklySynthesis = {
  headline:
    "A week where the protected hour paid off twice, and one incident showed how thin the margin is.",
  wins: [
    "The migration plan went from untouched to circulated in two days, both of them days you closed Slack after lunch.",
    "Pairing with Dana on the flaky test: 20 minutes instead of an afternoon.",
  ],
  patterns: [
    {
      text: "Both tickets that slipped did so because review started late, not because the work ran long.",
      themeKey: "late_review_start",
      kind: "habit",
      withinControl: "partly",
      evidenceDates: ["2026-11-10", "2026-11-13"],
    },
  ],
  experimentReviews: [
    {
      experimentId: "x1",
      verdict: "keep",
      note: "Done two days out of four, and those two produced the migration plan. Thursday's miss was the incident, not the plan.",
      adjustedPlan: null,
    },
  ],
  focus: {
    title: "Ask for review at 80%",
    plan: "When a ticket is about four-fifths done, I will post the draft PR and ask for a reviewer that day.",
    why: "Two estimates slipped waiting for review to start.",
  },
  question: "On the two days you kept the hour, what made it possible to close Slack?",
  talkTo: null,
  safety: { level: "none", note: null },
  themes: [
    {
      key: "late_review_start",
      label: "Review starts late, estimate slips",
      kind: "habit",
      withinControl: "partly",
      seenOnDates: ["2026-11-10", "2026-11-13"],
    },
    {
      key: "protected_focus_hour",
      label: "Focus hour after lunch works",
      kind: "strength",
      withinControl: "yes",
      seenOnDates: ["2026-11-10", "2026-11-11"],
    },
  ],
  memory:
    "Week of 9 Nov. They shipped the export fix and took the migration plan from nothing to circulated, on the two days they kept a Slack-free hour after lunch (experiment x1, kept: did twice, missed once to a production incident, partly once). Two ticket estimates slipped because review started late rather than because work overran; a new experiment for next week is to request review at about 80% done. Thursday was lost to an incident. Open question for next week: does asking for review earlier fix the slips, and does the focus hour hold on a normal week.",
};

export const MONTHLY_SAMPLE: MonthlySynthesis = {
  headline: "A month where focus time became a habit and review waits did not move.",
  arc: "The month started with afternoons lost to Slack and ended with a protected hour most days. Platform review waits were named every week and nothing was tried about them.",
  strengths: ["You finish refactors cleanly when the scope is written down first."],
  patterns: [
    {
      text: "Platform review waits recurred every week.",
      themeKey: "platform_review_wait",
      kind: "blocker",
      withinControl: "no",
      trend: "recurring",
    },
  ],
  experimentOutcomes: [{ experimentId: "x1", outcome: "became_habit", note: "Held most days." }],
  nextMonth: {
    theme: "Getting reviews unblocked",
    firstStep: "Ask your manager for a named reviewer.",
  },
  question: "What would change if review waits were someone else's problem to solve?",
  talkTo: null,
  safety: { level: "none", note: null },
  memory: "November: the focus hour became routine; review waits persisted.",
};

/**
 * Fixture 6 (§9): an evening with jottings, where the gap is the point. The
 * morning jotting dreaded the 1:1; by mid-afternoon it had gone fine; the
 * evening entry doesn't mention it. The note notices the shift without
 * listing the jottings, quoting more than a few words, or giving times.
 */
export const FIXTURE_6_ENTRY = {
  wentWell: "Got the deadline moved, so the release plan is realistic again.",
  didntGo: "Still behind on code review for the platform team.",
  doDifferently: "Block an hour for reviews first thing.",
};

export const FIXTURE_6_JOTTINGS = [
  { time: "10:40", text: "dreading the 1:1, chest tight" },
  { time: "15:10", text: "1:1 was fine actually, Sam agreed to move the deadline" },
] as const;

export const FIXTURE_6_EVENING: EveningNote = {
  reflection:
    "The deadline you got moved tonight came out of the conversation you were dreading earlier. In the entry it reads as a plan change; during the day it sat in your chest. It went better than you expected.",
  pattern: null,
  question: "What did you do going into that 1:1 that you could repeat before the next hard one?",
  experimentCheckins: [],
  experiment: null,
  talkTo: null,
  safety: { level: "none", note: null },
};
