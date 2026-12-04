import { computed, DestroyRef, Injectable, InjectionToken, inject, signal } from "@angular/core";
import YProvider from "y-partyserver/provider";
import type { Awareness } from "y-protocols/awareness";
import * as Y from "yjs";
import { environment } from "../../environments/environment";
import { POINTS } from "../kinds/core";
import {
  CHECK_KEY,
  type CheckAction,
  type CheckState,
  type ClientMessage,
  CONFIDENCE_MAP,
  checkPhase,
  type HistoryEntry,
  ITEM_URL_KEY,
  MODE_KEY,
  normaliseCheck,
  parseServerMessage,
  type RoomMode,
} from "../shared/confidence-protocol";
import {
  CUSTOM_KIND_PREFIX,
  isAnonymous,
  missingSettings,
  optionLabels,
  optionsOf,
  parseSettings,
  type ResolvedKind,
  type SettingValue,
  summarize,
} from "../shared/kind";
import {
  KIND_KEY,
  KIND_REV_KEY,
  LABS_KEY,
  PROMOTED_KINDS,
  roomKind,
  roundEntry,
  SETTINGS_KEY,
  STAGE_KEY,
} from "../shared/kind-room";
import { anonymousRoomName, CLOSE_CODES, PARTY, type TeamKindDto } from "../shared/team-api";
import {
  confidencePlayers,
  confidentIdsForRound,
  type Player,
  pointPlayers,
  resolveHistory,
  roundBallots,
} from "./room-logic";

export type { Player } from "./room-logic";

/** The parts of y-partyserver's `YProvider` that RoomService uses. */
export interface ProviderLike {
  readonly awareness: Awareness;
  on(event: "status", cb: (e: { status: string }) => void): void;
  on(event: "synced", cb: (synced: boolean) => void): void;
  on(event: "custom-message", cb: (raw: string) => void): void;
  /** Every WebSocket close, before the provider schedules a reconnect. */
  on(event: "connection-close", cb: (e: CloseEvent | null) => void): void;
  sendMessage(msg: string): void;
  /** Closes the socket and stops reconnecting (the doc and awareness stay). */
  disconnect(): void;
  destroy(): void;
}

/**
 * Why the server ended this client's connection for good (team rooms only): the session was
 * closed or its team deleted, the user left or was removed, or no signed-in user reached it.
 */
export type RoomEnd = "closed" | "removed" | "unauthorized";

const END_BY_CLOSE_CODE: ReadonlyMap<number, RoomEnd> = new Map([
  [CLOSE_CODES.sessionClosed, "closed"],
  [CLOSE_CODES.removed, "removed"],
  [CLOSE_CODES.unauthorized, "unauthorized"],
]);

export type YProviderFactory = (
  host: string,
  room: string,
  doc: Y.Doc,
  opts: { party: string },
) => ProviderLike;

/** Creates the realtime provider; tests swap in a fake that opens no WebSocket. */
export const Y_PROVIDER_FACTORY = new InjectionToken<YProviderFactory>("Y_PROVIDER_FACTORY", {
  providedIn: "root",
  factory: () => (host, room, doc, opts) => new YProvider(host, room, doc, opts),
});

export type {
  CheckAttempt,
  CheckOutcome,
  CheckPhase,
  CheckState,
  HistoryEntry,
  RoomMode,
} from "../shared/confidence-protocol";
export { CHECK_DURATION_MS } from "../shared/confidence-protocol";

@Injectable({ providedIn: "root" })
export class RoomService {
  private doc: Y.Doc | null = null;
  private provider: ProviderLike | null = null;
  private destroyRef = inject(DestroyRef);
  private createProvider = inject(Y_PROVIDER_FACTORY);

  readonly storyName = signal("");
  readonly phase = signal<"voting" | "revealed">("voting");
  readonly votes = signal<Record<string, string>>({});
  private readonly players = signal<Player[]>([]);
  /** peerId → last known display name, persisted in Yjs so departed voters stay labeled. */
  private readonly peerNames = signal<Record<string, string>>({});
  readonly timerDuration = signal(60);
  readonly timerEndTime = signal<number | null>(null);
  readonly timerState = signal<"idle" | "running" | "paused">("idle");
  readonly timerRemainingOnPause = signal(0);
  readonly timerVisible = signal(false);

  // --- The voting kind (see shared/kind.ts). Stored resolved in the doc, so every client plays
  // the same rules; whatever isn't a kind this client can play reads as point voting. ---
  private readonly kindRaw = signal<unknown>(undefined);
  private readonly stageRaw = signal<unknown>(undefined);
  private readonly settingsRaw = signal<unknown>(undefined);
  /** Whether the room shows plugin kinds. */
  readonly labs = signal(false);
  /**
   * The `rev` of the saved voting type the room picked (`TeamKindDto.rev`), 0 for any other kind.
   * New Round takes a newer version of it from `kindList` (custom-kinds-ux.md, section 6).
   */
  readonly kindRev = signal(0);
  /** The saved types this client's picker offers, newest versions (see `setKindList`). */
  private kindList: readonly TeamKindDto[] = [];
  /** The kind the room picked. Missing in the doc (older rooms) = point voting. */
  readonly pickedKind = computed(() => {
    const kind = roomKind(this.kindRaw());
    return !kind || kind.id === POINTS.id ? POINTS : kind;
  });
  /** The kind being played: the picked one, or the one its `next` rules led to. */
  readonly kind = computed(() => {
    const picked = this.pickedKind();
    return picked === POINTS ? picked : (roomKind(this.stageRaw()) ?? picked);
  });
  readonly settings = computed(() => parseSettings(this.kind(), this.settingsRaw()));
  readonly options = computed(() => optionsOf(this.kind(), this.settings()));
  /** Vote value → the option's text. */
  readonly labels = computed(() => optionLabels(this.kind(), this.settings()));
  /** Labels of the settings to fill in before the round can be voted on. */
  readonly missingSettings = computed(() => missingSettings(this.kind(), this.settings()));
  /** The round never says who voted what. */
  readonly anonymous = computed(() => isAnonymous(this.kind(), this.settings()));
  /** peerId → vote, for the votes that count (see `roundBallots`). */
  readonly ballots = computed(() =>
    roundBallots(this.kind(), this.settings(), this.votes(), this.uniquePlayers()),
  );
  readonly summary = computed(() =>
    summarize(this.kind(), this.settings(), Object.values(this.ballots())),
  );

  // --- Confidence check state (mirrored from the doc; `mode`/`check` are server-written) ---
  /** Missing in the doc (older rooms) = point voting. */
  readonly mode = signal<RoomMode>("points");
  readonly itemUrl = signal("");
  private readonly check = signal<CheckState | null>(null);
  readonly checkRound = computed(() => this.check()?.round ?? 0);
  /** Server-clock start of the current round. */
  readonly checkStartedAt = computed(() => this.check()?.startedAt ?? null);
  readonly checkOutcome = computed(() => this.check()?.outcome ?? null);
  readonly checkLog = computed(() => this.check()?.log ?? []);
  readonly checkPhase = computed(() => checkPhase(this.mode(), this.check()));
  /** peerId → round number in which that peer marked themselves confident. */
  private readonly confidenceRaw = signal<Record<string, number>>({});
  /** Estimated server clock minus local clock, in ms (from the server's `time` messages). */
  readonly serverOffset = signal(0);
  /** Local-only, short-lived message after this client skipped an item. */
  readonly skipNotice = signal<string | null>(null);
  private skipNoticeTimer: ReturnType<typeof setTimeout> | null = null;
  /** True when this client first saw the current round already running (joined mid-check). */
  readonly joinedMidCheck = signal(false);
  /** The current round as this tab first saw it (see `trackMidCheckJoin`). */
  private midCheckSeen: SeenCheck | null = null;
  private roomCode = "";

  /** peerIds confident in the current round (values from older rounds are ignored). */
  readonly confidentIds = computed(() =>
    confidentIdsForRound(this.confidenceRaw(), this.checkRound()),
  );

  readonly uniquePlayers = computed(() =>
    this.mode() === "confidence" ? this.confidencePlayers() : this.pointPlayers(),
  );

  /** Point voting: deduped by name, keeping departed voters until the round is cleared. */
  private readonly pointPlayers = computed(() =>
    pointPlayers(this.players(), this.votes(), this.peerNames()),
  );

  /**
   * Confidence check: deduped by peerId (same as the server's count), so two people with the
   * same name both count. In a pause, revealed not-confident players who left stay listed.
   */
  private readonly confidencePlayers = computed(() =>
    confidencePlayers(this.players(), this.peerNames(), this.checkPhase(), this.checkOutcome()),
  );
  readonly onlineCount = computed(() => this.uniquePlayers().filter((p) => !p.offline).length);

  /** Who a confidence check counts: connected non-observers (confidence mode: by peerId). */
  readonly checkPlayers = computed(() =>
    this.uniquePlayers().filter((p) => !p.offline && !p.observer),
  );
  readonly amConfident = computed(() => this.confidentIds().has(this.myPeerId()));
  private readonly history = signal<HistoryEntry[]>([]);
  readonly myPeerId = signal("");
  readonly connected = signal(false);
  /**
   * The server has sent its clock (`time`), so it handles confidence-check requests. A Worker
   * deployed before confidence checks never sends one and silently drops the requests.
   */
  readonly serverReady = signal(false);
  /** Synced with a server that never sent `time`: it predates confidence checks. */
  readonly serverOutdated = signal(false);
  /** Confidence-check requests (mode / start / cancel / skip / next) can take effect. */
  readonly canRequestChecks = computed(() => this.connected() && this.serverReady());
  readonly isObserver = signal(false);
  /** Set when the server closed the connection for good; no reconnect is attempted then. */
  readonly ended = signal<RoomEnd | null>(null);
  /**
   * Closes since the last successful connection (other than an end). A team room's upgrade
   * refused by the Worker (closed session, no access) shows up only as these, so the team room
   * page asks the API why once they pile up.
   */
  readonly failedAttempts = signal(0);

  readonly resolvedHistory = computed(() =>
    resolveHistory(
      this.history(),
      this.pointPlayers().filter((p) => !p.offline),
      this.peerNames(),
    ),
  );

  /** Joins an anonymous quick room by its 6-character code. */
  connect(roomCode: string, playerName: string): void {
    this.connectTo(anonymousRoomName(roomCode), playerName, roomCode);
  }

  /**
   * Joins a room by its full name (a team session's `t-{id}`). `stateKey` names the room in
   * this tab's stored state (defaults to the room name).
   */
  connectTo(roomName: string, playerName: string, stateKey: string = roomName): void {
    this.disconnect();

    this.doc = new Y.Doc();
    const peerId = this.getOrCreatePeerId();
    this.myPeerId.set(peerId);
    this.roomCode = stateKey;
    let synced = false;

    // `party` is the kebab-cased Durable Object binding name in wrangler.jsonc
    const provider = this.createProvider(environment.partyHost, roomName, this.doc, {
      party: PARTY,
    });
    this.provider = provider;
    provider.on("status", ({ status }: { status: string }) => {
      this.connected.set(status === "connected");
      if (status === "connected" && this.doc) {
        this.failedAttempts.set(0);
        this.send({ type: "hello", clientId: this.doc.clientID });
      }
    });
    provider.on("connection-close", (event) => {
      if (this.provider !== provider) return;
      const end = event ? END_BY_CLOSE_CODE.get(event.code) : undefined;
      if (end) {
        // The server refuses this client from now on: stop the provider's reconnect loop
        provider.disconnect();
        this.connected.set(false);
        this.ended.set(end);
      } else {
        this.failedAttempts.update((n) => n + 1);
      }
    });
    provider.on("synced", (isSynced: boolean) => {
      // A current server sends `time` on connect, ahead of the sync reply
      if (isSynced) this.serverOutdated.set(!this.serverReady());
      if (!isSynced || synced) return;
      synced = true;
      initSession();
    });
    provider.on("custom-message", (raw: string) => this.onServerMessage(raw));

    // Set awareness
    const savedObserver = localStorage.getItem("pp-observer") === "true";
    this.isObserver.set(savedObserver);
    provider.awareness.setLocalState({
      name: playerName,
      peerId,
      observer: savedObserver || undefined,
    });

    const sessionMap = this.doc.getMap("session");
    const votesMap = this.doc.getMap("votes");
    const namesMap = this.doc.getMap<string>("names");
    const historyArray = this.doc.getArray<HistoryEntry>("history");
    const confidenceMap = this.doc.getMap<number>(CONFIDENCE_MAP);

    // Initialize session if empty. Only after the first sync: writing defaults into the empty
    // local doc would race with (and could overwrite) the room's existing values.
    const initSession = () => {
      if (!this.doc) return;
      this.doc.transact(() => {
        if (namesMap.get(peerId) !== playerName) {
          namesMap.set(peerId, playerName);
        }
        if (!sessionMap.has("phase")) {
          sessionMap.set("phase", "voting");
        }
        if (!sessionMap.has("storyName")) {
          sessionMap.set("storyName", "");
        }
        if (!sessionMap.has("timerDuration")) {
          sessionMap.set("timerDuration", 60);
        }
        if (!sessionMap.has("timerState")) {
          sessionMap.set("timerState", "idle");
        }
        if (!sessionMap.has("timerVisible")) {
          sessionMap.set("timerVisible", false);
        }
      });
    };

    // Observe session map
    const syncSession = () => {
      this.storyName.set((sessionMap.get("storyName") as string) ?? "");
      this.phase.set((sessionMap.get("phase") as "voting" | "revealed") ?? "voting");
      this.timerDuration.set((sessionMap.get("timerDuration") as number) ?? 60);
      this.timerEndTime.set((sessionMap.get("timerEndTime") as number) ?? null);
      this.timerState.set(
        (sessionMap.get("timerState") as "idle" | "running" | "paused") ?? "idle",
      );
      this.timerRemainingOnPause.set((sessionMap.get("timerRemainingOnPause") as number) ?? 0);
      this.timerVisible.set((sessionMap.get("timerVisible") as boolean) ?? false);
      this.kindRaw.set(sessionMap.get(KIND_KEY));
      this.stageRaw.set(sessionMap.get(STAGE_KEY));
      this.settingsRaw.set(sessionMap.get(SETTINGS_KEY));
      this.labs.set(sessionMap.get(LABS_KEY) === true);
      const rev = sessionMap.get(KIND_REV_KEY);
      this.kindRev.set(typeof rev === "number" ? rev : 0);
      this.mode.set(sessionMap.get(MODE_KEY) === "confidence" ? "confidence" : "points");
      this.itemUrl.set((sessionMap.get(ITEM_URL_KEY) as string) ?? "");
      this.check.set(sessionMap.has(CHECK_KEY) ? normaliseCheck(sessionMap.get(CHECK_KEY)) : null);
      this.trackMidCheckJoin(!synced);
    };
    sessionMap.observe(syncSession);
    syncSession();

    // Observe votes
    const syncVotes = () => {
      const v: Record<string, string> = {};
      votesMap.forEach((val, key) => {
        v[key] = val as string;
      });
      this.votes.set(v);
    };
    votesMap.observe(syncVotes);
    syncVotes();

    // Observe confidence
    const syncConfidence = () => {
      this.confidenceRaw.set(confidenceMap.toJSON() as Record<string, number>);
    };
    confidenceMap.observe(syncConfidence);
    syncConfidence();

    // Observe peer names
    const syncNames = () => {
      this.peerNames.set(namesMap.toJSON() as Record<string, string>);
    };
    namesMap.observe(syncNames);
    syncNames();

    // Observe history
    const syncHistory = () => {
      this.history.set(historyArray.toArray());
    };
    historyArray.observe(syncHistory);
    syncHistory();

    // Observe awareness for players
    const awareness = provider.awareness;
    const syncPlayers = () => {
      const states = awareness.getStates();
      const playerList: Player[] = [];
      states.forEach((state: Record<string, unknown>) => {
        if (state?.["name"] && state?.["peerId"]) {
          playerList.push({
            name: state["name"] as string,
            peerId: state["peerId"] as string,
            observer: !!state["observer"],
          });
        }
      });
      this.players.set(playerList);
    };
    awareness.on("change", syncPlayers);
    syncPlayers();

    this.destroyRef.onDestroy(() => this.disconnect());
  }

  disconnect(): void {
    if (this.provider) {
      this.provider.destroy();
      this.provider = null;
    }
    if (this.doc) {
      this.doc.destroy();
      this.doc = null;
    }
    this.connected.set(false);
    this.ended.set(null);
    this.failedAttempts.set(0);
    this.serverReady.set(false);
    this.serverOutdated.set(false);
    this.isObserver.set(false);
    this.players.set([]);
    this.peerNames.set({});
    this.votes.set({});
    this.history.set([]);
    this.phase.set("voting");
    this.storyName.set("");
    this.timerDuration.set(60);
    this.timerEndTime.set(null);
    this.timerState.set("idle");
    this.timerRemainingOnPause.set(0);
    this.timerVisible.set(false);
    this.kindRaw.set(undefined);
    this.stageRaw.set(undefined);
    this.settingsRaw.set(undefined);
    this.labs.set(false);
    this.kindRev.set(0);
    this.kindList = [];
    this.mode.set("points");
    this.itemUrl.set("");
    this.check.set(null);
    this.confidenceRaw.set({});
    this.serverOffset.set(0);
    this.joinedMidCheck.set(false);
    this.midCheckSeen = null;
    if (this.skipNoticeTimer) clearTimeout(this.skipNoticeTimer);
    this.skipNoticeTimer = null;
    this.skipNotice.set(null);
  }

  toggleObserver(): void {
    if (!this.provider) return;
    const next = !this.isObserver();
    this.isObserver.set(next);
    if (next) {
      localStorage.setItem("pp-observer", "true");
    } else {
      localStorage.removeItem("pp-observer");
    }
    const current = this.provider.awareness.getLocalState() ?? {};
    this.provider.awareness.setLocalState({ ...current, observer: next || undefined });
    if (next) {
      // Remove any existing vote when becoming an observer
      this.doc?.getMap("votes").delete(this.myPeerId());
      this.doc?.getMap(CONFIDENCE_MAP).delete(this.myPeerId());
    }
  }

  vote(value: string): void {
    this.doc?.getMap("votes").set(this.myPeerId(), value);
  }

  clearVote(): void {
    this.doc?.getMap("votes").delete(this.myPeerId());
  }

  revealVotes(): void {
    if (!this.doc) return;
    const kind = this.kind();
    if (kind.closeWhen) {
      // The server closes this kind's rounds (it may have just done so): ask it to
      this.send({ type: "close", kind: kind.id });
      return;
    }
    const sessionMap = this.doc.getMap("session");
    const votesMap = this.doc.getMap("votes");
    const historyArray = this.doc.getArray<HistoryEntry>("history");

    const playerNames: Record<string, string> = {};
    votesMap.forEach((_, peerId) => {
      const name = this.peerNames()[peerId];
      if (name) playerNames[peerId] = name;
    });
    this.uniquePlayers().forEach((p) => {
      if (!p.offline) playerNames[p.peerId] = p.name;
    });

    const currentVotes: Record<string, string> = {};
    votesMap.forEach((val, key) => {
      currentVotes[key] = val as string;
    });
    const story = (sessionMap.get("storyName") as string) || "";

    this.doc.transact(() => {
      if (kind === POINTS) {
        historyArray.insert(0, [
          { story, timestamp: Date.now(), votes: currentVotes, players: playerNames },
        ]);
      } else {
        const ballots = { ...this.ballots() };
        const { defaultValue } = kind;
        if (defaultValue !== undefined) {
          // Everyone present who hasn't chosen gets the kind's default, as a vote like any other
          for (const p of this.uniquePlayers()) {
            if (p.offline || p.observer || ballots[p.peerId] !== undefined) continue;
            ballots[p.peerId] = defaultValue;
            votesMap.set(p.peerId, defaultValue);
          }
        }
        if (kind.record !== false) {
          historyArray.insert(0, [
            roundEntry(kind, this.settings(), ballots, playerNames, story, Date.now()),
          ]);
        }
      }
      sessionMap.set("phase", "revealed");
    });
    this.resetTimer();
  }

  updateHistoryStory(timestamp: number, newStory: string): void {
    if (!this.doc) return;
    const historyArray = this.doc.getArray<HistoryEntry>("history");
    const entries = historyArray.toArray();
    const index = entries.findIndex((e) => e.timestamp === timestamp);
    if (index === -1) return;
    const updated = { ...entries[index], story: newStory };
    this.doc.transact(() => {
      historyArray.delete(index, 1);
      historyArray.insert(index, [updated]);
    });
  }

  deleteHistoryEntry(timestamp: number): void {
    if (!this.doc) return;
    const historyArray = this.doc.getArray<HistoryEntry>("history");
    const index = historyArray.toArray().findIndex((e) => e.timestamp === timestamp);
    if (index === -1) return;
    this.doc.transact(() => historyArray.delete(index, 1));
  }

  resetRound(): void {
    const doc = this.doc;
    if (!doc) return;
    doc.transact(() => {
      const votesMap = doc.getMap("votes");
      for (const k of Array.from(votesMap.keys())) votesMap.delete(k);
      doc.getMap("session").set("phase", "voting");
    });
    this.resetTimer();
  }

  newRound(): void {
    if (!this.doc) return;
    const sessionMap = this.doc.getMap("session");
    const votesMap = this.doc.getMap("votes");

    this.doc.transact(() => {
      // Clear votes
      for (const k of Array.from(votesMap.keys())) votesMap.delete(k);

      // Reset
      sessionMap.set("phase", "voting");
      sessionMap.set("storyName", "");
      // Back to the kind the room picked, with a blank form, in its newest version if the
      // picker has a newer one (a stale list never has, so it can't downgrade the room)
      sessionMap.delete(STAGE_KEY);
      sessionMap.delete(SETTINGS_KEY);
      const newer = this.newerVersion(this.pickedKind().id);
      if (newer) {
        sessionMap.set(KIND_KEY, newer.kind);
        sessionMap.set(KIND_REV_KEY, newer.rev);
      }
    });
    this.resetTimer();
  }

  // --- Voting kind ---

  /**
   * Switches the room to voting with `kind` (a fresh round, unless it is already picked in this
   * version). `rev`: a saved type's `TeamKindDto.rev`; picking it again with a newer one starts
   * a fresh round with that version.
   */
  selectKind(kind: ResolvedKind, rev?: number): void {
    this.playKind(kind, rev);
    this.setMode("points");
  }

  /** The saved types the picker offers, so New Round can take a newer version of one. */
  setKindList(list: readonly TeamKindDto[]): void {
    this.kindList = list;
  }

  private newerVersion(kindId: string): TeamKindDto | undefined {
    const entry = this.kindList.find((k) => k.kind.id === kindId);
    return entry && entry.rev > this.kindRev() ? entry : undefined;
  }

  setSetting(key: string, value: SettingValue): void {
    this.doc?.getMap("session").set(SETTINGS_KEY, { ...this.settings(), [key]: value });
  }

  /**
   * Shows or hides the plugin kinds. Hiding them takes the room off a Labs kind it is playing;
   * point voting, promoted and saved (`custom-…`) kinds stay.
   */
  toggleLabs(): void {
    const on = !this.labs();
    this.doc?.getMap("session").set(LABS_KEY, on);
    const { id } = this.pickedKind();
    const labsKind =
      id !== POINTS.id && !id.startsWith(CUSTOM_KIND_PREFIX) && !PROMOTED_KINDS.includes(id);
    if (!on && labsKind) this.playKind(POINTS);
  }

  private playKind(kind: ResolvedKind, rev = 0): void {
    const doc = this.doc;
    if (!doc || (kind.id === this.pickedKind().id && rev <= this.kindRev())) return;
    doc.transact(() => {
      const sessionMap = doc.getMap("session");
      const votesMap = doc.getMap("votes");
      if (kind === POINTS) sessionMap.delete(KIND_KEY);
      else sessionMap.set(KIND_KEY, kind);
      if (rev > 0) sessionMap.set(KIND_REV_KEY, rev);
      else sessionMap.delete(KIND_REV_KEY);
      sessionMap.delete(STAGE_KEY);
      sessionMap.delete(SETTINGS_KEY);
      for (const k of Array.from(votesMap.keys())) votesMap.delete(k);
      sessionMap.set("phase", "voting");
    });
    this.resetTimer();
  }

  updateStoryName(name: string): void {
    this.doc?.getMap("session").set("storyName", name);
  }

  toggleTimerVisible(): void {
    if (!this.doc) return;
    this.doc.getMap("session").set("timerVisible", !this.timerVisible());
  }

  startTimer(): void {
    if (!this.doc) return;
    const sessionMap = this.doc.getMap("session");
    const remaining =
      this.timerState() === "paused" ? this.timerRemainingOnPause() : this.timerDuration();
    this.doc.transact(() => {
      sessionMap.set("timerEndTime", Date.now() + remaining * 1000);
      sessionMap.set("timerState", "running");
      sessionMap.set("timerRemainingOnPause", 0);
    });
  }

  pauseTimer(): void {
    if (!this.doc) return;
    const endTime = this.timerEndTime();
    if (!endTime) return;
    const remaining = Math.max(0, (endTime - Date.now()) / 1000);
    const sessionMap = this.doc.getMap("session");
    this.doc.transact(() => {
      sessionMap.set("timerState", "paused");
      sessionMap.set("timerRemainingOnPause", remaining);
      sessionMap.set("timerEndTime", null);
    });
  }

  resetTimer(): void {
    if (!this.doc) return;
    const sessionMap = this.doc.getMap("session");
    this.doc.transact(() => {
      sessionMap.set("timerState", "idle");
      sessionMap.set("timerEndTime", null);
      sessionMap.set("timerRemainingOnPause", 0);
    });
  }

  adjustDuration(delta: number): void {
    if (!this.doc) return;
    const sessionMap = this.doc.getMap("session");
    const newDuration = Math.max(10, this.timerDuration() + delta);
    // Shift the countdown by what the duration actually changed, not the requested delta
    const applied = newDuration - this.timerDuration();
    this.doc.transact(() => {
      sessionMap.set("timerDuration", newDuration);
      if (this.timerState() === "running") {
        const endTime = this.timerEndTime();
        if (endTime) {
          sessionMap.set("timerEndTime", endTime + applied * 1000);
        }
      } else if (this.timerState() === "paused") {
        sessionMap.set(
          "timerRemainingOnPause",
          Math.max(0, this.timerRemainingOnPause() + applied),
        );
      }
    });
  }

  // --- Confidence check ---
  // Clients only *request* check transitions; the Durable Object performs them (single
  // writer, server clock, server-side deadline and all-confident detection).

  /** Current time on the server's clock, as estimated from its `time` messages. */
  serverNow(): number {
    return Date.now() + this.serverOffset();
  }

  setMode(mode: RoomMode): void {
    if (mode === this.mode() || this.checkPhase() === "checking") return;
    this.send({ type: "mode", mode, round: this.checkRound() });
  }

  updateItemUrl(url: string): void {
    this.doc?.getMap("session").set(ITEM_URL_KEY, url);
  }

  /** Starts (or restarts) the check for the current item. */
  startCheck(): void {
    this.sendCheck("start");
  }

  /** Abandons the running check without recording it. */
  cancelCheck(): void {
    this.sendCheck("cancel");
  }

  /** Records an unresolved (paused) item as not confident and moves on. */
  skipItem(): void {
    if (this.checkPhase() !== "paused" || !this.sendCheck("skip")) return;
    this.skipNotice.set("Skipped. Recorded as not confident.");
    if (this.skipNoticeTimer) clearTimeout(this.skipNoticeTimer);
    this.skipNoticeTimer = setTimeout(() => this.skipNotice.set(null), 4000);
  }

  /** Clears the confirmed item so the next one can be set up. */
  nextItem(): void {
    this.sendCheck("next");
  }

  setConfident(confident: boolean): void {
    if (!this.doc || !this.connected() || this.isObserver()) return;
    if (this.checkPhase() !== "checking") return;
    const confidenceMap = this.doc.getMap<number>(CONFIDENCE_MAP);
    if (confident) {
      confidenceMap.set(this.myPeerId(), this.checkRound());
    } else {
      confidenceMap.delete(this.myPeerId());
    }
  }

  private sendCheck(action: CheckAction): boolean {
    return this.send({ type: "check", action, round: this.checkRound() });
  }

  /** Sends a request to the server; returns false (and does nothing) while disconnected. */
  private send(msg: ClientMessage): boolean {
    if (!this.provider || !this.connected()) return false;
    try {
      this.provider.sendMessage(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }

  private onServerMessage(raw: string): void {
    const msg = parseServerMessage(raw);
    if (msg?.type === "time") {
      // Ignores one-way latency (tens of ms), which is fine for a 1-minute countdown
      this.serverOffset.set(msg.now - Date.now());
      this.serverReady.set(true);
      this.serverOutdated.set(false);
    }
  }

  /**
   * Remembers (per tab, across reloads) whether this client first saw the current round
   * already running, i.e. joined mid-check rather than being there when it started.
   */
  private trackMidCheckJoin(initialLoad: boolean): void {
    if (this.checkPhase() !== "checking") {
      this.joinedMidCheck.set(false);
      return;
    }
    const key = `pp-check-seen-${this.roomCode}`;
    const round = this.checkRound();
    // Memory covers this tab even when storage is unavailable; storage covers reloads
    let seen = this.midCheckSeen?.round === round ? this.midCheckSeen : readSeenCheck(key);
    if (seen?.round !== round) {
      seen = { round, mid: initialLoad };
      try {
        sessionStorage.setItem(key, JSON.stringify(seen));
      } catch {
        // Storage unavailable: the hint just may reappear after a reload
      }
    }
    this.midCheckSeen = seen;
    this.joinedMidCheck.set(seen.mid);
  }

  private getOrCreatePeerId(): string {
    const key = "pp-peer-id";
    let id = localStorage.getItem(key);
    if (!id) {
      id = crypto.randomUUID();
      localStorage.setItem(key, id);
    }
    return id;
  }
}

interface SeenCheck {
  round: number;
  mid: boolean;
}

/** Reads this tab's stored record of a check round; null if missing, corrupt or unreadable. */
function readSeenCheck(key: string): SeenCheck | null {
  try {
    const raw: unknown = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (typeof raw !== "object" || raw === null) return null;
    const { round, mid } = raw as Record<string, unknown>;
    if (typeof round !== "number") return null;
    // A record without a valid `mid` still means this tab saw the round, so no hint
    return { round, mid: mid === true };
  } catch {
    return null;
  }
}
