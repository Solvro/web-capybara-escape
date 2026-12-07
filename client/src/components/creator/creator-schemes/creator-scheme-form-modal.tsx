import type {
  CreateScreenSequenceInput,
  LevelSummary,
  QuestionDocument,
  ScreenSequenceDto,
  ScreenType,
} from "@capybara/shared";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useState } from "react";

import { CustomInput } from "../../ui/custom-input";
import { CustomSelect } from "../../ui/custom-select";
import { CreatorNewDialogModal } from "./creator-new-dialog-modal";

const NEW_DIALOG_VALUE = "__new_dialog__";
const LABEL_MAX_LENGTH = 40;

function getQuestionLabel({ question }: QuestionDocument) {
  const name = question.name?.trim();
  if (name) return name;

  const title = question.title.trim().replace(/\s+/g, " ");
  return title.length > LABEL_MAX_LENGTH
    ? `${title.slice(0, LABEL_MAX_LENGTH)}…`
    : title;
}

interface ScreenDraft {
  type: ScreenType;
  value: string;
}

interface CreatorSchemeFormModalProps {
  scheme: ScreenSequenceDto | null;
  levels: LevelSummary[];
  questions: QuestionDocument[];
  isSaving: boolean;
  errorMessage: string | null;
  onClose: () => void;
  onSave: (input: CreateScreenSequenceInput) => void;
}

export function CreatorSchemeFormModal({
  scheme,
  levels,
  questions,
  isSaving,
  errorMessage,
  onClose,
  onSave,
}: CreatorSchemeFormModalProps) {
  const [slug, setSlug] = useState(scheme?.slug ?? "");
  const [description, setDescription] = useState(scheme?.description ?? "");
  const [screens, setScreens] = useState<ScreenDraft[]>(() =>
    scheme
      ? [...scheme.screens]
          .sort((a, b) => a.sequence - b.sequence)
          .map((screen) =>
            screen.type === "question"
              ? { type: "question", value: screen.questionId ?? "" }
              : { type: "level", value: screen.levelSlug ?? "" },
          )
      : [{ type: "level", value: "" }],
  );
  const [validationError, setValidationError] = useState<string | null>(null);
  const [createdQuestions, setCreatedQuestions] = useState<QuestionDocument[]>(
    [],
  );
  const [newDialogIndex, setNewDialogIndex] = useState<number | null>(null);

  const setValueAt = (index: number, value: string) => {
    if (value === NEW_DIALOG_VALUE) {
      setNewDialogIndex(index);
      return;
    }
    setScreens((prev) =>
      prev.map((screen, i) => (i === index ? { ...screen, value } : screen)),
    );
  };

  const moveScreen = (index: number, offset: -1 | 1) => {
    setScreens((prev) => {
      const target = index + offset;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const handleDialogCreated = (question: QuestionDocument) => {
    setCreatedQuestions((prev) => [...prev, question]);
    if (newDialogIndex !== null) {
      setScreens((prev) =>
        prev.map((screen, i) =>
          i === newDialogIndex ? { ...screen, value: question.id } : screen,
        ),
      );
    }
    setNewDialogIndex(null);
  };

  const screenOptions = ({ type, value }: ScreenDraft) => {
    const options =
      type === "question"
        ? [
            { value: NEW_DIALOG_VALUE, label: "+ New dialog" },
            ...[...createdQuestions, ...questions].map((question) => ({
              value: question.id,
              label: getQuestionLabel(question),
            })),
          ]
        : levels.map((level) => ({ value: level.slug, label: level.name }));
    return value !== "" && !options.some((option) => option.value === value)
      ? [...options, { value, label: value }]
      : options;
  };

  const handleSave = () => {
    if (!slug.trim()) {
      setValidationError("Slug is required.");
      return;
    }
    if (screens.length === 0) {
      setValidationError("Add at least one screen.");
      return;
    }
    if (screens.some((screen) => !screen.value)) {
      setValidationError("Select a level or dialog for every screen.");
      return;
    }

    setValidationError(null);
    onSave({
      slug: slug.trim(),
      description: description.trim(),
      screens: screens.map((screen, index) =>
        screen.type === "question"
          ? {
              sequence: index + 1,
              type: "question",
              questionId: screen.value,
            }
          : { sequence: index + 1, type: "level", levelSlug: screen.value },
      ),
    });
  };

  const shownError = validationError ?? errorMessage;

  return (
    <div className="fixed inset-0 z-[60] bg-black/80">
      <div className="absolute top-1/2 left-1/2 flex max-h-[90dvh] w-[480px] -translate-x-1/2 -translate-y-1/2 flex-col gap-4 overflow-y-auto rounded-lg bg-[#4b2a86] p-6 text-left text-white shadow-lg">
        <h2 className="text-xl text-amber-300">
          {scheme ? "Edit scheme" : "Add scheme"}
        </h2>

        <CustomInput
          value={slug}
          setValue={setSlug}
          disabled={isSaving}
          placeholder="Slug"
        />
        <CustomInput
          value={description}
          setValue={setDescription}
          disabled={isSaving}
          placeholder="Description"
        />

        <div className="flex flex-col gap-2">
          <p className="text-xs font-semibold tracking-wide text-violet-200 uppercase">
            Screens
          </p>
          {screens.map((screen, index) => (
            <div key={index} className="flex items-center gap-2">
              <span className="w-6 text-sm text-amber-300">{index + 1}.</span>
              <span className="w-14 text-xs text-violet-200 uppercase">
                {screen.type === "question" ? "Dialog" : "Level"}
              </span>
              <CustomSelect
                className="min-w-0 flex-1"
                value={screen.value}
                setValue={(value) => {
                  setValueAt(index, value);
                }}
                options={screenOptions(screen)}
                placeholder={
                  screen.type === "question"
                    ? "Select dialog..."
                    : "Select level..."
                }
                disabled={isSaving}
              />
              <button
                className="flex h-8 w-8 items-center justify-center rounded-md bg-violet-500 text-sm text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
                aria-label="Move screen up"
                disabled={isSaving || index === 0}
                onClick={() => {
                  moveScreen(index, -1);
                }}
              >
                <ArrowUp className="h-4 w-4" strokeWidth={2.5} aria-hidden />
              </button>
              <button
                className="flex h-8 w-8 items-center justify-center rounded-md bg-violet-500 text-sm text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
                aria-label="Move screen down"
                disabled={isSaving || index === screens.length - 1}
                onClick={() => {
                  moveScreen(index, 1);
                }}
              >
                <ArrowDown className="h-4 w-4" strokeWidth={2.5} aria-hidden />
              </button>
              <button
                className="flex h-8 w-8 items-center justify-center rounded-md bg-red-500 text-sm text-white transition-colors hover:bg-red-400 disabled:cursor-not-allowed disabled:opacity-50"
                aria-label="Remove screen"
                disabled={isSaving}
                onClick={() => {
                  setScreens((prev) => prev.filter((_, i) => i !== index));
                }}
              >
                <X className="h-4 w-4" strokeWidth={2.5} aria-hidden />
              </button>
            </div>
          ))}
          <div className="flex gap-2">
            <button
              className="h-8 rounded-md bg-violet-500 px-3 py-1 text-[0.8rem] font-semibold text-white transition-colors hover:bg-violet-400 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={isSaving}
              onClick={() => {
                setScreens((prev) => [...prev, { type: "level", value: "" }]);
              }}
            >
              Add level
            </button>
            <button
              className="h-8 rounded-md bg-cyan-500 px-3 py-1 text-[0.8rem] font-semibold text-white transition-colors hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={isSaving}
              onClick={() => {
                setScreens((prev) => [
                  ...prev,
                  { type: "question", value: "" },
                ]);
              }}
            >
              Add dialog
            </button>
          </div>
        </div>

        {shownError !== null && (
          <p className="text-xs text-red-400">{shownError}</p>
        )}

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
            onClick={handleSave}
            disabled={isSaving}
          >
            {isSaving ? "Saving..." : "Save"}
          </button>
        </div>
      </div>
      {newDialogIndex !== null && (
        <CreatorNewDialogModal
          onClose={() => {
            setNewDialogIndex(null);
          }}
          onCreated={handleDialogCreated}
        />
      )}
    </div>
  );
}
