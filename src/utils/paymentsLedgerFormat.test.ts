import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterStrictlyIsolatedPaymentsLedger,
  formatLedgerAmountUsd,
  formatLedgerDateParts,
  formatShortTransactionId,
  isPaymentLedgerItemAllowed,
  resolveLedgerAccountSubtitle,
  resolveLedgerOrderRef,
  resolveLedgerStatusDisplay,
  resolvePaymentMethodDisplay,
} from './paymentsLedgerFormat';
import type { QuotexTransactionItem } from './quotexWithdrawalPortal';

function makeTx(overrides: Partial<QuotexTransactionItem> & Record<string, any> = {}): QuotexTransactionItem {
  return {
    id: '1519a03c-4f2b-49ab-91cc-7c92a4d01841',
    orderNumber: '1519a03c-841',
    timestamp: Date.UTC(2026, 11, 24, 3, 1, 45),
    dateFormatted: '24/12/2026',
    timeFormatted: '03:01',
    status: 'Succeeded',
    rawStatus: 'completed',
    type: 'Deposit',
    paymentSystem: 'USDT TRC-20',
    network: 'TRON (TRC-20)',
    amount: 300,
    signedAmountFormatted: '+300.00 $',
    accountId: 'BFT-LIVE',
    ...overrides,
  };
}

test('strictly isolates Payments ledger to Deposits and Payouts only, blocking Trade PnL, Affiliate Commissions, and P2P', () => {
  const deposit = makeTx({ id: 'dep-1', type: 'Deposit' });
  const payout = makeTx({ id: 'wd-1', type: 'Payout' });
  const p2pSent = makeTx({ id: 'p2p-1', type: 'P2P Transfer Sent' });
  const p2pRecv = makeTx({ id: 'p2p-2', type: 'P2P Deposit Received' });
  const tradePnl = makeTx({ id: 'tr-1', type: 'Trade PnL' as any });
  const affiliateComm = makeTx({ id: 'aff-1', type: 'Affiliate Commission' as any });
  const adjustment = makeTx({ id: 'adj-1', type: 'Deposit', tx_type: 'adjustment' });

  const mixed = [deposit, payout, p2pSent, p2pRecv, tradePnl, affiliateComm, adjustment];

  assert.equal(isPaymentLedgerItemAllowed(deposit), true);
  assert.equal(isPaymentLedgerItemAllowed(payout), true);
  assert.equal(isPaymentLedgerItemAllowed(p2pSent), false);
  assert.equal(isPaymentLedgerItemAllowed(tradePnl), false);
  assert.equal(isPaymentLedgerItemAllowed(affiliateComm), false);
  assert.equal(isPaymentLedgerItemAllowed(adjustment), false);

  const all = filterStrictlyIsolatedPaymentsLedger(mixed, 'ALL');
  assert.deepEqual(all.map((x) => x.id), ['dep-1', 'wd-1']);

  const depositsOnly = filterStrictlyIsolatedPaymentsLedger(mixed, 'Deposit');
  assert.deepEqual(depositsOnly.map((x) => x.id), ['dep-1']);

  const payoutsOnly = filterStrictlyIsolatedPaymentsLedger(mixed, 'Payout');
  assert.deepEqual(payoutsOnly.map((x) => x.id), ['wd-1']);
});

test('sanitizes account subtitle strictly to Live Account or Funded Account with zero BFT-XXXXX clutter', () => {
  assert.deepEqual(
    resolveLedgerAccountSubtitle({ accountType: 'self_capital', accountId: 'BFT-LIVE-001' }),
    { label: 'Live Account', isFunded: false }
  );
  assert.deepEqual(
    resolveLedgerAccountSubtitle({ accountType: 'self_funded', accountId: 'BFT-PERS-LIVE' }),
    { label: 'Live Account', isFunded: false }
  );
  assert.deepEqual(
    resolveLedgerAccountSubtitle({ accountType: 'live_funded', accountId: 'BFT-91823' }),
    { label: 'Funded Account', isFunded: true }
  );
  assert.deepEqual(
    resolveLedgerAccountSubtitle({ accountType: 'challenge', accountId: 'BFT-50K-881' }),
    { label: 'Funded Account', isFunded: true }
  );
});

test('formats short Transaction ID, two-line DD/MM/YYYY + HH:MM date (no seconds), and $300.00 amount', () => {
  const shortUuid = formatShortTransactionId('1519a03c-4f2b-49ab-91cc-7c92a4d01841');
  assert.equal(shortUuid.shortId, '1519a03c-841');
  assert.equal(shortUuid.fullId, '1519a03c-4f2b-49ab-91cc-7c92a4d01841');

  const dt = formatLedgerDateParts(Date.UTC(2026, 11, 24, 3, 1, 59));
  assert.equal(dt.dateLine, '24/12/2026');
  assert.equal(dt.timeLine, '03:01');
  assert.equal(/^\d{2}:\d{2}$/.test(dt.timeLine), true);

  assert.equal(formatLedgerAmountUsd(300), '$300.00');
  assert.equal(formatLedgerAmountUsd(-1250.5), '$1,250.50');
});

test('resolves payment methods, statuses, and order references accurately', () => {
  assert.deepEqual(
    resolvePaymentMethodDisplay({ payCurrency: 'usdttrc20', paymentSystem: 'nowpayments' }),
    { iconKey: 'usdt', title: 'USDT TRC-20', subtitle: 'TRON' }
  );
  assert.deepEqual(
    resolvePaymentMethodDisplay({ payCurrency: 'btc', paymentSystem: 'nowpayments' }),
    { iconKey: 'btc', title: 'Bitcoin (BTC)', subtitle: 'Bitcoin' }
  );
  assert.deepEqual(
    resolvePaymentMethodDisplay({ payCurrency: 'usdtbsc', paymentSystem: 'USDT' }),
    { iconKey: 'usdt', title: 'USDT BEP-20', subtitle: 'BNB Smart Chain' }
  );
  assert.deepEqual(
    resolvePaymentMethodDisplay({ paymentSystem: 'NOWPayments', network: '' }),
    { iconKey: 'nowpayments', title: 'NOWPayments', subtitle: 'Crypto Gateway' }
  );

  assert.deepEqual(resolveLedgerStatusDisplay('Succeeded', 'finished'), {
    key: 'completed',
    label: 'Completed',
  });
  assert.deepEqual(resolveLedgerStatusDisplay('Waiting confirmation', 'confirming'), {
    key: 'pending',
    label: 'Pending',
  });
  assert.deepEqual(resolveLedgerStatusDisplay('Canceled', 'expired'), {
    key: 'canceled',
    label: 'Canceled',
  });
  assert.deepEqual(resolveLedgerStatusDisplay('Canceled', 'failed'), {
    key: 'canceled',
    label: 'Failed',
  });

  const orderRef = resolveLedgerOrderRef({ orderRef: 'BFT-NP-MY92841022' });
  assert.equal(orderRef?.shortRef, 'BFT-NP-MY9...');
  assert.equal(orderRef?.fullRef, 'BFT-NP-MY92841022');
});

test('maps Neon self_capital, live_funded, canceled, and fresh pending deposits accurately into Payments ledger items', async () => {
  const { mapPurchaseRecord, normalizeCryptoDepositStatus, resolveDepositAccountType } = await import(
    '../config/directDeposit'
  );
  const { mapPurchaseRecordToQuotexTransaction } = await import('./quotexWithdrawalPortal');

  assert.equal(resolveDepositAccountType('self_capital'), 'self_funded');
  assert.equal(resolveDepositAccountType('live_funded'), 'challenge');
  assert.equal(normalizeCryptoDepositStatus('canceled', 'completed'), 'failed');

  const nowMs = Date.UTC(2026, 11, 24, 14, 0, 0);
  const liveCompleted = mapPurchaseRecordToQuotexTransaction(
    mapPurchaseRecord(
      {
        id: '1519a03c-4f2b-49ab-91cc-7c92a4d01841',
        account_type: 'self_capital',
        amount: 300,
        pay_currency: 'usdttrc20',
        status: 'completed',
        order_id: 'BFT-NP-MY91A03C',
        created_at: new Date(nowMs - 5 * 60_000).toISOString(),
      },
      nowMs
    )
  );
  assert.deepEqual(
    resolveLedgerAccountSubtitle({ accountType: liveCompleted.accountType, accountId: liveCompleted.accountId }),
    { label: 'Live Account', isFunded: false }
  );
  assert.equal(resolveLedgerStatusDisplay(liveCompleted.status, liveCompleted.rawStatus).label, 'Completed');

  const fundedPending = mapPurchaseRecordToQuotexTransaction(
    mapPurchaseRecord(
      {
        id: '7a8e937c-4f2b-49ab-91cc-7c92a4d01c8e',
        account_type: 'live_funded',
        amount: 300,
        pay_currency: 'btc',
        status: 'pending',
        order_id: 'BFT-NP-MY92B44E',
        created_at: new Date(nowMs - 5 * 60_000).toISOString(),
      },
      nowMs
    )
  );
  assert.deepEqual(
    resolveLedgerAccountSubtitle({ accountType: fundedPending.accountType, accountId: fundedPending.accountId }),
    { label: 'Funded Account', isFunded: true }
  );
  assert.equal(resolveLedgerStatusDisplay(fundedPending.status, fundedPending.rawStatus).label, 'Pending');

  const canceledDeposit = mapPurchaseRecordToQuotexTransaction(
    mapPurchaseRecord(
      {
        id: '6c2d93bd-4f2b-49ab-91cc-7c92a4d01d44',
        account_type: 'self_capital',
        amount: 100,
        pay_currency: 'usdttrc20',
        status: 'canceled',
        order_id: 'BFT-NP-MY95E77B',
        created_at: new Date(nowMs - 10 * 60_000).toISOString(),
      },
      nowMs
    )
  );
  assert.equal(resolveLedgerStatusDisplay(canceledDeposit.status, canceledDeposit.rawStatus).key, 'canceled');
});
