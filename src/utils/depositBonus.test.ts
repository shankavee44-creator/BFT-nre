import test from 'node:test';
import assert from 'node:assert/strict';
import type { TradingAccount, UserProfile } from '../types/index.ts';
import {
  BFT100_BONUS_CODE,
  validateBft100BonusCode,
  computeBft100BonusGrant,
  calculateTradePlacementWithBonusPriority,
  applyTradingLossWithRealFirstPriority,
  calculateTradeSettlementWithBonusAndTurnover,
  interceptWithdrawalForBonusTurnover,
  activateBft100BonusInSupabase,
  syncProfileBonusColumnsToSupabase,
  fetchProfileBonusStateFromSupabase,
  uploadDepositReceiptToSupabaseStorage,
  submitCryptoDepositToSupabaseTable,
  fetchAdminCryptoDepositsFromSupabase,
  approveAdminCryptoDepositInSupabase,
  fetchUserDepositsFromSupabase,
  applyUserDepositRealtimeEvent,
  DEPOSIT_RECEIPTS_BUCKET,
} from './depositBonus.ts';

const baseProfile: UserProfile = {
  id: '22221048-1111-4222-8333-444455556666',
  fullName: 'Nimal Perera',
  email: 'nimal@example.com',
  country: 'Sri Lanka',
  kycStatus: 'verified',
  selfBalance: 100,
  self_balance: 100,
  self_capital_balance: 100,
  bonusBalance: 0,
  bonus_balance: 0,
  totalTurnoverRequired: 0,
  total_turnover_required: 0,
  currentTurnover: 0,
  current_turnover: 0,
  hasUsedBft100: false,
  has_used_bft100: false,
};

const basePersonalAccount: TradingAccount = {
  id: 'BFT-PERS-101',
  loginId: '99110022',
  passwordHash: '',
  tier: 'personal',
  accountType: 'personal',
  accountCategory: 'personal_live',
  tierName: 'Personal Live Account',
  size: 100,
  initialBalance: 100,
  currentBalance: 100,
  startingDayEquity: 100,
  equity: 100,
  dailyLossLimitPercent: 0,
  maxOverallLossPercent: 0,
  status: 'active',
  phase: 'personal_live',
  tradingDaysCompleted: 1,
  tradesCount: 0,
  winRate: 0,
  createdDate: '2026-11-01',
  lastActiveDate: '2026-11-10',
};

test('Rule 1 & 2: validateBft100BonusCode grants 100% bonus and 100x turnover requirement, and blocks reuse when has_used_bft100 is true', () => {
  // Valid first-time application on $150 deposit
  const validRes = validateBft100BonusCode({
    code: 'bft100',
    depositAmount: 150,
    userProfile: baseProfile,
    accountType: 'self_funded',
  });
  assert.equal(validRes.valid, true);
  assert.equal(validRes.code, BFT100_BONUS_CODE);
  assert.equal(validRes.depositAmount, 150);
  assert.equal(validRes.bonusAmount, 150); // 100% match
  assert.equal(validRes.totalCreditAmount, 300); // $150 deposit + $150 bonus
  assert.equal(validRes.turnoverRequired, 15000); // 100 * $150 = $15,000 turnover required

  // Single-use enforcement: reject if has_used_bft100 is true
  const usedProfile: UserProfile = {
    ...baseProfile,
    has_used_bft100: true,
    hasUsedBft100: true,
  };
  const secondUseRes = validateBft100BonusCode({
    code: 'BFT100',
    depositAmount: 200,
    userProfile: usedProfile,
    accountType: 'self_funded',
  });
  assert.equal(secondUseRes.valid, false);
  assert.equal(secondUseRes.alreadyUsed, true);
  assert.match(secondUseRes.error || '', /already been used|only once/i);

  // Invalid code rejected
  const invalidCodeRes = validateBft100BonusCode({
    code: 'WELCOME50',
    depositAmount: 100,
    userProfile: baseProfile,
    accountType: 'self_funded',
  });
  assert.equal(invalidCodeRes.valid, false);
  assert.match(invalidCodeRes.error || '', /Invalid bonus code/i);
});

test('Rule 3 (Loss Priority): Real/Self balance is lost FIRST; once real balance reaches 0, losses deduct from bonus_balance', () => {
  // Trader has $100 Real/Self balance and $100 Bonus balance
  let selfBal = 100;
  let bonusBal = 100;

  // Loss 1: Trader loses $60 -> deducted strictly from Real/Self balance ($100 -> $40), Bonus stays $100
  const loss1 = applyTradingLossWithRealFirstPriority({
    lossAmount: 60,
    selfBalance: selfBal,
    bonusBalance: bonusBal,
  });
  assert.equal(loss1.deductedFromSelf, 60);
  assert.equal(loss1.deductedFromBonus, 0);
  assert.equal(loss1.newSelfBalance, 40);
  assert.equal(loss1.newBonusBalance, 100);

  selfBal = loss1.newSelfBalance;
  bonusBal = loss1.newBonusBalance;

  // Loss 2: Trader loses another $60 (only $40 Real/Self balance left) ->
  // Real/Self balance drops by $40 to $0, and remaining $20 loss is deducted from Bonus ($100 -> $80)
  const loss2 = applyTradingLossWithRealFirstPriority({
    lossAmount: 60,
    selfBalance: selfBal,
    bonusBalance: bonusBal,
  });
  assert.equal(loss2.deductedFromSelf, 40);
  assert.equal(loss2.deductedFromBonus, 20);
  assert.equal(loss2.newSelfBalance, 0);
  assert.equal(loss2.newBonusBalance, 80);

  selfBal = loss2.newSelfBalance;
  bonusBal = loss2.newBonusBalance;

  // Loss 3: Trader loses $30 while Real/Self balance is $0 -> deducted from Bonus ($80 -> $50)
  const loss3 = applyTradingLossWithRealFirstPriority({
    lossAmount: 30,
    selfBalance: selfBal,
    bonusBalance: bonusBal,
  });
  assert.equal(loss3.deductedFromSelf, 0);
  assert.equal(loss3.deductedFromBonus, 30);
  assert.equal(loss3.newSelfBalance, 0);
  assert.equal(loss3.newBonusBalance, 50);
});

test('Rule 2 & 3: Trade placement and settlement track turnover and enforce Real-first loss priority and Bonus restoration on wins', () => {
  // Trader has $40 Real balance, $100 Bonus balance, $10,000 required turnover, $500 current turnover
  const placement = calculateTradePlacementWithBonusPriority({
    stake: 60,
    selfBalance: 40,
    bonusBalance: 100,
  });
  assert.equal(placement.allowed, true);
  assert.equal(placement.stakeFromSelf, 40);
  assert.equal(placement.stakeFromBonus, 20);
  assert.equal(placement.newSelfBalance, 0);
  assert.equal(placement.newBonusBalance, 80);

  // Case A: Trade is LOST -> Real stays $0, Bonus stays $80, turnover increases by $60 ($500 -> $560)
  const lossSettlement = calculateTradeSettlementWithBonusAndTurnover({
    status: 'lost',
    stake: 60,
    payoutPercentage: 85,
    postPlacementSelfBalance: placement.newSelfBalance,
    postPlacementBonusBalance: placement.newBonusBalance,
    stakeFromSelf: placement.stakeFromSelf,
    stakeFromBonus: placement.stakeFromBonus,
    currentTurnover: 500,
    totalTurnoverRequired: 10000,
  });
  assert.equal(lossSettlement.finalSelfBalance, 0);
  assert.equal(lossSettlement.finalBonusBalance, 80);
  assert.equal(lossSettlement.deductedFromSelfOnLoss, 40);
  assert.equal(lossSettlement.deductedFromBonusOnLoss, 20);
  assert.equal(lossSettlement.newCurrentTurnover, 560);
  assert.equal(lossSettlement.isTurnoverCompleted, false);

  // Case B: Trade is WON (80% payout = $48 profit) ->
  // Bonus stake ($20) is restored to Bonus ($80 + $20 = $100), and Real stake ($40) + profit ($48) = $88 is credited to Real balance!
  const winSettlement = calculateTradeSettlementWithBonusAndTurnover({
    status: 'won',
    stake: 60,
    payoutPercentage: 80,
    postPlacementSelfBalance: placement.newSelfBalance,
    postPlacementBonusBalance: placement.newBonusBalance,
    stakeFromSelf: placement.stakeFromSelf,
    stakeFromBonus: placement.stakeFromBonus,
    currentTurnover: 500,
    totalTurnoverRequired: 10000,
  });
  assert.equal(winSettlement.finalSelfBalance, 88);
  assert.equal(winSettlement.finalBonusBalance, 100);
  assert.equal(winSettlement.newCurrentTurnover, 560);
});

test('Rule 4 (Withdrawal Interception & Bonus Removal): Automatically forfeits remaining bonus when turnover is incomplete, and allows bonus withdrawal when 100x turnover is completed', () => {
  // Scenario A: Turnover is INCOMPLETE ($1,200 / $10,000). User has $180 Real balance and $100 Bonus balance.
  const incompleteProfile: UserProfile = {
    ...baseProfile,
    selfBalance: 180,
    self_balance: 180,
    self_capital_balance: 180,
    bonusBalance: 100,
    bonus_balance: 100,
    totalTurnoverRequired: 10000,
    total_turnover_required: 10000,
    currentTurnover: 1200,
    current_turnover: 1200,
    hasUsedBft100: true,
    has_used_bft100: true,
  };

  // User requests a $120 withdrawal -> Bonus ($100) is automatically forfeited/removed to $0, and $120 is deducted from Real balance ($180 -> $60)
  const interceptValid = interceptWithdrawalForBonusTurnover({
    userProfile: incompleteProfile,
    account: { ...basePersonalAccount, currentBalance: 180, bonusBalance: 100 },
    requestedAmount: 120,
    deductWithdrawalNow: true,
  });
  assert.equal(interceptValid.canProceedWithWithdrawal, true);
  assert.equal(interceptValid.bonusForfeited, true);
  assert.equal(interceptValid.forfeitedBonusAmount, 100);
  assert.equal(interceptValid.postForfeitureBonusBalance, 0);
  assert.equal(interceptValid.postWithdrawalSelfBalance, 60);
  assert.equal(interceptValid.postWithdrawalBonusBalance, 0);
  assert.equal(interceptValid.updatedProfile.bonus_balance, 0);
  assert.equal(interceptValid.updatedProfile.self_balance, 60);
  assert.equal(interceptValid.profileUpdatePayload.bonus_balance, 0);
  assert.equal(interceptValid.profileUpdatePayload.self_balance, 60);

  // Scenario B: Turnover is COMPLETED ($10,000 / $10,000). User has $150 Real balance and $100 Bonus balance.
  const completedProfile: UserProfile = {
    ...incompleteProfile,
    selfBalance: 150,
    self_balance: 150,
    self_capital_balance: 150,
    bonusBalance: 100,
    bonus_balance: 100,
    currentTurnover: 10000,
    current_turnover: 10000,
  };

  // User can withdraw $220 (including unlocked bonus) without forfeiture!
  const interceptCompleted = interceptWithdrawalForBonusTurnover({
    userProfile: completedProfile,
    account: { ...basePersonalAccount, currentBalance: 150, bonusBalance: 100 },
    requestedAmount: 220,
    deductWithdrawalNow: true,
  });
  assert.equal(interceptCompleted.canProceedWithWithdrawal, true);
  assert.equal(interceptCompleted.bonusForfeited, false);
  assert.equal(interceptCompleted.forfeitedBonusAmount, 0);
  assert.equal(interceptCompleted.availableWithdrawableBalance, 250);
  assert.equal(interceptCompleted.postWithdrawalSelfBalance, 30);
  assert.equal(interceptCompleted.postWithdrawalBonusBalance, 0);
});

test('Rule 5 (Supabase profiles Table Integration): Fetches and updates bonus_balance, total_turnover_required, current_turnover, and has_used_bft100 directly in profiles table', async () => {
  let dbProfileRow: Record<string, any> = {
    id: baseProfile.id,
    email: baseProfile.email,
    self_balance: 200,
    self_capital_balance: 200,
    bonus_balance: 0,
    total_turnover_required: 0,
    current_turnover: 0,
    has_used_bft100: false,
  };

  const fakeSupabase: any = {
    from: (table: string) => {
      assert.equal(table, 'profiles');
      return {
        select: () => ({
          eq: (_col: string, val: any) => ({
            maybeSingle: async () => ({
              data: String(val) === dbProfileRow.id ? { ...dbProfileRow } : null,
              error: null,
            }),
          }),
          ilike: (_col: string, val: any) => ({
            maybeSingle: async () => ({
              data: String(val).toLowerCase() === dbProfileRow.email ? { ...dbProfileRow } : null,
              error: null,
            }),
          }),
        }),
        update: (payload: Record<string, any>) => ({
          eq: (_col: string, val: any) => ({
            select: async () => {
              if (String(val) === dbProfileRow.id) {
                dbProfileRow = { ...dbProfileRow, ...payload };
              }
              return { data: [{ ...dbProfileRow }], error: null };
            },
          }),
        }),
      };
    },
  };

  // 1. Activate BFT100 on a $200 deposit
  const actRes = await activateBft100BonusInSupabase({
    userProfile: { ...baseProfile, selfBalance: 200 },
    depositAmount: 200,
    supabaseClient: fakeSupabase,
  });
  assert.equal(actRes.ok, true);
  assert.equal(actRes.bonusGranted, 200);
  assert.equal(actRes.turnoverRequired, 20000);
  assert.equal(dbProfileRow.bonus_balance, 200);
  assert.equal(dbProfileRow.total_turnover_required, 20000);
  assert.equal(dbProfileRow.current_turnover, 0);
  assert.equal(dbProfileRow.has_used_bft100, true);

  // 2. Attempting to activate BFT100 a second time for the same user is blocked by profiles.has_used_bft100
  const secondActRes = await activateBft100BonusInSupabase({
    userProfile: actRes.updatedProfile,
    depositAmount: 100,
    supabaseClient: fakeSupabase,
  });
  assert.equal(secondActRes.ok, false);
  assert.equal(dbProfileRow.bonus_balance, 200); // Unchanged

  // 3. Sync updated turnover and loss deduction back to profiles table
  await syncProfileBonusColumnsToSupabase({
    userId: baseProfile.id,
    userEmail: baseProfile.email,
    bonus_balance: 150,
    total_turnover_required: 20000,
    current_turnover: 1250,
    has_used_bft100: true,
    self_balance: 0,
    supabaseClient: fakeSupabase,
  });

  const fetchedState = await fetchProfileBonusStateFromSupabase({
    userId: baseProfile.id,
    userEmail: baseProfile.email,
    supabaseClient: fakeSupabase,
  });
  assert.equal(fetchedState.bonus_balance, 150);
  assert.equal(fetchedState.total_turnover_required, 20000);
  assert.equal(fetchedState.current_turnover, 1250);
  assert.equal(fetchedState.has_used_bft100, true);
  assert.equal(fetchedState.isTurnoverCompleted, false);
});

test('Rule 6 (Crypto & Bank Transfer Deposits & Admin Portal Integration): Uploads screenshot to deposit_receipts bucket, inserts into deposits & crypto_deposits with payment_method and receipt_url, and approves Self-Capital & Challenge orders', async () => {
  const cryptoDepositRows: any[] = [];
  const depositsTableRows: any[] = [];
  const tradingAccountsRows: any[] = [];
  let dbProfileRow: Record<string, any> = {
    id: baseProfile.id,
    email: baseProfile.email,
    self_balance: 50,
    self_capital_balance: 50,
    bonus_balance: 0,
    total_turnover_required: 0,
    current_turnover: 0,
    has_used_bft100: false,
  };

  let uploadedBucketName = '';
  let uploadedFilePath = '';

  const fakeSupabase: any = {
    storage: {
      from: (bucket: string) => {
        uploadedBucketName = bucket;
        return {
          upload: async (path: string, _file: any) => {
            uploadedFilePath = path;
            return { data: { path }, error: null };
          },
          getPublicUrl: (path: string) => ({
            data: {
              publicUrl: `https://example.supabase.co/storage/v1/object/public/${bucket}/${path}`,
            },
          }),
        };
      },
    },
    from: (table: string) => {
      if (table === 'crypto_deposits' || table === 'deposits') {
        const targetArr = table === 'crypto_deposits' ? cryptoDepositRows : depositsTableRows;
        return {
          insert: (payload: Record<string, any>) => ({
            select: async () => {
              const created = {
                id: '88889999-1111-4222-8333-444455556666',
                ...payload,
                created_at: '2026-11-10T09:30:00.000Z',
              };
              targetArr.unshift(created);
              return { data: [created], error: null };
            },
          }),
          select: () => ({
            order: async () => ({
              data: [...targetArr],
              error: null,
            }),
          }),
          update: (payload: Record<string, any>) => ({
            eq: async (_col: string, val: any) => {
              const idx = targetArr.findIndex((r) => String(r.id) === String(val));
              if (idx >= 0) {
                targetArr[idx] = { ...targetArr[idx], ...payload };
              }
              return { data: targetArr[idx] ? [targetArr[idx]] : [], error: null };
            },
          }),
        };
      }

      if (table === 'trading_accounts' || table === 'funded_accounts') {
        return {
          insert: (payload: Record<string, any>) => ({
            select: async () => {
              tradingAccountsRows.push(payload);
              return { data: [payload], error: null };
            },
          }),
          update: (_payload: Record<string, any>) => ({
            eq: async () => ({ data: [], error: null }),
          }),
        };
      }

      if (table === 'profiles') {
        return {
          select: () => ({
            eq: (_col: string, val: any) => ({
              maybeSingle: async () => ({
                data: String(val) === dbProfileRow.id ? { ...dbProfileRow } : null,
                error: null,
              }),
            }),
          }),
          update: (payload: Record<string, any>) => ({
            eq: (_col: string, val: any) => ({
              select: async () => {
                if (String(val) === dbProfileRow.id) {
                  dbProfileRow = { ...dbProfileRow, ...payload };
                }
                return { data: [{ ...dbProfileRow }], error: null };
              },
            }),
          }),
        };
      }

      throw new Error(`Unexpected table: ${table}`);
    },
  };

  const mockBlob = new Blob(['fake-image-bytes'], { type: 'image/png' });
  (mockBlob as any).name = 'bank_receipt.png';

  // 1. Submit Bank Transfer deposit with receipt screenshot to `deposit_receipts` bucket
  assert.equal(DEPOSIT_RECEIPTS_BUCKET, 'deposit_receipts');
  const submitRes = await submitCryptoDepositToSupabaseTable({
    userId: baseProfile.id,
    userEmail: baseProfile.email,
    userName: baseProfile.fullName,
    amount: 300,
    packageName: 'Self-Funded Deposit via Bank Transfer ($300.00 + $300.00 BFT100 Bonus)',
    sku: 'DEPOSIT_COMMERCIAL_BANK_BFT100',
    accountType: 'self_funded',
    accountId: 'BFT-PERS-101',
    walletAddress: 'Commercial Bank of Ceylon - 8174001908 (A.D.H.W Kumari)',
    network: 'Bank Transfer',
    paymentMethod: 'bank_transfer',
    receiptFile: mockBlob,
    txHash: 'SLIP:bank_receipt.png',
    bonusCode: 'BFT100',
    status: 'pending',
    supabaseClient: fakeSupabase,
  });

  assert.equal(submitRes.ok, true);
  assert.equal(uploadedBucketName, 'deposit_receipts');
  assert.match(uploadedFilePath, /bank_receipt\.png$/);
  assert.match(
    submitRes.receiptUrl || '',
    /https:\/\/example\.supabase\.co\/storage\/v1\/object\/public\/deposit_receipts\//
  );
  assert.equal(cryptoDepositRows.length, 1);
  assert.equal(depositsTableRows.length, 1);
  assert.equal(depositsTableRows[0].payment_method, 'bank_transfer');
  assert.equal(depositsTableRows[0].receipt_url, submitRes.receiptUrl);
  assert.equal(depositsTableRows[0].status, 'pending');

  // 2. Fetch pending deposits for Admin Portal from `deposits` & `crypto_deposits`
  const adminList = await fetchAdminCryptoDepositsFromSupabase({
    supabaseClient: fakeSupabase,
  });
  assert.equal(adminList.length, 1);
  assert.equal(adminList[0].id, '88889999-1111-4222-8333-444455556666');
  assert.equal(adminList[0].payment_method, 'bank_transfer');
  assert.equal(adminList[0].receipt_url, submitRes.receiptUrl);
  assert.equal(adminList[0].amount, 300);

  // 3. Approve Self-Capital Bank Transfer deposit in Admin Portal -> updates status to 'approved' and credits profiles
  const approveRes = await approveAdminCryptoDepositInSupabase({
    deposit: adminList[0],
    supabaseClient: fakeSupabase,
  });
  assert.equal(approveRes.ok, true);
  assert.equal(cryptoDepositRows[0].status, 'approved');
  assert.equal(depositsTableRows[0].status, 'approved');
  assert.equal(dbProfileRow.self_balance, 350); // $50 + $300 deposit
  assert.equal(dbProfileRow.bonus_balance, 300); // 100% BFT100 bonus
  assert.equal(dbProfileRow.total_turnover_required, 30000); // 100x bonus turnover
  assert.equal(dbProfileRow.has_used_bft100, true);

  // 4. Approve a Challenge Bank Transfer deposit -> activates/provisions a Funded Challenge trading_accounts record
  const challengeApproveRes = await approveAdminCryptoDepositInSupabase({
    deposit: {
      id: '99990000-1111-4222-8333-444455557777',
      user_id: baseProfile.id,
      user_email: baseProfile.email,
      amount: 89,
      package_name: 'Funded Challenge ($10,000)',
      package_sku: 'CHALLENGE_PRO_10000',
      sku: 'CHALLENGE_PRO_10000',
      account_type: 'challenge',
      payment_method: 'bank_transfer',
      status: 'pending',
      created_at: '2026-11-10T10:00:00.000Z',
    },
    supabaseClient: fakeSupabase,
  });
  assert.equal(challengeApproveRes.ok, true);
  assert.ok(challengeApproveRes.provisionedAccount);
  assert.equal(challengeApproveRes.provisionedAccount?.size, 10000);
  assert.equal(challengeApproveRes.provisionedAccount?.tier, 'pro');
  assert.equal(challengeApproveRes.provisionedAccount?.status, 'active');
  assert.equal(tradingAccountsRows.length, 1);
});

test('Crypto-Only public.deposits Persistence & Real-Time User Deposit History: saves to lean public.deposits schema, updates existing invoice deposit, surfaces RLS errors, and applies Realtime events', async () => {
  const allowedDepositsCols = new Set([
    'id',
    'user_id',
    'amount',
    'payment_method',
    'network',
    'wallet_address',
    'tx_hash',
    'status',
    'created_at',
  ]);
  const depositsTableRows: Record<string, any>[] = [];
  let simulateRlsError = false;

  const fakeSupabase: any = {
    auth: {
      getSession: async () => ({
        data: { session: { user: { id: baseProfile.id, email: baseProfile.email } } },
      }),
      getUser: async () => ({
        data: { user: { id: baseProfile.id, email: baseProfile.email } },
      }),
    },
    from: (table: string) => {
      if (table === 'deposits') {
        return {
          insert: (rawPayload: Record<string, any> | Record<string, any>[]) => ({
            select: async () => {
              if (simulateRlsError) {
                return {
                  data: null,
                  error: {
                    message: 'new row violates row-level security policy for table "deposits"',
                  },
                };
              }
              const payload = Array.isArray(rawPayload) ? rawPayload[0] || {} : rawPayload || {};
              for (const col of Object.keys(payload)) {
                if (!allowedDepositsCols.has(col)) {
                  return {
                    data: null,
                    error: {
                      message: `Could not find the '${col}' column of 'deposits' in the schema cache`,
                    },
                  };
                }
              }
              const inserted = {
                id: `dep-${depositsTableRows.length + 1}`,
                ...payload,
              };
              depositsTableRows.unshift(inserted);
              return { data: [inserted], error: null };
            },
          }),
          update: (payload: Record<string, any>) => ({
            eq: (_col: string, idVal: any) => ({
              select: async () => {
                for (const col of Object.keys(payload)) {
                  if (!allowedDepositsCols.has(col)) {
                    return {
                      data: null,
                      error: {
                        message: `Could not find the '${col}' column of 'deposits' in the schema cache`,
                      },
                    };
                  }
                }
                const idx = depositsTableRows.findIndex((r) => String(r.id) === String(idVal));
                if (idx === -1) {
                  return { data: null, error: { message: 'Row not found' } };
                }
                depositsTableRows[idx] = { ...depositsTableRows[idx], ...payload };
                return { data: [depositsTableRows[idx]], error: null };
              },
            }),
          }),
          select: () => ({
            eq: (_col: string, uid: any) => ({
              order: async (_orderCol: string, opts?: { ascending?: boolean }) => {
                if (simulateRlsError) {
                  return {
                    data: null,
                    error: { message: 'permission denied for table deposits' },
                  };
                }
                const filtered = depositsTableRows
                  .filter((r) => String(r.user_id) === String(uid))
                  .sort((a, b) => {
                    const diff =
                      new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
                    return opts?.ascending ? -diff : diff;
                  });
                return { data: filtered, error: null };
              },
            }),
          }),
        };
      }
      if (table === 'crypto_deposits') {
        return {
          insert: () => ({
            select: async () => ({
              data: null,
              error: { message: "Could not find the table 'public.crypto_deposits' in the schema cache" },
            }),
          }),
          update: () => ({
            eq: () => ({
              select: async () => ({
                data: null,
                error: { message: "Could not find the table 'public.crypto_deposits' in the schema cache" },
              }),
            }),
          }),
          select: () => ({
            eq: () => ({
              order: async () => ({ data: [], error: null }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table: ${table}`);
    },
  };

  // 1. Insert crypto deposit into lean public.deposits schema (stripping >10 unsupported columns cleanly)
  const insertRes = await submitCryptoDepositToSupabaseTable({
    userId: baseProfile.id,
    userEmail: baseProfile.email,
    userName: baseProfile.fullName,
    amount: 250,
    packageName: 'Self-Funded Deposit via USDT (TRC-20) ($250.00)',
    sku: 'DEPOSIT_USDT_TRC20',
    accountType: 'self_funded',
    walletAddress: 'TXk9ef792a1B4d8c9E0f1A2b3C4d5E6f7G',
    network: 'USDT (TRC-20)',
    paymentMethod: 'usdttrc20',
    txHash: 'NOWPAYMENTS:np_inv_1001',
    status: 'pending',
    supabaseClient: fakeSupabase,
  });

  assert.equal(insertRes.ok, true);
  assert.equal(depositsTableRows.length, 1);
  assert.equal(depositsTableRows[0].user_id, baseProfile.id);
  assert.equal(depositsTableRows[0].amount, 250);
  assert.equal(depositsTableRows[0].payment_method, 'usdttrc20');
  assert.equal(depositsTableRows[0].network, 'USDT (TRC-20)');
  assert.equal(depositsTableRows[0].wallet_address, 'TXk9ef792a1B4d8c9E0f1A2b3C4d5E6f7G');
  assert.equal(depositsTableRows[0].tx_hash, 'NOWPAYMENTS:np_inv_1001');
  assert.equal(depositsTableRows[0].status, 'pending');

  // 2. Updating existing deposit with user-submitted blockchain TX hash updates the same row in public.deposits
  const updateRes = await submitCryptoDepositToSupabaseTable({
    userId: baseProfile.id,
    amount: 250,
    walletAddress: 'TXk9ef792a1B4d8c9E0f1A2b3C4d5E6f7G',
    network: 'USDT (TRC-20)',
    paymentMethod: 'usdttrc20',
    txHash: '0x99887766554433221100aabbccddeeff',
    existingDepositId: String(insertRes.row?.id),
    status: 'pending',
    supabaseClient: fakeSupabase,
  });

  assert.equal(updateRes.ok, true);
  assert.equal(depositsTableRows.length, 1);
  assert.equal(depositsTableRows[0].tx_hash, '0x99887766554433221100aabbccddeeff');

  // 3. Fetch user's Deposit History from public.deposits ordered by created_at DESC
  const historyRes = await fetchUserDepositsFromSupabase({
    userId: baseProfile.id,
    supabaseClient: fakeSupabase,
  });
  assert.equal(historyRes.error, null);
  assert.equal(historyRes.deposits.length, 1);
  assert.equal(historyRes.deposits[0].id, 'dep-1');
  assert.equal(historyRes.deposits[0].amount, 250);
  assert.equal(historyRes.deposits[0].network, 'USDT (TRC-20)');
  assert.equal(historyRes.deposits[0].status, 'pending');

  // 4. Apply Realtime UPDATE & INSERT events on public.deposits
  const afterApprove = applyUserDepositRealtimeEvent(historyRes.deposits, {
    eventType: 'UPDATE',
    new: {
      ...depositsTableRows[0],
      status: 'approved',
    },
  });
  assert.equal(afterApprove.length, 1);
  assert.equal(afterApprove[0].status, 'approved');

  const afterNewInsert = applyUserDepositRealtimeEvent(afterApprove, {
    eventType: 'INSERT',
    new: {
      id: 'dep-2',
      user_id: baseProfile.id,
      amount: 500,
      payment_method: 'usdttrc20',
      network: 'USDT (TRC-20)',
      wallet_address: 'TXk9ef792a1B4d8c9E0f1A2b3C4d5E6f7G',
      tx_hash: '0x123456',
      status: 'pending',
      created_at: new Date(Date.now() + 5000).toISOString(),
    },
  });
  assert.equal(afterNewInsert.length, 2);
  assert.equal(afterNewInsert[0].id, 'dep-2');
  assert.equal(afterNewInsert[0].amount, 500);

  // 5. Surface RLS error clearly if insert or fetch is rejected
  simulateRlsError = true;
  const rlsInsertRes = await submitCryptoDepositToSupabaseTable({
    userId: baseProfile.id,
    amount: 100,
    network: 'USDT (TRC-20)',
    paymentMethod: 'usdttrc20',
    status: 'pending',
    supabaseClient: fakeSupabase,
  });
  assert.equal(rlsInsertRes.ok, false);
  assert.match(rlsInsertRes.error || '', /row-level security policy/i);

  const rlsFetchRes = await fetchUserDepositsFromSupabase({
    userId: baseProfile.id,
    supabaseClient: fakeSupabase,
  });
  assert.match(rlsFetchRes.error || '', /permission denied/i);
});



