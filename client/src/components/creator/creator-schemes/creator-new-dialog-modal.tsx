import type { QuestionDocument } from "@capybara/shared";
import { isAxiosError } from "axios";
import { useMemo, useState } from "react";

import api from "@/api/api-service";
import { LORE_DEFAULT_POSE } from "@/constants/lore";
import { LORE_SPRITES } from "@/constants/lore-sprites";

import { CustomInput } from "../../ui/custom-input";

interface CreatorNewDialogModalProps {
  onClose: () => void;
  onCreated: (question: QuestionDocument) => void;
}

const poseCharacter = (poseKey: string) => poseKey.split("_")[0];
const capitalize = (value: string) =>
  value.charAt(0).toUpperCase() + value.slice(1);

const CHARACTERS = [
  ...new Set(Object.keys(LORE_SPRITES).map((key) => poseCharacter(key))),
];

function getErrorMessage(error: unknown) {
  if (isAxiosError<{ error?: string }>(error)) {
    return error.response?.data.error ?? error.message;
  }
  return error instanceof Error ? error.message : "Unknown error";
}

export function CreatorNewDialogModal({
  onClose,
  onCreated,
}: CreatorNewDialogModalProps) {
  const [character, setCharacter] = useState(poseCharacter(LORE_DEFAULT_POSE));
  const [pose, setPose] = useState(LORE_DEFAULT_POSE);
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const poses = useMemo(
    () =>
      Object.entries(LORE_SPRITES).filter(
        ([key]) => poseCharacter(key) === character,
      ),
    [character],
  );

  const handleCharacterChange = (nextCharacter: string) => {
    setCharacter(nextCharacter);
    const firstPose = Object.keys(LORE_SPRITES).find(
      (key) => poseCharacter(key) === nextCharacter,
    );
    if (firstPose) setPose(firstPose);
  };

  const handleSave = async () => {
    if (!name.trim()) {
      setError("Dialog name is required.");
      return;
    }
    if (!text.trim()) {
      setError("Dialog text is required.");
      return;
    }

    setIsSaving(true);
    setError(null);
    try {
      const created = await api.createQuestion({
        name: name.trim(),
        title: text.trim(),
        pose,
        options: [],
      });
      onCreated(created);
    } catch (saveError) {
      setError(getErrorMessage(saveError));
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-black/80">
      <div className="absolute top-1/2 left-1/2 flex max-h-[90dvh] w-[480px] max-w-[95vw] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-lg bg-[#4b2a86] p-6 text-left text-white shadow-lg">
        <h2 className="text-xl text-amber-300">New dialog</h2>

        <CustomInput
          value={name}
          setValue={setName}
          disabled={isSaving}
          placeholder="Dialog name"
        />

        <div className="flex flex-col gap-2">
          <p className="text-xs font-semibold tracking-wide text-violet-200 uppercase">
            Character
          </p>
          <div className="flex gap-2">
            {CHARACTERS.map((name) => (
              <button
                key={name}
                className={`h-8 min-w-[70px] rounded-md px-3 py-1 text-[0.8rem] font-semibold text-white transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                  name === character
                    ? "bg-emerald-500"
                    : "bg-violet-500 hover:bg-violet-400"
                }`}
                disabled={isSaving}
                aria-pressed={name === character}
                onClick={() => {
                  handleCharacterChange(name);
                }}
              >
                {capitalize(name)}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-xs font-semibold tracking-wide text-violet-200 uppercase">
            Pose
          </p>
          <div className="grid grid-cols-3 gap-2">
            {poses.map(([key, sprite]) => (
              <button
                key={key}
                className={`flex aspect-square items-center justify-center overflow-hidden rounded-md border-4 bg-black p-1 transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                  key === pose
                    ? "border-yellow-400"
                    : "border-stone-100/30 hover:border-stone-100"
                }`}
                disabled={isSaving}
                aria-label={key}
                aria-pressed={key === pose}
                onClick={() => {
                  setPose(key);
                }}
              >
                <img
                  src={sprite.src}
                  alt={key}
                  className="h-full w-full object-contain object-top"
                  style={{ imageRendering: "pixelated" }}
                />
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <p className="text-xs font-semibold tracking-wide text-violet-200 uppercase">
            Dialog
          </p>
          <textarea
            value={text}
            onChange={(event) => {
              setText(event.target.value);
            }}
            disabled={isSaving}
            rows={5}
            placeholder="What does the character say?"
            className="tomorrow-font rounded-sm bg-slate-100 px-3 py-2 text-sm text-black disabled:opacity-50"
          />
        </div>

        {error !== null && <p className="text-xs text-red-400">{error}</p>}

        <div className="mt-2 flex justify-end gap-4">
          <button
            className="h-8 min-w-[70px] rounded-md bg-violet-500 px-3 py-1 text-[0.8rem] font-semibold text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={onClose}
            disabled={isSaving}
          >
            Cancel
          </button>
          <button
            className="h-8 min-w-[70px] rounded-md bg-emerald-500 px-3 py-1 text-[0.8rem] font-semibold text-white transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-50"
            onClick={() => void handleSave()}
            disabled={isSaving}
          >
            {isSaving ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
    </div>
  );
}
