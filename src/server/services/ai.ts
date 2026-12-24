// ──────────────────────────────────────────────
// Roster Matrix — AI Service (Anthropic Claude)
// Shared Claude client and prompt helpers
// ──────────────────────────────────────────────

import Anthropic from "@anthropic-ai/sdk";
import { TRPCError } from "@trpc/server";
import { CURRENT_SEASON_START, SALARY_CAP, toShortLabel } from "@/lib/season";

const MODEL = "claude-sonnet-5-6";
// This model always thinks before answering, and thinking counts toward
// max_tokens, so every request gets this much headroom on top of its own limit.
const THINKING_HEADROOM = 4000;
const MAX_RETRIES = 3;
const BASE_DELAY_MS = 2000;

let client: Anthropic | null = null;

export function getAIClient(): Anthropic {
  if (!client) {
    client = new Anthropic({
      apiKey: process.env.ANTHROPIC_API_KEY!,
    });
  }
  return client;
}

export function isAIEnabled(): boolean {
  return !!process.env.ANTHROPIC_API_KEY;
}

function isRetryableError(err: unknown): boolean {
  if (err instanceof Anthropic.APIError) {
    return err.status === 529 || err.status === 503 || err.status === 429;
  }
  return false;
}

async function withRetry<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (isRetryableError(err) && attempt < MAX_RETRIES - 1) {
        const delay = BASE_DELAY_MS * Math.pow(2, attempt); // 2s, 4s, 8s
        await new Promise((r) => setTimeout(r, delay));
        continue;
      }
      if (isRetryableError(err)) {
        throw new TRPCError({
          code: "SERVICE_UNAVAILABLE",
          message:
            "AI service is temporarily busy. Please try again in a moment.",
        });
      }
      throw err;
    }
  }
  throw new Error("Unreachable");
}

export const SYSTEM_PROMPT = `You are an elite NHL contract analytics assistant embedded in "Roster Matrix," a professional analytics platform used by NHL General Managers, agents, and executives.

Key context:
- Value scores range from 0–99 (higher = better value relative to contract)
- Score 75+ = significantly outperforming contract
- Score 60–74 = outperforming
- Score 45–59 = fair value
- Score 30–44 = underperforming
- Score below 30 = significantly underperforming
- The current salary cap (${toShortLabel(CURRENT_SEASON_START)}) is $${SALARY_CAP / 1_000_000}M
- Positions: C (Center), LW (Left Wing), RW (Right Wing), D (Defense), G (Goalie)
- AAV = Average Annual Value of a contract
- Team cap totals and cap space are understated or overstated because some current contracts are missing from the database. Do not base conclusions on them; if you mention one, call it an estimate from incomplete contract data
- NMC = No-Movement Clause, NTC = No-Trade Clause

Always be precise with numbers. Use executive-level language — concise, data-backed, actionable. Never fabricate player data; only use what is provided to you.`;

/** Single entry point for Claude calls: model, limits and text extraction. */
export async function callModel(params: {
  system: string;
  messages: Anthropic.MessageParam[];
  maxTokens: number;
}): Promise<string> {
  const ai = getAIClient();
  const response = await withRetry(() =>
    ai.messages.create({
      model: MODEL,
      max_tokens: params.maxTokens + THINKING_HEADROOM,
      output_config: { effort: "low" },
      system: params.system,
      messages: params.messages,
    }),
  );

  // Replies can start with thinking blocks, so never assume content[0] is text
  const text = extractText(response.content);
  if (!text) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "The AI service returned an empty answer. Please try again.",
    });
  }
  return text;
}

export function extractText(
  content: ReadonlyArray<{ type: string; text?: string }>,
): string {
  return content
    .filter((block) => block.type === "text")
    .map((block) => block.text ?? "")
    .join("")
    .trim();
}

/** Parse JSON from a reply, tolerating code fences or a line of preamble. */
export function parseJSONReply<T>(reply: string): T {
  const text = reply
    .trim()
    .replace(/^```(?:json)?\s*\n?/, "")
    .replace(/\n?```\s*$/, "");
  try {
    return JSON.parse(text) as T;
  } catch {
    const match = text.match(/\{[\s\S]*\}|\[[\s\S]*\]/);
    if (match) return JSON.parse(match[0]) as T;
    throw new Error("Failed to parse AI response as JSON");
  }
}

export async function generateText(
  userPrompt: string,
  options?: { maxTokens?: number },
): Promise<string> {
  return callModel({
    system: SYSTEM_PROMPT,
    messages: [{ role: "user", content: userPrompt }],
    maxTokens: options?.maxTokens ?? 2048,
  });
}

export async function generateJSON<T>(
  userPrompt: string,
  options?: { maxTokens?: number },
): Promise<T> {
  const reply = await callModel({
    system:
      SYSTEM_PROMPT +
      "\n\nYou MUST respond with valid JSON only. No markdown, no code fences, no explanation outside the JSON.",
    messages: [{ role: "user", content: userPrompt }],
    maxTokens: options?.maxTokens ?? 2048,
  });
  return parseJSONReply<T>(reply);
}
