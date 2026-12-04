import { computed, signal } from "@angular/core";
import { vi } from "vitest";
import { POINTS } from "../app/kinds/core";
import type { HistoryEntry, Player, RoomEnd } from "../app/services/room.service";
import { roundBallots } from "../app/services/room-logic";
import {
  isAnonymous,
  missingSettings,
  optionLabels,
  optionsOf,
  type ResolvedKind,
  type Settings,
  type SettingValue,
  summarize,
} from "../app/shared/kind";
import { kindDeadline } from "../app/shared/kind-room";
import type { TeamKindDto } from "../app/shared/team-api";

/** Writable-signal stand-in for RoomService, for component tests. */
export function createRoomServiceStub() {
  const connected = signal(true);
  const serverReady = signal(true);
  const votes = signal<Record<string, string>>({});
  const uniquePlayers = signal<Player[]>([]);
  // The kind and what RoomService derives from it, through the same functions
  const kind = signal<ResolvedKind>(POINTS);
  const settings = signal<Settings>({});
  const ballots = computed(() => roundBallots(kind(), settings(), votes(), uniquePlayers()));
  const phase = signal<"voting" | "revealed">("voting");
  const timerState = signal<"idle" | "running" | "paused">("idle");
  const timerEndTime = signal<number | null>(null);
  const deadline = computed(() => kindDeadline(kind(), timerState(), timerEndTime()));
  return {
    phase,
    votes,
    uniquePlayers,
    kind,
    pickedKind: kind,
    /** RoomService derives it from the doc; tests set it (true: the room never picked a kind). */
    usingDefaultKind: signal(true),
    settings,
    kindRev: signal(0),
    options: computed(() => optionsOf(kind(), settings())),
    labels: computed(() => optionLabels(kind(), settings())),
    missingSettings: computed(() => missingSettings(kind(), settings())),
    anonymous: computed(() => isAnonymous(kind(), settings())),
    ballots,
    summary: computed(() => summarize(kind(), settings(), Object.values(ballots()))),
    connected,
    serverReady,
    serverOutdated: signal(false),
    canAskServer: computed(() => connected() && serverReady()),
    storyName: signal(""),
    isObserver: signal(false),
    timerState,
    timerEndTime,
    kindDeadline: deadline,
    ballotLocked: computed(() => !!kind().timer && phase() === "voting" && deadline() === null),
    timerRemainingOnPause: signal(0),
    timerDuration: signal(60),
    timerVisible: signal(false),
    serverOffset: signal(0),
    myPeerId: signal("me"),
    resolvedHistory: signal<HistoryEntry[]>([]),
    onlineCount: signal(0),
    ended: signal<RoomEnd | null>(null),
    failedAttempts: signal(0),
    connect: vi.fn<(code: string, name: string) => void>(),
    connectTo: vi.fn<(roomName: string, name: string) => void>(),
    disconnect: vi.fn<() => void>(),
    vote: vi.fn<(value: string) => void>(),
    clearVote: vi.fn<() => void>(),
    selectKind: vi.fn<(kind: ResolvedKind, rev?: number) => void>(),
    setKindList: vi.fn<(list: readonly TeamKindDto[]) => void>(),
    setSetting: vi.fn<(key: string, value: SettingValue) => void>(),
    toggleTimerVisible: vi.fn<() => void>(),
    revealVotes: vi.fn<() => void>(),
    resetRound: vi.fn<() => void>(),
    newRound: vi.fn<() => void>(),
    resetTimer: vi.fn<() => void>(),
    pauseTimer: vi.fn<() => void>(),
    startTimer: vi.fn<() => void>(),
    startKindTimer: vi.fn<() => void>(),
    adjustDuration: vi.fn<(delta: number) => void>(),
    updateHistoryStory: vi.fn<(timestamp: number, story: string) => void>(),
    deleteHistoryEntry: vi.fn<(timestamp: number) => void>(),
    toggleObserver: vi.fn<() => void>(),
    updateStoryName: vi.fn<(name: string) => void>(),
  };
}

export type RoomServiceStub = ReturnType<typeof createRoomServiceStub>;
