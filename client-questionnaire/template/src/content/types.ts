// The typed questionnaire. scripts/encode_content.mjs writes content/questionnaire.md into
// this shape (src/content/questions.generated.ts); nothing in the app hand-encodes content.
// Every answerable thing has a stable id derived from its item code and its label; the ids
// are the keys stored in answers.json.

export type Block =
  | { type: "text"; text: string }
  | { type: "labelled"; label: string; text: string }
  | { type: "steps"; label?: string; items: string[] };

export type ToggleField = {
  type: "toggle";
  id: string;
  label: string;
  // A short text answer that belongs to the toggle line ("Done. The address is: ______").
  inlineText?: { id: string; label: string };
  // Toggles in the same group exclude each other ("Not needed, or: Done").
  group?: string;
};

export type TextField = {
  type: "text";
  id: string;
  label: string;
  required: boolean;
  // Passwords and sign-in details: masked on screen with a Show toggle, printed in plain text.
  secret?: boolean;
  // A single-line input at a fixed width instead of a growing textarea.
  short?: boolean;
};

export type BoxesField = {
  type: "boxes";
  id: string;
  boxes: { id: string; label: string }[];
};

export type Field = ToggleField | TextField | BoxesField;

export type Item = {
  id: string;
  code: string;
  title: string;
  // Present for the numbered questions in a section without ### items.
  ordinal?: number;
  // Set by an "Upload:" line in the markdown; without one the item has no file box.
  // "main": the file is the answer. An attached file then counts as done for the item's
  // checkbox lines, or for the item itself when it has no answer lines.
  // "optional": an "Attach files (optional)" box that never counts.
  upload?: "main" | "optional";
  blocks: Block[];
  fields: Field[];
};

export type Section = {
  key: string;
  title: string;
  intro: Block[];
  items: Item[];
};

export type Questionnaire = {
  title: string;
  byline: string;
  intro: Block[];
  sections: Section[];
  closing: string[];
  footer: string;
};
