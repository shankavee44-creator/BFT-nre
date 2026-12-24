import { TradingAccount, WithdrawalRequest } from '../types';
import type { NormalizedPurchaseRecord } from '../config/directDeposit';

export type QuotexPortalTab =
  | 'withdrawal'
  | 'payments'
  | 'trades'
  | 'account'
  | 'market'
  | 'tournaments'
  | 'analytics';

export type QuotexCryptoNetwork = 'BSC (BEP20)' | 'TRON (TRC-20)' | 'Ethereum (ERC-20)' | 'Polygon (MATIC)';

export type QuotexPaymentMethodOption =
  | 'USDT'
  | 'Binance Pay'
  | 'Bitcoin (BTC)'
  | 'Ethereum (ETH)'
  | 'Bank Transfer';

import type { P2PTransferRecord } from './p2pTransfer';

export interface QuotexTransactionItem {
  id: string;
  orderNumber: string;
  timestamp: number;
  dateFormatted: string;
  timeFormatted: string;
  status: 'Succeeded' | 'Waiting confirmation' | 'Pending' | 'Canceled';
  rawStatus: WithdrawalRequest['status'];
  type: 'Payout' | 'Deposit' | 'P2P Transfer Sent' | 'P2P Deposit Received';
  paymentSystem: string;
  network?: string;
  purse?: string;
  txHash?: string;
  amount: number; // positive number
  signedAmountFormatted: string; // "-$180.00" or "+$150.00"
  feeAmount?: number;
  feeFormatted?: string; // "$0.64 fee"
  accountId: string;
  accountType?: string;
  payCurrency?: string;
  orderRef?: string;
  counterpartyNumericId?: string;
  counterpartyLabel?: string;
}

export interface QuotexFaqItem {
  id: string;
  question: string;
  answer: string;
}

export const QUOTEX_WITHDRAWAL_FAQS: QuotexFaqItem[] = [
  {
    id: 'q-faq-1',
    question: 'How to withdraw money from the account?',
    answer:
      'The procedure for withdrawing capital is extremely simple and is carried out through your individual account. Specify the desired withdrawal amount (USD), select your preferred payment method (such as USDT or Binance Pay), enter your wallet purse address, choose the blockchain network (BSC BEP20 or TRON TRC-20), and click the "Confirm" button.',
  },
  {
    id: 'q-faq-2',
    question: 'How long does it take to withdraw money?',
    answer:
      'We process payouts within 3 minutes; if we fail, we pay double! On BFT Prime Prop accounts using USDT (TRC-20 / BEP-20), automated payouts are dispatched within our 3-minute instant settlement SLA.',
  },
  {
    id: 'q-faq-3',
    question: 'What is the minimum withdrawal amount?',
    answer:
      'The minimum withdrawal amount is strictly $250.00 USD in realized net trading profit across all Binary Funded Trader (BFT) accounts.',
  },
  {
    id: 'q-faq-4',
    question: 'What are the withdrawal fee and withdrawal schedule rules?',
    answer:
      'A 10% Withdrawal Fee is clearly displayed and deducted on funded payout requests. Standard withdrawals operate on a Weekly schedule (every 7 days starting from purchase/activation), and traders who opt for the Daily Withdrawal Add-On (+30% of account purchase price) unlock daily payouts immediately.',
  },
  {
    id: 'q-faq-5',
    question: 'Do I need to provide any documents to make a withdrawal?',
    answer:
      'All new accounts start with an Unverified KYC status and locked withdrawals. Before requesting a payout, you must permanently lock your Full Name, Address, and Date of Birth in your profile and upload a valid Government ID, Passport, or Driver License for automated 2-minute verification.',
  },
  {
    id: 'q-faq-6',
    question: 'What is account verification and how to pass it?',
    answer:
      'Verification confirms your personal identity details. Navigate to your Profile & KYC section, save and permanently lock your Full Name, Address, and Date of Birth (these fields cannot be edited once saved), and upload your ID card, passport, or license. If the document matches your profile, our automated engine verifies your account within 2 minutes.',
  },
];

export const DEFAULT_QUOTEX_PAYMENT_HISTORY: QuotexTransactionItem[] = [
  {
    id: '51940284910',
    orderNumber: '51940284910',
    timestamp: Date.UTC(2026, 9, 27, 16, 42, 11),
    dateFormatted: '27/10/2026',
    timeFormatted: '16:42:11',
    status: 'Succeeded',
    rawStatus: 'paid',
    type: 'Payout',
    paymentSystem: 'USDT',
    network: 'BSC (BEP20)',
    purse: '0x71C94F8B92E1048A3B99D2E54C1A82F901D3E84A',
    txHash: '0x9fb8c14d5e23a0781b4d0812eac92b8d4f0980598125cfb881329a1b9e21',
    amount: 315.0,
    signedAmountFormatted: '-315.00 $',
    feeAmount: 35.0,
    feeFormatted: '10% fee ($35.00)',
    accountId: 'BFT-91823',
  },
  {
    id: '51938810472',
    orderNumber: '51938810472',
    timestamp: Date.UTC(2026, 9, 25, 11, 18, 49),
    dateFormatted: '25/10/2026',
    timeFormatted: '11:18:49',
    status: 'Succeeded',
    rawStatus: 'paid',
    type: 'Payout',
    paymentSystem: 'USDT',
    network: 'TRON (TRC-20)',
    purse: 'TYsDj4BmVp8QW8r6F32Xnm9ZkE4G1A7L2',
    txHash: 'e4590ba1fcd89028a3851b98ce319fa442981bd20a84d28430a91ec88',
    amount: 450.0,
    signedAmountFormatted: '-450.00 $',
    feeAmount: 50.0,
    feeFormatted: '10% fee ($50.00)',
    accountId: 'BFT-91823',
  },
  {
    id: '51931094821',
    orderNumber: '51931094821',
    timestamp: Date.UTC(2026, 9, 22, 9, 5, 33),
    dateFormatted: '22/10/2026',
    timeFormatted: '09:05:33',
    status: 'Succeeded',
    rawStatus: 'completed',
    type: 'Deposit',
    paymentSystem: 'Binance Pay',
    network: 'Binance Pay Instant',
    purse: 'BPAY-99284102',
    txHash: 'bpay_tx_88412095821049',
    amount: 299.0,
    signedAmountFormatted: '+299.00 $',
    feeAmount: 0.0,
    feeFormatted: '$0.00 fee',
    accountId: 'BFT-91823',
  },
  {
    id: '51927481905',
    orderNumber: '51927481905',
    timestamp: Date.UTC(2026, 9, 19, 19, 54, 12),
    dateFormatted: '19/10/2026',
    timeFormatted: '19:54:12',
    status: 'Succeeded',
    rawStatus: 'paid',
    type: 'Payout',
    paymentSystem: 'USDT',
    network: 'BSC (BEP20)',
    purse: '0x71C94F8B92E1048A3B99D2E54C1A82F901D3E84A',
    txHash: '0x44a19bc823710492817fa98210bc98412094812094812904810294810294',
    amount: 270.0,
    signedAmountFormatted: '-270.00 $',
    feeAmount: 30.0,
    feeFormatted: '10% fee ($30.00)',
    accountId: 'BFT-91823',
  },
  {
    id: '51920394812',
    orderNumber: '51920394812',
    timestamp: Date.UTC(2026, 9, 16, 14, 22, 8),
    dateFormatted: '16/10/2026',
    timeFormatted: '14:22:08',
    status: 'Succeeded',
    rawStatus: 'completed',
    type: 'Deposit',
    paymentSystem: 'USDT',
    network: 'TRON (TRC-20)',
    purse: 'TYsDj4BmVp8QW8r6F32Xnm9ZkE4G1A7L2',
    txHash: '7c8910234819203481092384019283401928340912834091823049182304',
    amount: 300.0,
    signedAmountFormatted: '+300.00 $',
    feeAmount: 0.0,
    feeFormatted: '$0.00 fee',
    accountId: 'BFT-91823',
  },
  {
    id: '51915829104',
    orderNumber: '51915829104',
    timestamp: Date.UTC(2026, 9, 12, 21, 10, 45),
    dateFormatted: '12/10/2026',
    timeFormatted: '21:10:45',
    status: 'Succeeded',
    rawStatus: 'paid',
    type: 'Payout',
    paymentSystem: 'Binance Pay',
    network: 'BSC (BEP20)',
    purse: '0x71C94F8B92E1048A3B99D2E54C1A82F901D3E84A',
    txHash: '0x883102948102938401928304918203948102938401928304918203948102',
    amount: 360.0,
    signedAmountFormatted: '-360.00 $',
    feeAmount: 40.0,
    feeFormatted: '10% fee ($40.00)',
    accountId: 'BFT-44109',
  },
  {
    id: '51908471290',
    orderNumber: '51908471290',
    timestamp: Date.UTC(2026, 9, 8, 12, 37, 19),
    dateFormatted: '08/10/2026',
    timeFormatted: '12:37:19',
    status: 'Canceled',
    rawStatus: 'rejected',
    type: 'Payout',
    paymentSystem: 'USDT',
    network: 'TRON (TRC-20)',
    purse: 'TQr9Lm42Kp8VX2n1B87Wqm3ZjR9H5K3P8',
    txHash: 'REJECTED-BELOW-250-MIN',
    amount: 250.0,
    signedAmountFormatted: '-250.00 $',
    feeAmount: 0.0,
    feeFormatted: '$0.00 fee',
    accountId: 'BFT-33912',
  },
  {
    id: '51901928374',
    orderNumber: '51901928374',
    timestamp: Date.UTC(2026, 9, 3, 8, 15, 0),
    dateFormatted: '03/10/2026',
    timeFormatted: '08:15:00',
    status: 'Succeeded',
    rawStatus: 'completed',
    type: 'Deposit',
    paymentSystem: 'USDT',
    network: 'BSC (BEP20)',
    purse: '0x71C94F8B92E1048A3B99D2E54C1A82F901D3E84A',
    txHash: '0x119283746501928374650192837465019283746501928374650192837465',
    amount: 500.0,
    signedAmountFormatted: '+500.00 $',
    feeAmount: 0.0,
    feeFormatted: '$0.00 fee',
    accountId: 'BFT-91823',
  },
];

export function formatQuotexDateAndTime(timestampMs: number | string): {
  dateFormatted: string;
  timeFormatted: string;
  combined: string;
} {
  const d = typeof timestampMs === 'number' ? new Date(timestampMs) : new Date(timestampMs);
  if (Number.isNaN(d.getTime())) {
    return { dateFormatted: '--/--/----', timeFormatted: '--:--', combined: '--/--/---- --:--' };
  }
  const day = String(d.getUTCDate()).padStart(2, '0');
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const year = d.getUTCFullYear();
  const hours = String(d.getUTCHours()).padStart(2, '0');
  const minutes = String(d.getUTCMinutes()).padStart(2, '0');

  const dateFormatted = `${day}/${month}/${year}`;
  const timeFormatted = `${hours}:${minutes}`;
  return {
    dateFormatted,
    timeFormatted,
    combined: `${dateFormatted} ${timeFormatted}`,
  };
}

export function mapWithdrawalRequestToQuotexTransaction(req: WithdrawalRequest): QuotexTransactionItem {
  const dt = formatQuotexDateAndTime(req.requestedAt);
  const netOrGross = req.netReceivedAmount ?? req.amount;
  const isSelf = req.accountType === 'self' || req.accountType === 'personal_live' || req.profitSplitApplied === 100;
  const feePct = isSelf ? 3 : 10;
  const computedFee = req.withdrawalFee ?? Number((req.amount * (feePct / 100)).toFixed(2));
  const statusMap: Record<WithdrawalRequest['status'], QuotexTransactionItem['status']> = {
    paid: 'Succeeded',
    completed: 'Succeeded',
    success: 'Succeeded',
    doubled: 'Succeeded',
    processing: 'Waiting confirmation',
    pending: 'Pending',
    rejected: 'Canceled',
    cancelled: 'Canceled',
  };

  const isBank = req.paymentMethod === 'bank_transfer' || req.payoutMethod === 'bank';
  const isBep20 = req.trc20Address?.startsWith('0x');
  const resolvedNetwork = isBank
    ? req.bankDetails?.branchName || req.bankDetails?.swiftCode || 'BANK TRANSFER'
    : req.networkType || (isBep20 ? 'BSC (BEP20)' : 'TRON (TRC-20)');

  const numTimestamp = typeof req.requestedAt === 'number' ? req.requestedAt : new Date(req.requestedAt).getTime();

  return {
    id: req.id,
    orderNumber: req.id.replace(/^WD-/, '5194099').slice(0, 12),
    timestamp: numTimestamp,
    dateFormatted: dt.dateFormatted,
    timeFormatted: dt.timeFormatted,
    status: statusMap[req.status] || 'Pending',
    rawStatus: req.status,
    type: 'Payout',
    paymentSystem: isBank ? 'Bank Transfer' : 'USDT',
    network: resolvedNetwork,
    purse: req.trc20Address,
    txHash: req.txHash || req.referenceNumber,
    amount: netOrGross,
    signedAmountFormatted: `-${netOrGross.toFixed(2)} $`,
    feeAmount: computedFee,
    feeFormatted: `${feePct}% fee ($${computedFee.toFixed(2)})`,
    accountId: req.accountId,
    accountType: isSelf ? 'self_capital' : 'live_funded',
    orderRef: req.referenceNumber || req.txHash || req.trc20Address || undefined,
  };
}

export function mapPurchaseRecordToQuotexTransaction(
  p: NormalizedPurchaseRecord
): QuotexTransactionItem {
  const ts = p.created_at ? new Date(p.created_at).getTime() : Date.now();
  const dt = formatQuotexDateAndTime(ts);

  const statusMap: Record<string, QuotexTransactionItem['status']> = {
    completed: 'Succeeded',
    finished: 'Succeeded',
    success: 'Succeeded',
    pending: 'Pending',
    waiting: 'Pending',
    confirming: 'Pending',
    confirmed: 'Pending',
    sending: 'Pending',
    failed: 'Canceled',
    expired: 'Canceled',
    canceled: 'Canceled',
    cancelled: 'Canceled',
  };

  const amountVal = Number(p.amount || p.package_amount || 0);

  const methodHint = `${p.pay_currency || ''} ${p.network || ''} ${p.payment_method || ''} ${p.package_name || ''}`.toLowerCase();
  let paymentSystem = 'USDT TRC-20';
  let network = 'TRON';

  if (methodHint.includes('btc') || methodHint.includes('bitcoin')) {
    paymentSystem = 'Bitcoin (BTC)';
    network = 'Bitcoin';
  } else if (methodHint.includes('usdt') && (methodHint.includes('bsc') || methodHint.includes('bep20') || methodHint.includes('bep-20'))) {
    paymentSystem = 'USDT BEP-20';
    network = 'BNB Smart Chain';
  } else if (methodHint.includes('usdt') && (methodHint.includes('erc20') || methodHint.includes('erc-20'))) {
    paymentSystem = 'USDT ERC-20';
    network = 'Ethereum';
  } else if (methodHint.includes('usdt') && (methodHint.includes('matic') || methodHint.includes('polygon'))) {
    paymentSystem = 'USDT Polygon';
    network = 'Polygon';
  } else if (methodHint.includes('eth') || methodHint.includes('ethereum')) {
    paymentSystem = 'Ethereum (ETH)';
    network = 'Ethereum';
  } else if (methodHint.includes('ltc') || methodHint.includes('litecoin')) {
    paymentSystem = 'Litecoin (LTC)';
    network = 'Litecoin';
  } else if (methodHint.includes('bank') || methodHint.includes('wire')) {
    paymentSystem = 'Bank Transfer';
    network = 'Bank Wire';
  } else if (methodHint.includes('usdt') || methodHint.includes('trc20') || methodHint.includes('trc-20') || methodHint.includes('tron')) {
    paymentSystem = 'USDT TRC-20';
    network = 'TRON';
  } else if (methodHint.includes('nowpayments')) {
    paymentSystem = 'NOWPayments';
    network = 'NOWPayments';
  }

  const normalizedOrderRef =
    p.order_id ||
    p.provider_payment_id ||
    (p.tx_hash ? String(p.tx_hash).replace(/^NOWPAYMENTS:/i, '') : undefined);

  return {
    id: p.id,
    orderNumber: String(p.id).replace(/^(DEP|PUR|ORD)-/i, '82910').slice(0, 12),
    timestamp: ts,
    dateFormatted: dt.dateFormatted,
    timeFormatted: dt.timeFormatted,
    status: statusMap[String(p.status || '').toLowerCase()] || (p.status === 'completed' ? 'Succeeded' : 'Pending'),
    rawStatus: p.status as any,
    type: 'Deposit',
    paymentSystem,
    network,
    payCurrency: p.pay_currency || undefined,
    txHash: p.tx_hash || undefined,
    orderRef: normalizedOrderRef || undefined,
    amount: amountVal,
    signedAmountFormatted: `+${amountVal.toFixed(2)} $`,
    accountId: p.account_id || 'BFT-LIVE',
    accountType: p.account_type === 'self_funded' ? 'self_capital' : 'live_funded',
  };
}

export function mapP2PTransferToQuotexTransaction(
  record: P2PTransferRecord
): QuotexTransactionItem {
  const ts = record.createdAt ? new Date(record.createdAt).getTime() : Date.now();
  const dt = formatQuotexDateAndTime(ts);
  const isSent = record.direction === 'sent' || record.type === 'P2P Transfer Sent';
  const amountVal = Math.max(0, Number(record.amount || 0));
  const formattedAmt = amountVal.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const counterpartyId = isSent ? record.receiverNumericId : record.senderNumericId;
  const counterpartyLabel = isSent
    ? `Receiver ID: #${counterpartyId}`
    : `Sender ID: #${counterpartyId}`;

  return {
    id: record.id,
    orderNumber: String(record.id).replace(/^P2P-/i, 'P2P-').slice(0, 14),
    timestamp: ts,
    dateFormatted: dt.dateFormatted,
    timeFormatted: dt.timeFormatted,
    status: record.status === 'failed' ? 'Canceled' : 'Succeeded',
    rawStatus: record.status === 'failed' ? 'rejected' : 'completed',
    type: isSent ? 'P2P Transfer Sent' : 'P2P Deposit Received',
    paymentSystem: 'P2P Self-Capital',
    network: counterpartyLabel,
    purse: counterpartyLabel,
    amount: amountVal,
    signedAmountFormatted: isSent ? `-$${formattedAmt}` : `+$${formattedAmt}`,
    feeAmount: 0,
    feeFormatted: '$0.00 fee (0% P2P)',
    accountId: 'SELF-CAPITAL',
    counterpartyNumericId: counterpartyId,
    counterpartyLabel,
  };
}

export function buildMergedTransactionLedger(
  withdrawals: WithdrawalRequest[] = [],
  purchases: NormalizedPurchaseRecord[] = [],
  includeDemoHistory: boolean = true,
  p2pTransfers: P2PTransferRecord[] = []
): QuotexTransactionItem[] {
  const mappedUserWithdrawals = withdrawals.map(mapWithdrawalRequestToQuotexTransaction);
  const mappedUserPurchases = (purchases || []).map(mapPurchaseRecordToQuotexTransaction);
  const mappedP2PTransfers = (p2pTransfers || []).map(mapP2PTransferToQuotexTransaction);

  const rawUserLedger = [
    ...mappedP2PTransfers,
    ...mappedUserWithdrawals,
    ...mappedUserPurchases,
  ];

  // Strictly deduplicate by ID and semantic signature so no duplicate entries appear in the UI ledger
  const seenUserIds = new Set<string>();
  const seenSemantic = new Set<string>();
  const combinedUserLedger: QuotexTransactionItem[] = [];
  for (const item of rawUserLedger) {
    if (item && item.id) {
      if (seenUserIds.has(item.id)) continue;

      const timeWindow = Number.isFinite(item.timestamp) ? Math.floor(item.timestamp / 30000) : 0;
      const semKey = `${item.type}_${item.signedAmountFormatted}_${timeWindow}`;
      if (seenSemantic.has(semKey)) continue;

      seenUserIds.add(item.id);
      seenSemantic.add(semKey);
      combinedUserLedger.push(item);
    }
  }

  if (!includeDemoHistory) {
    return combinedUserLedger.sort((a, b) => b.timestamp - a.timestamp);
  }
  const existingIds = new Set(combinedUserLedger.map((w) => w.id));

  const combined = [
    ...combinedUserLedger,
    ...DEFAULT_QUOTEX_PAYMENT_HISTORY.filter((item) => !existingIds.has(item.id)),
  ];

  return combined.sort((a, b) => b.timestamp - a.timestamp);
}

export function paginateTransactions(
  items: QuotexTransactionItem[],
  page: number,
  pageSize: number = 5
): {
  currentPage: number;
  totalPages: number;
  pageItems: QuotexTransactionItem[];
  hasNext: boolean;
  hasPrev: boolean;
} {
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.max(1, Math.min(page, totalPages));
  const startIndex = (safePage - 1) * pageSize;
  const pageItems = items.slice(startIndex, startIndex + pageSize);

  return {
    currentPage: safePage,
    totalPages,
    pageItems,
    hasNext: safePage < totalPages,
    hasPrev: safePage > 1,
  };
}

export function calculateQuotexAccountSummary(account?: TradingAccount | null): {
  inTheAccount: number;
  fundedPrincipal: number;
  earnedNetProfit: number;
  availableForWithdrawal: number;
  isRealFunded: boolean;
  principalLocked: boolean;
  profitSplitPercent: number;
  commission: number;
  withdrawalFeePercent: number;
  minWithdrawalAmount: number;
  inTheAccountFormatted: string;
  availableForWithdrawalFormatted: string;
  commissionFormatted: string;
} {
  if (!account) {
    return {
      inTheAccount: 0,
      fundedPrincipal: 0,
      earnedNetProfit: 0,
      availableForWithdrawal: 0,
      isRealFunded: false,
      principalLocked: false,
      profitSplitPercent: 90,
      commission: 10,
      withdrawalFeePercent: 10,
      minWithdrawalAmount: 250,
      inTheAccountFormatted: '0.00 $',
      availableForWithdrawalFormatted: '0.00 $',
      commissionFormatted: '10% (Withdrawal Fee)',
    };
  }

  const isPersonal =
    account.tier === 'personal' ||
    account.accountCategory === 'personal_live' ||
    account.phase === 'personal_live';

  const isDemo =
    account.tier === 'demo' ||
    account.accountCategory === 'demo' ||
    account.phase === 'demo';

  const isRealFunded =
    !isPersonal &&
    !isDemo &&
    Boolean(
      account.account_tier === 'REAL_FUNDED' ||
        account.isRealFunded ||
        account.is_real_funded ||
        account.phase === 'funded' ||
        account.tier === 'instant'
    );

  const inTheAccount = Math.max(0, Number(account.currentBalance.toFixed(2)));
  const fundedPrincipal = Math.max(0, Number((account.initialBalance || account.size || 0).toFixed(2)));
  const earnedNetProfit = Math.max(0, Number((account.currentBalance - fundedPrincipal).toFixed(2)));
  const profitSplitPercent = isPersonal
    ? 100
    : isRealFunded
    ? Number(account.profit_split_percent ?? 90)
    : 0;
  const availableForWithdrawal = isPersonal
    ? inTheAccount
    : isRealFunded
    ? Number(((earnedNetProfit * profitSplitPercent) / 100).toFixed(2))
    : 0;

  return {
    inTheAccount,
    fundedPrincipal,
    earnedNetProfit,
    availableForWithdrawal,
    isRealFunded,
    principalLocked: isRealFunded,
    profitSplitPercent,
    commission: isPersonal ? 3 : 10,
    withdrawalFeePercent: isPersonal ? 3 : 10,
    minWithdrawalAmount: isPersonal ? 10 : 250,
    inTheAccountFormatted: `${inTheAccount.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} $`,
    availableForWithdrawalFormatted: `${availableForWithdrawal.toLocaleString('en-US', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })} $`,
    commissionFormatted: isPersonal ? '3% (Withdrawal Fee)' : '10% (Withdrawal Fee)',
  };
}

export function validateQuotexPurseAddress(
  purse: string,
  network: QuotexCryptoNetwork | string,
  paymentMethod: QuotexPaymentMethodOption | string
): { valid: boolean; reason?: string } {
  const trimmed = purse.trim();
  if (!trimmed || trimmed.length < 6) {
    return {
      valid: false,
      reason: 'Please enter a valid destination Purse / Wallet address.',
    };
  }

  if (paymentMethod === 'USDT') {
    if (network === 'TRON (TRC-20)' && !trimmed.startsWith('T') && !trimmed.startsWith('0x')) {
      return {
        valid: false,
        reason: 'Please enter a valid TRON (TRC-20) wallet address starting with "T" or EVM "0x" purse.',
      };
    }
  }

  return { valid: true };
}
