import { computed, signal } from "@angular/core";
import { vi } from "vitest";
import { POINTS } from "../app/kinds/core";
import type {
  CheckOutcome,
  CheckPhase,
  HistoryEntry,
  Player,
  RoomEnd,
  RoomMode,
} from "../app/services/room.service";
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
  return {
    phase: signal<"voting" | "revealed">("voting"),
    votes,
    uniquePlayers,
    kind,
    pickedKind: kind,
    settings,
    labs: signal(false),
    kindRev: signal(0),
    options: computed(() => optionsOf(kind(), settings())),
    labels: computed(() => optionLabels(kind(), settings())),
    missingSettings: computed(() => missingSettings(kind(), settings())),
    anonymous: computed(() => isAnonymous(kind(), settings())),
    ballots,
    summary: computed(() => summarize(kind(), settings(), Object.values(ballots()))),
    checkPlayers: signal<Player[]>([]),
    checkPhase: signal<CheckPhase>("setup"),
    connected,
    serverReady,
    serverOutdated: signal(false),
    canRequestChecks: computed(() => connected() && serverReady()),
    storyName: signal(""),
    isObserver: signal(false),
    mode: signal<RoomMode>("points"),
    timerState: signal<"idle" | "running" | "paused">("idle"),
    timerEndTime: signal<number | null>(null),
    timerRemainingOnPause: signal(0),
    timerDuration: signal(60),
    timerVisible: signal(false),
    checkStartedAt: signal<number | null>(null),
    checkOutcome: signal<CheckOutcome | null>(null),
    serverOffset: signal(0),
    myPeerId: signal("me"),
    itemUrl: signal(""),
    resolvedHistory: signal<HistoryEntry[]>([]),
    skipNotice: signal<string | null>(null),
    joinedMidCheck: signal(false),
    amConfident: signal(false),
    onlineCount: signal(0),
    ended: signal<RoomEnd | null>(null),
    failedAttempts: signal(0),
    connect: vi.fn<(code: string, name: string) => void>(),
    connectTo: vi.fn<(roomName: string, name: string, stateKey?: string) => void>(),
    disconnect: vi.fn<() => void>(),
    vote: vi.fn<(value: string) => void>(),
    clearVote: vi.fn<() => void>(),
    selectKind: vi.fn<(kind: ResolvedKind, rev?: number) => void>(),
    setKindList: vi.fn<(list: readonly TeamKindDto[]) => void>(),
    setSetting: vi.fn<(key: string, value: SettingValue) => void>(),
    toggleLabs: vi.fn<() => void>(),
    toggleTimerVisible: vi.fn<() => void>(),
    revealVotes: vi.fn<() => void>(),
    resetRound: vi.fn<() => void>(),
    newRound: vi.fn<() => void>(),
    resetTimer: vi.fn<() => void>(),
    pauseTimer: vi.fn<() => void>(),
    startTimer: vi.fn<() => void>(),
    adjustDuration: vi.fn<(delta: number) => void>(),
    updateHistoryStory: vi.fn<(timestamp: number, story: string) => void>(),
    deleteHistoryEntry: vi.fn<(timestamp: number) => void>(),
    toggleObserver: vi.fn<() => void>(),
    setMode: vi.fn<(mode: RoomMode) => void>(),
    startCheck: vi.fn<() => void>(),
    cancelCheck: vi.fn<() => void>(),
    skipItem: vi.fn<() => void>(),
    nextItem: vi.fn<() => void>(),
    setConfident: vi.fn<(confident: boolean) => void>(),
    updateStoryName: vi.fn<(name: string) => void>(),
    updateItemUrl: vi.fn<(url: string) => void>(),
  };
}

export type RoomServiceStub = ReturnType<typeof createRoomServiceStub>;
