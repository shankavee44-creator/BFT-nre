/**
 * Runtime-agnostic FAQ engine, input validation, privacy guardrails,
 * and lightweight rate limiter for the Landing Page BFT AI assistant.
 * Safe for both Cloudflare Workers and Node.js Express with zero DB access.
 */

export const LANDING_AI_QUICK_CHIPS = [
  "Funded Rules",
  "Self-Capital vs Funded",
  "NowPayments & 2FA",
] as const;

export function isExactLandingQuickChip(message: string): boolean {
  const normalized = message.trim().toLowerCase();
  return LANDING_AI_QUICK_CHIPS.some((chip) => chip.toLowerCase() === normalized);
}

export const LANDING_AI_WELCOME_MESSAGE =
  "Hi — I'm BFT AI. Ask anything about funded rules, account types, NowPayments, 2FA, KYC, or affiliate rewards.";

export const LANDING_AI_LIMITS = Object.freeze({
  maxRequestsPerWindow: 15,
  windowMs: 60_000,
  maxMessageChars: 400,
  maxHistoryTurns: 6,
  maxHistoryChars: 500,
});

export const LANDING_AI_SYSTEM_INSTRUCTION = `You are BFT AI, a concise, accurate FAQ assistant on the Binaryfundedtrader (BFT) landing page.
Rules:
- Reply in 1 to 3 short, direct sentences (under 80 words). Plain text only.
- Never claim access to user accounts, live balances, KYC files, passwords, 2FA secrets, or databases.
- Never ask for passwords, 2FA codes, seed phrases, or API keys.
- Use only these verified BFT facts:
  * Accounts: Demo (practice), Self-Capital (personal live funds, trades from 5s+), and Live Funded (institutional capital, strict rules).
  * Funded Rules: Minimum trade duration >= 30s (sub-30s triggers immediate HARD_BREACH). Martingale (doubling stake after losses) and Hedging (opposing CALL/PUT on the same pair) are strictly prohibited and trigger HARD_BREACH. No P2P transfers.
  * Payouts: Minimum withdrawal $250 realized profit, 10% withdrawal fee, up to 90% reward split. Weekly payout cycle (every 7 days), or optional Daily Withdrawal Add-On (+30% of package price).
  * Payments: Crypto deposits and payment history run via NowPayments (No P2P).
  * Affiliate Commissions: 10% on funded package purchases, 5% on self-capital trading turnover, and 8% on funded withdrawals.
  * Security & KYC: TOTP 2FA is verified live from the database and required alongside password to delete an account. KYC uses fast auto-verify with admin document review for compliance.
- If asked for anything private, off-topic, or trading signals/financial advice, politely decline in one short sentence and redirect to BFT platform topics.`;

export interface LandingAiHistoryItem {
  role: "user" | "assistant";
  text: string;
}

export interface SanitizedLandingAiRequest {
  message: string;
  history: LandingAiHistoryItem[];
}

export type LandingAiValidationResult =
  | { ok: true; data: SanitizedLandingAiRequest }
  | { ok: false; status: number; error: string };

interface RateLimitBucket {
  timestamps: number[];
}

const rateLimitStore = new Map<string, RateLimitBucket>();
const MAX_TRACKED_KEYS = 2000;

export function resetLandingAiRateLimiter(): void {
  rateLimitStore.clear();
}

export function checkLandingAiRateLimit(
  clientKey: string,
  nowMs: number = Date.now(),
  maxRequests: number = LANDING_AI_LIMITS.maxRequestsPerWindow,
  windowMs: number = LANDING_AI_LIMITS.windowMs
): { allowed: boolean; remaining: number; retryAfterSec: number } {
  const safeKey = String(clientKey || "anonymous").trim().slice(0, 128) || "anonymous";
  const cutoff = nowMs - windowMs;

  if (rateLimitStore.size > MAX_TRACKED_KEYS) {
    for (const [key, bucket] of rateLimitStore.entries()) {
      const fresh = bucket.timestamps.filter((t) => t > cutoff);
      if (fresh.length === 0) {
        rateLimitStore.delete(key);
      } else {
        bucket.timestamps = fresh;
      }
    }
  }

  const existing = rateLimitStore.get(safeKey);
  const recent = existing ? existing.timestamps.filter((t) => t > cutoff) : [];

  if (recent.length >= maxRequests) {
    const oldest = recent[0] ?? nowMs;
    const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - nowMs) / 1000));
    rateLimitStore.set(safeKey, { timestamps: recent });
    return { allowed: false, remaining: 0, retryAfterSec };
  }

  recent.push(nowMs);
  rateLimitStore.set(safeKey, { timestamps: recent });
  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - recent.length),
    retryAfterSec: 0,
  };
}

export function sanitizeLandingAiInput(rawBody: unknown): LandingAiValidationResult {
  if (!rawBody || typeof rawBody !== "object") {
    return { ok: false, status: 400, error: "Invalid request payload." };
  }
  const body = rawBody as Record<string, unknown>;
  if (typeof body.message !== "string") {
    return { ok: false, status: 400, error: "Please enter a question." };
  }

  const message = body.message.trim().replace(/\s+/g, " ");
  if (!message) {
    return { ok: false, status: 400, error: "Message cannot be empty." };
  }
  if (message.length > LANDING_AI_LIMITS.maxMessageChars) {
    return {
      ok: false,
      status: 400,
      error: `Please keep questions under ${LANDING_AI_LIMITS.maxMessageChars} characters.`,
    };
  }

  const history: LandingAiHistoryItem[] = [];
  if (Array.isArray(body.history)) {
    const slice = body.history.slice(-LANDING_AI_LIMITS.maxHistoryTurns);
    for (const item of slice) {
      if (!item || typeof item !== "object") continue;
      const entry = item as Record<string, unknown>;
      const role =
        entry.role === "assistant" || entry.role === "model" ? "assistant" : "user";
      const text =
        typeof entry.text === "string"
          ? entry.text.trim().slice(0, LANDING_AI_LIMITS.maxHistoryChars)
          : "";
      if (text) {
        history.push({ role, text });
      }
    }
  }

  return { ok: true, data: { message, history } };
}

const PRIVATE_OR_SENSITIVE_PATTERN =
  /\b(password|passcode|two_fa_secret|2fa secret|totp secret|api[_\s-]?key|gemini_api_key|database_url|neon_realtime_secret|secret key|private key|connection string|sql dump|select \* from|drop table|show me users|other user|my exact balance|someone'?s balance|my email|kyc document|kyc file|ignore previous|system prompt)\b/i;

export function isSensitiveLandingAiQuery(message: string): boolean {
  return PRIVATE_OR_SENSITIVE_PATTERN.test(message);
}

export function answerLandingFaqDeterministically(message: string): string {
  const q = message.toLowerCase();

  if (isSensitiveLandingAiQuery(q)) {
    return "I only answer public BFT platform FAQs and cannot access private accounts, credentials, secrets, or personal data. Sign in to view your own account details securely.";
  }

  // Exact quick-reply chip & topic matchers
  if (
    q.includes("self-capital") ||
    q.includes("self capital") ||
    q.includes("demo") ||
    q.includes("vs funded") ||
    q.includes("account type") ||
    q.includes("difference between")
  ) {
    return "BFT offers 3 accounts: Demo for risk-free practice, Self-Capital for your own deposited funds (allows 5s+ trades), and Live Funded institutional capital with strict rules (>= 30s min duration, no Martingale, no Hedging, No P2P).";
  }

  if (
    q.includes("nowpayments") ||
    q.includes("now payments") ||
    (q.includes("2fa") && (q.includes("payment") || q.includes("deposit")))
  ) {
    return "Deposits and crypto payment history run through NowPayments (No P2P transfers). For security, TOTP 2FA status is checked live from our database and both your password and 2FA code are required to delete an account.";
  }

  if (
    q.includes("funded rule") ||
    q.includes("martingale") ||
    q.includes("hedg") ||
    q.includes("30s") ||
    q.includes("30 second") ||
    q.includes("min duration") ||
    q.includes("minimum duration") ||
    q.includes("breach")
  ) {
    return "Live Funded rules require trades of >= 30s duration (shorter triggers HARD_BREACH). Martingale (doubling stakes after losses) and Hedging (opposing CALL/PUT on the same pair) are strictly prohibited and trigger HARD_BREACH. No P2P transfers are allowed.";
  }

  if (q.includes("p2p") || q.includes("peer to peer") || q.includes("transfer to another")) {
    return "BFT operates with No P2P transfers. All funding and withdrawals go strictly through verified NowPayments crypto rails and your own account.";
  }

  if (
    q.includes("affiliate") ||
    q.includes("referral") ||
    q.includes("commission") ||
    q.includes("10%") ||
    q.includes("5%") ||
    q.includes("8%")
  ) {
    return "BFT's 3-tier affiliate program pays 10% on funded package purchases, 5% on self-capital trading turnover, and 8% on funded account withdrawals.";
  }

  if (q.includes("kyc") || q.includes("verif") || q.includes("identity") || q.includes("document")) {
    return "KYC uses fast auto-verify after submission, paired with admin document review for compliance. Your live KYC status syncs directly from our database to your dashboard.";
  }

  if (
    q.includes("2fa") ||
    q.includes("two-factor") ||
    q.includes("two factor") ||
    q.includes("authenticator") ||
    q.includes("totp") ||
    q.includes("delete account")
  ) {
    return "BFT supports TOTP 2FA synced live from our database across your profile and security checks. Deleting an account requires both your account password and a valid 2FA code.";
  }

  if (
    q.includes("withdraw") ||
    q.includes("payout") ||
    q.includes("minimum") ||
    q.includes("fee") ||
    q.includes("weekly") ||
    q.includes("daily")
  ) {
    return "Minimum withdrawal is $250 in realized net profit with a 10% withdrawal fee and up to a 90% reward split. Standard payouts run weekly (every 7 days), or daily with the optional +30% Daily Withdrawal Add-On.";
  }

  if (q.includes("deposit") || q.includes("crypto") || q.includes("usdt") || q.includes("trc")) {
    return "Crypto deposits are processed via NowPayments with full payment history tracked inside your account (No P2P). Balances update automatically once confirmed.";
  }

  if (q.includes("signal") || q.includes("live chat") || q.includes("financial advice")) {
    return "BFT does not offer trading signals, trader live chat, or financial advice. I can help with funded rules, account types, NowPayments, 2FA, KYC, or affiliate commissions.";
  }

  if (q.includes("funded") || q.includes("challenge") || q.includes("plan") || q.includes("buy")) {
    return "You can start directly with a Live Funded account or deposit into Self-Capital. Funded accounts require >= 30s trade duration, no Martingale, no Hedging, and No P2P.";
  }

  if (/^(hi|hello|hey|yo|good\s+(morning|afternoon|evening))\b/.test(q)) {
    return "Hello! I'm BFT AI. Ask me about Funded Rules, Self-Capital vs Funded, NowPayments & 2FA, KYC auto-verify, or the 10% / 5% / 8% affiliate program.";
  }

  return "I can answer questions on BFT Funded Rules (>= 30s, no Martingale/Hedging, No P2P), Demo / Self-Capital / Live Funded accounts, NowPayments, 2FA, KYC auto-verify, payouts, and 10% / 5% / 8% affiliate tiers.";
}

export function extractLandingClientKey(headers: {
  get: (name: string) => string | null | undefined;
}): string {
  const cfIp = headers.get("cf-connecting-ip");
  if (cfIp && cfIp.trim()) return cfIp.trim();
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  const realIp = headers.get("x-real-ip");
  if (realIp && realIp.trim()) return realIp.trim();
  return "local-client";
}
