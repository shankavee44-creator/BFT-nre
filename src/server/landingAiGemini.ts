import { GoogleGenAI } from "@google/genai";
import {
  LANDING_AI_SYSTEM_INSTRUCTION,
  answerLandingFaqDeterministically,
  isExactLandingQuickChip,
  isSensitiveLandingAiQuery,
  type LandingAiHistoryItem,
} from "../utils/landingAiFaq";

export interface LandingAiReplyResult {
  reply: string;
  source: "gemini" | "faq";
}

const GEMINI_TIMEOUT_MS = 4500;

function getServerGeminiKey(): string {
  return String(process.env.GEMINI_API_KEY || "").trim();
}

export async function generateNodeLandingAiReply(input: {
  message: string;
  history: LandingAiHistoryItem[];
}): Promise<LandingAiReplyResult> {
  if (isSensitiveLandingAiQuery(input.message) || isExactLandingQuickChip(input.message)) {
    return {
      reply: answerLandingFaqDeterministically(input.message),
      source: "faq",
    };
  }

  const apiKey = getServerGeminiKey();
  if (!apiKey) {
    return {
      reply: answerLandingFaqDeterministically(input.message),
      source: "faq",
    };
  }

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });

    const formattedHistory = input.history
      .map((item) => `${item.role === "assistant" ? "Assistant" : "User"}: ${item.text}`)
      .join("\n");
    const promptInput = formattedHistory
      ? `Recent conversation:\n${formattedHistory}\n\nUser question: ${input.message}`
      : input.message;

    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error("Landing AI timeout")), GEMINI_TIMEOUT_MS);
    });

    const interaction = await Promise.race([
      ai.interactions.create({
        model: "gemini-helium",
        input: promptInput,
        system_instruction: LANDING_AI_SYSTEM_INSTRUCTION,
        generation_config: { thinking_level: "minimal" },
        store: false,
      }),
      timeoutPromise,
    ]);

    const text = interaction.output_text?.trim();
    if (text) {
      return {
        reply: text.slice(0, 600),
        source: "gemini",
      };
    }
  } catch (err) {
    console.warn("[LandingAI] Falling back to deterministic FAQ:", (err as Error)?.message || err);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }

  return {
    reply: answerLandingFaqDeterministically(input.message),
    source: "faq",
  };
}
