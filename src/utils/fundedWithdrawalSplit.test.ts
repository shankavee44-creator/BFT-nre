import test from "node:test";
import assert from "node:assert/strict";
import { computeFundedWithdrawalSplit, roundMoney2 } from "./neonUnifiedEngine";
import {
  adminApproveWithdrawalAtomic,
  adminDeclineWithdrawalAtomic,
  cancelWithdrawalAtomic,
  createWithdrawalAtomic,
  listUnifiedPaymentHistoryFromNeon,
} from "./neonUnifiedOperations";
import { computeWithdrawalDeduction, computeWithdrawalRefund } from "./supabaseRealtimeSync";
import type { TradingAccount, UserProfile } from "../types";

interface MockDbState {
  users: Array<Record<string, any>>;
  userProfiles: Array<Record<string, any>>;
  tradingAccounts: Array<Record<string, any>>;
  fundedAccounts: Array<Record<string, any>>;
  selfFundedAccounts: Array<Record<string, any>>;
  walletTransactions: Array<Record<string, any>>;
  withdrawals: Array<Record<string, any>>;
  transactionHistory: Array<Record<string, any>>;
  affiliateCommissions: Array<Record<string, any>>;
  userNotifications: Array<Record<string, any>>;
}

function createHarness(seed: Partial<MockDbState> = {}) {
  const state: MockDbState = {
    users: structuredClone(seed.users || []),
    userProfiles: structuredClone(seed.userProfiles || []),
    tradingAccounts: structuredClone(seed.tradingAccounts || []),
    fundedAccounts: structuredClone(seed.fundedAccounts || []),
    selfFundedAccounts: structuredClone(seed.selfFundedAccounts || []),
    walletTransactions: structuredClone(seed.walletTransactions || []),
    withdrawals: structuredClone(seed.withdrawals || []),
    transactionHistory: structuredClone(seed.transactionHistory || []),
    affiliateCommissions: structuredClone(seed.affiliateCommissions || []),
    userNotifications: structuredClone(seed.userNotifications || []),
  };

  let seq = 1;
  const nextUuid = () => {
    const n = String(seq++).padStart(12, "0");
    return `00000000-0000-4000-8000-${n}`;
  };

  function createQueryExecutor(db: MockDbState) {
    return async function q<T = Record<string, any>>(
      sql: string,
      params: any[] = []
    ): Promise<T[]> {
      const normalized = sql.replace(/\s+/g, " ").trim();

      // 1. user_profiles queries
      if (normalized.startsWith("SELECT * FROM user_profiles WHERE id = $1")) {
        return db.userProfiles.filter((r) => r.id === params[0]) as any;
      }
      if (normalized.startsWith("SELECT is_2fa_enabled, totp_secret, updated_at FROM user_profiles WHERE id = $1")) {
        return db.userProfiles.filter((r) => r.id === params[0]) as any;
      }
      if (normalized.startsWith("SELECT self_balance FROM user_profiles WHERE id = $1")) {
        return db.userProfiles.filter((r) => r.id === params[0]) as any;
      }
      if (
        normalized.startsWith("SELECT * FROM user_profiles WHERE ($1 <> '' AND id = $1) OR ($2 <> '' AND LOWER(email) = LOWER($2))")
      ) {
        const [id, email] = params;
        return db.userProfiles.filter(
          (r) =>
            (id && r.id === id) ||
            (email && String(r.email || "").toLowerCase() === String(email).toLowerCase())
        ) as any;
      }
      if (normalized.startsWith("SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1)")) {
        return db.userProfiles.filter(
          (r) => String(r.email || "").toLowerCase() === String(params[0] || "").toLowerCase()
        ) as any;
      }
      if (normalized.startsWith("SELECT * FROM user_profiles WHERE id = $1 OR UPPER(referral_code) = UPPER($1)")) {
        return db.userProfiles.filter(
          (r) =>
            r.id === params[0] ||
            String(r.referral_code || "").toUpperCase() === String(params[0] || "").toUpperCase()
        ) as any;
      }
      if (normalized.startsWith("UPDATE user_profiles SET funded_balance = $1")) {
        for (const r of db.userProfiles) {
          if (r.id === params[1]) r.funded_balance = Number(params[0]);
        }
        return [] as any;
      }
      if (normalized.startsWith("UPDATE user_profiles SET self_balance = $1, balance = $1")) {
        for (const r of db.userProfiles) {
          if (r.id === params[1]) {
            r.self_balance = Number(params[0]);
            r.balance = Number(params[0]);
          }
        }
        return [] as any;
      }
      if (normalized.startsWith("UPDATE user_profiles SET affiliate_balance = COALESCE(affiliate_balance, 0) + $1")) {
        const [amt, id] = params;
        const hit: any[] = [];
        for (const r of db.userProfiles) {
          if (r.id === id) {
            r.affiliate_balance = roundMoney2(Number(r.affiliate_balance ?? 0) + Number(amt));
            r.total_referral_earnings = roundMoney2(
              Number(r.total_referral_earnings ?? 0) + Number(amt)
            );
            hit.push({ id: r.id, affiliate_balance: r.affiliate_balance });
          }
        }
        return hit as any;
      }

      // 2. users queries
      if (normalized.startsWith("SELECT * FROM users WHERE LOWER(email) = LOWER($1)")) {
        return db.users.filter(
          (u) => String(u.email || "").toLowerCase() === String(params[0] || "").toLowerCase()
        ) as any;
      }
      if (normalized.startsWith("SELECT * FROM users WHERE id = $1::uuid")) {
        return db.users.filter((u) => u.id === params[0]) as any;
      }
      if (normalized.startsWith("INSERT INTO users (")) {
        const email = String(params[0]);
        const existing = db.users.find(
          (u) => String(u.email || "").toLowerCase() === email.toLowerCase()
        );
        if (existing) return [existing] as any;
        const created = {
          id: nextUuid(),
          email,
          full_name: params[1],
          referral_code: params[2],
          referred_by_user_id: params[3] || null,
        };
        db.users.push(created);
        return [created] as any;
      }
      if (normalized.startsWith("UPDATE users SET referred_by_user_id")) {
        for (const u of db.users) {
          if (u.id === params[1]) u.referred_by_user_id = params[0];
        }
        return [] as any;
      }

      // 3. trading_accounts queries
      if (normalized.startsWith("SELECT * FROM trading_accounts WHERE id = $1::uuid AND user_id = $2::uuid")) {
        return db.tradingAccounts.filter(
          (t) => t.id === params[0] && t.user_id === params[1]
        ) as any;
      }
      if (
        normalized.startsWith("SELECT * FROM trading_accounts WHERE legacy_account_id = $1 AND user_id = $2::uuid")
      ) {
        return db.tradingAccounts.filter(
          (t) => t.legacy_account_id === params[0] && t.user_id === params[1]
        ) as any;
      }
      if (normalized.startsWith("SELECT * FROM trading_accounts WHERE user_id = $1::uuid AND account_type = 'self_capital'")) {
        return db.tradingAccounts.filter(
          (t) => t.user_id === params[0] && t.account_type === "self_capital"
        ) as any;
      }
      if (normalized.startsWith("INSERT INTO trading_accounts (")) {
        if (normalized.includes("'live_funded'")) {
          const row = {
            id: nextUuid(),
            user_id: params[0],
            account_type: "live_funded",
            account_label: params[1],
            initial_balance: Number(params[2]),
            balance: Number(params[3]),
            status: params[4],
            breach_reason: params[5],
            legacy_account_id: params[6],
          };
          db.tradingAccounts.push(row);
          return [row] as any;
        }
        const row = {
          id: nextUuid(),
          user_id: params[0],
          account_type: "self_capital",
          initial_balance: Number(params[1]),
          balance: Number(params[1]),
          status: "active",
          legacy_account_id: params[2],
        };
        db.tradingAccounts.push(row);
        return [row] as any;
      }
      if (
        normalized.startsWith(
          "UPDATE trading_accounts SET balance = ROUND((balance - $1)::numeric, 2), updated_at = NOW() WHERE id = $2::uuid AND balance >= $1 AND status = 'active'"
        )
      ) {
        const debit = roundMoney2(Number(params[0]));
        const ta = db.tradingAccounts.find(
          (t) => t.id === params[1] && t.status === "active" && roundMoney2(t.balance) >= debit
        );
        if (!ta) return [] as any;
        ta.balance = roundMoney2(ta.balance - debit);
        return [{ balance: ta.balance }] as any;
      }
      if (
        normalized.startsWith(
          "UPDATE trading_accounts SET balance = ROUND((balance + $1)::numeric, 2), updated_at = NOW() WHERE id = $2::uuid"
        )
      ) {
        const credit = roundMoney2(Number(params[0]));
        const ta = db.tradingAccounts.find((t) => t.id === params[1]);
        if (!ta) return [] as any;
        ta.balance = roundMoney2(ta.balance + credit);
        return [{ balance: ta.balance }] as any;
      }
      if (
        normalized.startsWith(
          "UPDATE trading_accounts SET balance = ROUND((balance + $1)::numeric, 2), updated_at = NOW() WHERE legacy_account_id = $2"
        )
      ) {
        const credit = roundMoney2(Number(params[0]));
        const ta = db.tradingAccounts.find((t) => t.legacy_account_id === params[1]);
        if (!ta) return [] as any;
        ta.balance = roundMoney2(ta.balance + credit);
        return [{ balance: ta.balance }] as any;
      }

      // 4. funded_accounts & self_funded_accounts queries
      if (normalized.startsWith("SELECT * FROM funded_accounts WHERE user_id = $1")) {
        const [userId, legId, rawId, taUuid] = params;
        return db.fundedAccounts
          .filter(
            (f) =>
              f.user_id === userId &&
              (f.id === legId || f.id === rawId || (taUuid && f.trading_account_uuid === taUuid))
          )
          .sort((a, b) => (a.id === legId ? -1 : b.id === legId ? 1 : 0)) as any;
      }
      if (normalized.startsWith("SELECT * FROM funded_accounts WHERE id = $1 AND user_id = $2")) {
        return db.fundedAccounts.filter(
          (f) => f.id === params[0] && f.user_id === params[1]
        ) as any;
      }
      if (normalized.startsWith("UPDATE funded_accounts SET balance = $1, equity = $1")) {
        for (const f of db.fundedAccounts) {
          if (f.id === params[1] && f.user_id === params[2]) {
            f.balance = Number(params[0]);
            f.equity = Number(params[0]);
          }
        }
        return [] as any;
      }
      if (
        normalized.startsWith(
          "UPDATE funded_accounts SET balance = ROUND((balance + $1)::numeric, 2), equity = ROUND((equity + $1)::numeric, 2)"
        )
      ) {
        const amt = roundMoney2(Number(params[0]));
        const out: any[] = [];
        for (const f of db.fundedAccounts) {
          if (f.id === params[1] && f.user_id === params[2]) {
            f.balance = roundMoney2(Number(f.balance) + amt);
            f.equity = roundMoney2(Number(f.equity ?? f.balance) + amt);
            out.push({ balance: f.balance });
          }
        }
        return out as any;
      }
      if (normalized.startsWith("UPDATE self_funded_accounts SET balance = $1, equity = $1")) {
        for (const s of db.selfFundedAccounts) {
          if (s.user_id === params[1]) {
            s.balance = Number(params[0]);
            s.equity = Number(params[0]);
          }
        }
        return [] as any;
      }
      if (
        normalized.startsWith(
          "UPDATE self_funded_accounts SET balance = ROUND((balance + $1)::numeric, 2), equity = ROUND((equity + $1)::numeric, 2)"
        )
      ) {
        const amt = roundMoney2(Number(params[0]));
        const out: any[] = [];
        for (const s of db.selfFundedAccounts) {
          if (s.user_id === params[1]) {
            s.balance = roundMoney2(Number(s.balance) + amt);
            s.equity = roundMoney2(Number(s.equity ?? s.balance) + amt);
            out.push({ balance: s.balance });
          }
        }
        return out as any;
      }

      // 5. wallet_transactions queries
      if (normalized.startsWith("INSERT INTO wallet_transactions (")) {
        if (normalized.includes("'affiliate_commission'")) {
          const wt = {
            id: nextUuid(),
            user_id: params[0],
            account_id: null,
            tx_type: "affiliate_commission",
            network: "AFFILIATE",
            tx_hash: params[1],
            amount: Number(params[2]),
            status: "completed",
            notes: params[3],
            account_type: "affiliate",
            package_name: params[4],
            legacy_user_id: params[5],
            created_at: new Date().toISOString(),
          };
          db.walletTransactions.push(wt);
          return [wt] as any;
        }
        const wt = {
          id: nextUuid(),
          user_id: params[0],
          account_id: params[1],
          tx_type: "withdrawal",
          network: "TRC20",
          tx_hash: null,
          amount: Number(params[2]),
          status: "pending",
          notes: params[3],
          account_type: params[4],
          package_name: "USDT TRC-20 Withdrawal",
          wallet_address: params[5],
          legacy_user_id: params[6],
          created_at: new Date().toISOString(),
        };
        db.walletTransactions.push(wt);
        return [wt] as any;
      }
      if (normalized.startsWith("SELECT * FROM wallet_transactions WHERE id = $1::uuid")) {
        return db.walletTransactions.filter((w) => w.id === params[0]) as any;
      }
      if (
        normalized.startsWith("UPDATE wallet_transactions SET status = 'cancelled', updated_at = NOW() WHERE id = $1::uuid AND status = 'pending'")
      ) {
        const hit: any[] = [];
        for (const w of db.walletTransactions) {
          if (w.id === params[0] && w.status === "pending") {
            w.status = "cancelled";
            hit.push({ account_id: w.account_id });
          }
        }
        return hit as any;
      }
      if (normalized.startsWith("UPDATE wallet_transactions SET status = 'completed', updated_at = NOW() WHERE id = $1::uuid")) {
        for (const w of db.walletTransactions) {
          if (w.id === params[0]) w.status = "completed";
        }
        return [] as any;
      }
      if (normalized.startsWith("SELECT wt.*,")) {
        return db.walletTransactions.filter((w) => {
          const owner = db.users.find((u) => u.id === w.user_id);
          return (
            w.legacy_user_id === params[0] ||
            (params[1] && String(owner?.email || "").toLowerCase() === String(params[1]).toLowerCase())
          );
        }) as any;
      }

      // 6. withdrawals queries
      if (normalized.startsWith("INSERT INTO withdrawals (")) {
        const row = {
          id: params[0],
          user_id: params[1],
          account_type: params[2],
          account_id: params[3],
          amount: Number(params[4]),
          currency: "USDT",
          wallet_or_method: params[5],
          tx_hash: null,
          status: "pending",
          created_at: new Date().toISOString(),
        };
        db.withdrawals.push(row);
        return [row] as any;
      }
      if (normalized.startsWith("SELECT * FROM withdrawals WHERE id = $1")) {
        return db.withdrawals.filter((w) => w.id === params[0]) as any;
      }
      if (
        normalized.startsWith("UPDATE withdrawals SET status = $1, processed_at = NOW() WHERE id = $2 AND user_id = $3 AND status = 'pending'")
      ) {
        const hit: any[] = [];
        for (const w of db.withdrawals) {
          if (w.id === params[1] && w.user_id === params[2] && w.status === "pending") {
            w.status = params[0];
            w.processed_at = new Date().toISOString();
            hit.push({ ...w });
          }
        }
        return hit as any;
      }
      if (
        normalized.startsWith("UPDATE withdrawals SET status = $1, processed_at = NOW() WHERE id = $2 AND status = 'pending'")
      ) {
        const hit: any[] = [];
        for (const w of db.withdrawals) {
          if (w.id === params[1] && w.status === "pending") {
            w.status = params[0];
            w.processed_at = new Date().toISOString();
            hit.push({ ...w });
          }
        }
        return hit as any;
      }
      if (
        normalized.startsWith("UPDATE withdrawals SET status = 'completed', processed_at = NOW() WHERE id = $1 AND status = 'pending'")
      ) {
        const hit: any[] = [];
        for (const w of db.withdrawals) {
          if (w.id === params[0] && w.status === "pending") {
            w.status = "completed";
            w.processed_at = new Date().toISOString();
            hit.push({ ...w });
          }
        }
        return hit as any;
      }

      // 7. transaction_history queries
      if (normalized.startsWith("SELECT reference_id, balance_after FROM transaction_history WHERE id = $1")) {
        return db.transactionHistory.filter((t) => t.id === params[0]) as any;
      }
      if (normalized.startsWith("SELECT ABS(amount) AS split_amt FROM transaction_history")) {
        return db.transactionHistory
          .filter(
            (t) =>
              t.id === params[0] ||
              (t.reference_id === params[1] && t.entry_type === "company_profit_split")
          )
          .map((t) => ({ split_amt: Math.abs(Number(t.amount)) })) as any;
      }
      if (normalized.startsWith("SELECT * FROM transaction_history WHERE user_id = $1")) {
        return db.transactionHistory.filter((t) => t.user_id === params[0]) as any;
      }
      if (normalized.startsWith("INSERT INTO transaction_history (")) {
        let row: Record<string, any>;
        if (normalized.includes("'withdrawal_idempotency'")) {
          row = {
            id: params[0],
            user_id: params[1],
            account_type: params[2],
            account_id: params[3],
            entry_type: "withdrawal_idempotency",
            amount: 0,
            balance_after: Number(params[4]),
            reference_id: params[5],
            note: params[6],
            created_at: new Date().toISOString(),
          };
        } else if (normalized.includes("'company_profit_split_refund'")) {
          row = {
            id: params[0],
            user_id: params[1],
            account_type: params[2],
            account_id: params[3],
            entry_type: "company_profit_split_refund",
            amount: Number(params[4]),
            balance_after: Number(params[5]),
            reference_id: params[6],
            note: params[7],
            created_at: new Date().toISOString(),
          };
        } else if (normalized.includes("'company_profit_split'")) {
          row = {
            id: params[0],
            user_id: params[1],
            account_type: params[2],
            account_id: params[3],
            entry_type: "company_profit_split",
            amount: Number(params[4]),
            balance_after: Number(params[5]),
            reference_id: params[6],
            note: params[7],
            created_at: new Date().toISOString(),
          };
        } else if (normalized.includes("'withdrawal_refund'")) {
          row = {
            id: params[0],
            user_id: params[1],
            account_type: params[2],
            account_id: params[3],
            entry_type: "withdrawal_refund",
            amount: Number(params[4]),
            balance_after: Number(params[5]),
            reference_id: params[6],
            note: params[7],
            created_at: new Date().toISOString(),
          };
        } else if (normalized.includes("'withdrawal'")) {
          row = {
            id: params[0],
            user_id: params[1],
            account_type: params[2],
            account_id: params[3],
            entry_type: "withdrawal",
            amount: Number(params[4]),
            balance_after: Number(params[5]),
            reference_id: params[6],
            note: params[7],
            created_at: new Date().toISOString(),
          };
        } else {
          // recordLegacyTransactionHistory generic (e.g. affiliate_commission)
          row = {
            id: params[0],
            user_id: params[1],
            account_type: params[2],
            account_id: params[3],
            entry_type: params[4],
            amount: Number(params[5]),
            balance_after: Number(params[6]),
            reference_id: params[7],
            note: params[8],
            created_at: new Date().toISOString(),
          };
        }
        if (!db.transactionHistory.some((t) => t.id === row.id)) {
          db.transactionHistory.push(row);
        }
        return [row] as any;
      }

      // 8. affiliate_commissions queries
      if (normalized.startsWith("INSERT INTO affiliate_commissions (")) {
        const idempKey = String(params[9] || "");
        if (idempKey && db.affiliateCommissions.some((c) => c.idempotency_key === idempKey)) {
          return [] as any;
        }
        const row = {
          id: nextUuid(),
          earner_user_id: params[0],
          source_user_id: params[1],
          source_tx_id: params[2],
          tier_level: params[3],
          commission_rate: Number(params[4]),
          base_amount: Number(params[5]),
          commission_amount: Number(params[6]),
          source_type: params[7],
          source_id: params[8],
          idempotency_key: idempKey,
          description: params[10],
          status: "credited",
        };
        db.affiliateCommissions.push(row);
        return [{ id: row.id }] as any;
      }

      // 9. user_notifications
      if (normalized.includes("user_notifications")) {
        return [] as any;
      }

      // 10. nowpayments_invoices / bonus_history (used by listUnifiedPaymentHistoryFromNeon)
      if (normalized.includes("FROM nowpayments_invoices") || normalized.includes("FROM bonus_history")) {
        return [] as any;
      }

      return [] as any;
    };
  }

  async function runTx<T>(fn: (q: any) => Promise<T>): Promise<T> {
    const snapshot: MockDbState = structuredClone(state);
    try {
      const result = await fn(createQueryExecutor(state));
      return result;
    } catch (err) {
      // Atomic rollback on transaction error
      state.users = snapshot.users;
      state.userProfiles = snapshot.userProfiles;
      state.tradingAccounts = snapshot.tradingAccounts;
      state.fundedAccounts = snapshot.fundedAccounts;
      state.selfFundedAccounts = snapshot.selfFundedAccounts;
      state.walletTransactions = snapshot.walletTransactions;
      state.withdrawals = snapshot.withdrawals;
      state.transactionHistory = snapshot.transactionHistory;
      state.affiliateCommissions = snapshot.affiliateCommissions;
      state.userNotifications = snapshot.userNotifications;
      throw err;
    }
  }

  const runQuery = createQueryExecutor(state);

  return { state, runTx, runQuery };
}

test("computeFundedWithdrawalSplit deducts both 90% trader payout and 10% company profit split cleanly", () => {
  // Full withdrawal: $10,000 -> $11,000 ($1,000 profit). Trader requests $900 (90%) -> $100 company split swept -> $10,000.00 left
  const full = computeFundedWithdrawalSplit({
    baselineBalance: 10000,
    currentBalance: 11000,
    requestedAmount: 900,
    profitSplitPercent: 90,
  });
  assert.equal(full.valid, true);
  assert.equal(full.earnedNetProfit, 1000);
  assert.equal(full.maxTraderWithdrawable, 900);
  assert.equal(full.maxCompanyShare, 100);
  assert.equal(full.traderShare, 900);
  assert.equal(full.companyShare, 100);
  assert.equal(full.totalAccountDebit, 1000);
  assert.equal(full.remainingBalance, 10000);
  assert.equal(full.remainingProfit, 0);
  assert.equal(full.isFullProfitWithdrawal, true);

  // Re-withdrawing at $10,000 baseline must fail with NO_PROFIT
  const zeroProfit = computeFundedWithdrawalSplit({
    baselineBalance: 10000,
    currentBalance: full.remainingBalance,
    requestedAmount: 50,
    profitSplitPercent: 90,
  });
  assert.equal(zeroProfit.valid, false);
  assert.equal(zeroProfit.code, "NO_PROFIT");

  // Partial profit withdrawal: $450 requested from $1,000 profit -> sweeps $50 (10%) -> $10,500 left ($500 profit remaining)
  const partial1 = computeFundedWithdrawalSplit({
    baselineBalance: 10000,
    currentBalance: 11000,
    requestedAmount: 450,
    profitSplitPercent: 90,
  });
  assert.equal(partial1.valid, true);
  assert.equal(partial1.traderShare, 450);
  assert.equal(partial1.companyShare, 50);
  assert.equal(partial1.totalAccountDebit, 500);
  assert.equal(partial1.remainingBalance, 10500);
  assert.equal(partial1.remainingProfit, 500);

  // Second partial $450 sweeps remaining $50 and lands back at exact $10,000.00 baseline
  const partial2 = computeFundedWithdrawalSplit({
    baselineBalance: 10000,
    currentBalance: partial1.remainingBalance,
    requestedAmount: 450,
    profitSplitPercent: 90,
  });
  assert.equal(partial2.valid, true);
  assert.equal(partial2.companyShare, 50);
  assert.equal(partial2.totalAccountDebit, 500);
  assert.equal(partial2.remainingBalance, 10000);
  assert.equal(partial2.remainingProfit, 0);

  // Odd-cent profit: $10,333.33 -> earnedNetProfit=333.33 -> maxTrader=300.00, companyShare=33.33, remainingBalance=10000.00
  const oddCent = computeFundedWithdrawalSplit({
    baselineBalance: 10000,
    currentBalance: 10333.33,
    requestedAmount: 300,
    profitSplitPercent: 90,
  });
  assert.equal(oddCent.valid, true);
  assert.equal(oddCent.traderShare, 300);
  assert.equal(oddCent.companyShare, 33.33);
  assert.equal(oddCent.totalAccountDebit, 333.33);
  assert.equal(oddCent.remainingBalance, 10000);
  assert.equal(oddCent.remainingProfit, 0);

  // Requesting more than 90% share ($901 on $11,000) is rejected
  const overLimit = computeFundedWithdrawalSplit({
    baselineBalance: 10000,
    currentBalance: 11000,
    requestedAmount: 901,
    profitSplitPercent: 90,
  });
  assert.equal(overLimit.valid, false);
  assert.equal(overLimit.code, "EXCEEDS_PROFIT_SPLIT");
});

test("createWithdrawalAtomic sweeps 10% company split, blocks subsequent re-withdrawal, and enforces idempotency", async () => {
  const sponsorUuid = "11111111-1111-4111-8111-111111111111";
  const traderUuid = "22222222-2222-4222-8222-222222222222";
  const taUuid = "33333333-3333-4333-8333-333333333333";

  const { state, runTx, runQuery } = createHarness({
    users: [
      { id: sponsorUuid, email: "sponsor@example.com", full_name: "Sponsor", referral_code: "REFSPON" },
      {
        id: traderUuid,
        email: "trader@example.com",
        full_name: "Trader",
        referral_code: "REFTRAD",
        referred_by_user_id: sponsorUuid,
      },
    ],
    userProfiles: [
      {
        id: "usr_sponsor",
        email: "sponsor@example.com",
        full_name: "Sponsor",
        kyc_status: "verified",
        referral_code: "REFSPON",
        affiliate_balance: 0,
        total_referral_earnings: 0,
      },
      {
        id: "usr_trader",
        email: "trader@example.com",
        full_name: "Trader",
        kyc_status: "verified",
        funded_balance: 11000,
        self_balance: 0,
        balance: 0,
        referred_by: "REFSPON",
        is_2fa_enabled: false,
      },
    ],
    tradingAccounts: [
      {
        id: taUuid,
        user_id: traderUuid,
        account_type: "live_funded",
        initial_balance: 10000,
        balance: 11000,
        status: "active",
        legacy_account_id: "BFT-DLF-10K",
      },
    ],
    fundedAccounts: [
      {
        id: "BFT-DLF-10K",
        user_id: "usr_trader",
        trading_account_uuid: taUuid,
        initial_balance: 10000,
        account_size: 10000,
        balance: 11000,
        equity: 11000,
        profit_split_pct: 90,
        status: "active",
        is_active: true,
        is_breached: false,
      },
    ],
  });

  const traderProfile = state.userProfiles[1];

  // Submit $900 funded profit withdrawal (90% of $1,000 profit) with idempotency key
  const res = await createWithdrawalAtomic(runTx, {
    userProfile: traderProfile,
    accountId: "BFT-DLF-10K",
    accountTypeHint: "funded_challenge",
    amount: 900,
    walletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
    idempotencyKey: "wd-funded-900-attempt-1",
  });

  assert.equal(res.ok, true);
  assert.equal(res.traderPayoutAmount, 900);
  assert.equal(res.companySplitAmount, 100);
  assert.equal(res.totalAccountDeducted, 1000);
  assert.equal(res.updatedBalance, 10000);

  // Verify ALL balance mirrors match exact $10,000.00 (no $100 remainder left behind!)
  assert.equal(state.tradingAccounts[0].balance, 10000);
  assert.equal(state.fundedAccounts[0].balance, 10000);
  assert.equal(state.fundedAccounts[0].equity, 10000);
  assert.equal(state.userProfiles[1].funded_balance, 10000);

  // Verify withdrawals/wallet_transactions store $900 trader payout while transaction_history records -$100 company_profit_split
  assert.equal(state.withdrawals.length, 1);
  assert.equal(state.withdrawals[0].amount, 900);
  assert.equal(state.walletTransactions[0].amount, 900);
  const splitEntry = state.transactionHistory.find(
    (t) => t.entry_type === "company_profit_split"
  );
  assert.ok(splitEntry);
  assert.equal(splitEntry.amount, -100);
  assert.equal(splitEntry.balance_after, 10000);
  assert.equal(splitEntry.reference_id, res.withdrawal.id);

  // No affiliate commission credited while withdrawal is still pending
  assert.equal(state.affiliateCommissions.length, 0);
  assert.equal(state.userProfiles[0].affiliate_balance, 0);

  // Idempotent retry with same key must NOT double-deduct or create a second withdrawal
  const replay = await createWithdrawalAtomic(runTx, {
    userProfile: traderProfile,
    accountId: "BFT-DLF-10K",
    accountTypeHint: "funded_challenge",
    amount: 900,
    walletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
    idempotencyKey: "wd-funded-900-attempt-1",
  });
  assert.equal(replay.idempotentReplay, true);
  assert.equal(replay.companySplitAmount, 100);
  assert.equal(replay.totalAccountDeducted, 1000);
  assert.equal(state.tradingAccounts[0].balance, 10000);
  assert.equal(state.withdrawals.length, 1);

  // Subsequent attempt to withdraw with a new key MUST fail with NO_PROFIT (10% cannot be re-withdrawn)
  await assert.rejects(
    () =>
      createWithdrawalAtomic(runTx, {
        userProfile: traderProfile,
        accountId: "BFT-DLF-10K",
        accountTypeHint: "funded_challenge",
        amount: 50,
        walletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
        idempotencyKey: "wd-funded-second-attempt",
      }),
    (err: any) => err?.code === "NO_PROFIT"
  );

  // User Payment History must NOT expose internal `company_profit_split` or `withdrawal_idempotency` rows
  const paymentHistory = await listUnifiedPaymentHistoryFromNeon(runQuery, traderProfile);
  assert.equal(
    paymentHistory.some((item) => item.tx_type === "company_profit_split" || item.tx_type === "withdrawal_idempotency"),
    false
  );
  assert.equal(paymentHistory.length, 1);
  assert.equal(paymentHistory[0].tx_type, "withdrawal");
  assert.equal(paymentHistory[0].amount, 900);

  // Admin approval credits exact 8% affiliate commission ($900 * 0.08 = $72.00) ONCE without altering $10,000 funded balance
  const approved = await adminApproveWithdrawalAtomic(runTx, {
    withdrawalId: res.withdrawal.id,
  });
  assert.equal(approved.ok, true);
  assert.equal(state.withdrawals[0].status, "completed");
  assert.equal(state.tradingAccounts[0].balance, 10000);
  assert.equal(state.affiliateCommissions.length, 1);
  assert.equal(state.affiliateCommissions[0].commission_amount, 72);
  assert.equal(state.userProfiles[0].affiliate_balance, 72);

  // Re-approving completed withdrawal is rejected & never double-credits commission
  await assert.rejects(
    () => adminApproveWithdrawalAtomic(runTx, { withdrawalId: res.withdrawal.id }),
    (err: any) => err?.code === "PENDING_WITHDRAWAL_NOT_FOUND"
  );
  assert.equal(state.userProfiles[0].affiliate_balance, 72);
});

test("cancelWithdrawalAtomic and adminDeclineWithdrawalAtomic refund BOTH trader payout and 10% company profit split", async () => {
  const traderUuid = "44444444-4444-4444-8444-444444444444";
  const taUuid = "55555555-5555-4555-8555-555555555555";

  const { state, runTx } = createHarness({
    users: [{ id: traderUuid, email: "canceltest@example.com", full_name: "Cancel Test" }],
    userProfiles: [
      {
        id: "usr_cancel",
        email: "canceltest@example.com",
        kyc_status: "verified",
        funded_balance: 11000,
        is_2fa_enabled: false,
      },
    ],
    tradingAccounts: [
      {
        id: taUuid,
        user_id: traderUuid,
        account_type: "live_funded",
        initial_balance: 10000,
        balance: 11000,
        status: "active",
        legacy_account_id: "BFT-DLF-CANCEL",
      },
    ],
    fundedAccounts: [
      {
        id: "BFT-DLF-CANCEL",
        user_id: "usr_cancel",
        trading_account_uuid: taUuid,
        initial_balance: 10000,
        account_size: 10000,
        balance: 11000,
        equity: 11000,
        profit_split_pct: 90,
        status: "active",
        is_active: true,
        is_breached: false,
      },
    ],
  });

  // Case 1: User cancels pending $450 withdrawal (with $50 company split) -> full $500 refunded -> $11,000.00
  const wd1 = await createWithdrawalAtomic(runTx, {
    userProfile: state.userProfiles[0],
    accountId: "BFT-DLF-CANCEL",
    accountTypeHint: "funded",
    amount: 450,
    walletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
  });
  assert.equal(state.tradingAccounts[0].balance, 10500);

  const cancelled = await cancelWithdrawalAtomic(runTx, {
    userId: "usr_cancel",
    withdrawalId: wd1.withdrawal.id,
  });
  assert.equal(cancelled.refundedAmount, 450);
  assert.equal(cancelled.refundedCompanySplit, 50);
  assert.equal(cancelled.totalRefunded, 500);
  assert.equal(cancelled.updatedBalance, 11000);
  assert.equal(state.tradingAccounts[0].balance, 11000);
  assert.equal(state.fundedAccounts[0].balance, 11000);
  assert.equal(state.userProfiles[0].funded_balance, 11000);

  // Double-cancel is rejected and does NOT double-refund
  await assert.rejects(
    () => cancelWithdrawalAtomic(runTx, { userId: "usr_cancel", withdrawalId: wd1.withdrawal.id }),
    (err: any) => err?.code === "WD_NOT_PENDING"
  );
  assert.equal(state.tradingAccounts[0].balance, 11000);

  // Case 2: Admin declines pending $900 withdrawal (with $100 company split) -> full $1,000 refunded -> $11,000.00
  const wd2 = await createWithdrawalAtomic(runTx, {
    userProfile: state.userProfiles[0],
    accountId: "BFT-DLF-CANCEL",
    accountTypeHint: "funded",
    amount: 900,
    walletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
  });
  assert.equal(state.tradingAccounts[0].balance, 10000);

  const declined = await adminDeclineWithdrawalAtomic(runTx, {
    withdrawalId: wd2.withdrawal.id,
    reason: "Wallet address mismatch",
  });
  assert.equal(declined.refundedAmount, 900);
  assert.equal(declined.refundedCompanySplit, 100);
  assert.equal(declined.totalRefunded, 1000);
  assert.equal(declined.updatedBalance, 11000);
  assert.equal(state.tradingAccounts[0].balance, 11000);
  assert.equal(state.fundedAccounts[0].balance, 11000);
  assert.equal(state.userProfiles[0].funded_balance, 11000);
});

test("createWithdrawalAtomic blocks breached or inactive funded accounts even with profit and leaves self_capital unaffected", async () => {
  const traderUuid = "66666666-6666-4666-8666-666666666666";
  const breachedTaUuid = "77777777-7777-4777-8777-777777777777";
  const selfTaUuid = "88888888-8888-4888-8888-888888888888";

  const { state, runTx } = createHarness({
    users: [{ id: traderUuid, email: "breached@example.com", full_name: "Breached Trader" }],
    userProfiles: [
      {
        id: "usr_breach",
        email: "breached@example.com",
        kyc_status: "verified",
        funded_balance: 11000,
        self_balance: 1000,
        balance: 1000,
        is_2fa_enabled: false,
      },
    ],
    tradingAccounts: [
      {
        id: breachedTaUuid,
        user_id: traderUuid,
        account_type: "live_funded",
        initial_balance: 10000,
        balance: 11000,
        status: "active", // stale active in trading_accounts while funded_accounts is breached
        legacy_account_id: "BFT-DLF-BREACH",
      },
      {
        id: selfTaUuid,
        user_id: traderUuid,
        account_type: "self_capital",
        initial_balance: 1000,
        balance: 1000,
        status: "active",
        legacy_account_id: "BFT-LIVE-SELF1",
      },
    ],
    fundedAccounts: [
      {
        id: "BFT-DLF-BREACH",
        user_id: "usr_breach",
        trading_account_uuid: breachedTaUuid,
        initial_balance: 10000,
        account_size: 10000,
        balance: 11000,
        equity: 11000,
        profit_split_pct: 90,
        status: "hard_breached",
        is_active: false,
        breached_at: "2026-12-25T10:00:00.000Z",
      },
    ],
    selfFundedAccounts: [{ user_id: "usr_breach", balance: 1000, equity: 1000 }],
  });

  // Breached funded account withdrawal rejected with 403 ACCOUNT_BREACHED and zero balance mutation
  await assert.rejects(
    () =>
      createWithdrawalAtomic(runTx, {
        userProfile: state.userProfiles[0],
        accountId: "BFT-DLF-BREACH",
        accountTypeHint: "funded",
        amount: 500,
        walletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
      }),
    (err: any) => err?.status === 403 && err?.code === "ACCOUNT_BREACHED"
  );
  assert.equal(state.tradingAccounts[0].balance, 11000);
  assert.equal(state.withdrawals.length, 0);

  // Self-capital withdrawal deducts exact $200 with 0% company profit split and triggers NO 8% commission
  const selfRes = await createWithdrawalAtomic(runTx, {
    userProfile: state.userProfiles[0],
    accountId: "BFT-LIVE-SELF1",
    accountTypeHint: "self_capital",
    amount: 200,
    walletAddress: "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE",
  });
  assert.equal(selfRes.traderPayoutAmount, 200);
  assert.equal(selfRes.companySplitAmount, 0);
  assert.equal(selfRes.totalAccountDeducted, 200);
  assert.equal(selfRes.updatedBalance, 800);
  assert.equal(state.tradingAccounts[1].balance, 800);
  assert.equal(state.selfFundedAccounts[0].balance, 800);
  assert.equal(state.userProfiles[0].self_balance, 800);

  await adminApproveWithdrawalAtomic(runTx, { withdrawalId: selfRes.withdrawal.id });
  assert.equal(state.affiliateCommissions.length, 0);
});

test("client computeWithdrawalDeduction & computeWithdrawalRefund mirror 90/10 split and full refund", () => {
  const fundedAccount: TradingAccount = {
    id: "BFT-DLF-10K",
    loginId: "BFT-DLF-10K",
    passwordHash: "hash",
    tier: "funded-challenge",
    accountType: "funded_challenge",
    tierName: "Direct Live Funded",
    size: 10000,
    initialBalance: 10000,
    currentBalance: 11000,
    startingDayEquity: 10000,
    equity: 11000,
    dailyLossLimitPercent: 0,
    maxOverallLossPercent: 12,
    profitTargetPercent: 0,
    maxRiskPerTradePercent: 2,
    status: "active",
    createdDate: "2026-12-01",
    lastActiveDate: "2026-12-25",
    phase: "funded",
    isRealFunded: true,
    profit_split_percent: 90,
    tradingDaysCompleted: 4,
    tradesCount: 12,
    winRate: 75,
  };

  const userProfile: UserProfile = {
    id: "usr_client",
    email: "client@example.com",
    fullName: "Client Trader",
    phone: "",
    country: "US",
    avatarUrl: "",
    kycStatus: "verified",
    referralCode: "BFTCLIENT",
    totalReferralEarnings: 0,
    affiliateBalance: 0,
    affiliateTotalWithdrawn: 0,
    activeReferralsCount: 0,
    totalReferralsCount: 0,
    demoBalance: 10000,
    selfBalance: 500,
    fundedBalance: 11000,
    is2faEnabled: false,
    joinedDate: "2026-12-01",
  };

  const deduction = computeWithdrawalDeduction({
    account: fundedAccount,
    userProfile,
    amount: 900,
  });
  assert.equal(deduction.deductedAmount, 1000);
  assert.equal(deduction.traderPayoutAmount, 900);
  assert.equal(deduction.companySplitAmount, 100);
  assert.equal(deduction.newBalance, 10000);
  assert.equal(deduction.updatedAccount.currentBalance, 10000);
  assert.equal(deduction.updatedProfile.fundedBalance, 10000);

  const refund = computeWithdrawalRefund({
    amount: 900,
    companySplitAmount: 100,
    accountType: "funded",
    account: deduction.updatedAccount,
    userProfile: deduction.updatedProfile,
  });
  assert.equal(refund.refundedAmount, 1000);
  assert.equal(refund.newBalance, 11000);
  assert.equal(refund.updatedAccount?.currentBalance, 11000);
  assert.equal(refund.updatedProfile.fundedBalance, 11000);
});
