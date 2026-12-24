import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEPOSIT_NETWORK_OPTIONS,
  getNetworkDisplayMeta,
  formatCryptoSendAmount,
  maskWalletAddress,
  getDepositProgressStage,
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
});
