// The questionnaire the app renders: the generated content plus the flat views used by the
// form, the progress count and the API validation. Regenerate with `npm run encode`.

import { questionnaire as generated } from "./questions.generated";
import { site } from "./site";
import type { Item, Questionnaire, Section } from "./types";

export type { Block, BoxesField, Field, Item, Questionnaire, Section, TextField, ToggleField } from "./types";

export const questionnaire: Questionnaire = {
  ...generated,
  byline: site.byline || generated.byline,
};

export type FieldKind = "toggle" | "text";

export type FlatField = {
  id: string;
  kind: FieldKind;
  itemId: string;
  sectionKey: string;
  label: string;
  required: boolean;
  // Passwords and sign-in details: masked on screen with a Show toggle.
  secret: boolean;
  group?: string;
  // "boxes" fields are stored as one text value per box; this names the parent box group.
  boxesId?: string;
};

export function flattenFields(q: Questionnaire = questionnaire): FlatField[] {
  const out: FlatField[] = [];
  for (const section of q.sections) {
    for (const item of section.items) {
      for (const field of item.fields) {
        if (field.type === "toggle") {
          out.push({
            id: field.id,
            kind: "toggle",
            itemId: item.id,
            sectionKey: section.key,
            label: field.label,
            required: true,
            secret: false,
            group: field.group,
          });
          if (field.inlineText) {
            out.push({
              id: field.inlineText.id,
              kind: "text",
              itemId: item.id,
              sectionKey: section.key,
              label: field.inlineText.label,
              required: true,
              secret: false,
            });
          }
        } else if (field.type === "text") {
          out.push({
            id: field.id,
            kind: "text",
            itemId: item.id,
            sectionKey: section.key,
            label: field.label,
            required: field.required,
            secret: field.secret === true,
          });
        } else {
          for (const box of field.boxes) {
            out.push({
              id: box.id,
              kind: "text",
              itemId: item.id,
              sectionKey: section.key,
              label: box.label,
              required: false,
              secret: false,
              boxesId: field.id,
            });
          }
        }
      }
    }
  }
  return out;
}

export const flatFields: FlatField[] = flattenFields();

export const fieldById: ReadonlyMap<string, FlatField> = new Map(flatFields.map((f) => [f.id, f]));

export function allItems(q: Questionnaire = questionnaire): { section: Section; item: Item }[] {
  return q.sections.flatMap((section) => section.items.map((item) => ({ section, item })));
}
