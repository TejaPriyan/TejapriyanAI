/**
 * Request validation and history sanitization helpers for /api/chat.
 */

export const VALID_EFFORTS = ["fast", "think", "max", "ultra"] as const;
export type EffortLevel = (typeof VALID_EFFORTS)[number];

/** How many past messages feed the model, per effort tier. */
export const HISTORY_WINDOW: Record<EffortLevel, number> = {
  fast: 30,
  think: 50,
  max: 80,
  ultra: 80,
};

export const MAX_TEXT_CHARS = 32_000;
/** 4 MB file -> ~5.33 MB base64 + data-URL overhead; 6.5M chars is a safe ceiling. */
export const MAX_IMAGE_CHARS = 6_500_000;
export const IMAGE_DATA_URL = /^data:image\/(png|jpe?g|webp|gif);base64,[^\s]+$/i;
export const CHAT_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

export type SanitizedHistoryItem = {
  role: "user" | "assistant";
  content: string;
  imageData: string | null;
};

export function isValidEffort(value: unknown): value is EffortLevel {
  return (
    typeof value === "string" &&
    (VALID_EFFORTS as readonly string[]).includes(value)
  );
}

export function isValidImageDataUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= MAX_IMAGE_CHARS &&
    IMAGE_DATA_URL.test(value)
  );
}

export function isValidChatId(value: unknown): value is string {
  return typeof value === "string" && CHAT_ID_PATTERN.test(value);
}

export function sanitizeClientHistory(
  clientHistory: unknown,
  effort: EffortLevel
): SanitizedHistoryItem[] {
  if (!Array.isArray(clientHistory) || clientHistory.length === 0) {
    return [];
  }

  const sanitized: SanitizedHistoryItem[] = [];
  for (const item of clientHistory) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (rec.role !== "user" && rec.role !== "assistant") continue;
    if (typeof rec.content !== "string") continue;

    sanitized.push({
      role: rec.role,
      content: rec.content.slice(0, MAX_TEXT_CHARS),
      imageData: isValidImageDataUrl(rec.imageData) ? rec.imageData : null,
    });
  }

  return sanitized.slice(-HISTORY_WINDOW[effort]);
}

export type ValidatedChatPayload =
  | {
      ok: true;
      data: {
        chatId: string | null;
        text: string;
        image: string | null;
        effort: EffortLevel;
        regenerate: boolean;
        clientHistory: SanitizedHistoryItem[];
      };
    }
  | {
      ok: false;
      status: number;
      error: string;
    };

export function validateChatRequestBody(body: unknown): ValidatedChatPayload {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, error: "Invalid request body" };
  }

  const rec = body as Record<string, unknown>;

  const rawEffort = rec.effort === undefined ? "fast" : rec.effort;
  if (!isValidEffort(rawEffort)) {
    return { ok: false, status: 400, error: "Invalid effort level" };
  }

  if (rec.regenerate !== undefined && typeof rec.regenerate !== "boolean") {
    return { ok: false, status: 400, error: "Invalid regenerate flag" };
  }
  const regenerate = rec.regenerate === true;

  if (
    rec.message !== undefined &&
    rec.message !== null &&
    typeof rec.message !== "string"
  ) {
    return { ok: false, status: 400, error: "Invalid message" };
  }
  const text = typeof rec.message === "string" ? rec.message : "";
  if (text.length > MAX_TEXT_CHARS) {
    return {
      ok: false,
      status: 413,
      error: "Message too long (max 32,000 characters)",
    };
  }

  let image: string | null = null;
  if (rec.image !== undefined && rec.image !== null && rec.image !== "") {
    if (!isValidImageDataUrl(rec.image)) {
      return { ok: false, status: 413, error: "Invalid or oversized image" };
    }
    image = rec.image;
  }

  if (!regenerate && !text.trim() && !image) {
    return { ok: false, status: 400, error: "Empty message" };
  }

  let chatId: string | null = null;
  if (rec.chatId !== undefined && rec.chatId !== null) {
    if (!isValidChatId(rec.chatId)) {
      return { ok: false, status: 400, error: "Invalid chat id" };
    }
    chatId = rec.chatId;
  }

  if (rec.history !== undefined && rec.history !== null) {
    if (!Array.isArray(rec.history)) {
      return { ok: false, status: 400, error: "Invalid history" };
    }
    for (const item of rec.history) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const entry = item as Record<string, unknown>;
      if (
        entry.imageData !== undefined &&
        entry.imageData !== null &&
        entry.imageData !== "" &&
        !isValidImageDataUrl(entry.imageData)
      ) {
        return {
          ok: false,
          status: 413,
          error: "Invalid or oversized image in history",
        };
      }
      if (
        typeof entry.content === "string" &&
        entry.content.length > MAX_TEXT_CHARS
      ) {
        return {
          ok: false,
          status: 413,
          error: "History message too long (max 32,000 characters)",
        };
      }
    }
  }

  const clientHistory = sanitizeClientHistory(rec.history, rawEffort);

  return {
    ok: true,
    data: {
      chatId,
      text,
      image,
      effort: rawEffort,
      regenerate,
      clientHistory,
    },
  };
}
