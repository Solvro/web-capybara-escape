import {
  CHARACTERS,
  CHARACTER_LABELS,
  Character,
  ClientMessageType,
  LEVEL_INTRO_COUNTDOWN_MS,
  LocalPlayerIndex,
  MessageGenerateLine,
  MessageMove,
  MessageSetReady,
  ServerMessageType,
  getLocalPlayerKey,
  isCharacter,
} from "@capybara/shared";
import { Client, Room } from "@colyseus/core";
import { CloseCode } from "@colyseus/shared-types";

import fallbackRoom from "@/static/levels/default.json";
import { generateRoomCode, normalizeRoomCode } from "@/utils/room-code";

import { SpeechBubble } from "../utils/speech-bubble";
import { getMoveVectorFromDirection } from "../utils/vector-utils";
import { CollisionHandler } from "./logic/collision-handler";
import { LoadedRoom, getRoomForGame } from "./logic/room-loader";
import {
  SequenceScreen,
  getSequenceScreens,
  isLevelScreen,
} from "./logic/sequence-loader";
import { RoomState } from "./schemas/room-state";

const LEVEL_COMPLETE_DELAY_MS = 2500;

export class GameRoom extends Room<{ state: RoomState }> {
  maxClients = 2;
  state = new RoomState();
  private collisionHandler: CollisionHandler;
  private roomData: any = fallbackRoom;
  private screenSequenceSlug: string | undefined;

  private screens: SequenceScreen[] | null = null;
  private currentScreenIndex = 0;
  private awaitingNextScreen = false;
  private awaitingEndDemo = false;
  private awaitingQuestion = new Set<string>();
  private awaitingLevelReady = new Set<string>();
  private pendingLevel: LoadedRoom | null = null;
  private levelCountdownPending = false;
  private levelAdvancePending = false;
  private isLocal = false;

  async onCreate(options: any) {
    this.collisionHandler = new CollisionHandler();

    this.isLocal = options?.local === true;
    if (this.isLocal) {
      this.maxClients = 1;
    }

    this.screenSequenceSlug = options?.screenSequenceSlug;
    this.screens = await getSequenceScreens(this.screenSequenceSlug);
    this.currentScreenIndex = 0;
    this.awaitingNextScreen = false;
    this.awaitingEndDemo = false;

    this.roomData = this.screens
      ? this.screens.find(isLevelScreen).data
      : await getRoomForGame(options?.levelSlug);

    this.state.loadRoomFromJson(this.roomData);

    this.state.phase = "lobby";
    this.state.isPaused = true;

    this.state.code = normalizeRoomCode(options?.code || generateRoomCode());
    this.updateLobbyMetadata();

    this.onMessage(
      ClientMessageType.SetReady,
      (client, message: MessageSetReady) => {
        if (this.state.phase !== "lobby") return;

        const keys =
          message?.playerIndex === undefined
            ? this.getPlayerKeys(client)
            : [this.getPlayerKey(client, message.playerIndex)];

        for (const key of keys) {
          const player = this.state.playerState.players.get(key);
          if (player) player.ready = !!message?.ready;
        }
        this.broadcastLobbyState();

        this.tryStartGame();
      },
    );

    this.onMessage(ClientMessageType.Move, (client, message: MessageMove) => {
      if (this.state.phase !== "playing") return;
      if (this.state.isPaused || this.state.isGameOver) return;

      const key = this.getPlayerKey(client, message.playerIndex);
      const player = this.state.playerState.players.get(key);
      if (!player) return;

      const oldX = player.position.x;
      const oldY = player.position.y;

      const { dx: deltaX, dy: deltaY } = getMoveVectorFromDirection(
        message.direction,
      );

      if (this.state.movePlayer(key, deltaX, deltaY)) {
        const newX = player.position.x;
        const newY = player.position.y;

        this.broadcast(ServerMessageType.PositionUpdate, {
          sessionId: key,
          direction: message.direction,
        });

        const movedCrates = this.state.crateState.getAndClearMovedCrates();

        const positionsToCheck = new Set<string>();
        positionsToCheck.add(`${oldX}_${oldY}`);
        positionsToCheck.add(`${newX}_${newY}`);

        this.broadcast(ServerMessageType.CratesUpdate, { crates: movedCrates });

        const doorsAndButtonsToUpdate = this.state.checkButtonPressed();

        this.broadcast(ServerMessageType.DoorsAndButtonsUpdate, {
          doorsAndButtons: doorsAndButtonsToUpdate,
        });

        if (this.state.cableState.doesDamageOrNotAt(newX, newY)) {
          this.broadcast(ServerMessageType.PlayerDamaged, {
            sessionId: key,
            x: newX,
            y: newY,
          });
        }
      }
    });

    this.onMessage(ClientMessageType.GetMapInfo, (client) => {
      // console.log(this.state.getMapInfo());
      client.send(ServerMessageType.MapInfo, this.state.getMapInfo());
    });

    this.setSimulationInterval((deltaTime) => {
      if (this.state.isPaused) return;

      const result = this.state.updateLasers(deltaTime);
      if (result.length > 0) {
        this.broadcast(ServerMessageType.LasersUpdated, { lasers: result });
      }
      this.state.cableState.timerMethod(deltaTime);
      const toggled = this.state.cableState.getAndClearToggledCables?.() ?? [];
      if (toggled.length > 0) {
        this.broadcast(ServerMessageType.CablesUpdate, { cables: toggled });
      }

      const entityUpdates = this.state.updateCapybara(deltaTime);
      if (entityUpdates.capybara) {
        this.broadcast(
          ServerMessageType.CapybaraUpdate,
          entityUpdates.capybara,
        );

        if (entityUpdates.capybara.state === "jump") {
          this.handleLevelComplete();
          return;
        }
      }
      for (const enemy of entityUpdates.enemies) {
        this.broadcast(ServerMessageType.EnemyUpdate, enemy);
      }

      this.checkAllCollisions();
    });

    this.onMessage(
      ClientMessageType.GenerateLine,
      (client, message: MessageGenerateLine) => {
        this.broadcast(ServerMessageType.Line, {
          sessionId: this.getPlayerKey(client, message?.playerIndex),
          text: SpeechBubble.getInstance().pickRandomLine("neutral"),
        });
      },
    );

    this.onMessage(ClientMessageType.Reset, (client) => {
      if (this.isLevelIntroActive()) return;

      console.log(`[RESET] Room reset requested by ${client.sessionId}`);
      this.loadLevel(this.roomData);
    });

    this.onMessage(ClientMessageType.NextScreen, (client) => {
      if (!this.screens) {
        console.log(
          `[NEXT_SCREEN] No sequence configured, resetting level (requested by ${client.sessionId})`,
        );
        this.loadLevel(this.roomData);
        return;
      }

      if (!this.awaitingNextScreen) {
        console.log(
          `[NEXT_SCREEN] Ignored from ${client.sessionId} (no pending advance)`,
        );
        return;
      }

      if (this.currentScreenIndex >= this.screens.length - 1) {
        this.awaitingNextScreen = false;
        return;
      }

      this.awaitingNextScreen = false;
      this.currentScreenIndex += 1;
      console.log(
        `[NEXT_SCREEN] Advancing to screen ${this.currentScreenIndex + 1}/${
          this.screens.length
        }, requested by ${client.sessionId}`,
      );
      this.enterCurrentScreen();
    });

    this.onMessage(ClientMessageType.GetLevelInfo, (client) => {
      if (this.awaitingQuestion.size > 0) {
        client.send(ServerMessageType.QuestionStart, this.getQuestionInfo());
      }
      client.send(
        ServerMessageType.LevelInfo,
        this.getLevelInfo(this.awaitingLevelReady.has(client.sessionId)),
      );
    });

    this.onMessage(ClientMessageType.QuestionDone, (client) => {
      this.finishQuestionFor(client.sessionId);
    });

    this.onMessage(ClientMessageType.LevelReady, (client) => {
      if (this.awaitingLevelReady.delete(client.sessionId)) {
        this.startLevelCountdown();
      }
    });

    this.onMessage(ClientMessageType.EndDemo, (client) => {
      if (!this.awaitingEndDemo) {
        console.log(
          `[END_DEMO] Ignored from ${client.sessionId} (demo not completed)`,
        );
        return;
      }

      this.awaitingEndDemo = false;
      console.log(`[END_DEMO] Demo end requested by ${client.sessionId}`);

      this.broadcast(ServerMessageType.DemoEnded, {
        message: "Pokoj zostal zamkniety. Dziekujemy za gre!",
      });

      this.clock.setTimeout(() => {
        void this.disconnect();
      }, 300);
    });

    this.onMessage(ClientMessageType.TogglePause, (client) => {
      if (this.isLevelIntroActive()) return;

      this.state.isPaused = !this.state.isPaused;

      this.broadcast(ServerMessageType.PauseToggled, {
        isPaused: this.state.isPaused,
      });
    });
  }

  private getLevelInfo(playIntro: boolean) {
    const levels = this.screens?.filter(isLevelScreen) ?? [];
    const reachedLevels =
      this.screens?.slice(0, this.currentScreenIndex + 1).filter(isLevelScreen)
        .length ?? 1;
    const levelNumber = Math.max(reachedLevels, 1);

    return {
      levelNumber,
      totalLevels: levels.length || 1,
      levelName: levels[levelNumber - 1]?.name ?? "Demo",
      playIntro,
    };
  }

  private getQuestionInfo() {
    const screen = this.screens[this.currentScreenIndex];

    return {
      questionId: screen.type === "question" ? screen.questionId : "",
      screenIndex: this.currentScreenIndex,
    };
  }

  private enterCurrentScreen() {
    const screen = this.screens[this.currentScreenIndex];

    if (screen.type === "question") {
      this.startQuestion();
      return;
    }

    this.pendingLevel = screen.data;
    this.waitForLevelIntro();
    this.broadcast(ServerMessageType.LevelInfo, this.getLevelInfo(true));
  }

  private startQuestion() {
    this.state.isPaused = true;
    this.awaitingQuestion = this.getConnectedSessionIds();
    this.broadcast(ServerMessageType.QuestionStart, this.getQuestionInfo());
  }

  private finishQuestionFor(sessionId: string) {
    if (!this.awaitingQuestion.delete(sessionId)) return;
    if (this.awaitingQuestion.size > 0) return;

    if (this.currentScreenIndex >= this.screens.length - 1) {
      this.completeDemo();
      return;
    }

    this.currentScreenIndex += 1;
    this.enterCurrentScreen();
  }

  private completeDemo() {
    this.awaitingEndDemo = true;
    this.broadcast(ServerMessageType.DemoCompleted, {
      message: "Solvroviczu, Ukonczyles Demo!",
    });
  }

  private isLevelIntroActive() {
    return (
      this.awaitingLevelReady.size > 0 ||
      this.levelCountdownPending ||
      this.levelAdvancePending ||
      this.awaitingQuestion.size > 0
    );
  }

  private startLevelCountdown() {
    if (this.awaitingLevelReady.size > 0 || this.state.phase !== "playing") {
      return;
    }

    this.levelCountdownPending = true;
    this.broadcast(ServerMessageType.CountdownStart, {});

    this.clock.setTimeout(() => {
      this.levelCountdownPending = false;
      this.resumeIfLevelReady();
    }, LEVEL_INTRO_COUNTDOWN_MS);
  }

  private resumeIfLevelReady() {
    if (this.state.phase !== "playing") return;

    if (this.pendingLevel !== null) {
      const level = this.pendingLevel;
      this.pendingLevel = null;
      this.loadLevel(level);
    } else if (this.state.isPaused && !this.state.isGameOver) {
      this.state.isPaused = false;
      this.broadcast(ServerMessageType.PauseToggled, { isPaused: false });
    } else {
      return;
    }

    this.broadcast(ServerMessageType.LevelStart, {});
  }

  /** Pauses the game until every client finished its level intro animation. */
  private waitForLevelIntro() {
    this.state.isPaused = true;
    this.levelCountdownPending = false;
    this.awaitingLevelReady = this.getConnectedSessionIds();
  }

  private loadLevel(roomData: LoadedRoom) {
    this.roomData = roomData;

    this.awaitingNextScreen = false;
    this.awaitingEndDemo = false;
    this.state.isPaused = false;
    this.state.isGameOver = false;

    this.state.loadRoomFromJson(this.roomData);

    for (const player of this.state.playerState.players.values()) {
      const startPos =
        this.state.startingPositions[
          player.index % this.state.startingPositions.length
        ];
      player.position.x = startPos.x;
      player.position.y = startPos.y;
    }

    this.broadcast(ServerMessageType.LasersUpdated, { lasers: [] });
    this.broadcast(ServerMessageType.RoomReset, {
      message: "Level has been reset",
      mapInfo: this.state.getMapInfo(),
    });
  }

  onJoin(client: Client, options: any) {
    if (this.state.phase !== "lobby") {
      throw new Error("Room already in progress.");
    }

    if ((options?.local === true) !== this.isLocal) {
      throw new Error("Room mode mismatch.");
    }

    if (this.isLocal) {
      if (this.state.playerState.players.size > 0) {
        throw new Error("Local room is full.");
      }

      CHARACTERS.forEach((character, index) => {
        this.addPlayer(
          getLocalPlayerKey(client.sessionId, index as LocalPlayerIndex),
          CHARACTER_LABELS[character],
          character,
        );
      });
    } else {
      const character = this.resolveCharacter(options?.character);
      if (!character) {
        throw new Error("Requested character is already taken.");
      }

      this.addPlayer(client.sessionId, options?.name, character);
    }

    this.updateLobbyMetadata();
    this.broadcastLobbyState();
  }

  private addPlayer(key: string, name: string, character: Character) {
    this.state.spawnNewPlayer(key, name, character);
    const player = this.state.playerState.players.get(key);

    this.broadcast(ServerMessageType.OnAddPlayer, {
      sessionId: key,
      playerName: player.name,
      position: player.position,
      index: player.index,
      character: player.character as Character,
    });

    console.log(key, "joined as", player.character);
  }

  private getPlayerKey(client: Client, playerIndex?: LocalPlayerIndex) {
    if (!this.isLocal) return client.sessionId;
    return getLocalPlayerKey(client.sessionId, playerIndex === 1 ? 1 : 0);
  }

  private getPlayerKeys(client: Client) {
    if (!this.isLocal) return [client.sessionId];
    return [
      getLocalPlayerKey(client.sessionId, 0),
      getLocalPlayerKey(client.sessionId, 1),
    ];
  }

  private getConnectedSessionIds() {
    return new Set(
      [...this.state.playerState.players.keys()].map(
        (key) => key.split(":")[0],
      ),
    );
  }

  private removePlayersOf(client: Client) {
    for (const key of this.getPlayerKeys(client)) {
      if (this.state.playerState.players.has(key)) {
        this.state.despawnPlayer(key);
      }
      this.broadcast(ServerMessageType.OnRemovePlayer, { sessionId: key });
    }
  }

  async onLeave(client: Client, code?: number) {
    if (code !== CloseCode.CONSENTED) {
      try {
        await this.allowReconnection(client, 20);
        return;
      } catch {
        // reconnection failed or timed out - clean up below
      }
    }

    this.removePlayersOf(client);

    if (this.state.phase === "lobby") {
      this.updateLobbyMetadata();
      this.broadcastLobbyState();
      return;
    }

    if (this.awaitingLevelReady.delete(client.sessionId)) {
      this.startLevelCountdown();
    }
    this.finishQuestionFor(client.sessionId);
  }

  onDispose() {
    this.state.onRoomDispose();
    console.log("room", this.roomId, "disposing...");
  }

  private resolveCharacter(requested?: string): Character | null {
    if (isCharacter(requested)) {
      return this.state.playerState.isCharacterTaken(requested)
        ? null
        : requested;
    }

    return (
      CHARACTERS.find(
        (character) => !this.state.playerState.isCharacterTaken(character),
      ) ?? null
    );
  }

  private updateLobbyMetadata() {
    void this.setMetadata({
      code: this.state.code,
      phase: this.state.phase,
      screenSequenceSlug: this.screenSequenceSlug,
      players: Array.from(this.state.playerState.players.values()).map(
        (player) => ({
          name: player.name,
          character: player.character,
        }),
      ),
    });
  }

  private broadcastLobbyState() {
    this.broadcast(ServerMessageType.LobbyState, {
      phase: this.state.phase,
      players: Array.from(this.state.playerState.players.values()).map(
        (player) => ({
          sessionId: player.sessionId,
          name: player.name,
          character: player.character as Character,
          ready: player.ready,
        }),
      ),
    });
  }

  private tryStartGame() {
    if (this.state.phase !== "lobby") return;
    //if (this.state.playerState.players.size < this.maxClients) return;
    if (this.state.playerState.players.size < CHARACTERS.length) return;

    const allReady = Array.from(this.state.playerState.players.values()).every(
      (player) => player.ready,
    );
    if (!allReady) return;

    this.state.phase = "playing";
    if (this.screens?.[this.currentScreenIndex].type === "question") {
      this.startQuestion();
    } else {
      this.waitForLevelIntro();
    }
    this.updateLobbyMetadata();

    this.broadcast(ServerMessageType.GameStarting, {});
  }

  private handleGameOver() {
    this.state.isGameOver = true;
    this.state.isPaused = true;

    this.broadcast(ServerMessageType.GameOver, {
      message: "Solvroviczu, Koniec Gry",
    });
  }

  private advanceAfterJump(advance: () => void) {
    this.levelAdvancePending = true;

    this.clock.setTimeout(() => {
      this.levelAdvancePending = false;
      advance();
    }, LEVEL_COMPLETE_DELAY_MS);
  }

  private handleLevelComplete() {
    this.state.isGameOver = true;
    this.state.isPaused = true;

    if (this.screens) {
      const isLastScreen = this.currentScreenIndex >= this.screens.length - 1;

      if (isLastScreen) {
        this.advanceAfterJump(() => this.completeDemo());
        return;
      }

      if (process.env.SHOW_END_LEVEL_MODAL !== "true") {
        this.advanceAfterJump(() => {
          this.currentScreenIndex += 1;
          this.enterCurrentScreen();
        });
        return;
      }

      this.awaitingNextScreen = true;
      this.broadcast(ServerMessageType.LevelComplete, {
        message: "Solvroviczu, Ukonczyles poziom",
        screenIndex: this.currentScreenIndex,
        totalScreens: this.screens.length,
      });
      return;
    }

    this.broadcast(ServerMessageType.LevelComplete, {
      message: "Solvroviczu, Ukonczyles poziom",
    });
  }

  private checkAllCollisions() {
    if (this.state.isGameOver) return;

    for (const player of this.state.playerState.players.values()) {
      if (
        this.collisionHandler.checkHazardCollision(
          { x: player.position.x, y: player.position.y },
          this.state,
        )
      ) {
        this.handleGameOver();
        return;
      }
    }

    const capybara = this.state.capybara;
    if (
      capybara &&
      capybara.state !== "jump" &&
      this.collisionHandler.checkHazardCollision(
        { x: capybara.position.x, y: capybara.position.y },
        this.state,
      )
    ) {
      this.handleGameOver();
    }
  }
}
