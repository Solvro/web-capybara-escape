import type { MessageLevelInfo, MessageQuestionStart } from "@capybara/shared";
import { ServerMessageType } from "@capybara/shared";
import type { Room } from "@colyseus/sdk";
import { useEffect, useState } from "react";

export interface QuestionView extends MessageQuestionStart {
  introId: number;
  /** False once the server moved on to a level (or the end of the demo). */
  isActive: boolean;
}

export function useQuestion(room: Room | null) {
  const [question, setQuestion] = useState<QuestionView | null>(null);

  useEffect(() => {
    if (room === null) return;

    const deactivate = () => {
      setQuestion((previous) =>
        previous?.isActive ? { ...previous, isActive: false } : previous,
      );
    };

    const unoffStart = room.onMessage(
      ServerMessageType.QuestionStart,
      (data: MessageQuestionStart) => {
        setQuestion((previous) => {
          const isSameScreen =
            previous?.screenIndex === data.screenIndex &&
            previous.questionId === data.questionId;

          if (isSameScreen) {
            return previous.isActive
              ? previous
              : { ...previous, isActive: true };
          }

          return {
            ...data,
            introId: (previous?.introId ?? 0) + 1,
            isActive: true,
          };
        });
      },
    );
    const unoffLevelInfo = room.onMessage(
      ServerMessageType.LevelInfo,
      (data: MessageLevelInfo) => {
        // The server also replies with a plain LevelInfo (playIntro: false) to
        // our initial GetLevelInfo while a question is on screen; only a level
        // intro means the question is over.
        if (data.playIntro) deactivate();
      },
    );
    const unoffDemoCompleted = room.onMessage(
      ServerMessageType.DemoCompleted,
      deactivate,
    );

    return () => {
      unoffStart();
      unoffLevelInfo();
      unoffDemoCompleted();
    };
  }, [room]);

  return question;
}
