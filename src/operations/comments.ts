/**
 * Comment operations for PLANKA API.
 */
import { plankaClient } from "../client.js";
import { assertSafeId } from "../ids.js";
import { withContext } from "../errors.js";
import { Comment } from "../schemas/entities.js";
import {
  CreateCommentSchema,
  UpdateCommentSchema,
  CreateCommentInput,
  UpdateCommentInput,
} from "../schemas/requests.js";
import { CommentResponse, CommentsResponse } from "../schemas/responses.js";

/**
 * Add a comment to a card.
 */
export async function createComment(input: CreateCommentInput): Promise<Comment> {
  assertSafeId("cardId", input.cardId);
  const validated = CreateCommentSchema.parse(input);

  const response = await withContext("adding comment", "Card", validated.cardId, () =>
    plankaClient.post<unknown>(`/api/cards/${validated.cardId}/comments`, {
      text: validated.text,
    })
  );

  const parsed = CommentResponse.parse(response);
  return parsed.item;
}

/**
 * Update a comment's text.
 */
export async function updateComment(
  commentId: string,
  input: UpdateCommentInput
): Promise<Comment> {
  assertSafeId("commentId", commentId);
  const validated = UpdateCommentSchema.parse(input);

  const response = await withContext("updating comment", "Comment", commentId, () =>
    plankaClient.patch<unknown>(`/api/comments/${commentId}`, validated)
  );

  const parsed = CommentResponse.parse(response);
  return parsed.item;
}

/**
 * Delete a comment.
 */
export async function deleteComment(commentId: string): Promise<void> {
  assertSafeId("commentId", commentId);
  await withContext("deleting comment", "Comment", commentId, () =>
    plankaClient.delete(`/api/comments/${commentId}`)
  );
}

/**
 * Get all comments for a card.
 * Uses the dedicated comments endpoint since Planka 2.0 no longer
 * includes comments in the card details response.
 */
export async function getCommentsForCard(cardId: string): Promise<Comment[]> {
  assertSafeId("cardId", cardId);
  const response = await withContext("reading comments", "Card", cardId, () =>
    plankaClient.get<unknown>(`/api/cards/${cardId}/comments`)
  );
  const parsed = CommentsResponse.parse(response);
  return parsed.items.sort(
    (a, b) =>
      new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
}
