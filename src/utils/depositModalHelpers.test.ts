import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEPOSIT_NETWORK_OPTIONS,
  getNetworkDisplayMeta,
  formatCryptoSendAmount,
  maskWalletAddress,
  getDepositProgressStage,
  isStrictDepositRecord,
  filterStrictDepositRecords,
  formatDepositAccountLabel,
  normalizeDepositHistoryStatus,
  formatDepositMethodDisplay,
  formatCurrencyUnavailableMessage,
  resolveUnavailableCurrencyState,
  selectFirstAvailableDepositNetwork,
  canSubmitDepositForNetwork,
  resolveDepositRequestCurrencies,
  resolveNetworkSwitchState,
} from './depositModalHelpers';

describe('depositModalHelpers', () => {
  it('exposes the 6 supported NOWPayments networks with clean labels', () => {
    assert.equal(DEPOSIT_NETWORK_OPTIONS.length, 6);
    assert.deepEqual(
      DEPOSIT_NETWORK_OPTIONS.map((o) => o.title),
      [
        'USDT (TRC-20)',
        'USDT (BEP-20)',
        'USDT (Polygon)',
        'USDT (ERC-20)',
        'Bitcoin (BTC)',
        'TRON (TRX)',
      ]
    );
    for (const opt of DEPOSIT_NETWORK_OPTIONS) {
      assert.ok(!opt.title.includes('USDTTRC20'));
      assert.ok(!opt.pillLabel.includes('USDTTRC20'));
    }
  });

  it('resolves raw currency aliases cleanly without returning raw uppercase codes', () => {
    assert.equal(getNetworkDisplayMeta('USDTTRC20').pillLabel, 'USDT · TRC-20');
    assert.equal(getNetworkDisplayMeta('usdttrc20').addressLabel, 'TRON address (TRC-20)');
    assert.equal(getNetworkDisplayMeta('usdtbsc').addressLabel, 'BNB Chain address (BEP-20)');
    assert.equal(getNetworkDisplayMeta('usdtmatic').addressLabel, 'Polygon address');
    assert.equal(getNetworkDisplayMeta('usdterc20').addressLabel, 'Ethereum address (ERC-20)');
    assert.equal(getNetworkDisplayMeta('btc').pillLabel, 'BTC · Bitcoin');
    assert.equal(getNetworkDisplayMeta('trx').pillLabel, 'TRX · TRON');
  });

  it('formats crypto send amount cleanly without USDTTRC20 suffix', () => {
    assert.equal(formatCryptoSendAmount(300, 'usdttrc20'), '300 USDT');
    assert.equal(formatCryptoSendAmount('300.500000', 'usdttrc20'), '300.5 USDT');
    assert.equal(formatCryptoSendAmount(0.004512, 'btc'), '0.004512 BTC');
    assert.equal(formatCryptoSendAmount(1250, 'trx'), '1250 TRX');
  });

  it('masks long wallet addresses cleanly while preserving short strings', () => {
    assert.equal(
      maskWalletAddress('TX9aBcDeFgHiJkLmNoPqRsTuVwXyZ123kL2'),
      'TX9a••••••••••••3kL2'
    );
    assert.equal(maskWalletAddress('short'), 'short');
    assert.equal(maskWalletAddress(''), '');
  });

  it('maps NOWPayments payment statuses to 3-step progress stages', () => {
    assert.equal(getDepositProgressStage('waiting'), 'awaiting');
    assert.equal(getDepositProgressStage('partially_paid'), 'awaiting');
    assert.equal(getDepositProgressStage('confirming'), 'confirming');
    assert.equal(getDepositProgressStage('confirmed'), 'confirming');
    assert.equal(getDepositProgressStage('finished'), 'credited');
    assert.equal(getDepositProgressStage('expired'), 'failed');
    assert.equal(getDepositProgressStage('failed'), 'failed');
  });

  it('accepts strict deposit records and rejects trade PnL, commissions, withdrawals, bonuses, and adjustments', () => {
    const validNowPayments = {
      id: 'dep-1',
      provider: 'nowpayments',
      provider_payment_id: '55112233',
      order_id: 'BFT-NP-1',
      tx_type: 'deposit',
      amount: 300,
      status: 'pending',
    };
    const validProviderOnly = {
      id: 'dep-2',
      provider: 'nowpayments',
      provider_payment_id: '55112234',
      pay_address: 'TX1234',
      amount: 179,
      status: 'finished',
    };
    const tradePnlRow = {
      id: 'tr-1',
      tx_type: 'trade_pnl',
      amount: 92,
      notes: 'WON EUR/USD',
    };
    const untypedTradeRow = {
      id: 'tr-2',
      pair: 'EUR/USD',
      direction: 'CALL',
      entry_price: 1.085,
      amount: 50,
    };
    const commissionRow = {
      id: 'com-1',
      entry_type: 'affiliate_commission',
      notes: 'Tier 1 (10%) referral commission',
      amount: 15,
    };
    const withdrawalRow = {
      id: 'wd-1',
      type: 'withdrawal',
      amount: 250,
    };
    const adjustmentRow = {
      id: 'adj-1',
      type: 'adjustment',
      amount: 100,
    };
    const purchaseRow = {
      id: 'pur-1',
      tx_type: 'funded_purchase',
      amount: 179,
    };
    const bonusRow = {
      id: 'bon-1',
      tx_type: 'bonus',
      amount: 50,
    };

    assert.equal(isStrictDepositRecord(validNowPayments), true);
    assert.equal(isStrictDepositRecord(validProviderOnly), true);
    assert.equal(isStrictDepositRecord(tradePnlRow), false);
    assert.equal(isStrictDepositRecord(untypedTradeRow), false);
    assert.equal(isStrictDepositRecord(commissionRow), false);
    assert.equal(isStrictDepositRecord(withdrawalRow), false);
    assert.equal(isStrictDepositRecord(adjustmentRow), false);
    assert.equal(isStrictDepositRecord(purchaseRow), false);
    assert.equal(isStrictDepositRecord(bonusRow), false);

    const filtered = filterStrictDepositRecords([
      validNowPayments,
      tradePnlRow,
      untypedTradeRow,
      commissionRow,
      withdrawalRow,
      adjustmentRow,
      purchaseRow,
      bonusRow,
      validProviderOnly,
    ]);
    assert.deepEqual(
      filtered.map((r) => r.id),
      ['dep-1', 'dep-2']
    );
  });

  it('formats deposit account labels, normalized statuses, and NOWPayments method display', () => {
    assert.equal(formatDepositAccountLabel({ account_type: 'self_capital' }), 'Live Account');
    assert.equal(formatDepositAccountLabel({ account_type: 'live_funded' }), 'Funded Account');
    assert.equal(formatDepositAccountLabel({ account_label: 'Funded Account' }), 'Funded Account');

    assert.equal(normalizeDepositHistoryStatus('waiting', 'waiting'), 'Pending');
    assert.equal(normalizeDepositHistoryStatus('confirming', 'confirming'), 'Pending');
    assert.equal(normalizeDepositHistoryStatus('completed', 'finished'), 'Success');
    assert.equal(normalizeDepositHistoryStatus('pending', 'finished'), 'Success');
    assert.equal(normalizeDepositHistoryStatus('expired', 'expired'), 'Failed');
    assert.equal(normalizeDepositHistoryStatus('failed', 'failed'), 'Failed');

    assert.deepEqual(
      formatDepositMethodDisplay({
        provider: 'nowpayments',
        pay_currency: 'usdttrc20',
        pay_amount: 300.25,
      }),
      {
        methodTitle: 'NOWPayments',
        currencyLine: '300.25 USDT · TRC-20',
      }
    );
  });

  it('handles HTTP 422 CURRENCY_UNAVAILABLE by marking unavailable networks, suggesting active alternatives, and resetting to first active network', () => {
    const res422 = resolveUnavailableCurrencyState([], 'usdttrc20', {
      status: 422,
      code: 'CURRENCY_UNAVAILABLE',
      payCurrency: 'usdttrc20',
      supportedCurrencies: ['usdtbsc', 'usdtmatic', 'trx', 'btc'],
      suggestedAlternatives: ['usdtbsc', 'usdtmatic', 'trx', 'btc'],
    });
    assert.equal(res422.isCurrencyUnavailable, true);
    assert.ok(res422.unavailableCodes.includes('usdttrc20'));
    assert.ok(res422.unavailableCodes.includes('usdterc20'));
    assert.deepEqual(res422.suggestedAlternatives, ['usdtbsc', 'usdtmatic', 'trx', 'btc']);
    assert.equal(res422.nextSelectedCurrency, 'usdtbsc');
    assert.ok(res422.message.includes('USDT (TRC-20)'));
    assert.ok(res422.message.includes('USDT (BEP-20)'));
    assert.ok(res422.message.includes('USDT (Polygon)'));

    // When both usdttrc20 and usdtbsc are unavailable, never defaults to either
    const bothBlocked = resolveUnavailableCurrencyState(['usdttrc20'], 'usdtbsc', {
      status: 422,
      code: 'CURRENCY_UNAVAILABLE',
      payCurrency: 'usdtbsc',
      supportedCurrencies: ['usdtmatic', 'usdterc20', 'trx', 'btc'],
      suggestedAlternatives: ['usdtmatic', 'usdterc20', 'trx', 'btc'],
    });
    assert.equal(bothBlocked.isCurrencyUnavailable, true);
    assert.ok(bothBlocked.unavailableCodes.includes('usdttrc20'));
    assert.ok(bothBlocked.unavailableCodes.includes('usdtbsc'));
    assert.equal(bothBlocked.nextSelectedCurrency, 'usdtmatic');
    assert.ok(!bothBlocked.suggestedAlternatives.includes('usdtbsc'));
    assert.ok(!bothBlocked.suggestedAlternatives.includes('usdttrc20'));

    const passThrough = resolveUnavailableCurrencyState(['usdttrc20'], 'usdtbsc', {
      status: 503,
      code: 'NOWPAYMENTS_UNAVAILABLE',
      error: 'Temporarily down',
    });
    assert.equal(passThrough.isCurrencyUnavailable, false);
    assert.deepEqual(passThrough.unavailableCodes, ['usdttrc20']);
    assert.deepEqual(passThrough.suggestedAlternatives, []);
    assert.equal(passThrough.nextSelectedCurrency, 'usdtbsc');
    assert.equal(passThrough.message, 'Temporarily down');

    assert.ok(
      formatCurrencyUnavailableMessage('usdttrc20', ['usdtbsc', 'trx']).includes('TRON (TRX)')
    );

    const validation422 = resolveUnavailableCurrencyState([], 'usdttrc20', {
      status: 422,
      code: 'NOWPAYMENTS_VALIDATION_ERROR',
      error: 'NOWPayments rejected the deposit request: Invalid ipn_callback_url',
    });
    assert.equal(validation422.isCurrencyUnavailable, false);
    assert.deepEqual(validation422.unavailableCodes, []);
    assert.ok(validation422.message.includes('Invalid ipn_callback_url'));
  });

  it('blocks submission for unavailable networks, resets to first active network, and syncs currency + pay_currency', () => {
    // Never defaults to usdttrc20 or usdtbsc when unavailable
    assert.equal(
      selectFirstAvailableDepositNetwork(['usdttrc20', 'usdtbsc'], 'usdtbsc'),
      'usdtmatic'
    );
    assert.equal(
      selectFirstAvailableDepositNetwork(['usdttrc20', 'usdtbsc'], null),
      'usdtmatic'
    );
    assert.equal(
      selectFirstAvailableDepositNetwork(
        ['usdttrc20', 'usdtbsc', 'usdtmatic', 'usdterc20', 'btc', 'trx'],
        'usdttrc20'
      ),
      null
    );

    // Submission guard blocks unavailable networks
    assert.equal(canSubmitDepositForNetwork('usdtbsc', ['usdtbsc']), false);
    assert.equal(canSubmitDepositForNetwork('usdtmatic', ['usdttrc20', 'usdtbsc']), true);
    assert.equal(canSubmitDepositForNetwork(null, []), false);

    // Request currency resolution blocks stale usdtbsc and returns first active alternative
    const blocked = resolveDepositRequestCurrencies('usdtbsc', ['usdttrc20', 'usdtbsc']);
    assert.equal(blocked.ok, false);
    if (!blocked.ok) {
      assert.equal(blocked.nextSelectedCurrency, 'usdtmatic');
      assert.ok(!blocked.suggestedAlternatives.includes('usdtbsc'));
      assert.ok(!blocked.suggestedAlternatives.includes('usdttrc20'));
    }

    // Alternative network selection syncs both currency and pay_currency identically
    const active = resolveDepositRequestCurrencies('trx', ['usdttrc20', 'usdtbsc']);
    assert.deepEqual(active, {
      ok: true,
      currency: 'trx',
      pay_currency: 'trx',
    });
  });

  it('clears stale CURRENCY_UNAVAILABLE / 422 banners immediately on network switch and ignores empty/degraded supportedCurrencies', () => {
    // Empty supportedCurrencies must NOT disable all 6 networks
    const emptySupported = resolveUnavailableCurrencyState([], 'usdttrc20', {
      status: 422,
      code: 'CURRENCY_UNAVAILABLE',
      currencySource: 'degraded_fallback',
      supportedCurrencies: [],
      message: 'USDT (TRC-20) is unavailable',
    });
    assert.equal(emptySupported.isCurrencyUnavailable, true);
    assert.deepEqual(emptySupported.unavailableCodes, ['usdttrc20']);
    assert.equal(canSubmitDepositForNetwork('usdtmatic', emptySupported.unavailableCodes), true);
    assert.equal(canSubmitDepositForNetwork('usdterc20', emptySupported.unavailableCodes), true);
    assert.equal(canSubmitDepositForNetwork('trx', emptySupported.unavailableCodes), true);
    assert.equal(canSubmitDepositForNetwork('btc', emptySupported.unavailableCodes), true);

    // Switching to any active network clears submissionError and suggestedAlternatives immediately
    for (const target of ['usdtmatic', 'usdterc20', 'trx', 'btc'] as const) {
      const switched = resolveNetworkSwitchState(target, 'usdttrc20', ['usdttrc20', 'usdtbsc']);
      assert.deepEqual(switched, {
        accepted: true,
        selectedCurrency: target,
        submissionError: null,
        suggestedAlternatives: [],
      });
    }

    // Non-currency 422 surfaces exact message without marking Polygon unavailable
    const upstream422 = resolveUnavailableCurrencyState([], 'usdtmatic', {
      status: 422,
      code: 'NOWPAYMENTS_UPSTREAM_REJECTED',
      message: 'NOWPayments upstream rejected the payment request (HTTP 404: Not found).',
    });
    assert.equal(upstream422.isCurrencyUnavailable, false);
    assert.deepEqual(upstream422.unavailableCodes, []);
    assert.ok(upstream422.message.includes('HTTP 404: Not found'));
  });
});




