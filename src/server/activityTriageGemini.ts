import { GoogleGenAI } from "@google/genai";
import {
  sanitizeEventMetadata,
  validateAiTriageOutput,
  type AiTriageResult,
  type RiskFlagRecord,
} from "../utils/activityWatcher.ts";

const TRIAGE_MODEL = "gemini-helium";
const TRIAGE_TIMEOUT_MS = 12_000;

const TRIAGE_SYSTEM_INSTRUCTION = `You are a read-only risk triage assistant for an internal trading operations console.
Your ONLY job is to summarize deterministic open risk_flags and recommend one review action per flag:
- "hold": pause payouts/changes until human admin verifies account safety.
- "inspect": open the user profile/trades/logs to investigate further.
- "approve": low-risk signal that appears safe to clear after brief human confirmation.

STRICT RULES:
- Never instruct automatic balance mutations, automatic trade settlements, or automatic commission changes.
- Be concise, factual, and strictly based on the provided flag evidence.
- Keep overview under 2 sentences and each flag summary under 1 sentence.`;

export async function runGeminiRiskFlagTriage(
  openFlags: RiskFlagRecord[],
  apiKeyOverride?: string
): Promise<{ ok: true; triage: AiTriageResult } | { ok: false; status: number; error: string }> {
  const procKey =
    typeof process !== "undefined" && process?.env ? String(process.env.GEMINI_API_KEY || "") : "";
  const apiKey = String(apiKeyOverride || procKey || "").trim();
  if (!apiKey) {
    return {
      ok: false,
      status: 503,
      error: "GEMINI_API_KEY is not configured on the server. Add it in Settings > Secrets to run AI Triage.",
    };
  }

  const batch = openFlags.slice(0, 25);
  if (batch.length === 0) {
    return {
      ok: true,
      triage: {
        overview: "No open risk flags require triage right now.",
        items: [],
        generatedAt: new Date().toISOString(),
        model: TRIAGE_MODEL,
      },
    };
  }

  const allowedIds = new Set(batch.map((f) => String(f.id)));
  const payload = batch.map((f) => ({
    flagId: String(f.id),
    userRef: f.user_email || f.user_id || "unknown",
    ruleCode: f.rule_code,
    severity: f.severity,
    status: f.status,
    title: f.title,
    description: f.description,
    evidence: sanitizeEventMetadata(f.evidence),
    ruleSuggestedAction: f.suggested_action,
  }));

  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });

    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error("AI triage request timed out")), TRIAGE_TIMEOUT_MS);
    });

    const interaction = await Promise.race([
      ai.interactions.create({
        model: TRIAGE_MODEL,
        system_instruction: TRIAGE_SYSTEM_INSTRUCTION,
        input: `Summarize these open risk flags and suggest Approve, Hold, or Inspect for each flagId:\n${JSON.stringify(payload)}`,
        generation_config: { thinking_level: "low" },
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              overview: {
                type: "string",
                description: "Concise 1-2 sentence triage summary across the open queue.",
              },
              items: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    flagId: { type: "string" },
                    recommendedAction: {
                      type: "string",
                      enum: ["approve", "hold", "inspect"],
                    },
                    summary: { type: "string" },
                  },
                  required: ["flagId", "recommendedAction", "summary"],
                },
              },
            },
            required: ["overview", "items"],
          },
        },
      }),
      timeoutPromise,
    ]);

    const rawText = interaction.output_text?.trim();
    if (!rawText) {
      return {
        ok: false,
        status: 502,
        error: "AI triage returned an empty response. Please retry.",
      };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      return {
        ok: false,
        status: 502,
        error: "AI triage returned malformed JSON. Please retry.",
      };
    }

    const triage = validateAiTriageOutput(
      parsed,
      allowedIds,
      new Date().toISOString(),
      TRIAGE_MODEL
    );
    return { ok: true, triage };
  } catch (err: any) {
    const msg = String(err?.message || err || "Unknown AI triage error");
    const status = msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")
      ? 429
      : msg.includes("403") || msg.includes("PERMISSION_DENIED") || msg.includes("API_KEY_INVALID")
      ? 403
      : 502;
    return {
      ok: false,
      status,
      error: `AI triage unavailable: ${msg.slice(0, 220)}`,
    };
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
}
