/**
 * Label operations for PLANKA API.
 */
import { plankaClient } from "../client.js";
import { assertSafeId } from "../ids.js";
import { withContext } from "../errors.js";
import { Label, CardLabel } from "../schemas/entities.js";
import {
  CreateLabelSchema,
  UpdateLabelSchema,
  AddLabelToCardSchema,
  CreateLabelInput,
  UpdateLabelInput,
  AddLabelToCardInput,
} from "../schemas/requests.js";
import { LabelResponse, CardLabelResponse } from "../schemas/responses.js";
import { getCard } from "./cards.js";

/**
 * Create a new label on a board.
 */
export async function createLabel(input: CreateLabelInput): Promise<Label> {
  assertSafeId("boardId", input.boardId);
  const validated = CreateLabelSchema.parse(input);

  const response = await withContext("creating label", "Board", validated.boardId, () =>
    plankaClient.post<unknown>(`/api/boards/${validated.boardId}/labels`, {
      name: validated.name,
      color: validated.color,
      position: validated.position,
    })
  );

  const parsed = LabelResponse.parse(response);
  return parsed.item;
}

/**
 * Update a label's properties.
 */
export async function updateLabel(
  labelId: string,
  input: UpdateLabelInput
): Promise<Label> {
  assertSafeId("labelId", labelId);
  const validated = UpdateLabelSchema.parse(input);

  const response = await withContext("updating label", "Label", labelId, () =>
    plankaClient.patch<unknown>(`/api/labels/${labelId}`, validated)
  );

  const parsed = LabelResponse.parse(response);
  return parsed.item;
}

/**
 * Delete a label.
 */
export async function deleteLabel(labelId: string): Promise<void> {
  assertSafeId("labelId", labelId);
  await withContext("deleting label", "Label", labelId, () =>
    plankaClient.delete(`/api/labels/${labelId}`)
  );
}

/**
 * Add a label to a card.
 * Uses PLANKA 2.0 /card-labels endpoint.
 */
export async function addLabelToCard(input: AddLabelToCardInput): Promise<CardLabel> {
  assertSafeId("cardId", input.cardId);
  assertSafeId("labelId", input.labelId);
  const validated = AddLabelToCardSchema.parse(input);

  const response = await withContext("adding label to card", "Card", validated.cardId, () =>
    plankaClient.post<unknown>(`/api/cards/${validated.cardId}/card-labels`, {
      labelId: validated.labelId,
    })
  );

  const parsed = CardLabelResponse.parse(response);
  return parsed.item;
}

/**
 * Remove a label from a card.
 * Uses PLANKA 2.0 /card-labels endpoint.
 *
 * Note: We need the cardLabelId (the junction record ID), not the labelId.
 * This function finds the correct cardLabelId from the card's existing labels.
 */
export async function removeLabelFromCard(
  cardId: string,
  labelId: string
): Promise<void> {
  assertSafeId("cardId", cardId);
  assertSafeId("labelId", labelId);
  // Get the card to find the cardLabel record
  const cardDetails = await getCard(cardId);
  const cardLabel = cardDetails.cardLabels.find(
    (cl) => cl.labelId === labelId
  );

  if (!cardLabel) {
    // Label not on card, nothing to remove
    return;
  }

  await withContext("removing label from card", "Card", cardId, () =>
    plankaClient.delete(`/api/cards/${cardId}/card-labels/${cardLabel.id}`)
  );
}

/**
 * Set labels on a card (add some, remove others).
 */
export async function setCardLabels(
  cardId: string,
  addLabelIds?: string[],
  removeLabelIds?: string[]
): Promise<void> {
  // Validate everything up front so a bad ID cannot leave a half-applied change.
  assertSafeId("cardId", cardId);
  for (const labelId of addLabelIds ?? []) assertSafeId("addLabelIds", labelId);
  for (const labelId of removeLabelIds ?? []) assertSafeId("removeLabelIds", labelId);

  // Remove labels first
  if (removeLabelIds && removeLabelIds.length > 0) {
    for (const labelId of removeLabelIds) {
      await removeLabelFromCard(cardId, labelId);
    }
  }

  // Add labels
  if (addLabelIds && addLabelIds.length > 0) {
    for (const labelId of addLabelIds) {
      try {
        await addLabelToCard({ cardId, labelId });
      } catch (error) {
        // Ignore if label already on card
        const message = error instanceof Error ? error.message : String(error);
        if (!message.includes("already")) {
          throw error;
        }
      }
    }
  }
}
