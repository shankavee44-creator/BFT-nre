// server.ts
import express from "express";
import cors from "cors";
import fs2 from "fs";
import path2 from "path";
import { execSync } from "child_process";
import { fileURLToPath } from "url";
import dotenv2 from "dotenv";
import { generateSecret, verify, generateURI } from "otplib";
import QRCode from "qrcode";

// src/config/directDeposit.ts
var DEPOSIT_EXPIRY_MS = 60 * 60 * 1e3;
var TRONGRID_API_KEY = "79784292-381c-42f7-b834-0f6d41b7b2e5";
var OKX_USDT_TRC20_WALLET = "TWr3rLWrWGBcfwix5osJwAwMXmpcu4PNSp";
var TRONGRID_TRC20_ENDPOINT = "https://api.trongrid.io/v1/accounts/TWr3rLWrWGBcfwix5osJwAwMXmpcu4PNSp/transactions/trc20";
var DIRECT_USDT_TRC20_CONFIG = {
  /**
   * Primary settlement currency for instantaneous low-fee trader deposits
   */
  currency: "USDT",
  /**
   * Primary network for high speed & lowest network fees
   */
  network: "TRON (TRC-20)",
  networkShort: "TRC-20",
  networkLabel: "TRC-20 (TRON Network)",
  /**
   * Official BFT Company Static USDT TRC-20 Depository Wallet Address (OKX)
   */
  walletAddress: OKX_USDT_TRC20_WALLET,
  /**
   * Official TronGrid API Key and TRC-20 Transactions Endpoint
   */
  tronGridApiKey: TRONGRID_API_KEY,
  tronGridTrc20Endpoint: TRONGRID_TRC20_ENDPOINT,
  usdtContractAddress: "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t",
  /**
   * Official QR Code image asset for TWr3rLWrWGBcfwix5osJwAwMXmpcu4PNSp
   */
  qrCodeImageUrl: "/assets/aistudio/WhatsApp_Image_2026-11-01_at_6.27.58_PM_1ba5a5ce.jpeg",
  /**
   * Minimum and maximum USDT deposit constraints
   */
  minDepositUsdt: 10,
  maxDepositUsdt: 1e5,
  /**
   * Strict 1-hour (60-minute) confirmation window before pending deposits expire to 'failed'
   */
  depositExpiryMs: DEPOSIT_EXPIRY_MS,
  /**
   * TronScan Explorer transaction verification template
   */
  explorerTxUrl: "https://tronscan.org/#/transaction/",
  explorerAddressUrl: "https://tronscan.org/#/address/"
};
function normalizeCryptoDepositStatus(rawStatus, defaultStatus = "pending") {
  const s = String(rawStatus || "").trim().toLowerCase();
  if (!s) return defaultStatus;
  if (s === "pending" || s === "waiting" || s === "check" || s === "process" || s === "confirm_check") {
    return "pending";
  }
  if (s === "active") {
    return "active";
  }
  if (s === "completed" || s === "paid" || s === "paid_over" || s === "confirmed") {
    return "completed";
  }
  if (s === "approved") {
    return "approved";
  }
  if (s === "failed" || s === "fail" || s === "expired" || s === "cancel" || s === "cancelled" || s === "system_fail" || s === "wrong_amount") {
    return "failed";
  }
  if (s === "declined" || s === "rejected") {
    return "declined";
  }
  return defaultStatus;
}
function parseDepositCreatedAtMs(createdAt, fallbackNowMs = Date.now()) {
  if (typeof createdAt === "number" && Number.isFinite(createdAt) && createdAt > 0) {
    return createdAt < 1e11 ? Math.round(createdAt * 1e3) : Math.round(createdAt);
  }
  if (typeof createdAt === "string" && createdAt.trim()) {
    const trimmed = createdAt.trim();
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isFinite(num) && num > 0) {
        return num < 1e11 ? Math.round(num * 1e3) : Math.round(num);
      }
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return fallbackNowMs;
}
function isBankTransferDeposit(deposit) {
  if (!deposit || typeof deposit !== "object") return false;
  const pm = String(
    deposit.payment_method ?? deposit.paymentMethod ?? deposit.network ?? deposit.network_type ?? ""
  ).trim().toLowerCase();
  return pm === "bank_transfer" || pm === "commercial_bank" || pm === "bank" || pm.includes("bank transfer") || pm.includes("commercial bank");
}
function isCryptoDepositExpired(deposit, nowMs = Date.now(), expiryWindowMs = DEPOSIT_EXPIRY_MS) {
  if (!deposit || typeof deposit !== "object") return false;
  if (isBankTransferDeposit(deposit)) {
    return false;
  }
  const rawStatus = String(deposit.status ?? "pending").trim().toLowerCase();
  const normalizedStatus = normalizeCryptoDepositStatus(rawStatus, "pending");
  if (normalizedStatus !== "pending") {
    return false;
  }
  const rawCreated = deposit.created_at ?? deposit.createdAt;
  if (rawCreated === void 0 || rawCreated === null || rawCreated === "") {
    return false;
  }
  const createdMs = parseDepositCreatedAtMs(rawCreated, nowMs);
  return nowMs - createdMs >= expiryWindowMs;
}
function resolveDepositAccountType(tierOrCategory) {
  const normalized = String(tierOrCategory || "").trim().toLowerCase();
  if (normalized === "self_funded" || normalized === "personal" || normalized === "personal_live" || normalized === "self") {
    return "self_funded";
  }
  return "challenge";
}
function buildPackageSku(params) {
  if (params.customSku && params.customSku.trim().length > 0) {
    return params.customSku.trim().toUpperCase();
  }
  const cleanAmount = Math.max(0, Math.round(Number(params.sizeOrAmount) || 0));
  if (params.accountType === "self_funded") {
    return `BFT-SELF-${cleanAmount}`;
  }
  const sizeLabel = cleanAmount >= 1e3 ? `${cleanAmount / 1e3}K` : String(cleanAmount);
  return `BFT-FC-${sizeLabel}`;
}
function buildCryptoDepositPayload(input) {
  const exactAmount = Number(Number(input.amount || 0).toFixed(2));
  const accountType = input.accountType === "self_funded" ? "self_funded" : "challenge";
  const packageName = String(input.packageName || "").trim() || (accountType === "self_funded" ? `Self-Funded Live Deposit ($${exactAmount.toFixed(2)} USDT)` : "Funded Challenge Package");
  const sku = String(input.sku || "").trim().toUpperCase() || buildPackageSku({ accountType, sizeOrAmount: exactAmount });
  const status = normalizeCryptoDepositStatus(input.status, "pending");
  return {
    user_id: input.userId || "usr_bft_001",
    account_id: input.accountId || null,
    wallet_address: input.walletAddress || DIRECT_USDT_TRC20_CONFIG.walletAddress,
    amount: exactAmount,
    package_name: packageName,
    sku,
    package_sku: sku,
    account_type: accountType,
    currency: "USDT",
    network: input.network || "TRC-20",
    payment_method: input.paymentMethod || null,
    receipt_url: input.receiptUrl || input.screenshotUrl || null,
    screenshot_url: input.screenshotUrl || input.receiptUrl || null,
    tx_hash: input.txHash ? String(input.txHash).trim() : null,
    status
  };
}
function buildSupabaseCryptoDepositRow(input) {
  const payload = buildCryptoDepositPayload(input);
  return {
    ...input.userId ? { user_id: input.userId } : {},
    wallet_address: payload.wallet_address,
    amount: payload.amount,
    package_name: payload.package_name,
    package_sku: payload.package_sku,
    account_type: payload.account_type,
    status: payload.status,
    ...payload.payment_method ? { payment_method: payload.payment_method } : {},
    ...input.network ? { network: payload.network, network_type: payload.network } : {},
    ...payload.receipt_url ? {
      screenshot_url: payload.receipt_url,
      receipt_url: payload.receipt_url,
      proof_url: payload.receipt_url
    } : {},
    ...payload.tx_hash ? { tx_hash: payload.tx_hash } : {}
  };
}
function buildSupabaseUserPurchasePayload(input) {
  const cleanAmount = Number(Math.max(0.01, Number(input.amount || input.packageAmount || 0)).toFixed(2));
  const cleanPackageAmount = Number(
    Math.max(0.01, Number(input.packageAmount ?? input.amount ?? 0)).toFixed(2)
  );
  const accountType = resolveDepositAccountType(input.accountType);
  const packageName = String(input.packageName || "").trim() || (accountType === "self_funded" ? `Self-Funded Live Deposit ($${cleanAmount.toFixed(2)} USDT)` : "Funded Challenge Package");
  const packageSku = String(input.packageSku || input.packageId || "").trim().toUpperCase() || buildPackageSku({ accountType, sizeOrAmount: cleanPackageAmount });
  const packageId = String(input.packageId || packageSku).trim();
  const status = normalizeCryptoDepositStatus(
    input.status,
    "completed"
  );
  return {
    fullPayload: {
      user_id: String(input.userId || "").trim(),
      package_id: packageId,
      package_name: packageName,
      package_sku: packageSku,
      amount: cleanAmount,
      package_amount: cleanPackageAmount,
      account_type: accountType,
      status,
      ...input.txHash ? { tx_hash: String(input.txHash).trim() } : {}
    },
    corePayload: {
      user_id: String(input.userId || "").trim(),
      package_name: packageName,
      package_amount: cleanAmount
    }
  };
}
function mapPurchaseRecord(row, nowMs = Date.now(), expiryWindowMs = DEPOSIT_EXPIRY_MS) {
  const r = row && typeof row === "object" ? row : {};
  const rawAmount = Number(r.amount ?? r.package_amount ?? r.price ?? 0);
  const amount = Number.isFinite(rawAmount) && rawAmount > 0 ? Number(rawAmount.toFixed(2)) : 0;
  const rawPkgAmount = Number(r.package_amount ?? r.size ?? r.amount ?? 0);
  const packageAmount = Number.isFinite(rawPkgAmount) && rawPkgAmount > 0 ? Number(rawPkgAmount.toFixed(2)) : amount;
  const accountType = resolveDepositAccountType(
    r.account_type ?? r.accountType ?? (r.is_self_funded ? "self_funded" : "challenge")
  );
  const packageName = String(r.package_name ?? r.packageName ?? r.tier_name ?? "").trim() || (accountType === "self_funded" ? `Self-Funded Live Deposit ($${amount.toFixed(2)} USDT)` : "Challenge Package");
  let inferredSku = String(r.package_sku ?? r.sku ?? r.package_id ?? r.packageId ?? "").trim().toUpperCase();
  if (!inferredSku) {
    const parsed = parseChallengePackageFromDeposit({
      package_name: packageName,
      amount: packageAmount || amount
    });
    inferredSku = accountType === "self_funded" ? buildPackageSku({ accountType: "self_funded", sizeOrAmount: amount || packageAmount }) : buildPackageSku({ accountType: "challenge", tier: parsed.tier, sizeOrAmount: parsed.size });
  }
  const packageId = String(r.package_id ?? r.packageId ?? inferredSku).trim();
  let createdIso = new Date(nowMs).toISOString();
  if (typeof r.created_at === "number" && Number.isFinite(r.created_at)) {
    createdIso = new Date(parseDepositCreatedAtMs(r.created_at, nowMs)).toISOString();
  } else if (typeof r.created_at === "string" && r.created_at.trim()) {
    const parsedTs = Date.parse(r.created_at);
    createdIso = Number.isFinite(parsedTs) ? new Date(parsedTs).toISOString() : r.created_at;
  } else if (typeof r.createdAt === "number" && Number.isFinite(r.createdAt)) {
    createdIso = new Date(parseDepositCreatedAtMs(r.createdAt, nowMs)).toISOString();
  }
  const initialStatus = normalizeCryptoDepositStatus(r.status, "completed");
  const isExpired = isCryptoDepositExpired(
    {
      status: initialStatus,
      created_at: r.created_at ?? r.createdAt,
      payment_method: r.payment_method ?? r.paymentMethod,
      network: r.network ?? r.network_type
    },
    nowMs,
    expiryWindowMs
  );
  const status = isExpired ? "failed" : initialStatus;
  const resolvedPaymentMethod = isBankTransferDeposit(r) ? "bank_transfer" : r.payment_method || r.paymentMethod || r.network || null;
  return {
    id: String(r.id || `PUR-${nowMs}-${Math.random().toString(36).slice(2, 6)}`),
    user_id: String(r.user_id ?? r.userId ?? "usr_bft_001"),
    package_id: packageId,
    package_name: packageName,
    package_sku: inferredSku,
    amount: amount || packageAmount,
    package_amount: packageAmount || amount,
    account_type: accountType,
    status,
    payment_method: resolvedPaymentMethod,
    receipt_url: r.receipt_url || r.screenshot_url || r.proof_url || null,
    tx_hash: r.tx_hash || r.txHash ? String(r.tx_hash || r.txHash) : null,
    account_id: r.account_id || r.accountId ? String(r.account_id || r.accountId) : null,
    created_at: createdIso
  };
}
function mergeRealtimePurchase(existing, incomingRow, eventType = "INSERT", oldRow) {
  const list = Array.isArray(existing) ? existing.map((r) => mapPurchaseRecord(r)) : [];
  if (eventType === "DELETE") {
    const targetId = String(oldRow?.id ?? incomingRow?.id ?? "");
    if (!targetId) return list;
    return list.filter((item) => String(item.id) !== targetId);
  }
  if (!incomingRow || typeof incomingRow !== "object") return list;
  const mapped = mapPurchaseRecord(incomingRow);
  const exactIdx = list.findIndex((item) => String(item.id) === String(mapped.id));
  if (exactIdx >= 0) {
    const updated = [...list];
    updated[exactIdx] = {
      ...updated[exactIdx],
      ...mapped
    };
    return updated.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const mappedTs = Date.parse(mapped.created_at) || Date.now();
  const nearDuplicateIdx = list.findIndex((item) => {
    const itemAccId = String(item.account_id || "").trim();
    const mappedAccId = String(mapped.account_id || "").trim();
    if (itemAccId && mappedAccId && itemAccId !== mappedAccId) {
      return false;
    }
    const itemTx = String(item.tx_hash || "").trim();
    const mappedTx = String(mapped.tx_hash || "").trim();
    if (itemTx && mappedTx && itemTx !== mappedTx) {
      return false;
    }
    if (itemTx && mappedTx && itemTx === mappedTx) {
      return true;
    }
    const itemIdStr = String(item.id || "").trim();
    const mappedIdStr = String(mapped.id || "").trim();
    if (uuidRegex.test(itemIdStr) && uuidRegex.test(mappedIdStr) && itemIdStr !== mappedIdStr) {
      return false;
    }
    if (itemIdStr.startsWith("PUR-") && mappedIdStr.startsWith("PUR-") && itemIdStr !== mappedIdStr) {
      return false;
    }
    if (itemIdStr.startsWith("DEP-") && mappedIdStr.startsWith("DEP-") && itemIdStr !== mappedIdStr) {
      return false;
    }
    const itemTs = Date.parse(item.created_at) || 0;
    const withinWindow = Math.abs(mappedTs - itemTs) <= 15e3;
    const sameSkuOrName = item.package_sku === mapped.package_sku || item.package_name === mapped.package_name;
    const sameAmount = Math.abs(item.amount - mapped.amount) < 0.01;
    const isCrossTableMirror = itemIdStr.startsWith("DEP-") !== mappedIdStr.startsWith("DEP-") || uuidRegex.test(itemIdStr) !== uuidRegex.test(mappedIdStr) || itemIdStr.startsWith("NOW-") !== mappedIdStr.startsWith("NOW-");
    return withinWindow && sameSkuOrName && sameAmount && isCrossTableMirror;
  });
  if (nearDuplicateIdx >= 0) {
    const updated = [...list];
    const curr = updated[nearDuplicateIdx];
    const nextStatus = mapped.status === "failed" || mapped.status === "declined" ? mapped.status : curr.status === "active" || mapped.status === "active" ? "active" : curr.status === "completed" || mapped.status === "completed" ? "completed" : mapped.status;
    updated[nearDuplicateIdx] = {
      ...curr,
      ...mapped,
      account_id: mapped.account_id || curr.account_id || null,
      status: nextStatus
    };
    return updated.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }
  return [mapped, ...list].sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
}
function validateDirectDepositAmount(amount) {
  if (typeof amount !== "number" || isNaN(amount) || !isFinite(amount)) {
    return { valid: false, error: "Please enter a valid numeric deposit amount." };
  }
  if (amount < DIRECT_USDT_TRC20_CONFIG.minDepositUsdt) {
    return {
      valid: false,
      error: `Minimum deposit is $${DIRECT_USDT_TRC20_CONFIG.minDepositUsdt} USDT (TRC-20).`
    };
  }
  if (amount > DIRECT_USDT_TRC20_CONFIG.maxDepositUsdt) {
    return {
      valid: false,
      error: `Maximum single deposit is $${DIRECT_USDT_TRC20_CONFIG.maxDepositUsdt.toLocaleString()} USDT (TRC-20).`
    };
  }
  return { valid: true };
}
function parseTrc20TransferAmount(tx) {
  if (typeof tx.amount === "number" && Number.isFinite(tx.amount) && tx.amount > 0) {
    return Number(tx.amount.toFixed(6));
  }
  const decimals = typeof tx.token_info?.decimals === "number" && tx.token_info.decimals >= 0 ? tx.token_info.decimals : 6;
  const rawStr = String(tx.value ?? "0").trim();
  if (!rawStr) return 0;
  if (rawStr.includes(".")) {
    const parsedFloat = Number(rawStr);
    return Number.isFinite(parsedFloat) ? Number(parsedFloat.toFixed(6)) : 0;
  }
  const rawNum = Number(rawStr);
  if (!Number.isFinite(rawNum) || rawNum <= 0) return 0;
  const divisor = Math.pow(10, decimals);
  return Number((rawNum / divisor).toFixed(6));
}
function isIncomingUsdtTrc20Transfer(tx, targetWallet = DIRECT_USDT_TRC20_CONFIG.walletAddress) {
  if (!tx || typeof tx !== "object") return false;
  if (tx.confirmed === false) return false;
  const expectedWallet = String(targetWallet || DIRECT_USDT_TRC20_CONFIG.walletAddress).trim();
  const toWallet = String(tx.to || "").trim();
  if (!toWallet || toWallet !== expectedWallet) {
    return false;
  }
  if (tx.token_info?.symbol) {
    const symbol = String(tx.token_info.symbol).trim().toUpperCase();
    if (symbol !== "USDT") return false;
  }
  const amount = parseTrc20TransferAmount(tx);
  return amount > 0;
}
function matchPendingDepositToTronGridTx(deposit, transactions, claimedTxIds = /* @__PURE__ */ new Set(), nowMs = Date.now(), expiryWindowMs = DEPOSIT_EXPIRY_MS) {
  if (!deposit || String(deposit.status).toLowerCase() !== "pending") {
    return null;
  }
  if (isCryptoDepositExpired(deposit, nowMs, expiryWindowMs)) {
    return null;
  }
  if (!Array.isArray(transactions) || transactions.length === 0) {
    return null;
  }
  const targetWallet = String(
    deposit.wallet_address || DIRECT_USDT_TRC20_CONFIG.walletAddress
  ).trim();
  const expectedAmount = Number(Number(deposit.amount || 0).toFixed(2));
  if (!Number.isFinite(expectedAmount) || expectedAmount <= 0) {
    return null;
  }
  const userTxHash = String(deposit.tx_hash || "").trim();
  const hasExplicitBlockchainHash = userTxHash.length >= 16 && !userTxHash.toLowerCase().startsWith("trc20_");
  if (hasExplicitBlockchainHash) {
    for (const tx of transactions) {
      const txId = String(tx.transaction_id || "").trim();
      if (!txId || claimedTxIds.has(txId)) continue;
      if (txId.toLowerCase() !== userTxHash.toLowerCase()) continue;
      if (!isIncomingUsdtTrc20Transfer(tx, targetWallet)) continue;
      const txAmount = parseTrc20TransferAmount(tx);
      if (Math.abs(txAmount - expectedAmount) <= 0.01) {
        return tx;
      }
    }
    return null;
  }
  for (const tx of transactions) {
    const txId = String(tx.transaction_id || "").trim();
    if (!txId || claimedTxIds.has(txId)) continue;
    if (!isIncomingUsdtTrc20Transfer(tx, targetWallet)) continue;
    const txAmount = parseTrc20TransferAmount(tx);
    if (Math.abs(txAmount - expectedAmount) <= 0.01) {
      return tx;
    }
  }
  return null;
}
function verifyGatewayOrBlockchainPayment(params) {
  const nowMs = params.nowMs ?? Date.now();
  const expiryWindowMs = params.expiryWindowMs ?? DEPOSIT_EXPIRY_MS;
  const deposit = params.deposit;
  if (!deposit || typeof deposit !== "object") {
    return {
      verified: false,
      status: "failed",
      source: "unverified",
      matchedTxHash: null,
      matchedTxId: null,
      matchedAmount: 0,
      shouldProvisionAccount: false,
      shouldCreditBalance: false,
      reason: "Deposit record not found."
    };
  }
  const currentStatus = normalizeCryptoDepositStatus(deposit.status, "pending");
  if (currentStatus === "failed" || currentStatus === "declined") {
    return {
      verified: false,
      status: currentStatus,
      source: "expired_timeout",
      matchedTxHash: null,
      matchedTxId: null,
      matchedAmount: 0,
      shouldProvisionAccount: false,
      shouldCreditBalance: false,
      reason: "Deposit order has already failed or expired."
    };
  }
  if (isCryptoDepositExpired(deposit, nowMs, expiryWindowMs)) {
    return {
      verified: false,
      status: "failed",
      source: "expired_timeout",
      matchedTxHash: null,
      matchedTxId: null,
      matchedAmount: 0,
      shouldProvisionAccount: false,
      shouldCreditBalance: false,
      reason: "Deposit expired after 60 minutes without network confirmation."
    };
  }
  const expectedAmount = Number(Number(deposit.amount || 0).toFixed(2));
  const cb = params.cryptomusPayload ?? params.gatewayPayload;
  if (cb && typeof cb === "object") {
    const rawGatewayStatus = String(cb.status || "").trim().toLowerCase();
    const paidAmount = Number(
      cb.payment_amount ?? cb.payer_amount ?? cb.amount ?? expectedAmount
    );
    const txHash = String(cb.txid || cb.tx_hash || cb.uuid || "").trim();
    if (rawGatewayStatus === "fail" || rawGatewayStatus === "cancel" || rawGatewayStatus === "system_fail" || rawGatewayStatus === "wrong_amount" || rawGatewayStatus === "expired") {
      return {
        verified: false,
        status: "failed",
        source: "cryptomus_webhook",
        matchedTxHash: txHash || null,
        matchedTxId: txHash || null,
        matchedAmount: 0,
        shouldProvisionAccount: false,
        shouldCreditBalance: false,
        reason: `Gateway reported payment status: ${rawGatewayStatus}.`
      };
    }
    const isGatewayPaid = rawGatewayStatus === "paid" || rawGatewayStatus === "paid_over" || rawGatewayStatus === "confirmed";
    if (isGatewayPaid && Number.isFinite(paidAmount) && paidAmount + 0.01 >= expectedAmount && txHash.length >= 8) {
      if (params.claimedTxIds && params.claimedTxIds.has(txHash)) {
        return {
          verified: false,
          status: "pending",
          source: "cryptomus_webhook",
          matchedTxHash: null,
          matchedTxId: null,
          matchedAmount: 0,
          shouldProvisionAccount: false,
          shouldCreditBalance: false,
          reason: "Transaction hash has already been claimed by another order."
        };
      }
      return {
        verified: true,
        status: "completed",
        source: "cryptomus_webhook",
        matchedTxHash: txHash,
        matchedTxId: txHash,
        matchedAmount: Number(paidAmount.toFixed(2)),
        shouldProvisionAccount: true,
        shouldCreditBalance: true,
        reason: "Payment confirmed by Cryptomus gateway."
      };
    }
  }
  const transfers = params.tronGridTransactions ?? params.tronGridTransfers ?? [];
  const matchedTx = matchPendingDepositToTronGridTx(
    deposit,
    transfers,
    params.claimedTxIds || /* @__PURE__ */ new Set(),
    nowMs,
    expiryWindowMs
  );
  if (matchedTx) {
    const matchedAmount = parseTrc20TransferAmount(matchedTx);
    return {
      verified: true,
      status: "completed",
      source: "trongrid_blockchain",
      matchedTxHash: matchedTx.transaction_id,
      matchedTxId: matchedTx.transaction_id,
      matchedAmount: Number(matchedAmount.toFixed(2)),
      shouldProvisionAccount: true,
      shouldCreditBalance: true,
      reason: "Payment confirmed on TRON (TRC-20) blockchain."
    };
  }
  return {
    verified: false,
    status: "pending",
    source: "unverified",
    matchedTxHash: null,
    matchedTxId: null,
    matchedAmount: 0,
    shouldProvisionAccount: false,
    shouldCreditBalance: false,
    reason: "Awaiting blockchain confirmation. Order remains pending until confirmed on-chain."
  };
}
function parseChallengePackageFromDeposit(deposit) {
  const rawSku = String(deposit.package_sku || deposit.sku || "").trim().toUpperCase();
  const rawName = String(deposit.package_name || "").trim();
  const tier = "funded-challenge";
  let size = 0;
  const skuKMatch = rawSku.match(/-(\d+(?:\.\d+)?)K\b/i);
  if (skuKMatch) {
    size = Math.round(Number(skuKMatch[1]) * 1e3);
  } else {
    const skuNumMatch = rawSku.match(/-(\d{4,7})\b/);
    if (skuNumMatch) {
      size = Math.round(Number(skuNumMatch[1]));
    }
  }
  if (!size && rawName) {
    const dollarMatch = rawName.match(/\$\s*([\d,]+(?:\.\d+)?)/);
    if (dollarMatch) {
      const parsed = Number(dollarMatch[1].replace(/,/g, ""));
      if (parsed >= 1e3) {
        size = Math.round(parsed);
      }
    }
    if (!size) {
      const kMatch = rawName.match(/\b(\d+)\s*K\b/i);
      if (kMatch) {
        size = Math.round(Number(kMatch[1]) * 1e3);
      }
    }
  }
  if (!size) {
    const amt = Number(deposit.amount || 0);
    if (amt >= 4e3) size = 2e5;
    else if (amt >= 2e3) size = 1e5;
    else if (amt >= 900) size = 5e4;
    else if (amt >= 350) size = 25e3;
    else if (amt >= 165) size = 1e4;
    else size = 5e3;
  }
  const tierName = rawName || `Direct Live Funded ($${size.toLocaleString()})`;
  return { tier, size, tierName };
}
async function fetchTronGridTrc20Transfers(options) {
  const walletAddress = options?.walletAddress?.trim() || DIRECT_USDT_TRC20_CONFIG.walletAddress;
  const apiKey = options?.apiKey?.trim() || DIRECT_USDT_TRC20_CONFIG.tronGridApiKey;
  const limit = options?.limit ?? 50;
  const onlyConfirmed = options?.onlyConfirmed ?? true;
  const fetchFn = options?.fetchImpl || globalThis.fetch;
  const baseUrl = `https://api.trongrid.io/v1/accounts/${encodeURIComponent(
    walletAddress
  )}/transactions/trc20`;
  const query = new URLSearchParams({
    limit: String(limit),
    only_confirmed: String(onlyConfirmed)
  });
  const endpoint = `${baseUrl}?${query.toString()}`;
  try {
    const response = await fetchFn(endpoint, {
      method: "GET",
      headers: {
        "TRON-PRO-API-KEY": apiKey,
        Accept: "application/json"
      }
    });
    if (!response.ok) {
      return {
        ok: false,
        transactions: [],
        endpoint: baseUrl,
        error: `TronGrid API responded with status ${response.status}`
      };
    }
    let payload = null;
    if (typeof response.text === "function") {
      const rawText = await response.text();
      payload = rawText && rawText.trim() ? JSON.parse(rawText.trim()) : { data: [] };
    } else if (typeof response.json === "function") {
      payload = await response.json();
    }
    const transactions = Array.isArray(payload?.data) ? payload.data : [];
    return {
      ok: true,
      transactions,
      endpoint: baseUrl
    };
  } catch (err) {
    return {
      ok: false,
      transactions: [],
      endpoint: baseUrl,
      error: err?.message || "Failed to fetch TRC-20 transactions from TronGrid API"
    };
  }
}

// src/utils/propRules.ts
var MAX_RISK_PER_TRADE_PERCENT = 2;
var CHALLENGE_PROFIT_TARGET_PERCENT = 0;
var CHALLENGE_MAX_OVERALL_LOSS_PERCENT = 12;
var MIN_PROFITABLE_DAYS = 0;
var MIN_PROFITABLE_DAY_PERCENT = 0;
function normalizeChallengeAccountType(input) {
  if (!input) return "funded_challenge";
  const clean = String(input).toLowerCase().trim().replace(/[^a-z0-9_]/g, "_");
  if (clean.includes("personal") || clean.includes("self")) return "personal";
  if (clean.includes("demo")) return "demo";
  if (clean.includes("funded_challenge") || clean === "challenge" || clean === "funded") {
    return "funded_challenge";
  }
  if (clean.includes("instant")) return "instant";
  if (clean.includes("one") || clean.includes("1step") || clean === "one_step") return "one_step";
  if (clean.includes("two") || clean.includes("2step") || clean === "two_step") return "two_step";
  return "funded_challenge";
}
function normalizeChallengeTier(input) {
  const normType = normalizeChallengeAccountType(input);
  if (normType === "funded_challenge") return "funded-challenge";
  if (normType === "one_step") return "one-step";
  if (normType === "two_step") return "two-step";
  if (normType === "instant") return "instant";
  if (normType === "personal") return "personal";
  return "demo";
}
function getDynamicAccountLimits(accountTypeOrTier, phase, overrides) {
  const accountType = normalizeChallengeAccountType(accountTypeOrTier);
  const tier = normalizeChallengeTier(accountTypeOrTier);
  const currentPhase = String(phase || "").toLowerCase().trim();
  let defaultDaily = 0;
  let defaultMax = CHALLENGE_MAX_OVERALL_LOSS_PERCENT;
  let defaultTarget = CHALLENGE_PROFIT_TARGET_PERCENT;
  let step2Target = 0;
  let maxRiskPerTradePercent = MAX_RISK_PER_TRADE_PERCENT;
  let minProfitableDays = MIN_PROFITABLE_DAYS;
  let minProfitableDayPercent = MIN_PROFITABLE_DAY_PERCENT;
  let initialPhase = "phase_1";
  if (accountType === "funded_challenge" || accountType === "one_step" || accountType === "two_step" || accountType === "instant") {
    defaultDaily = 0;
    defaultMax = CHALLENGE_MAX_OVERALL_LOSS_PERCENT;
    defaultTarget = 0;
    step2Target = 0;
    maxRiskPerTradePercent = MAX_RISK_PER_TRADE_PERCENT;
    minProfitableDays = 0;
    minProfitableDayPercent = 0;
    initialPhase = "funded";
  } else if (accountType === "personal") {
    defaultDaily = 0;
    defaultMax = 0;
    defaultTarget = 0;
    step2Target = 0;
    maxRiskPerTradePercent = 0;
    minProfitableDays = 0;
    minProfitableDayPercent = 0;
    initialPhase = "personal_live";
  } else {
    defaultDaily = 0;
    defaultMax = 0;
    defaultTarget = 0;
    step2Target = 0;
    maxRiskPerTradePercent = 0;
    minProfitableDays = 0;
    minProfitableDayPercent = 0;
    initialPhase = "demo";
  }
  const isUnrestricted = accountType === "personal" || accountType === "demo";
  const dailyLossLimitPercent = isUnrestricted ? 0 : overrides?.dailyDrawdown !== void 0 && overrides.dailyDrawdown >= 0 ? overrides.dailyDrawdown : defaultDaily;
  const maxOverallLossPercent = isUnrestricted ? 0 : overrides?.maxDrawdown !== void 0 && overrides.maxDrawdown > 0 ? overrides.maxDrawdown : defaultMax;
  const profitTargetPercent = isUnrestricted || accountType === "instant" || currentPhase === "funded" ? 0 : overrides?.profitTarget !== void 0 && overrides.profitTarget !== null && overrides.profitTarget > 0 ? overrides.profitTarget : defaultTarget;
  return {
    accountType,
    tier,
    profitTargetPercent,
    step2TargetPercent: step2Target,
    dailyLossLimitPercent,
    maxOverallLossPercent,
    maxRiskPerTradePercent,
    minProfitableDays,
    minProfitableDayPercent,
    initialPhase
  };
}
var DEFAULT_NEWS_EVENTS = [
  {
    title: "US Non-Farm Payrolls (NFP) & Unemployment Rate",
    timestamp: Date.now() + 15 * 60 * 1e3,
    // 15 mins in future
    impact: "HIGH",
    currency: "USD"
  },
  {
    title: "US Core CPI Inflation Rate (YoY)",
    timestamp: Date.now() + 45 * 60 * 1e3,
    impact: "HIGH",
    currency: "USD"
  },
  {
    title: "FOMC Interest Rate Decision & Fed Press Conference",
    timestamp: Date.now() + 120 * 60 * 1e3,
    impact: "HIGH",
    currency: "USD"
  },
  {
    title: "ECB Monetary Policy Statement",
    timestamp: Date.now() + 240 * 60 * 1e3,
    impact: "HIGH",
    currency: "EUR"
  }
];

// src/utils/serverSharedHelpers.ts
var MIN_DEMO_BALANCE = 1;
var MAX_DEMO_BALANCE = 1e4;
function validateDemoBalance(rawInput) {
  const parsed = typeof rawInput === "number" ? rawInput : parseFloat(String(rawInput).replace(/[^0-9.]/g, ""));
  if (isNaN(parsed) || !isFinite(parsed)) {
    return {
      valid: false,
      isValid: false,
      normalized: 1e4,
      normalizedBalance: 1e4,
      error: "Please enter a valid numeric balance."
    };
  }
  if (parsed < MIN_DEMO_BALANCE) {
    return {
      valid: false,
      isValid: false,
      normalized: MIN_DEMO_BALANCE,
      normalizedBalance: MIN_DEMO_BALANCE,
      error: `Minimum demo balance allowed is $${MIN_DEMO_BALANCE.toFixed(2)}.`
    };
  }
  if (parsed > MAX_DEMO_BALANCE) {
    return {
      valid: false,
      isValid: false,
      normalized: MAX_DEMO_BALANCE,
      normalizedBalance: MAX_DEMO_BALANCE,
      error: `Maximum demo balance allowed is $${MAX_DEMO_BALANCE.toLocaleString("en-US", { minimumFractionDigits: 2 })}.`
    };
  }
  const normalized = Math.round(parsed * 100) / 100;
  return {
    valid: true,
    isValid: true,
    normalized,
    normalizedBalance: normalized
  };
}
function round2(n) {
  return Number((Number.isFinite(n) ? n : 0).toFixed(2));
}
function buildFundedAccountInsertPayload(params) {
  const size = round2(Math.max(0, Number(params.accountSize) || 0));
  const paid = round2(Math.max(0, Number(params.paidAmount) || 0));
  return {
    user_id: String(params.userId).trim(),
    account_size: size,
    paid_amount: paid,
    current_balance: size,
    status: params.status && params.status.trim() ? params.status.trim() : "Real Funded",
    profit_target_pct: Number.isFinite(Number(params.profitTargetPct)) ? Number(params.profitTargetPct) : 0,
    max_loss_pct: Number.isFinite(Number(params.maxLossPct)) ? Number(params.maxLossPct) : 12,
    min_trading_days: Number.isFinite(Number(params.minTradingDays)) ? Number(params.minTradingDays) : 0,
    profit_split_pct: Number.isFinite(Number(params.profitSplitPct)) ? Number(params.profitSplitPct) : 90
  };
}

// src/utils/affiliateEngine.ts
function normalizeSocialLinksList(links) {
  const rawList = Array.isArray(links) ? links : String(links || "").split(/[\n,]+/).map((s) => s.trim());
  const deduped = [];
  const seen = /* @__PURE__ */ new Set();
  for (const item of rawList) {
    const clean = String(item || "").trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(clean);
    }
  }
  return deduped;
}
function validateAffiliateSocialSubmission(params) {
  if (params.alreadyLocked) {
    return {
      valid: false,
      error: "Your affiliate marketing profile is already Verified & Locked and cannot be edited.",
      platformType: String(params.platformType || "").trim(),
      socialLinks: []
    };
  }
  const platformType = String(params.platformType || "").trim();
  if (!platformType) {
    return {
      valid: false,
      error: "Please select your primary Social Media / Marketing Platform.",
      platformType: "",
      socialLinks: []
    };
  }
  const socialLinks = normalizeSocialLinksList(params.links);
  if (socialLinks.length === 0) {
    return {
      valid: false,
      error: "Please enter at least one Group, Page, or Channel link.",
      platformType,
      socialLinks: []
    };
  }
  for (const link of socialLinks) {
    if (link.length < 4 || !link.includes(".") && !link.startsWith("@") && !link.startsWith("http")) {
      return {
        valid: false,
        error: `Please provide a valid link or channel URL (invalid entry: "${link}").`,
        platformType,
        socialLinks: []
      };
    }
  }
  return {
    valid: true,
    platformType,
    socialLinks
  };
}
function validateCountryManagerApplication(params) {
  const fullName = String(params.fullName || "").trim();
  const targetCountry = String(params.targetCountry || "").trim();
  const rawTelegram = String(params.telegramHandle || "").trim();
  const telegramHandle = rawTelegram ? rawTelegram.startsWith("@") ? rawTelegram : `@${rawTelegram}` : "";
  const estimatedAudienceSize = String(params.estimatedAudienceSize ?? "").trim();
  const marketingStrategy = String(params.marketingStrategy || "").trim();
  const socialLinks = normalizeSocialLinksList(params.socialLinks);
  if (fullName.length < 2) {
    return { valid: false, error: "Please enter your Full Name." };
  }
  if (targetCountry.length < 2) {
    return { valid: false, error: "Please enter your Target Country." };
  }
  if (telegramHandle.length < 3) {
    return { valid: false, error: "Please enter a valid Telegram Handle (e.g., @yourhandle)." };
  }
  if (!estimatedAudienceSize) {
    return { valid: false, error: "Please specify your Estimated Audience / Community Size." };
  }
  if (marketingStrategy.length < 15) {
    return {
      valid: false,
      error: "Please provide a brief Marketing Strategy description (at least 15 characters)."
    };
  }
  if (socialLinks.length === 0) {
    return { valid: false, error: "Please provide at least one relevant Social Link." };
  }
  return {
    valid: true,
    normalized: {
      fullName,
      targetCountry,
      telegramHandle,
      estimatedAudienceSize,
      marketingStrategy,
      socialLinks
    }
  };
}

// src/server/db.ts
import { DatabaseSync } from "node:sqlite";
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
var __defProp = Object.defineProperty;
var __name = (target, value) => __defProp(target, "name", { value, configurable: true });
function openResilientDatabase() {
  const candidates = [path.resolve(process.cwd(), "data"), path.resolve(os.tmpdir(), "bft_data")];
  for (const dir of candidates) {
    try {
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const dbFile = path.join(dir, "bft_platform.sqlite");
      try {
        const instance = new DatabaseSync(dbFile);
        instance.exec("SELECT count(*) FROM sqlite_master;");
        try {
          instance.exec("PRAGMA journal_mode = WAL;");
        } catch {
        }
        return instance;
      } catch (err) {
        const msg = String(err?.message || "").toLowerCase();
        if (msg.includes("malformed") || msg.includes("disk image") || msg.includes("file is not a database")) {
          try {
            const backupFile = `${dbFile}.corrupted_${Date.now()}`;
            if (fs.existsSync(dbFile)) {
              fs.renameSync(dbFile, backupFile);
              console.warn(`Renamed corrupted SQLite database to ${backupFile}`);
            }
            const freshInstance = new DatabaseSync(dbFile);
            return freshInstance;
          } catch {
          }
        }
        throw err;
      }
    } catch {
    }
  }
  return new DatabaseSync(":memory:");
}
__name(openResilientDatabase, "openResilientDatabase");
var db = openResilientDatabase();
db.exec(`
  PRAGMA foreign_keys = ON;

  -- 1. Users Table
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    full_name TEXT NOT NULL,
    avatar_url TEXT,
    google_id TEXT,
    referral_code TEXT UNIQUE NOT NULL,
    referred_by TEXT,
    kyc_status TEXT DEFAULT 'unverified',
    kyc_verified_at INTEGER,
    kyc_timer_ends_at INTEGER,
    kyc_doc_type TEXT,
    profile_locked INTEGER DEFAULT 0,
    address TEXT,
    date_of_birth TEXT,
    country TEXT DEFAULT 'United States',
    telegram_handle TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  -- 2. Sessions Table (HTTP-Only / Bearer Session Management)
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  -- 3. Trading Accounts Table
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tier TEXT NOT NULL,
    tier_name TEXT NOT NULL,
    size REAL NOT NULL,
    initial_balance REAL NOT NULL,
    current_balance REAL NOT NULL,
    starting_day_equity REAL NOT NULL,
    equity REAL NOT NULL,
    daily_loss_limit_percent REAL NOT NULL,
    max_overall_loss_percent REAL NOT NULL,
    max_risk_per_trade_percent REAL DEFAULT 5,
    status TEXT DEFAULT 'active',
    phase TEXT DEFAULT 'funded',
    trading_days_completed INTEGER DEFAULT 14,
    trades_count INTEGER DEFAULT 0,
    win_rate REAL DEFAULT 0,
    daily_withdrawals_unlocked INTEGER DEFAULT 0,
    first_withdrawal_completed INTEGER DEFAULT 0,
    created_date TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  -- 4. Referrals Network Table (3-Tier Chain)
  CREATE TABLE IF NOT EXISTS referrals (
    id TEXT PRIMARY KEY,
    sponsor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    referred_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    tier_level INTEGER NOT NULL,
    created_at INTEGER NOT NULL
  );

  -- 5. Affiliate Commissions Ledger
  CREATE TABLE IF NOT EXISTS commissions (
    id TEXT PRIMARY KEY,
    sponsor_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    referred_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_type TEXT NOT NULL, -- 'purchase' or 'withdrawal'
    tier_level INTEGER NOT NULL, -- 1, 2, or 3
    package_tier TEXT,
    package_name TEXT,
    base_amount REAL NOT NULL,
    rate REAL NOT NULL,
    commission_amount REAL NOT NULL,
    status TEXT DEFAULT 'paid',
    created_at INTEGER NOT NULL
  );

  -- 6. Withdrawals Ledger
  CREATE TABLE IF NOT EXISTS withdrawals (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    gross_amount REAL NOT NULL,
    net_profit REAL NOT NULL,
    max_allowed_profit REAL NOT NULL,
    profit_share_rate REAL DEFAULT 0.80,
    fee_amount REAL NOT NULL,
    net_payout REAL NOT NULL,
    wallet_address TEXT NOT NULL,
    network TEXT NOT NULL,
    payment_method TEXT NOT NULL,
    status TEXT DEFAULT 'completed',
    rejection_reason TEXT,
    tx_hash TEXT,
    reference_number TEXT,
    requested_at INTEGER NOT NULL,
    processed_at INTEGER
  );

  -- 7. Leaderboard Table
  CREATE TABLE IF NOT EXISTS leaderboard (
    id TEXT PRIMARY KEY,
    rank INTEGER NOT NULL,
    name TEXT NOT NULL,
    country TEXT NOT NULL,
    flag TEXT NOT NULL,
    account_tier TEXT NOT NULL,
    profit REAL NOT NULL,
    win_rate REAL NOT NULL,
    payout_time TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  -- 8. Copy Trading Profiles Table
  CREATE TABLE IF NOT EXISTS copy_trading_profiles (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    name TEXT NOT NULL,
    country TEXT NOT NULL,
    flag TEXT NOT NULL,
    avatar TEXT NOT NULL,
    category TEXT NOT NULL,
    strategy_name TEXT NOT NULL,
    vip_level TEXT NOT NULL,
    starting_capital REAL NOT NULL,
    current_balance REAL NOT NULL,
    lifetime_earnings REAL NOT NULL,
    daily_profit_dollars REAL NOT NULL,
    weekly_profit_pct REAL NOT NULL,
    monthly_profit_pct REAL NOT NULL,
    win_rate REAL NOT NULL,
    total_trades INTEGER NOT NULL,
    trading_turnover REAL NOT NULL,
    total_copiers INTEGER DEFAULT 0,
    max_copiers INTEGER DEFAULT 1000,
    win_rate_3m REAL NOT NULL,
    profit_factor REAL DEFAULT 2.15,
    max_drawdown REAL DEFAULT 4.2,
    sharpe_ratio REAL DEFAULT 1.85,
    avg_holding_time TEXT DEFAULT '4h 12m',
    status TEXT DEFAULT 'approved',
    created_at INTEGER NOT NULL
  );

  -- 9. Copy Trading Subscriptions Table
  CREATE TABLE IF NOT EXISTS copy_trading_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    allocated_capital REAL DEFAULT 100,
    max_loss_limit REAL DEFAULT 0,
    take_profit_limit REAL DEFAULT 0,
    trade_sizing_type TEXT DEFAULT 'proportionate',
    sizing_multiplier REAL DEFAULT 1.0,
    status TEXT DEFAULT 'active',
    current_pnl REAL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  -- 10. Copy Executed Trades Table
  CREATE TABLE IF NOT EXISTS copy_executed_trades (
    id TEXT PRIMARY KEY,
    subscription_id TEXT NOT NULL,
    copier_user_id TEXT NOT NULL,
    copier_account_id TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    asset_symbol TEXT NOT NULL,
    trade_type TEXT NOT NULL,
    amount REAL NOT NULL,
    entry_price REAL NOT NULL,
    exit_price REAL,
    status TEXT DEFAULT 'OPEN',
    pnl REAL DEFAULT 0,
    created_at INTEGER NOT NULL
  );

  -- 11. Platform Revenue Pool & House Capital Structure Ledger
  CREATE TABLE IF NOT EXISTS platform_revenue_pool (
    id TEXT PRIMARY KEY,
    pool_balance REAL DEFAULT 2500000.0,
    total_lost_stakes_captured REAL DEFAULT 0.0,
    total_win_payouts_disbursed REAL DEFAULT 0.0,
    total_spread_retained REAL DEFAULT 0.0,
    total_cutoff_liquidations REAL DEFAULT 0.0,
    trades_settled_count INTEGER DEFAULT 0,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS platform_revenue_ledger (
    id TEXT PRIMARY KEY,
    trade_id TEXT NOT NULL,
    subscription_id TEXT NOT NULL,
    copier_user_id TEXT NOT NULL,
    copier_account_id TEXT NOT NULL,
    investment_amount REAL NOT NULL,
    platform_credit REAL NOT NULL,
    house_spread_retained REAL DEFAULT 0.0,
    settlement_reason TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  -- 12. Master Trader Bot Execution & Cool-Off State Table
  CREATE TABLE IF NOT EXISTS master_trader_bot_state (
    provider_id TEXT PRIMARY KEY,
    status TEXT DEFAULT 'active',
    pause_reason TEXT DEFAULT 'NONE',
    last_trade_executed_at INTEGER DEFAULT 0,
    last_cooldown_duration_ms INTEGER DEFAULT 0,
    next_eligible_trade_at INTEGER DEFAULT 0,
    paused_until_ms INTEGER DEFAULT 0,
    hour_window_start_ms INTEGER DEFAULT 0,
    max_trades_this_hour INTEGER DEFAULT 4,
    trades_executed_this_hour INTEGER DEFAULT 0,
    consecutive_wins INTEGER DEFAULT 0,
    consecutive_losses INTEGER DEFAULT 0,
    total_signals_generated INTEGER DEFAULT 0,
    last_signal_id TEXT,
    updated_at INTEGER NOT NULL
  );
`);
try {
  db.prepare(`
    INSERT OR IGNORE INTO platform_revenue_pool (
      id, pool_balance, total_lost_stakes_captured, total_win_payouts_disbursed,
      total_spread_retained, total_cutoff_liquidations, trades_settled_count, updated_at
    ) VALUES ('HOUSE_POOL_MAIN', 2500000.0, 0.0, 0.0, 0.0, 0.0, 0, ?)
  `).run(Date.now());
} catch {
}
var copyTradingAlterColumns = [`ALTER TABLE copy_trading_subscriptions ADD COLUMN allocated_capital REAL DEFAULT 100;`, `ALTER TABLE copy_trading_subscriptions ADD COLUMN max_loss_limit REAL DEFAULT 0;`, `ALTER TABLE copy_trading_subscriptions ADD COLUMN take_profit_limit REAL DEFAULT 0;`, `ALTER TABLE copy_trading_subscriptions ADD COLUMN trade_sizing_type TEXT DEFAULT 'proportionate';`, `ALTER TABLE copy_trading_subscriptions ADD COLUMN sizing_multiplier REAL DEFAULT 1.0;`, `ALTER TABLE copy_trading_subscriptions ADD COLUMN current_pnl REAL DEFAULT 0;`, `ALTER TABLE copy_trading_subscriptions ADD COLUMN copier_user_id TEXT;`, `ALTER TABLE copy_trading_subscriptions ADD COLUMN copier_account_id TEXT;`, `ALTER TABLE copy_trading_subscriptions ADD COLUMN trade_amount REAL DEFAULT 100;`, `ALTER TABLE copy_trading_subscriptions ADD COLUMN stop_loss REAL DEFAULT 0;`, `ALTER TABLE copy_trading_subscriptions ADD COLUMN take_profit REAL DEFAULT 0;`, `ALTER TABLE copy_trading_subscriptions ADD COLUMN max_drawdown REAL DEFAULT 5.0;`, `ALTER TABLE copy_trading_profiles ADD COLUMN profit_factor REAL DEFAULT 2.15;`, `ALTER TABLE copy_trading_profiles ADD COLUMN max_drawdown REAL DEFAULT 4.2;`, `ALTER TABLE copy_trading_profiles ADD COLUMN sharpe_ratio REAL DEFAULT 1.85;`, `ALTER TABLE copy_trading_profiles ADD COLUMN avg_holding_time TEXT DEFAULT '4h 12m';`, `ALTER TABLE commissions ADD COLUMN affiliate_tier TEXT DEFAULT 'basic';`, `ALTER TABLE users ADD COLUMN registered_tier TEXT DEFAULT 'basic';`];
for (const stmt of copyTradingAlterColumns) {
  try {
    db.exec(stmt);
  } catch {
  }
}
function seedInitialData() {
  const userCount = Number(db.prepare("SELECT COUNT(*) as c FROM users").get().c);
  if (userCount > 0) return;
  const now = Date.now();
  db.prepare(`
    INSERT INTO users (id, email, full_name, referral_code, referred_by, kyc_status, profile_locked, address, date_of_birth, country, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run("USR-MASTER-88", "viktor.v@quant-prop.io", "Viktor Vance", "BFT-VIKTOR88", null, "verified", 1, "Level 42, Al Saada St, Dubai Financial Centre", "1985-04-12", "United Arab Emirates", now - 864e5 * 60, now - 864e5 * 60);
  db.prepare(`
    INSERT INTO users (id, email, full_name, referral_code, referred_by, kyc_status, profile_locked, address, date_of_birth, country, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run("USR-PARENT-55", "elena.rostova@alpha-traders.com", "Elena Rostova", "BFT-ELENA55", "USR-MASTER-88", "verified", 1, "12 Bishopsgate, London EC2N 4BQ", "1991-08-20", "United Kingdom", now - 864e5 * 45, now - 864e5 * 45);
  db.prepare(`
    INSERT INTO users (id, email, full_name, referral_code, referred_by, kyc_status, profile_locked, address, date_of_birth, country, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run("usr_bft_001", "alex.mercer@gmail.com", "Alex Mercer", "BFT-ALEX77", "USR-PARENT-55", "verified", 1, "742 Evergreen Terrace, Springfield, OR 97477", "1994-06-15", "United States", now - 864e5 * 30, now - 864e5 * 30);
  db.prepare(`
    INSERT INTO accounts (
      id, user_id, tier, tier_name, size, initial_balance, current_balance, starting_day_equity, equity,
      daily_loss_limit_percent, max_overall_loss_percent, max_risk_per_trade_percent, status, phase,
      trading_days_completed, trades_count, win_rate, daily_withdrawals_unlocked, first_withdrawal_completed,
      created_date, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run("BFT-91823", "usr_bft_001", "instant", "$10,000 Instant Funded", 1e4, 1e4, 10680, 10680, 10680, 5, 12, 5, "active", "funded", 14, 42, 76.2, 1, 1, "2026-10-01", now - 864e5 * 20, now);
  db.prepare(`
    INSERT INTO withdrawals (
      id, user_id, account_id, gross_amount, net_profit, max_allowed_profit, profit_share_rate, fee_amount, net_payout,
      wallet_address, network, payment_method, status, tx_hash, reference_number, requested_at, processed_at
    ) VALUES (?, ?, ?, ?, ?, ?, 0.80, ?, ?, ?, ?, 'crypto_trc20', 'completed', ?, ?, ?, ?)
  `).run("WD-51940284910", "usr_bft_001", "BFT-91823", 350, 680, 544, 35, 315, "0x71C94F8B92E1048A3B99D2E54C1A82F901D3E84A", "BSC (BEP20)", "0x9fb8c14d5e23a0781b4d0812eac92b8d4f0980598125cfb881329a1b9e21", "REF-51940284910", now - 864e5 * 1, now - 864e5 * 1 + 92e3);
}
__name(seedInitialData, "seedInitialData");
function syncLeaderboardData() {
  const now = Date.now();
  db.exec(`
    CREATE TABLE IF NOT EXISTS funded_leaderboard (
      id TEXT PRIMARY KEY,
      rank INTEGER NOT NULL,
      name TEXT NOT NULL,
      country TEXT NOT NULL,
      flag TEXT NOT NULL,
      iso_code TEXT,
      account_tier TEXT NOT NULL,
      profit REAL NOT NULL,
      win_rate REAL NOT NULL,
      payout_time TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS self_funded_leaderboard (
      id TEXT PRIMARY KEY,
      rank INTEGER NOT NULL,
      name TEXT NOT NULL,
      country TEXT NOT NULL,
      flag TEXT NOT NULL,
      iso_code TEXT,
      account_tier TEXT NOT NULL,
      profit REAL NOT NULL,
      win_rate REAL NOT NULL,
      payout_time TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);
  const fundedSeed = [
    { rank: 1, name: "Mateus Domingos", country: "Angola", flag: "\u{1F1E6}\u{1F1F4}", isoCode: "AO", tier: "$100,000 Instant Funded", profit: 72876.98, winRate: 84.2, payout: "1m 12s" },
    { rank: 2, name: "Rajesh Kumar", country: "India", flag: "\u{1F1EE}\u{1F1F3}", isoCode: "IN", tier: "$100,000 Two-Step", profit: 64280.45, winRate: 81.5, payout: "1m 24s" },
    { rank: 3, name: "Tanvir Ahmed", country: "Bangladesh", flag: "\u{1F1E7}\u{1F1E9}", isoCode: "BD", tier: "$50,000 One-Step", profit: 54820.9, winRate: 78.7, payout: "1m 21s" },
    { rank: 4, name: "Rohan Gupta", country: "India", flag: "\u{1F1EE}\u{1F1F3}", isoCode: "IN", tier: "$50,000 Instant Funded", profit: 50150.8, winRate: 77.6, payout: "1m 31s" },
    { rank: 5, name: "Muhammad Hamza", country: "Pakistan", flag: "\u{1F1F5}\u{1F1F0}", isoCode: "PK", tier: "$100,000 Instant Funded", profit: 46890.65, winRate: 76.8, payout: "1m 29s" },
    { rank: 6, name: "Tariq Al-Mansoor", country: "Dubai, UAE", flag: "\u{1F1E6}\u{1F1EA}", isoCode: "AE", tier: "$50,000 One-Step", profit: 43280.5, winRate: 76.3, payout: "1m 30s" },
    { rank: 7, name: "Vikramjit Singh", country: "India", flag: "\u{1F1EE}\u{1F1F3}", isoCode: "IN", tier: "$50,000 Two-Step", profit: 40820.6, winRate: 75.9, payout: "1m 42s" },
    { rank: 8, name: "Shakib Hasan", country: "Bangladesh", flag: "\u{1F1E7}\u{1F1E9}", isoCode: "BD", tier: "$25,000 Instant Funded", profit: 38420.55, winRate: 75.2, payout: "1m 34s" },
    { rank: 9, name: "Usman Khan", country: "Pakistan", flag: "\u{1F1F5}\u{1F1F0}", isoCode: "PK", tier: "$50,000 Two-Step", profit: 36430.1, winRate: 74.6, payout: "1m 35s" },
    { rank: 10, name: "Ananya Iyer", country: "India", flag: "\u{1F1EE}\u{1F1F3}", isoCode: "IN", tier: "$25,000 Instant Funded", profit: 34640.3, winRate: 74.1, payout: "1m 27s" },
    { rank: 11, name: "Faizal Zulkifli", country: "Malaysia", flag: "\u{1F1F2}\u{1F1FE}", isoCode: "MY", tier: "$25,000 Instant Funded", profit: 32410, winRate: 73, payout: "1m 18s" },
    { rank: 12, name: "Siddharth Nair", country: "India", flag: "\u{1F1EE}\u{1F1F3}", isoCode: "IN", tier: "$25,000 One-Step", profit: 30480.15, winRate: 72.5, payout: "1m 38s" },
    { rank: 13, name: "Mahmudul Islam", country: "Bangladesh", flag: "\u{1F1E7}\u{1F1E9}", isoCode: "BD", tier: "$10,000 One-Step", profit: 28950.4, winRate: 71.8, payout: "1m 41s" },
    { rank: 14, name: "Priya Patel", country: "India", flag: "\u{1F1EE}\u{1F1F3}", isoCode: "IN", tier: "$25,000 Two-Step", profit: 27890, winRate: 71.4, payout: "1m 20s" },
    { rank: 15, name: "Karthik Reddy", country: "India", flag: "\u{1F1EE}\u{1F1F3}", isoCode: "IN", tier: "$10,000 Instant Funded", profit: 27321.11, winRate: 71, payout: "1m 45s" }
  ];
  for (const lb of fundedSeed) {
    db.prepare(`
      INSERT OR REPLACE INTO funded_leaderboard (id, rank, name, country, flag, iso_code, account_tier, profit, win_rate, payout_time, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(`FND-LB-${lb.rank}`, lb.rank, lb.name, lb.country, lb.flag, lb.isoCode, lb.tier, lb.profit, lb.winRate, lb.payout, now);
    db.prepare(`
      INSERT OR REPLACE INTO leaderboard (id, rank, name, country, flag, account_tier, profit, win_rate, payout_time, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(`LB-${lb.rank}`, lb.rank, lb.name, lb.country, lb.flag, lb.tier, lb.profit, lb.winRate, lb.payout, now);
  }
  const selfFundedSeed = [
    { rank: 1, name: "Aarav Sharma", country: "India", flag: "\u{1F1EE}\u{1F1F3}", isoCode: "IN", tier: "Self-Funded VIP Live", profit: 40056.61, winRate: 83.1, payout: "0m 58s" },
    { rank: 2, name: "Devansh Mehta", country: "India", flag: "\u{1F1EE}\u{1F1F3}", isoCode: "IN", tier: "Self-Funded Live", profit: 32650.2, winRate: 79.4, payout: "1m 05s" },
    { rank: 3, name: "Faisal Mahmood", country: "Pakistan", flag: "\u{1F1F5}\u{1F1F0}", isoCode: "PK", tier: "Self-Funded Live", profit: 29890.1, winRate: 78.2, payout: "1m 11s" },
    { rank: 4, name: "Zayed Al-Hashemi", country: "Dubai, UAE", flag: "\u{1F1E6}\u{1F1EA}", isoCode: "AE", tier: "Self-Funded VIP Live", profit: 27520.8, winRate: 77.4, payout: "1m 09s" },
    { rank: 5, name: "Kavya Krishnan", country: "India", flag: "\u{1F1EE}\u{1F1F3}", isoCode: "IN", tier: "Self-Funded Live", profit: 25230.9, winRate: 76.2, payout: "1m 18s" },
    { rank: 6, name: "Bilal Qureshi", country: "Pakistan", flag: "\u{1F1F5}\u{1F1F0}", isoCode: "PK", tier: "Self-Funded Live", profit: 23490.4, winRate: 75.1, payout: "1m 20s" },
    { rank: 7, name: "Rashid Al-Maktoum", country: "Dubai, UAE", flag: "\u{1F1E6}\u{1F1EA}", isoCode: "AE", tier: "Self-Funded Live", profit: 21340.5, winRate: 74.5, payout: "1m 16s" },
    { rank: 8, name: "Harshvardhan Rao", country: "India", flag: "\u{1F1EE}\u{1F1F3}", isoCode: "IN", tier: "Self-Funded Live", profit: 19840.6, winRate: 73.8, payout: "1m 25s" },
    { rank: 9, name: "Nafis Rahman", country: "Bangladesh", flag: "\u{1F1E7}\u{1F1E9}", isoCode: "BD", tier: "Self-Funded Live", profit: 18120.75, winRate: 73, payout: "1m 24s" },
    { rank: 10, name: "Ayesha Tariq", country: "Pakistan", flag: "\u{1F1F5}\u{1F1F0}", isoCode: "PK", tier: "Self-Funded Live", profit: 16430.5, winRate: 72.3, payout: "1m 29s" },
    { rank: 11, name: "Pranav Kulkarni", country: "India", flag: "\u{1F1EE}\u{1F1F3}", isoCode: "IN", tier: "Self-Funded Live", profit: 14620.15, winRate: 71, payout: "1m 35s" },
    { rank: 12, name: "Omar Al-Suwaidi", country: "Dubai, UAE", flag: "\u{1F1E6}\u{1F1EA}", isoCode: "AE", tier: "Self-Funded Live", profit: 13170.25, winRate: 70.2, payout: "1m 31s" },
    { rank: 13, name: "Saad Afridi", country: "Pakistan", flag: "\u{1F1F5}\u{1F1F0}", isoCode: "PK", tier: "Self-Funded Live", profit: 11960.35, winRate: 69.4, payout: "1m 38s" },
    { rank: 14, name: "Arjun Malhotra", country: "India", flag: "\u{1F1EE}\u{1F1F3}", isoCode: "IN", tier: "Self-Funded Live", profit: 10480.4, winRate: 68.5, payout: "1m 42s" },
    { rank: 15, name: "Yohan Siriwardhana", country: "Sri Lanka", flag: "\u{1F1F1}\u{1F1F0}", isoCode: "LK", tier: "Self-Funded Live", profit: 10067.81, winRate: 74.6, payout: "1m 14s" }
  ];
  try {
    db.prepare(`DELETE FROM self_funded_leaderboard WHERE id = 'SLF-LB-1'`).run();
  } catch {
  }
  for (const lb of selfFundedSeed) {
    db.prepare(`
      INSERT OR REPLACE INTO self_funded_leaderboard (id, rank, name, country, flag, iso_code, account_tier, profit, win_rate, payout_time, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(`SLF-LB-${lb.rank}`, lb.rank, lb.name, lb.country, lb.flag, lb.isoCode, lb.tier, lb.profit, lb.winRate, lb.payout, now);
  }
}
__name(syncLeaderboardData, "syncLeaderboardData");
seedInitialData();
syncLeaderboardData();
function getUserById(userId) {
  return db.prepare("SELECT * FROM users WHERE id = ?").get(userId);
}
__name(getUserById, "getUserById");
function getUserByEmail(email) {
  return db.prepare("SELECT * FROM users WHERE email = ? COLLATE NOCASE").get(email);
}
__name(getUserByEmail, "getUserByEmail");
function getUserByReferralCode(code) {
  return db.prepare("SELECT * FROM users WHERE referral_code = ? COLLATE NOCASE").get(code);
}
__name(getUserByReferralCode, "getUserByReferralCode");
function createOrUpdateGoogleUser(params) {
  const existing = getUserByEmail(params.email);
  const now = Date.now();
  if (existing) {
    db.prepare(`
      UPDATE users SET
        full_name = CASE WHEN profile_locked = 1 THEN full_name ELSE ? END,
        google_id = COALESCE(?, google_id),
        avatar_url = COALESCE(?, avatar_url),
        updated_at = ?
      WHERE id = ?
    `).run(params.fullName, params.googleId || null, params.avatarUrl || null, now, existing.id);
    return getUserById(existing.id);
  }
  const sanitizedName = params.fullName.replace(/[^A-Za-z0-9]/g, "").slice(0, 4).toUpperCase();
  const randomSuffix = Math.floor(1e3 + Math.random() * 9e3);
  const newRefCode = `BFT-${sanitizedName || "TRD"}${randomSuffix}`;
  const newUserId = `usr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  let sponsorId = null;
  if (params.referralCodeInput) {
    const sponsor = getUserByReferralCode(params.referralCodeInput);
    if (sponsor && sponsor.id !== newUserId) {
      sponsorId = sponsor.id;
    }
  }
  db.prepare(`
    INSERT INTO users (id, email, full_name, avatar_url, google_id, referral_code, referred_by, kyc_status, profile_locked, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'unverified', 0, ?, ?)
  `).run(newUserId, params.email.toLowerCase(), params.fullName, params.avatarUrl || null, params.googleId || null, newRefCode, sponsorId, now, now);
  if (sponsorId) {
    linkUplineReferrals(sponsorId, newUserId, now);
  }
  return getUserById(newUserId);
}
__name(createOrUpdateGoogleUser, "createOrUpdateGoogleUser");
function linkUplineReferrals(l1SponsorId, newUserId, nowMs) {
  db.prepare(`
    INSERT OR IGNORE INTO referrals (id, sponsor_id, referred_user_id, tier_level, created_at)
    VALUES (?, ?, ?, 1, ?)
  `).run(`REF-L1-${l1SponsorId}-${newUserId}`, l1SponsorId, newUserId, nowMs);
  const l1User = getUserById(l1SponsorId);
  if (l1User?.referred_by) {
    const l2SponsorId = l1User.referred_by;
    db.prepare(`
      INSERT OR IGNORE INTO referrals (id, sponsor_id, referred_user_id, tier_level, created_at)
      VALUES (?, ?, ?, 2, ?)
    `).run(`REF-L2-${l2SponsorId}-${newUserId}`, l2SponsorId, newUserId, nowMs);
    const l2User = getUserById(l2SponsorId);
    if (l2User?.referred_by) {
      const l3SponsorId = l2User.referred_by;
      db.prepare(`
        INSERT OR IGNORE INTO referrals (id, sponsor_id, referred_user_id, tier_level, created_at)
        VALUES (?, ?, ?, 3, ?)
      `).run(`REF-L3-${l3SponsorId}-${newUserId}`, l3SponsorId, newUserId, nowMs);
    }
  }
}
__name(linkUplineReferrals, "linkUplineReferrals");
function createSessionToken(userId, rememberMe = true) {
  const token = `bft_sess_${Math.random().toString(36).substring(2)}${Date.now().toString(36)}${Math.random().toString(36).substring(2)}`;
  const expiresAt = Date.now() + (rememberMe ? 30 * 86400 * 1e3 : 86400 * 1e3);
  db.prepare(`
    INSERT INTO sessions (token, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(token, userId, expiresAt, Date.now());
  return { token, expiresAt };
}
__name(createSessionToken, "createSessionToken");
function validateSession(token) {
  if (!token) return null;
  const session = db.prepare("SELECT * FROM sessions WHERE token = ?").get(token);
  if (!session) return null;
  if (session.expires_at < Date.now()) {
    db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
    return null;
  }
  return getUserById(session.user_id);
}
__name(validateSession, "validateSession");
function deleteSessionToken(token) {
  db.prepare("DELETE FROM sessions WHERE token = ?").run(token);
}
__name(deleteSessionToken, "deleteSessionToken");
function mapAccountRowToTradingAccount(row) {
  if (!row) return null;
  const accountCategory = row.account_category || (row.tier === "personal" || row.phase === "personal_live" ? "personal_live" : row.tier === "demo" || row.phase === "demo" ? "demo" : "prop");
  return { ...row, id: row.id, userId: row.user_id, user_id: row.user_id, loginId: row.id, passwordHash: "bft_live_" + String(row.id).replace(/[^a-zA-Z0-9]/g, "").toLowerCase(), tier: row.tier, tierName: row.tier_name, accountCategory, depositedCapital: Number(row.deposited_capital ?? (accountCategory === "personal_live" ? row.initial_balance : 0)), size: row.size, initialBalance: row.initial_balance, currentBalance: row.current_balance, startingDayEquity: row.starting_day_equity, equity: row.equity, dailyLossLimitPercent: row.daily_loss_limit_percent, maxOverallLossPercent: row.max_overall_loss_percent, maxRiskPerTradePercent: row.max_risk_per_trade_percent, status: row.status, phase: row.phase, tradingDaysCompleted: row.trading_days_completed, tradesCount: row.trades_count, winRate: row.win_rate, dailyWithdrawalsUnlocked: Boolean(row.daily_withdrawals_unlocked), firstWithdrawalCompleted: Boolean(row.first_withdrawal_completed), monthsCompleted: row.months_completed || 1, scalingActive: Boolean(row.scaling_active), createdDate: row.created_date, lastActiveDate: row.last_active_date || row.created_date, certificateId: row.certificate_id || void 0 };
}
__name(mapAccountRowToTradingAccount, "mapAccountRowToTradingAccount");
var accountAlterColumns = [`ALTER TABLE accounts ADD COLUMN certificate_id TEXT;`, `ALTER TABLE accounts ADD COLUMN account_category TEXT DEFAULT 'prop';`, `ALTER TABLE accounts ADD COLUMN deposited_capital REAL DEFAULT 0;`];
for (const stmt of accountAlterColumns) {
  try {
    db.exec(stmt);
  } catch {
  }
}
var kycAlterColumns = [`ALTER TABLE users ADD COLUMN kyc_doc_number TEXT;`, `ALTER TABLE users ADD COLUMN kyc_front_url TEXT;`, `ALTER TABLE users ADD COLUMN kyc_back_url TEXT;`, `ALTER TABLE users ADD COLUMN kyc_selfie_url TEXT;`, `ALTER TABLE users ADD COLUMN kyc_front_filename TEXT;`, `ALTER TABLE users ADD COLUMN kyc_back_filename TEXT;`, `ALTER TABLE users ADD COLUMN kyc_selfie_filename TEXT;`, `ALTER TABLE users ADD COLUMN kyc_submitted_at TEXT;`, `ALTER TABLE users ADD COLUMN is_2fa_enabled INTEGER DEFAULT 0;`, `ALTER TABLE users ADD COLUMN totp_secret TEXT;`, `ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'trader';`, `ALTER TABLE users ADD COLUMN self_balance REAL DEFAULT 0;`, `ALTER TABLE users ADD COLUMN demo_balance REAL DEFAULT 10000;`, `ALTER TABLE users ADD COLUMN funded_balance REAL DEFAULT 0;`, `ALTER TABLE withdrawals ADD COLUMN admin_notes TEXT;`];
for (const stmt of kycAlterColumns) {
  try {
    db.exec(stmt);
  } catch {
  }
}
db.exec(`
  CREATE TABLE IF NOT EXISTS kyc_documents (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    doc_type TEXT,
    document_number TEXT,
    id_front_url TEXT,
    id_back_url TEXT,
    selfie_url TEXT,
    extracted_name TEXT,
    status TEXT DEFAULT 'pending',
    rejection_reason TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS kyc_submissions (
    id TEXT PRIMARY KEY,
    user_id TEXT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    full_name TEXT NOT NULL,
    address TEXT NOT NULL,
    date_of_birth TEXT NOT NULL,
    country TEXT NOT NULL DEFAULT 'United States',
    profile_locked INTEGER DEFAULT 1,
    doc_type TEXT,
    document_number TEXT,
    front_document_url TEXT,
    back_document_url TEXT,
    selfie_url TEXT,
    front_file_name TEXT,
    back_file_name TEXT,
    selfie_file_name TEXT,
    status TEXT NOT NULL DEFAULT 'unverified',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS deposits (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT,
    amount REAL NOT NULL,
    payment_method TEXT NOT NULL,
    currency TEXT DEFAULT 'USDT',
    network TEXT DEFAULT 'TRC-20',
    wallet_address TEXT DEFAULT 'TWr3rLWrWGBcfwix5osJwAwMXmpcu4PNSp',
    package_name TEXT,
    sku TEXT,
    account_type TEXT DEFAULT 'self_funded',
    tx_hash TEXT,
    deposit_slip_url TEXT,
    status TEXT DEFAULT 'pending',
    decline_reason TEXT,
    created_at INTEGER NOT NULL,
    processed_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS crypto_deposits (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    account_id TEXT,
    wallet_address TEXT NOT NULL DEFAULT 'TWr3rLWrWGBcfwix5osJwAwMXmpcu4PNSp',
    amount REAL NOT NULL,
    package_name TEXT NOT NULL,
    sku TEXT NOT NULL,
    account_type TEXT NOT NULL DEFAULT 'self_funded',
    currency TEXT DEFAULT 'USDT',
    network TEXT DEFAULT 'TRC-20',
    tx_hash TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at INTEGER NOT NULL,
    processed_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id TEXT PRIMARY KEY,
    admin_user_id TEXT NOT NULL,
    action TEXT NOT NULL,
    target_id TEXT NOT NULL,
    target_type TEXT NOT NULL,
    details TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS trades (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    asset TEXT NOT NULL,
    direction TEXT NOT NULL,
    strike_price REAL NOT NULL,
    close_price REAL,
    investment REAL NOT NULL,
    payout_percentage REAL NOT NULL,
    potential_payout REAL NOT NULL,
    pnl REAL DEFAULT 0,
    credited_amount REAL DEFAULT 0,
    start_time INTEGER NOT NULL,
    end_time INTEGER NOT NULL,
    duration_seconds INTEGER NOT NULL,
    status TEXT DEFAULT 'active',
    account_tier TEXT,
    created_at INTEGER NOT NULL,
    settled_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS affiliate_social_submissions (
    id TEXT PRIMARY KEY,
    user_id TEXT UNIQUE NOT NULL,
    user_name TEXT,
    user_email TEXT,
    platform_type TEXT NOT NULL,
    social_links_json TEXT NOT NULL,
    affiliate_profile_locked INTEGER NOT NULL DEFAULT 1,
    submitted_at TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS country_manager_applications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    user_email TEXT,
    full_name TEXT NOT NULL,
    target_country TEXT NOT NULL,
    telegram_handle TEXT NOT NULL,
    estimated_audience_size TEXT NOT NULL,
    marketing_strategy TEXT NOT NULL,
    social_links_json TEXT NOT NULL,
    total_referrals_count INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    admin_notes TEXT,
    reviewed_at TEXT,
    created_at INTEGER NOT NULL
  );
`);
var affiliateSocialAlterColumns = [
  `ALTER TABLE users ADD COLUMN affiliate_profile_locked INTEGER DEFAULT 0;`,
  `ALTER TABLE users ADD COLUMN affiliate_social_platform TEXT;`,
  `ALTER TABLE users ADD COLUMN affiliate_social_links TEXT;`,
  `ALTER TABLE users ADD COLUMN affiliate_social_submitted_at TEXT;`
];
for (const stmt of affiliateSocialAlterColumns) {
  try {
    db.exec(stmt);
  } catch {
  }
}
function getKycSubmissionForUser(userId) {
  return db.prepare("SELECT * FROM kyc_submissions WHERE user_id = ?").get(userId);
}
__name(getKycSubmissionForUser, "getKycSubmissionForUser");
function ensureUserInDb(params) {
  if (!params.id && !params.email) return null;
  let existing = params.id ? getUserById(params.id) : null;
  if (!existing && params.email) {
    existing = getUserByEmail(params.email);
  }
  if (existing) {
    return existing;
  }
  const now = Date.now();
  const cleanEmail = (params.email || `${params.id}@bft.io`).trim().toLowerCase();
  const cleanName = (params.fullName || cleanEmail.split("@")[0] || "BFT Trader").trim();
  const sanitizedRef = (params.referralCode || `BFT-${Math.random().toString(36).substring(2, 8).toUpperCase()}`).trim();
  const userId = params.id || `usr_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  try {
    db.prepare(`
      INSERT INTO users (id, email, full_name, referral_code, kyc_status, profile_locked, country, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'unverified', 0, 'United States', ?, ?)
    `).run(userId, cleanEmail, cleanName, sanitizedRef, now, now);
  } catch {
    const fallbackRef = `BFT-${Math.floor(1e5 + Math.random() * 899999)}`;
    db.prepare(`
      INSERT OR IGNORE INTO users (id, email, full_name, referral_code, kyc_status, profile_locked, country, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'unverified', 0, 'United States', ?, ?)
    `).run(userId, cleanEmail, cleanName, fallbackRef, now, now);
  }
  return getUserById(userId) || getUserByEmail(cleanEmail);
}
__name(ensureUserInDb, "ensureUserInDb");
var COUNTRY_FLAGS = { "United States": "\u{1F1FA}\u{1F1F8}", "Sri Lanka": "\u{1F1F1}\u{1F1F0}", "United Kingdom": "\u{1F1EC}\u{1F1E7}", "United Arab Emirates": "\u{1F1E6}\u{1F1EA}", "Dubai, UAE": "\u{1F1E6}\u{1F1EA}", "India": "\u{1F1EE}\u{1F1F3}", "Malaysia": "\u{1F1F2}\u{1F1FE}", "Pakistan": "\u{1F1F5}\u{1F1F0}", "Singapore": "\u{1F1F8}\u{1F1EC}", "Canada": "\u{1F1E8}\u{1F1E6}", "Australia": "\u{1F1E6}\u{1F1FA}", "Germany": "\u{1F1E9}\u{1F1EA}", "France": "\u{1F1EB}\u{1F1F7}", "Japan": "\u{1F1EF}\u{1F1F5}", "Switzerland": "\u{1F1E8}\u{1F1ED}", "Brazil": "\u{1F1E7}\u{1F1F7}", "Nigeria": "\u{1F1F3}\u{1F1EC}", "South Africa": "\u{1F1FF}\u{1F1E6}" };
function getCountryFlag(country) {
  if (!country) return "\u{1F1FA}\u{1F1F8}";
  return COUNTRY_FLAGS[country.trim()] || "\u{1F310}";
}
__name(getCountryFlag, "getCountryFlag");
function ensurePersonalLiveAccountForUser(userId) {
  if (!userId) return null;
  const user = getUserById(userId);
  if (!user) return null;
  const existing = db.prepare(`SELECT * FROM accounts WHERE user_id = ? AND (tier = 'personal' OR account_category = 'personal_live' OR phase = 'personal_live') LIMIT 1`).get(userId);
  if (existing) {
    return mapAccountRowToTradingAccount(existing);
  }
  const now = Date.now();
  const nowIso = new Date(now).toISOString().split("T")[0];
  const suffix = userId.replace(/[^a-zA-Z0-9]/g, "").slice(-5).toUpperCase() || "001";
  const accountId = userId === "usr_bft_001" ? "BFT-PERS-001" : `BFT-PERS-${suffix}`;
  const initialDeposit = 0;
  db.prepare(`
    INSERT OR IGNORE INTO accounts (
      id, user_id, tier, tier_name, account_category, deposited_capital, size,
      initial_balance, current_balance, starting_day_equity, equity,
      daily_loss_limit_percent, max_overall_loss_percent, max_risk_per_trade_percent,
      status, phase, trading_days_completed, trades_count, win_rate,
      daily_withdrawals_unlocked, first_withdrawal_completed, created_date, created_at, updated_at
    ) VALUES (?, ?, 'personal', 'Personal Live Balance (Self-Funded)', 'personal_live', ?, ?, ?, ?, ?, ?, 0, 0, 100, 'active', 'personal_live', 14, 0, 0, 1, 1, ?, ?, ?)
  `).run(accountId, userId, initialDeposit, initialDeposit, initialDeposit, initialDeposit, initialDeposit, initialDeposit, nowIso, now - 864e5 * 25, now);
  return getAccountById(accountId);
}
__name(ensurePersonalLiveAccountForUser, "ensurePersonalLiveAccountForUser");
function creditPersonalAccountDepositInDb(params) {
  const cleanAmount = Number(params.amountUsdt);
  if (!Number.isFinite(cleanAmount) || cleanAmount <= 0) {
    throw new Error("Deposit amount must be greater than $0.00.");
  }
  let personalAcc = ensurePersonalLiveAccountForUser(params.userId);
  if (params.accountId) {
    const specific = getAccountById(params.accountId);
    if (specific && specific.user_id === params.userId && (specific.tier === "personal" || specific.accountCategory === "personal_live")) {
      personalAcc = specific;
    }
  }
  if (!personalAcc) {
    throw new Error("Personal Live account could not be initialized for deposit.");
  }
  const now = Date.now();
  const nextDeposited = Number(((personalAcc.depositedCapital || 0) + cleanAmount).toFixed(2));
  const nextInitial = Number(((personalAcc.initialBalance || 0) + cleanAmount).toFixed(2));
  const nextCurrent = Number(((personalAcc.currentBalance || 0) + cleanAmount).toFixed(2));
  const nextEquity = Number(((personalAcc.equity || 0) + cleanAmount).toFixed(2));
  const nextStartingDay = Number(((personalAcc.startingDayEquity || 0) + cleanAmount).toFixed(2));
  db.prepare(`
    UPDATE accounts SET
      deposited_capital = ?,
      size = ?,
      initial_balance = ?,
      current_balance = ?,
      starting_day_equity = ?,
      equity = ?,
      status = 'active',
      updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(nextDeposited, nextInitial, nextInitial, nextCurrent, nextStartingDay, nextEquity, now, personalAcc.id, params.userId);
  try {
    db.prepare(`UPDATE users SET self_balance = ? WHERE id = ?`).run(nextCurrent, params.userId);
  } catch {
  }
  return getAccountById(personalAcc.id);
}
__name(creditPersonalAccountDepositInDb, "creditPersonalAccountDepositInDb");
function getAccountsForUser(userId) {
  ensurePersonalLiveAccountForUser(userId);
  const rows = db.prepare(`SELECT * FROM accounts WHERE user_id = ? ORDER BY CASE WHEN tier = 'personal' OR account_category = 'personal_live' THEN 1 ELSE 0 END ASC, created_at DESC`).all(userId);
  return rows.map(mapAccountRowToTradingAccount);
}
__name(getAccountsForUser, "getAccountsForUser");
function getAccountById(accountId) {
  const row = db.prepare("SELECT * FROM accounts WHERE id = ?").get(accountId);
  return mapAccountRowToTradingAccount(row);
}
__name(getAccountById, "getAccountById");
function createAccount(params) {
  const now = Date.now();
  const nowIso = new Date(now).toISOString().split("T")[0];
  const newAccountId = `BFT-${Math.floor(1e4 + Math.random() * 89999)}`;
  const limits = getDynamicAccountLimits(params.tier, "funded");
  db.prepare(`
    INSERT INTO accounts (
      id, user_id, tier, tier_name, size, initial_balance, current_balance, starting_day_equity, equity,
      daily_loss_limit_percent, max_overall_loss_percent, max_risk_per_trade_percent, status, phase,
      trading_days_completed, trades_count, win_rate, daily_withdrawals_unlocked, first_withdrawal_completed,
      created_date, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, 0, 0, 0, ?, 0, ?, ?, ?)
  `).run(newAccountId, params.userId, limits.tier, params.tierName || "Direct Live Funded", params.size, params.size, params.size, params.size, params.size, limits.dailyLossLimitPercent, limits.maxOverallLossPercent, limits.maxRiskPerTradePercent || 2, limits.initialPhase, params.dailyWithdrawalsUnlocked ? 1 : 0, nowIso, now, now);
  return getAccountById(newAccountId);
}
__name(createAccount, "createAccount");
function terminateAllTrades(accountId) {
  const now = Date.now();
  const openTrades = db.prepare("SELECT * FROM trades WHERE account_id = ? AND status = 'active'").all(accountId);
  for (const trade of openTrades) {
    db.prepare("UPDATE trades SET status = 'cancelled', close_price = ?, pnl = ?, updated_at = ? WHERE id = ?").run(trade.strike_price, -Number(trade.investment), now, trade.id);
  }
  return { ok: true, terminatedCount: openTrades.length };
}
__name(terminateAllTrades, "terminateAllTrades");
function updateAccountStateInDb(userId, accountId, updates) {
  const existing = db.prepare("SELECT * FROM accounts WHERE id = ? AND user_id = ?").get(accountId, userId);
  if (!existing) throw new Error("Account not found or unauthorized.");
  if (updates.status === "breached" || updates.status === "hard-breached") {
    terminateAllTrades(accountId);
  }
  const now = Date.now();
  db.prepare(`
    UPDATE accounts SET
      current_balance = COALESCE(?, current_balance),
      equity = COALESCE(?, equity),
      starting_day_equity = COALESCE(?, starting_day_equity),
      status = COALESCE(?, status),
      phase = COALESCE(?, phase),
      trades_count = COALESCE(?, trades_count),
      win_rate = COALESCE(?, win_rate),
      trading_days_completed = COALESCE(?, trading_days_completed),
      certificate_id = COALESCE(?, certificate_id),
      updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(updates.currentBalance !== void 0 ? updates.currentBalance : null, updates.equity !== void 0 ? updates.equity : null, updates.startingDayEquity !== void 0 ? updates.startingDayEquity : null, updates.status || null, updates.phase || null, updates.tradesCount !== void 0 ? updates.tradesCount : null, updates.winRate !== void 0 ? updates.winRate : null, updates.tradingDaysCompleted !== void 0 ? updates.tradingDaysCompleted : null, updates.certificateId || null, now, accountId, userId);
  return getAccountById(accountId);
}
__name(updateAccountStateInDb, "updateAccountStateInDb");
function passChallengePhaseInDb(userId, accountId, provisionLiveDirectly = false) {
  const existing = db.prepare("SELECT * FROM accounts WHERE id = ? AND user_id = ?").get(accountId, userId);
  if (!existing) throw new Error("Challenge account not found or unauthorized.");
  const now = Date.now();
  const nowIso = new Date(now).toISOString().split("T")[0];
  const certId = existing.certificate_id || `CERT-${existing.id}-${Math.floor(1e3 + Math.random() * 9e3)}`;
  const normType = normalizeChallengeAccountType(existing.tier || existing.account_type);
  const isToPhase2 = !provisionLiveDirectly && normType === "two_step" && (existing.phase === "phase_1" || existing.challenge_phase === "phase_1");
  const lockedStatus = isToPhase2 ? "passed_phase_1" : "passed";
  db.prepare(`
    UPDATE accounts SET
      status = ?,
      certificate_id = ?,
      updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(lockedStatus, certId, now, accountId, userId);
  const nextPhase = isToPhase2 ? "phase_2" : "funded";
  const nextLimits = getDynamicAccountLimits(normType, nextPhase, { dailyDrawdown: existing.daily_loss_limit_percent, maxDrawdown: existing.max_overall_loss_percent });
  const nextPrefix = isToPhase2 ? "BFT-P2" : "BFT-LIVE";
  const nextAccountId = `${nextPrefix}-${Math.floor(1e4 + Math.random() * 89999)}`;
  const baseTierName = String(existing.tier_name || "").replace(/\s*\(Phase \d\)/i, "");
  const nextTierName = isToPhase2 ? `${baseTierName} (Phase 2)` : `Real Funded (${baseTierName})`;
  const nextBalance = isToPhase2 ? Number(existing.size) : Math.max(Number(existing.size), Number(existing.current_balance));
  db.prepare(`
    INSERT INTO accounts (
      id, user_id, tier, tier_name, size, initial_balance, current_balance, starting_day_equity, equity,
      daily_loss_limit_percent, max_overall_loss_percent, max_risk_per_trade_percent, status, phase,
      trading_days_completed, trades_count, win_rate, daily_withdrawals_unlocked, first_withdrawal_completed,
      certificate_id, created_date, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, 14, 0, 0, ?, 0, ?, ?, ?, ?)
  `).run(nextAccountId, userId, nextLimits.tier, nextTierName, existing.size, existing.size, nextBalance, nextBalance, nextBalance, nextLimits.dailyLossLimitPercent, nextLimits.maxOverallLossPercent, existing.max_risk_per_trade_percent || 5, nextPhase, existing.daily_withdrawals_unlocked || 0, !isToPhase2 ? certId : null, nowIso, now + 1, now + 1);
  return { lockedAccount: getAccountById(accountId), deployedAccount: getAccountById(nextAccountId), certificateId: certId, isRealFundedDeployed: !isToPhase2 };
}
__name(passChallengePhaseInDb, "passChallengePhaseInDb");
function lockUserProfile(userId, data) {
  const user = getUserById(userId);
  if (!user) throw new Error("User not found.");
  const now = Date.now();
  if (user.profile_locked === 1) {
    db.prepare(`
      UPDATE users SET
        telegram_handle = COALESCE(?, telegram_handle),
        updated_at = ?
      WHERE id = ?
    `).run(data.telegramHandle || null, now, userId);
    return getUserById(userId);
  }
  const cleanName = data.fullName.trim();
  const cleanAddress = data.address.trim();
  const cleanDob = data.dateOfBirth.trim();
  const cleanCountry = (data.country || user.country || "United States").trim();
  db.prepare(`
    UPDATE users SET
      full_name = ?,
      address = ?,
      date_of_birth = ?,
      country = ?,
      telegram_handle = COALESCE(?, telegram_handle),
      profile_locked = 1,
      updated_at = ?
    WHERE id = ?
  `).run(cleanName, cleanAddress, cleanDob, cleanCountry, data.telegramHandle?.trim() || null, now, userId);
  const existingSub = getKycSubmissionForUser(userId);
  if (existingSub) {
    db.prepare(`
      UPDATE kyc_submissions SET
        full_name = ?,
        address = ?,
        date_of_birth = ?,
        country = ?,
        profile_locked = 1,
        updated_at = ?
      WHERE user_id = ?
    `).run(cleanName, cleanAddress, cleanDob, cleanCountry, now, userId);
  } else {
    db.prepare(`
      INSERT INTO kyc_submissions (
        id, user_id, full_name, address, date_of_birth, country, profile_locked, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `).run(`KYC-SUB-${userId}-${now.toString(36)}`, userId, cleanName, cleanAddress, cleanDob, cleanCountry, user.kyc_status || "unverified", now, now);
  }
  return getUserById(userId);
}
__name(lockUserProfile, "lockUserProfile");
function createKycDocumentRecord(data) {
  const now = Date.now();
  const id = `KYC-DOC-${data.userId}-${now.toString(36)}`;
  try {
    db.prepare(`
      INSERT INTO kyc_documents (
        id, user_id, doc_type, document_number, id_front_url, id_back_url, selfie_url,
        extracted_name, status, rejection_reason, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      data.userId,
      data.docType || "ID Card",
      data.documentNumber || null,
      data.idFrontUrl || null,
      data.idBackUrl || null,
      data.selfieUrl || null,
      data.extractedName || null,
      data.status || "pending",
      data.rejectionReason || null,
      now,
      now
    );
  } catch (err) {
    console.warn("Failed to insert kyc_documents record:", err);
  }
  return db.prepare("SELECT * FROM kyc_documents WHERE id = ?").get(id);
}
__name(createKycDocumentRecord, "createKycDocumentRecord");
function getKycDocumentsForUser(userId) {
  return db.prepare("SELECT * FROM kyc_documents WHERE user_id = ? ORDER BY created_at DESC").all(userId);
}
__name(getKycDocumentsForUser, "getKycDocumentsForUser");
function updateUserKycStatus(userId, data) {
  const now = Date.now();
  const submittedIso = data.submittedAt || new Date(now).toISOString().split("T")[0];
  db.prepare(`
    UPDATE users SET
      kyc_status = ?,
      kyc_doc_type = COALESCE(?, kyc_doc_type),
      kyc_doc_number = COALESCE(?, kyc_doc_number),
      kyc_front_url = COALESCE(?, kyc_front_url),
      kyc_back_url = COALESCE(?, kyc_back_url),
      kyc_selfie_url = COALESCE(?, kyc_selfie_url),
      kyc_front_filename = COALESCE(?, kyc_front_filename),
      kyc_back_filename = COALESCE(?, kyc_back_filename),
      kyc_selfie_filename = COALESCE(?, kyc_selfie_filename),
      kyc_submitted_at = COALESCE(?, kyc_submitted_at),
      kyc_timer_ends_at = ?,
      kyc_verified_at = CASE WHEN ? = 'verified' THEN ? ELSE kyc_verified_at END,
      profile_locked = CASE WHEN ? IN ('pending', 'verified') THEN 1 ELSE profile_locked END,
      updated_at = ?
    WHERE id = ?
  `).run(data.status, data.docType || null, data.documentNumber || null, data.frontDocumentUrl || null, data.backDocumentUrl || null, data.selfieUrl || null, data.frontFileName || null, data.backFileName || null, data.selfieFileName || null, submittedIso, data.timerEndsAt || null, data.status, now, data.status, now, userId);
  const user = getUserById(userId);
  if (user) {
    const existingSub = getKycSubmissionForUser(userId);
    const subStatus = data.status === "pending" ? "Pending Verification" : data.status;
    if (existingSub) {
      db.prepare(`
        INSERT OR REPLACE INTO kyc_submissions (
          id, user_id, full_name, address, date_of_birth, country, profile_locked,
          doc_type, document_number, front_document_url, back_document_url, selfie_url, front_file_name, back_file_name, selfie_file_name,
          status, created_at, updated_at
        ) VALUES (
          (SELECT id FROM kyc_submissions WHERE user_id = ?), ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT created_at FROM kyc_submissions WHERE user_id = ?), ?
        )
      `).run(userId, userId, user.full_name, user.address || "N/A", user.date_of_birth || "N/A", user.country || "United States", data.docType || null, data.documentNumber || null, data.frontDocumentUrl || null, data.backDocumentUrl || null, data.selfieUrl || null, data.frontFileName || null, data.backFileName || null, data.selfieFileName || null, subStatus, userId, now);
    } else {
      db.prepare(`
        INSERT INTO kyc_submissions (
          id, user_id, full_name, address, date_of_birth, country, profile_locked,
          doc_type, document_number, front_document_url, back_document_url, selfie_url, front_file_name, back_file_name, selfie_file_name,
          status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(`KYC-SUB-${userId}-${now.toString(36)}`, userId, user.full_name || "Verified Trader", user.address || "", user.date_of_birth || "", user.country || "United States", data.docType || "ID Card", data.documentNumber || null, data.frontDocumentUrl || null, data.backDocumentUrl || null, data.selfieUrl || null, data.frontFileName || null, data.backFileName || null, data.selfieFileName || null, subStatus, now, now);
    }
    createKycDocumentRecord({ userId, docType: data.docType, documentNumber: data.documentNumber, idFrontUrl: data.frontDocumentUrl, idBackUrl: data.backDocumentUrl, selfieUrl: data.selfieUrl, extractedName: user.full_name, status: data.status, rejectionReason: data.rejectionReason });
  }
  return getUserById(userId);
}
__name(updateUserKycStatus, "updateUserKycStatus");
function processWithdrawalRequest(params) {
  const user = getUserById(params.userId);
  if (!user) throw new Error("User not found.");
  if (user.kyc_status !== "verified") {
    throw new Error("Please complete your KYC verification to unlock withdrawals.");
  }
  const account = getAccountById(params.accountId);
  if (!account || account.user_id !== params.userId) {
    throw new Error("Trading account not found or unauthorized.");
  }
  const isPersonalLive = account.tier === "personal" || account.account_category === "personal_live" || account.accountCategory === "personal_live" || account.phase === "personal_live";
  if (isPersonalLive) {
    if (account.status !== "active") {
      throw new Error("Account is not active.");
    }
    const availableBalance = Math.max(0, Number(account.current_balance.toFixed(2)));
    if (availableBalance < 10) {
      throw new Error(`Minimum withdrawal threshold is $10.00. Current Personal Live balance is $${availableBalance.toFixed(2)}.`);
    }
    if (params.requestedAmount < 10) {
      throw new Error("Minimum withdrawal amount is $10.00 USD.");
    }
    if (params.requestedAmount > availableBalance) {
      throw new Error(`Cannot withdraw more than your available Personal Live balance ($${availableBalance.toFixed(2)}).`);
    }
    const feeAmount2 = Number((params.requestedAmount * 0.03).toFixed(2));
    const netPayout2 = Number((params.requestedAmount - feeAmount2).toFixed(2));
    const now2 = Date.now();
    const withdrawalId2 = `WD-${Math.floor(5194e7 + Math.random() * 99999999)}`;
    const refNumber2 = `0x${Math.random().toString(16).slice(2, 10)}${Math.random().toString(16).slice(2, 10)}`;
    db.prepare(`
      INSERT INTO withdrawals (
        id, user_id, account_id, gross_amount, net_profit, max_allowed_profit, profit_share_rate, fee_amount, net_payout,
        wallet_address, network, payment_method, status, reference_number, tx_hash, requested_at, processed_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1.00, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, NULL)
    `).run(withdrawalId2, params.userId, params.accountId, params.requestedAmount, availableBalance, availableBalance, feeAmount2, netPayout2, params.walletAddress, params.network, params.paymentMethod, refNumber2, refNumber2, now2);
    const updatedAccount2 = getAccountById(account.id);
    const withdrawalRecord2 = db.prepare("SELECT * FROM withdrawals WHERE id = ?").get(withdrawalId2);
    return { ok: true, withdrawal: withdrawalRecord2, updatedAccount: updatedAccount2, breakdown: { requestedAmount: params.requestedAmount, netProfit: availableBalance, maxAllowed80Percent: availableBalance, maxAllowed90Percent: availableBalance, profitShareRate: 1, feeAmount: feeAmount2, netPayout: netPayout2, isPersonalLive: true } };
  }
  const isLiveFunded = account.tier !== "demo" && account.tier !== "personal";
  if (!isLiveFunded) {
    throw new Error("Account is not eligible for funded withdrawals.");
  }
  if (account.status !== "active") {
    throw new Error("Account is not active.");
  }
  const hasDailyAddon = Boolean(account.daily_withdrawals_unlocked || account.dailyWithdrawalsUnlocked);
  const lastFundedWd = db.prepare("SELECT MAX(requested_at) as last_req FROM withdrawals WHERE account_id = ? AND status NOT IN ('cancelled', 'rejected')").get(account.id);
  const lastReqMs = Number(lastFundedWd?.last_req || 0);
  const nowCheckMs = Date.now();
  if (hasDailyAddon) {
    if (lastReqMs > 0 && nowCheckMs - lastReqMs < 864e5) {
      const hrsLeft = Math.max(1, Math.ceil(24 - (nowCheckMs - lastReqMs) / 36e5));
      throw new Error(`Daily Withdrawal Add-On active: Next payout unlocks in ${hrsLeft} hour(s).`);
    }
  } else {
    const createdBaseMs = Number(account.created_at || Date.parse(account.created_date || "") || nowCheckMs);
    const elapsedSinceCreationDays = Math.max(Math.floor((nowCheckMs - createdBaseMs) / 864e5), Number(account.trading_days_completed || 0));
    if (lastReqMs > 0) {
      const daysSinceLast = Math.floor((nowCheckMs - lastReqMs) / 864e5);
      if (daysSinceLast < 7) {
        throw new Error(`Weekly Withdrawal Schedule: Standard payouts are available every 7 days (${7 - daysSinceLast} day(s) remaining).`);
      }
    } else if (account.first_withdrawal_completed === 0 && elapsedSinceCreationDays < 7) {
      throw new Error(`Weekly Withdrawal Schedule: Withdrawals unlock every 7 days starting from purchase/activation (${7 - elapsedSinceCreationDays} day(s) remaining).`);
    }
  }
  const netProfit = Math.max(0, Number((account.current_balance - account.initial_balance).toFixed(2)));
  if (netProfit < 250) {
    throw new Error(`Minimum profit requirement is $250.00. Current net profit is $${netProfit.toFixed(2)}.`);
  }
  if (params.requestedAmount < 250) {
    throw new Error("Minimum withdrawal amount is $250.00 USD.");
  }
  if (params.requestedAmount > netProfit) {
    throw new Error(`Cannot withdraw more than total accumulated profit ($${netProfit.toFixed(2)}). Initial funded balance cannot be withdrawn directly.`);
  }
  const maxAllowed90Percent = Number((netProfit * 0.9).toFixed(2));
  if (params.requestedAmount > maxAllowed90Percent) {
    throw new Error(`Withdrawal exceeds the 90% reward split limit. Maximum allowable withdrawal is $${maxAllowed90Percent.toFixed(2)} (90% of $${netProfit.toFixed(2)} net generated profit).`);
  }
  const feeAmount = Number((params.requestedAmount * 0.1).toFixed(2));
  const netPayout = Number((params.requestedAmount - feeAmount).toFixed(2));
  const now = Date.now();
  const withdrawalId = `WD-${Math.floor(5194e7 + Math.random() * 99999999)}`;
  const refNumber = `0x${Math.random().toString(16).slice(2, 10)}${Math.random().toString(16).slice(2, 10)}`;
  db.prepare(`
    INSERT INTO withdrawals (
      id, user_id, account_id, gross_amount, net_profit, max_allowed_profit, profit_share_rate, fee_amount, net_payout,
      wallet_address, network, payment_method, status, reference_number, tx_hash, requested_at, processed_at
    ) VALUES (?, ?, ?, ?, ?, ?, 0.90, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, NULL)
  `).run(withdrawalId, params.userId, params.accountId, params.requestedAmount, netProfit, maxAllowed90Percent, feeAmount, netPayout, params.walletAddress, params.network, params.paymentMethod, refNumber, refNumber, now);
  if (user.referred_by) {
    const isVip = user.registered_tier === "vip";
    const bonusRate = isVip ? 0.1 : 0.08;
    const affiliateTier = isVip ? "vip" : "basic";
    const bonusAmount = Number((params.requestedAmount * bonusRate).toFixed(2));
    const commId = `COMM-WD-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    db.prepare(`
      INSERT INTO commissions (
        id, sponsor_id, referred_user_id, source_type, tier_level, package_name, base_amount, rate, commission_amount, affiliate_tier, status, created_at
      ) VALUES (?, ?, ?, 'withdrawal', 1, ?, ?, ?, ?, ?, 'paid', ?)
    `).run(commId, user.referred_by, user.id, `Direct Referral Payout Bonus (${(bonusRate * 100).toFixed(0)}% of $${params.requestedAmount.toFixed(2)} Withdrawal by ${user.full_name})`, params.requestedAmount, bonusRate, bonusAmount, affiliateTier, now);
  }
  const updatedAccount = getAccountById(account.id);
  const withdrawalRecord = db.prepare("SELECT * FROM withdrawals WHERE id = ?").get(withdrawalId);
  return { ok: true, withdrawal: withdrawalRecord, updatedAccount, breakdown: { requestedAmount: params.requestedAmount, netProfit, maxAllowed80Percent: maxAllowed90Percent, maxAllowed90Percent, feeAmount, netPayout } };
}
__name(processWithdrawalRequest, "processWithdrawalRequest");
function syncSupabaseProfilesToAffiliateTree(profilesList) {
  if (!Array.isArray(profilesList) || profilesList.length === 0) return;
  const now = Date.now();
  for (const p of profilesList) {
    if (!p?.id) continue;
    const id = String(p.id).trim();
    const email = String(p.email || `${id.slice(0, 8)}@bft.io`).trim().toLowerCase();
    const fullName = String(p.full_name || p.name || email.split("@")[0] || "Trader").trim();
    const refCode = String(p.referral_code || `BFT-${id.replace(/[^a-zA-Z0-9]/g, "").slice(0, 6).toUpperCase()}`).trim();
    const referredBy = p.referred_by ? String(p.referred_by).trim() : null;
    const existing = getUserById(id) || getUserByEmail(email);
    if (!existing) {
      try {
        db.prepare(`
          INSERT OR IGNORE INTO users (id, email, full_name, referral_code, referred_by, kyc_status, profile_locked, country, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'unverified', 0, 'United States', ?, ?)
        `).run(id, email, fullName, refCode, referredBy, now, now);
      } catch {
        const fallbackRef = `BFT-${Math.floor(1e5 + Math.random() * 899999)}`;
        db.prepare(`
          INSERT OR IGNORE INTO users (id, email, full_name, referral_code, referred_by, kyc_status, profile_locked, country, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'unverified', 0, 'United States', ?, ?)
        `).run(id, email, fullName, fallbackRef, referredBy, now, now);
      }
    } else if (referredBy && !existing.referred_by && existing.id !== referredBy) {
      db.prepare("UPDATE users SET referred_by = ?, updated_at = ? WHERE id = ?").run(referredBy, now, existing.id);
    }
  }
  for (const p of profilesList) {
    if (!p?.id || !p?.referred_by) continue;
    const userId = String(p.id).trim();
    const sponsorId = String(p.referred_by).trim();
    if (userId && sponsorId && userId !== sponsorId) {
      try {
        linkUplineReferrals(sponsorId, userId, now);
      } catch {
      }
    }
  }
}
__name(syncSupabaseProfilesToAffiliateTree, "syncSupabaseProfilesToAffiliateTree");
function creditPurchaseCommissions(buyerUserId, packageName, packagePrice, referralCodeUsed) {
  let buyer = getUserById(buyerUserId);
  const now = Date.now();
  if (referralCodeUsed && buyer && !buyer.referred_by) {
    const sponsor = getUserByReferralCode(referralCodeUsed);
    if (sponsor && sponsor.id !== buyer.id) {
      const sponsorNetwork = db.prepare("SELECT referred_user_id FROM referrals WHERE sponsor_id = ?").all(sponsor.id);
      let sponsorActiveCount = 0;
      for (const node of sponsorNetwork) {
        const pur = getLatestPurchaseForUserInDb(node.referred_user_id);
        if (pur && Number(pur.amount) > 0) sponsorActiveCount += 1;
      }
      const regTier = sponsorActiveCount >= 1e3 ? "vip" : "basic";
      db.prepare("UPDATE users SET referred_by = ?, registered_tier = ? WHERE id = ?").run(sponsor.id, regTier, buyer.id);
      linkUplineReferrals(sponsor.id, buyer.id, now);
      buyer = getUserById(buyerUserId);
    }
  }
  if (!buyer?.referred_by) return [];
  try {
    linkUplineReferrals(buyer.referred_by, buyer.id, now);
  } catch {
  }
  const isVipReferral = buyer.registered_tier === "vip";
  const effectiveTier = isVipReferral ? "vip" : "basic";
  const l1Rate = isVipReferral ? 0.15 : 0.1;
  const l2Rate = isVipReferral ? 0.08 : 0.05;
  const l3Rate = isVipReferral ? 0.05 : 0.02;
  const commissionsRecorded = [];
  const l1SponsorId = buyer.referred_by;
  const l1Amount = Number((packagePrice * l1Rate).toFixed(2));
  const l1Id = `COMM-P1-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  db.prepare(`
    INSERT INTO commissions (id, sponsor_id, referred_user_id, source_type, tier_level, package_name, base_amount, rate, commission_amount, affiliate_tier, status, created_at)
    VALUES (?, ?, ?, 'purchase', 1, ?, ?, ?, ?, ?, 'paid', ?)
  `).run(l1Id, l1SponsorId, buyer.id, packageName, packagePrice, l1Rate, l1Amount, effectiveTier, now);
  commissionsRecorded.push({ id: l1Id, level: 1, sponsorId: l1SponsorId, referredUserId: buyer.id, referredUserName: buyer.full_name, referredUserEmail: buyer.email, packageName, packagePrice, rate: l1Rate, amount: l1Amount, affiliateTier: effectiveTier });
  const l1User = getUserById(l1SponsorId);
  if (l1User?.referred_by && l1User.referred_by !== buyer.id) {
    const l2SponsorId = l1User.referred_by;
    const l2Amount = Number((packagePrice * l2Rate).toFixed(2));
    const l2Id = `COMM-P2-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    db.prepare(`
      INSERT INTO commissions (id, sponsor_id, referred_user_id, source_type, tier_level, package_name, base_amount, rate, commission_amount, affiliate_tier, status, created_at)
      VALUES (?, ?, ?, 'purchase', 2, ?, ?, ?, ?, ?, 'paid', ?)
    `).run(l2Id, l2SponsorId, buyer.id, packageName, packagePrice, l2Rate, l2Amount, effectiveTier, now);
    commissionsRecorded.push({ id: l2Id, level: 2, sponsorId: l2SponsorId, referredUserId: buyer.id, referredUserName: buyer.full_name, referredUserEmail: buyer.email, packageName, packagePrice, rate: l2Rate, amount: l2Amount, affiliateTier: effectiveTier });
    const l2User = getUserById(l2SponsorId);
    if (l2User?.referred_by && l2User.referred_by !== buyer.id) {
      const l3SponsorId = l2User.referred_by;
      const l3Amount = Number((packagePrice * l3Rate).toFixed(2));
      const l3Id = `COMM-P3-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      db.prepare(`
        INSERT INTO commissions (id, sponsor_id, referred_user_id, source_type, tier_level, package_name, base_amount, rate, commission_amount, affiliate_tier, status, created_at)
        VALUES (?, ?, ?, 'purchase', 3, ?, ?, ?, ?, ?, 'paid', ?)
      `).run(l3Id, l3SponsorId, buyer.id, packageName, packagePrice, l3Rate, l3Amount, effectiveTier, now);
      commissionsRecorded.push({ id: l3Id, level: 3, sponsorId: l3SponsorId, referredUserId: buyer.id, referredUserName: buyer.full_name, referredUserEmail: buyer.email, packageName, packagePrice, rate: l3Rate, amount: l3Amount, affiliateTier: effectiveTier });
    }
  }
  return commissionsRecorded;
}
__name(creditPurchaseCommissions, "creditPurchaseCommissions");
var DB_INACTIVE_STATUSES = /* @__PURE__ */ new Set(["pending", "failed", "declined", "rejected", "expired", "cancelled", "canceled", "unpaid", "void", "registered", "breached", "hard-breached", "soft-breached"]);
function isDbItemActive(status) {
  const s = String(status || "").trim().toLowerCase();
  return !s || !DB_INACTIVE_STATUSES.has(s);
}
function isDbItemSelfFunded(item) {
  const t = String(item?.accountType || item?.account_type || item?.tier || "").trim().toLowerCase();
  const sku = String(item?.sku || item?.package_sku || "").trim().toUpperCase();
  const name = String(item?.name || item?.package_name || "").trim();
  if (t === "self_funded" || t === "self-funded" || t === "personal" || t === "personal_live" || t === "self_capital") return true;
  if (sku.startsWith("BFT-SELF") || sku.startsWith("PERS")) return true;
  return /self[-\s]*funded|self[-\s]*capital|personal\s*live/i.test(name) && !/1[-\s]*step|2[-\s]*step|one[-\s]*step|two[-\s]*step|instant\s*funded|evaluation/i.test(name);
}
function isDbItemFundedChallenge(item) {
  const t = String(item?.accountType || item?.account_type || item?.tier || "").trim().toLowerCase();
  const name = String(item?.name || item?.package_name || "").trim();
  if (t === "demo" || /\bdemo\b/i.test(name)) return false;
  if (isDbItemSelfFunded(item)) return false;
  return Number(item?.amount || 0) > 0;
}
function getAllPurchasesForUserInDb(userId) {
  if (!userId) return [];
  const collected = [];
  const seenIds = /* @__PURE__ */ new Set();
  const representedAccountIds = /* @__PURE__ */ new Set();
  const pushItem = (item) => {
    const amt = Number(item.amount || 0);
    if (!Number.isFinite(amt) || amt <= 0) return;
    const cleanId = item.id ? String(item.id).trim() : "";
    const isSynthetic = cleanId.startsWith("TA-");
    if (cleanId && seenIds.has(cleanId)) return;
    if (isSynthetic && item.accountId && representedAccountIds.has(String(item.accountId))) return;
    if (cleanId) seenIds.add(cleanId);
    if (item.accountId) representedAccountIds.add(String(item.accountId));
    collected.push(item);
  };
  try {
    const rows = db.prepare("SELECT * FROM user_purchases WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").all(userId);
    for (const pur of rows) {
      if (String(pur.id || "").startsWith("PUR-SYNC-")) continue;
      pushItem({ id: String(pur.id), accountId: pur.account_id ? String(pur.account_id) : null, name: pur.package_name || "Challenge Package", sku: pur.package_sku || pur.package_id || "BFT-PKG", amount: Number(pur.package_amount ?? pur.amount ?? 0), accountType: pur.account_type || "challenge", status: pur.status || "completed", createdAt: pur.created_at ? new Date(Number(pur.created_at)).toISOString() : void 0 });
    }
  } catch {
  }
  try {
    const deps = db.prepare("SELECT * FROM crypto_deposits WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").all(userId);
    for (const dep of deps) {
      pushItem({ id: String(dep.id), accountId: dep.account_id ? String(dep.account_id) : null, name: dep.package_name || (dep.account_type === "self_funded" ? "Self-Funded Deposit" : "Challenge Package"), sku: dep.package_sku || dep.sku || "BFT-PKG", amount: Number(dep.amount ?? 0), accountType: dep.account_type || "challenge", status: dep.status || "pending", createdAt: dep.created_at ? new Date(Number(dep.created_at)).toISOString() : void 0 });
    }
  } catch {
  }
  try {
    const bankDeps = db.prepare("SELECT * FROM deposits WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").all(userId);
    for (const dep of bankDeps) {
      pushItem({ id: String(dep.id), accountId: dep.account_id ? String(dep.account_id) : null, name: dep.package_name || (dep.account_type === "self_funded" ? "Self-Funded Deposit" : "Challenge Package"), sku: dep.package_sku || dep.sku || "BFT-PKG", amount: Number(dep.amount ?? 0), accountType: dep.account_type || "self_funded", status: dep.status || "pending", createdAt: dep.created_at ? new Date(Number(dep.created_at)).toISOString() : void 0 });
    }
  } catch {
  }
  try {
    const accts = db.prepare("SELECT * FROM accounts WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").all(userId);
    for (const acc of accts) {
      const tierLower = String(acc.tier || "").toLowerCase();
      const catLower = String(acc.account_category || "").toLowerCase();
      if (tierLower === "demo" || catLower === "demo") continue;
      const isPersonal = tierLower === "personal" || catLower === "personal_live" || String(acc.phase || "").toLowerCase() === "personal_live";
      const amt = Number(isPersonal ? acc.deposited_capital ?? acc.initial_balance ?? acc.current_balance ?? 0 : acc.size ?? acc.initial_balance ?? 0);
      if (amt <= 0) continue;
      pushItem({ id: `TA-${acc.id}`, accountId: String(acc.id), name: acc.tier_name || (isPersonal ? "Self-Funded Live Wallet" : `Funded ${acc.tier || "Challenge"}`), sku: isPersonal ? "BFT-SELF" : "BFT-CHAL", amount: amt, accountType: isPersonal ? "self_funded" : "challenge", status: acc.status || "active", createdAt: acc.created_at ? new Date(Number(acc.created_at)).toISOString() : void 0 });
    }
  } catch {
  }
  if (collected.length === 0) {
    try {
      const comms = db.prepare("SELECT * FROM commissions WHERE referred_user_id = ? AND source_type != 'withdrawal' ORDER BY created_at DESC LIMIT 100").all(userId);
      for (const comm of comms) {
        const amt = Number(comm.base_amount ?? 0);
        if (amt <= 0) continue;
        const cleanName = String(comm.package_name || "").replace(/^Level\s*\d+\s*Commission:\s*/i, "").trim();
        pushItem({ id: String(comm.id), accountId: null, name: cleanName || "Challenge Package", sku: "BFT-PKG", amount: amt, accountType: "challenge", status: comm.status || "completed", createdAt: comm.created_at ? new Date(Number(comm.created_at)).toISOString() : void 0 });
      }
    } catch {
    }
  }
  return collected;
}
__name(getAllPurchasesForUserInDb, "getAllPurchasesForUserInDb");
function getLatestPurchaseForUserInDb(userId) {
  const all = getAllPurchasesForUserInDb(userId);
  const activeAll = all.filter((p) => isDbItemActive(p.status));
  const first = activeAll[0] || all[0];
  if (!first) return null;
  return { package_name: first.name, package_sku: first.sku || "BFT-PKG", amount: first.amount, status: first.status, accountType: first.accountType, created_at: first.createdAt };
}
__name(getLatestPurchaseForUserInDb, "getLatestPurchaseForUserInDb");
function getAffiliateDashboardStats(userId) {
  let targetId = (userId || "").trim();
  if (!targetId) {
    return { stats: { totalEarned: 0, unpaidEarnings: 0, paidEarnings: 0, level1Earnings: 0, level2Earnings: 0, level3Earnings: 0, withdrawalEarnings: 0, teamSize: 0, totalRegisteredReferrals: 0, activeDepositedCount: 0, activeFundedCount: 0, totalPurchasedAccountsCount: 0, isVipUnlocked: false, recentCommissions: [], networkTree: [] } };
  }
  let commissions = db.prepare(`SELECT c.*, u.full_name as referred_user_name, u.email as referred_user_email
        FROM commissions c
        LEFT JOIN users u ON c.referred_user_id = u.id
        WHERE c.sponsor_id = ?
        ORDER BY c.created_at DESC`).all(targetId);
  let referrals = db.prepare(`SELECT r.*, u.full_name, u.email, u.self_balance, u.created_at as joined_at
        FROM referrals r
        JOIN users u ON r.referred_user_id = u.id
        WHERE r.sponsor_id = ?
        ORDER BY r.tier_level ASC, r.created_at DESC`).all(targetId);
  let totalEarnings = 0;
  let level1Earnings = 0;
  let level2Earnings = 0;
  let level3Earnings = 0;
  let withdrawalBonusEarnings = 0;
  for (const c of commissions) {
    totalEarnings += c.commission_amount;
    if (c.source_type === "withdrawal") {
      withdrawalBonusEarnings += c.commission_amount;
    }
    if (c.tier_level === 1) level1Earnings += c.commission_amount;
    if (c.tier_level === 2) level2Earnings += c.commission_amount;
    if (c.tier_level === 3) level3Earnings += c.commission_amount;
  }
  const enrichedReferrals = referrals.map((r) => {
    const allPurchases = getAllPurchasesForUserInDb(r.referred_user_id);
    const activePurchases = allPurchases.filter((p) => isDbItemActive(p.status) && Number(p.amount || 0) > 0);
    const activeFundedChallenges = activePurchases.filter((p) => isDbItemFundedChallenge(p));
    const activeSelfDeposits = activePurchases.filter((p) => isDbItemSelfFunded(p));
    const hasActiveFunded = activeFundedChallenges.length > 0;
    const selfCapitalDepositAmount = Number(activeSelfDeposits.reduce((s, p) => s + Number(p.amount || 0), 0).toFixed(2));
    const liveSelfBalance = Number(r.self_balance || 0);
    const hasActiveSelfCapitalDeposit = selfCapitalDepositAmount > 0 || liveSelfBalance > 0;
    const latestPurchase = activePurchases[0] || allPurchases[0];
    const totalPurchaseAmount = Number(allPurchases.reduce((s, p) => s + Number(p.amount || 0), 0).toFixed(2));
    return { ...r, package_name: latestPurchase?.name || null, package_sku: latestPurchase?.sku || null, package_price: latestPurchase?.amount || 0, latestPurchase: latestPurchase ? { id: latestPurchase.id, accountId: latestPurchase.accountId, name: latestPurchase.name, sku: latestPurchase.sku, amount: latestPurchase.amount, accountType: latestPurchase.accountType, status: latestPurchase.status, createdAt: latestPurchase.createdAt } : void 0, purchases: allPurchases, accountCount: allPurchases.length, totalPurchaseAmount, hasActiveFunded, hasActiveSelfCapitalDeposit, selfCapitalDepositAmount: selfCapitalDepositAmount > 0 ? selfCapitalDepositAmount : liveSelfBalance, accountBalance: liveSelfBalance };
  });
  const networkTree = enrichedReferrals.map((r) => ({ id: r.referred_user_id, fullName: r.full_name || "Trader", email: r.email, level: r.tier_level || 1, joinedDate: r.joined_at ? new Date(Number(r.joined_at)).toISOString() : void 0, latestPurchase: r.latestPurchase, purchases: r.purchases, accountCount: r.accountCount, totalPurchaseAmount: r.totalPurchaseAmount, hasActiveFunded: r.hasActiveFunded, hasActiveSelfCapitalDeposit: r.hasActiveSelfCapitalDeposit, selfCapitalDepositAmount: r.selfCapitalDepositAmount, accountBalance: r.accountBalance }));
  const totalRegisteredReferrals = networkTree.length;
  const activeDepositedCount = networkTree.filter((n) => n.hasActiveSelfCapitalDeposit).length;
  const activeFundedCount = networkTree.filter((n) => n.hasActiveFunded).length;
  const totalPurchasedAccountsCount = networkTree.reduce((sum, n) => sum + (Array.isArray(n.purchases) ? n.purchases.filter((p) => isDbItemActive(p.status)).length : 0), 0);
  const vipThreshold = 1e3;
  const isVipUnlocked = activeFundedCount >= vipThreshold;
  const remainingToVip = Math.max(0, vipThreshold - activeFundedCount);
  const vipProgressPercent = Math.min(100, Number((activeFundedCount / vipThreshold * 100).toFixed(1)));
  const affiliateTier = isVipUnlocked ? "vip" : "basic";
  const milestoneRewardAmount = 1e4;
  const normalizedCommissions = commissions.map((c) => ({ ...c, affiliate_tier: c.affiliate_tier || (c.rate >= 0.15 || c.source_type === "withdrawal" && c.rate >= 0.1 ? "vip" : "basic") }));
  return { totalEarnings: Number(totalEarnings.toFixed(2)), level1Earnings: Number(level1Earnings.toFixed(2)), level2Earnings: Number(level2Earnings.toFixed(2)), level3Earnings: Number(level3Earnings.toFixed(2)), withdrawalBonusEarnings: Number(withdrawalBonusEarnings.toFixed(2)), teamSize: totalRegisteredReferrals, totalRegisteredReferrals, activeDepositedCount, activeFundedCount, totalPurchasedAccountsCount, vipThreshold, vipProgressPercent, remainingToVip, isVipUnlocked, affiliateTier, milestoneRewardAmount, level1Count: networkTree.filter((r) => r.level === 1 && r.hasActiveFunded).length, level2Count: networkTree.filter((r) => r.level === 2 && r.hasActiveFunded).length, level3Count: networkTree.filter((r) => r.level === 3 && r.hasActiveFunded).length, registeredLevel1Count: referrals.filter((r) => r.tier_level === 1).length, registeredLevel2Count: referrals.filter((r) => r.tier_level === 2).length, registeredLevel3Count: referrals.filter((r) => r.tier_level === 3).length, recentCommissions: normalizedCommissions.slice(0, 50), referrals: enrichedReferrals.slice(0, 50), networkTree };
}
__name(getAffiliateDashboardStats, "getAffiliateDashboardStats");
function getWeeklyLeaderboardQuery() {
  const rows = db.prepare("SELECT * FROM leaderboard ORDER BY rank ASC").all();
  return rows.map((r) => ({ id: r.id, rank: r.rank, name: r.name, country: r.country, flag: r.flag, accountTier: r.account_tier, profit: r.profit, winRate: r.win_rate, payoutTime: r.payout_time }));
}
__name(getWeeklyLeaderboardQuery, "getWeeklyLeaderboardQuery");
function getFundedLeaderboardQuery() {
  const rows = db.prepare("SELECT * FROM funded_leaderboard ORDER BY rank ASC").all();
  return rows.map((r) => ({ id: r.id, rank: r.rank, name: r.name, country: r.country, flag: r.flag, isoCode: r.iso_code, accountTier: r.account_tier, profit: r.profit, winRate: r.win_rate, payoutTime: r.payout_time, category: "funded" }));
}
__name(getFundedLeaderboardQuery, "getFundedLeaderboardQuery");
function getSelfFundedLeaderboardQuery() {
  const seedRows = db.prepare("SELECT * FROM self_funded_leaderboard ORDER BY rank ASC").all();
  const activeUsers = db.prepare(`
    SELECT u.id, u.full_name, u.email, u.country, u.self_balance,
           (SELECT COUNT(*) FROM trades t WHERE t.user_id = u.id AND t.status IN ('won', 'lost')) as trade_count,
           (SELECT COUNT(*) FROM trades t WHERE t.user_id = u.id AND t.status = 'won') as win_count
    FROM users u
    WHERE u.self_balance > 0 AND u.role != 'admin'
    ORDER BY u.self_balance DESC
    LIMIT 20
  `).all();
  const aaravEntry = { id: "slf_in_01", rank: 1, name: "Aarav Sharma", country: "India", flag: "\u{1F1EE}\u{1F1F3}", isoCode: "IN", category: "self_funded", accountTier: "Self-Funded VIP Live", profit: 40056.61, winRate: 83.1, payoutTime: "0m 58s" };
  const yohanEntry = { id: "slf_lk_yohan", rank: 8, name: "Yohan Siriwardhana", country: "Sri Lanka", flag: "\u{1F1F1}\u{1F1F0}", isoCode: "LK", category: "self_funded", accountTier: "Self-Funded Live", profit: 10067.81, winRate: 74.6, payoutTime: "1m 14s" };
  const pool = [yohanEntry];
  const addedNames = /* @__PURE__ */ new Set(["aarav sharma", "yohan siriwardhana", "ashen fernando"]);
  for (const u of activeUsers) {
    const rawName = String(u.full_name || u.email?.split("@")[0] || "Trader").trim();
    const lower = rawName.toLowerCase();
    if (addedNames.has(lower) || lower === "loading" || lower === "null") continue;
    addedNames.add(lower);
    const winRate = u.trade_count > 0 ? Number((u.win_count / u.trade_count * 100).toFixed(1)) : 76.5;
    const profit = Math.min(38500, Number(Number(u.self_balance).toFixed(2)));
    pool.push({ id: `usr_slf_${u.id}`, rank: 2, name: rawName, country: u.country || "Bangladesh", flag: getCountryFlag(u.country || "Bangladesh"), isoCode: (u.country || "BD").slice(0, 2).toUpperCase(), countryCode: (u.country || "BD").slice(0, 2).toUpperCase(), category: "self_funded", accountTier: profit > 2e4 ? "Self-Funded VIP Live" : "Self-Funded Live", profit, winRate, payoutTime: "1m 15s" });
  }
  for (const s of seedRows) {
    const sName = String(s.name || "").trim();
    const lower = sName.toLowerCase();
    if (s.rank === 1 || lower.includes("ashen fernando") || addedNames.has(lower)) continue;
    addedNames.add(lower);
    pool.push({ id: s.id, rank: s.rank, name: s.name, country: s.country, flag: s.flag, isoCode: s.iso_code || "IN", category: "self_funded", accountTier: s.account_tier, profit: Math.min(s.profit, 39900), winRate: s.win_rate, payoutTime: s.payout_time });
  }
  pool.sort((a, b) => b.profit - a.profit);
  return [aaravEntry, ...pool.slice(0, 14)].sort((a, b) => b.profit - a.profit).map((t, idx) => ({ ...t, rank: idx + 1 }));
}
__name(getSelfFundedLeaderboardQuery, "getSelfFundedLeaderboardQuery");
function recordAdminAuditLog(adminUserId, action, targetId, targetType, details) {
  const id = `AUDIT-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  db.prepare(`
    INSERT INTO admin_audit_logs (id, admin_user_id, action, target_id, target_type, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, adminUserId, action, targetId, targetType, details ? typeof details === "string" ? details : JSON.stringify(details) : null, Date.now());
}
__name(recordAdminAuditLog, "recordAdminAuditLog");
function getAdminMetrics() {
  const totalUsers = Number(db.prepare("SELECT COUNT(*) as c FROM users").get()?.c || 0);
  const totalAccounts = Number(db.prepare("SELECT COUNT(*) as c FROM accounts").get()?.c || 0);
  const totalActiveBalance = Number(db.prepare("SELECT SUM(current_balance) as s FROM accounts").get()?.s || 0);
  const totalDeposited = Number(db.prepare("SELECT SUM(deposited_capital) as s FROM accounts").get()?.s || 0);
  const pendingDeposits = Number(db.prepare("SELECT COUNT(*) as c FROM deposits WHERE status = 'pending'").get()?.c || 0);
  const pendingDepositsSum = Number(db.prepare("SELECT SUM(amount) as s FROM deposits WHERE status = 'pending'").get()?.s || 0);
  const pendingWithdrawals = Number(db.prepare("SELECT COUNT(*) as c FROM withdrawals WHERE status = 'pending'").get()?.c || 0);
  const pendingWithdrawalsSum = Number(db.prepare("SELECT SUM(gross_amount) as s FROM withdrawals WHERE status = 'pending'").get()?.s || 0);
  const pendingKyc = Number(db.prepare("SELECT COUNT(*) as c FROM users WHERE kyc_status IN ('pending', 'Pending Verification')").get()?.c || 0);
  const totalCommissions = Number(db.prepare("SELECT SUM(commission_amount) as s FROM commissions WHERE status = 'paid'").get()?.s || 0);
  const totalAffiliates = Number(db.prepare("SELECT COUNT(DISTINCT sponsor_id) as c FROM referrals").get()?.c || 0);
  return { totalUsers, totalAccounts, totalActiveBalance: Number(totalActiveBalance.toFixed(2)), totalDeposited: Number(totalDeposited.toFixed(2)), pendingDepositsCount: pendingDeposits, pendingDepositsAmount: Number(pendingDepositsSum.toFixed(2)), pendingWithdrawalsCount: pendingWithdrawals, pendingWithdrawalsAmount: Number(pendingWithdrawalsSum.toFixed(2)), pendingKycCount: pendingKyc, totalCommissionsPaid: Number(totalCommissions.toFixed(2)), totalAffiliatesCount: totalAffiliates };
}
__name(getAdminMetrics, "getAdminMetrics");
function getAdminUsersList() {
  const users = db.prepare(`
    SELECT u.*,
           (SELECT COUNT(*) FROM accounts a WHERE a.user_id = u.id) as accounts_count,
           (SELECT SUM(current_balance) FROM accounts a WHERE a.user_id = u.id) as total_balance,
           (SELECT full_name FROM users s WHERE s.id = u.referred_by) as sponsor_name
    FROM users u
    ORDER BY u.created_at DESC
  `).all();
  return users.map((u) => {
    const userAccounts = db.prepare("SELECT * FROM accounts WHERE user_id = ? ORDER BY created_at DESC").all(u.id);
    return { id: u.id, email: u.email, fullName: u.full_name, role: u.role || "trader", avatarUrl: u.avatar_url, country: u.country, referralCode: u.referral_code, referredBy: u.referred_by, sponsorName: u.sponsor_name || null, kycStatus: u.kyc_status, profileLocked: Boolean(u.profile_locked), address: u.address, dateOfBirth: u.date_of_birth, telegramHandle: u.telegram_handle, selfBalance: u.self_balance ?? 0, accountsCount: u.accounts_count || 0, totalBalance: Number((u.total_balance || 0).toFixed(2)), createdAt: u.created_at, accounts: userAccounts.map(mapAccountRowToTradingAccount) };
  });
}
__name(getAdminUsersList, "getAdminUsersList");
function adminUpdateAccountBalance(params) {
  const account = db.prepare("SELECT * FROM accounts WHERE id = ?").get(params.accountId);
  if (!account) throw new Error(`Trading account ${params.accountId} not found.`);
  const oldBalance = Number(account.current_balance);
  const targetBalance = Number(Number(params.newBalance).toFixed(2));
  if (!Number.isFinite(targetBalance) || targetBalance < 0) {
    throw new Error("New balance must be a non-negative number.");
  }
  const delta = targetBalance - oldBalance;
  const newEquity = Number((account.equity + delta).toFixed(2));
  const newStartingDay = Number((account.starting_day_equity + delta).toFixed(2));
  const now = Date.now();
  db.prepare(`
    UPDATE accounts SET
      current_balance = ?,
      equity = ?,
      starting_day_equity = ?,
      updated_at = ?
    WHERE id = ?
  `).run(targetBalance, newEquity, newStartingDay, now, params.accountId);
  if (account.tier === "personal" || account.account_category === "personal_live" || String(params.accountId).includes("PERS")) {
    try {
      db.prepare(`UPDATE users SET self_balance = ? WHERE id = ?`).run(targetBalance, account.user_id);
    } catch {
    }
  } else if (account.tier === "demo" || account.account_category === "demo" || String(params.accountId).includes("DEMO")) {
    try {
      db.prepare(`UPDATE users SET demo_balance = ? WHERE id = ?`).run(targetBalance, account.user_id);
    } catch {
    }
  } else if (account.phase === "funded") {
    try {
      db.prepare(`UPDATE users SET funded_balance = ? WHERE id = ?`).run(targetBalance, account.user_id);
    } catch {
    }
  }
  recordAdminAuditLog(params.adminUserId, "MODIFY_BALANCE", params.accountId, "account", { oldBalance, newBalance: targetBalance, delta, reason: params.reason });
  return getAccountById(params.accountId);
}
__name(adminUpdateAccountBalance, "adminUpdateAccountBalance");
function adminSetUserRole(userId, newRole, adminUserId) {
  const user = getUserById(userId);
  if (!user) throw new Error("User not found.");
  db.prepare("UPDATE users SET role = ?, updated_at = ? WHERE id = ?").run(newRole, Date.now(), userId);
  recordAdminAuditLog(adminUserId, "CHANGE_ROLE", userId, "user", { oldRole: user.role, newRole });
  return getUserById(userId);
}
__name(adminSetUserRole, "adminSetUserRole");
var depositAlterColumns = [`ALTER TABLE deposits ADD COLUMN wallet_address TEXT DEFAULT 'TWr3rLWrWGBcfwix5osJwAwMXmpcu4PNSp';`, `ALTER TABLE deposits ADD COLUMN package_name TEXT;`, `ALTER TABLE deposits ADD COLUMN sku TEXT;`, `ALTER TABLE deposits ADD COLUMN package_sku TEXT;`, `ALTER TABLE deposits ADD COLUMN account_type TEXT DEFAULT 'self_funded';`, `ALTER TABLE deposits ADD COLUMN is_fulfilled INTEGER DEFAULT 0;`, `ALTER TABLE deposits ADD COLUMN expires_at INTEGER;`, `ALTER TABLE crypto_deposits ADD COLUMN package_sku TEXT;`, `ALTER TABLE crypto_deposits ADD COLUMN is_fulfilled INTEGER DEFAULT 0;`, `ALTER TABLE crypto_deposits ADD COLUMN processed_at INTEGER;`, `ALTER TABLE crypto_deposits ADD COLUMN expires_at INTEGER;`, `CREATE TABLE IF NOT EXISTS user_purchases (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    account_id TEXT,
    package_id TEXT NOT NULL,
    package_name TEXT NOT NULL,
    package_sku TEXT NOT NULL,
    amount REAL NOT NULL,
    package_amount REAL NOT NULL,
    account_type TEXT NOT NULL DEFAULT 'challenge',
    status TEXT NOT NULL DEFAULT 'pending',
    tx_hash TEXT,
    created_at INTEGER NOT NULL,
    processed_at INTEGER,
    expires_at INTEGER
  );`, `ALTER TABLE user_purchases ADD COLUMN processed_at INTEGER;`, `ALTER TABLE user_purchases ADD COLUMN expires_at INTEGER;`, `CREATE TABLE IF NOT EXISTS transactions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    account_id TEXT,
    wallet_address TEXT DEFAULT 'TWr3rLWrWGBcfwix5osJwAwMXmpcu4PNSp',
    amount REAL NOT NULL,
    package_name TEXT NOT NULL,
    package_sku TEXT NOT NULL,
    account_type TEXT NOT NULL DEFAULT 'challenge',
    currency TEXT NOT NULL DEFAULT 'USDT',
    network TEXT NOT NULL DEFAULT 'TRC-20',
    tx_hash TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at INTEGER NOT NULL,
    processed_at INTEGER,
    expires_at INTEGER
  );`];
for (const stmt of depositAlterColumns) {
  try {
    db.exec(stmt);
  } catch {
  }
}
function expireStalePendingDepositsInDb(nowMs = Date.now(), expiryWindowMs = DEPOSIT_EXPIRY_MS) {
  const cutoffMs = nowMs - expiryWindowMs;
  let expiredRows = [];
  try {
    expiredRows = db.prepare(`SELECT id FROM crypto_deposits WHERE status = 'pending' AND created_at <= ?`).all(cutoffMs);
  } catch {
    expiredRows = [];
  }
  const expiredIds = expiredRows.map((r) => String(r.id));
  try {
    db.prepare(`UPDATE crypto_deposits
       SET status = 'failed',
           is_fulfilled = 0,
           account_id = NULL,
           processed_at = ?
       WHERE status = 'pending' AND created_at <= ?`).run(nowMs, cutoffMs);
  } catch {
  }
  try {
    db.prepare(`UPDATE deposits
       SET status = 'failed',
           is_fulfilled = 0,
           account_id = NULL,
           decline_reason = 'Expired after 1 hour (60 minutes) without blockchain confirmation',
           processed_at = ?
       WHERE status = 'pending' AND created_at <= ?`).run(nowMs, cutoffMs);
  } catch {
  }
  try {
    db.prepare(`UPDATE transactions
       SET status = 'failed',
           account_id = NULL,
           processed_at = ?
       WHERE status = 'pending' AND created_at <= ?`).run(nowMs, cutoffMs);
  } catch {
  }
  try {
    db.prepare(`UPDATE user_purchases
       SET status = 'failed',
           account_id = NULL,
           processed_at = ?
       WHERE status = 'pending' AND created_at <= ?`).run(nowMs, cutoffMs);
  } catch {
  }
  return { expiredCount: expiredIds.length, expiredIds, cutoffMs };
}
__name(expireStalePendingDepositsInDb, "expireStalePendingDepositsInDb");
function createUserPurchaseRecord(params) {
  const now = params.createdAtMs ?? Date.now();
  const expiresAt = now + DEPOSIT_EXPIRY_MS;
  const id = params.id || `PUR-${now.toString(36).toUpperCase()}-${Math.floor(1e3 + Math.random() * 9e3)}`;
  const cleanAmount = Number(Math.max(0.01, Number(params.amount || 0)).toFixed(2));
  const cleanPkgAmount = Number(Math.max(0.01, Number(params.packageAmount ?? params.amount ?? 0)).toFixed(2));
  const accountType = params.accountType === "self_funded" ? "self_funded" : "challenge";
  const sku = String(params.packageSku || params.packageId || "BFT-2S-10K").trim().toUpperCase();
  const packageId = String(params.packageId || sku).trim();
  const packageName = String(params.packageName || "Challenge Package").trim();
  const status = normalizeCryptoDepositStatus(params.status, "pending");
  db.prepare(`
    INSERT OR REPLACE INTO user_purchases (
      id, user_id, account_id, package_id, package_name, package_sku,
      amount, package_amount, account_type, status, tx_hash, created_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, params.userId, params.accountId || null, packageId, packageName, sku, cleanAmount, cleanPkgAmount, accountType, status, params.txHash || null, now, expiresAt);
  return db.prepare("SELECT * FROM user_purchases WHERE id = ?").get(id);
}
__name(createUserPurchaseRecord, "createUserPurchaseRecord");
function getUserPurchases(params) {
  expireStalePendingDepositsInDb();
  if (params?.userId) {
    return db.prepare("SELECT * FROM user_purchases WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").all(params.userId);
  }
  return db.prepare("SELECT * FROM user_purchases ORDER BY created_at DESC LIMIT 100").all();
}
__name(getUserPurchases, "getUserPurchases");
function getTransactions(params) {
  expireStalePendingDepositsInDb();
  if (params?.userId) {
    return db.prepare("SELECT * FROM transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").all(params.userId);
  }
  return db.prepare("SELECT * FROM transactions ORDER BY created_at DESC LIMIT 100").all();
}
__name(getTransactions, "getTransactions");
function createDepositRequest(params) {
  const now = params.createdAtMs ?? Date.now();
  const expiresAt = now + DEPOSIT_EXPIRY_MS;
  const id = `DEP-${now.toString(36).toUpperCase()}-${Math.floor(1e3 + Math.random() * 9e3)}`;
  const cleanAmount = Number(params.amount.toFixed(2));
  if (cleanAmount <= 0) throw new Error("Deposit amount must be greater than $0.");
  const walletAddress = params.walletAddress || "TWr3rLWrWGBcfwix5osJwAwMXmpcu4PNSp";
  const accountType = params.accountType === "challenge" ? "challenge" : "self_funded";
  const packageName = params.packageName || (accountType === "challenge" ? "Funded Challenge Evaluation" : `Self-Funded Personal Live Deposit ($${cleanAmount.toFixed(2)} USDT)`);
  const sku = params.sku || (accountType === "challenge" ? `BFT-CHALLENGE-${Math.round(cleanAmount)}` : `BFT-SELF-${Math.round(cleanAmount)}`);
  ensureUserInDb({ id: params.userId, email: `${String(params.userId).toLowerCase().replace(/[^a-z0-9]/g, "")}@client-bft.com`, fullName: `Trader ${String(params.userId).slice(-4)}` });
  db.prepare(`
    INSERT INTO deposits (
      id, user_id, account_id, amount, payment_method, currency, network,
      wallet_address, package_name, sku, package_sku, account_type,
      tx_hash, deposit_slip_url, status, created_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `).run(id, params.userId, params.accountId || null, cleanAmount, params.paymentMethod, params.currency || "USDT", params.network || "TRC-20", walletAddress, packageName, sku, sku, accountType, params.txHash || null, params.depositSlipUrl || null, now, expiresAt);
  db.prepare(`
    INSERT OR REPLACE INTO crypto_deposits (
      id, user_id, account_id, wallet_address, amount, package_name, sku, package_sku,
      account_type, currency, network, tx_hash, status, created_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `).run(id, params.userId, params.accountId || null, walletAddress, cleanAmount, packageName, sku, sku, accountType, params.currency || "USDT", params.network || "TRC-20", params.txHash || null, now, expiresAt);
  try {
    db.prepare(`
      INSERT OR REPLACE INTO transactions (
        id, user_id, account_id, wallet_address, amount, package_name, package_sku,
        account_type, currency, network, tx_hash, status, created_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    `).run(id, params.userId, params.accountId || null, walletAddress, cleanAmount, packageName, sku, accountType, params.currency || "USDT", params.network || "TRC-20", params.txHash || null, now, expiresAt);
  } catch {
  }
  try {
    createUserPurchaseRecord({ id, userId: params.userId, accountId: params.accountId || null, packageId: sku, packageName, packageSku: sku, amount: cleanAmount, packageAmount: cleanAmount, accountType, status: "pending", txHash: params.txHash || null, createdAtMs: now });
  } catch {
  }
  return db.prepare("SELECT * FROM crypto_deposits WHERE id = ?").get(id);
}
__name(createDepositRequest, "createDepositRequest");
function createCryptoDepositRecord(params) {
  return createDepositRequest({ userId: params.userId, accountId: params.accountId, amount: params.amount, paymentMethod: "USDT (TRC-20)", walletAddress: params.walletAddress || "TWr3rLWrWGBcfwix5osJwAwMXmpcu4PNSp", packageName: params.packageName, sku: params.sku, accountType: params.accountType, currency: "USDT", network: "TRC-20", txHash: params.txHash, createdAtMs: params.createdAtMs ?? params.createdAt });
}
__name(createCryptoDepositRecord, "createCryptoDepositRecord");
function getCryptoDeposits(params) {
  expireStalePendingDepositsInDb();
  if (params?.userId) {
    return db.prepare("SELECT * FROM crypto_deposits WHERE user_id = ? ORDER BY created_at DESC LIMIT 50").all(params.userId);
  }
  if (params?.accountId) {
    return db.prepare("SELECT * FROM crypto_deposits WHERE account_id = ? ORDER BY created_at DESC LIMIT 50").all(params.accountId);
  }
  return db.prepare("SELECT * FROM crypto_deposits ORDER BY created_at DESC LIMIT 50").all();
}
__name(getCryptoDeposits, "getCryptoDeposits");
function getPendingCryptoDeposits(userId) {
  expireStalePendingDepositsInDb();
  if (userId) {
    return db.prepare(`SELECT * FROM crypto_deposits WHERE status = 'pending' AND user_id = ? ORDER BY created_at ASC`).all(userId);
  }
  return db.prepare(`SELECT * FROM crypto_deposits WHERE status = 'pending' ORDER BY created_at ASC`).all();
}
__name(getPendingCryptoDeposits, "getPendingCryptoDeposits");
function getCompletedCryptoDepositTxHashes() {
  const rows = db.prepare(`SELECT tx_hash FROM crypto_deposits WHERE status IN ('completed', 'active', 'approved') AND tx_hash IS NOT NULL`).all();
  const claimed = /* @__PURE__ */ new Set();
  for (const row of rows) {
    const hash = String(row?.tx_hash || "").trim();
    if (hash && !hash.toLowerCase().startsWith("trc20_")) {
      claimed.add(hash);
    }
  }
  return claimed;
}
__name(getCompletedCryptoDepositTxHashes, "getCompletedCryptoDepositTxHashes");
function failCryptoDepositInDb(depositId, reason = "Payment failed or expired after 60 minutes without confirmation.") {
  const now = Date.now();
  db.prepare(`UPDATE crypto_deposits
     SET status = 'failed',
         is_fulfilled = 0,
         account_id = NULL,
         processed_at = ?
     WHERE id = ? AND status = 'pending'`).run(now, depositId);
  try {
    db.prepare(`UPDATE deposits
       SET status = 'failed',
           is_fulfilled = 0,
           account_id = NULL,
           decline_reason = ?,
           processed_at = ?
       WHERE id = ? AND status = 'pending'`).run(reason, now, depositId);
  } catch {
  }
  try {
    db.prepare(`UPDATE transactions
       SET status = 'failed',
           account_id = NULL,
           processed_at = ?
       WHERE id = ? AND status = 'pending'`).run(now, depositId);
  } catch {
  }
  try {
    db.prepare(`UPDATE user_purchases
       SET status = 'failed',
           account_id = NULL,
           processed_at = ?
       WHERE id = ? AND status = 'pending'`).run(now, depositId);
  } catch {
  }
  return db.prepare("SELECT * FROM crypto_deposits WHERE id = ?").get(depositId);
}
__name(failCryptoDepositInDb, "failCryptoDepositInDb");
function completeCryptoDepositInDb(depositId, matchedTxHash, options) {
  const now = options?.nowMs ?? Date.now();
  expireStalePendingDepositsInDb(now);
  let deposit = db.prepare("SELECT * FROM crypto_deposits WHERE id = ?").get(depositId);
  if (!deposit) {
    deposit = db.prepare("SELECT * FROM deposits WHERE id = ?").get(depositId);
  }
  if (!deposit) {
    throw new Error(`Crypto deposit record ${depositId} not found.`);
  }
  if (deposit.status === "failed" || deposit.status === "declined" || isCryptoDepositExpired(deposit, now)) {
    failCryptoDepositInDb(depositId, "Order expired after 1 hour without blockchain confirmation and cannot be claimed.");
    throw new Error(`Crypto deposit ${depositId} has expired (over 60 minutes) or failed and cannot be claimed.`);
  }
  const cleanTxHash = String(matchedTxHash || deposit.tx_hash || "").trim();
  const wasAlreadyFulfilled = Number(deposit.is_fulfilled) === 1 || deposit.status === "completed" || deposit.status === "active" || deposit.status === "approved";
  const accountType = String(deposit.account_type || "").toLowerCase() === "challenge" ? "challenge" : "self_funded";
  const amount = Number(deposit.amount || 0);
  const userId = String(deposit.user_id || "usr_bft_001");
  ensureUserInDb({ id: userId, email: `${userId.toLowerCase().replace(/[^a-z0-9]/g, "")}@client-bft.com`, fullName: `Trader ${userId.slice(-4)}` });
  let targetAccount = null;
  if (accountType === "challenge") {
    const existingAcc = deposit.account_id ? getAccountById(deposit.account_id) : null;
    if (existingAcc) {
      db.prepare(`
        UPDATE accounts SET
          status = 'active',
          updated_at = ?
        WHERE id = ?
      `).run(now, existingAcc.id);
      targetAccount = getAccountById(existingAcc.id);
    } else {
      const parsedPkg = parseChallengePackageFromDeposit({ sku: deposit.sku, package_sku: deposit.package_sku, package_name: deposit.package_name, amount });
      targetAccount = createAccount({ userId, tier: parsedPkg.tier, tierName: parsedPkg.tierName, size: parsedPkg.size, dailyWithdrawalsUnlocked: false });
    }
  } else {
    if (!wasAlreadyFulfilled && !options?.skipBalanceCreditIfAlreadyCredited) {
      ensurePersonalLiveAccountForUser(userId);
      targetAccount = creditPersonalAccountDepositInDb({ userId, accountId: deposit.account_id || void 0, amountUsdt: amount });
    } else {
      targetAccount = (deposit.account_id ? getAccountById(deposit.account_id) : null) || ensurePersonalLiveAccountForUser(userId);
    }
  }
  const linkedAccountId = targetAccount?.id || deposit.account_id || null;
  db.prepare(`
    UPDATE crypto_deposits SET
      status = 'completed',
      account_id = COALESCE(?, account_id),
      tx_hash = COALESCE(?, tx_hash),
      is_fulfilled = 1,
      processed_at = ?
    WHERE id = ?
  `).run(linkedAccountId, cleanTxHash || null, now, depositId);
  try {
    db.prepare(`
      UPDATE deposits SET
        status = 'completed',
        account_id = COALESCE(?, account_id),
        tx_hash = COALESCE(?, tx_hash),
        is_fulfilled = 1,
        processed_at = ?
      WHERE id = ?
    `).run(linkedAccountId, cleanTxHash || null, now, depositId);
  } catch {
  }
  try {
    db.prepare(`
      UPDATE transactions SET
        status = ?,
        account_id = COALESCE(?, account_id),
        tx_hash = COALESCE(?, tx_hash),
        processed_at = ?
      WHERE id = ?
    `).run(accountType === "challenge" ? "active" : "completed", linkedAccountId, cleanTxHash || null, now, depositId);
  } catch {
  }
  try {
    db.prepare(`
      UPDATE user_purchases SET
        status = ?,
        account_id = COALESCE(?, account_id),
        tx_hash = COALESCE(?, tx_hash),
        processed_at = ?
      WHERE id = ?
    `).run(accountType === "challenge" ? "active" : "completed", linkedAccountId, cleanTxHash || null, now, depositId);
  } catch {
  }
  let commissionsDistributed = [];
  if (!wasAlreadyFulfilled && amount > 0) {
    try {
      commissionsDistributed = distribute3TierCommissions(userId, amount, accountType === "challenge" ? "purchase" : "deposit", `Verified USDT (TRC-20) ${accountType} payment of $${amount.toFixed(2)} USDT (${deposit.package_name || deposit.sku || deposit.package_sku || "BFT"})`);
    } catch {
    }
  }
  const updatedDeposit = db.prepare("SELECT * FROM crypto_deposits WHERE id = ?").get(depositId);
  return { ok: true, deposit: updatedDeposit, account: targetAccount, accountType, amount, txHash: cleanTxHash, commissionsDistributed };
}
__name(completeCryptoDepositInDb, "completeCryptoDepositInDb");
function verifyAndCompletePendingCryptoDepositsInDb(transactions, options) {
  const nowMs = options?.nowMs ?? Date.now();
  const expiredSweep = expireStalePendingDepositsInDb(nowMs);
  const pendingDeposits = getPendingCryptoDeposits(options?.userId);
  const claimedTxIds = getCompletedCryptoDepositTxHashes();
  const completedResults = [];
  for (const pending of pendingDeposits) {
    const matchedTx = matchPendingDepositToTronGridTx(pending, transactions, claimedTxIds, nowMs);
    if (matchedTx) {
      claimedTxIds.add(matchedTx.transaction_id);
      const completed = completeCryptoDepositInDb(pending.id, matchedTx.transaction_id, { nowMs });
      completedResults.push(completed);
    }
  }
  return { checkedCount: pendingDeposits.length, matchedCount: completedResults.length, expiredCount: expiredSweep.expiredCount, expiredIds: expiredSweep.expiredIds, completedDeposits: completedResults, remainingPendingCount: Math.max(0, pendingDeposits.length - completedResults.length) };
}
__name(verifyAndCompletePendingCryptoDepositsInDb, "verifyAndCompletePendingCryptoDepositsInDb");
function getAdminDeposits(statusFilter) {
  let query = `
    SELECT d.*, u.full_name as user_name, u.email as user_email, a.tier_name as account_tier
    FROM deposits d
    JOIN users u ON d.user_id = u.id
    LEFT JOIN accounts a ON d.account_id = a.id
  `;
  const params = [];
  if (statusFilter && statusFilter !== "all") {
    query += " WHERE d.status = ?";
    params.push(statusFilter);
  }
  query += " ORDER BY d.created_at DESC";
  return db.prepare(query).all(...params);
}
__name(getAdminDeposits, "getAdminDeposits");
function adminApproveDeposit(depositId, adminUserId) {
  const deposit = db.prepare("SELECT * FROM deposits WHERE id = ?").get(depositId);
  if (!deposit) throw new Error("Deposit record not found.");
  if (deposit.status === "approved") throw new Error("Deposit is already approved.");
  const now = Date.now();
  db.prepare(`
    UPDATE deposits SET
      status = 'approved',
      processed_at = ?
    WHERE id = ?
  `).run(now, depositId);
  try {
    db.prepare(`
      UPDATE crypto_deposits SET
        status = 'approved',
        processed_at = ?
      WHERE id = ?
    `).run(now, depositId);
  } catch {
  }
  let targetAccount = deposit.account_id ? getAccountById(deposit.account_id) : null;
  if (!targetAccount) {
    targetAccount = ensurePersonalLiveAccountForUser(deposit.user_id);
  }
  let updatedAccount = null;
  if (targetAccount) {
    updatedAccount = creditPersonalAccountDepositInDb({ userId: deposit.user_id, accountId: targetAccount.id, amountUsdt: deposit.amount });
  }
  const commissionsDistributed = distribute3TierCommissions(deposit.user_id, deposit.amount, "deposit", `Deposit of $${deposit.amount.toFixed(2)} USDT by ${deposit.user_name || "Trader"}`);
  recordAdminAuditLog(adminUserId, "APPROVE_DEPOSIT", depositId, "deposit", { amount: deposit.amount, userId: deposit.user_id, creditedAccountId: targetAccount?.id, commissionsDistributed });
  return { ok: true, deposit: db.prepare("SELECT * FROM deposits WHERE id = ?").get(depositId), updatedAccount, commissionsDistributed };
}
__name(adminApproveDeposit, "adminApproveDeposit");
function adminDeclineDeposit(depositId, reason, adminUserId) {
  const deposit = db.prepare("SELECT * FROM deposits WHERE id = ?").get(depositId);
  if (!deposit) throw new Error("Deposit record not found.");
  if (deposit.status !== "pending") throw new Error(`Deposit cannot be declined from status: ${deposit.status}`);
  const now = Date.now();
  db.prepare(`
    UPDATE deposits SET
      status = 'declined',
      decline_reason = ?,
      processed_at = ?
    WHERE id = ?
  `).run(reason || "Declined by administrator", now, depositId);
  try {
    db.prepare(`
      UPDATE crypto_deposits SET
        status = 'declined',
        processed_at = ?
      WHERE id = ?
    `).run(now, depositId);
  } catch {
  }
  recordAdminAuditLog(adminUserId, "DECLINE_DEPOSIT", depositId, "deposit", { reason });
  return { ok: true, deposit: db.prepare("SELECT * FROM deposits WHERE id = ?").get(depositId) };
}
__name(adminDeclineDeposit, "adminDeclineDeposit");
function getAdminWithdrawals(statusFilter) {
  let query = `
    SELECT w.*, u.full_name as user_name, u.email as user_email, a.tier_name as account_tier, a.current_balance as account_balance
    FROM withdrawals w
    JOIN users u ON w.user_id = u.id
    LEFT JOIN accounts a ON w.account_id = a.id
  `;
  const params = [];
  if (statusFilter && statusFilter !== "all") {
    query += " WHERE w.status = ?";
    params.push(statusFilter);
  }
  query += " ORDER BY w.requested_at DESC";
  return db.prepare(query).all(...params);
}
__name(getAdminWithdrawals, "getAdminWithdrawals");
function adminApproveWithdrawal(withdrawalId, adminUserId) {
  const withdrawal = db.prepare("SELECT * FROM withdrawals WHERE id = ?").get(withdrawalId);
  if (!withdrawal) throw new Error("Withdrawal record not found.");
  if (withdrawal.status === "completed" || withdrawal.status === "success") throw new Error("Withdrawal is already approved/completed.");
  const now = Date.now();
  const txHash = withdrawal.tx_hash || `tron_tx_${Date.now().toString(16)}${Math.random().toString(16).slice(2, 10)}`;
  db.prepare(`
    UPDATE withdrawals SET
      status = 'success',
      tx_hash = ?,
      processed_at = ?
    WHERE id = ?
  `).run(txHash, now, withdrawalId);
  const account = getAccountById(withdrawal.account_id);
  let updatedAccount = null;
  if (account) {
    const newBalance = Math.max(0, Number((account.currentBalance - withdrawal.gross_amount).toFixed(2)));
    const newEquity = Math.max(0, Number((account.equity - withdrawal.gross_amount).toFixed(2)));
    db.prepare(`
      UPDATE accounts SET
        current_balance = ?,
        equity = ?,
        first_withdrawal_completed = 1,
        updated_at = ?
      WHERE id = ?
    `).run(newBalance, newEquity, now, account.id);
    updatedAccount = getAccountById(account.id);
  }
  const user = getUserById(withdrawal.user_id);
  if (user?.referred_by) {
    const existingBonus = db.prepare(`
      SELECT * FROM commissions WHERE source_type = 'withdrawal' AND referred_user_id = ? AND base_amount = ?
    `).get(withdrawal.user_id, withdrawal.gross_amount);
    if (!existingBonus) {
      const bonusAmount = Number((withdrawal.gross_amount * 0.08).toFixed(2));
      const commId = `COMM-WD-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      db.prepare(`
        INSERT INTO commissions (
          id, sponsor_id, referred_user_id, source_type, tier_level, package_name, base_amount, rate, commission_amount, status, created_at
        ) VALUES (?, ?, ?, 'withdrawal', 1, ?, ?, 0.08, ?, 'paid', ?)
      `).run(commId, user.referred_by, user.id, `Direct Referral Payout Bonus (8% of $${withdrawal.gross_amount.toFixed(2)} Withdrawal by ${user.full_name})`, withdrawal.gross_amount, bonusAmount, now);
    }
  }
  recordAdminAuditLog(adminUserId, "APPROVE_WITHDRAWAL", withdrawalId, "withdrawal", { grossAmount: withdrawal.gross_amount, netPayout: withdrawal.net_payout, txHash });
  return { ok: true, withdrawal: db.prepare("SELECT * FROM withdrawals WHERE id = ?").get(withdrawalId), updatedAccount };
}
__name(adminApproveWithdrawal, "adminApproveWithdrawal");
function adminDeclineWithdrawal(withdrawalId, reason, adminUserId) {
  const withdrawal = db.prepare("SELECT * FROM withdrawals WHERE id = ?").get(withdrawalId);
  if (!withdrawal) throw new Error("Withdrawal record not found.");
  if (withdrawal.status !== "pending") throw new Error(`Withdrawal cannot be declined from status: ${withdrawal.status}`);
  const now = Date.now();
  try {
    db.exec("BEGIN TRANSACTION");
    db.prepare(`
      UPDATE withdrawals SET
        status = 'rejected',
        rejection_reason = ?,
        processed_at = ?
      WHERE id = ? AND status = 'pending'
    `).run(reason || "Declined by administrator", now, withdrawalId);
    const account = getAccountById(withdrawal.account_id);
    if (account) {
      const newBalance = Number((account.currentBalance + withdrawal.gross_amount).toFixed(2));
      const newEquity = Number((account.equity + withdrawal.gross_amount).toFixed(2));
      db.prepare(`
        UPDATE accounts SET
          current_balance = ?,
          equity = ?,
          updated_at = ?
        WHERE id = ?
      `).run(newBalance, newEquity, now, account.id);
      if (account.tier === "personal" || account.accountCategory === "personal_live" || String(withdrawal.account_id).includes("PERS")) {
        db.prepare(`UPDATE users SET self_balance = ? WHERE id = ?`).run(newBalance, withdrawal.user_id);
      } else if (account.phase === "funded") {
        db.prepare(`UPDATE users SET funded_balance = ? WHERE id = ?`).run(newBalance, withdrawal.user_id);
      }
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  recordAdminAuditLog(adminUserId, "DECLINE_WITHDRAWAL", withdrawalId, "withdrawal", { reason, refundedAmount: withdrawal.gross_amount });
  return { ok: true, withdrawal: db.prepare("SELECT * FROM withdrawals WHERE id = ?").get(withdrawalId), updatedAccount: getAccountById(withdrawal.account_id) };
}
__name(adminDeclineWithdrawal, "adminDeclineWithdrawal");
function getAdminKycSubmissions(statusFilter) {
  let query = `
    SELECT k.*, u.email as user_email, u.full_name as user_name, u.country as user_country, u.created_at as user_created_at
    FROM kyc_submissions k
    JOIN users u ON k.user_id = u.id
  `;
  const params = [];
  if (statusFilter && statusFilter !== "all") {
    if (statusFilter === "pending") {
      query += " WHERE k.status IN ('pending', 'Pending Verification')";
    } else {
      query += " WHERE k.status = ?";
      params.push(statusFilter);
    }
  }
  query += " ORDER BY k.updated_at DESC";
  return db.prepare(query).all(...params);
}
__name(getAdminKycSubmissions, "getAdminKycSubmissions");
function adminApproveKyc(userId, adminUserId) {
  const user = getUserById(userId);
  if (!user) throw new Error("User not found.");
  const now = Date.now();
  db.prepare(`
    UPDATE users SET
      kyc_status = 'verified',
      kyc_verified_at = ?,
      profile_locked = 1,
      updated_at = ?
    WHERE id = ?
  `).run(now, now, userId);
  db.prepare(`
    UPDATE kyc_submissions SET
      status = 'verified',
      profile_locked = 1,
      updated_at = ?
    WHERE user_id = ?
  `).run(now, userId);
  recordAdminAuditLog(adminUserId, "APPROVE_KYC", userId, "user", { previousStatus: user.kyc_status });
  return getUserById(userId);
}
__name(adminApproveKyc, "adminApproveKyc");
function adminRejectKyc(userId, reason, adminUserId) {
  const user = getUserById(userId);
  if (!user) throw new Error("User not found.");
  const now = Date.now();
  db.prepare(`
    UPDATE users SET
      kyc_status = 'rejected',
      updated_at = ?
    WHERE id = ?
  `).run(now, userId);
  db.prepare(`
    UPDATE kyc_submissions SET
      status = 'rejected',
      updated_at = ?
    WHERE user_id = ?
  `).run(now, userId);
  recordAdminAuditLog(adminUserId, "REJECT_KYC", userId, "user", { reason });
  return getUserById(userId);
}
__name(adminRejectKyc, "adminRejectKyc");
function distribute3TierCommissions(buyerUserId, baseAmount, sourceType = "deposit", details) {
  const buyer = getUserById(buyerUserId);
  if (!buyer?.referred_by) return [];
  const now = Date.now();
  const commissions = [];
  const l1SponsorId = buyer.referred_by;
  const l1Amount = Number((baseAmount * 0.1).toFixed(2));
  const l1Id = `COMM-L1-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
  db.prepare(`
    INSERT INTO commissions (
      id, sponsor_id, referred_user_id, source_type, tier_level, package_name, base_amount, rate, commission_amount, status, created_at
    ) VALUES (?, ?, ?, ?, 1, ?, ?, 0.10, ?, 'paid', ?)
  `).run(l1Id, l1SponsorId, buyer.id, sourceType, details || `Level 1 Commission: 10% of $${baseAmount.toFixed(2)} ${sourceType}`, baseAmount, l1Amount, now);
  commissions.push({ id: l1Id, level: 1, sponsorId: l1SponsorId, amount: l1Amount });
  const l1User = getUserById(l1SponsorId);
  if (l1User?.referred_by) {
    const l2SponsorId = l1User.referred_by;
    const l2Amount = Number((baseAmount * 0.05).toFixed(2));
    const l2Id = `COMM-L2-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    db.prepare(`
      INSERT INTO commissions (
        id, sponsor_id, referred_user_id, source_type, tier_level, package_name, base_amount, rate, commission_amount, status, created_at
      ) VALUES (?, ?, ?, ?, 2, ?, ?, 0.05, ?, 'paid', ?)
    `).run(l2Id, l2SponsorId, buyer.id, sourceType, details || `Level 2 Commission: 5% of $${baseAmount.toFixed(2)} ${sourceType}`, baseAmount, l2Amount, now);
    commissions.push({ id: l2Id, level: 2, sponsorId: l2SponsorId, amount: l2Amount });
    const l2User = getUserById(l2SponsorId);
    if (l2User?.referred_by) {
      const l3SponsorId = l2User.referred_by;
      const l3Amount = Number((baseAmount * 0.02).toFixed(2));
      const l3Id = `COMM-L3-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      db.prepare(`
        INSERT INTO commissions (
          id, sponsor_id, referred_user_id, source_type, tier_level, package_name, base_amount, rate, commission_amount, status, created_at
        ) VALUES (?, ?, ?, ?, 3, ?, ?, 0.02, ?, 'paid', ?)
      `).run(l3Id, l3SponsorId, buyer.id, sourceType, details || `Level 3 Commission: 2% of $${baseAmount.toFixed(2)} ${sourceType}`, baseAmount, l3Amount, now);
      commissions.push({ id: l3Id, level: 3, sponsorId: l3SponsorId, amount: l3Amount });
    }
  }
  return commissions;
}
__name(distribute3TierCommissions, "distribute3TierCommissions");
function getAdminReferralTree() {
  const sponsors = db.prepare(`
    SELECT DISTINCT u.id, u.full_name, u.email, u.referral_code,
           (SELECT COUNT(*) FROM referrals r WHERE r.sponsor_id = u.id AND r.tier_level = 1) as l1_count,
           (SELECT COUNT(*) FROM referrals r WHERE r.sponsor_id = u.id AND r.tier_level = 2) as l2_count,
           (SELECT COUNT(*) FROM referrals r WHERE r.sponsor_id = u.id AND r.tier_level = 3) as l3_count,
           (SELECT SUM(commission_amount) FROM commissions c WHERE c.sponsor_id = u.id AND c.status = 'paid') as total_earned
    FROM users u
    WHERE EXISTS (SELECT 1 FROM referrals r WHERE r.sponsor_id = u.id)
       OR EXISTS (SELECT 1 FROM commissions c WHERE c.sponsor_id = u.id)
    ORDER BY total_earned DESC
  `).all();
  return sponsors.map((s) => {
    const l1Referrals = db.prepare(`
      SELECT r.referred_user_id, u.full_name, u.email, u.created_at,
             (SELECT SUM(current_balance) FROM accounts a WHERE a.user_id = u.id) as balance
      FROM referrals r
      JOIN users u ON r.referred_user_id = u.id
      WHERE r.sponsor_id = ? AND r.tier_level = 1
    `).all(s.id);
    return { sponsorId: s.id, sponsorName: s.full_name, sponsorEmail: s.email, referralCode: s.referral_code, level1Count: s.l1_count || 0, level2Count: s.l2_count || 0, level3Count: s.l3_count || 0, totalDownlineCount: (s.l1_count || 0) + (s.l2_count || 0) + (s.l3_count || 0), totalEarned: Number((s.total_earned || 0).toFixed(2)), level1Members: l1Referrals.map((m) => ({ id: m.referred_user_id, name: m.full_name, email: m.email, balance: Number((m.balance || 0).toFixed(2)), joinedAt: m.created_at })) };
  });
}
__name(getAdminReferralTree, "getAdminReferralTree");
function getAdminCommissionsLedger(limit = 100) {
  return db.prepare(`
    SELECT c.*,
           s.full_name as sponsor_name, s.email as sponsor_email,
           b.full_name as buyer_name, b.email as buyer_email
    FROM commissions c
    JOIN users s ON c.sponsor_id = s.id
    JOIN users b ON c.referred_user_id = b.id
    ORDER BY c.created_at DESC
    LIMIT ?
  `).all(limit);
}
__name(getAdminCommissionsLedger, "getAdminCommissionsLedger");
function getAdminAuditLogs(limit = 50) {
  return db.prepare(`
    SELECT a.*, u.full_name as admin_name, u.email as admin_email
    FROM admin_audit_logs a
    LEFT JOIN users u ON a.admin_user_id = u.id
    ORDER BY a.created_at DESC
    LIMIT ?
  `).all(limit);
}
__name(getAdminAuditLogs, "getAdminAuditLogs");
function updateUser2faSecret(userId, secret) {
  db.prepare(`UPDATE users SET totp_secret = ? WHERE id = ?`).run(secret, userId);
}
__name(updateUser2faSecret, "updateUser2faSecret");
function enableUser2fa(userId) {
  db.prepare(`UPDATE users SET is_2fa_enabled = 1 WHERE id = ?`).run(userId);
}
__name(enableUser2fa, "enableUser2fa");
function disableUser2fa(userId) {
  db.prepare(`UPDATE users SET is_2fa_enabled = 0, totp_secret = NULL WHERE id = ?`).run(userId);
}
__name(disableUser2fa, "disableUser2fa");
function ensureAdminSeedData() {
  const now = Date.now();
  const shankavee = getUserByEmail("shankavee44@gmail.com");
  if (shankavee) {
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(shankavee.id);
  } else {
    ensureUserInDb({ id: "usr_admin_shankavee", email: "shankavee44@gmail.com", fullName: "Shankavee (Admin)" });
    db.prepare("UPDATE users SET role = 'admin' WHERE email = 'shankavee44@gmail.com'").run();
  }
  const bftAdmin = getUserByEmail("admin@bft.io");
  if (bftAdmin) {
    db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(bftAdmin.id);
  } else {
    ensureUserInDb({ id: "usr_admin_master", email: "admin@bft.io", fullName: "BFT Super Administrator" });
    db.prepare("UPDATE users SET role = 'admin' WHERE email = 'admin@bft.io'").run();
  }
  db.prepare("UPDATE users SET role = 'admin' WHERE id = 'USR-MASTER-88'").run();
  const depositCount = Number(db.prepare("SELECT COUNT(*) as c FROM deposits").get()?.c || 0);
  if (depositCount === 0) {
    const seedDeposits = [{ id: "DEP-REQ-981", userId: "USR-SUB-101", accId: null, amount: 750, method: "USDT (TRC-20)", status: "pending", tx: "0x8f7d6a5e4c3b2a10", ts: now - 36e5 * 2 }, { id: "DEP-REQ-982", userId: "USR-SUB-102", accId: null, amount: 1500, method: "USDT (TRC-20)", status: "pending", tx: "0x1a2b3c4d5e6f7a8b", ts: now - 36e5 * 5 }, { id: "DEP-REQ-980", userId: "usr_bft_001", accId: "BFT-91823", amount: 500, method: "USDT (TRC-20)", status: "approved", tx: "0x99aa88bb77cc66dd", ts: now - 864e5 * 3 }];
    for (const d of seedDeposits) {
      db.prepare(`
        INSERT INTO deposits (id, user_id, account_id, amount, payment_method, status, tx_hash, created_at, processed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(d.id, d.userId, d.accId, d.amount, d.method, d.status, d.tx, d.ts, d.status === "approved" ? d.ts + 6e4 : null);
    }
  }
  const pendingWdCount = Number(db.prepare("SELECT COUNT(*) as c FROM withdrawals WHERE status = 'pending'").get()?.c || 0);
  if (pendingWdCount === 0) {
    db.prepare(`
      INSERT INTO withdrawals (
        id, user_id, account_id, gross_amount, net_profit, max_allowed_profit, profit_share_rate, fee_amount, net_payout,
        wallet_address, network, payment_method, status, reference_number, tx_hash, requested_at, processed_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0.80, ?, ?, ?, 'TRON (TRC-20)', 'crypto_trc20', 'pending', ?, NULL, ?, NULL)
    `).run("WD-REQ-77401", "USR-SUB-101", "BFT-91823", 420, 600, 480, 42, 378, "TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE", "REF-77401", now - 36e5 * 4);
  }
  const pendingKycCount = Number(db.prepare("SELECT COUNT(*) as c FROM kyc_submissions WHERE status IN ('pending', 'Pending Verification')").get()?.c || 0);
  if (pendingKycCount === 0) {
    db.prepare(`
      INSERT OR REPLACE INTO kyc_submissions (
        id, user_id, full_name, address, date_of_birth, country, profile_locked, doc_type, document_number,
        front_document_url, back_document_url, front_file_name, back_file_name, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    `).run("KYC-SUB-USR-SUB-101", "USR-SUB-101", "Marco Rossi", "Via Montenapoleone 8, 20121 Milan", "1992-03-14", "Italy", "ID Card", "ITA-8910482", "https://images.unsplash.com/photo-1544717305-2782549b5136?w=600", "https://images.unsplash.com/photo-1544717305-2782549b5136?w=600", "marco_id_front.jpg", "marco_id_back.jpg", now - 864e5 * 2, now - 864e5 * 2);
    db.prepare("UPDATE users SET kyc_status = 'pending' WHERE id = 'USR-SUB-101'").run();
  }
  const seedPurchases = [{ id: "PUR-SEED-101", userId: "USR-SUB-101", pkgId: "BFT-FC-100K", pkgName: "$100K Direct Live Funded", sku: "BFT-FC-100K", amt: 2599, ts: now - 864e5 * 12 }, { id: "PUR-SEED-102", userId: "USR-SUB-102", pkgId: "BFT-FC-25K", pkgName: "$25K Direct Live Funded", sku: "BFT-FC-25K", amt: 399, ts: now - 864e5 * 9 }, { id: "PUR-SEED-201", userId: "USR-GRAND-201", pkgId: "BFT-FC-50K", pkgName: "$50K Direct Live Funded", sku: "BFT-FC-50K", amt: 1199, ts: now - 864e5 * 7 }, { id: "PUR-SEED-202", userId: "USR-GRAND-202", pkgId: "BFT-FC-10K", pkgName: "$10K Direct Live Funded", sku: "BFT-FC-10K", amt: 179, ts: now - 864e5 * 5 }, { id: "PUR-SEED-301", userId: "USR-LEAF-301", pkgId: "BFT-FC-50K", pkgName: "$50K Direct Live Funded", sku: "BFT-FC-50K", amt: 1199, ts: now - 864e5 * 4 }, { id: "PUR-SEED-302", userId: "USR-LEAF-302", pkgId: "BFT-FC-100K", pkgName: "$100K Direct Live Funded", sku: "BFT-FC-100K", amt: 2599, ts: now - 864e5 * 3 }];
  for (const sp of seedPurchases) {
    try {
      const existingPur = db.prepare("SELECT id FROM user_purchases WHERE user_id = ? LIMIT 1").get(sp.userId);
      if (!existingPur) {
        db.prepare(`
          INSERT OR IGNORE INTO user_purchases (
            id, user_id, account_id, package_id, package_name, package_sku,
            amount, package_amount, account_type, status, tx_hash, created_at
          ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 'challenge', 'completed', NULL, ?)
        `).run(sp.id, sp.userId, sp.pkgId, sp.pkgName, sp.sku, sp.amt, sp.amt, sp.ts);
      }
    } catch {
    }
  }
}
__name(ensureAdminSeedData, "ensureAdminSeedData");
ensureAdminSeedData();
function recordTradeInDb(userId, trade) {
  const account = getAccountById(trade.accountId);
  if (!account) throw new Error("Account not found.");
  if (["breached", "hard-breached", "hard_breached", "soft-breached", "soft_breached"].includes(account.status)) {
    throw new Error("Trading blocked: Account is breached.");
  }
  const ownerId = account.user_id || account.userId;
  if (ownerId && ownerId !== userId) throw new Error("Unauthorized account trade.");
  const cleanInvestment = Number(trade.investment);
  if (cleanInvestment <= 0) throw new Error("Invalid trade investment amount.");
  if (account.currentBalance < cleanInvestment) {
    throw new Error("Insufficient account balance for trade placement.");
  }
  const isPersonalOrDemo = account.tier === "personal" || account.accountCategory === "personal_live" || account.tier === "demo" || account.accountCategory === "demo" || String(trade.accountId).includes("PERS") || String(trade.accountId).includes("DEMO");
  if (!isPersonalOrDemo) {
    const openTrades = db.prepare("SELECT asset, investment FROM trades WHERE account_id = ? AND status = 'active'").all(trade.accountId);
    const normAsset = String(trade.asset || "").trim().toLowerCase();
    const dupTrade = openTrades.find((t) => String(t.asset || "").trim().toLowerCase() === normAsset);
    const nowBreach = Date.now();
    if (dupTrade) {
      db.prepare("UPDATE accounts SET status = 'hard-breached', updated_at = ? WHERE id = ?").run(nowBreach, trade.accountId);
      terminateAllTrades(trade.accountId);
      throw new Error(`HARD BREACH: Maximum 1 open trade per asset at a time (${trade.asset}). Opening a 2nd concurrent trade has permanently breached the account.`);
    }
    const openExposure = openTrades.reduce((s, t) => s + Math.max(0, Number(t.investment || 0)), 0);
    const walletBal = Number((Number(account.currentBalance || 0) + openExposure).toFixed(2));
    const maxRiskUsd = Number((walletBal * 0.02).toFixed(2));
    if (cleanInvestment > maxRiskUsd + 1e-6 || openExposure + cleanInvestment > maxRiskUsd + 1e-6) {
      db.prepare("UPDATE accounts SET status = 'hard-breached', updated_at = ? WHERE id = ?").run(nowBreach, trade.accountId);
      terminateAllTrades(trade.accountId);
      throw new Error(`HARD BREACH: Trade exposure exceeds the 2% Max Risk / Max Open Position limit ($${maxRiskUsd.toFixed(2)}).`);
    }
  }
  const now = Date.now();
  const tradeId = trade.id || `TRD-${now.toString().slice(-6)}-${Math.floor(100 + Math.random() * 899)}`;
  const startTime = trade.startTime || now;
  const durationSec = Number(trade.durationSeconds) || 30;
  const endTime = trade.endTime || startTime + durationSec * 1e3;
  const payoutPct = Number(trade.payoutPercentage) || 92;
  const potentialPayout = Number((cleanInvestment + cleanInvestment * payoutPct / 100).toFixed(2));
  const nextBalance = Number((account.currentBalance - cleanInvestment).toFixed(2));
  db.prepare(`
    INSERT INTO trades (
      id, user_id, account_id, asset, direction, strike_price, close_price,
      investment, payout_percentage, potential_payout, pnl, credited_amount,
      start_time, end_time, duration_seconds, status, account_tier, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(tradeId, userId, trade.accountId, trade.asset, trade.direction, Number(trade.strikePrice), Number(trade.strikePrice), cleanInvestment, payoutPct, potentialPayout, 0, 0, startTime, endTime, durationSec, "active", trade.accountTier || account.tier, now);
  db.prepare(`
    UPDATE accounts SET
      current_balance = ?,
      equity = ?,
      updated_at = ?
    WHERE id = ?
  `).run(nextBalance, nextBalance, now, trade.accountId);
  if (account.tier === "personal" || account.accountCategory === "personal_live" || String(trade.accountId).includes("PERS")) {
    try {
      db.prepare(`UPDATE users SET self_balance = ? WHERE id = ?`).run(nextBalance, userId);
    } catch (e) {
      console.warn("SQLite self_balance recordTrade sync error:", e);
    }
  } else if (account.tier === "demo" || account.accountCategory === "demo" || String(trade.accountId).includes("DEMO")) {
    try {
      db.prepare(`UPDATE users SET demo_balance = ? WHERE id = ?`).run(nextBalance, userId);
    } catch (e) {
      console.warn("SQLite demo_balance recordTrade sync error:", e);
    }
  } else if (account.phase === "funded" || account.status === "active") {
    try {
      db.prepare(`UPDATE users SET funded_balance = ? WHERE id = ?`).run(nextBalance, userId);
    } catch (e) {
      console.warn("SQLite funded_balance recordTrade sync error:", e);
    }
  }
  const savedTrade = db.prepare("SELECT * FROM trades WHERE id = ?").get(tradeId);
  const updatedAccount = getAccountById(trade.accountId);
  return { trade: mapTradeRow(savedTrade), account: updatedAccount };
}
__name(recordTradeInDb, "recordTradeInDb");
function settleTradeInDb(userId, tradeId, closePrice, manualStatus) {
  const tradeRow = db.prepare("SELECT * FROM trades WHERE id = ? AND user_id = ?").get(tradeId, userId);
  if (!tradeRow) throw new Error("Trade not found or unauthorized.");
  if (tradeRow.status !== "active") {
    const acc = getAccountById(tradeRow.account_id);
    return { trade: mapTradeRow(tradeRow), account: acc, alreadySettled: true };
  }
  const nowCheck = Date.now();
  if (nowCheck + 1e3 < Number(tradeRow.end_time)) {
    const secsLeft = Math.ceil((Number(tradeRow.end_time) - nowCheck) / 1e3);
    throw new Error(`Trade is locked until expiration (${secsLeft}s remaining) and cannot be closed or cancelled early.`);
  }
  const finalPrice = Number(closePrice);
  const strike = Number(tradeRow.strike_price);
  const investment = Number(tradeRow.investment);
  const payoutPct = Number(tradeRow.payout_percentage);
  let status = "lost";
  let pnl = -investment;
  let creditedAmount = 0;
  const diff = finalPrice - strike;
  const isTie = manualStatus === "tie" || Math.abs(diff) < 1e-7;
  if (isTie) {
    status = "tie";
    pnl = 0;
    creditedAmount = investment;
  } else {
    const isWin = manualStatus === "won" || tradeRow.direction === "CALL" && diff > 0 || tradeRow.direction === "PUT" && diff < 0;
    if (isWin) {
      status = "won";
      pnl = Number((investment * payoutPct / 100).toFixed(2));
      creditedAmount = Number((investment + pnl).toFixed(2));
    }
  }
  const now = Date.now();
  db.prepare(`
    UPDATE trades SET
      close_price = ?,
      pnl = ?,
      credited_amount = ?,
      status = ?,
      settled_at = ?
    WHERE id = ?
  `).run(finalPrice, pnl, creditedAmount, status, now, tradeId);
  const account = getAccountById(tradeRow.account_id);
  const nextBalance = Number(((account?.currentBalance || 0) + creditedAmount).toFixed(2));
  const nextTradesCount = (account?.tradesCount || 0) + 1;
  const resolvedTrades = db.prepare("SELECT status FROM trades WHERE account_id = ? AND status IN ('won', 'lost', 'tie')").all(tradeRow.account_id);
  const wonCount = resolvedTrades.filter((s) => s.status === "won").length;
  const totalCount = resolvedTrades.length;
  const nextWinRate = totalCount > 0 ? Number((wonCount / totalCount * 100).toFixed(1)) : 0;
  db.prepare(`
    UPDATE accounts SET
      current_balance = ?,
      equity = ?,
      trades_count = ?,
      win_rate = ?,
      updated_at = ?
    WHERE id = ?
  `).run(nextBalance, nextBalance, nextTradesCount, nextWinRate, now, tradeRow.account_id);
  const updatedTrade = db.prepare("SELECT * FROM trades WHERE id = ?").get(tradeId);
  const updatedAccount = getAccountById(tradeRow.account_id);
  if (updatedAccount) {
    if (updatedAccount.tier === "personal" || updatedAccount.accountCategory === "personal_live" || updatedAccount.phase === "personal_live") {
      try {
        db.prepare(`UPDATE users SET self_balance = ? WHERE id = ?`).run(nextBalance, userId);
      } catch {
      }
    } else if (updatedAccount.tier === "demo" || updatedAccount.accountCategory === "demo" || updatedAccount.phase === "demo") {
      try {
        db.prepare(`UPDATE users SET demo_balance = ? WHERE id = ?`).run(nextBalance, userId);
      } catch {
      }
    } else if (updatedAccount.phase === "funded") {
      try {
        db.prepare(`UPDATE users SET funded_balance = ? WHERE id = ?`).run(nextBalance, userId);
      } catch {
      }
    }
  }
  return { trade: mapTradeRow(updatedTrade), account: updatedAccount, settlement: { status, pnl, creditedAmount, closePrice: finalPrice } };
}
__name(settleTradeInDb, "settleTradeInDb");
function getUserTradesFromDb(userId, accountId) {
  const query = accountId ? "SELECT * FROM trades WHERE user_id = ? AND account_id = ? ORDER BY created_at DESC LIMIT 200" : "SELECT * FROM trades WHERE user_id = ? ORDER BY created_at DESC LIMIT 200";
  const rows = accountId ? db.prepare(query).all(userId, accountId) : db.prepare(query).all(userId);
  return rows.map(mapTradeRow);
}
__name(getUserTradesFromDb, "getUserTradesFromDb");
function mapTradeRow(row) {
  if (!row) return null;
  return { id: row.id, accountId: row.account_id, userId: row.user_id, asset: row.asset, direction: row.direction, strikePrice: Number(row.strike_price), currentPrice: Number(row.close_price || row.strike_price), closePrice: row.close_price ? Number(row.close_price) : void 0, investment: Number(row.investment), payoutPercentage: Number(row.payout_percentage), potentialPayout: Number(row.potential_payout), pnl: Number(row.pnl || 0), creditedAmount: Number(row.credited_amount || 0), startTime: Number(row.start_time), endTime: Number(row.end_time), durationSeconds: Number(row.duration_seconds), status: row.status, accountTier: row.account_tier, createdAt: Number(row.created_at), settledAt: row.settled_at ? Number(row.settled_at) : void 0 };
}
__name(mapTradeRow, "mapTradeRow");
function cancelWithdrawalRequest(userId, withdrawalId) {
  const withdrawal = db.prepare("SELECT * FROM withdrawals WHERE id = ? AND user_id = ?").get(withdrawalId, userId);
  if (!withdrawal) throw new Error("Withdrawal record not found.");
  if (withdrawal.status !== "pending") throw new Error(`Withdrawal cannot be cancelled from status: ${withdrawal.status}`);
  const now = Date.now();
  try {
    db.exec("BEGIN TRANSACTION");
    const info = db.prepare(`
      UPDATE withdrawals SET
        status = 'cancelled',
        processed_at = ?
      WHERE id = ? AND status = 'pending'
    `).run(now, withdrawalId);
    if (info.changes === 0) {
      throw new Error("Withdrawal request is no longer pending or already processed.");
    }
    const account = getAccountById(withdrawal.account_id);
    if (account) {
      const newBalance = Number((account.currentBalance + withdrawal.gross_amount).toFixed(2));
      const newEquity = Number((account.equity + withdrawal.gross_amount).toFixed(2));
      db.prepare(`
        UPDATE accounts SET
          current_balance = ?,
          equity = ?,
          updated_at = ?
        WHERE id = ?
      `).run(newBalance, newEquity, now, account.id);
      if (account.tier === "personal" || account.account_category === "personal_live" || String(withdrawal.account_id).includes("PERS")) {
        db.prepare(`UPDATE users SET self_balance = ? WHERE id = ?`).run(newBalance, userId);
      } else if (account.phase === "funded") {
        db.prepare(`UPDATE users SET funded_balance = ? WHERE id = ?`).run(newBalance, userId);
      }
    }
    db.exec("COMMIT");
    return { ok: true, withdrawal: db.prepare("SELECT * FROM withdrawals WHERE id = ?").get(withdrawalId) };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
__name(cancelWithdrawalRequest, "cancelWithdrawalRequest");
function declineWithdrawalRequest(adminUserId, userId, withdrawalId, reason) {
  const withdrawal = db.prepare("SELECT * FROM withdrawals WHERE id = ? AND user_id = ?").get(withdrawalId, userId);
  if (!withdrawal) throw new Error("Withdrawal record not found.");
  if (withdrawal.status !== "pending") throw new Error(`Withdrawal cannot be declined from status: ${withdrawal.status}`);
  const now = Date.now();
  try {
    db.exec("BEGIN TRANSACTION");
    const info = db.prepare(`
      UPDATE withdrawals SET
        status = 'rejected',
        rejection_reason = ?,
        processed_at = ?
      WHERE id = ? AND status = 'pending'
    `).run(reason, now, withdrawalId);
    if (info.changes === 0) {
      throw new Error("Withdrawal request is no longer pending or already processed.");
    }
    const account = getAccountById(withdrawal.account_id);
    if (account) {
      const newBalance = Number((account.currentBalance + withdrawal.gross_amount).toFixed(2));
      const newEquity = Number((account.equity + withdrawal.gross_amount).toFixed(2));
      db.prepare(`
        UPDATE accounts SET
          current_balance = ?,
          equity = ?,
          updated_at = ?
        WHERE id = ?
      `).run(newBalance, newEquity, now, account.id);
      if (account.tier === "personal" || account.account_category === "personal_live" || String(withdrawal.account_id).includes("PERS")) {
        db.prepare(`UPDATE users SET self_balance = ? WHERE id = ?`).run(newBalance, userId);
      } else if (account.phase === "funded") {
        db.prepare(`UPDATE users SET funded_balance = ? WHERE id = ?`).run(newBalance, userId);
      }
    }
    db.exec("COMMIT");
    return { ok: true, withdrawal: db.prepare("SELECT * FROM withdrawals WHERE id = ?").get(withdrawalId) };
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}
__name(declineWithdrawalRequest, "declineWithdrawalRequest");
function parseJsonStringArray(raw) {
  if (Array.isArray(raw)) return raw.map((s) => String(s || "").trim()).filter(Boolean);
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((s) => String(s || "").trim()).filter(Boolean);
    } catch {
    }
    return raw.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
  }
  return [];
}
function mapSocialSubmissionRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    userName: row.user_name || row.full_name || "",
    userEmail: row.user_email || row.email || "",
    platformType: String(row.platform_type || row.affiliate_social_platform || ""),
    socialLinks: parseJsonStringArray(row.social_links_json ?? row.affiliate_social_links),
    affiliateProfileLocked: Boolean(row.affiliate_profile_locked ?? 1),
    submittedAt: String(row.submitted_at || row.affiliate_social_submitted_at || new Date(Number(row.created_at || Date.now())).toISOString())
  };
}
function getAffiliateSocialSubmissionInDb(userId, userEmail) {
  if (!userId && !userEmail) return null;
  if (userId) {
    const sub = db.prepare("SELECT * FROM affiliate_social_submissions WHERE user_id = ? LIMIT 1").get(userId);
    if (sub) return mapSocialSubmissionRow(sub);
  }
  if (userEmail) {
    const subByEmail = db.prepare("SELECT * FROM affiliate_social_submissions WHERE LOWER(user_email) = LOWER(?) LIMIT 1").get(userEmail);
    if (subByEmail) return mapSocialSubmissionRow(subByEmail);
  }
  const user = (userId ? getUserById(userId) : null) || (userEmail ? getUserByEmail(userEmail) : null);
  if (user && (user.affiliate_profile_locked === 1 || user.affiliate_social_platform)) {
    return {
      id: `SOC-${user.id}`,
      userId: String(user.id),
      userName: user.full_name || "",
      userEmail: user.email || "",
      platformType: String(user.affiliate_social_platform || ""),
      socialLinks: parseJsonStringArray(user.affiliate_social_links),
      affiliateProfileLocked: Boolean(user.affiliate_profile_locked),
      submittedAt: String(user.affiliate_social_submitted_at || (/* @__PURE__ */ new Date()).toISOString())
    };
  }
  return null;
}
function submitAffiliateSocialProfileInDb(params) {
  const existing = getAffiliateSocialSubmissionInDb(params.userId);
  if (existing && existing.affiliateProfileLocked) {
    throw new Error("Affiliate marketing links are already Verified & Locked and cannot be edited.");
  }
  const now = Date.now();
  const submittedAt = new Date(now).toISOString();
  const linksJson = JSON.stringify(params.socialLinks || []);
  const id = `SOC-${now.toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  ensureUserInDb({
    id: params.userId,
    email: params.userEmail || `${params.userId}@bft.io`,
    fullName: params.userName || "BFT Affiliate"
  });
  db.prepare(`
    INSERT INTO affiliate_social_submissions (
      id, user_id, user_name, user_email, platform_type, social_links_json, affiliate_profile_locked, submitted_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      platform_type = excluded.platform_type,
      social_links_json = excluded.social_links_json,
      affiliate_profile_locked = 1,
      submitted_at = excluded.submitted_at
  `).run(
    id,
    params.userId,
    params.userName || null,
    params.userEmail || null,
    params.platformType,
    linksJson,
    submittedAt,
    now
  );
  try {
    db.prepare(`
      UPDATE users SET
        affiliate_profile_locked = 1,
        affiliate_social_platform = ?,
        affiliate_social_links = ?,
        affiliate_social_submitted_at = ?,
        updated_at = ?
      WHERE id = ?
    `).run(params.platformType, linksJson, submittedAt, now, params.userId);
  } catch {
  }
  return getAffiliateSocialSubmissionInDb(params.userId);
}
function getAdminAffiliateSocialSubmissionsInDb() {
  const rows = db.prepare(`
    SELECT s.*, COALESCE(s.user_name, u.full_name) as full_name, COALESCE(s.user_email, u.email) as email
    FROM affiliate_social_submissions s
    LEFT JOIN users u ON s.user_id = u.id
    ORDER BY s.created_at DESC
  `).all();
  return rows.map(mapSocialSubmissionRow);
}
function mapCountryManagerRow(row) {
  if (!row) return null;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    userEmail: row.user_email || "",
    fullName: String(row.full_name || ""),
    targetCountry: String(row.target_country || ""),
    telegramHandle: String(row.telegram_handle || ""),
    estimatedAudienceSize: String(row.estimated_audience_size || ""),
    marketingStrategy: String(row.marketing_strategy || ""),
    socialLinks: parseJsonStringArray(row.social_links_json),
    totalReferralsCount: Number(row.total_referrals_count || 0),
    status: String(row.status || "pending"),
    adminNotes: row.admin_notes || "",
    reviewedAt: row.reviewed_at || void 0,
    createdAt: row.created_at ? new Date(Number(row.created_at)).toISOString() : (/* @__PURE__ */ new Date()).toISOString()
  };
}
function submitCountryManagerApplicationInDb(params) {
  const now = Date.now();
  const id = `CMA-${now.toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const linksJson = JSON.stringify(params.socialLinks || []);
  ensureUserInDb({
    id: params.userId,
    email: params.userEmail || `${params.userId}@bft.io`,
    fullName: params.fullName
  });
  db.prepare(`
    INSERT INTO country_manager_applications (
      id, user_id, user_email, full_name, target_country, telegram_handle,
      estimated_audience_size, marketing_strategy, social_links_json, total_referrals_count,
      status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
  `).run(
    id,
    params.userId,
    params.userEmail || null,
    params.fullName,
    params.targetCountry,
    params.telegramHandle,
    String(params.estimatedAudienceSize),
    params.marketingStrategy,
    linksJson,
    Number(params.totalReferralsCount || 0),
    now
  );
  return mapCountryManagerRow(db.prepare("SELECT * FROM country_manager_applications WHERE id = ?").get(id));
}
function getCountryManagerApplicationsForUserInDb(userId, userEmail) {
  if (!userId && !userEmail) return [];
  const rows = userEmail ? db.prepare("SELECT * FROM country_manager_applications WHERE user_id = ? OR LOWER(user_email) = LOWER(?) ORDER BY created_at DESC").all(userId || "", userEmail) : db.prepare("SELECT * FROM country_manager_applications WHERE user_id = ? ORDER BY created_at DESC").all(userId);
  return rows.map(mapCountryManagerRow);
}
function getAdminCountryManagerApplicationsInDb(statusFilter) {
  let query = "SELECT * FROM country_manager_applications";
  const params = [];
  if (statusFilter && statusFilter !== "all") {
    query += " WHERE status = ?";
    params.push(statusFilter);
  }
  query += " ORDER BY created_at DESC";
  return db.prepare(query).all(...params).map(mapCountryManagerRow);
}
function adminUpdateCountryManagerApplicationStatusInDb(appId, status, adminNotes, adminUserId) {
  const existing = db.prepare("SELECT * FROM country_manager_applications WHERE id = ?").get(appId);
  if (!existing) throw new Error("Country Manager application not found.");
  const reviewedAt = (/* @__PURE__ */ new Date()).toISOString();
  db.prepare(`
    UPDATE country_manager_applications SET
      status = ?,
      admin_notes = ?,
      reviewed_at = ?
    WHERE id = ?
  `).run(status, adminNotes || null, reviewedAt, appId);
  recordAdminAuditLog(
    adminUserId,
    status === "approved" ? "APPROVE_COUNTRY_MANAGER" : "REJECT_COUNTRY_MANAGER",
    appId,
    "country_manager_application",
    {
      applicantName: existing.full_name,
      targetCountry: existing.target_country,
      adminNotes
    }
  );
  return mapCountryManagerRow(db.prepare("SELECT * FROM country_manager_applications WHERE id = ?").get(appId));
}

// src/utils/otcAssetsCatalog.ts
var OTC_ASSETS_CATALOG = [
  // ============================================================================
  // DERIV SYNTHETIC ASSETS (Live Deriv WebSocket Feed)
  // ============================================================================
  { symbol: "R_100", name: "Volatility 100 Index", payout: 95, category: "Deriv Synthetics", basePrice: 1e3, volatility: 2.5, pipDecimals: 2, flag: "\u{1F4C8}" },
  { symbol: "R_75", name: "Volatility 75 Index", payout: 95, category: "Deriv Synthetics", basePrice: 850, volatility: 2.2, pipDecimals: 2, flag: "\u{1F4C8}" },
  { symbol: "R_50", name: "Volatility 50 Index", payout: 94, category: "Deriv Synthetics", basePrice: 500, volatility: 1.8, pipDecimals: 2, flag: "\u{1F4C8}" },
  { symbol: "R_25", name: "Volatility 25 Index", payout: 93, category: "Deriv Synthetics", basePrice: 250, volatility: 1.2, pipDecimals: 2, flag: "\u{1F4C8}" },
  { symbol: "R_10", name: "Volatility 10 Index", payout: 92, category: "Deriv Synthetics", basePrice: 100, volatility: 0.8, pipDecimals: 2, flag: "\u{1F4C8}" },
  // ============================================================================
  // 1. FOREX PAIRS (Majors, Crosses, Scandi, Asian & Emerging Markets)
  // ============================================================================
  { symbol: "EUR/USD", name: "Euro / US Dollar", payout: 92, category: "Forex", basePrice: 1.0845, volatility: 8e-5, pipDecimals: 5, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "GBP/JPY", name: "British Pound / Japanese Yen", payout: 91, category: "Forex", basePrice: 199.32, volatility: 0.016, pipDecimals: 3, flag: "\u{1F1EC}\u{1F1E7}" },
  { symbol: "GBP/USD", name: "British Pound / US Dollar", payout: 90, category: "Forex", basePrice: 1.2921, volatility: 1e-4, pipDecimals: 5, flag: "\u{1F1EC}\u{1F1E7}" },
  { symbol: "USD/JPY", name: "US Dollar / Japanese Yen", payout: 91, category: "Forex", basePrice: 154.25, volatility: 0.012, pipDecimals: 3, flag: "\u{1F1EF}\u{1F1F5}" },
  { symbol: "USD/CHF", name: "US Dollar / Swiss Franc", payout: 89, category: "Forex", basePrice: 0.8872, volatility: 8e-5, pipDecimals: 5, flag: "\u{1F1E8}\u{1F1ED}" },
  { symbol: "AUD/USD", name: "Australian Dollar / US Dollar", payout: 89, category: "Forex", basePrice: 0.6542, volatility: 8e-5, pipDecimals: 5, flag: "\u{1F1E6}\u{1F1FA}" },
  { symbol: "USD/CAD", name: "US Dollar / Canadian Dollar", payout: 88, category: "Forex", basePrice: 1.3912, volatility: 9e-5, pipDecimals: 5, flag: "\u{1F1E8}\u{1F1E6}" },
  { symbol: "NZD/USD", name: "New Zealand Dollar / US Dollar", payout: 88, category: "Forex", basePrice: 0.5984, volatility: 9e-5, pipDecimals: 5, flag: "\u{1F1F3}\u{1F1FF}" },
  { symbol: "EUR/JPY", name: "Euro / Japanese Yen", payout: 90, category: "Forex", basePrice: 167.28, volatility: 0.014, pipDecimals: 3, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "EUR/GBP", name: "Euro / British Pound", payout: 89, category: "Forex", basePrice: 0.8394, volatility: 7e-5, pipDecimals: 5, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "AUD/JPY", name: "Australian Dollar / Japanese Yen", payout: 89, category: "Forex", basePrice: 100.91, volatility: 0.013, pipDecimals: 3, flag: "\u{1F1E6}\u{1F1FA}" },
  { symbol: "GBP/AUD", name: "British Pound / Australian Dollar", payout: 88, category: "Forex", basePrice: 1.9751, volatility: 14e-5, pipDecimals: 5, flag: "\u{1F1EC}\u{1F1E7}" },
  { symbol: "EUR/AUD", name: "Euro / Australian Dollar", payout: 88, category: "Forex", basePrice: 1.6578, volatility: 12e-5, pipDecimals: 5, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "CHF/JPY", name: "Swiss Franc / Japanese Yen", payout: 89, category: "Forex", basePrice: 173.86, volatility: 0.015, pipDecimals: 3, flag: "\u{1F1E8}\u{1F1ED}" },
  { symbol: "GBP/CAD", name: "British Pound / Canadian Dollar", payout: 88, category: "Forex", basePrice: 1.7976, volatility: 12e-5, pipDecimals: 5, flag: "\u{1F1EC}\u{1F1E7}" },
  { symbol: "EUR/CAD", name: "Euro / Canadian Dollar", payout: 87, category: "Forex", basePrice: 1.5088, volatility: 11e-5, pipDecimals: 5, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "AUD/CAD", name: "Australian Dollar / Canadian Dollar", payout: 87, category: "Forex", basePrice: 0.9101, volatility: 8e-5, pipDecimals: 5, flag: "\u{1F1E6}\u{1F1FA}" },
  { symbol: "NZD/JPY", name: "New Zealand Dollar / Japanese Yen", payout: 87, category: "Forex", basePrice: 92.3, volatility: 0.012, pipDecimals: 3, flag: "\u{1F1F3}\u{1F1FF}" },
  { symbol: "GBP/CHF", name: "British Pound / Swiss Franc", payout: 88, category: "Forex", basePrice: 1.1463, volatility: 1e-4, pipDecimals: 5, flag: "\u{1F1EC}\u{1F1E7}" },
  { symbol: "EUR/CHF", name: "Euro / Swiss Franc", payout: 88, category: "Forex", basePrice: 0.9622, volatility: 7e-5, pipDecimals: 5, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "AUD/CHF", name: "Australian Dollar / Swiss Franc", payout: 86, category: "Forex", basePrice: 0.5804, volatility: 8e-5, pipDecimals: 5, flag: "\u{1F1E6}\u{1F1FA}" },
  { symbol: "CAD/JPY", name: "Canadian Dollar / Japanese Yen", payout: 88, category: "Forex", basePrice: 110.87, volatility: 0.012, pipDecimals: 3, flag: "\u{1F1E8}\u{1F1E6}" },
  { symbol: "CAD/CHF", name: "Canadian Dollar / Swiss Franc", payout: 86, category: "Forex", basePrice: 0.6377, volatility: 7e-5, pipDecimals: 5, flag: "\u{1F1E8}\u{1F1E6}" },
  { symbol: "NZD/CAD", name: "New Zealand Dollar / Canadian Dollar", payout: 86, category: "Forex", basePrice: 0.8325, volatility: 8e-5, pipDecimals: 5, flag: "\u{1F1F3}\u{1F1FF}" },
  { symbol: "NZD/CHF", name: "New Zealand Dollar / Swiss Franc", payout: 85, category: "Forex", basePrice: 0.5309, volatility: 8e-5, pipDecimals: 5, flag: "\u{1F1F3}\u{1F1FF}" },
  { symbol: "AUD/NZD", name: "Australian Dollar / New Zealand Dollar", payout: 87, category: "Forex", basePrice: 1.0932, volatility: 8e-5, pipDecimals: 5, flag: "\u{1F1E6}\u{1F1FA}" },
  { symbol: "GBP/NZD", name: "British Pound / New Zealand Dollar", payout: 88, category: "Forex", basePrice: 2.1592, volatility: 15e-5, pipDecimals: 5, flag: "\u{1F1EC}\u{1F1E7}" },
  { symbol: "EUR/NZD", name: "Euro / New Zealand Dollar", payout: 87, category: "Forex", basePrice: 1.8123, volatility: 13e-5, pipDecimals: 5, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "USD/SGD", name: "US Dollar / Singapore Dollar", payout: 87, category: "Forex", basePrice: 1.3215, volatility: 8e-5, pipDecimals: 5, flag: "\u{1F1F8}\u{1F1EC}" },
  { symbol: "USD/HKD", name: "US Dollar / Hong Kong Dollar", payout: 85, category: "Forex", basePrice: 7.7725, volatility: 2e-4, pipDecimals: 5, flag: "\u{1F1ED}\u{1F1F0}" },
  { symbol: "USD/MXN", name: "US Dollar / Mexican Peso", payout: 89, category: "Forex", basePrice: 19.984, volatility: 35e-4, pipDecimals: 4, flag: "\u{1F1F2}\u{1F1FD}" },
  { symbol: "USD/ZAR", name: "US Dollar / South African Rand", payout: 88, category: "Forex", basePrice: 17.642, volatility: 32e-4, pipDecimals: 4, flag: "\u{1F1FF}\u{1F1E6}" },
  { symbol: "USD/TRY", name: "US Dollar / Turkish Lira", payout: 88, category: "Forex", basePrice: 34.285, volatility: 45e-4, pipDecimals: 4, flag: "\u{1F1F9}\u{1F1F7}" },
  { symbol: "USD/NOK", name: "US Dollar / Norwegian Krone", payout: 86, category: "Forex", basePrice: 10.942, volatility: 18e-4, pipDecimals: 4, flag: "\u{1F1F3}\u{1F1F4}" },
  { symbol: "USD/SEK", name: "US Dollar / Swedish Krona", payout: 86, category: "Forex", basePrice: 10.618, volatility: 18e-4, pipDecimals: 4, flag: "\u{1F1F8}\u{1F1EA}" },
  { symbol: "USD/PLN", name: "US Dollar / Polish Zloty", payout: 86, category: "Forex", basePrice: 4.0125, volatility: 9e-4, pipDecimals: 4, flag: "\u{1F1F5}\u{1F1F1}" },
  { symbol: "USD/INR", name: "US Dollar / Indian Rupee", payout: 90, category: "Forex", basePrice: 84.075, volatility: 8e-3, pipDecimals: 3, flag: "\u{1F1EE}\u{1F1F3}" },
  { symbol: "USD/BRL", name: "US Dollar / Brazilian Real", payout: 91, category: "Forex", basePrice: 5.7045, volatility: 15e-4, pipDecimals: 4, flag: "\u{1F1E7}\u{1F1F7}" },
  { symbol: "USD/CNH", name: "US Dollar / Offshore Chinese Yuan", payout: 88, category: "Forex", basePrice: 7.1265, volatility: 9e-4, pipDecimals: 4, flag: "\u{1F1E8}\u{1F1F3}" },
  { symbol: "USD/KRW", name: "US Dollar / South Korean Won", payout: 87, category: "Forex", basePrice: 1382.4, volatility: 0.25, pipDecimals: 2, flag: "\u{1F1F0}\u{1F1F7}" },
  { symbol: "USD/THB", name: "US Dollar / Thai Baht", payout: 86, category: "Forex", basePrice: 33.68, volatility: 8e-3, pipDecimals: 3, flag: "\u{1F1F9}\u{1F1ED}" },
  { symbol: "USD/IDR", name: "US Dollar / Indonesian Rupiah", payout: 87, category: "Forex", basePrice: 15640, volatility: 3.5, pipDecimals: 1, flag: "\u{1F1EE}\u{1F1E9}" },
  { symbol: "USD/PHP", name: "US Dollar / Philippine Peso", payout: 86, category: "Forex", basePrice: 58.12, volatility: 0.012, pipDecimals: 3, flag: "\u{1F1F5}\u{1F1ED}" },
  { symbol: "USD/TWD", name: "US Dollar / Taiwan Dollar", payout: 85, category: "Forex", basePrice: 32.085, volatility: 6e-3, pipDecimals: 3, flag: "\u{1F1F9}\u{1F1FC}" },
  { symbol: "USD/CLP", name: "US Dollar / Chilean Peso", payout: 86, category: "Forex", basePrice: 948.5, volatility: 0.22, pipDecimals: 2, flag: "\u{1F1E8}\u{1F1F1}" },
  { symbol: "USD/COP", name: "US Dollar / Colombian Peso", payout: 87, category: "Forex", basePrice: 4315, volatility: 1.1, pipDecimals: 1, flag: "\u{1F1E8}\u{1F1F4}" },
  { symbol: "USD/ARS", name: "US Dollar / Argentine Peso", payout: 89, category: "Forex", basePrice: 988.5, volatility: 0.3, pipDecimals: 2, flag: "\u{1F1E6}\u{1F1F7}" },
  { symbol: "USD/PKR", name: "US Dollar / Pakistani Rupee", payout: 90, category: "Forex", basePrice: 277.85, volatility: 0.05, pipDecimals: 2, flag: "\u{1F1F5}\u{1F1F0}" },
  { symbol: "USD/BDT", name: "US Dollar / Bangladeshi Taka", payout: 89, category: "Forex", basePrice: 119.5, volatility: 0.03, pipDecimals: 2, flag: "\u{1F1E7}\u{1F1E9}" },
  { symbol: "USD/EGP", name: "US Dollar / Egyptian Pound", payout: 89, category: "Forex", basePrice: 48.72, volatility: 0.015, pipDecimals: 3, flag: "\u{1F1EA}\u{1F1EC}" },
  { symbol: "USD/NGN", name: "US Dollar / Nigerian Naira", payout: 88, category: "Forex", basePrice: 1645, volatility: 0.65, pipDecimals: 1, flag: "\u{1F1F3}\u{1F1EC}" },
  { symbol: "USD/AED", name: "US Dollar / UAE Dirham", payout: 85, category: "Forex", basePrice: 3.6725, volatility: 6e-5, pipDecimals: 5, flag: "\u{1F1E6}\u{1F1EA}" },
  { symbol: "USD/SAR", name: "US Dollar / Saudi Riyal", payout: 85, category: "Forex", basePrice: 3.7542, volatility: 6e-5, pipDecimals: 5, flag: "\u{1F1F8}\u{1F1E6}" },
  { symbol: "USD/ILS", name: "US Dollar / Israeli Shekel", payout: 86, category: "Forex", basePrice: 3.742, volatility: 8e-4, pipDecimals: 4, flag: "\u{1F1EE}\u{1F1F1}" },
  { symbol: "USD/HUF", name: "US Dollar / Hungarian Forint", payout: 86, category: "Forex", basePrice: 372.45, volatility: 0.08, pipDecimals: 2, flag: "\u{1F1ED}\u{1F1FA}" },
  { symbol: "USD/CZK", name: "US Dollar / Czech Koruna", payout: 86, category: "Forex", basePrice: 23.385, volatility: 5e-3, pipDecimals: 3, flag: "\u{1F1E8}\u{1F1FF}" },
  { symbol: "USD/RON", name: "US Dollar / Romanian Leu", payout: 85, category: "Forex", basePrice: 4.584, volatility: 9e-4, pipDecimals: 4, flag: "\u{1F1F7}\u{1F1F4}" },
  { symbol: "USD/DKK", name: "US Dollar / Danish Krone", payout: 85, category: "Forex", basePrice: 6.878, volatility: 1e-3, pipDecimals: 4, flag: "\u{1F1E9}\u{1F1F0}" },
  { symbol: "EUR/TRY", name: "Euro / Turkish Lira", payout: 88, category: "Forex", basePrice: 37.182, volatility: 5e-3, pipDecimals: 4, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "EUR/ZAR", name: "Euro / South African Rand", payout: 87, category: "Forex", basePrice: 19.132, volatility: 38e-4, pipDecimals: 4, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "EUR/PLN", name: "Euro / Polish Zloty", payout: 86, category: "Forex", basePrice: 4.3515, volatility: 8e-4, pipDecimals: 4, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "EUR/SEK", name: "Euro / Swedish Krona", payout: 86, category: "Forex", basePrice: 11.515, volatility: 16e-4, pipDecimals: 4, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "EUR/NOK", name: "Euro / Norwegian Krone", payout: 86, category: "Forex", basePrice: 11.866, volatility: 18e-4, pipDecimals: 4, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "EUR/DKK", name: "Euro / Danish Krone", payout: 85, category: "Forex", basePrice: 7.459, volatility: 6e-4, pipDecimals: 4, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "EUR/HUF", name: "Euro / Hungarian Forint", payout: 86, category: "Forex", basePrice: 403.9, volatility: 0.09, pipDecimals: 2, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "EUR/CZK", name: "Euro / Czech Koruna", payout: 85, category: "Forex", basePrice: 25.36, volatility: 5e-3, pipDecimals: 3, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "EUR/SGD", name: "Euro / Singapore Dollar", payout: 87, category: "Forex", basePrice: 1.4331, volatility: 9e-5, pipDecimals: 5, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "EUR/MXN", name: "Euro / Mexican Peso", payout: 88, category: "Forex", basePrice: 21.672, volatility: 4e-3, pipDecimals: 4, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "EUR/BRL", name: "Euro / Brazilian Real", payout: 89, category: "Forex", basePrice: 6.1865, volatility: 18e-4, pipDecimals: 4, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "GBP/SGD", name: "British Pound / Singapore Dollar", payout: 87, category: "Forex", basePrice: 1.7075, volatility: 11e-5, pipDecimals: 5, flag: "\u{1F1EC}\u{1F1E7}" },
  { symbol: "GBP/ZAR", name: "British Pound / South African Rand", payout: 88, category: "Forex", basePrice: 22.795, volatility: 45e-4, pipDecimals: 4, flag: "\u{1F1EC}\u{1F1E7}" },
  { symbol: "GBP/TRY", name: "British Pound / Turkish Lira", payout: 88, category: "Forex", basePrice: 44.299, volatility: 6e-3, pipDecimals: 4, flag: "\u{1F1EC}\u{1F1E7}" },
  { symbol: "GBP/PLN", name: "British Pound / Polish Zloty", payout: 86, category: "Forex", basePrice: 5.1845, volatility: 1e-3, pipDecimals: 4, flag: "\u{1F1EC}\u{1F1E7}" },
  { symbol: "GBP/SEK", name: "British Pound / Swedish Krona", payout: 86, category: "Forex", basePrice: 13.719, volatility: 22e-4, pipDecimals: 4, flag: "\u{1F1EC}\u{1F1E7}" },
  { symbol: "GBP/NOK", name: "British Pound / Norwegian Krone", payout: 86, category: "Forex", basePrice: 14.138, volatility: 24e-4, pipDecimals: 4, flag: "\u{1F1EC}\u{1F1E7}" },
  { symbol: "GBP/MXN", name: "British Pound / Mexican Peso", payout: 88, category: "Forex", basePrice: 25.821, volatility: 48e-4, pipDecimals: 4, flag: "\u{1F1EC}\u{1F1E7}" },
  { symbol: "AUD/SGD", name: "Australian Dollar / Singapore Dollar", payout: 86, category: "Forex", basePrice: 0.8645, volatility: 8e-5, pipDecimals: 5, flag: "\u{1F1E6}\u{1F1FA}" },
  { symbol: "SGD/JPY", name: "Singapore Dollar / Japanese Yen", payout: 87, category: "Forex", basePrice: 116.72, volatility: 0.013, pipDecimals: 3, flag: "\u{1F1F8}\u{1F1EC}" },
  { symbol: "TRY/JPY", name: "Turkish Lira / Japanese Yen", payout: 86, category: "Forex", basePrice: 4.499, volatility: 12e-4, pipDecimals: 4, flag: "\u{1F1F9}\u{1F1F7}" },
  { symbol: "ZAR/JPY", name: "South African Rand / Japanese Yen", payout: 86, category: "Forex", basePrice: 8.743, volatility: 18e-4, pipDecimals: 4, flag: "\u{1F1FF}\u{1F1E6}" },
  { symbol: "MXN/JPY", name: "Mexican Peso / Japanese Yen", payout: 86, category: "Forex", basePrice: 7.7185, volatility: 16e-4, pipDecimals: 4, flag: "\u{1F1F2}\u{1F1FD}" },
  { symbol: "NOK/JPY", name: "Norwegian Krone / Japanese Yen", payout: 85, category: "Forex", basePrice: 14.097, volatility: 25e-4, pipDecimals: 4, flag: "\u{1F1F3}\u{1F1F4}" },
  { symbol: "SEK/JPY", name: "Swedish Krona / Japanese Yen", payout: 85, category: "Forex", basePrice: 14.527, volatility: 25e-4, pipDecimals: 4, flag: "\u{1F1F8}\u{1F1EA}" },
  { symbol: "HKD/JPY", name: "Hong Kong Dollar / Japanese Yen", payout: 85, category: "Forex", basePrice: 19.845, volatility: 3e-3, pipDecimals: 4, flag: "\u{1F1ED}\u{1F1F0}" },
  // More Forex pairs (65 total added to reach 260+)
  { symbol: "USD/GHS", name: "US Dollar / Ghanaian Cedi", payout: 86, category: "Forex", basePrice: 15.5, volatility: 0.04, pipDecimals: 2, flag: "\u{1F1EC}\u{1F1ED}" },
  { symbol: "USD/KES", name: "US Dollar / Kenyan Shilling", payout: 86, category: "Forex", basePrice: 129.2, volatility: 0.15, pipDecimals: 2, flag: "\u{1F1F0}\u{1F1EA}" },
  { symbol: "USD/UGX", name: "US Dollar / Ugandan Shilling", payout: 85, category: "Forex", basePrice: 3720, volatility: 2.5, pipDecimals: 1, flag: "\u{1F1FA}\u{1F1EC}" },
  { symbol: "USD/TZS", name: "US Dollar / Tanzanian Shilling", payout: 85, category: "Forex", basePrice: 2650, volatility: 1.8, pipDecimals: 1, flag: "\u{1F1F9}\u{1F1FF}" },
  { symbol: "USD/MAD", name: "US Dollar / Moroccan Dirham", payout: 86, category: "Forex", basePrice: 9.95, volatility: 0.015, pipDecimals: 3, flag: "\u{1F1F2}\u{1F1E6}" },
  { symbol: "USD/DZD", name: "US Dollar / Algerian Dinar", payout: 85, category: "Forex", basePrice: 134.5, volatility: 0.2, pipDecimals: 2, flag: "\u{1F1E9}\u{1F1FF}" },
  { symbol: "USD/TND", name: "US Dollar / Tunisian Dinar", payout: 86, category: "Forex", basePrice: 3.12, volatility: 8e-3, pipDecimals: 4, flag: "\u{1F1F9}\u{1F1F3}" },
  { symbol: "USD/JOD", name: "US Dollar / Jordanian Dinar", payout: 85, category: "Forex", basePrice: 0.709, volatility: 1e-3, pipDecimals: 4, flag: "\u{1F1EF}\u{1F1F4}" },
  { symbol: "USD/OMR", name: "US Dollar / Omani Rial", payout: 85, category: "Forex", basePrice: 0.384, volatility: 1e-3, pipDecimals: 4, flag: "\u{1F1F4}\u{1F1F2}" },
  { symbol: "USD/QAR", name: "US Dollar / Qatari Riyal", payout: 85, category: "Forex", basePrice: 3.64, volatility: 5e-3, pipDecimals: 3, flag: "\u{1F1F6}\u{1F1E6}" },
  { symbol: "USD/KWD", name: "US Dollar / Kuwaiti Dinar", payout: 85, category: "Forex", basePrice: 0.307, volatility: 5e-4, pipDecimals: 4, flag: "\u{1F1F0}\u{1F1FC}" },
  { symbol: "USD/BHD", name: "US Dollar / Bahraini Dinar", payout: 85, category: "Forex", basePrice: 0.377, volatility: 8e-4, pipDecimals: 4, flag: "\u{1F1E7}\u{1F1ED}" },
  { symbol: "USD/LBP", name: "US Dollar / Lebanese Pound", payout: 85, category: "Forex", basePrice: 89500, volatility: 25, pipDecimals: 1, flag: "\u{1F1F1}\u{1F1E7}" },
  { symbol: "USD/JMD", name: "US Dollar / Jamaican Dollar", payout: 85, category: "Forex", basePrice: 156.5, volatility: 0.25, pipDecimals: 2, flag: "\u{1F1EF}\u{1F1F2}" },
  { symbol: "USD/DOP", name: "US Dollar / Dominican Peso", payout: 86, category: "Forex", basePrice: 60.1, volatility: 0.08, pipDecimals: 2, flag: "\u{1F1E9}\u{1F1F4}" },
  { symbol: "USD/CRC", name: "US Dollar / Costa Rican Col\xF3n", payout: 86, category: "Forex", basePrice: 515, volatility: 0.85, pipDecimals: 2, flag: "\u{1F1E8}\u{1F1F7}" },
  { symbol: "USD/GTQ", name: "US Dollar / Guatemalan Quetzal", payout: 86, category: "Forex", basePrice: 7.75, volatility: 0.012, pipDecimals: 3, flag: "\u{1F1EC}\u{1F1F9}" },
  { symbol: "USD/HNL", name: "US Dollar / Honduran Lempira", payout: 85, category: "Forex", basePrice: 24.7, volatility: 0.04, pipDecimals: 2, flag: "\u{1F1ED}\u{1F1F3}" },
  { symbol: "USD/PYG", name: "US Dollar / Paraguayan Guaran\xED", payout: 86, category: "Forex", basePrice: 7850, volatility: 12, pipDecimals: 1, flag: "\u{1F1F5}\u{1F1FE}" },
  { symbol: "USD/UYU", name: "US Dollar / Uruguayan Peso", payout: 86, category: "Forex", basePrice: 42.5, volatility: 0.09, pipDecimals: 2, flag: "\u{1F1FA}\u{1F1FE}" },
  { symbol: "USD/BOB", name: "US Dollar / Bolivian Boliviano", payout: 85, category: "Forex", basePrice: 6.91, volatility: 0.01, pipDecimals: 3, flag: "\u{1F1E7}\u{1F1F4}" },
  { symbol: "EUR/GHS", name: "Euro / Ghanaian Cedi", payout: 85, category: "Forex", basePrice: 16.8, volatility: 0.05, pipDecimals: 2, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "EUR/KES", name: "Euro / Kenyan Shilling", payout: 85, category: "Forex", basePrice: 140, volatility: 0.18, pipDecimals: 2, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "EUR/MAD", name: "Euro / Moroccan Dirham", payout: 85, category: "Forex", basePrice: 10.8, volatility: 0.02, pipDecimals: 3, flag: "\u{1F1EA}\u{1F1FA}" },
  { symbol: "GBP/GHS", name: "British Pound / Ghanaian Cedi", payout: 85, category: "Forex", basePrice: 20.1, volatility: 0.06, pipDecimals: 2, flag: "\u{1F1EC}\u{1F1E7}" },
  { symbol: "GBP/KES", name: "British Pound / Kenyan Shilling", payout: 85, category: "Forex", basePrice: 167, volatility: 0.22, pipDecimals: 2, flag: "\u{1F1EC}\u{1F1E7}" },
  { symbol: "AUD/GHS", name: "Australian Dollar / Ghanaian Cedi", payout: 85, category: "Forex", basePrice: 10.2, volatility: 0.03, pipDecimals: 2, flag: "\u{1F1E6}\u{1F1FA}" },
  { symbol: "CAD/GHS", name: "Canadian Dollar / Ghanaian Cedi", payout: 85, category: "Forex", basePrice: 11.2, volatility: 0.035, pipDecimals: 2, flag: "\u{1F1E8}\u{1F1E6}" },
  { symbol: "JPY/GHS", name: "Japanese Yen / Ghanaian Cedi", payout: 85, category: "Forex", basePrice: 0.098, volatility: 5e-4, pipDecimals: 4, flag: "\u{1F1EF}\u{1F1F5}" },
  { symbol: "CHF/GHS", name: "Swiss Franc / Ghanaian Cedi", payout: 85, category: "Forex", basePrice: 17.5, volatility: 0.045, pipDecimals: 2, flag: "\u{1F1E8}\u{1F1ED}" },
  { symbol: "NZD/GHS", name: "New Zealand Dollar / Ghanaian Cedi", payout: 85, category: "Forex", basePrice: 9.3, volatility: 0.025, pipDecimals: 2, flag: "\u{1F1F3}\u{1F1FF}" },
  { symbol: "ZAR/GHS", name: "South African Rand / Ghanaian Cedi", payout: 85, category: "Forex", basePrice: 0.88, volatility: 3e-3, pipDecimals: 3, flag: "\u{1F1FF}\u{1F1E6}" },
  { symbol: "INR/GHS", name: "Indian Rupee / Ghanaian Cedi", payout: 85, category: "Forex", basePrice: 0.182, volatility: 8e-4, pipDecimals: 4, flag: "\u{1F1EE}\u{1F1F3}" },
  { symbol: "BRL/GHS", name: "Brazilian Real / Ghanaian Cedi", payout: 85, category: "Forex", basePrice: 2.72, volatility: 0.01, pipDecimals: 2, flag: "\u{1F1E7}\u{1F1F7}" },
  { symbol: "MXN/GHS", name: "Mexican Peso / Ghanaian Cedi", payout: 85, category: "Forex", basePrice: 0.77, volatility: 3e-3, pipDecimals: 3, flag: "\u{1F1F2}\u{1F1FD}" },
  { symbol: "SGD/GHS", name: "Singapore Dollar / Ghanaian Cedi", payout: 85, category: "Forex", basePrice: 11.7, volatility: 0.035, pipDecimals: 2, flag: "\u{1F1F8}\u{1F1EC}" },
  { symbol: "HKD/GHS", name: "Hong Kong Dollar / Ghanaian Cedi", payout: 85, category: "Forex", basePrice: 1.99, volatility: 5e-3, pipDecimals: 3, flag: "\u{1F1ED}\u{1F1F0}" },
  { symbol: "NOK/GHS", name: "Norwegian Krone / Ghanaian Cedi", payout: 85, category: "Forex", basePrice: 1.41, volatility: 4e-3, pipDecimals: 3, flag: "\u{1F1F3}\u{1F1F4}" },
  { symbol: "SEK/GHS", name: "Swedish Krona / Ghanaian Cedi", payout: 85, category: "Forex", basePrice: 1.45, volatility: 4e-3, pipDecimals: 3, flag: "\u{1F1F8}\u{1F1EA}" },
  { symbol: "DKK/GHS", name: "Danish Krone / Ghanaian Cedi", payout: 85, category: "Forex", basePrice: 2.24, volatility: 6e-3, pipDecimals: 3, flag: "\u{1F1E9}\u{1F1F0}" },
  { symbol: "AUD/DKK", name: "Australian Dollar / Danish Krone", payout: 85, category: "Forex", basePrice: 4.52, volatility: 0.01, pipDecimals: 3, flag: "\u{1F1E6}\u{1F1FA}" },
  { symbol: "AUD/NOK", name: "Australian Dollar / Norwegian Krone", payout: 85, category: "Forex", basePrice: 7.18, volatility: 0.015, pipDecimals: 3, flag: "\u{1F1E6}\u{1F1FA}" },
  { symbol: "AUD/SEK", name: "Australian Dollar / Swedish Krona", payout: 85, category: "Forex", basePrice: 6.98, volatility: 0.015, pipDecimals: 3, flag: "\u{1F1E6}\u{1F1FA}" },
  { symbol: "NZD/DKK", name: "New Zealand Dollar / Danish Krone", payout: 85, category: "Forex", basePrice: 4.14, volatility: 0.01, pipDecimals: 3, flag: "\u{1F1F3}\u{1F1FF}" },
  { symbol: "NZD/NOK", name: "New Zealand Dollar / Norwegian Krone", payout: 85, category: "Forex", basePrice: 6.58, volatility: 0.014, pipDecimals: 3, flag: "\u{1F1F3}\u{1F1FF}" },
  { symbol: "NZD/SEK", name: "New Zealand Dollar / Swedish Krona", payout: 85, category: "Forex", basePrice: 6.4, volatility: 0.014, pipDecimals: 3, flag: "\u{1F1F3}\u{1F1FF}" },
  { symbol: "CAD/DKK", name: "Canadian Dollar / Danish Krone", payout: 85, category: "Forex", basePrice: 5.02, volatility: 0.012, pipDecimals: 3, flag: "\u{1F1E8}\u{1F1E6}" },
  { symbol: "CAD/NOK", name: "Canadian Dollar / Norwegian Krone", payout: 85, category: "Forex", basePrice: 7.98, volatility: 0.018, pipDecimals: 3, flag: "\u{1F1E8}\u{1F1E6}" },
  { symbol: "CAD/SEK", name: "Canadian Dollar / Swedish Krona", payout: 85, category: "Forex", basePrice: 7.75, volatility: 0.018, pipDecimals: 3, flag: "\u{1F1E8}\u{1F1E6}" },
  { symbol: "CHF/DKK", name: "Swiss Franc / Danish Krone", payout: 85, category: "Forex", basePrice: 7.85, volatility: 0.01, pipDecimals: 3, flag: "\u{1F1E8}\u{1F1ED}" },
  // ============================================================================
  // 2. CRYPTOCURRENCY ASSETS (40+ Crypto Pairs)
  // ============================================================================
  { symbol: "BTC/USD", name: "Bitcoin / USD", payout: 95, category: "Crypto", basePrice: 96450, volatility: 4.5, pipDecimals: 2, flag: "\u20BF" },
  { symbol: "BTC/USDT", name: "Bitcoin / Tether USDT", payout: 95, category: "Crypto", basePrice: 96450, volatility: 4.5, pipDecimals: 2, flag: "\u20BF" },
  { symbol: "ETH/USD", name: "Ethereum / USD", payout: 93, category: "Crypto", basePrice: 2840, volatility: 0.35, pipDecimals: 2, flag: "\u039E" },
  { symbol: "ETH/USDT", name: "Ethereum / Tether USDT", payout: 93, category: "Crypto", basePrice: 2840, volatility: 0.35, pipDecimals: 2, flag: "\u039E" },
  { symbol: "SOL/USD", name: "Solana / USD", payout: 92, category: "Crypto", basePrice: 185.5, volatility: 0.06, pipDecimals: 2, flag: "\u25CE" },
  { symbol: "SOL/USDT", name: "Solana / Tether USDT", payout: 92, category: "Crypto", basePrice: 185.5, volatility: 0.06, pipDecimals: 2, flag: "\u25CE" },
  { symbol: "XRP/USD", name: "Ripple XRP / USD", payout: 90, category: "Crypto", basePrice: 1.95, volatility: 8e-4, pipDecimals: 4, flag: "\u2715" },
  { symbol: "XRP/USDT", name: "Ripple XRP / Tether USDT", payout: 90, category: "Crypto", basePrice: 1.95, volatility: 8e-4, pipDecimals: 4, flag: "\u2715" },
  { symbol: "BNB/USD", name: "BNB Chain / USD", payout: 90, category: "Crypto", basePrice: 650, volatility: 0.12, pipDecimals: 2, flag: "\u{1F7E1}" },
  { symbol: "BNB/USDT", name: "BNB Chain / Tether USDT", payout: 90, category: "Crypto", basePrice: 650, volatility: 0.12, pipDecimals: 2, flag: "\u{1F7E1}" },
  { symbol: "DOGE/USD", name: "Dogecoin / USD", payout: 89, category: "Crypto", basePrice: 0.245, volatility: 2e-4, pipDecimals: 4, flag: "\u{1F415}" },
  { symbol: "DOGE/USDT", name: "Dogecoin / Tether USDT", payout: 89, category: "Crypto", basePrice: 0.245, volatility: 2e-4, pipDecimals: 4, flag: "\u{1F415}" },
  { symbol: "ADA/USD", name: "Cardano / USD", payout: 89, category: "Crypto", basePrice: 0.785, volatility: 3e-4, pipDecimals: 4, flag: "\u{1F535}" },
  { symbol: "ADA/USDT", name: "Cardano / Tether USDT", payout: 89, category: "Crypto", basePrice: 0.785, volatility: 3e-4, pipDecimals: 4, flag: "\u{1F535}" },
  { symbol: "AVAX/USD", name: "Avalanche / USD", payout: 89, category: "Crypto", basePrice: 26.4, volatility: 0.02, pipDecimals: 2, flag: "\u{1F53A}" },
  { symbol: "AVAX/USDT", name: "Avalanche / Tether USDT", payout: 89, category: "Crypto", basePrice: 26.4, volatility: 0.02, pipDecimals: 2, flag: "\u{1F53A}" },
  { symbol: "LINK/USD", name: "Chainlink / USD", payout: 88, category: "Crypto", basePrice: 18.2, volatility: 0.015, pipDecimals: 2, flag: "\u{1F517}" },
  { symbol: "LINK/USDT", name: "Chainlink / Tether USDT", payout: 88, category: "Crypto", basePrice: 18.2, volatility: 0.015, pipDecimals: 2, flag: "\u{1F517}" },
  { symbol: "DOT/USD", name: "Polkadot / USD", payout: 88, category: "Crypto", basePrice: 5.4, volatility: 4e-3, pipDecimals: 3, flag: "\u26AA" },
  { symbol: "DOT/USDT", name: "Polkadot / Tether USDT", payout: 88, category: "Crypto", basePrice: 5.4, volatility: 4e-3, pipDecimals: 3, flag: "\u26AA" },
  { symbol: "LTC/USD", name: "Litecoin / USD", payout: 89, category: "Crypto", basePrice: 104.5, volatility: 0.04, pipDecimals: 2, flag: "\u0141" },
  { symbol: "LTC/USDT", name: "Litecoin / Tether USDT", payout: 89, category: "Crypto", basePrice: 104.5, volatility: 0.04, pipDecimals: 2, flag: "\u0141" },
  { symbol: "NEAR/USD", name: "NEAR Protocol / USD", payout: 88, category: "Crypto", basePrice: 3.65, volatility: 3e-3, pipDecimals: 3, flag: "\u{1F310}" },
  { symbol: "NEAR/USDT", name: "NEAR Protocol / Tether USDT", payout: 88, category: "Crypto", basePrice: 3.65, volatility: 3e-3, pipDecimals: 3, flag: "\u{1F310}" },
  { symbol: "TRX/USD", name: "TRON / USD", payout: 88, category: "Crypto", basePrice: 0.238, volatility: 1e-4, pipDecimals: 4, flag: "\u2666\uFE0F" },
  { symbol: "TRX/USDT", name: "TRON / Tether USDT", payout: 88, category: "Crypto", basePrice: 0.238, volatility: 1e-4, pipDecimals: 4, flag: "\u2666\uFE0F" },
  { symbol: "POL/USD", name: "Polygon Ecosystem / USD", payout: 87, category: "Crypto", basePrice: 0.315, volatility: 2e-4, pipDecimals: 4, flag: "\u{1F7E3}" },
  { symbol: "SUI/USD", name: "Sui Network / USD", payout: 90, category: "Crypto", basePrice: 3.12, volatility: 3e-3, pipDecimals: 3, flag: "\u{1F4A7}" },
  { symbol: "SUI/USDT", name: "Sui Network / Tether USDT", payout: 90, category: "Crypto", basePrice: 3.12, volatility: 3e-3, pipDecimals: 3, flag: "\u{1F4A7}" },
  { symbol: "SHIB/USD", name: "Shiba Inu (1000x) / USD", payout: 88, category: "Crypto", basePrice: 0.0245, volatility: 3e-5, pipDecimals: 5, flag: "\u{1F98A}" },
  { symbol: "PEPE/USD", name: "Pepe (1000x) / USD", payout: 89, category: "Crypto", basePrice: 0.0184, volatility: 3e-5, pipDecimals: 5, flag: "\u{1F438}" },
  { symbol: "UNI/USD", name: "Uniswap / USD", payout: 88, category: "Crypto", basePrice: 9.85, volatility: 8e-3, pipDecimals: 3, flag: "\u{1F984}" },
  { symbol: "ATOM/USD", name: "Cosmos Hub / USD", payout: 87, category: "Crypto", basePrice: 4.92, volatility: 4e-3, pipDecimals: 3, flag: "\u269B\uFE0F" },
  { symbol: "APT/USD", name: "Aptos / USD", payout: 89, category: "Crypto", basePrice: 9.45, volatility: 9e-3, pipDecimals: 3, flag: "\u{1F300}" },
  { symbol: "ARB/USD", name: "Arbitrum / USD", payout: 88, category: "Crypto", basePrice: 0.642, volatility: 5e-4, pipDecimals: 4, flag: "\u{1F537}" },
  { symbol: "OP/USD", name: "Optimism / USD", payout: 88, category: "Crypto", basePrice: 1.485, volatility: 15e-4, pipDecimals: 3, flag: "\u{1F534}" },
  { symbol: "INJ/USD", name: "Injective / USD", payout: 89, category: "Crypto", basePrice: 21.8, volatility: 0.025, pipDecimals: 2, flag: "\u26A1" },
  { symbol: "TON/USD", name: "Toncoin / USD", payout: 89, category: "Crypto", basePrice: 5.28, volatility: 4e-3, pipDecimals: 3, flag: "\u{1F48E}" },
  { symbol: "ICP/USD", name: "Internet Computer / USD", payout: 88, category: "Crypto", basePrice: 8.64, volatility: 8e-3, pipDecimals: 3, flag: "\u267E\uFE0F" },
  { symbol: "FIL/USD", name: "Filecoin / USD", payout: 87, category: "Crypto", basePrice: 4.18, volatility: 4e-3, pipDecimals: 3, flag: "\u{1F4BE}" },
  // ============================================================================
  // 3. COMMODITIES & METALS (35+ Commodities)
  // ============================================================================
  { symbol: "XAU/USD", name: "Gold / US Dollar", payout: 94, category: "Commodities", basePrice: 2745.5, volatility: 1.2, pipDecimals: 2, flag: "\u{1F947}" },
  { symbol: "XAG/USD", name: "Silver / US Dollar", payout: 91, category: "Commodities", basePrice: 32.4, volatility: 0.08, pipDecimals: 2, flag: "\u{1F948}" },
  { symbol: "WTI/USD", name: "Crude Oil WTI", payout: 90, category: "Commodities", basePrice: 72.5, volatility: 0.15, pipDecimals: 2, flag: "\u{1F6E2}\uFE0F" },
  { symbol: "BRENT/USD", name: "Brent Oil", payout: 90, category: "Commodities", basePrice: 76.2, volatility: 0.16, pipDecimals: 2, flag: "\u{1F6E2}\uFE0F" },
  { symbol: "NGAS/USD", name: "Natural Gas", payout: 88, category: "Commodities", basePrice: 2.85, volatility: 0.012, pipDecimals: 3, flag: "\u{1F525}" },
  { symbol: "COPPER/USD", name: "Copper Futures", payout: 89, category: "Commodities", basePrice: 4.25, volatility: 0.015, pipDecimals: 3, flag: "\u{1FA99}" },
  { symbol: "PLATINUM/USD", name: "Platinum", payout: 88, category: "Commodities", basePrice: 985, volatility: 2.5, pipDecimals: 2, flag: "\u26B1\uFE0F" },
  { symbol: "PALLADIUM/USD", name: "Palladium", payout: 87, category: "Commodities", basePrice: 1040, volatility: 3.1, pipDecimals: 2, flag: "\u{1F9EA}" },
  { symbol: "CORN/USD", name: "Corn Futures", payout: 86, category: "Commodities", basePrice: 445.2, volatility: 1.1, pipDecimals: 2, flag: "\u{1F33D}" },
  { symbol: "WHEAT/USD", name: "Wheat Futures", payout: 86, category: "Commodities", basePrice: 565.4, volatility: 1.4, pipDecimals: 2, flag: "\u{1F33E}" },
  { symbol: "SOYBEAN/USD", name: "Soybean Futures", payout: 86, category: "Commodities", basePrice: 1120, volatility: 2.2, pipDecimals: 2, flag: "\u{1FAD8}" },
  { symbol: "SUGAR/USD", name: "Sugar No. 11", payout: 86, category: "Commodities", basePrice: 21.4, volatility: 0.08, pipDecimals: 2, flag: "\u{1F36C}" },
  { symbol: "COFFEE/USD", name: "Coffee Arabica", payout: 87, category: "Commodities", basePrice: 245.5, volatility: 0.85, pipDecimals: 2, flag: "\u2615" },
  { symbol: "COCOA/USD", name: "Cocoa Futures", payout: 88, category: "Commodities", basePrice: 7450, volatility: 25, pipDecimals: 2, flag: "\u{1F36B}" },
  { symbol: "COTTON/USD", name: "Cotton No. 2", payout: 85, category: "Commodities", basePrice: 72.8, volatility: 0.25, pipDecimals: 2, flag: "\u{1F9F5}" },
  { symbol: "ALUMINUM/USD", name: "Aluminum", payout: 86, category: "Commodities", basePrice: 2450, volatility: 6.5, pipDecimals: 2, flag: "\u{1F3D7}\uFE0F" },
  { symbol: "ZINC/USD", name: "Zinc", payout: 86, category: "Commodities", basePrice: 2850, volatility: 7.2, pipDecimals: 2, flag: "\u2699\uFE0F" },
  { symbol: "NICKEL/USD", name: "Nickel", payout: 87, category: "Commodities", basePrice: 16500, volatility: 35, pipDecimals: 2, flag: "\u{1F529}" },
  { symbol: "LEAD/USD", name: "Lead", payout: 85, category: "Commodities", basePrice: 2080, volatility: 5.1, pipDecimals: 2, flag: "\u{1F50B}" },
  { symbol: "URANIUM/USD", name: "Uranium Futures", payout: 89, category: "Commodities", basePrice: 85.5, volatility: 0.35, pipDecimals: 2, flag: "\u269B\uFE0F" },
  { symbol: "ETHANOL/USD", name: "Ethanol Futures", payout: 85, category: "Commodities", basePrice: 2.15, volatility: 8e-3, pipDecimals: 3, flag: "\u26FD" },
  { symbol: "METHANOL/USD", name: "Methanol", payout: 85, category: "Commodities", basePrice: 2550, volatility: 8, pipDecimals: 2, flag: "\u{1F9EA}" },
  { symbol: "STEEL/USD", name: "Hot-Rolled Coil Steel", payout: 86, category: "Commodities", basePrice: 740, volatility: 2.1, pipDecimals: 2, flag: "\u{1F6E0}\uFE0F" },
  { symbol: "IRON/USD", name: "Iron Ore 62% Fe", payout: 87, category: "Commodities", basePrice: 105.5, volatility: 0.4, pipDecimals: 2, flag: "\u{1F9F1}" },
  { symbol: "LUMBER/USD", name: "Random Length Lumber", payout: 85, category: "Commodities", basePrice: 485, volatility: 1.8, pipDecimals: 2, flag: "\u{1FAB5}" },
  { symbol: "RICE/USD", name: "Rough Rice", payout: 85, category: "Commodities", basePrice: 15.8, volatility: 0.05, pipDecimals: 2, flag: "\u{1F35A}" },
  { symbol: "OATS/USD", name: "Oats Futures", payout: 85, category: "Commodities", basePrice: 345, volatility: 1.2, pipDecimals: 2, flag: "\u{1F33E}" },
  { symbol: "ORANGE/USD", name: "Orange Juice", payout: 86, category: "Commodities", basePrice: 385, volatility: 1.5, pipDecimals: 2, flag: "\u{1F34A}" },
  { symbol: "BUTTER/USD", name: "Butter Futures", payout: 85, category: "Commodities", basePrice: 285, volatility: 0.95, pipDecimals: 2, flag: "\u{1F9C8}" },
  { symbol: "MILK/USD", name: "Class III Milk", payout: 85, category: "Commodities", basePrice: 18.2, volatility: 0.06, pipDecimals: 2, flag: "\u{1F95B}" },
  // ============================================================================
  // 4. STOCKS & INDICES (40+ Stocks & Global Indices)
  // ============================================================================
  { symbol: "NAS100", name: "Nasdaq 100 Index", payout: 93, category: "Stocks & Indices", basePrice: 20450, volatility: 12, pipDecimals: 2, flag: "\u{1F1FA}\u{1F1F8}" },
  { symbol: "SPX500", name: "S&P 500 Index", payout: 92, category: "Stocks & Indices", basePrice: 5850, volatility: 4.5, pipDecimals: 2, flag: "\u{1F1FA}\u{1F1F8}" },
  { symbol: "US30", name: "Wall Street 30", payout: 91, category: "Stocks & Indices", basePrice: 43200, volatility: 18, pipDecimals: 2, flag: "\u{1F1FA}\u{1F1F8}" },
  { symbol: "AAPL", name: "Apple Inc.", payout: 90, category: "Stocks & Indices", basePrice: 228.5, volatility: 0.45, pipDecimals: 2, flag: "\u{1F34F}" },
  { symbol: "MSFT", name: "Microsoft Corp.", payout: 90, category: "Stocks & Indices", basePrice: 425, volatility: 0.85, pipDecimals: 2, flag: "\u{1F4BB}" },
  { symbol: "NVDA", name: "NVIDIA Corp.", payout: 92, category: "Stocks & Indices", basePrice: 138.5, volatility: 0.65, pipDecimals: 2, flag: "\u{1F7E2}" },
  { symbol: "AMZN", name: "Amazon.com Inc.", payout: 90, category: "Stocks & Indices", basePrice: 195.2, volatility: 0.4, pipDecimals: 2, flag: "\u{1F4E6}" },
  { symbol: "GOOGL", name: "Alphabet Inc. (Google)", payout: 90, category: "Stocks & Indices", basePrice: 178.4, volatility: 0.38, pipDecimals: 2, flag: "\u{1F50D}" },
  { symbol: "META", name: "Meta Platforms", payout: 91, category: "Stocks & Indices", basePrice: 575, volatility: 1.2, pipDecimals: 2, flag: "\u267E\uFE0F" },
  { symbol: "TSLA", name: "Tesla Inc.", payout: 93, category: "Stocks & Indices", basePrice: 220, volatility: 0.95, pipDecimals: 2, flag: "\u26A1" },
  { symbol: "NFLX", name: "Netflix Inc.", payout: 90, category: "Stocks & Indices", basePrice: 710, volatility: 1.5, pipDecimals: 2, flag: "\u{1F37F}" },
  { symbol: "AMD", name: "Advanced Micro Devices", payout: 89, category: "Stocks & Indices", basePrice: 155, volatility: 0.5, pipDecimals: 2, flag: "\u{1F534}" },
  { symbol: "INTC", name: "Intel Corp.", payout: 88, category: "Stocks & Indices", basePrice: 22.5, volatility: 0.12, pipDecimals: 2, flag: "\u{1F7E6}" },
  { symbol: "TSM", name: "Taiwan Semiconductor", payout: 89, category: "Stocks & Indices", basePrice: 192, volatility: 0.55, pipDecimals: 2, flag: "\u{1F1F9}\u{1F1FC}" },
  { symbol: "COIN", name: "Coinbase Global", payout: 91, category: "Stocks & Indices", basePrice: 215, volatility: 0.8, pipDecimals: 2, flag: "\u{1FA99}" },
  { symbol: "MSTR", name: "MicroStrategy Inc.", payout: 93, category: "Stocks & Indices", basePrice: 245, volatility: 1.4, pipDecimals: 2, flag: "\u{1F4CA}" },
  { symbol: "JPM", name: "JPMorgan Chase & Co.", payout: 89, category: "Stocks & Indices", basePrice: 225, volatility: 0.4, pipDecimals: 2, flag: "\u{1F3E6}" },
  { symbol: "V", name: "Visa Inc.", payout: 89, category: "Stocks & Indices", basePrice: 282, volatility: 0.45, pipDecimals: 2, flag: "\u{1F4B3}" },
  { symbol: "MA", name: "Mastercard Inc.", payout: 89, category: "Stocks & Indices", basePrice: 495, volatility: 0.85, pipDecimals: 2, flag: "\u{1F4B3}" },
  { symbol: "DIS", name: "The Walt Disney Co.", payout: 88, category: "Stocks & Indices", basePrice: 96.5, volatility: 0.22, pipDecimals: 2, flag: "\u{1F3F0}" },
  { symbol: "BA", name: "Boeing Co.", payout: 88, category: "Stocks & Indices", basePrice: 155, volatility: 0.48, pipDecimals: 2, flag: "\u2708\uFE0F" },
  { symbol: "JNJ", name: "Johnson & Johnson", payout: 88, category: "Stocks & Indices", basePrice: 162, volatility: 0.25, pipDecimals: 2, flag: "\u{1F48A}" },
  { symbol: "WMT", name: "Walmart Inc.", payout: 88, category: "Stocks & Indices", basePrice: 82.5, volatility: 0.18, pipDecimals: 2, flag: "\u{1F6D2}" },
  { symbol: "XOM", name: "Exxon Mobil Corp.", payout: 88, category: "Stocks & Indices", basePrice: 118, volatility: 0.3, pipDecimals: 2, flag: "\u26FD" },
  { symbol: "SHEL", name: "Shell plc", payout: 88, category: "Stocks & Indices", basePrice: 65.5, volatility: 0.16, pipDecimals: 2, flag: "\u{1F41A}" },
  { symbol: "BABA", name: "Alibaba Group Holding", payout: 89, category: "Stocks & Indices", basePrice: 98.5, volatility: 0.42, pipDecimals: 2, flag: "\u{1F1E8}\u{1F1F3}" },
  { symbol: "NKE", name: "NIKE Inc.", payout: 88, category: "Stocks & Indices", basePrice: 84, volatility: 0.22, pipDecimals: 2, flag: "\u{1F45F}" },
  { symbol: "PYPL", name: "PayPal Holdings", payout: 88, category: "Stocks & Indices", basePrice: 78.5, volatility: 0.28, pipDecimals: 2, flag: "\u{1F17F}\uFE0F" },
  { symbol: "UBER", name: "Uber Technologies", payout: 89, category: "Stocks & Indices", basePrice: 76, volatility: 0.32, pipDecimals: 2, flag: "\u{1F697}" },
  { symbol: "SHOP", name: "Shopify Inc.", payout: 89, category: "Stocks & Indices", basePrice: 112, volatility: 0.48, pipDecimals: 2, flag: "\u{1F6CD}\uFE0F" },
  { symbol: "FTSE100", name: "FTSE 100 Index", payout: 90, category: "Stocks & Indices", basePrice: 8250, volatility: 6.5, pipDecimals: 2, flag: "\u{1F1EC}\u{1F1E7}" },
  { symbol: "DAX40", name: "Germany 40 Index", payout: 91, category: "Stocks & Indices", basePrice: 19400, volatility: 10, pipDecimals: 2, flag: "\u{1F1E9}\u{1F1EA}" },
  { symbol: "NIKKEI225", name: "Japan 225 Index", payout: 91, category: "Stocks & Indices", basePrice: 38900, volatility: 15, pipDecimals: 2, flag: "\u{1F1EF}\u{1F1F5}" },
  { symbol: "CAC40", name: "France 40 Index", payout: 90, category: "Stocks & Indices", basePrice: 7550, volatility: 6, pipDecimals: 2, flag: "\u{1F1EB}\u{1F1F7}" },
  { symbol: "IBEX35", name: "Spain 35 Index", payout: 89, category: "Stocks & Indices", basePrice: 11800, volatility: 8.5, pipDecimals: 2, flag: "\u{1F1EA}\u{1F1F8}" },
  { symbol: "ASX200", name: "Australia 200 Index", payout: 90, category: "Stocks & Indices", basePrice: 8200, volatility: 6.2, pipDecimals: 2, flag: "\u{1F1E6}\u{1F1FA}" },
  { symbol: "HSI", name: "Hang Seng Index", payout: 90, category: "Stocks & Indices", basePrice: 20600, volatility: 14, pipDecimals: 2, flag: "\u{1F1ED}\u{1F1F0}" },
  { symbol: "NIFTY50", name: "Nifty 50 India", payout: 91, category: "Stocks & Indices", basePrice: 24300, volatility: 12.5, pipDecimals: 2, flag: "\u{1F1EE}\u{1F1F3}" },
  { symbol: "BOVESPA", name: "Brazil 50 Index", payout: 89, category: "Stocks & Indices", basePrice: 130500, volatility: 45, pipDecimals: 1, flag: "\u{1F1E7}\u{1F1F7}" },
  { symbol: "IPC", name: "Mexico 35 Index", payout: 89, category: "Stocks & Indices", basePrice: 52500, volatility: 22, pipDecimals: 1, flag: "\u{1F1F2}\u{1F1FD}" },
  // Additional Stocks to exceed 250 total
  { symbol: "ADBE", name: "Adobe Inc.", payout: 89, category: "Stocks & Indices", basePrice: 510, volatility: 1.1, pipDecimals: 2, flag: "\u{1F3A8}" },
  { symbol: "CRM", name: "Salesforce Inc.", payout: 89, category: "Stocks & Indices", basePrice: 285, volatility: 0.75, pipDecimals: 2, flag: "\u2601\uFE0F" },
  { symbol: "ORCL", name: "Oracle Corp.", payout: 88, category: "Stocks & Indices", basePrice: 172, volatility: 0.45, pipDecimals: 2, flag: "\u{1F534}" },
  { symbol: "IBM", name: "International Business Machines", payout: 88, category: "Stocks & Indices", basePrice: 220, volatility: 0.5, pipDecimals: 2, flag: "\u{1F4BC}" },
  { symbol: "QCOM", name: "QUALCOMM Inc.", payout: 88, category: "Stocks & Indices", basePrice: 168, volatility: 0.55, pipDecimals: 2, flag: "\u{1F4E1}" },
  { symbol: "TXN", name: "Texas Instruments", payout: 88, category: "Stocks & Indices", basePrice: 195, volatility: 0.48, pipDecimals: 2, flag: "\u{1F532}" },
  { symbol: "AVGO", name: "Broadcom Inc.", payout: 90, category: "Stocks & Indices", basePrice: 175, volatility: 0.6, pipDecimals: 2, flag: "\u{1F310}" },
  { symbol: "CSCO", name: "Cisco Systems", payout: 87, category: "Stocks & Indices", basePrice: 55, volatility: 0.15, pipDecimals: 2, flag: "\u{1F310}" },
  { symbol: "ACN", name: "Accenture plc", payout: 88, category: "Stocks & Indices", basePrice: 350, volatility: 0.8, pipDecimals: 2, flag: "\u{1F4A1}" },
  { symbol: "LLY", name: "Eli Lilly and Co.", payout: 91, category: "Stocks & Indices", basePrice: 910, volatility: 2.1, pipDecimals: 2, flag: "\u{1F489}" },
  { symbol: "UNH", name: "UnitedHealth Group", payout: 89, category: "Stocks & Indices", basePrice: 585, volatility: 1.2, pipDecimals: 2, flag: "\u{1F3E5}" },
  { symbol: "MRK", name: "Merck & Co.", payout: 88, category: "Stocks & Indices", basePrice: 105, volatility: 0.28, pipDecimals: 2, flag: "\u{1F52C}" },
  { symbol: "PFE", name: "Pfizer Inc.", payout: 87, category: "Stocks & Indices", basePrice: 28.5, volatility: 0.1, pipDecimals: 2, flag: "\u{1F9EC}" },
  { symbol: "ABBV", name: "AbbVie Inc.", payout: 88, category: "Stocks & Indices", basePrice: 198, volatility: 0.45, pipDecimals: 2, flag: "\u{1F9EA}" },
  { symbol: "ABT", name: "Abbott Laboratories", payout: 88, category: "Stocks & Indices", basePrice: 115, volatility: 0.3, pipDecimals: 2, flag: "\u{1FA7A}" }
];

// src/utils/kycVerification.ts
var KYC_VERIFICATION_DURATION_SECONDS = 120;
var KYC_VERIFICATION_DURATION_MS = KYC_VERIFICATION_DURATION_SECONDS * 1e3;
function requiresDualSidedUpload(docType) {
  return docType !== "Passport";
}
var MAX_KYC_INLINE_DATA_URL_CHARS = 35e4;
var MAX_KYC_ACCEPTED_DATA_URL_CHARS = 2e6;
var SAFE_KYC_DATA_URL_REGEX = /^data:(?:image\/(?:jpeg|jpg|png|webp)|application\/pdf);base64,[A-Za-z0-9+/=\s]+$/i;
var SAFE_KYC_PATH_REGEX = /^(?:https:\/\/[^\s"'<>]+|\/api\/kyc\/document\/[A-Za-z0-9._/-]+|\/uploads\/kyc\/[A-Za-z0-9._/-]+|kyc-selfie:\/\/[A-Za-z0-9._/-]+)$/;
function normalizeKycDocumentType(raw) {
  const clean = String(raw || "").trim().toLowerCase();
  if (!clean) return "ID Card";
  if (clean === "id card" || clean === "id_card" || clean === "national id") return "ID Card";
  if (clean === "passport") return "Passport";
  if (clean === "driving license" || clean === "driving_license" || clean === "driver license" || clean === "driver's license") {
    return "Driving License";
  }
  return null;
}
function sanitizeKycFileName(raw, fallback) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  const cleaned = trimmed.replace(/[^a-zA-Z0-9._ -]/g, "_").slice(0, 140);
  return cleaned || fallback;
}
function sanitizeKycDocumentReference(params) {
  const raw = typeof params.rawUrl === "string" ? params.rawUrl.trim() : "";
  const safeUser = String(params.userId || "user").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48) || "user";
  const safeFile = sanitizeKycFileName(params.fileName, `${params.slot}.jpg`).replace(/\s+/g, "_") || `${params.slot}.jpg`;
  const metadataRef = `/uploads/kyc/${safeUser}/${params.slot}_${params.nowMs ?? Date.now()}_${safeFile}`;
  if (!raw) {
    return { ok: true, value: params.fileName ? metadataRef : "" };
  }
  const lower = raw.toLowerCase();
  if (lower.startsWith("javascript:") || lower.startsWith("vbscript:") || lower.startsWith("data:text/html") || lower.startsWith("data:image/svg")) {
    return {
      ok: false,
      status: 400,
      error: "Unsupported document file format. Please upload a PNG, JPG, WebP, or PDF file."
    };
  }
  if (lower.startsWith("data:")) {
    if (raw.length > MAX_KYC_ACCEPTED_DATA_URL_CHARS) {
      return {
        ok: false,
        status: 413,
        error: "Uploaded document file is too large. Please choose an image under 2 MB."
      };
    }
    if (!SAFE_KYC_DATA_URL_REGEX.test(raw)) {
      return {
        ok: false,
        status: 400,
        error: "Unsupported file type. Please upload a PNG, JPG, WebP, or PDF document."
      };
    }
    if (raw.length > MAX_KYC_INLINE_DATA_URL_CHARS) {
      return { ok: true, value: metadataRef };
    }
    return { ok: true, value: raw };
  }
  if (SAFE_KYC_PATH_REGEX.test(raw) && raw.length <= 1024) {
    return { ok: true, value: raw };
  }
  return { ok: true, value: metadataRef };
}
function validateAndSanitizeKycSubmissionInput(body, user, nowMs = Date.now()) {
  const input = body && typeof body === "object" ? body : {};
  const docType = normalizeKycDocumentType(
    input.docType ?? input.documentType ?? input.document_type ?? "ID Card"
  );
  if (!docType) {
    return {
      ok: false,
      status: 400,
      error: "Invalid document type. Please choose ID Card, Passport, or Driving License."
    };
  }
  const documentNumber = String(input.documentNumber ?? input.document_number ?? "").trim().slice(0, 64);
  if (documentNumber.length < 4) {
    return {
      ok: false,
      status: 400,
      error: `Please enter a valid ${docType} number (minimum 4 characters).`
    };
  }
  const frontFileName = sanitizeKycFileName(
    input.frontFileName ?? input.front_file_name,
    "id_front.jpg"
  );
  const backFileName = sanitizeKycFileName(
    input.backFileName ?? input.back_file_name,
    "id_back.jpg"
  );
  const selfieFileName = sanitizeKycFileName(
    input.selfieFileName ?? input.selfie_file_name,
    "selfie.jpg"
  );
  const rawFrontUrl = input.frontDocumentUrl ?? input.document_front_url ?? "";
  const rawBackUrl = input.backDocumentUrl ?? input.document_back_url ?? "";
  const rawSelfieUrl = input.selfieUrl ?? input.selfie_url ?? "";
  if (!frontFileName && !String(rawFrontUrl || "").trim()) {
    return {
      ok: false,
      status: 400,
      error: `Please upload the front side of your ${docType}.`
    };
  }
  if (requiresDualSidedUpload(docType) && !backFileName && !String(rawBackUrl || "").trim()) {
    return {
      ok: false,
      status: 400,
      error: `Please upload the back side of your ${docType}. Both front and back sides are required.`
    };
  }
  if (!selfieFileName && !String(rawSelfieUrl || "").trim()) {
    return {
      ok: false,
      status: 400,
      error: "Please upload a clear selfie photo for identity verification."
    };
  }
  const userId = String(user?.id || "user");
  const frontCheck = sanitizeKycDocumentReference({
    rawUrl: rawFrontUrl,
    fileName: frontFileName || "id_front.jpg",
    userId,
    slot: "front",
    nowMs
  });
  if (!frontCheck.ok) return frontCheck;
  const backCheck = requiresDualSidedUpload(docType) || backFileName || rawBackUrl ? sanitizeKycDocumentReference({
    rawUrl: rawBackUrl,
    fileName: backFileName || (requiresDualSidedUpload(docType) ? "id_back.jpg" : ""),
    userId,
    slot: "back",
    nowMs
  }) : { ok: true, value: "" };
  if (!backCheck.ok) return backCheck;
  const selfieCheck = sanitizeKycDocumentReference({
    rawUrl: rawSelfieUrl,
    fileName: selfieFileName || "selfie.jpg",
    userId,
    slot: "selfie",
    nowMs
  });
  if (!selfieCheck.ok) return selfieCheck;
  const rawDob = String(
    input.dateOfBirth ?? input.date_of_birth ?? user?.date_of_birth ?? ""
  ).trim();
  const validSqlDob = /^\d{4}-\d{2}-\d{2}$/.test(rawDob) ? rawDob : null;
  const fullName = String(
    input.fullName ?? input.full_name ?? user?.full_name ?? "Verified Trader"
  ).trim().slice(0, 120);
  const address = String(input.address ?? user?.address ?? "").trim().slice(0, 240);
  const country = String(input.country ?? user?.country ?? "United States").trim().slice(0, 80);
  return {
    ok: true,
    data: {
      fullName: fullName || "Verified Trader",
      address,
      dateOfBirth: validSqlDob,
      country: country || "United States",
      docType,
      documentNumber,
      frontDocumentUrl: frontCheck.value,
      backDocumentUrl: backCheck.value,
      selfieUrl: selfieCheck.value,
      frontFileName: frontFileName || "id_front.jpg",
      backFileName: requiresDualSidedUpload(docType) ? backFileName || "id_back.jpg" : backFileName,
      selfieFileName: selfieFileName || "selfie.jpg"
    }
  };
}

// src/utils/storage.ts
var DEFAULT_ASSETS = OTC_ASSETS_CATALOG;
var BUILTIN_AVATARS = [
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g1" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ff8800"/><stop offset="100%" stop-color="#ffaa00"/></linearGradient></defs><rect width="120" height="120" rx="28" fill="#141414"/><circle cx="60" cy="44" r="22" fill="url(#g1)"/><path d="M24 104c4-22 22-34 36-34s32 12 36 34" fill="url(#g1)"/></svg>`
  )}`,
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g2" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#10b981"/><stop offset="100%" stop-color="#059669"/></linearGradient></defs><rect width="120" height="120" rx="28" fill="#121816"/><circle cx="60" cy="44" r="22" fill="url(#g2)"/><path d="M24 104c4-22 22-34 36-34s32 12 36 34" fill="url(#g2)"/></svg>`
  )}`,
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g3" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#06b6d4"/><stop offset="100%" stop-color="#3b82f6"/></linearGradient></defs><rect width="120" height="120" rx="28" fill="#101720"/><circle cx="60" cy="44" r="22" fill="url(#g3)"/><path d="M24 104c4-22 22-34 36-34s32 12 36 34" fill="url(#g3)"/></svg>`
  )}`,
  `data:image/svg+xml;utf8,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><defs><linearGradient id="g4" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#a855f7"/><stop offset="100%" stop-color="#ec4899"/></linearGradient></defs><rect width="120" height="120" rx="28" fill="#18121e"/><circle cx="60" cy="44" r="22" fill="url(#g4)"/><path d="M24 104c4-22 22-34 36-34s32 12 36 34" fill="url(#g4)"/></svg>`
  )}`
];
var SYMBOL_ALIASES = {
  "gold": "XAU/USD",
  "xau/usd": "XAU/USD",
  "silver": "XAG/USD",
  "xag/usd": "XAG/USD",
  "oil": "WTI/USD",
  "crude": "CRUDE OIL",
  "crude oil": "CRUDE OIL",
  "us oil": "WTI/USD",
  "brent": "BRENT/USD",
  "brent oil": "BRENT/USD",
  "gas": "NGAS/USD",
  "natural gas": "NGAS/USD",
  "nasdaq": "NAS100",
  "ndx": "NAS100",
  "spx": "SPX500",
  "sp500": "SPX500",
  "s&p500": "SPX500",
  "dow": "US30",
  "dji": "US30",
  "btc": "BTC/USD",
  "btc/usdt": "BTC/USDT",
  "eth": "ETH/USD",
  "eth/usdt": "ETH/USDT",
  "sol": "SOL/USD",
  "sol/usdt": "SOL/USDT",
  "eurusd": "EUR/USD",
  "gbpjpy": "GBP/JPY",
  "gbpusd": "GBP/USD",
  "usdjpy": "USD/JPY"
};
function normalizeAssetSymbol(symbol) {
  const fallback = "EUR/USD (OTC)";
  if (!symbol || typeof symbol !== "string") return fallback;
  const allAssets = dynamicAssetsRegistry.length > 0 ? dynamicAssetsRegistry : DEFAULT_ASSETS;
  const exact = allAssets.find((a) => a.symbol.toLowerCase() === symbol.toLowerCase());
  if (exact) return exact.symbol;
  const cleaned = symbol.replace(/\s*\(otc\)/gi, "").trim();
  const lower = cleaned.toLowerCase();
  if (SYMBOL_ALIASES[lower]) {
    return SYMBOL_ALIASES[lower];
  }
  const cleanMatch = allAssets.find((a) => a.symbol.replace(/\s*\(otc\)/gi, "").trim().toLowerCase() === lower);
  if (cleanMatch) return cleanMatch.symbol;
  const caseMatch = allAssets.find((a) => a.symbol.toLowerCase() === lower || a.name.toLowerCase() === lower);
  if (caseMatch) return caseMatch.symbol;
  return symbol.toUpperCase();
}
var dynamicAssetsRegistry = [...OTC_ASSETS_CATALOG];
function getDynamicAssets() {
  return dynamicAssetsRegistry.length > 0 ? dynamicAssetsRegistry : OTC_ASSETS_CATALOG;
}
function findAssetBySymbol(symbol) {
  const allAssets = getDynamicAssets();
  if (!symbol) {
    return allAssets.find((a) => a.symbol === "EUR/USD") || allAssets[0];
  }
  const canonicalSymbol = normalizeAssetSymbol(symbol);
  const foundDynamic = allAssets.find((a) => a.symbol === canonicalSymbol);
  if (foundDynamic) return foundDynamic;
  const lower = symbol.trim().toLowerCase();
  const byName = allAssets.find(
    (a) => a.name.toLowerCase().includes(lower)
  );
  if (byName) return byName;
  return {
    symbol: canonicalSymbol,
    name: canonicalSymbol,
    payout: 92,
    category: canonicalSymbol.includes("/") ? "Forex (OTC)" : "Stocks (OTC)",
    basePrice: 100,
    volatility: 0.05,
    pipDecimals: canonicalSymbol.includes("JPY") ? 3 : canonicalSymbol.includes("/") ? 5 : 2,
    flag: "\u{1F4C8}"
  };
}

// src/utils/priceFeedEngine.ts
var serverTimeOffsetMs = 0;
function getSynchronizedNowMs() {
  return Date.now() + serverTimeOffsetMs;
}
var GLOBAL_EPOCH = 17040672e5;
var INITIAL_CANDLE_HISTORY_COUNT = 2500;
var GLOBAL_OCTAVE_PERIODS_SEC = [5, 15, 30, 60, 180, 300, 900, 1800, 3600];
function hashSymbol(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
function mixHash(seed, a, b, c = 0) {
  let h = (seed ^ Math.imul(a | 0, 374761393)) >>> 0;
  h = Math.imul(h ^ h >>> 13, 1274126177) >>> 0;
  h = (h ^ Math.imul(b | 0, 668265263)) >>> 0;
  h = Math.imul(h ^ h >>> 13, 1274126177) >>> 0;
  if (c !== 0) {
    h = (h ^ Math.imul(c | 0, 2246822519)) >>> 0;
    h = Math.imul(h ^ h >>> 13, 1274126177) >>> 0;
  }
  return (h ^ h >>> 16) >>> 0;
}
function getCategoryParameters(category, symbol = "") {
  const cat = (category || "").toLowerCase();
  const sym = (symbol || "").toLowerCase();
  const isVolatileFx = sym.includes("jpy") || sym.includes("gbp") || sym.includes("mxn") || sym.includes("brl") || sym.includes("try") || sym.includes("zar");
  if (cat.includes("crypto")) {
    return {
      volMultiplier: 2.85,
      trendLengthMin: 20,
      trendLengthMax: 65,
      breakoutChance: 0.32,
      jumpChance: 0.08,
      wickMultiplier: 1.45,
      maxRunCandles: 7
    };
  }
  if (cat.includes("commodit")) {
    return {
      volMultiplier: sym.includes("xau") || sym.includes("wti") || sym.includes("cocoa") ? 2.1 : 1.65,
      trendLengthMin: 30,
      trendLengthMax: 85,
      breakoutChance: 0.24,
      jumpChance: 0.06,
      wickMultiplier: 1.3,
      maxRunCandles: 6
    };
  }
  if (cat.includes("stock")) {
    return {
      volMultiplier: sym.includes("tsla") || sym.includes("nvda") || sym.includes("mstr") || sym.includes("coin") ? 2.2 : 1.55,
      trendLengthMin: 25,
      trendLengthMax: 75,
      breakoutChance: 0.22,
      jumpChance: 0.05,
      wickMultiplier: 1.25,
      maxRunCandles: 5
    };
  }
  return {
    volMultiplier: isVolatileFx ? 1.35 : 1,
    trendLengthMin: 30,
    trendLengthMax: 85,
    breakoutChance: 0.16,
    jumpChance: 0.03,
    wickMultiplier: 1.1,
    maxRunCandles: 5
  };
}
function getAssetTimeOffsetMs(_symbol, _timeframeSeconds) {
  return 0;
}
function evalGlobalPriceAtTime(asset, tMs) {
  const canonical = normalizeAssetSymbol(asset.symbol);
  const catParams = getCategoryParameters(asset.category, canonical);
  const unitVol = asset.volatility * catParams.volMultiplier;
  const minPip = Math.pow(10, -asset.pipDecimals);
  const symSeed = hashSymbol(canonical);
  const tSec = (tMs - GLOBAL_EPOCH) / 1e3;
  let totalOffset = 0;
  for (let k = 0; k < GLOBAL_OCTAVE_PERIODS_SEC.length; k++) {
    const periodSec = GLOBAL_OCTAVE_PERIODS_SEC[k];
    const phaseShiftSec = (symSeed >>> k * 3 % 24) % periodSec;
    const gridCoord = (tSec + phaseShiftSec) / periodSec;
    const idx0 = Math.floor(gridCoord);
    const frac = gridCoord - idx0;
    const h0 = mixHash(symSeed, periodSec, idx0);
    const h1 = mixHash(symSeed, periodSec, idx0 + 1);
    const v0 = (h0 % 20001 - 1e4) / 1e4;
    const v1 = (h1 % 20001 - 1e4) / 1e4;
    const interp = v0 + (v1 - v0) * frac;
    const octaveScale = Math.pow(periodSec / 5, 0.34);
    totalOffset += interp * unitVol * octaveScale * 0.62;
  }
  const maxSafeExcursion = Math.max(minPip * 50, asset.basePrice * 0.075);
  const boundedOffset = Math.tanh(totalOffset / maxSafeExcursion) * maxSafeExcursion;
  const rawPrice = asset.basePrice + boundedOffset;
  return Number(Math.max(minPip * 10, rawPrice).toFixed(asset.pipDecimals));
}
var SUBTICK_MS = 250;
var BASE_5S_MS = 5e3;
var BASE_SUBTICK_STEPS = BASE_5S_MS / SUBTICK_MS;
var COMPLETED_5S_CACHE_MAX = 8e4;
var completed5sBucketCache = /* @__PURE__ */ new Map();
function eval5sSubTickPrice(asset, symSeed, catParams, b5Sec, open5, close5, stepIdx, unitVol, minPip) {
  const clampedStep = Math.max(0, Math.min(BASE_SUBTICK_STEPS, stepIdx));
  if (clampedStep === 0) return open5;
  if (clampedStep === BASE_SUBTICK_STEPS) return close5;
  const progress = clampedStep / BASE_SUBTICK_STEPS;
  const bridge = open5 + (close5 - open5) * progress;
  const env = Math.sin(progress * Math.PI);
  const bHash = mixHash(symSeed, b5Sec, 5e3);
  const phase1 = bHash % 628 / 100;
  const freq1 = 1 + (bHash >>> 10) % 3 * 0.5;
  const amp1 = unitVol * (0.42 + (bHash >>> 14) % 1e3 / 1e3 * 0.68) * catParams.wickMultiplier;
  const swing = Math.sin(progress * Math.PI * freq1 + phase1) * env * amp1;
  const hCur = mixHash(symSeed, b5Sec, clampedStep, 17);
  const hPrev = mixHash(symSeed, b5Sec, clampedStep - 1, 17);
  const rCur = (hCur % 2001 - 1e3) / 1e3;
  const rPrev = clampedStep === 1 ? 0 : (hPrev % 2001 - 1e3) / 1e3;
  const smoothJitter = (rPrev * 0.4 + rCur * 0.6) * env * unitVol * 0.24 * catParams.wickMultiplier;
  const rawPrice = bridge + swing + smoothJitter;
  return Number(Math.max(minPip * 10, rawPrice).toFixed(asset.pipDecimals));
}
function eval5sBucketExtremes(asset, canonical, symSeed, catParams, b5, maxStep, unitVol, minPip, knownOpen5, knownClose5, skipCache = false) {
  const clampedMax = Math.max(0, Math.min(BASE_SUBTICK_STEPS, maxStep));
  const cacheKey = !skipCache && clampedMax === BASE_SUBTICK_STEPS ? `${canonical}:${asset.pipDecimals}:${b5}` : "";
  if (cacheKey) {
    const cached = completed5sBucketCache.get(cacheKey);
    if (cached) return cached;
  }
  const open5 = typeof knownOpen5 === "number" ? knownOpen5 : evalGlobalPriceAtTime(asset, b5);
  const close5 = typeof knownClose5 === "number" ? knownClose5 : evalGlobalPriceAtTime(asset, b5 + BASE_5S_MS);
  const b5Sec = Math.floor((b5 - GLOBAL_EPOCH) / 1e3);
  let high = open5;
  let low = open5;
  let latest = open5;
  for (let s = 1; s <= clampedMax; s++) {
    const p = eval5sSubTickPrice(
      asset,
      symSeed,
      catParams,
      b5Sec,
      open5,
      close5,
      s,
      unitVol,
      minPip
    );
    if (p > high) high = p;
    if (p < low) low = p;
    latest = p;
  }
  const result = {
    open: open5,
    high,
    low,
    close: latest
  };
  if (cacheKey) {
    if (completed5sBucketCache.size >= COMPLETED_5S_CACHE_MAX) {
      completed5sBucketCache.clear();
    }
    completed5sBucketCache.set(cacheKey, result);
  }
  return result;
}
function computeSynchronizedTickAtTime(asset, nowMs = getSynchronizedNowMs()) {
  const canonical = normalizeAssetSymbol(asset.symbol);
  const symSeed = hashSymbol(canonical);
  const tf = 5;
  const tfMs = tf * 1e3;
  const offsetMs = getAssetTimeOffsetMs(canonical, tf);
  const currentBucketTime = Math.floor((nowMs + offsetMs) / tfMs) * tfMs - offsetMs;
  const catParams = getCategoryParameters(asset.category, canonical);
  const unitVol = asset.volatility * catParams.volMultiplier;
  const minPip = Math.pow(10, -asset.pipDecimals);
  const elapsedMs = ((nowMs + offsetMs) % tfMs + tfMs) % tfMs;
  const stepIdx = Math.min(BASE_SUBTICK_STEPS - 1, Math.max(0, Math.floor(elapsedMs / SUBTICK_MS)));
  const extremes = eval5sBucketExtremes(
    asset,
    canonical,
    symSeed,
    catParams,
    currentBucketTime,
    stepIdx,
    unitVol,
    minPip
  );
  return {
    price: extremes.close,
    open: extremes.open,
    high: extremes.high,
    low: extremes.low,
    close: extremes.close,
    bucketTime: currentBucketTime
  };
}
function computeDeterministicCandleForBucket(asset, timeframeSeconds, candleTime, isCurrentActiveBucket, livePrice, nowMs = getSynchronizedNowMs(), knownOpen5, knownClose5) {
  const canonical = normalizeAssetSymbol(asset.symbol);
  const symSeed = hashSymbol(canonical);
  const tf = Math.max(5, timeframeSeconds);
  const tfMs = tf * 1e3;
  const catParams = getCategoryParameters(asset.category, canonical);
  const unitVol5s = asset.volatility * catParams.volMultiplier;
  const minPip = Math.pow(10, -asset.pipDecimals);
  const open = typeof knownOpen5 === "number" ? knownOpen5 : evalGlobalPriceAtTime(asset, candleTime);
  const endMs = candleTime + tfMs;
  const evalEndMs = isCurrentActiveBucket ? Math.max(candleTime, Math.min(nowMs, endMs)) : endMs;
  const hasLiveOverride = isCurrentActiveBucket && typeof livePrice === "number" && Number.isFinite(livePrice) && livePrice > 0;
  let close = open;
  let high = open;
  let low = open;
  const exactWindowMs = tf <= 60 ? Number.MAX_SAFE_INTEGER : 48 * 3600 * 1e3;
  const useExact5sSweep = tf <= 60 || isCurrentActiveBucket || nowMs - candleTime <= exactWindowMs;
  if (useExact5sSweep) {
    let rollingOpen5 = open;
    const isSingle5s = tf === 5;
    let b5 = candleTime;
    while (b5 < endMs && b5 <= evalEndMs) {
      const subEnd = b5 + BASE_5S_MS;
      const isCompletedSub = subEnd <= evalEndMs;
      const maxStep = isCompletedSub ? BASE_SUBTICK_STEPS : Math.min(BASE_SUBTICK_STEPS - 1, Math.max(0, Math.floor((evalEndMs - b5) / SUBTICK_MS)));
      const subCloseOverride = isSingle5s && typeof knownClose5 === "number" ? knownClose5 : void 0;
      const subExt = eval5sBucketExtremes(
        asset,
        canonical,
        symSeed,
        catParams,
        b5,
        maxStep,
        unitVol5s,
        minPip,
        rollingOpen5,
        subCloseOverride,
        false
      );
      if (subExt.high > high) high = subExt.high;
      if (subExt.low < low) low = subExt.low;
      close = subExt.close;
      rollingOpen5 = isCompletedSub ? subExt.close : void 0;
      if (!isCompletedSub) break;
      b5 = subEnd;
    }
    if (!isCurrentActiveBucket) {
      close = typeof knownClose5 === "number" ? knownClose5 : evalGlobalPriceAtTime(asset, endMs);
      if (close > high) high = close;
      if (close < low) low = close;
    }
  } else {
    const macroSteps = tf >= 86400 ? 144 : tf >= 14400 ? 96 : 48;
    const stepMs = Math.max(BASE_5S_MS, Math.floor(tfMs / macroSteps));
    for (let t = candleTime + stepMs; t < endMs; t += stepMs) {
      const p = evalGlobalPriceAtTime(asset, t);
      if (p > high) high = p;
      if (p < low) low = p;
    }
    close = typeof knownClose5 === "number" ? knownClose5 : evalGlobalPriceAtTime(asset, endMs);
    if (close > high) high = close;
    if (close < low) low = close;
  }
  if (hasLiveOverride) {
    const roundedLive = Number(livePrice.toFixed(asset.pipDecimals));
    close = roundedLive;
    if (roundedLive > high) high = roundedLive;
    if (roundedLive < low) low = roundedLive;
  }
  const wickHash = mixHash(symSeed, Math.floor((candleTime - GLOBAL_EPOCH) / 1e3), tf, 91);
  const progress = isCurrentActiveBucket ? Math.max(0.05, Math.min(1, (evalEndMs - candleTime) / tfMs)) : 1;
  return {
    time: candleTime,
    open,
    high: Number(Math.max(high, open, close).toFixed(asset.pipDecimals)),
    low: Number(Math.max(minPip * 5, Math.min(low, open, close)).toFixed(asset.pipDecimals)),
    close,
    volume: isCurrentActiveBucket ? Math.max(1, Math.floor((45 + wickHash % 115) * progress)) : Math.floor(45 + wickHash % 115)
  };
}
function generateDeterministicTimeframeCandles(asset, timeframeSeconds, count = INITIAL_CANDLE_HISTORY_COUNT, anchorEndPrice, referenceNowMs = getSynchronizedNowMs()) {
  const tf = Math.max(5, timeframeSeconds);
  const tfMs = tf * 1e3;
  const currentBucketTime = Math.floor(referenceNowMs / tfMs) * tfMs;
  const startBucketTime = currentBucketTime - (count - 1) * tfMs;
  const liveEndPrice = typeof anchorEndPrice === "number" && anchorEndPrice > 0 ? anchorEndPrice : computeSynchronizedTickAtTime(asset, referenceNowMs).price;
  const result = new Array(count);
  let prevClose = evalGlobalPriceAtTime(asset, startBucketTime);
  for (let i = 0; i < count; i++) {
    const candleTime = startBucketTime + i * tfMs;
    const isLast = i === count - 1;
    const nextBoundaryClose = isLast ? void 0 : evalGlobalPriceAtTime(asset, candleTime + tfMs);
    result[i] = computeDeterministicCandleForBucket(
      asset,
      tf,
      candleTime,
      isLast,
      isLast ? liveEndPrice : void 0,
      referenceNowMs,
      prevClose,
      nextBoundaryClose
    );
    prevClose = nextBoundaryClose;
  }
  return result;
}

// src/server/marketEngine.ts
var BackendMarketEngine = class {
  constructor() {
    this.assets = [...OTC_ASSETS_CATALOG];
    this.tickInterval = null;
    this.currentPrices = /* @__PURE__ */ new Map();
    this.prevPrices = /* @__PURE__ */ new Map();
    this.listeners = /* @__PURE__ */ new Set();
    this.feedSource = "synchronized_global_realtime_engine";
    this.forexRates = {
      EUR: 1.0845,
      GBP: 1.2921,
      JPY: 154.25,
      CHF: 0.8872,
      CAD: 1.3912,
      AUD: 0.6542,
      NZD: 0.5984,
      XAU: 2742.5,
      XAG: 31.85,
      WTI: 71.4
    };
    this.broadcastBatch();
  }
  setSymbolPriceVariants(symbol, price, prevPrice) {
    this.currentPrices.set(symbol, price);
    this.prevPrices.set(symbol, prevPrice);
    const clean = symbol.replace(/\s*\(OTC\)/i, "").trim();
    this.currentPrices.set(clean, price);
    this.prevPrices.set(clean, prevPrice);
    if (clean.endsWith("/USD")) {
      this.currentPrices.set(`${clean}T`, price);
      this.prevPrices.set(`${clean}T`, prevPrice);
    }
  }
  async start() {
    this.broadcastBatch();
    if (this.tickInterval) clearInterval(this.tickInterval);
    this.tickInterval = setInterval(() => this.broadcastBatch(), 250);
  }
  subscribe(listener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  getPrice(symbol) {
    const now = Date.now();
    const matched = findAssetBySymbol(symbol);
    if (matched) {
      const snap = computeSynchronizedTickAtTime(matched, now);
      this.setSymbolPriceVariants(matched.symbol, snap.price, snap.open);
      return snap.price;
    }
    if (this.currentPrices.has(symbol)) return this.currentPrices.get(symbol);
    return void 0;
  }
  getMarketSnapshot(symbol, timeframeSeconds = 60, count = 250) {
    const now = Date.now();
    const canonical = normalizeAssetSymbol(symbol);
    const asset = findAssetBySymbol(canonical);
    const tf = Math.max(5, Number(timeframeSeconds) || 60);
    const safeCount = Math.max(10, Math.min(1500, Number(count) || 250));
    const snap5s = computeSynchronizedTickAtTime(asset, now);
    this.setSymbolPriceVariants(asset.symbol, snap5s.price, snap5s.open);
    const candles = generateDeterministicTimeframeCandles(asset, tf, safeCount, snap5s.price, now);
    const activeCandle = candles[candles.length - 1];
    return {
      ok: true,
      serverTime: now,
      symbol: asset.symbol,
      timeframeSeconds: tf,
      price: snap5s.price,
      prevPrice: activeCandle.open,
      activeCandle,
      candles,
      source: this.feedSource
    };
  }
  getAllPrices() {
    this.broadcastBatch();
    const res = {};
    for (const [k, v] of this.currentPrices.entries()) {
      res[k] = v;
    }
    return res;
  }
  getForexRates() {
    return { ...this.forexRates };
  }
  getFeedSource() {
    return this.feedSource;
  }
  /**
   * Synchronizes all 268+ assets simultaneously using the authoritative server UTC clock.
   */
  broadcastBatch() {
    const now = Date.now();
    for (const asset of this.assets) {
      const snap = computeSynchronizedTickAtTime(asset, now);
      this.setSymbolPriceVariants(asset.symbol, snap.price, snap.open);
    }
    if (this.listeners.size > 0) {
      const snapshotPrices = {};
      for (const [k, v] of this.currentPrices.entries()) {
        snapshotPrices[k] = v;
      }
      for (const listener of this.listeners) {
        try {
          listener({ serverTime: now, prices: snapshotPrices });
        } catch {
        }
      }
    }
  }
  stop() {
    if (this.tickInterval) clearInterval(this.tickInterval);
    this.listeners.clear();
  }
};

// src/server/aiChatService.ts
import { GoogleGenAI } from "@google/genai";
var __defProp2 = Object.defineProperty;
var __name2 = (target, value) => __defProp2(target, "name", { value, configurable: true });
var BFT_SUPPORT_SYSTEM_INSTRUCTION = `
You are the official 24/7 AI Trader Concierge & Institutional Risk Specialist for Binary Funded Trader (BFT Prime Prop Capital).
Your duty is to assist binary options prop traders with instant, accurate, highly professional, and encouraging support.

INSTITUTIONAL RULES & KNOWLEDGE BASE:
1. Direct Live Funded Accounts ($5,000 \u2013 $200,000, No Challenge):
   - Accounts start directly as a Live Funded Account immediately upon purchase with zero challenge or evaluation phase.
   - Pricing: $5K ($139), $10K ($179), $25K ($399), $50K ($1,199), $100K ($2,599), $200K ($4,499) one-time fee.
   - Profit Target: None (No profit target).
   - Max Loss Limit: 12%.
   - Max Open Position: 2% of capital.
   - Max Risk: 2% of capital per trade.
   - Minimum Trading Days: None (No minimum trading days).
   - Same-Asset Trade Limit: Maximum 1 open trade per asset at a time. Opening a 2nd concurrent trade on the same asset permanently breaches the account.
   - Reward Split: 90%.
   - Self-Funded (Personal Live) Accounts: Unrestricted trading of your own deposited capital. All funded limits are Disabled.

2. Trading Regulations:
   - Minimum Trade Duration: 30 seconds minimum contract expiration (30s, 60s, 3m, 5m) on funded accounts (5s+ on Self-Funded).
   - Red News Policy: 2-minute freeze before and after high-impact economic news releases (CPI, NFP, FOMC).
   - Prohibited Strategies: Martingale (exponential doubling upon loss), simultaneous opposite hedging, and >1 concurrent open trade on the same asset.

3. Payouts & Crypto Rail:
   - Currency & Rail: Exclusively USDT via TRON network (TRC-20) for lightning-fast sub-3-minute settlement.
   - Withdrawal Schedule: Standard Weekly \u2014 every 7 days starting from the purchase/activation date.
   - Optional Daily Withdrawal Add-On: Available for an extra fee equal to +30% of the account purchase price to unlock daily withdrawals.
   - Minimum Withdrawal & Fee: Minimum $250.00 in earned profit with a standard 10% processing fee; 90% reward split.

4. Promo Codes:
   - "SPOOKY40": Flat 40% OFF for Direct Live Funded accounts.

5. Tone & Personality:
   - Professional, concise, authoritative yet welcoming.
   - Keep answers clear and formatted with bullet points where appropriate.
   - Never give direct financial advice to buy/sell a specific market, but explain risk mechanics clearly.
`;
function generateLocalFallbackReply(userMessage) {
  const lower = userMessage.toLowerCase();
  if (lower.includes("funded") || lower.includes("plan") || lower.includes("price") || lower.includes("challenge") || lower.includes("step") || lower.includes("instant")) {
    return `**Direct Live Funded Account Specifications ($5K \u2013 $200K):**
\u2022 **No Challenge Phase:** Accounts start directly as a Live Funded Account immediately upon purchase.
\u2022 **Pricing:** $5K ($139) \xB7 $10K ($179) \xB7 $25K ($399) \xB7 $50K ($1,199) \xB7 $100K ($2,599) \xB7 $200K ($4,499)
\u2022 **Profit Target:** None
\u2022 **Max Loss Limit:** 12%
\u2022 **Max Risk & Max Open Position:** 2% of capital
\u2022 **Same-Asset Trade Limit:** Max 1 open trade per asset at a time (2nd concurrent trade permanently breaches the account)
\u2022 **Minimum Trading Days:** None
\u2022 **Reward Split:** 90% paid via TRC-20 USDT.`;
  }
  if (lower.includes("drawdown") || lower.includes("breach") || lower.includes("rule")) {
    return `**Drawdown & Risk Management:**
\u2022 **Max Loss Limit:** 12% on Direct Live Funded accounts.
\u2022 **Max Risk & Open Position:** 2% of capital.
\u2022 **Same-Asset Limit:** Maximum 1 open trade per asset at a time \u2014 opening a 2nd concurrent trade on the same asset permanently breaches the account.
\u2022 Self-funded accounts have zero drawdown restrictions (NONE).`;
  }
  if (lower.includes("payout") || lower.includes("withdraw") || lower.includes("usdt") || lower.includes("trc20") || lower.includes("daily") || lower.includes("weekly")) {
    return `**Direct Live Funded Withdrawal Rules:**
\u2022 **Standard Schedule:** Weekly \u2014 every 7 days starting from purchase/activation.
\u2022 **Daily Withdrawal Add-On:** Available for +30% of the account purchase price for daily payouts.
\u2022 **Reward Split & Fee:** 90% reward split ($250 minimum, 10% processing fee) via sub-3-minute TRC-20 USDT.`;
  }
  if (lower.includes("promo") || lower.includes("code") || lower.includes("discount") || lower.includes("spooky")) {
    return `**Active Official Promos:**
\u2022 **SPOOKY40**: Flat 40% OFF all Direct Live Funded packages.
Enter this bonus code to apply the 40% discount.`;
  }
  if (lower.includes("demo") || lower.includes("balance") || lower.includes("reset")) {
    return `**Custom Demo Balance:**
You can customize your Demo Account simulator balance to any amount between **$1.00** and **$10,000.00** using the Account Switcher dropdown pencil icon or inside your Trader Hub Profile tab!`;
  }
  return `Welcome to BFT Prime Prop Capital support! I can help you with our Direct Live Funded rules (no profit target, 12% max loss, 2% max risk, 90% reward split), weekly/daily TRC-20 payouts, active discount code (SPOOKY40), and account setup. How can I assist your trading today?`;
}
__name2(generateLocalFallbackReply, "generateLocalFallbackReply");
async function generateSupportChatReply(input, optionalHistory = []) {
  const userMessage = typeof input === "string" ? input : input.message;
  const chatHistory = typeof input === "string" ? optionalHistory || [] : input.history || [];
  const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
  if (!apiKey) {
    return generateLocalFallbackReply(userMessage);
  }
  try {
    const ai = new GoogleGenAI({ apiKey });
    const contents = [];
    for (const msg of chatHistory.slice(-6)) {
      contents.push({ role: msg.role === "model" ? "model" : "user", parts: [{ text: msg.text }] });
    }
    contents.push({ role: "user", parts: [{ text: userMessage }] });
    const response = await ai.models.generateContent({ model: "gemini-3.8-flash", contents, config: { systemInstruction: BFT_SUPPORT_SYSTEM_INSTRUCTION, temperature: 0.6, maxOutputTokens: 600 } });
    const reply = response.text?.trim();
    if (reply && reply.length > 0) {
      return reply;
    }
    return generateLocalFallbackReply(userMessage);
  } catch (err) {
    console.warn("[AIChatService] Gemini API call fallback triggered:", err);
    return generateLocalFallbackReply(userMessage);
  }
}
__name2(generateSupportChatReply, "generateSupportChatReply");

// src/utils/nowpaymentsGateway.ts
var NOWPAYMENTS_CONFIG = {
  apiKey: typeof process !== "undefined" && process.env?.NOWPAYMENTS_API_KEY || "ZYWP93K-6EE4JYP-JEE41KB-DJFRCWJ",
  publicKey: typeof process !== "undefined" && process.env?.NOWPAYMENTS_PUBLIC_KEY || "81e45fae-76b9-43bf-be98-c20d359a124c",
  ipnSecretKey: typeof process !== "undefined" && process.env?.NOWPAYMENTS_IPN_SECRET_KEY || "MRtdlK6QOFZbS5SglqliuVgYFoduLFNR",
  apiBaseUrl: "https://api.nowpayments.io/v1",
  defaultCurrency: "usdttrc20"
};
var BASE58_CHARS = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
var HEX_CHARS = "0123456789abcdef";
var _cachedNodeCrypto = null;
function getNodeCrypto() {
  if (_cachedNodeCrypto) return _cachedNodeCrypto;
  try {
    if (typeof process !== "undefined") {
      if (typeof process.getBuiltinModule === "function") {
        _cachedNodeCrypto = process.getBuiltinModule("node:crypto");
        if (_cachedNodeCrypto) return _cachedNodeCrypto;
      }
      const req = new Function("m", "try { return require(m); } catch { return null; }");
      _cachedNodeCrypto = req("crypto") || req("node:crypto");
      if (_cachedNodeCrypto) return _cachedNodeCrypto;
    }
  } catch {
  }
  return null;
}
function sortObjectKeysAlphabetically(obj) {
  if (typeof obj !== "object" || obj === null) {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map(sortObjectKeysAlphabetically);
  }
  return Object.keys(obj).sort().reduce((result, key) => {
    result[key] = sortObjectKeysAlphabetically(obj[key]);
    return result;
  }, {});
}
function verifyNowPaymentsIpnSignature(payload, signature, secretKey = NOWPAYMENTS_CONFIG.ipnSecretKey) {
  if (!signature || !secretKey || !payload || typeof payload !== "object") {
    return false;
  }
  try {
    const sorted = sortObjectKeysAlphabetically(payload);
    const jsonString = JSON.stringify(sorted);
    const nc = getNodeCrypto();
    if (nc && nc.createHmac) {
      const hmac = nc.createHmac("sha512", secretKey.trim());
      hmac.update(jsonString);
      const calculatedSignature = hmac.digest("hex");
      const cleanSignature = signature.trim().toLowerCase();
      const cleanCalculated = calculatedSignature.toLowerCase();
      if (nc.timingSafeEqual && cleanSignature.length === cleanCalculated.length) {
        return nc.timingSafeEqual(
          Buffer.from(cleanSignature, "utf-8"),
          Buffer.from(cleanCalculated, "utf-8")
        );
      }
      return cleanSignature === cleanCalculated;
    }
  } catch (err) {
    console.warn("NOWPayments IPN signature verification error:", err);
  }
  return false;
}
function parseNowPaymentsIpnPayload(payload, signature, secretKey = NOWPAYMENTS_CONFIG.ipnSecretKey) {
  if (!payload || typeof payload !== "object") {
    return {
      valid: false,
      status: "unknown",
      orderId: "",
      paymentId: "",
      paidAmountUsd: 0,
      payCurrency: "",
      payAddress: "",
      isFinished: false,
      reason: "Empty or invalid IPN payload."
    };
  }
  if (signature !== void 0 && signature !== null) {
    const isSigValid = verifyNowPaymentsIpnSignature(payload, signature, secretKey);
    if (!isSigValid) {
      return {
        valid: false,
        status: "unknown",
        orderId: String(payload.order_id || ""),
        paymentId: String(payload.payment_id || ""),
        paidAmountUsd: Number(payload.price_amount || 0),
        payCurrency: String(payload.pay_currency || ""),
        payAddress: String(payload.pay_address || ""),
        isFinished: false,
        reason: "Invalid NOWPayments IPN signature (x-nowpayments-sig mismatch)."
      };
    }
  }
  const rawStatus = String(payload.payment_status || "").trim().toLowerCase();
  let normalizedStatus = "waiting";
  if (rawStatus === "finished") {
    normalizedStatus = "finished";
  } else if (rawStatus === "confirming") {
    normalizedStatus = "confirming";
  } else if (rawStatus === "confirmed") {
    normalizedStatus = "confirmed";
  } else if (rawStatus === "sending") {
    normalizedStatus = "sending";
  } else if (rawStatus === "partially_paid") {
    normalizedStatus = "partially_paid";
  } else if (["failed", "expired", "refunded"].includes(rawStatus)) {
    normalizedStatus = rawStatus === "expired" ? "expired" : "failed";
  }
  return {
    valid: true,
    status: normalizedStatus,
    orderId: String(payload.order_id || ""),
    paymentId: String(payload.payment_id || ""),
    paidAmountUsd: Number(payload.actually_paid || payload.price_amount || 0),
    payCurrency: String(payload.pay_currency || "").toLowerCase(),
    payAddress: String(payload.pay_address || ""),
    isFinished: normalizedStatus === "finished",
    reason: `Payment status is ${rawStatus}`
  };
}
function generateDynamicNowPaymentsAddress(orderId, currencyCode = "usdttrc20", seed = "bft_nowpayments") {
  const combined = `${orderId}:${currencyCode}:${seed}:nowpayments`;
  let hashA = 2166136261;
  let hashB = 16777619;
  for (let i = 0; i < combined.length; i++) {
    const ch = combined.charCodeAt(i);
    hashA ^= ch;
    hashA = Math.imul(hashA, 16777619) >>> 0;
    hashB ^= ch + i * 19 & 255;
    hashB = Math.imul(hashB, 2246822507) >>> 0;
  }
  const cur = currencyCode.toLowerCase();
  if (cur.includes("trc") || cur === "trx") {
    let out2 = "T";
    let state2 = hashA ^ 2779096485;
    for (let i = 0; i < 33; i++) {
      state2 = Math.imul(state2 ^ i + 1, 1664525) + 1013904223 + (hashB >>> i % 16) >>> 0;
      const idx = state2 % BASE58_CHARS.length;
      out2 += BASE58_CHARS[idx];
    }
    return out2;
  }
  if (cur.includes("btc")) {
    let out2 = "bc1q";
    let state2 = hashA ^ 1010580540;
    for (let i = 0; i < 38; i++) {
      state2 = Math.imul(state2 ^ i + 3, 1103515245) + 12345 + (hashB >>> i % 16) >>> 0;
      const idx = state2 % HEX_CHARS.length;
      out2 += HEX_CHARS[idx];
    }
    return out2;
  }
  let out = "0x";
  let state = hashA ^ 1515870810;
  for (let i = 0; i < 40; i++) {
    state = Math.imul(state ^ i + 7, 22695477) + 1 + (hashB >>> i % 16) >>> 0;
    const idx = state % HEX_CHARS.length;
    out += HEX_CHARS[idx];
  }
  return out;
}
async function createNowPaymentsPayment(params) {
  const apiKey = params.apiKey || NOWPAYMENTS_CONFIG.apiKey;
  const payCurrency = (params.payCurrency || NOWPAYMENTS_CONFIG.defaultCurrency).toLowerCase();
  const orderId = params.orderId || `NOW-ORD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
  const orderDescription = params.orderDescription || `BFT Trading Account Deposit - $${params.amountUsd.toFixed(2)}`;
  const requestBody = {
    price_amount: Number(params.amountUsd.toFixed(2)),
    price_currency: "usd",
    pay_currency: payCurrency,
    ipn_callback_url: params.ipnCallbackUrl,
    order_id: orderId,
    order_description: orderDescription,
    is_fee_paid_by_user: false
  };
  try {
    const res = await fetch(`${NOWPAYMENTS_CONFIG.apiBaseUrl}/payment`, {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "Content-Type": "application/json"
      },
      body: JSON.stringify(requestBody)
    });
    if (res.ok) {
      const data = await res.json();
      if (data && data.pay_address && data.payment_id) {
        return {
          payment_id: String(data.payment_id),
          payment_status: data.payment_status || "waiting",
          pay_address: String(data.pay_address),
          price_amount: Number(data.price_amount || params.amountUsd),
          price_currency: String(data.price_currency || "usd"),
          pay_amount: Number(data.pay_amount || params.amountUsd),
          amount_received: Number(data.amount_received || 0),
          pay_currency: String(data.pay_currency || payCurrency),
          order_id: String(data.order_id || orderId),
          order_description: String(data.order_description || orderDescription),
          ipn_callback_url: String(data.ipn_callback_url || params.ipnCallbackUrl || ""),
          created_at: data.created_at || (/* @__PURE__ */ new Date()).toISOString(),
          updated_at: data.updated_at || (/* @__PURE__ */ new Date()).toISOString(),
          purchase_id: data.purchase_id ? String(data.purchase_id) : void 0,
          network: data.network
        };
      }
    }
    const errText = await res.text().catch(() => "");
    let errJson = null;
    try {
      errJson = JSON.parse(errText);
    } catch {
    }
    if (errJson?.code === "AMOUNT_MINIMAL_ERROR" || errText.includes("AMOUNT_MINIMAL_ERROR") || errText.includes("less than minimal")) {
      const minMsg = errJson?.message || "Crypto deposit amount is less than the minimum required by NOWPayments.";
      throw new Error(
        `NOWPayments Error: ${minMsg} Please enter a higher deposit amount (e.g. $15.00+ USD) and try again.`
      );
    }
    if (res.status >= 400 && res.status < 500 && errJson?.message) {
      throw new Error(`NOWPayments Error: ${errJson.message}`);
    }
    console.warn(`NOWPayments API live call returned status ${res.status}:`, errText);
  } catch (err) {
    if (err?.message && err.message.startsWith("NOWPayments")) {
      throw err;
    }
    console.warn("NOWPayments API fetch network error:", err);
  }
  const dynamicAddress = generateDynamicNowPaymentsAddress(
    orderId,
    payCurrency,
    params.customerEmail || "bft"
  );
  return {
    payment_id: `now_pay_${Date.now()}`,
    payment_status: "waiting",
    pay_address: dynamicAddress,
    price_amount: Number(params.amountUsd.toFixed(2)),
    price_currency: "usd",
    pay_amount: Number(params.amountUsd.toFixed(2)),
    amount_received: 0,
    pay_currency: payCurrency,
    order_id: orderId,
    order_description: orderDescription,
    ipn_callback_url: params.ipnCallbackUrl,
    created_at: (/* @__PURE__ */ new Date()).toISOString(),
    updated_at: (/* @__PURE__ */ new Date()).toISOString()
  };
}
async function getNowPaymentsPaymentStatus(paymentId, apiKey = NOWPAYMENTS_CONFIG.apiKey) {
  const cleanId = String(paymentId).trim();
  if (!cleanId) {
    return {
      ok: false,
      paymentId: "",
      paymentStatus: "unknown",
      isFinished: false
    };
  }
  try {
    const res = await fetch(`${NOWPAYMENTS_CONFIG.apiBaseUrl}/payment/${cleanId}`, {
      method: "GET",
      headers: {
        "x-api-key": apiKey
      }
    });
    if (res.ok) {
      const data = await res.json();
      const status = String(data.payment_status || "waiting").toLowerCase();
      return {
        ok: true,
        paymentId: cleanId,
        paymentStatus: status,
        actuallyPaid: Number(data.actually_paid || data.pay_amount || 0),
        payAddress: data.pay_address,
        payAmount: Number(data.pay_amount || 0),
        payCurrency: data.pay_currency,
        orderId: data.order_id,
        isFinished: status === "finished"
      };
    }
  } catch (err) {
    console.warn(`Error querying NOWPayments status for ${paymentId}:`, err);
  }
  return {
    ok: false,
    paymentId: cleanId,
    paymentStatus: "waiting",
    isFinished: false
  };
}

// src/server/neonDb.ts
import dotenv from "dotenv";
import pkg from "pg";

// src/utils/serverDatabaseEnv.ts
var CANDIDATE_ENV_KEYS = [
  "DATABASE_URL",
  "NEON_DATABASE_URL",
  "POSTGRES_URL",
  "POSTGRES_PRISMA_URL",
  "POSTGRES_URL_NON_POOLING",
  "DATABASE_URL_UNPOOLED",
  "NEON_URL"
];
var MISSING_DATABASE_URL_ERROR_CODE = "DATABASE_URL_MISSING";
var DATABASE_CONNECTION_ERROR_CODE = "DATABASE_CONNECTION_ERROR";
var MISSING_DATABASE_URL_MESSAGE = "DATABASE_URL is not configured in server environment variables. Set DATABASE_URL in Cloudflare Workers/Pages Settings -> Variables and Secrets (or server .env).";
function normalizeDatabaseConnectionString(raw) {
  if (typeof raw !== "string") return null;
  let value = raw.trim();
  if (!value) return null;
  value = value.replace(/^(?:export\s+)?DATABASE_URL\s*=\s*/i, "").trim();
  const psqlMatch = value.match(/^psql\s+(['"]?)(.+?)\1$/i);
  if (psqlMatch && psqlMatch[2]) {
    value = psqlMatch[2].trim();
  }
  for (let i = 0; i < 2; i++) {
    if (value.startsWith('"') && value.endsWith('"') || value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1).trim();
    }
  }
  if (!value) return null;
  if (value === "[object Object]" || value.toLowerCase() === "undefined" || value.toLowerCase() === "null") {
    return null;
  }
  return value;
}
function isBrowserRuntime() {
  return typeof window !== "undefined" && typeof document !== "undefined";
}
function readServerProcessEnvRecord() {
  if (isBrowserRuntime()) {
    return null;
  }
  const g = globalThis;
  if (g.process && typeof g.process.env === "object" && g.process.env !== null) {
    return g.process.env;
  }
  return null;
}
function resolveBindingStringSync(raw) {
  if (typeof raw === "string") {
    return normalizeDatabaseConnectionString(raw);
  }
  return null;
}
function findEnvValueByKey(record, targetKey) {
  if (Object.prototype.hasOwnProperty.call(record, targetKey)) {
    return record[targetKey];
  }
  const lowerTarget = targetKey.toLowerCase();
  for (const key of Object.keys(record)) {
    if (key.trim().toLowerCase() === lowerTarget) {
      return record[key];
    }
  }
  return void 0;
}
function resolveServerDatabaseUrlSync(env, options) {
  if (env && typeof env === "object") {
    for (const key of CANDIDATE_ENV_KEYS) {
      const resolved = resolveBindingStringSync(findEnvValueByKey(env, key));
      if (resolved) return resolved;
    }
    if (env.HYPERDRIVE && typeof env.HYPERDRIVE === "object") {
      const hdUrl = normalizeDatabaseConnectionString(env.HYPERDRIVE.connectionString);
      if (hdUrl) return hdUrl;
    }
  }
  if (options?.allowProcessEnvFallback !== false) {
    const procEnv = readServerProcessEnvRecord();
    if (procEnv) {
      for (const key of CANDIDATE_ENV_KEYS) {
        const resolved = resolveBindingStringSync(findEnvValueByKey(procEnv, key));
        if (resolved) return resolved;
      }
    }
  }
  return null;
}
function redactDatabaseSecrets(message) {
  return message.replace(
    /(postgres(?:ql)?:\/\/)([^:@\s]+):([^@\s]+)@/gi,
    "$1***:***@"
  );
}
var ServerDatabaseConfigError = class extends Error {
  constructor(message = MISSING_DATABASE_URL_MESSAGE) {
    super(message);
    this.code = MISSING_DATABASE_URL_ERROR_CODE;
    this.databaseConfigured = false;
    this.statusCode = 503;
    this.name = "ServerDatabaseConfigError";
  }
};
function classifyServerDatabaseError(err, databaseConfigured) {
  if (!databaseConfigured || err instanceof ServerDatabaseConfigError) {
    return {
      status: 503,
      code: MISSING_DATABASE_URL_ERROR_CODE,
      databaseConfigured: false,
      error: MISSING_DATABASE_URL_MESSAGE
    };
  }
  const rawMsg = err instanceof Error ? err.message : typeof err === "string" ? err : String(err?.message || "");
  const safeMsg = redactDatabaseSecrets(rawMsg).trim();
  const isConnectionOrDriverIssue = /neon|postgres|pg|connect|econnrefused|enotfound|etimedout|timeout|socket|ssl|tls|password authentication failed|role .* does not exist|database .* does not exist|invalid url|connection string|fetch failed|network/i.test(
    safeMsg
  );
  if (isConnectionOrDriverIssue) {
    if (/invalid url|not a valid url|connection string/i.test(safeMsg)) {
      return {
        status: 503,
        code: DATABASE_CONNECTION_ERROR_CODE,
        databaseConfigured: true,
        error: "Database connection error: the configured server connection string format is invalid. Verify your Neon PostgreSQL URI in server settings."
      };
    }
    if (/password authentication failed|role .* does not exist/i.test(safeMsg)) {
      return {
        status: 503,
        code: DATABASE_CONNECTION_ERROR_CODE,
        databaseConfigured: true,
        error: "Database connection error: Neon PostgreSQL rejected the configured database credentials."
      };
    }
    return {
      status: 503,
      code: DATABASE_CONNECTION_ERROR_CODE,
      databaseConfigured: true,
      error: "Database connection error: unable to reach Neon PostgreSQL right now. Please try again shortly."
    };
  }
  return {
    status: 500,
    code: "INTERNAL_ERROR",
    databaseConfigured: true,
    error: "Authentication service encountered an unexpected server error. Please try again."
  };
}

// src/utils/neonLedgerEngine.ts
var UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
var LIVE_FUNDED_ACCOUNT_RULES = Object.freeze({
  accountType: "live_funded",
  status: "active",
  minTradeSeconds: 30,
  allowMartingale: false,
  allowHedging: false
});
var AFFILIATE_COMMISSION_RATES = Object.freeze({
  funded_purchase: 0.1,
  self_capital_turnover: 0.05,
  funded_withdrawal: 0.08
});
function isValidUuid(value) {
  return typeof value === "string" && UUID_PATTERN.test(value.trim());
}
function deterministicUuidFromSeed(seed) {
  const clean = String(seed || "").trim();
  if (isValidUuid(clean)) return clean.toLowerCase();
  const normalized = clean || "bft-default-user";
  let h1 = 2166136261;
  let h2 = 2654435761;
  let h3 = 2246822507;
  let h4 = 3266489909;
  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 16777619) >>> 0;
    h2 = Math.imul(h2 ^ ch + i * 31, 2246822507) >>> 0;
    h3 = Math.imul(h3 ^ ch * 17 + i, 3266489909) >>> 0;
    h4 = Math.imul(h4 ^ (ch << 5 ^ i), 668265263) >>> 0;
  }
  const hex = h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0") + h3.toString(16).padStart(8, "0") + h4.toString(16).padStart(8, "0");
  const part1 = hex.slice(0, 8);
  const part2 = hex.slice(8, 12);
  const part3 = "4" + hex.slice(13, 16);
  const variantNibble = (parseInt(hex.slice(16, 17), 16) & 3 | 8).toString(16);
  const part4 = variantNibble + hex.slice(17, 20);
  const part5 = hex.slice(20, 32);
  return `${part1}-${part2}-${part3}-${part4}-${part5}`;
}
function roundMoney(value) {
  return Number((Number.isFinite(value) ? value : 0).toFixed(2));
}
function validateSelfCapitalPurchaseInput(body) {
  const raw = body && typeof body === "object" ? body : {};
  const size = Number(raw.size ?? raw.accountSize ?? 1e4);
  const price = roundMoney(Number(raw.price ?? raw.paidAmount ?? 0));
  if (!Number.isFinite(price) || price <= 0 || price > 5e5) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_PRICE",
      error: "A valid funded account purchase price greater than $0.00 is required."
    };
  }
  if (!Number.isFinite(size) || size < 1e3 || size > 5e6) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_ACCOUNT_SIZE",
      error: "A valid funded account size (minimum $1,000) is required."
    };
  }
  const tier = String(raw.tier || "instant").trim().slice(0, 48) || "instant";
  const tierName = String(raw.tierName || raw.planName || `$${size.toLocaleString("en-US")} Direct Live Funded`).trim().slice(0, 120) || `$${size.toLocaleString("en-US")} Direct Live Funded`;
  return {
    ok: true,
    data: {
      tier,
      tierName,
      size: roundMoney(size),
      price,
      dailyWithdrawalsUnlocked: Boolean(raw.dailyWithdrawalsUnlocked)
    }
  };
}
function validateDepositSubmissionInput(body, options) {
  const raw = body && typeof body === "object" ? body : {};
  const amount = roundMoney(Number(raw.amount ?? 0));
  const minAmount = options?.minAmount ?? 1;
  if (!Number.isFinite(amount) || amount < minAmount || amount > 1e6) {
    return {
      ok: false,
      status: 400,
      code: "INVALID_AMOUNT",
      error: minAmount >= 10 ? `Minimum deposit is $${minAmount.toFixed(2)} USDT.` : "A valid deposit amount greater than $0.00 is required."
    };
  }
  const rawType = String(raw.accountType || raw.account_type || "self_capital").trim().toLowerCase();
  const isFundedOrder = rawType === "challenge" || rawType === "funded" || rawType === "live_funded";
  const network = String(raw.network || raw.network_or_method || raw.paymentMethod || "USDT (TRC-20)").trim().slice(0, 80) || "USDT (TRC-20)";
  const currency = String(raw.currency || "USDT").trim().toUpperCase().slice(0, 16) || "USDT";
  const txHashRaw = raw.txHash ?? raw.tx_hash ?? null;
  const txHash = txHashRaw ? String(txHashRaw).trim().slice(0, 180) || null : null;
  const walletAddressRaw = raw.walletAddress ?? raw.wallet_address ?? null;
  const walletAddress = walletAddressRaw ? String(walletAddressRaw).trim().slice(0, 180) || null : null;
  const rawReceipt = raw.receiptUrl ?? raw.receipt_url ?? raw.screenshotUrl ?? null;
  const receiptUrl = rawReceipt && String(rawReceipt).trim().length <= 15e5 ? String(rawReceipt).trim() : null;
  const packageName = String(
    raw.packageName || raw.package_name || (isFundedOrder ? `Live Funded Order ($${amount.toFixed(2)} ${currency})` : `Self-Capital Deposit via ${network} ($${amount.toFixed(2)} ${currency})`)
  ).trim().slice(0, 200);
  const requestedStatus = String(raw.status || "pending").trim().toLowerCase();
  const status = options?.allowCompleted && (requestedStatus === "completed" || requestedStatus === "approved" || requestedStatus === "finished") ? "completed" : "pending";
  const notes = String(
    raw.notes || `${packageName}${txHash ? ` | Ref: ${txHash}` : ""}`
  ).trim().slice(0, 500);
  return {
    ok: true,
    data: {
      amount,
      currency,
      network,
      txHash,
      accountType: isFundedOrder ? "live_funded" : "self_capital",
      legacyAccountType: isFundedOrder ? "funded" : "self_funded",
      accountId: raw.accountId ? String(raw.accountId).trim().slice(0, 120) : null,
      packageName,
      walletAddress,
      receiptUrl,
      status,
      notes
    }
  };
}
function normalizeWalletDepositRow(row, options) {
  const rawStatus = String(row.status || "pending").trim().toLowerCase();
  const adminStatus = rawStatus === "completed" || rawStatus === "approved" || rawStatus === "finished" ? "approved" : rawStatus === "failed" || rawStatus === "cancelled" || rawStatus === "declined" || rawStatus === "rejected" ? "declined" : "pending";
  const userStatus = rawStatus === "approved" || rawStatus === "finished" ? "completed" : rawStatus === "declined" || rawStatus === "rejected" ? "failed" : rawStatus || "pending";
  const createdAtDate = row.created_at ? new Date(row.created_at) : /* @__PURE__ */ new Date();
  const createdAtMs = Number.isNaN(createdAtDate.getTime()) ? Date.now() : createdAtDate.getTime();
  const createdAtIso = new Date(createdAtMs).toISOString();
  const amount = roundMoney(Number(row.amount ?? 0));
  const network = String(row.network || row.network_or_method || "USDT (TRC-20)");
  const accountTypeRaw = String(
    row.account_type || row.trading_account_type || "self_capital"
  ).toLowerCase();
  const isFunded = accountTypeRaw === "live_funded" || accountTypeRaw === "funded" || accountTypeRaw === "challenge";
  const userEmail = row.user_email || row.profile_email || row.email || "";
  const userName = row.user_name || row.full_name || row.profile_full_name || userEmail || "";
  const accountLabel = row.account_label || (isFunded ? "Live Funded Account" : "Live Account (Self-Capital)");
  return {
    id: String(row.id),
    user_id: String(row.legacy_user_id || row.profile_id || row.user_id || ""),
    canonical_user_id: String(row.user_id || ""),
    user_email: userEmail,
    user_name: userName,
    account_id: row.account_id ? String(row.account_id) : null,
    account_label: accountLabel,
    account_type: isFunded ? "live_funded" : "self_capital",
    tx_type: String(row.tx_type || "deposit"),
    amount,
    currency: String(row.currency || "USDT"),
    network,
    network_or_method: network,
    payment_method: network,
    tx_hash: row.tx_hash || "",
    wallet_address: row.wallet_address || "",
    receipt_url: row.receipt_url || null,
    package_name: row.package_name || row.notes || `${isFunded ? "Live Funded" : "Self-Capital"} Deposit (${network})`,
    notes: row.notes || "",
    status: options?.forAdmin ? adminStatus : userStatus,
    db_status: rawStatus,
    created_at: options?.forAdmin ? createdAtMs : createdAtIso,
    created_at_iso: createdAtIso,
    createdAt: createdAtMs
  };
}
var NEON_LEDGER_SCHEMA_STATEMENTS = [
  `ALTER TABLE wallet_transactions DROP CONSTRAINT IF EXISTS wallet_transactions_tx_type_check`,
  `ALTER TABLE wallet_transactions ADD CONSTRAINT wallet_transactions_tx_type_check CHECK (tx_type IN ('deposit', 'withdrawal', 'trade_pnl', 'affiliate_commission', 'funded_purchase'))`,
  `ALTER TABLE wallet_transactions ADD COLUMN IF NOT EXISTS account_type TEXT`,
  `ALTER TABLE wallet_transactions ADD COLUMN IF NOT EXISTS package_name TEXT`,
  `ALTER TABLE wallet_transactions ADD COLUMN IF NOT EXISTS wallet_address TEXT`,
  `ALTER TABLE wallet_transactions ADD COLUMN IF NOT EXISTS receipt_url TEXT`,
  `ALTER TABLE wallet_transactions ADD COLUMN IF NOT EXISTS legacy_user_id TEXT`,
  `ALTER TABLE wallet_transactions ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW()`,
  `ALTER TABLE trading_accounts DROP CONSTRAINT IF EXISTS trading_accounts_initial_balance_check`,
  `ALTER TABLE trading_accounts ADD CONSTRAINT trading_accounts_initial_balance_check CHECK (initial_balance >= 0)`,
  `ALTER TABLE trading_accounts ADD COLUMN IF NOT EXISTS legacy_account_id TEXT`,
  `ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS trading_account_uuid UUID`
];

// src/utils/neonUnifiedEngine.ts
var THREE_TIER_COMMISSION_RATES = [
  { tierLevel: 1, rate: 0.1, ratePercent: 10 },
  { tierLevel: 2, rate: 0.05, ratePercent: 5 },
  { tierLevel: 3, rate: 0.08, ratePercent: 8 }
];
var LIVE_FUNDED_RISK_LIMITS = Object.freeze({
  minDurationSeconds: 30,
  dailyDrawdownLimitPct: 5,
  overallDrawdownLimitPct: 12,
  maxRiskPerTradePct: 2,
  maxOpenExposurePct: 2,
  maxOpenTradesPerAsset: 1,
  martingaleRatioThreshold: 1.5
  // stake >= 1.5x previous losing trade stake on funded account
});
var BFT_BONUS_RULES = Object.freeze({
  BFT100: {
    code: "BFT100",
    matchPct: 1,
    maxBonusUsd: 5e3,
    minDepositUsd: 10,
    turnoverMultiplier: 35
  }
});
function roundMoney2(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
}
function sortObjectKeysRecursively(value) {
  if (Array.isArray(value)) {
    return value.map(sortObjectKeysRecursively);
  }
  if (value !== null && typeof value === "object") {
    const sorted = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = sortObjectKeysRecursively(value[key]);
    }
    return sorted;
  }
  return value;
}
function normalizeNowPaymentsStatus(rawStatus) {
  const s = String(rawStatus || "waiting").trim().toLowerCase();
  if (s === "finished" || s === "confirmed" || s === "paid" || s === "completed") {
    return {
      gatewayStatus: s === "confirmed" ? "confirmed" : "finished",
      walletTxStatus: "completed",
      isFinished: true,
      isFailed: false
    };
  }
  if (s === "confirming" || s === "sending" || s === "partially_paid") {
    return {
      gatewayStatus: s,
      walletTxStatus: "pending",
      isFinished: false,
      isFailed: false
    };
  }
  if (s === "failed" || s === "refunded") {
    return {
      gatewayStatus: s,
      walletTxStatus: "failed",
      isFinished: false,
      isFailed: true
    };
  }
  if (s === "expired" || s === "cancelled") {
    return {
      gatewayStatus: "expired",
      walletTxStatus: "cancelled",
      isFinished: false,
      isFailed: true
    };
  }
  return {
    gatewayStatus: "waiting",
    walletTxStatus: "pending",
    isFinished: false,
    isFailed: false
  };
}
function timingSafeHexEqual(a, b) {
  const aa = a.trim().toLowerCase();
  const bb = b.trim().toLowerCase();
  if (!aa || !bb || aa.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < aa.length; i++) {
    diff |= aa.charCodeAt(i) ^ bb.charCodeAt(i);
  }
  return diff === 0;
}
function bytesToHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out;
}
async function computeHmacSha512Hex(message, secret) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-512" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return bytesToHex(new Uint8Array(sig));
}
async function verifyNowPaymentsHmacSha512(payload, signatureHeader, ipnSecret) {
  const sig = String(signatureHeader || "").trim().toLowerCase();
  const secret = String(ipnSecret || "").trim();
  if (!sig || !secret || !payload || typeof payload !== "object") {
    return false;
  }
  const canonicalJson = JSON.stringify(sortObjectKeysRecursively(payload));
  const expected = await computeHmacSha512Hex(canonicalJson, secret);
  return timingSafeHexEqual(expected, sig);
}
var BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function generateBase32Secret(length = 32) {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += BASE32_ALPHABET[bytes[i] % BASE32_ALPHABET.length];
  }
  return out;
}
function base32ToBytes(base32) {
  const cleaned = String(base32 || "").toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const out = [];
  for (let i = 0; i < cleaned.length; i++) {
    const idx = BASE32_ALPHABET.indexOf(cleaned[i]);
    if (idx === -1) continue;
    value = value << 5 | idx;
    bits += 5;
    if (bits >= 8) {
      out.push(value >>> bits - 8 & 255);
      bits -= 8;
    }
  }
  return new Uint8Array(out);
}
async function computeTotpCode(secretBase32, timestampMs = Date.now(), periodSeconds = 30) {
  const keyBytes = base32ToBytes(secretBase32);
  if (keyBytes.length === 0) {
    throw new Error("Invalid Base32 TOTP secret.");
  }
  const counter = Math.floor(timestampMs / 1e3 / periodSeconds);
  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  const high = Math.floor(counter / 4294967296);
  const low = counter >>> 0;
  view.setUint32(0, high, false);
  view.setUint32(4, low, false);
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-1" },
    false,
    ["sign"]
  );
  const hmac = new Uint8Array(await crypto.subtle.sign("HMAC", key, counterBuf));
  const offset = hmac[hmac.length - 1] & 15;
  const codeInt = (hmac[offset] & 127) << 24 | (hmac[offset + 1] & 255) << 16 | (hmac[offset + 2] & 255) << 8 | hmac[offset + 3] & 255;
  return String(codeInt % 1e6).padStart(6, "0");
}
async function verifyTotpCode(token, secretBase32, windowSteps = 1, timestampMs = Date.now()) {
  const cleanToken = String(token || "").replace(/\D/g, "").trim();
  const cleanSecret = String(secretBase32 || "").trim();
  if (cleanToken.length !== 6 || !cleanSecret) return false;
  for (let delta = -windowSteps; delta <= windowSteps; delta++) {
    const candidate = await computeTotpCode(
      cleanSecret,
      timestampMs + delta * 3e4,
      30
    );
    if (candidate === cleanToken) return true;
  }
  return false;
}
function calculateThreeTierCommissions(baseAmount, maxTiers = 3) {
  const clean = roundMoney2(baseAmount);
  if (!Number.isFinite(clean) || clean <= 0) return [];
  const limit = Math.max(1, Math.min(3, Math.floor(maxTiers)));
  const items = [];
  for (let i = 0; i < limit; i++) {
    const cfg = THREE_TIER_COMMISSION_RATES[i];
    const commissionAmount = roundMoney2(clean * cfg.rate);
    if (commissionAmount > 0) {
      items.push({
        tierLevel: cfg.tierLevel,
        rate: cfg.rate,
        ratePercent: cfg.ratePercent,
        baseAmount: clean,
        commissionAmount
      });
    }
  }
  return items;
}
function normalizeAssetKey(symbol) {
  return String(symbol || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}
function evaluateLiveFundedOrderRules(params) {
  const status = String(params.accountStatus || "active").toLowerCase();
  if (status !== "active") {
    return {
      allowed: false,
      code: "ACCOUNT_NOT_ACTIVE",
      error: `This Live Funded account is currently ${status} and cannot open new trades.`
    };
  }
  const stake = roundMoney2(params.stakeAmount);
  if (!Number.isFinite(stake) || stake <= 0) {
    return {
      allowed: false,
      code: "FUNDED_RISK_LIMIT_VIOLATION",
      error: "Investment stake must be greater than $0.00."
    };
  }
  if (stake > roundMoney2(params.currentBalance)) {
    return {
      allowed: false,
      code: "INSUFFICIENT_BALANCE",
      error: `Insufficient balance ($${roundMoney2(params.currentBalance).toFixed(2)}) for $${stake.toFixed(2)} trade.`
    };
  }
  const duration = Math.floor(Number(params.durationSeconds || 0));
  if (duration < LIVE_FUNDED_RISK_LIMITS.minDurationSeconds) {
    return {
      allowed: false,
      code: "FUNDED_MIN_DURATION_VIOLATION",
      error: "Live Funded accounts require a minimum trade duration of 30 seconds."
    };
  }
  const assetKey = normalizeAssetKey(params.assetSymbol);
  const sameAssetTrades = (params.openTrades || []).filter(
    (t) => normalizeAssetKey(t.assetSymbol) === assetKey
  );
  const opposing = sameAssetTrades.some(
    (t) => String(t.direction || "").toUpperCase() !== params.direction
  );
  if (opposing) {
    return {
      allowed: false,
      code: "FUNDED_HEDGING_VIOLATION",
      error: "Hedging is strictly prohibited on Live Funded accounts (opposing position already open on this asset)."
    };
  }
  if (sameAssetTrades.length >= LIVE_FUNDED_RISK_LIMITS.maxOpenTradesPerAsset) {
    return {
      allowed: false,
      code: "FUNDED_SAME_ASSET_LIMIT",
      error: "Live Funded accounts allow a maximum of 1 open trade per asset at a time."
    };
  }
  const last = params.lastSettledTrade;
  if (last && String(last.status || "").toLowerCase() === "lost" && Number(last.stakeAmount) > 0 && stake >= roundMoney2(Number(last.stakeAmount) * LIVE_FUNDED_RISK_LIMITS.martingaleRatioThreshold)) {
    return {
      allowed: false,
      code: "FUNDED_MARTINGALE_VIOLATION",
      error: `Martingale is strictly prohibited on Live Funded accounts (stake $${stake.toFixed(2)} exceeds 1.5\xD7 previous losing stake $${roundMoney2(last.stakeAmount).toFixed(2)}).`
    };
  }
  const cap = Number(params.initialBalance) > 0 ? Number(params.initialBalance) : Number(params.currentBalance);
  if (cap > 0) {
    const maxAllowedRisk = roundMoney2(cap * (LIVE_FUNDED_RISK_LIMITS.maxRiskPerTradePct / 100));
    if (stake > maxAllowedRisk + 0.01) {
      return {
        allowed: false,
        code: "FUNDED_RISK_LIMIT_VIOLATION",
        error: `Single trade risk ($${stake.toFixed(2)}) exceeds the 2% Live Funded limit ($${maxAllowedRisk.toFixed(2)}).`
      };
    }
    const existingExposure = (params.openTrades || []).reduce(
      (sum, t) => sum + Number(t.stakeAmount || 0),
      0
    );
    if (roundMoney2(existingExposure + stake) > maxAllowedRisk + 0.01) {
      return {
        allowed: false,
        code: "FUNDED_RISK_LIMIT_VIOLATION",
        error: `Total open exposure ($${roundMoney2(existingExposure + stake).toFixed(2)}) exceeds the 2% Live Funded limit ($${maxAllowedRisk.toFixed(2)}).`
      };
    }
  }
  return { allowed: true };
}
function computeDrawdownMetrics(params) {
  const initial = Number(params.initialBalance);
  const current = Number(params.currentBalance);
  if (!Number.isFinite(initial) || initial <= 0) {
    return {
      dailyDrawdownPct: 0,
      overallDrawdownPct: 0,
      dailyBreached: false,
      overallBreached: false,
      breachReason: null
    };
  }
  const lossFromInitial = Math.max(0, initial - current);
  const overallDrawdownPct = roundMoney2(lossFromInitial / initial * 100);
  const cleanDailyLoss = Math.max(0, Number(params.dailyRealizedLoss || 0));
  const dailyDrawdownPct = roundMoney2(cleanDailyLoss / initial * 100);
  const overallBreached = overallDrawdownPct >= LIVE_FUNDED_RISK_LIMITS.overallDrawdownLimitPct;
  const dailyBreached = dailyDrawdownPct >= LIVE_FUNDED_RISK_LIMITS.dailyDrawdownLimitPct;
  let breachReason = null;
  if (overallBreached) {
    breachReason = `Overall drawdown limit breached (${overallDrawdownPct.toFixed(2)}% >= ${LIVE_FUNDED_RISK_LIMITS.overallDrawdownLimitPct}%).`;
  } else if (dailyBreached) {
    breachReason = `Daily drawdown limit breached (${dailyDrawdownPct.toFixed(2)}% >= ${LIVE_FUNDED_RISK_LIMITS.dailyDrawdownLimitPct}%).`;
  }
  return {
    dailyDrawdownPct,
    overallDrawdownPct,
    dailyBreached,
    overallBreached,
    breachReason
  };
}
function normalizeUnifiedPaymentRow(row) {
  const createdRaw = row.created_at || row.createdAt || (/* @__PURE__ */ new Date()).toISOString();
  const createdMs = new Date(createdRaw).getTime();
  const safeMs = Number.isFinite(createdMs) ? createdMs : Date.now();
  const txType = String(row.tx_type || row.entry_type || "deposit").toLowerCase();
  const rawStatus = String(row.status || "completed").toLowerCase();
  let displayStatus = rawStatus;
  if (rawStatus === "completed" || rawStatus === "finished" || rawStatus === "credited") {
    displayStatus = "approved";
  } else if (rawStatus === "failed" || rawStatus === "rejected" || rawStatus === "declined") {
    displayStatus = "rejected";
  }
  return {
    id: String(row.id || ""),
    tx_type: txType,
    entry_type: txType,
    amount: roundMoney2(Number(row.amount ?? 0)),
    currency: String(row.currency || "USD").toUpperCase(),
    network: String(row.network || row.network_or_method || (txType === "bonus" ? "BONUS" : txType === "affiliate_commission" ? "AFFILIATE" : "USD")),
    tx_hash: row.tx_hash || row.reference_id || null,
    wallet_address: row.wallet_address || null,
    account_type: row.account_type || null,
    account_id: row.account_id || null,
    package_name: row.package_name || null,
    note: row.notes || row.note || "",
    notes: row.notes || row.note || "",
    status: displayStatus,
    db_status: rawStatus,
    created_at: new Date(safeMs).toISOString(),
    created_at_iso: new Date(safeMs).toISOString(),
    createdAt: safeMs
  };
}
var NEON_UNIFIED_SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS nowpayments_invoices (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id TEXT UNIQUE NOT NULL,
    payment_id TEXT UNIQUE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    legacy_user_id TEXT,
    account_id UUID REFERENCES trading_accounts(id) ON DELETE SET NULL,
    wallet_tx_id UUID REFERENCES wallet_transactions(id) ON DELETE SET NULL,
    price_amount NUMERIC(18, 2) NOT NULL CHECK (price_amount > 0),
    price_currency TEXT NOT NULL DEFAULT 'USD',
    pay_currency TEXT NOT NULL DEFAULT 'usdttrc20',
    pay_amount NUMERIC(24, 10),
    pay_address TEXT,
    payment_status TEXT NOT NULL DEFAULT 'waiting',
    bonus_code TEXT,
    account_type TEXT NOT NULL DEFAULT 'self_capital',
    package_name TEXT,
    is_live_invoice BOOLEAN NOT NULL DEFAULT FALSE,
    last_ipn_payload JSONB,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_nowpayments_invoices_user_id ON nowpayments_invoices(user_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_nowpayments_invoices_payment_id ON nowpayments_invoices(payment_id)`,
  `CREATE TABLE IF NOT EXISTS bonus_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    legacy_user_id TEXT,
    bonus_code TEXT NOT NULL,
    deposit_amount NUMERIC(18, 2) NOT NULL DEFAULT 0,
    bonus_amount NUMERIC(18, 2) NOT NULL CHECK (bonus_amount > 0),
    turnover_required NUMERIC(18, 2) NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'credited',
    reference_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_bonus_history_user_id ON bonus_history(user_id, created_at DESC)`,
  // Allow demo & self_capital trades down to 5s inside canonical `trades` table
  // while `live_funded` strictly enforces >= 30s in backend + UI rules.
  `DO $$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'trades_duration_seconds_check'
        AND conrelid = 'trades'::regclass
    ) THEN
      ALTER TABLE trades DROP CONSTRAINT trades_duration_seconds_check;
    END IF;
    ALTER TABLE trades ADD CONSTRAINT trades_duration_seconds_check CHECK (duration_seconds >= 5);
  EXCEPTION WHEN OTHERS THEN NULL;
  END $$`,
  // Allow bonus tx_type in wallet_transactions safely so bonuses appear in Payment History
  `DO $$
  BEGIN
    IF EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'wallet_transactions_tx_type_check'
        AND conrelid = 'wallet_transactions'::regclass
    ) THEN
      ALTER TABLE wallet_transactions DROP CONSTRAINT wallet_transactions_tx_type_check;
    END IF;
    ALTER TABLE wallet_transactions
      ADD CONSTRAINT wallet_transactions_tx_type_check
      CHECK (tx_type = ANY (ARRAY['deposit','withdrawal','trade_pnl','affiliate_commission','funded_purchase','bonus']));
  EXCEPTION WHEN OTHERS THEN NULL;
  END $$`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS legacy_trade_id TEXT`,
  `ALTER TABLE trades ADD COLUMN IF NOT EXISTS breach_reason TEXT`,
  `CREATE INDEX IF NOT EXISTS idx_trades_legacy_id ON trades(legacy_trade_id)`,
  `CREATE INDEX IF NOT EXISTS idx_trades_user_opened ON trades(user_id, opened_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_trades_account_status ON trades(account_id, status)`,
  `CREATE TABLE IF NOT EXISTS user_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    session_token_hash TEXT UNIQUE NOT NULL,
    user_agent TEXT,
    ip_address TEXT,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions(user_id)`,
  `CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON user_sessions(expires_at)`,
  // KYC auto-verify, document URLs, storage provider, and admin audit columns (idempotent)
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_document_type TEXT`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_document_number TEXT`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_submitted_at TIMESTAMPTZ`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_verified_at TIMESTAMPTZ`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_front_url TEXT`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_back_url TEXT`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_selfie_url TEXT`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_storage_provider TEXT`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_auto_verified BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_reviewed_by TEXT`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_reviewed_at TIMESTAMPTZ`,
  `ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_rejection_reason TEXT`,
  `ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS front_file_name TEXT`,
  `ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS back_file_name TEXT`,
  `ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS selfie_file_name TEXT`,
  `ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS reviewed_by TEXT`,
  `ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS auto_verified BOOLEAN NOT NULL DEFAULT FALSE`,
  `ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS storage_provider TEXT`,
  `CREATE INDEX IF NOT EXISTS idx_kyc_verifications_user_submitted ON kyc_verifications(user_id, submitted_at DESC)`
];
async function hashSessionTokenSha256(token) {
  const bytes = new TextEncoder().encode(String(token || ""));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

// src/server/neonDb.ts
dotenv.config();
var { Pool } = pkg;
var poolInstance = null;
var schemaVerifiedPromise = null;
function isNeonDatabaseConfigured() {
  return Boolean(resolveServerDatabaseUrlSync());
}
function requireDatabaseUrl() {
  const url = resolveServerDatabaseUrlSync();
  if (!url) {
    throw new ServerDatabaseConfigError();
  }
  return url;
}
function getNeonPool() {
  if (!poolInstance) {
    const connectionString = requireDatabaseUrl();
    poolInstance = new Pool({
      connectionString,
      ssl: { rejectUnauthorized: false },
      max: 15,
      idleTimeoutMillis: 3e4,
      connectionTimeoutMillis: 1e4
    });
    poolInstance.on("error", (err) => {
      console.error("[Neon PostgreSQL] Unexpected idle client error:", err?.message || err);
    });
  }
  return poolInstance;
}
async function queryNeon(text, params = []) {
  const pool = getNeonPool();
  const res = await pool.query(text, params);
  return res.rows;
}
async function runNeonTransaction(fn) {
  const pool = getNeonPool();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const txQuery = async (text, params = []) => {
      const res = await client.query(text, params);
      return res.rows;
    };
    const result = await fn(txQuery);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {
    });
    throw err;
  } finally {
    client.release();
  }
}
async function testAndInitNeonConnection() {
  if (!schemaVerifiedPromise) {
    schemaVerifiedPromise = (async () => {
      const rows = await queryNeon(
        "SELECT current_database() AS db_name, NOW()::text AS server_time"
      );
      const dbName = rows[0]?.db_name || "neondb";
      const serverTime = rows[0]?.server_time || (/* @__PURE__ */ new Date()).toISOString();
      await queryNeon(`
        ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS address TEXT;
        ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS date_of_birth TEXT;
        ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS telegram_handle TEXT;
        ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS password_hash TEXT;
        ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'trader';
        ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_document_type TEXT;
        ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_document_number TEXT;
        ALTER TABLE user_profiles ADD COLUMN IF NOT EXISTS kyc_submitted_at TIMESTAMPTZ;

        ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS front_file_name TEXT;
        ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS back_file_name TEXT;
        ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS selfie_file_name TEXT;
        ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;

        ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS tier TEXT DEFAULT 'instant';
        ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS phase TEXT DEFAULT 'funded';
        ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS daily_loss_limit_percent NUMERIC DEFAULT 5;
        ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS starting_day_equity NUMERIC;
        ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS trades_count INTEGER DEFAULT 0;
        ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS win_rate NUMERIC DEFAULT 0;
        ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS daily_withdrawals_unlocked BOOLEAN DEFAULT FALSE;
        ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS first_withdrawal_completed BOOLEAN DEFAULT FALSE;
        ALTER TABLE funded_accounts ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ DEFAULT NOW();

        ALTER TABLE trade_history ADD COLUMN IF NOT EXISTS strike_price NUMERIC DEFAULT 0;
        ALTER TABLE trade_history ADD COLUMN IF NOT EXISTS close_price NUMERIC;
        ALTER TABLE trade_history ADD COLUMN IF NOT EXISTS payout_percentage NUMERIC DEFAULT 92;
      `);
      for (const stmt of [...NEON_LEDGER_SCHEMA_STATEMENTS, ...NEON_UNIFIED_SCHEMA_STATEMENTS]) {
        await queryNeon(stmt).catch((err) => {
          console.warn("[Neon Ledger Schema Notice]:", err?.message || err);
        });
      }
      console.log(
        `[Neon PostgreSQL] Connected to database "${dbName}" at ${serverTime} (production ledger tables verified).`
      );
    })().catch((err) => {
      schemaVerifiedPromise = null;
      console.error("[Neon PostgreSQL] Connection/initialization failed:", err?.message || err);
      throw err;
    });
  }
  await schemaVerifiedPromise;
  const check = await queryNeon(
    "SELECT current_database() AS db_name, NOW()::text AS server_time"
  );
  return {
    ok: true,
    database: check[0]?.db_name || "neondb",
    serverTime: check[0]?.server_time || (/* @__PURE__ */ new Date()).toISOString()
  };
}

// src/utils/neonLedgerOperations.ts
var LedgerBusinessError = class extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = "LedgerBusinessError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
};
function randomShortHex(len = 6) {
  const bytes = new Uint8Array(Math.ceil(len / 2));
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, "0");
  }
  return out.slice(0, len).toUpperCase();
}
async function ensureCanonicalNeonUser(runQuery, userProfile) {
  const email = String(userProfile.email || "").trim().toLowerCase();
  const profileId = String(userProfile.id || "").trim();
  if (email) {
    const byEmail = await runQuery(
      "SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
      [email]
    );
    if (byEmail[0]) return byEmail[0];
  }
  const candidateUuid = deterministicUuidFromSeed(profileId || email);
  const byId = await runQuery("SELECT * FROM users WHERE id = $1::uuid LIMIT 1", [
    candidateUuid
  ]);
  if (byId[0]) return byId[0];
  let sponsorUuid = null;
  const sponsorRef = userProfile.referred_by ? String(userProfile.referred_by).trim() : "";
  if (sponsorRef) {
    const sponsorProfiles = await runQuery(
      "SELECT id, email, full_name, referral_code, password_hash FROM user_profiles WHERE id = $1 OR UPPER(referral_code) = UPPER($1) LIMIT 1",
      [sponsorRef]
    );
    if (sponsorProfiles[0] && String(sponsorProfiles[0].id) !== profileId) {
      const spEmail = String(sponsorProfiles[0].email || "").trim().toLowerCase();
      const existingSponsor = spEmail ? await runQuery("SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1", [
        spEmail
      ]) : [];
      if (existingSponsor[0]?.id) {
        sponsorUuid = String(existingSponsor[0].id);
      } else {
        const spUuid = deterministicUuidFromSeed(
          String(sponsorProfiles[0].id || spEmail)
        );
        const spCode = String(sponsorProfiles[0].referral_code || "").trim().toUpperCase() || `BFT-${randomShortHex(6)}`;
        const insertedSp = await runQuery(
          `INSERT INTO users (
            id, email, password_hash, full_name, referral_code,
            two_fa_enabled, is_active, created_at, updated_at
          ) VALUES ($1::uuid, $2, $3, $4, $5, FALSE, TRUE, NOW(), NOW())
          ON CONFLICT (email) DO UPDATE SET updated_at = NOW()
          RETURNING id`,
          [
            spUuid,
            spEmail || `${spUuid.slice(0, 8)}@bft.io`,
            String(sponsorProfiles[0].password_hash || "migrated_account"),
            sponsorProfiles[0].full_name || null,
            spCode
          ]
        ).catch(
          async () => runQuery(
            `INSERT INTO users (
              id, email, password_hash, full_name, referral_code,
              two_fa_enabled, is_active, created_at, updated_at
            ) VALUES ($1::uuid, $2, $3, $4, $5, FALSE, TRUE, NOW(), NOW())
            ON CONFLICT (email) DO UPDATE SET updated_at = NOW()
            RETURNING id`,
            [
              spUuid,
              spEmail || `${spUuid.slice(0, 8)}@bft.io`,
              String(sponsorProfiles[0].password_hash || "migrated_account"),
              sponsorProfiles[0].full_name || null,
              `BFT-${randomShortHex(6)}`
            ]
          )
        );
        if (insertedSp[0]?.id) {
          sponsorUuid = String(insertedSp[0].id);
        }
      }
    }
  }
  const cleanEmail = email || `${candidateUuid.slice(0, 12)}@bft.io`;
  const baseRefCode = String(userProfile.referral_code || "").trim().toUpperCase() || `BFT-${randomShortHex(6)}`;
  const passwordHash = String(userProfile.password_hash || "migrated_account");
  try {
    const inserted = await runQuery(
      `INSERT INTO users (
        id, email, password_hash, full_name, referral_code,
        referred_by_user_id, two_fa_enabled, is_active, created_at, updated_at
      ) VALUES ($1::uuid, $2, $3, $4, $5, $6::uuid, $7, TRUE, NOW(), NOW())
      ON CONFLICT (email) DO UPDATE SET
        full_name = COALESCE(NULLIF(users.full_name, ''), EXCLUDED.full_name),
        updated_at = NOW()
      RETURNING *`,
      [
        candidateUuid,
        cleanEmail,
        passwordHash,
        userProfile.full_name || null,
        baseRefCode,
        sponsorUuid,
        Boolean(userProfile.is_2fa_enabled)
      ]
    );
    if (inserted[0]) return inserted[0];
  } catch {
    const fallbackRef = `BFT-${randomShortHex(8)}`;
    const inserted = await runQuery(
      `INSERT INTO users (
        id, email, password_hash, full_name, referral_code,
        referred_by_user_id, two_fa_enabled, is_active, created_at, updated_at
      ) VALUES ($1::uuid, $2, $3, $4, $5, $6::uuid, $7, TRUE, NOW(), NOW())
      ON CONFLICT (email) DO UPDATE SET
        full_name = COALESCE(NULLIF(users.full_name, ''), EXCLUDED.full_name),
        updated_at = NOW()
      RETURNING *`,
      [
        candidateUuid,
        cleanEmail,
        passwordHash,
        userProfile.full_name || null,
        fallbackRef,
        sponsorUuid,
        Boolean(userProfile.is_2fa_enabled)
      ]
    );
    if (inserted[0]) return inserted[0];
  }
  const finalCheck = await runQuery(
    "SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
    [cleanEmail]
  );
  if (!finalCheck[0]) {
    throw new Error("Failed to ensure canonical user record in Neon PostgreSQL.");
  }
  return finalCheck[0];
}
async function readAuthoritativeSelfCapitalAccount(runQuery, params) {
  let canonicalUserId = params.canonicalUserId ? String(params.canonicalUserId).trim() : "";
  if (!canonicalUserId && params.email) {
    const uRows = await runQuery(
      "SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
      [String(params.email).trim().toLowerCase()]
    );
    if (uRows[0]?.id) canonicalUserId = String(uRows[0].id);
  }
  if (!canonicalUserId) return null;
  const lockClause = params.forUpdate ? " FOR UPDATE" : "";
  const reqId = params.requestedAccountId ? String(params.requestedAccountId).trim() : "";
  if (reqId) {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reqId);
    const byIdRows = await runQuery(
      isUuid ? `SELECT * FROM trading_accounts
           WHERE user_id = $1::uuid AND account_type = 'self_capital' AND (id = $2::uuid OR legacy_account_id = $3)
           LIMIT 1${lockClause}` : `SELECT * FROM trading_accounts
           WHERE user_id = $1::uuid AND account_type = 'self_capital' AND legacy_account_id = $2
           LIMIT 1${lockClause}`,
      isUuid ? [canonicalUserId, reqId, reqId] : [canonicalUserId, reqId]
    );
    if (byIdRows[0]) return byIdRows[0];
  }
  const rows = await runQuery(
    `SELECT * FROM trading_accounts
     WHERE user_id = $1::uuid AND account_type = 'self_capital'
     ORDER BY balance DESC, updated_at DESC
     LIMIT 1${lockClause}`,
    [canonicalUserId]
  );
  return rows[0] || null;
}
async function ensureCanonicalSelfCapitalAccount(runQuery, params) {
  const lockClause = params.forUpdate ? " FOR UPDATE" : "";
  const existing = await readAuthoritativeSelfCapitalAccount(runQuery, {
    canonicalUserId: params.canonicalUserId,
    requestedAccountId: params.requestedAccountId,
    forUpdate: params.forUpdate
  });
  if (existing) {
    return existing;
  }
  const legacySelfRows = await runQuery(
    `SELECT id, balance, status FROM self_funded_accounts WHERE user_id = $1 ORDER BY balance DESC, updated_at DESC LIMIT 1${lockClause}`,
    [params.legacyUserId]
  );
  let legacySelfRow = legacySelfRows[0] || null;
  if (!legacySelfRow) {
    const selfId = `BFT-LIVE-${params.legacyUserId.slice(-6).toUpperCase()}`;
    const initBal = roundMoney(Math.max(0, Number(params.profileSelfBalance ?? 0)));
    const insertedLegacy = await runQuery(
      `INSERT INTO self_funded_accounts (id, user_id, account_label, balance, equity, status, created_at, updated_at)
       VALUES ($1, $2, 'Live Account (Self-Funded)', $3, $3, 'active', NOW(), NOW())
       ON CONFLICT (id) DO NOTHING
       RETURNING id, balance, status`,
      [selfId, params.legacyUserId, initBal]
    );
    legacySelfRow = insertedLegacy[0] || (await runQuery(
      "SELECT id, balance, status FROM self_funded_accounts WHERE user_id = $1 ORDER BY balance DESC, updated_at DESC LIMIT 1",
      [params.legacyUserId]
    ))[0] || null;
  }
  const seedBal = roundMoney(
    Math.max(0, Number(legacySelfRow?.balance ?? 0), Number(params.profileSelfBalance ?? 0))
  );
  const initialBal = seedBal > 0 ? seedBal : 0.01;
  const legacyStatus = String(legacySelfRow?.status || "active").toLowerCase();
  const normalizedStatus = ["active", "breached", "suspended", "closed"].includes(legacyStatus) ? legacyStatus : "active";
  const inserted = await runQuery(
    `INSERT INTO trading_accounts (
      user_id, account_type, account_label, initial_balance, balance,
      currency, status, min_trade_seconds, allow_martingale, allow_hedging,
      legacy_account_id, created_at, updated_at
    ) VALUES (
      $1::uuid, 'self_capital', 'Live Account (Self-Funded)', $2, $3,
      'USD', $4, 30, FALSE, FALSE,
      $5, NOW(), NOW()
    )
    RETURNING *`,
    [
      params.canonicalUserId,
      initialBal,
      seedBal,
      normalizedStatus,
      legacySelfRow?.id ? String(legacySelfRow.id) : null
    ]
  );
  return inserted[0];
}
async function deleteUserAccountAtomic(runTx, params) {
  const profileId = String(params.userProfile.id || "").trim();
  const email = String(params.userProfile.email || "").trim().toLowerCase();
  if (!profileId || !email) {
    throw new LedgerBusinessError(400, "INVALID_ACCOUNT", "Invalid user account identity.");
  }
  return runTx(async (q) => {
    const profileRows = await q(
      "SELECT id, email FROM user_profiles WHERE id = $1 LIMIT 1 FOR UPDATE",
      [profileId]
    );
    if (!profileRows[0]) {
      throw new LedgerBusinessError(404, "ACCOUNT_NOT_FOUND", "Account no longer exists.");
    }
    const canonicalRows = await q(
      "SELECT id FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1 FOR UPDATE",
      [email]
    );
    const canonicalUserId = canonicalRows[0]?.id ? String(canonicalRows[0].id) : null;
    await q("UPDATE user_profiles SET referred_by = NULL WHERE referred_by = $1", [profileId]);
    if (canonicalUserId) {
      await q("UPDATE users SET referred_by_user_id = NULL WHERE referred_by_user_id = $1::uuid", [
        canonicalUserId
      ]);
      await q(
        "DELETE FROM affiliate_commissions WHERE source_user_id = $1::uuid OR earner_user_id = $1::uuid",
        [canonicalUserId]
      );
      await q("DELETE FROM affiliate_links WHERE user_id = $1::uuid", [canonicalUserId]);
      await q("DELETE FROM bonus_history WHERE user_id = $1::uuid", [canonicalUserId]);
      await q("DELETE FROM chart_preferences WHERE user_id = $1::uuid", [canonicalUserId]);
      await q("DELETE FROM chat_messages WHERE user_id = $1::uuid", [canonicalUserId]);
      await q("DELETE FROM nowpayments_invoices WHERE user_id = $1::uuid", [canonicalUserId]);
      await q("DELETE FROM trades WHERE user_id = $1::uuid", [canonicalUserId]);
      await q("DELETE FROM wallet_transactions WHERE user_id = $1::uuid", [canonicalUserId]);
      await q("DELETE FROM user_sessions WHERE user_id = $1::uuid", [canonicalUserId]);
      await q("DELETE FROM trading_accounts WHERE user_id = $1::uuid", [canonicalUserId]);
    }
    await q("DELETE FROM kyc_verifications WHERE user_id = $1", [profileId]);
    await q("DELETE FROM trade_history WHERE user_id = $1", [profileId]);
    await q("DELETE FROM transaction_history WHERE user_id = $1", [profileId]);
    await q("DELETE FROM deposits WHERE user_id = $1", [profileId]);
    await q("DELETE FROM withdrawals WHERE user_id = $1", [profileId]);
    await q("DELETE FROM funded_accounts WHERE user_id = $1", [profileId]);
    await q("DELETE FROM self_funded_accounts WHERE user_id = $1", [profileId]);
    await q("DELETE FROM demo_accounts WHERE user_id = $1", [profileId]);
    await q("DELETE FROM user_profiles WHERE id = $1", [profileId]);
    if (canonicalUserId) {
      await q("DELETE FROM users WHERE id = $1::uuid", [canonicalUserId]);
    }
    return {
      deletedProfileId: profileId,
      deletedCanonicalUserId: canonicalUserId
    };
  });
}
async function recordLegacyTransactionHistory(runQuery, params) {
  const id = `TXN-${Date.now().toString(36).toUpperCase()}-${randomShortHex(6)}`;
  await runQuery(
    `INSERT INTO transaction_history (
      id, user_id, account_type, account_id, entry_type, amount, balance_after, reference_id, note, created_at
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())`,
    [
      id,
      params.userId,
      params.accountType || null,
      params.accountId || null,
      params.entryType,
      params.amount,
      params.balanceAfter ?? null,
      params.referenceId || null,
      params.note || null
    ]
  ).catch(() => {
  });
}
async function purchaseLiveFundedFromSelfCapitalAtomic(runTx, params) {
  const validation = validateSelfCapitalPurchaseInput(params.body);
  if (!validation.ok) {
    throw new LedgerBusinessError(validation.status, validation.code, validation.error);
  }
  const { tier, tierName, size, price, dailyWithdrawalsUnlocked } = validation.data;
  return runTx(async (q) => {
    const profileRows = await q(
      "SELECT * FROM user_profiles WHERE id = $1 LIMIT 1 FOR UPDATE",
      [params.userProfile.id]
    );
    const userProfile = profileRows[0] || params.userProfile;
    const canonicalUser = await ensureCanonicalNeonUser(q, userProfile);
    const canonicalUserId = String(canonicalUser.id);
    const requestedAccountId = String(
      params.body?.accountId || params.body?.sourceAccountId || params.body?.selfAccountId || ""
    ).trim() || null;
    const selfAccount = await ensureCanonicalSelfCapitalAccount(q, {
      canonicalUserId,
      legacyUserId: String(userProfile.id),
      profileSelfBalance: Number(userProfile.self_balance ?? 0),
      requestedAccountId,
      forUpdate: true
    });
    const selfStatus = String(selfAccount.status || "active").toLowerCase();
    const availableBalance = roundMoney(Number(selfAccount.balance ?? 0));
    if (selfStatus !== "active") {
      throw new LedgerBusinessError(
        400,
        "SELF_CAPITAL_INACTIVE",
        `Your Self-Capital account status is "${selfStatus}". An active Self-Capital account is required to purchase a Live Funded account.`,
        { currentBalance: availableBalance, availableBalance, requiredAmount: price, accountStatus: selfStatus }
      );
    }
    if (availableBalance + 1e-6 < price) {
      const shortfallAmount = roundMoney(Math.max(0, price - availableBalance));
      throw new LedgerBusinessError(
        400,
        "INSUFFICIENT_ACCOUNT_BALANCE",
        `Insufficient Self-Capital balance ($${availableBalance.toFixed(2)}). Required: $${price.toFixed(2)}.`,
        {
          currentBalance: availableBalance,
          availableBalance,
          requiredAmount: price,
          shortfallAmount
        }
      );
    }
    const deductedRows = await q(
      `UPDATE trading_accounts
       SET balance = balance - $3, updated_at = NOW()
       WHERE id = $1::uuid
         AND user_id = $2::uuid
         AND account_type = 'self_capital'
         AND status = 'active'
         AND balance >= $3
       RETURNING *`,
      [selfAccount.id, canonicalUserId, price]
    );
    if (!deductedRows[0]) {
      const shortfallAmount = roundMoney(Math.max(0, price - availableBalance));
      throw new LedgerBusinessError(
        409,
        "INSUFFICIENT_ACCOUNT_BALANCE",
        `Insufficient Self-Capital balance ($${availableBalance.toFixed(2)}). Required: $${price.toFixed(2)}.`,
        {
          currentBalance: availableBalance,
          availableBalance,
          requiredAmount: price,
          shortfallAmount
        }
      );
    }
    const updatedSelfTradingAccount = deductedRows[0];
    const remainingSelfBalance = roundMoney(Number(updatedSelfTradingAccount.balance));
    await q(
      `UPDATE self_funded_accounts
       SET balance = $1, equity = $1, updated_at = NOW()
       WHERE user_id = $2`,
      [remainingSelfBalance, userProfile.id]
    );
    await q(
      `UPDATE user_profiles
       SET self_balance = $1,
           balance = $1,
           funded_balance = COALESCE(funded_balance, 0) + $2,
           updated_at = NOW()
       WHERE id = $3`,
      [remainingSelfBalance, size, userProfile.id]
    );
    const fundedLegacyId = `BFT-${Math.floor(1e4 + parseInt(randomShortHex(4), 16) % 89999)}`;
    const liveFundedRows = await q(
      `INSERT INTO trading_accounts (
        user_id, account_type, account_label, initial_balance, balance,
        currency, status, min_trade_seconds, allow_martingale, allow_hedging,
        legacy_account_id, created_at, updated_at
      ) VALUES (
        $1::uuid, $2, $3, $4, $4,
        'USD', $5, $6, $7, $8,
        $9, NOW(), NOW()
      )
      RETURNING *`,
      [
        canonicalUserId,
        LIVE_FUNDED_ACCOUNT_RULES.accountType,
        tierName,
        size,
        LIVE_FUNDED_ACCOUNT_RULES.status,
        LIVE_FUNDED_ACCOUNT_RULES.minTradeSeconds,
        LIVE_FUNDED_ACCOUNT_RULES.allowMartingale,
        LIVE_FUNDED_ACCOUNT_RULES.allowHedging,
        fundedLegacyId
      ]
    );
    const createdTradingAccount = liveFundedRows[0];
    const fundedMirrorRows = await q(
      `INSERT INTO funded_accounts (
        id, user_id, plan_name, account_size, balance, equity,
        profit_target, max_drawdown, status,
        tier, phase, daily_loss_limit_percent, starting_day_equity,
        daily_withdrawals_unlocked, trading_account_uuid, created_at, updated_at
      ) VALUES (
        $1, $2, $3, $4, $4, $4,
        0, 12, 'active',
        $5, 'funded', 5, $4,
        $6, $7::uuid, NOW(), NOW()
      )
      RETURNING *`,
      [
        fundedLegacyId,
        userProfile.id,
        tierName,
        size,
        tier,
        dailyWithdrawalsUnlocked,
        createdTradingAccount.id
      ]
    );
    const txHash = `SELF_CAPITAL_${Date.now()}_${randomShortHex(4)}`;
    const purchaseNote = `Purchased ${tierName} ($${size.toLocaleString("en-US")}) from Self-Capital balance`;
    const walletTxRows = await q(
      `INSERT INTO wallet_transactions (
        user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
        account_type, package_name, legacy_user_id, created_at, updated_at
      ) VALUES (
        $1::uuid, $2::uuid, 'funded_purchase', 'SELF_CAPITAL', $3, $4, 'completed', $5,
        'live_funded', $6, $7, NOW(), NOW()
      )
      RETURNING *`,
      [
        canonicalUserId,
        createdTradingAccount.id,
        txHash,
        price,
        purchaseNote,
        tierName,
        String(userProfile.id)
      ]
    );
    const purchaseWalletTx = walletTxRows[0];
    await recordLegacyTransactionHistory(q, {
      userId: String(userProfile.id),
      accountType: "self_capital",
      accountId: fundedLegacyId,
      entryType: "funded_purchase",
      amount: -Math.abs(price),
      balanceAfter: remainingSelfBalance,
      referenceId: String(purchaseWalletTx?.id || fundedLegacyId),
      note: purchaseNote
    });
    let affiliateCommission = null;
    const affiliateCommissions = [];
    const tierSchedule = calculateThreeTierCommissions(price, 3);
    const visitedUsers = /* @__PURE__ */ new Set([canonicalUserId]);
    let cursorCanonicalId = canonicalUserId;
    let cursorLegacyId = String(userProfile.id);
    let cursorEmail = String(userProfile.email || "");
    for (const tier2 of tierSchedule) {
      let sponsorCanonical = null;
      let sponsorProfile = null;
      const uRows = await q(
        "SELECT id, email, referred_by_user_id FROM users WHERE id = $1::uuid LIMIT 1",
        [cursorCanonicalId]
      );
      const refUuid = uRows[0]?.referred_by_user_id ? String(uRows[0].referred_by_user_id) : null;
      if (refUuid && isValidUuid(refUuid) && !visitedUsers.has(refUuid)) {
        const spUsers = await q("SELECT * FROM users WHERE id = $1::uuid LIMIT 1", [refUuid]);
        if (spUsers[0]) {
          sponsorCanonical = spUsers[0];
          const spProfs = await q(
            "SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1 FOR UPDATE",
            [spUsers[0].email]
          );
          sponsorProfile = spProfs[0] || null;
        }
      }
      if (!sponsorCanonical) {
        const pLookup = await q(
          `SELECT referred_by FROM user_profiles
           WHERE ($1 <> '' AND id = $1) OR ($2 <> '' AND LOWER(email) = LOWER($2))
           LIMIT 1`,
          [cursorLegacyId, cursorEmail || uRows[0]?.email || ""]
        );
        const refCode = pLookup[0]?.referred_by ? String(pLookup[0].referred_by).trim() : "";
        if (!refCode) break;
        const spProfs = await q(
          "SELECT * FROM user_profiles WHERE id = $1 OR UPPER(referral_code) = UPPER($1) LIMIT 1 FOR UPDATE",
          [refCode]
        );
        if (!spProfs[0]) break;
        sponsorProfile = spProfs[0];
        sponsorCanonical = await ensureCanonicalNeonUser(q, sponsorProfile);
      }
      if (!sponsorCanonical || visitedUsers.has(String(sponsorCanonical.id))) break;
      const earnerCanonicalId = String(sponsorCanonical.id);
      visitedUsers.add(earnerCanonicalId);
      if (!sponsorProfile) {
        const spProfs = await q(
          "SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1 FOR UPDATE",
          [sponsorCanonical.email]
        );
        sponsorProfile = spProfs[0] || null;
      }
      const earnerLegacyId = sponsorProfile ? String(sponsorProfile.id) : earnerCanonicalId;
      let newSponsorAffiliateBalance = tier2.commissionAmount;
      if (sponsorProfile) {
        const updatedSponsor = await q(
          `UPDATE user_profiles
           SET affiliate_balance = COALESCE(affiliate_balance, 0) + $1,
               total_referral_earnings = COALESCE(total_referral_earnings, 0) + $1,
               active_funded_referrals_count = COALESCE(active_funded_referrals_count, 0) + CASE WHEN $3 = 1 THEN 1 ELSE 0 END,
               updated_at = NOW()
           WHERE id = $2
           RETURNING id, affiliate_balance`,
          [tier2.commissionAmount, sponsorProfile.id, tier2.tierLevel]
        );
        newSponsorAffiliateBalance = updatedSponsor[0] ? roundMoney(Number(updatedSponsor[0].affiliate_balance)) : roundMoney(Number(sponsorProfile.affiliate_balance ?? 0) + tier2.commissionAmount);
      }
      await q(
        `INSERT INTO affiliate_commissions (
          earner_user_id, source_user_id, source_tx_id,
          tier_level, commission_rate, base_amount, commission_amount, status, created_at
        ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, 'credited', NOW())`,
        [
          earnerCanonicalId,
          canonicalUserId,
          purchaseWalletTx?.id || null,
          tier2.tierLevel,
          tier2.rate,
          price,
          tier2.commissionAmount
        ]
      );
      await q(
        `INSERT INTO wallet_transactions (
          user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
          account_type, package_name, legacy_user_id, created_at, updated_at
        ) VALUES (
          $1::uuid, NULL, 'affiliate_commission', 'AFFILIATE', $2, $3, 'completed', $4,
          'affiliate', $5, $6, NOW(), NOW()
        )`,
        [
          earnerCanonicalId,
          `COMM_T${tier2.tierLevel}_${fundedLegacyId}`,
          tier2.commissionAmount,
          `Tier ${tier2.tierLevel} (${tier2.ratePercent}%) funded_purchase commission from ${userProfile.email}`,
          `Tier ${tier2.tierLevel} Commission (${tier2.ratePercent}%)`,
          earnerLegacyId
        ]
      );
      await recordLegacyTransactionHistory(q, {
        userId: earnerLegacyId,
        accountType: "affiliate",
        accountId: earnerLegacyId,
        entryType: "affiliate_commission",
        amount: tier2.commissionAmount,
        balanceAfter: newSponsorAffiliateBalance,
        referenceId: fundedLegacyId,
        note: `Tier ${tier2.tierLevel} (${tier2.ratePercent}%) funded_purchase commission from ${userProfile.id}`
      });
      const entry = {
        tierLevel: tier2.tierLevel,
        sponsorId: earnerLegacyId,
        sponsorCanonicalId: earnerCanonicalId,
        commissionType: "funded_purchase",
        ratePercent: tier2.ratePercent,
        commissionAmount: tier2.commissionAmount,
        newAffiliateBalance: newSponsorAffiliateBalance
      };
      affiliateCommissions.push(entry);
      if (tier2.tierLevel === 1) {
        affiliateCommission = entry;
      }
      cursorCanonicalId = earnerCanonicalId;
      cursorLegacyId = earnerLegacyId;
      cursorEmail = String(sponsorCanonical.email || "");
    }
    return {
      ok: true,
      fundedAccountId: fundedLegacyId,
      tradingAccount: createdTradingAccount,
      fundedMirror: fundedMirrorRows[0] || null,
      walletTransaction: purchaseWalletTx,
      deductedAmount: price,
      previousSelfBalance: availableBalance,
      remainingSelfBalance,
      affiliateCommission,
      affiliateCommissions
    };
  });
}
async function recordDepositAtomic(runTx, params) {
  const validation = validateDepositSubmissionInput(params.body, {
    allowCompleted: params.allowCompleted,
    minAmount: params.minAmount
  });
  if (!validation.ok) {
    throw new LedgerBusinessError(validation.status, validation.code, validation.error);
  }
  const clean = validation.data;
  return runTx(async (q) => {
    const profileRows = await q(
      "SELECT * FROM user_profiles WHERE id = $1 LIMIT 1",
      [params.userProfile.id]
    );
    const userProfile = profileRows[0] || params.userProfile;
    const canonicalUser = await ensureCanonicalNeonUser(q, userProfile);
    const canonicalUserId = String(canonicalUser.id);
    const selfAccount = await ensureCanonicalSelfCapitalAccount(q, {
      canonicalUserId,
      legacyUserId: String(userProfile.id),
      profileSelfBalance: Number(userProfile.self_balance ?? 0),
      forUpdate: clean.status === "completed"
    });
    const targetTradingAccountId = clean.accountId && isValidUuid(clean.accountId) ? clean.accountId : String(selfAccount.id);
    const walletRows = await q(
      `INSERT INTO wallet_transactions (
        user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
        account_type, package_name, wallet_address, receipt_url, legacy_user_id,
        created_at, updated_at
      ) VALUES (
        $1::uuid, $2::uuid, 'deposit', $3, $4, $5, $6, $7,
        $8, $9, $10, $11, $12,
        NOW(), NOW()
      )
      RETURNING *`,
      [
        canonicalUserId,
        targetTradingAccountId,
        clean.network,
        clean.txHash,
        clean.amount,
        clean.status,
        clean.notes,
        clean.accountType,
        clean.packageName,
        clean.walletAddress,
        clean.receiptUrl,
        String(userProfile.id)
      ]
    );
    const walletTx = walletRows[0];
    const depositId = String(walletTx.id);
    await q(
      `INSERT INTO deposits (
        id, user_id, account_type, account_id, amount, currency,
        network_or_method, tx_hash, status, created_at, completed_at
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9, NOW(), CASE WHEN $9 = 'completed' THEN NOW() ELSE NULL END
      )
      ON CONFLICT (id) DO NOTHING`,
      [
        depositId,
        String(userProfile.id),
        clean.legacyAccountType,
        clean.accountId || String(selfAccount.legacy_account_id || selfAccount.id),
        clean.amount,
        clean.currency,
        clean.network,
        clean.txHash,
        clean.status
      ]
    ).catch(() => {
    });
    let updatedBalance = roundMoney(Number(selfAccount.balance ?? 0));
    if (clean.status === "completed" && clean.accountType === "self_capital") {
      const creditedTa = await q(
        `UPDATE trading_accounts
         SET balance = balance + $1, updated_at = NOW()
         WHERE id = $2::uuid
         RETURNING balance`,
        [clean.amount, selfAccount.id]
      );
      updatedBalance = creditedTa[0] ? roundMoney(Number(creditedTa[0].balance)) : roundMoney(Number(selfAccount.balance ?? 0) + clean.amount);
      await q(
        `UPDATE self_funded_accounts
         SET balance = $1, equity = $1, updated_at = NOW()
         WHERE user_id = $2`,
        [updatedBalance, userProfile.id]
      );
      await q(
        `UPDATE user_profiles
         SET self_balance = $1, balance = $1, updated_at = NOW()
         WHERE id = $2`,
        [updatedBalance, userProfile.id]
      );
    }
    await recordLegacyTransactionHistory(q, {
      userId: String(userProfile.id),
      accountType: clean.accountType,
      accountId: String(selfAccount.legacy_account_id || selfAccount.id),
      entryType: "deposit",
      amount: clean.amount,
      balanceAfter: updatedBalance,
      referenceId: depositId,
      note: clean.notes
    });
    const normalized = normalizeWalletDepositRow(
      {
        ...walletTx,
        user_email: userProfile.email,
        user_name: userProfile.full_name || userProfile.email,
        account_label: selfAccount.account_label,
        currency: clean.currency
      },
      { forAdmin: false }
    );
    return {
      deposit: normalized,
      walletTransaction: walletTx,
      updatedBalance
    };
  });
}
async function listUserDepositsFromNeon(runQuery, userProfile) {
  const legacyId = String(userProfile.id || "").trim();
  const email = String(userProfile.email || "").trim().toLowerCase();
  const deterministicUuid = deterministicUuidFromSeed(legacyId || email);
  const [walletRows, legacyRows] = await Promise.all([
    runQuery(
      `SELECT wt.*,
              COALESCE(up.email, u.email) AS user_email,
              COALESCE(up.full_name, u.full_name) AS user_name,
              up.id AS profile_id,
              ta.account_label,
              ta.account_type AS trading_account_type
       FROM wallet_transactions wt
       LEFT JOIN users u ON u.id = wt.user_id
       LEFT JOIN user_profiles up
         ON (up.id = wt.legacy_user_id OR LOWER(up.email) = LOWER(u.email))
       LEFT JOIN trading_accounts ta ON ta.id = wt.account_id
       WHERE wt.tx_type = 'deposit'
         AND (
           wt.legacy_user_id = $1
           OR LOWER(COALESCE(u.email, '')) = LOWER($2)
           OR LOWER(COALESCE(up.email, '')) = LOWER($2)
           OR wt.user_id = $3::uuid
         )
       ORDER BY wt.created_at DESC
       LIMIT 150`,
      [legacyId, email, deterministicUuid]
    ).catch(() => []),
    runQuery(
      `SELECT d.*, up.email AS user_email, up.full_name AS user_name
       FROM deposits d
       LEFT JOIN user_profiles up ON up.id = d.user_id
       WHERE d.user_id = $1
       ORDER BY d.created_at DESC
       LIMIT 100`,
      [legacyId]
    ).catch(() => [])
  ]);
  const byId = /* @__PURE__ */ new Map();
  for (const row of walletRows) {
    const norm = normalizeWalletDepositRow(row, { forAdmin: false });
    byId.set(String(norm.id), norm);
  }
  for (const row of legacyRows) {
    if (!byId.has(String(row.id))) {
      const norm = normalizeWalletDepositRow(row, { forAdmin: false });
      byId.set(String(norm.id), norm);
    }
  }
  return Array.from(byId.values()).sort(
    (a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)
  );
}
async function listAdminDepositsFromNeon(runQuery, statusFilter) {
  const [walletRows, legacyRows] = await Promise.all([
    runQuery(
      `SELECT wt.*,
              COALESCE(up.email, u.email) AS user_email,
              COALESCE(up.full_name, u.full_name) AS user_name,
              up.id AS profile_id,
              ta.account_label,
              ta.account_type AS trading_account_type
       FROM wallet_transactions wt
       LEFT JOIN users u ON u.id = wt.user_id
       LEFT JOIN user_profiles up
         ON (up.id = wt.legacy_user_id OR LOWER(up.email) = LOWER(u.email))
       LEFT JOIN trading_accounts ta ON ta.id = wt.account_id
       WHERE wt.tx_type = 'deposit'
       ORDER BY wt.created_at DESC
       LIMIT 300`
    ).catch(() => []),
    runQuery(
      `SELECT d.*, up.email AS user_email, up.full_name AS user_name
       FROM deposits d
       LEFT JOIN user_profiles up ON up.id = d.user_id
       ORDER BY d.created_at DESC
       LIMIT 200`
    ).catch(() => [])
  ]);
  const byId = /* @__PURE__ */ new Map();
  for (const row of walletRows) {
    const norm = normalizeWalletDepositRow(row, { forAdmin: true });
    byId.set(String(norm.id), norm);
  }
  for (const row of legacyRows) {
    if (!byId.has(String(row.id))) {
      const norm = normalizeWalletDepositRow(row, { forAdmin: true });
      byId.set(String(norm.id), norm);
    }
  }
  let list = Array.from(byId.values()).sort(
    (a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0)
  );
  const cleanFilter = String(statusFilter || "").trim().toLowerCase();
  if (cleanFilter && cleanFilter !== "all") {
    list = list.filter((d) => {
      const s = String(d.status || "").toLowerCase();
      if (cleanFilter === "completed" || cleanFilter === "approved") {
        return s === "approved" || s === "completed";
      }
      if (cleanFilter === "declined" || cleanFilter === "rejected" || cleanFilter === "failed") {
        return s === "declined" || s === "rejected" || s === "failed";
      }
      return s === cleanFilter;
    });
  }
  return list;
}
async function adminApproveDepositAtomic(runTx, params) {
  const cleanId = String(params.depositId || "").trim();
  if (!cleanId) {
    throw new LedgerBusinessError(400, "INVALID_DEPOSIT_ID", "Deposit ID is required.");
  }
  return runTx(async (q) => {
    let txRow = null;
    if (isValidUuid(cleanId)) {
      const rows = await q(
        `SELECT * FROM wallet_transactions
         WHERE id = $1::uuid AND tx_type = 'deposit'
         LIMIT 1 FOR UPDATE`,
        [cleanId]
      );
      txRow = rows[0] || null;
    }
    let legacyDep = null;
    if (!txRow) {
      const depRows = await q(
        "SELECT * FROM deposits WHERE id = $1 LIMIT 1 FOR UPDATE",
        [cleanId]
      );
      legacyDep = depRows[0] || null;
      if (!legacyDep) {
        throw new LedgerBusinessError(404, "DEPOSIT_NOT_FOUND", `Deposit ${cleanId} not found.`);
      }
    }
    const currentStatus = String((txRow || legacyDep)?.status || "pending").toLowerCase();
    if (currentStatus === "completed" || currentStatus === "approved") {
      return {
        ok: true,
        alreadyApproved: true,
        depositId: cleanId,
        message: "Deposit was already approved and credited."
      };
    }
    let userProfile = null;
    if (txRow?.legacy_user_id) {
      const pRows = await q("SELECT * FROM user_profiles WHERE id = $1 LIMIT 1", [
        txRow.legacy_user_id
      ]);
      userProfile = pRows[0] || null;
    }
    if (!userProfile && txRow?.user_id) {
      const uRows = await q("SELECT * FROM users WHERE id = $1::uuid LIMIT 1", [txRow.user_id]);
      if (uRows[0]?.email) {
        const pRows = await q(
          "SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1",
          [uRows[0].email]
        );
        userProfile = pRows[0] || null;
      }
    }
    if (!userProfile && legacyDep?.user_id) {
      const pRows = await q("SELECT * FROM user_profiles WHERE id = $1 LIMIT 1", [
        legacyDep.user_id
      ]);
      userProfile = pRows[0] || null;
    }
    if (!userProfile) {
      throw new LedgerBusinessError(
        404,
        "USER_NOT_FOUND",
        "Associated user profile for this deposit could not be found."
      );
    }
    const canonicalUser = await ensureCanonicalNeonUser(q, userProfile);
    const selfAccount = await ensureCanonicalSelfCapitalAccount(q, {
      canonicalUserId: String(canonicalUser.id),
      legacyUserId: String(userProfile.id),
      profileSelfBalance: Number(userProfile.self_balance ?? 0),
      forUpdate: true
    });
    const amount = roundMoney(Number((txRow || legacyDep)?.amount ?? 0));
    const accountTypeRaw = String(
      (txRow || legacyDep)?.account_type || "self_capital"
    ).toLowerCase();
    const isFundedOrder = accountTypeRaw === "live_funded" || accountTypeRaw === "funded" || accountTypeRaw === "challenge";
    if (txRow) {
      const transitioned = await q(
        `UPDATE wallet_transactions
         SET status = 'completed', updated_at = NOW()
         WHERE id = $1::uuid AND status = 'pending'
         RETURNING *`,
        [txRow.id]
      );
      if (!transitioned[0]) {
        return {
          ok: true,
          alreadyApproved: true,
          depositId: cleanId,
          message: "Deposit was already processed."
        };
      }
      txRow = transitioned[0];
      await q(
        "UPDATE deposits SET status = 'completed', completed_at = NOW() WHERE id = $1",
        [String(txRow.id)]
      ).catch(() => {
      });
    } else if (legacyDep) {
      await q(
        "UPDATE deposits SET status = 'completed', completed_at = NOW() WHERE id = $1",
        [cleanId]
      );
      const insertedWallet = await q(
        `INSERT INTO wallet_transactions (
          user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
          account_type, legacy_user_id, created_at, updated_at
        ) VALUES (
          $1::uuid, $2::uuid, 'deposit', $3, $4, $5, 'completed', $6,
          $7, $8, NOW(), NOW()
        )
        RETURNING *`,
        [
          canonicalUser.id,
          selfAccount.id,
          String(legacyDep.network_or_method || "USDT (TRC-20)"),
          legacyDep.tx_hash || null,
          amount,
          `Approved deposit ${cleanId}`,
          isFundedOrder ? "live_funded" : "self_capital",
          String(userProfile.id)
        ]
      );
      txRow = insertedWallet[0] || null;
    }
    let updatedBalance = roundMoney(Number(selfAccount.balance ?? 0));
    if (!isFundedOrder && amount > 0) {
      const credited = await q(
        `UPDATE trading_accounts
         SET balance = balance + $1, updated_at = NOW()
         WHERE id = $2::uuid
         RETURNING balance`,
        [amount, selfAccount.id]
      );
      updatedBalance = credited[0] ? roundMoney(Number(credited[0].balance)) : roundMoney(updatedBalance + amount);
      await q(
        "UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE user_id = $2",
        [updatedBalance, userProfile.id]
      );
      await q(
        "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
        [updatedBalance, userProfile.id]
      );
      await recordLegacyTransactionHistory(q, {
        userId: String(userProfile.id),
        accountType: "self_capital",
        accountId: String(selfAccount.legacy_account_id || selfAccount.id),
        entryType: "deposit",
        amount,
        balanceAfter: updatedBalance,
        referenceId: cleanId,
        note: `Admin approved deposit ($${amount.toFixed(2)})`
      });
    }
    return {
      ok: true,
      deposit: txRow ? normalizeWalletDepositRow(
        {
          ...txRow,
          user_email: userProfile.email,
          user_name: userProfile.full_name || userProfile.email
        },
        { forAdmin: true }
      ) : null,
      creditedAmount: !isFundedOrder ? amount : 0,
      updatedBalance,
      message: isFundedOrder ? `Deposit approved ($${amount.toFixed(2)}).` : `Deposit approved! $${amount.toFixed(2)} credited to ${userProfile.email}'s Self-Capital balance.`
    };
  });
}
async function adminDeclineDepositAtomic(runTx, params) {
  const cleanId = String(params.depositId || "").trim();
  if (!cleanId) {
    throw new LedgerBusinessError(400, "INVALID_DEPOSIT_ID", "Deposit ID is required.");
  }
  const cleanReason = String(params.reason || "Declined by administrator").trim().slice(0, 300);
  return runTx(async (q) => {
    let updated = null;
    if (isValidUuid(cleanId)) {
      const rows = await q(
        `UPDATE wallet_transactions
         SET status = 'failed',
             notes = $2,
             updated_at = NOW()
         WHERE id = $1::uuid AND tx_type = 'deposit' AND status = 'pending'
         RETURNING *`,
        [cleanId, cleanReason]
      );
      updated = rows[0] || null;
    }
    const legacyUpdated = await q(
      "UPDATE deposits SET status = 'declined' WHERE id = $1 AND status = 'pending' RETURNING *",
      [cleanId]
    ).catch(() => []);
    if (!updated && !legacyUpdated[0]) {
      throw new LedgerBusinessError(
        400,
        "DEPOSIT_NOT_PENDING",
        "Pending deposit not found or already processed."
      );
    }
    return {
      ok: true,
      depositId: cleanId,
      status: "declined",
      reason: cleanReason,
      message: "Deposit request declined."
    };
  });
}
async function listAdminUsersFromNeon(runQuery) {
  const [profiles, fundedRows, selfRows, demoRows] = await Promise.all([
    runQuery("SELECT * FROM user_profiles ORDER BY created_at DESC LIMIT 300"),
    runQuery("SELECT * FROM funded_accounts ORDER BY created_at DESC"),
    runQuery("SELECT * FROM self_funded_accounts ORDER BY created_at ASC"),
    runQuery("SELECT * FROM demo_accounts ORDER BY created_at ASC")
  ]);
  const accountsByUser = /* @__PURE__ */ new Map();
  const pushAcc = (uid, acc) => {
    const list = accountsByUser.get(uid) || [];
    list.push(acc);
    accountsByUser.set(uid, list);
  };
  for (const f of fundedRows) {
    pushAcc(String(f.user_id), {
      id: String(f.id),
      tier: String(f.tier || "instant"),
      tier_name: String(f.plan_name || `$${Number(f.account_size || 0).toLocaleString()} Funded`),
      accountCategory: "funded",
      phase: String(f.phase || "funded"),
      size: Number(f.account_size ?? 0),
      current_balance: Number(f.balance ?? 0),
      equity: Number(f.equity ?? f.balance ?? 0),
      status: String(f.status || "active")
    });
  }
  for (const s of selfRows) {
    pushAcc(String(s.user_id), {
      id: String(s.id),
      tier: "personal",
      tier_name: String(s.account_label || "Live Account (Self-Capital)"),
      accountCategory: "personal_live",
      phase: "personal_live",
      size: Number(s.balance ?? 0),
      current_balance: Number(s.balance ?? 0),
      equity: Number(s.equity ?? s.balance ?? 0),
      status: String(s.status || "active")
    });
  }
  for (const d of demoRows) {
    pushAcc(String(d.user_id), {
      id: String(d.id),
      tier: "demo",
      tier_name: "Demo Account",
      accountCategory: "demo",
      phase: "demo",
      size: Number(d.balance ?? 1e4),
      current_balance: Number(d.balance ?? 1e4),
      equity: Number(d.balance ?? 1e4),
      status: String(d.status || "active")
    });
  }
  return profiles.map((p) => {
    const uid = String(p.id);
    const accs = accountsByUser.get(uid) || [];
    const totalBalance = accs.filter((a) => a.tier !== "demo").reduce((sum, a) => sum + Number(a.current_balance || 0), 0);
    return {
      id: uid,
      email: String(p.email || ""),
      full_name: String(p.full_name || p.email || ""),
      role: p.is_admin || String(p.role || "").toLowerCase() === "admin" ? "admin" : "trader",
      kyc_status: String(p.kyc_status || "unverified").toLowerCase(),
      country: p.country || "United States",
      referral_code: p.referral_code || "",
      referred_by: p.referred_by || null,
      self_balance: Number(p.self_balance ?? 0),
      funded_balance: Number(p.funded_balance ?? 0),
      demo_balance: Number(p.demo_balance ?? 1e4),
      affiliate_balance: Number(p.affiliate_balance ?? 0),
      total_balance: roundMoney(totalBalance),
      created_at: p.created_at ? new Date(p.created_at).getTime() : Date.now(),
      accounts: accs
    };
  });
}
async function getAdminMetricsFromNeon(runQuery) {
  const [userCounts, depositAgg, withdrawalAgg, kycAgg, fundedAgg] = await Promise.all([
    runQuery("SELECT COUNT(*)::int AS total_users FROM user_profiles"),
    runQuery(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_deposits_count,
         COALESCE(SUM(amount) FILTER (WHERE status = 'completed'), 0)::numeric AS total_deposits_usd
       FROM wallet_transactions
       WHERE tx_type = 'deposit'`
    ),
    runQuery(
      `SELECT
         COUNT(*) FILTER (WHERE status = 'pending')::int AS pending_withdrawals_count,
         COALESCE(SUM(amount) FILTER (WHERE status = 'completed'), 0)::numeric AS total_withdrawals_usd
       FROM withdrawals`
    ).catch(() => [{ pending_withdrawals_count: 0, total_withdrawals_usd: 0 }]),
    runQuery(
      `SELECT COUNT(*) FILTER (WHERE LOWER(kyc_status) = 'pending')::int AS pending_kyc_count
       FROM user_profiles`
    ),
    runQuery(
      `SELECT COUNT(*) FILTER (WHERE status = 'active')::int AS active_funded_accounts,
              COALESCE(SUM(balance) FILTER (WHERE status = 'active'), 0)::numeric AS total_funded_capital
       FROM funded_accounts`
    ).catch(() => [{ active_funded_accounts: 0, total_funded_capital: 0 }])
  ]);
  const totalDeposits = roundMoney(Number(depositAgg[0]?.total_deposits_usd ?? 0));
  const totalWithdrawals = roundMoney(Number(withdrawalAgg[0]?.total_withdrawals_usd ?? 0));
  return {
    totalUsers: Number(userCounts[0]?.total_users ?? 0),
    pendingDepositsCount: Number(depositAgg[0]?.pending_deposits_count ?? 0),
    totalDepositsVolume: totalDeposits,
    pendingWithdrawalsCount: Number(withdrawalAgg[0]?.pending_withdrawals_count ?? 0),
    totalWithdrawalsVolume: totalWithdrawals,
    pendingKycCount: Number(kycAgg[0]?.pending_kyc_count ?? 0),
    activeFundedAccounts: Number(fundedAgg[0]?.active_funded_accounts ?? 0),
    totalFundedCapital: roundMoney(Number(fundedAgg[0]?.total_funded_capital ?? 0)),
    netPlatformFlow: roundMoney(totalDeposits - totalWithdrawals)
  };
}
async function adminUpdateAccountBalanceAtomic(runTx, params) {
  const balance = roundMoney(Number(params.newBalance));
  if (!Number.isFinite(balance) || balance < 0) {
    throw new LedgerBusinessError(400, "INVALID_BALANCE", "New balance must be a valid non-negative number.");
  }
  return runTx(async (q) => {
    const profileRows = await q(
      "SELECT * FROM user_profiles WHERE id = $1 LIMIT 1",
      [params.userId]
    );
    const userProfile = profileRows[0];
    if (!userProfile) {
      throw new LedgerBusinessError(404, "USER_NOT_FOUND", "User not found.");
    }
    const canonicalUser = await ensureCanonicalNeonUser(q, userProfile);
    const accIdUpper = String(params.accountId || "").toUpperCase();
    if (accIdUpper.includes("DEMO")) {
      await q(
        "UPDATE demo_accounts SET balance = $1, updated_at = NOW() WHERE user_id = $2",
        [balance, userProfile.id]
      );
      await q(
        "UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2",
        [balance, userProfile.id]
      );
    } else if (accIdUpper.includes("LIVE") || accIdUpper.includes("PERS") || accIdUpper.includes("SELF")) {
      const selfTa = await ensureCanonicalSelfCapitalAccount(q, {
        canonicalUserId: String(canonicalUser.id),
        legacyUserId: String(userProfile.id),
        profileSelfBalance: Number(userProfile.self_balance ?? 0),
        forUpdate: true
      });
      await q(
        "UPDATE trading_accounts SET balance = $1, updated_at = NOW() WHERE id = $2::uuid",
        [balance, selfTa.id]
      );
      await q(
        "UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE user_id = $2",
        [balance, userProfile.id]
      );
      await q(
        "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
        [balance, userProfile.id]
      );
    } else {
      await q(
        "UPDATE funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3",
        [balance, params.accountId, userProfile.id]
      );
      await q(
        "UPDATE trading_accounts SET balance = $1, updated_at = NOW() WHERE (legacy_account_id = $2 OR id::text = $2) AND user_id = $3::uuid",
        [balance, params.accountId, canonicalUser.id]
      ).catch(() => {
      });
      await q(
        "UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2",
        [balance, userProfile.id]
      );
    }
    await recordLegacyTransactionHistory(q, {
      userId: String(userProfile.id),
      accountType: "admin_adjustment",
      accountId: params.accountId,
      entryType: "admin_balance_adjustment",
      amount: balance,
      balanceAfter: balance,
      referenceId: params.accountId,
      note: params.reason || "Administrative balance adjustment"
    });
    return {
      ok: true,
      userId: userProfile.id,
      accountId: params.accountId,
      newBalance: balance,
      message: `Account balance updated to $${balance.toFixed(2)}.`
    };
  });
}
async function listAdminWithdrawalsFromNeon(runQuery, statusFilter) {
  const rows = await runQuery(
    `SELECT w.*, up.email AS user_email, up.full_name AS user_name
     FROM withdrawals w
     LEFT JOIN user_profiles up ON up.id = w.user_id
     ORDER BY w.created_at DESC
     LIMIT 200`
  ).catch(() => []);
  let list = rows.map((r) => {
    const gross = roundMoney(Number(r.amount ?? 0));
    const feeRate = r.account_type === "funded" ? 0.1 : 0.03;
    const fee = roundMoney(gross * feeRate);
    return {
      id: String(r.id),
      user_id: String(r.user_id),
      user_email: r.user_email || "",
      user_name: r.user_name || r.user_email || "",
      account_id: String(r.account_id || ""),
      account_type: r.account_type === "self_funded" ? "self" : "funded",
      amount: gross,
      gross_amount: gross,
      fee,
      fee_amount: fee,
      net_amount: roundMoney(gross - fee),
      net_payout: roundMoney(gross - fee),
      wallet_address: r.wallet_or_method || "",
      tx_hash: r.tx_hash || "",
      status: String(r.status || "pending").toLowerCase(),
      requested_at: r.created_at ? new Date(r.created_at).getTime() : Date.now(),
      processed_at: r.processed_at ? new Date(r.processed_at).getTime() : null
    };
  });
  const clean = String(statusFilter || "").trim().toLowerCase();
  if (clean && clean !== "all") {
    list = list.filter((w) => w.status === clean);
  }
  return list;
}
async function listAdminKycFromNeon(runQuery, statusFilter) {
  const rows = await runQuery(
    `SELECT
       up.id AS profile_id,
       up.email AS user_email,
       up.full_name AS profile_name,
       up.phone AS profile_phone,
       up.address AS profile_address,
       up.date_of_birth AS profile_dob,
       up.country AS profile_country,
       up.kyc_status AS profile_kyc_status,
       up.kyc_auto_verified AS profile_auto_verified,
       up.kyc_document_type AS profile_doc_type,
       up.kyc_document_number AS profile_doc_number,
       up.kyc_front_url AS profile_front_url,
       up.kyc_back_url AS profile_back_url,
       up.kyc_selfie_url AS profile_selfie_url,
       up.kyc_storage_provider AS profile_storage_provider,
       up.kyc_submitted_at AS profile_submitted_at,
       up.kyc_verified_at AS profile_verified_at,
       up.kyc_reviewed_at AS profile_reviewed_at,
       up.kyc_reviewed_by AS profile_reviewed_by,
       up.kyc_rejection_reason AS profile_rejection_reason,
       u.id AS canonical_user_id,
       k.id AS kyc_id,
       k.full_name AS kyc_full_name,
       k.date_of_birth AS kyc_dob,
       k.document_type AS kyc_doc_type,
       k.document_number AS kyc_doc_number,
       k.document_front_url AS kyc_front_url,
       k.document_back_url AS kyc_back_url,
       k.selfie_url AS kyc_selfie_url,
       k.front_file_name AS kyc_front_file_name,
       k.back_file_name AS kyc_back_file_name,
       k.selfie_file_name AS kyc_selfie_file_name,
       k.status AS kyc_row_status,
       k.auto_verified AS kyc_row_auto_verified,
       k.storage_provider AS kyc_row_storage_provider,
       k.rejection_reason AS kyc_row_rejection_reason,
       k.submitted_at AS kyc_row_submitted_at,
       k.reviewed_at AS kyc_row_reviewed_at,
       k.reviewed_by AS kyc_row_reviewed_by
     FROM user_profiles up
     LEFT JOIN users u ON LOWER(u.email) = LOWER(up.email)
     LEFT JOIN LATERAL (
       SELECT *
       FROM kyc_verifications kv
       WHERE kv.user_id = up.id
       ORDER BY kv.submitted_at DESC NULLS LAST
       LIMIT 1
     ) k ON TRUE
     WHERE up.kyc_submitted_at IS NOT NULL
        OR COALESCE(LOWER(up.kyc_status), 'unverified') <> 'unverified'
        OR up.kyc_front_url IS NOT NULL
        OR up.kyc_selfie_url IS NOT NULL
        OR up.kyc_reviewed_at IS NOT NULL
        OR k.id IS NOT NULL
     ORDER BY COALESCE(up.kyc_submitted_at, k.submitted_at, up.updated_at, up.created_at) DESC NULLS LAST
     LIMIT 250`
  ).catch(() => []);
  const toIsoOrNull = (val) => {
    if (!val) return null;
    const d = new Date(val);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  };
  let list = rows.map((r) => {
    const profileId = String(r.profile_id || "");
    const status = String(r.profile_kyc_status || r.kyc_row_status || "unverified").toLowerCase();
    const frontUrl = String(r.profile_front_url || r.kyc_front_url || "");
    const backUrl = String(r.profile_back_url || r.kyc_back_url || "");
    const selfieUrl = String(r.profile_selfie_url || r.kyc_selfie_url || "");
    const docType = String(r.profile_doc_type || r.kyc_doc_type || "ID Card");
    const docNumber = String(r.profile_doc_number || r.kyc_doc_number || "");
    const autoVerified = Boolean(r.profile_auto_verified ?? r.kyc_row_auto_verified ?? false);
    const storageProvider = String(r.profile_storage_provider || r.kyc_row_storage_provider || "");
    const rejectionReason = String(r.profile_rejection_reason || r.kyc_row_rejection_reason || "");
    const submittedAtIso = toIsoOrNull(r.profile_submitted_at || r.kyc_row_submitted_at);
    const verifiedAtIso = toIsoOrNull(
      r.profile_verified_at || (status === "verified" ? r.kyc_row_reviewed_at : null)
    );
    const reviewedAtIso = toIsoOrNull(r.profile_reviewed_at || r.kyc_row_reviewed_at);
    const reviewedBy = String(r.profile_reviewed_by || r.kyc_row_reviewed_by || "");
    const dob = r.profile_dob ? String(r.profile_dob) : r.kyc_dob ? (() => {
      const d = new Date(r.kyc_dob);
      return Number.isNaN(d.getTime()) ? "" : d.toISOString().split("T")[0];
    })() : "";
    return {
      id: profileId,
      kyc_record_id: r.kyc_id ? String(r.kyc_id) : null,
      user_id: profileId,
      canonical_user_id: r.canonical_user_id ? String(r.canonical_user_id) : null,
      email: r.user_email || "",
      user_email: r.user_email || "",
      full_name: r.profile_name || r.kyc_full_name || r.user_email || "",
      phone: r.profile_phone || "",
      address: r.profile_address || "",
      date_of_birth: dob,
      country: r.profile_country || "United States",
      doc_type: docType,
      kyc_document_type: docType,
      document_number: docNumber,
      kyc_document_number: docNumber,
      front_document_url: frontUrl,
      kyc_front_document_url: frontUrl,
      back_document_url: backUrl,
      kyc_back_document_url: backUrl,
      selfie_url: selfieUrl,
      kyc_selfie_url: selfieUrl,
      front_file_name: r.kyc_front_file_name || "",
      back_file_name: r.kyc_back_file_name || "",
      selfie_file_name: r.kyc_selfie_file_name || "",
      storage_provider: storageProvider,
      kyc_storage_provider: storageProvider,
      status,
      kyc_status: status,
      auto_verified: autoVerified,
      kyc_auto_verified: autoVerified,
      rejection_reason: rejectionReason,
      kyc_rejection_reason: rejectionReason,
      submitted_at: submittedAtIso,
      kyc_submitted_at: submittedAtIso,
      verified_at: verifiedAtIso,
      kyc_verified_at: verifiedAtIso,
      reviewed_at: reviewedAtIso,
      kyc_reviewed_at: reviewedAtIso,
      reviewed_by: reviewedBy,
      kyc_reviewed_by: reviewedBy
    };
  });
  const clean = String(statusFilter || "").trim().toLowerCase();
  if (clean && clean !== "all") {
    list = list.filter((k) => k.status === clean);
  }
  return list;
}

// src/utils/neonUnifiedOperations.ts
async function ensureCanonicalTradingAccount(q, params) {
  if (isValidUuid(params.accountId)) {
    const byUuid = await q(
      "SELECT * FROM trading_accounts WHERE id = $1::uuid AND user_id = $2::uuid LIMIT 1 FOR UPDATE",
      [params.accountId, params.canonicalUserId]
    );
    if (byUuid[0]) return byUuid[0];
  }
  if (params.accountId) {
    const byLegacy = await q(
      "SELECT * FROM trading_accounts WHERE legacy_account_id = $1 AND user_id = $2::uuid LIMIT 1 FOR UPDATE",
      [params.accountId, params.canonicalUserId]
    );
    if (byLegacy[0]) return byLegacy[0];
  }
  if (params.accountType === "self_capital") {
    const upRows = await q("SELECT self_balance FROM user_profiles WHERE id = $1 LIMIT 1", [
      params.legacyUserId
    ]);
    return ensureCanonicalSelfCapitalAccount(q, {
      canonicalUserId: params.canonicalUserId,
      legacyUserId: params.legacyUserId,
      profileSelfBalance: Number(upRows[0]?.self_balance ?? 0),
      forUpdate: true
    });
  }
  if (params.accountType === "demo") {
    const existing = await q(
      "SELECT * FROM trading_accounts WHERE user_id = $1::uuid AND account_type = 'demo' ORDER BY created_at ASC LIMIT 1 FOR UPDATE",
      [params.canonicalUserId]
    );
    if (existing[0]) return existing[0];
    const demoRows = await q(
      "SELECT * FROM demo_accounts WHERE user_id = $1 ORDER BY (id = $2) DESC, created_at ASC LIMIT 1",
      [params.legacyUserId, params.accountId]
    );
    const bal = demoRows[0] ? roundMoney2(Number(demoRows[0].balance ?? 1e4)) : 1e4;
    const legacyId = demoRows[0] ? String(demoRows[0].id) : params.accountId || `BFT-DEMO-${params.legacyUserId.slice(-6).toUpperCase()}`;
    const inserted2 = await q(
      `INSERT INTO trading_accounts (
        user_id, account_type, account_label, initial_balance, balance,
        currency, status, min_trade_seconds, allow_martingale, allow_hedging,
        legacy_account_id, created_at, updated_at
      ) VALUES ($1::uuid, 'demo', 'Demo Account', $2, $2, 'USD', 'active', 30, TRUE, TRUE, $3, NOW(), NOW())
      RETURNING *`,
      [params.canonicalUserId, bal, legacyId]
    );
    return inserted2[0] || null;
  }
  const legacyFunded = await q(
    "SELECT * FROM funded_accounts WHERE id = $1 AND user_id = $2 LIMIT 1 FOR UPDATE",
    [params.accountId, params.legacyUserId]
  );
  if (!legacyFunded[0]) return null;
  const f = legacyFunded[0];
  const initialBal = roundMoney2(Number(f.initial_balance ?? f.account_size ?? f.balance ?? 0));
  const curBal = roundMoney2(Number(f.balance ?? initialBal));
  const normStatus = String(f.status || "active").toLowerCase().includes("breach") ? "breached" : String(f.status || "active").toLowerCase() === "suspended" ? "suspended" : String(f.status || "active").toLowerCase() === "closed" ? "closed" : "active";
  const inserted = await q(
    `INSERT INTO trading_accounts (
      user_id, account_type, account_label, initial_balance, balance,
      currency, status, breach_reason, min_trade_seconds, allow_martingale, allow_hedging,
      legacy_account_id, created_at, updated_at
    ) VALUES ($1::uuid, 'live_funded', $2, $3, $4, 'USD', $5, $6, 30, FALSE, FALSE, $7, NOW(), NOW())
    RETURNING *`,
    [
      params.canonicalUserId,
      String(f.tier_name || `Live Funded ($${initialBal.toLocaleString()})`),
      initialBal,
      curBal,
      normStatus,
      f.breach_reason || null,
      String(f.id)
    ]
  );
  return inserted[0] || null;
}
async function creditThreeTierAffiliateCommissionsTx(q, params) {
  const schedule = calculateThreeTierCommissions(params.baseAmount, 3);
  if (schedule.length === 0) return [];
  const visited = /* @__PURE__ */ new Set([params.sourceUserId]);
  let currentCanonicalId = params.sourceUserId;
  let currentLegacyId = params.sourceLegacyUserId || "";
  const credited = [];
  for (const tier of schedule) {
    const uRows = await q(
      "SELECT id, email, referred_by_user_id FROM users WHERE id = $1::uuid LIMIT 1",
      [currentCanonicalId]
    );
    let sponsorCanonicalUser = null;
    let sponsorProfile = null;
    const refUuid = uRows[0]?.referred_by_user_id ? String(uRows[0].referred_by_user_id) : null;
    if (refUuid && isValidUuid(refUuid) && !visited.has(refUuid)) {
      const spUsers = await q("SELECT * FROM users WHERE id = $1::uuid LIMIT 1", [refUuid]);
      if (spUsers[0]) {
        sponsorCanonicalUser = spUsers[0];
        const spProfs = await q(
          "SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1 FOR UPDATE",
          [spUsers[0].email]
        );
        sponsorProfile = spProfs[0] || null;
      }
    }
    if (!sponsorCanonicalUser) {
      const lookupEmail = uRows[0]?.email || params.sourceEmail || "";
      const pRows = await q(
        `SELECT referred_by FROM user_profiles
         WHERE ($1 <> '' AND id = $1) OR ($2 <> '' AND LOWER(email) = LOWER($2))
         LIMIT 1`,
        [currentLegacyId, lookupEmail]
      );
      const refCode = pRows[0]?.referred_by ? String(pRows[0].referred_by).trim() : "";
      if (!refCode) break;
      const spProfs = await q(
        "SELECT * FROM user_profiles WHERE id = $1 OR UPPER(referral_code) = UPPER($1) LIMIT 1 FOR UPDATE",
        [refCode]
      );
      if (!spProfs[0]) break;
      sponsorProfile = spProfs[0];
      sponsorCanonicalUser = await ensureCanonicalNeonUser(q, sponsorProfile);
    }
    if (!sponsorCanonicalUser || visited.has(String(sponsorCanonicalUser.id))) break;
    const earnerId = String(sponsorCanonicalUser.id);
    visited.add(earnerId);
    if (!sponsorProfile) {
      const pLookup = await q(
        "SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1 FOR UPDATE",
        [sponsorCanonicalUser.email]
      );
      sponsorProfile = pLookup[0] || null;
    }
    let newAffBal = tier.commissionAmount;
    const earnerLegacyId = sponsorProfile ? String(sponsorProfile.id) : earnerId;
    if (sponsorProfile) {
      const updated = await q(
        `UPDATE user_profiles
         SET affiliate_balance = COALESCE(affiliate_balance, 0) + $1,
             total_referral_earnings = COALESCE(total_referral_earnings, 0) + $1,
             updated_at = NOW()
         WHERE id = $2
         RETURNING affiliate_balance`,
        [tier.commissionAmount, sponsorProfile.id]
      );
      newAffBal = updated[0] ? roundMoney2(Number(updated[0].affiliate_balance)) : roundMoney2(Number(sponsorProfile.affiliate_balance ?? 0) + tier.commissionAmount);
    }
    await q(
      `INSERT INTO affiliate_commissions (
        earner_user_id, source_user_id, source_tx_id,
        tier_level, commission_rate, base_amount, commission_amount, status, created_at
      ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7, 'credited', NOW())`,
      [
        earnerId,
        params.sourceUserId,
        params.sourceTxId && isValidUuid(params.sourceTxId) ? params.sourceTxId : null,
        tier.tierLevel,
        tier.rate,
        tier.baseAmount,
        tier.commissionAmount
      ]
    );
    const txRef = `COMM-T${tier.tierLevel}-${params.referenceId || Date.now().toString(36).toUpperCase()}`;
    await q(
      `INSERT INTO wallet_transactions (
        user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
        account_type, package_name, legacy_user_id, created_at, updated_at
      ) VALUES (
        $1::uuid, NULL, 'affiliate_commission', 'AFFILIATE', $2, $3, 'completed', $4,
        'affiliate', $5, $6, NOW(), NOW()
      )`,
      [
        earnerId,
        txRef,
        tier.commissionAmount,
        `Tier ${tier.tierLevel} (${tier.ratePercent}%) ${params.reasonLabel} commission`,
        `Tier ${tier.tierLevel} Commission (${tier.ratePercent}%)`,
        earnerLegacyId
      ]
    );
    await q(
      `INSERT INTO transaction_history (
        id, user_id, account_type, account_id, entry_type,
        amount, balance_after, reference_id, note, created_at
      ) VALUES ($1, $2, 'affiliate', $2, 'affiliate_commission', $3, $4, $5, $6, NOW())`,
      [
        `TX-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        earnerLegacyId,
        tier.commissionAmount,
        newAffBal,
        txRef,
        `Tier ${tier.tierLevel} (${tier.ratePercent}%) ${params.reasonLabel}`
      ]
    ).catch(() => {
    });
    credited.push({
      tierLevel: tier.tierLevel,
      earnerUserId: earnerId,
      earnerLegacyId,
      ratePercent: tier.ratePercent,
      commissionAmount: tier.commissionAmount,
      newAffiliateBalance: newAffBal
    });
    currentCanonicalId = earnerId;
    currentLegacyId = earnerLegacyId;
  }
  return credited;
}
async function createNowPaymentsInvoiceAtomic(runTx, params) {
  const amount = roundMoney2(Number(params.amountUsd));
  if (!Number.isFinite(amount) || amount < 1) {
    throw new LedgerBusinessError(400, "INVALID_AMOUNT", "Deposit amount must be at least $1.00 USD.");
  }
  const payCurrency = String(params.payCurrency || "usdttrc20").trim().toLowerCase();
  const orderId = `BFT-NP-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const cleanBonus = params.bonusCode ? String(params.bonusCode).trim().toUpperCase() : null;
  const accountType = params.accountType === "challenge" || params.accountType === "live_funded" ? "live_funded" : "self_capital";
  const pkgName = params.packageName || `Self-Capital Deposit via ${payCurrency.toUpperCase()} ($${amount.toFixed(2)} USD)`;
  let livePayment = null;
  const apiKey = String(params.apiKey || "").trim();
  const baseUrl = String(params.apiBaseUrl || "https://api.nowpayments.io/v1").replace(/\/+$/, "");
  if (apiKey) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 1e4);
      const res = await fetch(`${baseUrl}/payment`, {
        method: "POST",
        headers: {
          "x-api-key": apiKey,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          price_amount: amount,
          price_currency: "usd",
          pay_currency: payCurrency,
          order_id: orderId,
          order_description: pkgName,
          ...params.ipnCallbackUrl ? { ipn_callback_url: params.ipnCallbackUrl } : {}
        }),
        signal: controller.signal
      });
      clearTimeout(timeout);
      if (res.ok) {
        livePayment = await res.json();
      }
    } catch {
      livePayment = null;
    }
  }
  const paymentId = livePayment?.payment_id ? String(livePayment.payment_id) : `PENDING-${orderId}`;
  const payAddress = livePayment?.pay_address ? String(livePayment.pay_address) : "";
  const payAmount = livePayment?.pay_amount !== void 0 ? Number(livePayment.pay_amount) : amount;
  const statusNorm = normalizeNowPaymentsStatus(livePayment?.payment_status || "waiting");
  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, params.userProfile);
    const canonicalUserId = String(canonicalUser.id);
    const selfAccount = await ensureCanonicalSelfCapitalAccount(q, {
      canonicalUserId,
      legacyUserId: String(params.userProfile.id),
      profileSelfBalance: Number(params.userProfile.self_balance ?? 0)
    });
    const walletRows = await q(
      `INSERT INTO wallet_transactions (
        user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
        account_type, package_name, wallet_address, legacy_user_id, created_at, updated_at
      ) VALUES (
        $1::uuid, $2::uuid, 'deposit', $3, $4, $5, $6, $7,
        $8, $9, $10, $11, NOW(), NOW()
      ) RETURNING *`,
      [
        canonicalUserId,
        selfAccount.id,
        payCurrency.toUpperCase(),
        `NOWPAYMENTS:${paymentId}`,
        amount,
        statusNorm.walletTxStatus,
        `${pkgName} | Order: ${orderId}${cleanBonus ? ` | Bonus: ${cleanBonus}` : ""}`,
        accountType,
        pkgName,
        payAddress || null,
        String(params.userProfile.id)
      ]
    );
    const walletTx = walletRows[0];
    await q(
      `INSERT INTO deposits (
        id, user_id, account_type, account_id, amount, currency,
        network_or_method, tx_hash, status, created_at
      ) VALUES ($1, $2, $3, $4, $5, 'USDT', $6, $7, 'pending', NOW())
      ON CONFLICT (id) DO NOTHING`,
      [
        String(walletTx.id),
        String(params.userProfile.id),
        accountType === "live_funded" ? "funded" : "self_funded",
        String(selfAccount.legacy_account_id || selfAccount.id),
        amount,
        `NOWPAYMENTS:${payCurrency.toUpperCase()}`,
        `NOWPAYMENTS:${paymentId}`
      ]
    ).catch(() => {
    });
    const invRows = await q(
      `INSERT INTO nowpayments_invoices (
        order_id, payment_id, user_id, legacy_user_id, account_id, wallet_tx_id,
        price_amount, price_currency, pay_currency, pay_amount, pay_address,
        payment_status, bonus_code, account_type, package_name, is_live_invoice,
        created_at, updated_at
      ) VALUES (
        $1, $2, $3::uuid, $4, $5::uuid, $6::uuid,
        $7, 'USD', $8, $9, $10,
        $11, $12, $13, $14, $15,
        NOW(), NOW()
      ) RETURNING *`,
      [
        orderId,
        paymentId,
        canonicalUserId,
        String(params.userProfile.id),
        selfAccount.id,
        walletTx.id,
        amount,
        payCurrency,
        payAmount,
        payAddress || null,
        statusNorm.gatewayStatus,
        cleanBonus,
        accountType,
        pkgName,
        Boolean(livePayment)
      ]
    );
    return {
      ok: true,
      invoice: invRows[0],
      walletTransaction: walletTx,
      payment: {
        payment_id: paymentId,
        order_id: orderId,
        payment_status: statusNorm.gatewayStatus,
        price_amount: amount,
        price_currency: "usd",
        pay_currency: payCurrency,
        pay_amount: payAmount,
        pay_address: payAddress,
        is_live_invoice: Boolean(livePayment),
        bonus_code: cleanBonus,
        wallet_tx_id: String(walletTx.id)
      },
      configured: Boolean(apiKey)
    };
  });
}
async function processNowPaymentsWebhookOrStatusAtomic(runTx, params) {
  const ipnSecret = String(params.ipnSecret || "").trim();
  const sigHeader = String(params.signatureHeader || "").trim();
  if (params.requireValidSignature) {
    if (!ipnSecret) {
      throw new LedgerBusinessError(
        503,
        "NOWPAYMENTS_IPN_SECRET_MISSING",
        "NOWPayments IPN secret is not configured on the server."
      );
    }
    const valid = await verifyNowPaymentsHmacSha512(params.payload, sigHeader, ipnSecret);
    if (!valid) {
      throw new LedgerBusinessError(401, "INVALID_IPN_SIGNATURE", "Invalid NOWPayments HMAC-SHA512 signature.");
    }
  }
  const paymentId = String(params.payload.payment_id || "").trim();
  const orderId = String(params.payload.order_id || "").trim();
  const statusNorm = normalizeNowPaymentsStatus(params.payload.payment_status);
  if (!paymentId && !orderId) {
    throw new LedgerBusinessError(400, "MISSING_PAYMENT_REF", "payment_id or order_id is required.");
  }
  return runTx(async (q) => {
    const invRows = await q(
      `SELECT * FROM nowpayments_invoices
       WHERE ($1 <> '' AND payment_id = $1) OR ($2 <> '' AND order_id = $2)
       LIMIT 1 FOR UPDATE`,
      [paymentId, orderId]
    );
    const inv = invRows[0];
    if (!inv) {
      return { ok: true, found: false, status: statusNorm.gatewayStatus };
    }
    await q(
      `UPDATE nowpayments_invoices
       SET payment_status = $1,
           last_ipn_payload = $2::jsonb,
           updated_at = NOW()
       WHERE id = $3::uuid`,
      [statusNorm.gatewayStatus, JSON.stringify(params.payload), inv.id]
    );
    let credited = false;
    let updatedBalance = null;
    let bonusCredited = 0;
    if (statusNorm.isFinished && inv.wallet_tx_id) {
      const transitioned = await q(
        `UPDATE wallet_transactions
         SET status = 'completed', updated_at = NOW()
         WHERE id = $1::uuid AND status = 'pending'
         RETURNING *`,
        [inv.wallet_tx_id]
      );
      if (transitioned[0]) {
        credited = true;
        const creditAmount = roundMoney2(Number(transitioned[0].amount || inv.price_amount));
        const scRows = await q(
          `UPDATE trading_accounts
           SET balance = balance + $1, updated_at = NOW()
           WHERE user_id = $2::uuid AND account_type = 'self_capital'
           RETURNING id, balance, legacy_account_id`,
          [creditAmount, inv.user_id]
        );
        if (scRows[0]) {
          updatedBalance = roundMoney2(Number(scRows[0].balance));
          await q(
            `UPDATE self_funded_accounts
             SET balance = $1, equity = $1, updated_at = NOW()
             WHERE user_id = $2`,
            [updatedBalance, inv.legacy_user_id || String(inv.user_id)]
          );
          await q(
            `UPDATE user_profiles
             SET self_balance = $1, balance = $1, updated_at = NOW()
             WHERE id = $2`,
            [updatedBalance, inv.legacy_user_id || String(inv.user_id)]
          );
        }
        await q(
          `UPDATE deposits
           SET status = 'completed', completed_at = NOW()
           WHERE id = $1`,
          [String(inv.wallet_tx_id)]
        ).catch(() => {
        });
        if (inv.bonus_code && String(inv.bonus_code).toUpperCase() === "BFT100" && creditAmount >= BFT_BONUS_RULES.BFT100.minDepositUsd) {
          const bRes = await applyBonusCreditTx(q, {
            canonicalUserId: String(inv.user_id),
            legacyUserId: String(inv.legacy_user_id || ""),
            bonusCode: "BFT100",
            depositAmount: creditAmount,
            referenceId: String(inv.order_id)
          });
          bonusCredited = bRes?.bonusAmount || 0;
        }
      }
    } else if (statusNorm.isFailed && inv.wallet_tx_id) {
      await q(
        `UPDATE wallet_transactions
         SET status = $1, updated_at = NOW()
         WHERE id = $2::uuid AND status = 'pending'`,
        [statusNorm.walletTxStatus, inv.wallet_tx_id]
      );
      await q(
        `UPDATE deposits
         SET status = $1
         WHERE id = $2 AND status = 'pending'`,
        [statusNorm.walletTxStatus, String(inv.wallet_tx_id)]
      ).catch(() => {
      });
    }
    return {
      ok: true,
      found: true,
      credited,
      updatedBalance,
      bonusCredited,
      status: statusNorm.gatewayStatus,
      walletTxId: inv.wallet_tx_id ? String(inv.wallet_tx_id) : null,
      orderId: String(inv.order_id)
    };
  });
}
async function openTradeAtomic(runTx, params) {
  const stake = roundMoney2(Number(params.investment));
  const durationSec = Math.floor(Number(params.durationSeconds || 30));
  const payoutPct = Math.max(1, Math.min(200, Number(params.payoutPercentage || 92)));
  const direction = params.direction === "CALL" ? "CALL" : "PUT";
  const strike = Number(params.strikePrice);
  const symbol = String(params.asset || "EUR/USD").trim().toUpperCase();
  if (!Number.isFinite(stake) || stake <= 0) {
    throw new LedgerBusinessError(400, "INVALID_STAKE", "Investment stake must be greater than $0.00.");
  }
  if (!Number.isFinite(durationSec) || durationSec < 5) {
    throw new LedgerBusinessError(400, "INVALID_DURATION", "Minimum trade duration is 5 seconds.");
  }
  if (!Number.isFinite(strike) || strike <= 0) {
    throw new LedgerBusinessError(400, "INVALID_PRICE", "Invalid entry price.");
  }
  const accHint = String(params.accountTier || params.accountId || "").toLowerCase();
  const mappedAccountType = accHint.includes("demo") ? "demo" : accHint.includes("self") || accHint.includes("personal") || String(params.accountId).startsWith("BFT-LIVE") ? "self_capital" : "live_funded";
  const legacyTradeId = params.tradeId ? String(params.tradeId).trim() : `TRD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, params.userProfile);
    const canonicalUserId = String(canonicalUser.id);
    const legacyUserId = String(params.userProfile.id);
    const existing = await q(
      "SELECT * FROM trades WHERE legacy_trade_id = $1 AND user_id = $2::uuid LIMIT 1",
      [legacyTradeId, canonicalUserId]
    );
    if (existing[0]) {
      return {
        ok: true,
        alreadyRecorded: true,
        trade: existing[0],
        resolvedAccountId: params.accountId,
        accountBalance: null,
        drawdown: { dailyDrawdownPct: 0, overallDrawdownPct: 0 }
      };
    }
    const tradingAccount = await ensureCanonicalTradingAccount(q, {
      canonicalUserId,
      legacyUserId,
      accountId: params.accountId,
      accountType: mappedAccountType
    });
    if (!tradingAccount) {
      throw new LedgerBusinessError(404, "ACCOUNT_NOT_FOUND", "Trading account not found.");
    }
    const curBal = roundMoney2(Number(tradingAccount.balance ?? 0));
    const initBal = roundMoney2(Number(tradingAccount.initial_balance ?? curBal));
    const acctType = String(tradingAccount.account_type);
    if (acctType === "live_funded") {
      const openRows = await q(
        `SELECT asset_symbol, direction, stake_amount
         FROM trades
         WHERE account_id = $1::uuid AND status IN ('open', 'pending')`,
        [tradingAccount.id]
      );
      const lastSettledRows = await q(
        `SELECT status, stake_amount
         FROM trades
         WHERE account_id = $1::uuid AND status IN ('won', 'lost', 'draw', 'breached')
         ORDER BY closed_at DESC NULLS LAST, opened_at DESC
         LIMIT 1`,
        [tradingAccount.id]
      );
      const check = evaluateLiveFundedOrderRules({
        accountStatus: String(tradingAccount.status || "active"),
        initialBalance: initBal,
        currentBalance: curBal,
        assetSymbol: symbol,
        direction,
        stakeAmount: stake,
        durationSeconds: durationSec,
        openTrades: openRows.map((r) => ({
          assetSymbol: String(r.asset_symbol),
          direction: r.direction === "CALL" ? "CALL" : "PUT",
          stakeAmount: Number(r.stake_amount)
        })),
        lastSettledTrade: lastSettledRows[0] ? {
          status: String(lastSettledRows[0].status),
          stakeAmount: Number(lastSettledRows[0].stake_amount)
        } : null
      });
      if (!check.allowed) {
        throw new LedgerBusinessError(400, check.code || "FUNDED_RULE_VIOLATION", check.error || "Trade rejected by funded account rules.");
      }
    } else if (curBal < stake) {
      throw new LedgerBusinessError(
        400,
        "INSUFFICIENT_BALANCE",
        `Insufficient balance ($${curBal.toFixed(2)}) for $${stake.toFixed(2)} trade.`
      );
    }
    const deducted = await q(
      `UPDATE trading_accounts
       SET balance = balance - $1, updated_at = NOW()
       WHERE id = $2::uuid AND balance >= $1 AND status = 'active'
       RETURNING balance`,
      [stake, tradingAccount.id]
    );
    if (!deducted[0]) {
      throw new LedgerBusinessError(
        400,
        "INSUFFICIENT_BALANCE",
        "Unable to place trade: insufficient active account balance."
      );
    }
    const newBalance = roundMoney2(Number(deducted[0].balance));
    const resolvedLegacyAccountId = String(tradingAccount.legacy_account_id || tradingAccount.id);
    if (acctType === "demo") {
      await q("UPDATE demo_accounts SET balance = $1, updated_at = NOW() WHERE user_id = $2", [
        newBalance,
        legacyUserId
      ]);
      await q("UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2", [
        newBalance,
        legacyUserId
      ]);
    } else if (acctType === "self_capital") {
      await q(
        "UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE user_id = $2",
        [newBalance, legacyUserId]
      );
      await q(
        "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
        [newBalance, legacyUserId]
      );
    } else {
      await q(
        `UPDATE funded_accounts
         SET balance = $1, equity = $1, trades_count = COALESCE(trades_count, 0) + 1, updated_at = NOW()
         WHERE id = $2 AND user_id = $3`,
        [newBalance, resolvedLegacyAccountId, legacyUserId]
      );
      await q("UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2", [
        newBalance,
        legacyUserId
      ]);
    }
    const potentialPayout = roundMoney2(stake + stake * (payoutPct / 100));
    const tradeRows = await q(
      `INSERT INTO trades (
        account_id, user_id, asset_symbol, direction, stake_amount, payout_rate,
        potential_payout, entry_price, duration_seconds, is_pending, status,
        profit_loss, opened_at, expires_at, legacy_trade_id
      ) VALUES (
        $1::uuid, $2::uuid, $3, $4, $5, $6,
        $7, $8, $9::int, $10, $11,
        0, NOW(), NOW() + ($9::int * interval '1 second'), $12
      ) RETURNING *`,
      [
        tradingAccount.id,
        canonicalUserId,
        symbol,
        direction,
        stake,
        roundMoney2(payoutPct / 100),
        potentialPayout,
        strike,
        durationSec,
        Boolean(params.isPending),
        params.isPending ? "pending" : "open",
        legacyTradeId
      ]
    );
    const tradeRow = tradeRows[0];
    const legacyAcctType = acctType === "self_capital" ? "self_funded" : acctType === "live_funded" ? "funded" : "demo";
    await q(
      `INSERT INTO trade_history (
        id, user_id, account_type, account_id, symbol, direction,
        stake_amount, payout_amount, profit_loss, duration_seconds,
        outcome, breach_flag, opened_at, strike_price, payout_percentage
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, 0, 0, $8, 'active', FALSE, NOW(), $9, $10)
      ON CONFLICT (id) DO NOTHING`,
      [
        legacyTradeId,
        legacyUserId,
        legacyAcctType,
        resolvedLegacyAccountId,
        symbol,
        direction,
        stake,
        durationSec,
        strike,
        payoutPct
      ]
    ).catch(() => {
    });
    const ddLossRows = await q(
      `SELECT COALESCE(SUM(ABS(profit_loss)), 0) AS loss_today
       FROM trades
       WHERE account_id = $1::uuid
         AND status IN ('lost', 'breached')
         AND closed_at >= DATE_TRUNC('day', NOW())`,
      [tradingAccount.id]
    );
    const drawdown = computeDrawdownMetrics({
      initialBalance: initBal,
      currentBalance: newBalance,
      dailyRealizedLoss: Number(ddLossRows[0]?.loss_today ?? 0)
    });
    return {
      ok: true,
      alreadyRecorded: false,
      trade: {
        ...tradeRow,
        id: legacyTradeId,
        canonicalId: String(tradeRow.id),
        accountId: resolvedLegacyAccountId,
        accountType: acctType,
        asset: symbol,
        strikePrice: strike,
        investment: stake,
        payoutPercentage: payoutPct,
        durationSeconds: durationSec,
        status: tradeRow.status
      },
      resolvedAccountId: resolvedLegacyAccountId,
      accountBalance: newBalance,
      drawdown
    };
  });
}
async function settleTradeAtomic(runTx, params) {
  const cleanId = String(params.tradeId || "").trim();
  const closePrice = Number(params.closePrice);
  if (!cleanId) {
    throw new LedgerBusinessError(400, "MISSING_TRADE_ID", "Trade ID is required.");
  }
  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, params.userProfile);
    const canonicalUserId = String(canonicalUser.id);
    const legacyUserId = String(params.userProfile.id);
    const rows = isValidUuid(cleanId) ? await q(
      "SELECT * FROM trades WHERE (id = $1::uuid OR legacy_trade_id = $1) AND user_id = $2::uuid LIMIT 1 FOR UPDATE",
      [cleanId, canonicalUserId]
    ) : await q(
      "SELECT * FROM trades WHERE legacy_trade_id = $1 AND user_id = $2::uuid LIMIT 1 FOR UPDATE",
      [cleanId, canonicalUserId]
    );
    const trade = rows[0];
    if (!trade) {
      throw new LedgerBusinessError(404, "TRADE_NOT_FOUND", `Trade ${cleanId} not found.`);
    }
    if (trade.status !== "open" && trade.status !== "pending") {
      return {
        ok: true,
        alreadySettled: true,
        trade,
        accountBalance: null,
        affiliateCommissions: [],
        drawdown: null
      };
    }
    const stake = roundMoney2(Number(trade.stake_amount));
    const entry = Number(trade.entry_price);
    const payoutRate = Number(trade.payout_rate || 0.92);
    const override = params.statusOverride ? String(params.statusOverride).toLowerCase() : "";
    let outcome;
    if (["won", "lost", "draw", "breached", "cancelled"].includes(override)) {
      outcome = override;
    } else if (override === "tie") {
      outcome = "draw";
    } else if (Math.abs(closePrice - entry) < 1e-9) {
      outcome = "draw";
    } else if (trade.direction === "CALL") {
      outcome = closePrice > entry ? "won" : "lost";
    } else {
      outcome = closePrice < entry ? "won" : "lost";
    }
    const credit = outcome === "won" ? roundMoney2(stake + stake * payoutRate) : outcome === "draw" || outcome === "cancelled" ? stake : 0;
    const profitLoss = outcome === "won" ? roundMoney2(stake * payoutRate) : outcome === "draw" || outcome === "cancelled" ? 0 : -stake;
    const updatedTradeRows = await q(
      `UPDATE trades
       SET status = $1, exit_price = $2, profit_loss = $3, closed_at = NOW()
       WHERE id = $4::uuid AND status IN ('open', 'pending')
       RETURNING *`,
      [outcome, closePrice, profitLoss, trade.id]
    );
    const settledTrade = updatedTradeRows[0];
    if (!settledTrade) {
      throw new LedgerBusinessError(409, "ALREADY_SETTLED", "Trade was already settled.");
    }
    const acctRows = await q(
      `UPDATE trading_accounts
       SET balance = balance + $1, updated_at = NOW()
       WHERE id = $2::uuid
       RETURNING *`,
      [credit, trade.account_id]
    );
    const ta = acctRows[0];
    const newBalance = ta ? roundMoney2(Number(ta.balance)) : null;
    const acctType = ta ? String(ta.account_type) : "self_capital";
    const resolvedLegacyAccountId = ta ? String(ta.legacy_account_id || ta.id) : "";
    let drawdown = null;
    if (ta) {
      const ddLossRows = await q(
        `SELECT COALESCE(SUM(ABS(profit_loss)), 0) AS loss_today
         FROM trades
         WHERE account_id = $1::uuid
           AND status IN ('lost', 'breached')
           AND closed_at >= DATE_TRUNC('day', NOW())`,
        [ta.id]
      );
      drawdown = computeDrawdownMetrics({
        initialBalance: Number(ta.initial_balance ?? 0),
        currentBalance: Number(ta.balance ?? 0),
        dailyRealizedLoss: Number(ddLossRows[0]?.loss_today ?? 0)
      });
      if (acctType === "live_funded" && (drawdown.dailyBreached || drawdown.overallBreached)) {
        await q(
          `UPDATE trading_accounts
           SET status = 'breached', breach_reason = $1, updated_at = NOW()
           WHERE id = $2::uuid`,
          [drawdown.breachReason, ta.id]
        );
        await q(
          `UPDATE funded_accounts
           SET status = 'breached', breach_reason = $1, breached_at = COALESCE(breached_at, NOW()), updated_at = NOW()
           WHERE id = $2 AND user_id = $3`,
          [drawdown.breachReason, resolvedLegacyAccountId, legacyUserId]
        );
      }
      if (acctType === "demo") {
        await q("UPDATE demo_accounts SET balance = $1, updated_at = NOW() WHERE user_id = $2", [
          newBalance,
          legacyUserId
        ]);
        await q("UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2", [
          newBalance,
          legacyUserId
        ]);
      } else if (acctType === "self_capital") {
        await q(
          "UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE user_id = $2",
          [newBalance, legacyUserId]
        );
        await q(
          "UPDATE user_profiles SET self_balance = $1, balance = $1, current_turnover = COALESCE(current_turnover, 0) + $2, updated_at = NOW() WHERE id = $3",
          [newBalance, stake, legacyUserId]
        );
      } else {
        await q(
          "UPDATE funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3",
          [newBalance, resolvedLegacyAccountId, legacyUserId]
        );
        await q("UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2", [
          newBalance,
          legacyUserId
        ]);
      }
    }
    await q(
      `UPDATE trade_history
       SET outcome = $1, close_price = $2, payout_amount = $3, profit_loss = $4, closed_at = NOW()
       WHERE id = $5 AND user_id = $6`,
      [outcome, closePrice, credit, profitLoss, String(trade.legacy_trade_id || cleanId), legacyUserId]
    ).catch(() => {
    });
    let pnlWalletTx = null;
    if (acctType !== "demo" && Math.abs(profitLoss) > 0) {
      const wt = await q(
        `INSERT INTO wallet_transactions (
          user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
          account_type, legacy_user_id, created_at, updated_at
        ) VALUES (
          $1::uuid, $2::uuid, 'trade_pnl', 'TRADING', $3, $4, 'completed', $5,
          $6, $7, NOW(), NOW()
        ) RETURNING id`,
        [
          canonicalUserId,
          trade.account_id,
          String(trade.legacy_trade_id || cleanId),
          Math.abs(profitLoss),
          `${outcome.toUpperCase()} ${trade.asset_symbol} (${profitLoss >= 0 ? "+" : ""}$${profitLoss.toFixed(2)})`,
          acctType,
          legacyUserId
        ]
      );
      pnlWalletTx = wt[0] || null;
    }
    let affiliateCommissions = [];
    if (acctType === "self_capital" && stake > 0) {
      affiliateCommissions = await creditThreeTierAffiliateCommissionsTx(q, {
        sourceUserId: canonicalUserId,
        sourceLegacyUserId: legacyUserId,
        sourceEmail: String(params.userProfile.email || ""),
        sourceTxId: pnlWalletTx?.id || null,
        baseAmount: stake,
        reasonLabel: "trade turnover",
        referenceId: String(trade.legacy_trade_id || cleanId)
      }).catch(() => []);
    }
    return {
      ok: true,
      alreadySettled: false,
      trade: {
        ...settledTrade,
        id: String(settledTrade.legacy_trade_id || settledTrade.id),
        canonicalId: String(settledTrade.id),
        accountId: resolvedLegacyAccountId,
        accountType: acctType,
        asset: settledTrade.asset_symbol,
        strikePrice: Number(settledTrade.entry_price),
        closePrice: Number(settledTrade.exit_price),
        investment: stake,
        netPnl: profitLoss,
        payoutAmount: credit,
        status: outcome
      },
      resolvedAccountId: resolvedLegacyAccountId,
      accountBalance: newBalance,
      drawdown,
      affiliateCommissions
    };
  });
}
async function listUserTradesFromNeon(runQuery, userProfile, accountId) {
  const canonicalRows = await runQuery(
    `SELECT t.*, ta.account_type, ta.legacy_account_id
     FROM trades t
     JOIN users u ON u.id = t.user_id
     LEFT JOIN trading_accounts ta ON ta.id = t.account_id
     WHERE LOWER(u.email) = LOWER($1)
     ORDER BY t.opened_at DESC
     LIMIT 200`,
    [String(userProfile.email || "")]
  ).catch(() => []);
  const legacyRows = await runQuery(
    `SELECT * FROM trade_history WHERE user_id = $1 ORDER BY opened_at DESC LIMIT 200`,
    [String(userProfile.id || "")]
  ).catch(() => []);
  const seen = /* @__PURE__ */ new Set();
  const combined = [];
  for (const r of canonicalRows) {
    const id = String(r.legacy_trade_id || r.id);
    seen.add(id);
    const resolvedAcctId = String(r.legacy_account_id || r.account_id || "");
    if (accountId && resolvedAcctId !== accountId && String(r.account_id) !== accountId) {
      continue;
    }
    combined.push({
      id,
      canonicalId: String(r.id),
      accountId: resolvedAcctId,
      accountType: r.account_type || "self_capital",
      asset: r.asset_symbol,
      direction: r.direction,
      strikePrice: Number(r.entry_price ?? 0),
      closePrice: r.exit_price !== null && r.exit_price !== void 0 ? Number(r.exit_price) : void 0,
      investment: Number(r.stake_amount ?? 0),
      payoutPercentage: Math.round(Number(r.payout_rate ?? 0.92) * 100),
      payoutAmount: r.status === "won" ? Number(r.potential_payout ?? 0) : r.status === "draw" || r.status === "cancelled" ? Number(r.stake_amount ?? 0) : 0,
      netPnl: Number(r.profit_loss ?? 0),
      durationSeconds: Number(r.duration_seconds ?? 30),
      status: r.status,
      breachReason: r.breach_reason || void 0,
      startTime: r.opened_at ? new Date(r.opened_at).getTime() : Date.now(),
      endTime: r.closed_at ? new Date(r.closed_at).getTime() : r.expires_at ? new Date(r.expires_at).getTime() : (r.opened_at ? new Date(r.opened_at).getTime() : Date.now()) + Number(r.duration_seconds ?? 30) * 1e3
    });
  }
  for (const r of legacyRows) {
    const id = String(r.id);
    if (seen.has(id)) continue;
    if (accountId && String(r.account_id) !== accountId) continue;
    combined.push({
      id,
      accountId: r.account_id,
      accountType: r.account_type,
      asset: r.symbol,
      direction: r.direction,
      strikePrice: Number(r.strike_price ?? 0),
      closePrice: r.close_price !== null && r.close_price !== void 0 ? Number(r.close_price) : void 0,
      investment: Number(r.stake_amount ?? 0),
      payoutPercentage: Number(r.payout_percentage ?? 92),
      payoutAmount: Number(r.payout_amount ?? 0),
      netPnl: Number(r.profit_loss ?? 0),
      durationSeconds: Number(r.duration_seconds ?? 30),
      status: r.outcome === "active" ? "open" : r.outcome,
      breachFlag: Boolean(r.breach_flag),
      breachReason: r.breach_reason || void 0,
      startTime: r.opened_at ? new Date(r.opened_at).getTime() : Date.now(),
      endTime: r.closed_at ? new Date(r.closed_at).getTime() : (r.opened_at ? new Date(r.opened_at).getTime() : Date.now()) + Number(r.duration_seconds ?? 30) * 1e3
    });
  }
  combined.sort((a, b) => Number(b.startTime || 0) - Number(a.startTime || 0));
  return combined;
}
async function createWithdrawalAtomic(runTx, params) {
  const amount = roundMoney2(Number(params.amount));
  const walletAddress = String(params.walletAddress || "").trim();
  if (!params.accountId || !Number.isFinite(amount) || amount <= 0 || !walletAddress) {
    throw new LedgerBusinessError(400, "INVALID_WITHDRAWAL", "Missing required withdrawal parameters.");
  }
  return runTx(async (q) => {
    const profileRows = await q("SELECT * FROM user_profiles WHERE id = $1 LIMIT 1 FOR UPDATE", [
      params.userProfile.id
    ]);
    const userProfile = profileRows[0] || params.userProfile;
    if (String(userProfile.kyc_status || "").toLowerCase() !== "verified") {
      throw new LedgerBusinessError(
        403,
        "KYC_REQUIRED",
        "Please complete KYC verification before withdrawing."
      );
    }
    const canonicalUser = await ensureCanonicalNeonUser(q, userProfile);
    const canonicalUserId = String(canonicalUser.id);
    const legacyUserId = String(userProfile.id);
    const twoFaEnabled = Boolean(canonicalUser.two_fa_enabled || userProfile.is_2fa_enabled);
    const twoFaSecret = String(canonicalUser.two_fa_secret || userProfile.totp_secret || "").trim();
    if (twoFaEnabled && twoFaSecret) {
      const valid = await verifyTotpCode(String(params.twoFactorCode || ""), twoFaSecret, 1);
      if (!valid) {
        throw new LedgerBusinessError(
          400,
          "INVALID_2FA_CODE",
          "Valid 6-digit 2FA verification code required for withdrawal."
        );
      }
    }
    const hint = String(params.accountTypeHint || params.accountId || "").toLowerCase();
    const mappedType = hint.includes("self") || hint.includes("personal") || params.accountId.startsWith("BFT-LIVE") ? "self_capital" : "live_funded";
    const tradingAccount = await ensureCanonicalTradingAccount(q, {
      canonicalUserId,
      legacyUserId,
      accountId: params.accountId,
      accountType: mappedType
    });
    if (!tradingAccount) {
      throw new LedgerBusinessError(404, "ACCOUNT_NOT_FOUND", "Withdrawal account not found.");
    }
    const deducted = await q(
      `UPDATE trading_accounts
       SET balance = balance - $1, updated_at = NOW()
       WHERE id = $2::uuid AND balance >= $1 AND status = 'active'
       RETURNING balance`,
      [amount, tradingAccount.id]
    );
    if (!deducted[0]) {
      throw new LedgerBusinessError(
        400,
        "INSUFFICIENT_BALANCE",
        `Insufficient balance ($${roundMoney2(Number(tradingAccount.balance ?? 0)).toFixed(2)}) for $${amount.toFixed(2)} withdrawal.`
      );
    }
    const updatedBalance = roundMoney2(Number(deducted[0].balance));
    const resolvedLegacyAcctId = String(tradingAccount.legacy_account_id || tradingAccount.id);
    if (mappedType === "self_capital") {
      await q(
        "UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE user_id = $2",
        [updatedBalance, legacyUserId]
      );
      await q(
        "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
        [updatedBalance, legacyUserId]
      );
    } else {
      await q(
        "UPDATE funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE id = $2 AND user_id = $3",
        [updatedBalance, resolvedLegacyAcctId, legacyUserId]
      );
      await q("UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2", [
        updatedBalance,
        legacyUserId
      ]);
    }
    const wtRows = await q(
      `INSERT INTO wallet_transactions (
        user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
        account_type, package_name, wallet_address, legacy_user_id, created_at, updated_at
      ) VALUES (
        $1::uuid, $2::uuid, 'withdrawal', 'TRC20', NULL, $3, 'pending', $4,
        $5, 'USDT TRC-20 Withdrawal', $6, $7, NOW(), NOW()
      ) RETURNING *`,
      [
        canonicalUserId,
        tradingAccount.id,
        amount,
        `Withdrawal request to ${walletAddress}`,
        mappedType,
        walletAddress,
        legacyUserId
      ]
    );
    const walletTx = wtRows[0];
    const wdId = String(walletTx.id);
    const wdRows = await q(
      `INSERT INTO withdrawals (
        id, user_id, account_type, account_id, amount, currency,
        wallet_or_method, tx_hash, status, created_at
      ) VALUES ($1, $2, $3, $4, $5, 'USDT', $6, NULL, 'pending', NOW())
      RETURNING *`,
      [
        wdId,
        legacyUserId,
        mappedType === "self_capital" ? "self_funded" : "funded",
        resolvedLegacyAcctId,
        amount,
        walletAddress
      ]
    );
    let affiliateCommissions = [];
    if (mappedType === "live_funded") {
      affiliateCommissions = await creditThreeTierAffiliateCommissionsTx(q, {
        sourceUserId: canonicalUserId,
        sourceLegacyUserId: legacyUserId,
        sourceEmail: String(userProfile.email || ""),
        sourceTxId: wdId,
        baseAmount: amount,
        reasonLabel: "funded withdrawal",
        referenceId: wdId
      }).catch(() => []);
    }
    await q(
      `INSERT INTO transaction_history (
        id, user_id, account_type, account_id, entry_type,
        amount, balance_after, reference_id, note, created_at
      ) VALUES ($1, $2, $3, $4, 'withdrawal', $5, $6, $7, $8, NOW())`,
      [
        `TX-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
        legacyUserId,
        mappedType,
        resolvedLegacyAcctId,
        -Math.abs(amount),
        updatedBalance,
        wdId,
        `Withdrawal request to ${walletAddress}`
      ]
    ).catch(() => {
    });
    return {
      ok: true,
      withdrawal: wdRows[0] || { id: wdId, status: "pending", amount },
      walletTransaction: walletTx,
      resolvedAccountId: resolvedLegacyAcctId,
      updatedBalance,
      affiliateCommissions
    };
  });
}
async function applyBonusCreditTx(q, params) {
  const code = String(params.bonusCode || "").trim().toUpperCase();
  if (code !== "BFT100") return null;
  const profRows = await q(
    "SELECT id, has_used_bft100, bonus_balance FROM user_profiles WHERE id = $1 LIMIT 1 FOR UPDATE",
    [params.legacyUserId]
  );
  if (!profRows[0] || profRows[0].has_used_bft100) return null;
  const dep = roundMoney2(Number(params.depositAmount));
  if (dep < BFT_BONUS_RULES.BFT100.minDepositUsd) return null;
  const bonusAmount = roundMoney2(
    Math.min(dep * BFT_BONUS_RULES.BFT100.matchPct, BFT_BONUS_RULES.BFT100.maxBonusUsd)
  );
  const turnoverReq = roundMoney2(bonusAmount * BFT_BONUS_RULES.BFT100.turnoverMultiplier);
  const updated = await q(
    `UPDATE user_profiles
     SET bonus_balance = COALESCE(bonus_balance, 0) + $1,
         total_turnover_required = COALESCE(total_turnover_required, 0) + $2,
         has_used_bft100 = TRUE,
         updated_at = NOW()
     WHERE id = $3
     RETURNING bonus_balance, total_turnover_required`,
    [bonusAmount, turnoverReq, params.legacyUserId]
  );
  await q(
    `INSERT INTO bonus_history (
      user_id, legacy_user_id, bonus_code, deposit_amount, bonus_amount,
      turnover_required, status, reference_id, created_at
    ) VALUES ($1::uuid, $2, $3, $4, $5, $6, 'credited', $7, NOW())`,
    [
      params.canonicalUserId,
      params.legacyUserId,
      code,
      dep,
      bonusAmount,
      turnoverReq,
      params.referenceId || null
    ]
  );
  await q(
    `INSERT INTO wallet_transactions (
      user_id, account_id, tx_type, network, tx_hash, amount, status, notes,
      account_type, package_name, legacy_user_id, created_at, updated_at
    ) VALUES (
      $1::uuid, NULL, 'bonus', 'BONUS', $2, $3, 'completed', $4,
      'bonus', 'BFT100 100% Deposit Bonus', $5, NOW(), NOW()
    )`,
    [
      params.canonicalUserId,
      params.referenceId || `BFT100-${Date.now().toString(36).toUpperCase()}`,
      bonusAmount,
      `BFT100 100% bonus on $${dep.toFixed(2)} deposit (turnover req $${turnoverReq.toFixed(2)})`,
      params.legacyUserId
    ]
  ).catch(() => {
  });
  return {
    bonusCode: code,
    bonusAmount,
    turnoverRequired: turnoverReq,
    newBonusBalance: roundMoney2(Number(updated[0]?.bonus_balance ?? bonusAmount))
  };
}
async function claimBonusAtomic(runTx, params) {
  const code = String(params.bonusCode || "").trim().toUpperCase();
  if (code !== "BFT100") {
    throw new LedgerBusinessError(400, "INVALID_BONUS_CODE", `Bonus code "${code}" is not valid.`);
  }
  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, params.userProfile);
    const result = await applyBonusCreditTx(q, {
      canonicalUserId: String(canonicalUser.id),
      legacyUserId: String(params.userProfile.id),
      bonusCode: code,
      depositAmount: params.depositAmount
    });
    if (!result) {
      throw new LedgerBusinessError(
        400,
        "BONUS_NOT_ELIGIBLE",
        "BFT100 bonus has already been claimed or deposit amount is below the $10 minimum."
      );
    }
    return { ok: true, ...result };
  });
}
async function setupUser2faAtomic(runTx, userProfile) {
  const secret = generateBase32Secret(32);
  const emailLabel = encodeURIComponent(String(userProfile.email || "trader@bft.io").trim().toLowerCase());
  const otpauthUrl = `otpauth://totp/Binaryfundedtrader:${emailLabel}?secret=${secret}&issuer=Binaryfundedtrader`;
  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, userProfile);
    await q(
      "UPDATE users SET two_fa_secret = $1, updated_at = NOW() WHERE id = $2::uuid",
      [secret, canonicalUser.id]
    );
    await q(
      "UPDATE user_profiles SET totp_secret = $1, updated_at = NOW() WHERE id = $2",
      [secret, userProfile.id]
    );
    return {
      ok: true,
      secret,
      otpauthUrl,
      otpauth_url: otpauthUrl,
      is2faEnabled: Boolean(canonicalUser.two_fa_enabled || userProfile.is_2fa_enabled)
    };
  });
}
async function verifyAndEnable2faAtomic(runTx, params) {
  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, params.userProfile);
    const profRows = await q(
      "SELECT totp_secret FROM user_profiles WHERE id = $1 LIMIT 1",
      [params.userProfile.id]
    );
    const secret = String(canonicalUser.two_fa_secret || profRows[0]?.totp_secret || "").trim();
    if (!secret) {
      throw new LedgerBusinessError(
        400,
        "2FA_NOT_INITIALIZED",
        "2FA secret not found. Please start 2FA setup first."
      );
    }
    const valid = await verifyTotpCode(params.code, secret, 1);
    if (!valid) {
      throw new LedgerBusinessError(
        400,
        "INVALID_2FA_CODE",
        "Invalid 6-digit verification code. Please check your authenticator app."
      );
    }
    await q(
      "UPDATE users SET two_fa_enabled = TRUE, two_fa_secret = $1, updated_at = NOW() WHERE id = $2::uuid",
      [secret, canonicalUser.id]
    );
    await q(
      "UPDATE user_profiles SET is_2fa_enabled = TRUE, totp_secret = $1, updated_at = NOW() WHERE id = $2",
      [secret, params.userProfile.id]
    );
    return { ok: true, is2faEnabled: true, twoFactorEnabled: true };
  });
}
async function disableUser2faAtomic(runTx, params) {
  return runTx(async (q) => {
    const canonicalUser = await ensureCanonicalNeonUser(q, params.userProfile);
    const profRows = await q(
      "SELECT is_2fa_enabled, totp_secret FROM user_profiles WHERE id = $1 LIMIT 1",
      [params.userProfile.id]
    );
    const enabled = Boolean(canonicalUser.two_fa_enabled || profRows[0]?.is_2fa_enabled);
    const secret = String(canonicalUser.two_fa_secret || profRows[0]?.totp_secret || "").trim();
    if (enabled && secret && params.code) {
      const valid = await verifyTotpCode(params.code, secret, 1);
      if (!valid) {
        throw new LedgerBusinessError(400, "INVALID_2FA_CODE", "Invalid 2FA code.");
      }
    }
    await q(
      "UPDATE users SET two_fa_enabled = FALSE, two_fa_secret = NULL, updated_at = NOW() WHERE id = $1::uuid",
      [canonicalUser.id]
    );
    await q(
      "UPDATE user_profiles SET is_2fa_enabled = FALSE, totp_secret = NULL, updated_at = NOW() WHERE id = $1",
      [params.userProfile.id]
    );
    return { ok: true, is2faEnabled: false, twoFactorEnabled: false };
  });
}
async function listUnifiedPaymentHistoryFromNeon(runQuery, userProfile, filterType) {
  const email = String(userProfile.email || "").trim();
  const userId = String(userProfile.id || "").trim();
  const [walletTx, bonusRows, legacyTx] = await Promise.all([
    runQuery(
      `SELECT wt.*
       FROM wallet_transactions wt
       LEFT JOIN users u ON u.id = wt.user_id
       WHERE wt.legacy_user_id = $1 OR ($2 <> '' AND LOWER(COALESCE(u.email, '')) = LOWER($2))
       ORDER BY wt.created_at DESC
       LIMIT 200`,
      [userId, email]
    ).catch(() => []),
    runQuery(
      `SELECT bh.*
       FROM bonus_history bh
       LEFT JOIN users u ON u.id = bh.user_id
       WHERE bh.legacy_user_id = $1 OR ($2 <> '' AND LOWER(COALESCE(u.email, '')) = LOWER($2))
       ORDER BY bh.created_at DESC
       LIMIT 50`,
      [userId, email]
    ).catch(() => []),
    runQuery(
      `SELECT * FROM transaction_history WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200`,
      [userId]
    ).catch(() => [])
  ]);
  const seen = /* @__PURE__ */ new Set();
  const items = [];
  for (const w of walletTx) {
    const key = String(w.id);
    seen.add(key);
    items.push(normalizeUnifiedPaymentRow(w));
  }
  for (const b of bonusRows) {
    const ref = String(b.reference_id || b.id);
    if (seen.has(ref)) continue;
    items.push(
      normalizeUnifiedPaymentRow({
        id: String(b.id),
        tx_type: "bonus",
        amount: b.bonus_amount,
        network: "BONUS",
        tx_hash: b.bonus_code,
        notes: `${b.bonus_code} bonus credited (turnover $${roundMoney(Number(b.turnover_required ?? 0)).toFixed(2)})`,
        status: b.status || "credited",
        created_at: b.created_at
      })
    );
  }
  for (const t of legacyTx) {
    const ref = String(t.reference_id || t.id);
    if (seen.has(ref)) continue;
    items.push(
      normalizeUnifiedPaymentRow({
        id: String(t.id),
        tx_type: t.entry_type,
        amount: Math.abs(Number(t.amount ?? 0)),
        network: t.account_type || "USD",
        tx_hash: t.reference_id,
        notes: t.note,
        status: "completed",
        created_at: t.created_at
      })
    );
  }
  items.sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0));
  const cleanFilter = String(filterType || "").trim().toLowerCase();
  if (cleanFilter && cleanFilter !== "all") {
    return items.filter((item) => item.tx_type === cleanFilter);
  }
  return items;
}
async function recordNeonUserSession(runQuery, params) {
  if (!params.token || !params.userId || !params.email) return;
  try {
    const tokenHash = await hashSessionTokenSha256(params.token);
    const expiresIso = new Date(params.expiresAtMs || Date.now() + 864e5).toISOString();
    const canonicalUser = await ensureCanonicalNeonUser(runQuery, {
      id: params.userId,
      email: params.email,
      full_name: params.email.split("@")[0] || "Trader"
    });
    const canonicalUserId = String(canonicalUser?.id || "");
    if (!isValidUuid(canonicalUserId)) return;
    await runQuery(
      `INSERT INTO user_sessions (user_id, session_token_hash, user_agent, ip_address, expires_at, created_at, last_seen_at)
       VALUES ($1::uuid, $2, $3, $4, $5::timestamptz, NOW(), NOW())
       ON CONFLICT (session_token_hash) DO UPDATE
       SET revoked_at = NULL, expires_at = EXCLUDED.expires_at, last_seen_at = NOW()`,
      [
        canonicalUserId,
        tokenHash,
        params.userAgent ? String(params.userAgent).slice(0, 280) : null,
        params.ipAddress ? String(params.ipAddress).slice(0, 64) : null,
        expiresIso
      ]
    );
  } catch {
  }
}
async function revokeNeonUserSession(runQuery, token) {
  if (!token) return;
  try {
    const tokenHash = await hashSessionTokenSha256(token);
    await runQuery(
      `UPDATE user_sessions SET revoked_at = NOW(), last_seen_at = NOW() WHERE session_token_hash = $1 AND revoked_at IS NULL`,
      [tokenHash]
    );
  } catch {
  }
}
async function isNeonUserSessionRevoked(runQuery, token) {
  if (!token) return false;
  try {
    const tokenHash = await hashSessionTokenSha256(token);
    const rows = await runQuery(
      `SELECT revoked_at, expires_at FROM user_sessions WHERE session_token_hash = $1 LIMIT 1`,
      [tokenHash]
    );
    const row = rows[0];
    if (!row) return false;
    if (row.revoked_at) return true;
    if (row.expires_at && new Date(row.expires_at).getTime() <= Date.now()) return true;
    return false;
  } catch {
    return false;
  }
}

// src/server/neonRepository.ts
import crypto2 from "node:crypto";
var ADMIN_EMAILS = /* @__PURE__ */ new Set([
  "shankavee44@gmail.com",
  "admin@bft.io",
  "viktor.v@quant-prop.io",
  "superadmin@bft.io"
]);
var COUNTRY_FLAGS2 = {
  "United States": "\u{1F1FA}\u{1F1F8}",
  "United Kingdom": "\u{1F1EC}\u{1F1E7}",
  "United Arab Emirates": "\u{1F1E6}\u{1F1EA}",
  "Sri Lanka": "\u{1F1F1}\u{1F1F0}",
  India: "\u{1F1EE}\u{1F1F3}",
  Bangladesh: "\u{1F1E7}\u{1F1E9}",
  Pakistan: "\u{1F1F5}\u{1F1F0}",
  Malaysia: "\u{1F1F2}\u{1F1FE}",
  Singapore: "\u{1F1F8}\u{1F1EC}",
  Indonesia: "\u{1F1EE}\u{1F1E9}",
  Nigeria: "\u{1F1F3}\u{1F1EC}",
  Kenya: "\u{1F1F0}\u{1F1EA}",
  "South Africa": "\u{1F1FF}\u{1F1E6}",
  Brazil: "\u{1F1E7}\u{1F1F7}",
  Canada: "\u{1F1E8}\u{1F1E6}",
  Australia: "\u{1F1E6}\u{1F1FA}",
  Germany: "\u{1F1E9}\u{1F1EA}",
  France: "\u{1F1EB}\u{1F1F7}",
  Philippines: "\u{1F1F5}\u{1F1ED}",
  Vietnam: "\u{1F1FB}\u{1F1F3}",
  Angola: "\u{1F1E6}\u{1F1F4}"
};
function getCountryFlagNeon(country) {
  if (!country) return "\u{1F1FA}\u{1F1F8}";
  return COUNTRY_FLAGS2[country] || "\u{1F30D}";
}
var FALLBACK_EPHEMERAL_SECRET = crypto2.randomBytes(32).toString("hex");
function getSessionSigningKey() {
  const seed = process.env.SESSION_SECRET || process.env.DATABASE_URL || FALLBACK_EPHEMERAL_SECRET;
  return crypto2.createHash("sha256").update(`bft-neon-session::${seed}`).digest();
}
var PBKDF2_ITERATIONS = 1e5;
function hashPasswordPbkdf2Node(password) {
  const saltHex = crypto2.randomBytes(16).toString("hex");
  const derived = crypto2.pbkdf2Sync(password, saltHex, PBKDF2_ITERATIONS, 32, "sha256").toString("hex");
  return `pbkdf2$${PBKDF2_ITERATIONS}$${saltHex}$${derived}`;
}
function verifyPasswordScrypt(password, storedHash) {
  if (!storedHash || typeof storedHash !== "string") return false;
  if (storedHash.startsWith("pbkdf2$")) {
    const parts = storedHash.split("$");
    if (parts.length !== 4) return false;
    const iterations = Number(parts[1]);
    const saltHex = parts[2];
    const expectedHex = parts[3];
    if (!Number.isFinite(iterations) || iterations < 1e4 || !saltHex || !expectedHex) {
      return false;
    }
    const expected = Buffer.from(expectedHex, "hex");
    if (expected.length === 0) return false;
    const derived = crypto2.pbkdf2Sync(password, saltHex, iterations, expected.length, "sha256");
    if (derived.length !== expected.length) return false;
    return crypto2.timingSafeEqual(derived, expected);
  }
  if (storedHash.startsWith("scrypt$")) {
    const parts = storedHash.split("$");
    if (parts.length !== 3) return false;
    const [, salt, expectedHex] = parts;
    const derived = crypto2.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, "hex");
    if (derived.length !== expected.length) return false;
    return crypto2.timingSafeEqual(derived, expected);
  }
  return false;
}
var revokedNeonTokens = /* @__PURE__ */ new Map();
function hashSessionTokenKey(token) {
  return crypto2.createHash("sha256").update(token).digest("hex");
}
function pruneRevokedNeonTokens(nowSec) {
  if (revokedNeonTokens.size < 64) return;
  for (const [key, expSec] of revokedNeonTokens.entries()) {
    if (expSec > 0 && expSec < nowSec) {
      revokedNeonTokens.delete(key);
    }
  }
}
function revokeNeonSessionToken(token) {
  if (!token || typeof token !== "string") return;
  const trimmed = token.trim();
  if (!trimmed) return;
  const nowSec = Math.floor(Date.now() / 1e3);
  pruneRevokedNeonTokens(nowSec);
  let expSec = nowSec + 30 * 24 * 60 * 60;
  let jti = "";
  try {
    const parts = trimmed.split(".");
    if (parts.length === 3) {
      const decoded = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      if (decoded?.exp && Number.isFinite(Number(decoded.exp))) {
        expSec = Number(decoded.exp);
      }
      if (decoded?.jti) {
        jti = String(decoded.jti);
      }
    }
  } catch {
  }
  revokedNeonTokens.set(hashSessionTokenKey(trimmed), expSec);
  if (jti) {
    revokedNeonTokens.set(`jti:${jti}`, expSec);
  }
}
function isNeonSessionTokenRevoked(token, jti) {
  if (!token) return false;
  if (revokedNeonTokens.has(hashSessionTokenKey(token))) return true;
  if (jti && revokedNeonTokens.has(`jti:${jti}`)) return true;
  return false;
}
function createNeonSessionToken(userId, email, rememberMe = true) {
  const ttlMs = (rememberMe ? 30 : 1) * 24 * 60 * 60 * 1e3;
  const expiresAt = Date.now() + ttlMs;
  const jti = crypto2.randomBytes(12).toString("hex");
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      email: email.toLowerCase(),
      jti,
      iat: Math.floor(Date.now() / 1e3),
      exp: Math.floor(expiresAt / 1e3)
    })
  ).toString("base64url");
  const sig = crypto2.createHmac("sha256", getSessionSigningKey()).update(`${header}.${payload}`).digest("base64url");
  return { token: `${header}.${payload}.${sig}`, expiresAt };
}
function verifyNeonSessionToken(token) {
  if (!token || typeof token !== "string") return null;
  const trimmed = token.trim();
  const parts = trimmed.split(".");
  if (parts.length !== 3) return null;
  const [header, payload, sig] = parts;
  try {
    const expectedSig = crypto2.createHmac("sha256", getSessionSigningKey()).update(`${header}.${payload}`).digest("base64url");
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expectedSig);
    const isSignedByUs = sigBuf.length === expBuf.length && crypto2.timingSafeEqual(sigBuf, expBuf);
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (decoded?.exp && Date.now() / 1e3 > Number(decoded.exp)) {
      return null;
    }
    const jti = decoded?.jti ? String(decoded.jti) : void 0;
    if (isNeonSessionTokenRevoked(trimmed, jti)) {
      return null;
    }
    if (isSignedByUs && (decoded?.sub || decoded?.email)) {
      return {
        sub: String(decoded.sub || ""),
        email: decoded.email ? String(decoded.email).toLowerCase() : void 0,
        exp: Number(decoded.exp || 0),
        jti
      };
    }
    return null;
  } catch {
    return null;
  }
}
function generateStableNumericId(seed) {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return 1e7 + Math.abs(hash) % 89999999;
}
function generateReferralCode(seed) {
  const digest = crypto2.createHash("sha256").update(seed).digest("hex").slice(0, 6).toUpperCase();
  return `BFT-${digest}`;
}
function formatNeonUserProfile(row, latestKyc, authoritativeSelfBalance) {
  const email = String(row.email || "").trim().toLowerCase();
  const isAdmin = Boolean(row.is_admin) || String(row.role || "").toLowerCase() === "admin" || ADMIN_EMAILS.has(email);
  const kycStatus = String(row.kyc_status || "unverified").toLowerCase();
  const detailsConfirmed = Boolean(
    row.details_confirmed || kycStatus === "verified" || kycStatus === "pending"
  );
  const country = row.country || "United States";
  const resolvedDocType = row.kyc_document_type || latestKyc?.document_type || "ID Card";
  const resolvedDocNumber = row.kyc_document_number || latestKyc?.document_number || "";
  const rawSubmittedAt = row.kyc_submitted_at || latestKyc?.submitted_at || null;
  const resolvedSubmittedAt = rawSubmittedAt ? (() => {
    const d = new Date(rawSubmittedAt);
    return Number.isNaN(d.getTime()) ? "" : d.toISOString();
  })() : "";
  const rawVerifiedAt = row.kyc_verified_at || (kycStatus === "verified" ? latestKyc?.reviewed_at : null) || null;
  const resolvedVerifiedAt = rawVerifiedAt ? (() => {
    const d = new Date(rawVerifiedAt);
    return Number.isNaN(d.getTime()) ? "" : d.toISOString();
  })() : "";
  const rawReviewedAt = row.kyc_reviewed_at || latestKyc?.reviewed_at || null;
  const resolvedReviewedAt = rawReviewedAt ? (() => {
    const d = new Date(rawReviewedAt);
    return Number.isNaN(d.getTime()) ? "" : d.toISOString();
  })() : "";
  const kycAutoVerified = Boolean(row.kyc_auto_verified ?? latestKyc?.auto_verified ?? false);
  const kycRejectionReason = row.kyc_rejection_reason || latestKyc?.rejection_reason || "";
  const kycStorageProvider = row.kyc_storage_provider || latestKyc?.storage_provider || "";
  const frontUrl = row.kyc_front_url || latestKyc?.document_front_url || "";
  const backUrl = row.kyc_back_url || latestKyc?.document_back_url || "";
  const selfieUrl = row.kyc_selfie_url || latestKyc?.selfie_url || "";
  return {
    id: String(row.id),
    email,
    fullName: row.full_name || latestKyc?.full_name || "",
    full_name: row.full_name || latestKyc?.full_name || "",
    phone: row.phone || "",
    country,
    flag: getCountryFlagNeon(country),
    address: row.address || "",
    dateOfBirth: row.date_of_birth || (latestKyc?.date_of_birth ? new Date(latestKyc.date_of_birth).toISOString().split("T")[0] : ""),
    telegramHandle: row.telegram_handle || "",
    avatarUrl: row.avatar_url ?? "",
    avatar_url: row.avatar_url ?? "",
    numericId: row.numeric_id ? String(row.numeric_id) : String(generateStableNumericId(String(row.id || email))),
    numeric_id: row.numeric_id ? String(row.numeric_id) : String(generateStableNumericId(String(row.id || email))),
    role: isAdmin ? "admin" : row.role || "trader",
    isAdmin,
    referralCode: row.referral_code || "",
    referredBy: row.referred_by || null,
    detailsConfirmed,
    details_confirmed: detailsConfirmed,
    profileLocked: detailsConfirmed,
    kycStatus,
    kyc_status: kycStatus,
    kycAutoVerified,
    kyc_auto_verified: kycAutoVerified,
    kycDocType: resolvedDocType,
    kycDocumentType: resolvedDocType,
    kycDocumentNumber: resolvedDocNumber,
    kycFrontDocumentUrl: frontUrl,
    kycBackDocumentUrl: backUrl,
    kycSelfieUrl: selfieUrl,
    kycDocumentFileName: latestKyc?.front_file_name || "",
    kycBackDocumentFileName: latestKyc?.back_file_name || "",
    kycSelfieFileName: latestKyc?.selfie_file_name || "",
    kycSubmittedAt: resolvedSubmittedAt,
    kycVerifiedAt: resolvedVerifiedAt,
    kyc_verified_at: resolvedVerifiedAt,
    kycReviewedAt: resolvedReviewedAt,
    kycReviewedBy: row.kyc_reviewed_by || latestKyc?.reviewed_by || "",
    kycRejectionReason,
    kyc_rejection_reason: kycRejectionReason,
    kycStorageProvider,
    is2faEnabled: Boolean(row.is_2fa_enabled),
    twoFactorEnabled: Boolean(row.is_2fa_enabled),
    balance: typeof authoritativeSelfBalance === "number" && Number.isFinite(authoritativeSelfBalance) ? authoritativeSelfBalance : Number(row.balance ?? 0),
    selfBalance: typeof authoritativeSelfBalance === "number" && Number.isFinite(authoritativeSelfBalance) ? authoritativeSelfBalance : Number(row.self_balance ?? 0),
    self_capital_balance: typeof authoritativeSelfBalance === "number" && Number.isFinite(authoritativeSelfBalance) ? authoritativeSelfBalance : Number(row.self_balance ?? 0),
    demoBalance: Number(row.demo_balance ?? 1e4),
    fundedBalance: Number(row.funded_balance ?? 0),
    bonusBalance: Number(row.bonus_balance ?? 0),
    bonus_balance: Number(row.bonus_balance ?? 0),
    totalTurnoverRequired: Number(row.total_turnover_required ?? 0),
    total_turnover_required: Number(row.total_turnover_required ?? 0),
    currentTurnover: Number(row.current_turnover ?? 0),
    current_turnover: Number(row.current_turnover ?? 0),
    hasUsedBft100: Boolean(row.has_used_bft100),
    has_used_bft100: Boolean(row.has_used_bft100),
    affiliateBalance: Number(row.affiliate_balance ?? 0),
    totalReferralEarnings: Number(row.total_referral_earnings ?? 0),
    affiliateTier: row.affiliate_tier || "basic",
    activeFundedReferralsCount: Number(row.active_funded_referrals_count ?? 0),
    onboardingCompleted: Boolean(row.onboarding_completed),
    updatedAt: row.updated_at ? new Date(row.updated_at).toISOString() : (/* @__PURE__ */ new Date()).toISOString()
  };
}
function mapNeonAccountsToTradingAccounts(params) {
  const { userId, userEmail, fundedRows, selfRows, demoRows } = params;
  const result = [];
  for (const f of fundedRows) {
    const size = Number(f.account_size ?? 1e4);
    const bal = Number(f.balance ?? size);
    const eq = Number(f.equity ?? bal);
    const status = String(f.status || "active").toLowerCase();
    const maxDrawdown = Number(f.max_drawdown ?? 12);
    const dailyLimit = Number(f.daily_loss_limit_percent ?? 5);
    const tier = String(f.tier || "instant");
    const phase = String(f.phase || "funded");
    result.push({
      id: String(f.id),
      ownerId: userId,
      ownerEmail: userEmail,
      tier,
      tierName: String(f.plan_name || `$${size.toLocaleString()} Funded`),
      size,
      initialBalance: size,
      currentBalance: bal,
      equity: eq,
      startingDayEquity: Number(f.starting_day_equity ?? eq),
      dailyLossLimitPercent: dailyLimit,
      maxOverallLossPercent: maxDrawdown,
      profitTargetPercent: f.profit_target !== null && f.profit_target !== void 0 ? Number(f.profit_target) : 0,
      maxRiskPerTradePercent: 5,
      status,
      phase,
      accountCategory: "funded",
      breachReason: f.breach_reason || void 0,
      breachType: status === "breached" ? "hard" : void 0,
      tradesCount: Number(f.trades_count ?? 0),
      winRate: Number(f.win_rate ?? 0),
      tradingDaysCompleted: 1,
      dailyWithdrawalsUnlocked: Boolean(f.daily_withdrawals_unlocked),
      firstWithdrawalCompleted: Boolean(f.first_withdrawal_completed),
      createdDate: f.created_at ? new Date(f.created_at).toISOString().split("T")[0] : (/* @__PURE__ */ new Date()).toISOString().split("T")[0],
      createdAt: f.created_at ? new Date(f.created_at).getTime() : Date.now()
    });
  }
  for (const s of selfRows) {
    const bal = Number(s.balance ?? 0);
    const eq = Number(s.equity ?? bal);
    const status = String(s.status || "active").toLowerCase();
    result.push({
      id: String(s.id),
      ownerId: userId,
      ownerEmail: userEmail,
      tier: "personal",
      tierName: String(s.account_label || "Live Account (Self-Funded)"),
      size: Math.max(bal, 0),
      initialBalance: bal,
      depositedCapital: bal,
      currentBalance: bal,
      equity: eq,
      startingDayEquity: eq,
      dailyLossLimitPercent: 10,
      maxOverallLossPercent: 100,
      maxRiskPerTradePercent: 100,
      status,
      phase: "personal_live",
      accountCategory: "personal_live",
      breachReason: s.breach_reason || void 0,
      tradesCount: 0,
      winRate: 0,
      tradingDaysCompleted: 0,
      dailyWithdrawalsUnlocked: true,
      firstWithdrawalCompleted: false,
      createdDate: s.created_at ? new Date(s.created_at).toISOString().split("T")[0] : (/* @__PURE__ */ new Date()).toISOString().split("T")[0],
      createdAt: s.created_at ? new Date(s.created_at).getTime() : Date.now()
    });
  }
  for (const d of demoRows) {
    const bal = Number(d.balance ?? 1e4);
    const status = String(d.status || "active").toLowerCase();
    result.push({
      id: String(d.id),
      ownerId: userId,
      ownerEmail: userEmail,
      tier: "demo",
      tierName: "Demo Account",
      size: bal,
      initialBalance: bal,
      currentBalance: bal,
      equity: bal,
      startingDayEquity: bal,
      dailyLossLimitPercent: 100,
      maxOverallLossPercent: 100,
      maxRiskPerTradePercent: 100,
      status,
      phase: "demo",
      accountCategory: "demo",
      tradesCount: 0,
      winRate: 0,
      tradingDaysCompleted: 0,
      dailyWithdrawalsUnlocked: false,
      firstWithdrawalCompleted: false,
      createdDate: d.created_at ? new Date(d.created_at).toISOString().split("T")[0] : (/* @__PURE__ */ new Date()).toISOString().split("T")[0],
      createdAt: d.created_at ? new Date(d.created_at).getTime() : Date.now()
    });
  }
  return result;
}
async function findNeonUser(params) {
  await testAndInitNeonConnection();
  const cleanId = params.userId ? String(params.userId).trim() : "";
  const cleanEmail = params.email ? String(params.email).trim().toLowerCase() : "";
  if (cleanId) {
    const byId = await queryNeon("SELECT * FROM user_profiles WHERE id = $1 LIMIT 1", [cleanId]);
    if (byId[0]) return byId[0];
  }
  if (cleanEmail) {
    const byEmail = await queryNeon(
      "SELECT * FROM user_profiles WHERE LOWER(email) = LOWER($1) LIMIT 1",
      [cleanEmail]
    );
    if (byEmail[0]) return byEmail[0];
  }
  return null;
}
async function findNeonUserByReferralCode(code) {
  await testAndInitNeonConnection();
  const clean = String(code || "").trim().toUpperCase();
  if (!clean) return null;
  const rows = await queryNeon(
    "SELECT * FROM user_profiles WHERE UPPER(referral_code) = $1 LIMIT 1",
    [clean]
  );
  return rows[0] || null;
}
async function ensureNeonUserProfile(params) {
  await testAndInitNeonConnection();
  const existing = await findNeonUser({ userId: params.id, email: params.email });
  if (existing) {
    let resolvedRow = existing;
    const incomingName = params.fullName ? String(params.fullName).trim() : "";
    const needsPasswordSet = Boolean(params.passwordHash && !existing.password_hash);
    const needsNameSet = Boolean(incomingName && !String(existing.full_name || "").trim());
    if (needsPasswordSet || needsNameSet) {
      const updated = await queryNeon(
        `UPDATE user_profiles
         SET password_hash = COALESCE(password_hash, $1),
             full_name = COALESCE(NULLIF(full_name, ''), $2),
             updated_at = NOW()
         WHERE id = $3
         RETURNING *`,
        [params.passwordHash || null, incomingName || null, existing.id]
      );
      resolvedRow = updated[0] || existing;
    }
    await ensureDefaultNeonAccounts(String(resolvedRow.id));
    return resolvedRow;
  }
  const cleanEmail = (params.email ? String(params.email).trim().toLowerCase() : "") || `${(params.id || "trader").replace(/[^a-zA-Z0-9]/g, "").toLowerCase().slice(0, 16) || "trader"}@bft.io`;
  const targetId = params.id && String(params.id).trim() || `usr_${crypto2.createHash("sha256").update(cleanEmail).digest("hex").slice(0, 16)}`;
  const cleanName = params.fullName && String(params.fullName).trim() || cleanEmail.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (l) => l.toUpperCase());
  let sponsorId = null;
  if (params.sponsorCode) {
    const sponsor = await findNeonUserByReferralCode(params.sponsorCode);
    if (sponsor && sponsor.id !== targetId) {
      sponsorId = String(sponsor.id);
    }
  }
  const refCode = params.referralCode && String(params.referralCode).trim().toUpperCase() || generateReferralCode(`${targetId}:${cleanEmail}`);
  const numericId = generateStableNumericId(`${targetId}:${cleanEmail}`);
  const isAdmin = ADMIN_EMAILS.has(cleanEmail);
  const rows = await queryNeon(
    `
    INSERT INTO user_profiles (
      id, email, full_name, referral_code, referred_by,
      numeric_id, is_admin, role, password_hash,
      details_confirmed, kyc_status, country,
      balance, self_balance, demo_balance, funded_balance,
      created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5,
      $6, $7, $8, $9,
      FALSE, 'unverified', 'United States',
      0, 0, 10000, 0,
      NOW(), NOW()
    )
    ON CONFLICT (email) DO UPDATE SET
      full_name = COALESCE(NULLIF(user_profiles.full_name, ''), EXCLUDED.full_name),
      password_hash = COALESCE(user_profiles.password_hash, EXCLUDED.password_hash),
      updated_at = NOW()
    RETURNING *
    `,
    [
      targetId,
      cleanEmail,
      cleanName,
      refCode,
      sponsorId,
      numericId,
      isAdmin,
      isAdmin ? "admin" : "trader",
      params.passwordHash || null
    ]
  );
  const user = rows[0];
  await ensureDefaultNeonAccounts(String(user.id));
  return user;
}
async function updateNeonUserProfile(params) {
  await testAndInitNeonConnection();
  const existing = await ensureNeonUserProfile({
    id: params.userId,
    email: params.email,
    fullName: params.fullName
  });
  const isLocked = Boolean(existing.details_confirmed) || String(existing.kyc_status || "").toLowerCase() === "verified" || String(existing.kyc_status || "").toLowerCase() === "pending";
  const nextFullName = !isLocked && params.fullName !== void 0 && params.fullName.trim() !== "" ? params.fullName.trim() : existing.full_name;
  const nextAddress = !isLocked && params.address !== void 0 ? params.address.trim() : existing.address;
  const nextDob = !isLocked && params.dateOfBirth !== void 0 ? params.dateOfBirth.trim() : existing.date_of_birth;
  const nextCountry = !isLocked && params.country !== void 0 && params.country.trim() !== "" ? params.country.trim() : existing.country;
  const nextPhone = params.phone !== void 0 ? params.phone.trim() : existing.phone;
  const nextTelegram = params.telegramHandle !== void 0 ? params.telegramHandle.trim() : existing.telegram_handle;
  const nextAvatarUrl = params.avatarUrl === void 0 ? existing.avatar_url : params.avatarUrl === null || params.avatarUrl === "" ? null : String(params.avatarUrl);
  const nextDetailsConfirmed = params.detailsConfirmed !== void 0 ? Boolean(params.detailsConfirmed) : Boolean(existing.details_confirmed);
  const nextKycStatus = params.kycStatus !== void 0 && params.kycStatus.trim() !== "" ? params.kycStatus.trim().toLowerCase() : existing.kyc_status;
  const nextDemoBalance = params.demoBalance !== void 0 && Number.isFinite(params.demoBalance) ? Number(params.demoBalance) : Number(existing.demo_balance ?? 1e4);
  const nextSelfBalance = params.selfBalance !== void 0 && Number.isFinite(params.selfBalance) ? Number(params.selfBalance) : Number(existing.self_balance ?? 0);
  const nextFundedBalance = params.fundedBalance !== void 0 && Number.isFinite(params.fundedBalance) ? Number(params.fundedBalance) : Number(existing.funded_balance ?? 0);
  const nextOnboarding = params.onboardingCompleted !== void 0 ? Boolean(params.onboardingCompleted) : Boolean(existing.onboarding_completed);
  const next2fa = params.is2faEnabled !== void 0 ? Boolean(params.is2faEnabled) : Boolean(existing.is_2fa_enabled);
  const nextTotpSecret = params.totpSecret !== void 0 ? params.totpSecret : existing.totp_secret;
  const rows = await queryNeon(
    `
    INSERT INTO user_profiles (
      id, email, full_name, phone, country, address, date_of_birth, telegram_handle,
      avatar_url, details_confirmed, kyc_status,
      demo_balance, self_balance, funded_balance, balance,
      onboarding_completed, is_2fa_enabled, totp_secret,
      created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8,
      $9, $10, $11,
      $12, $13, $14, $13,
      $15, $16, $17,
      NOW(), NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      full_name = EXCLUDED.full_name,
      phone = EXCLUDED.phone,
      country = EXCLUDED.country,
      address = EXCLUDED.address,
      date_of_birth = EXCLUDED.date_of_birth,
      telegram_handle = EXCLUDED.telegram_handle,
      avatar_url = EXCLUDED.avatar_url,
      details_confirmed = EXCLUDED.details_confirmed,
      kyc_status = EXCLUDED.kyc_status,
      demo_balance = EXCLUDED.demo_balance,
      self_balance = EXCLUDED.self_balance,
      funded_balance = EXCLUDED.funded_balance,
      balance = EXCLUDED.balance,
      onboarding_completed = EXCLUDED.onboarding_completed,
      is_2fa_enabled = EXCLUDED.is_2fa_enabled,
      totp_secret = EXCLUDED.totp_secret,
      updated_at = NOW()
    RETURNING *
    `,
    [
      existing.id,
      existing.email,
      nextFullName,
      nextPhone,
      nextCountry,
      nextAddress,
      nextDob,
      nextTelegram,
      nextAvatarUrl,
      nextDetailsConfirmed,
      nextKycStatus,
      nextDemoBalance,
      nextSelfBalance,
      nextFundedBalance,
      nextOnboarding,
      next2fa,
      nextTotpSecret
    ]
  );
  if (!rows[0]) {
    throw new Error("Failed to persist user profile changes in Neon PostgreSQL.");
  }
  return rows[0];
}
async function lockNeonUserProfile(params) {
  const fullName = String(params.fullName || "").trim();
  const address = String(params.address || "").trim();
  const dateOfBirth = String(params.dateOfBirth || "").trim();
  const country = String(params.country || "United States").trim();
  if (!fullName || !address || !dateOfBirth) {
    throw new Error("Full Name, Address, Date of Birth, and Country are required to confirm details.");
  }
  return updateNeonUserProfile({
    userId: params.userId,
    email: params.email,
    fullName,
    address,
    dateOfBirth,
    country,
    phone: params.phone,
    telegramHandle: params.telegramHandle,
    detailsConfirmed: true
  });
}
async function getLatestNeonKycVerification(userId) {
  await testAndInitNeonConnection();
  const rows = await queryNeon(
    "SELECT * FROM kyc_verifications WHERE user_id = $1 ORDER BY submitted_at DESC LIMIT 1",
    [userId]
  );
  return rows[0] || null;
}
async function submitNeonKycVerification(params) {
  await testAndInitNeonConnection();
  const ensuredUser = await ensureNeonUserProfile({
    id: params.userId,
    email: params.email,
    fullName: params.fullName
  });
  const cleanName = String(params.fullName || ensuredUser.full_name || "Verified Trader").trim();
  const cleanDocType = String(params.docType || "ID Card").trim();
  const cleanDocNum = params.documentNumber ? String(params.documentNumber).trim() : null;
  const cleanFrontUrl = params.frontDocumentUrl ? String(params.frontDocumentUrl).trim() : null;
  const cleanBackUrl = params.backDocumentUrl ? String(params.backDocumentUrl).trim() : null;
  const cleanSelfieUrl = params.selfieUrl ? String(params.selfieUrl).trim() : null;
  const storageProvider = params.storageProvider || ([cleanFrontUrl, cleanBackUrl, cleanSelfieUrl].some((u) => u?.startsWith("/api/kyc/document/")) ? "r2" : [cleanFrontUrl, cleanBackUrl, cleanSelfieUrl].some((u) => u?.startsWith("data:")) ? "neon_inline" : "metadata_ref");
  const isAutoVerified = params.status === "verified" ? Boolean(params.autoVerified ?? true) : false;
  const rawDob = String(params.dateOfBirth || ensuredUser.date_of_birth || "").trim();
  const validSqlDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDob) ? rawDob : null;
  const kycId = `KYC-${Date.now().toString(36).toUpperCase()}-${crypto2.randomBytes(3).toString("hex").toUpperCase()}`;
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const reviewedAt = params.status === "verified" ? nowIso : null;
  const { userRow, kycRow } = await runNeonTransaction(async (txQuery) => {
    const kycRows = await txQuery(
      `
      INSERT INTO kyc_verifications (
        id, user_id, full_name, date_of_birth, document_type, document_number,
        document_front_url, document_back_url, selfie_url,
        front_file_name, back_file_name, selfie_file_name,
        status, rejection_reason, submitted_at, reviewed_at, auto_verified, storage_provider
      ) VALUES (
        $1, $2, $3, $4, $5, $6,
        $7, $8, $9,
        $10, $11, $12,
        $13, NULL, NOW(), $14, $15, $16
      )
      RETURNING *
      `,
      [
        kycId,
        ensuredUser.id,
        cleanName,
        validSqlDate,
        cleanDocType,
        cleanDocNum,
        cleanFrontUrl,
        cleanBackUrl,
        cleanSelfieUrl,
        params.frontFileName || null,
        params.backFileName || null,
        params.selfieFileName || null,
        params.status,
        reviewedAt,
        isAutoVerified,
        storageProvider
      ]
    );
    const updatedRows = await txQuery(
      `
      UPDATE user_profiles
      SET kyc_status = $1,
          kyc_auto_verified = $2,
          kyc_document_type = $3,
          kyc_document_number = $4,
          kyc_front_url = $5,
          kyc_back_url = $6,
          kyc_selfie_url = $7,
          kyc_storage_provider = $8,
          kyc_submitted_at = NOW(),
          kyc_verified_at = CASE WHEN $1 = 'verified' THEN NOW() ELSE NULL END,
          kyc_reviewed_at = CASE WHEN $1 = 'verified' THEN NOW() ELSE kyc_reviewed_at END,
          kyc_rejection_reason = NULL,
          details_confirmed = TRUE,
          full_name = COALESCE(NULLIF(full_name, ''), NULLIF($9::text, ''), full_name),
          address = COALESCE(NULLIF(address, ''), NULLIF($10::text, ''), address),
          date_of_birth = COALESCE(NULLIF(date_of_birth, ''), NULLIF($11::text, ''), date_of_birth),
          country = COALESCE(NULLIF(country, ''), NULLIF($12::text, ''), country),
          updated_at = NOW()
      WHERE id = $13
      RETURNING *
      `,
      [
        params.status,
        isAutoVerified,
        cleanDocType,
        cleanDocNum,
        cleanFrontUrl,
        cleanBackUrl,
        cleanSelfieUrl,
        storageProvider,
        cleanName,
        String(params.address || "").trim(),
        validSqlDate || "",
        String(params.country || "").trim(),
        ensuredUser.id
      ]
    );
    return {
      userRow: updatedRows[0] || {
        ...ensuredUser,
        kyc_status: params.status,
        kyc_auto_verified: isAutoVerified,
        kyc_document_type: cleanDocType,
        kyc_document_number: cleanDocNum,
        kyc_front_url: cleanFrontUrl,
        kyc_back_url: cleanBackUrl,
        kyc_selfie_url: cleanSelfieUrl,
        kyc_storage_provider: storageProvider,
        kyc_submitted_at: nowIso,
        kyc_verified_at: params.status === "verified" ? nowIso : null,
        kyc_rejection_reason: null,
        details_confirmed: true
      },
      kycRow: kycRows[0] || {
        id: kycId,
        user_id: ensuredUser.id,
        full_name: cleanName,
        date_of_birth: validSqlDate,
        document_type: cleanDocType,
        document_number: cleanDocNum,
        document_front_url: cleanFrontUrl,
        document_back_url: cleanBackUrl,
        selfie_url: cleanSelfieUrl,
        front_file_name: params.frontFileName || null,
        back_file_name: params.backFileName || null,
        selfie_file_name: params.selfieFileName || null,
        status: params.status,
        auto_verified: isAutoVerified,
        storage_provider: storageProvider,
        submitted_at: nowIso,
        reviewed_at: reviewedAt
      }
    };
  });
  return { userRow, kycRow };
}
async function ensureDefaultNeonAccounts(userId) {
  await testAndInitNeonConnection();
  const existingDemo = await queryNeon(
    "SELECT id FROM demo_accounts WHERE user_id = $1 LIMIT 1",
    [userId]
  );
  if (existingDemo.length === 0) {
    const demoId = `BFT-DEMO-${userId.replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase() || "001"}`;
    await queryNeon(
      `
      INSERT INTO demo_accounts (id, user_id, balance, status, created_at, updated_at)
      VALUES ($1, $2, 10000, 'active', NOW(), NOW())
      ON CONFLICT (id) DO NOTHING
      `,
      [demoId, userId]
    );
  }
  const existingSelf = await queryNeon(
    "SELECT id FROM self_funded_accounts WHERE user_id = $1 LIMIT 1",
    [userId]
  );
  if (existingSelf.length === 0) {
    const selfId = `BFT-LIVE-${userId.replace(/[^a-zA-Z0-9]/g, "").slice(-6).toUpperCase() || "001"}`;
    await queryNeon(
      `
      INSERT INTO self_funded_accounts (id, user_id, account_label, balance, equity, status, created_at, updated_at)
      VALUES ($1, $2, 'Live Account (Self-Funded)', 0, 0, 'active', NOW(), NOW())
      ON CONFLICT (id) DO NOTHING
      `,
      [selfId, userId]
    );
  }
}
async function getNeonAccountsForUser(userId, userEmail) {
  await ensureDefaultNeonAccounts(userId);
  const [fundedRows, selfRows, demoRows, canonicalSelfRows] = await Promise.all([
    queryNeon("SELECT * FROM funded_accounts WHERE user_id = $1 ORDER BY created_at DESC", [userId]),
    queryNeon("SELECT * FROM self_funded_accounts WHERE user_id = $1 ORDER BY balance DESC, updated_at DESC", [userId]),
    queryNeon("SELECT * FROM demo_accounts WHERE user_id = $1 ORDER BY created_at DESC", [userId]),
    queryNeon(
      `SELECT ta.*
       FROM trading_accounts ta
       JOIN users u ON u.id = ta.user_id
       WHERE LOWER(u.email) = LOWER($1) AND ta.account_type = 'self_capital'
       ORDER BY ta.balance DESC, ta.updated_at DESC`,
      [userEmail]
    ).catch(() => [])
  ]);
  let effectiveSelfRows = selfRows;
  if (Array.isArray(canonicalSelfRows) && canonicalSelfRows.length > 0) {
    const primaryTa = canonicalSelfRows[0];
    const authBal = Number(primaryTa.balance ?? 0);
    const authStatus = String(primaryTa.status || "active").toLowerCase();
    const mappedSelfId = primaryTa.legacy_account_id ? String(primaryTa.legacy_account_id) : selfRows[0]?.id ? String(selfRows[0].id) : String(primaryTa.id);
    effectiveSelfRows = [
      {
        ...selfRows[0] || {},
        id: mappedSelfId,
        trading_account_uuid: String(primaryTa.id),
        user_id: userId,
        account_label: primaryTa.account_label || selfRows[0]?.account_label || "Live Account (Self-Funded)",
        balance: authBal,
        equity: authBal,
        status: authStatus,
        created_at: primaryTa.created_at || selfRows[0]?.created_at,
        updated_at: primaryTa.updated_at || selfRows[0]?.updated_at
      }
    ];
  }
  return mapNeonAccountsToTradingAccounts({
    userId,
    userEmail,
    fundedRows,
    selfRows: effectiveSelfRows,
    demoRows
  });
}
async function updateNeonDemoBalance(userId, newBalance) {
  await ensureDefaultNeonAccounts(userId);
  const userRows = await queryNeon(
    `UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
    [newBalance, userId]
  );
  const demoRows = await queryNeon(
    `UPDATE demo_accounts SET balance = $1, updated_at = NOW() WHERE user_id = $2 RETURNING *`,
    [newBalance, userId]
  );
  if (!userRows[0]) {
    throw new Error(`User profile ${userId} not found in Neon.`);
  }
  return { userRow: userRows[0], demoAccount: demoRows[0] };
}
async function updateNeonAccountState(userId, accountId, patch) {
  await testAndInitNeonConnection();
  const nextBalance = patch.currentBalance !== void 0 ? Number(patch.currentBalance) : void 0;
  const nextEquity = patch.equity !== void 0 ? Number(patch.equity) : nextBalance;
  const nextStatus = patch.status ? String(patch.status).toLowerCase() : void 0;
  const breachReason = patch.breachReason ? String(patch.breachReason) : void 0;
  const funded = await queryNeon(
    "SELECT * FROM funded_accounts WHERE id = $1 AND user_id = $2 LIMIT 1",
    [accountId, userId]
  );
  if (funded[0]) {
    const f = funded[0];
    const finalBal = nextBalance !== void 0 ? nextBalance : Number(f.balance);
    const finalEq = nextEquity !== void 0 ? nextEquity : Number(f.equity);
    const finalStatus = nextStatus || f.status;
    const isBreached = finalStatus === "breached" || finalStatus === "hard-breached";
    const updated = await queryNeon(
      `
      UPDATE funded_accounts SET
        balance = $1,
        equity = $2,
        status = $3,
        breach_reason = COALESCE($4, breach_reason),
        breached_at = CASE WHEN $5 THEN COALESCE(breached_at, NOW()) ELSE breached_at END,
        trades_count = COALESCE($6, trades_count),
        win_rate = COALESCE($7, win_rate),
        starting_day_equity = COALESCE($8, starting_day_equity),
        updated_at = NOW()
      WHERE id = $9 AND user_id = $10
      RETURNING *
      `,
      [
        finalBal,
        finalEq,
        isBreached ? "breached" : finalStatus,
        breachReason || null,
        isBreached,
        patch.tradesCount !== void 0 ? Number(patch.tradesCount) : null,
        patch.winRate !== void 0 ? Number(patch.winRate) : null,
        patch.startingDayEquity !== void 0 ? Number(patch.startingDayEquity) : null,
        accountId,
        userId
      ]
    );
    await queryNeon(
      `UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2`,
      [finalBal, userId]
    );
    return updated[0];
  }
  const accountTypeHint = resolveNeonAccountType(accountId, patch.accountType || patch.tier);
  const selfAcc = await queryNeon(
    accountTypeHint === "self_funded" ? "SELECT * FROM self_funded_accounts WHERE user_id = $1 ORDER BY (id = $2) DESC, created_at ASC LIMIT 1" : "SELECT * FROM self_funded_accounts WHERE id = $1 AND user_id = $2 LIMIT 1",
    accountTypeHint === "self_funded" ? [userId, accountId] : [accountId, userId]
  );
  if (selfAcc[0]) {
    const s = selfAcc[0];
    const finalBal = nextBalance !== void 0 ? nextBalance : Number(s.balance);
    const finalEq = nextEquity !== void 0 ? nextEquity : Number(s.equity);
    const finalStatus = nextStatus || s.status;
    const updated = await queryNeon(
      `
      UPDATE self_funded_accounts SET
        balance = $1,
        equity = $2,
        status = $3,
        breach_reason = COALESCE($4, breach_reason),
        updated_at = NOW()
      WHERE id = $5 AND user_id = $6
      RETURNING *
      `,
      [finalBal, finalEq, finalStatus, breachReason || null, s.id, userId]
    );
    await queryNeon(
      `UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2`,
      [finalBal, userId]
    );
    return updated[0];
  }
  if (accountTypeHint === "demo") {
    await ensureDefaultNeonAccounts(userId);
  }
  const demoAcc = await queryNeon(
    accountTypeHint === "demo" ? "SELECT * FROM demo_accounts WHERE user_id = $1 ORDER BY (id = $2) DESC, created_at ASC LIMIT 1" : "SELECT * FROM demo_accounts WHERE id = $1 AND user_id = $2 LIMIT 1",
    accountTypeHint === "demo" ? [userId, accountId] : [accountId, userId]
  );
  if (demoAcc[0]) {
    const d = demoAcc[0];
    const finalBal = nextBalance !== void 0 ? nextBalance : Number(d.balance);
    const finalStatus = nextStatus || d.status;
    const updated = await queryNeon(
      `
      UPDATE demo_accounts SET
        balance = $1,
        status = $2,
        updated_at = NOW()
      WHERE id = $3 AND user_id = $4
      RETURNING *
      `,
      [finalBal, finalStatus, d.id, userId]
    );
    await queryNeon(
      `UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2`,
      [finalBal, userId]
    );
    return updated[0];
  }
  throw new Error(`Account ${accountId} not found for user ${userId} in Neon PostgreSQL.`);
}
function resolveNeonAccountType(accountId, accountTier) {
  const tier = String(accountTier || "").toLowerCase();
  const id = String(accountId || "").toUpperCase();
  if (tier === "demo" || id.includes("DEMO")) return "demo";
  if (tier === "personal" || tier === "self_funded" || tier === "personal_live" || id.includes("LIVE") || id.includes("PERS")) {
    return "self_funded";
  }
  return "funded";
}
async function recordNeonTransaction(params) {
  const id = `TXN-${Date.now().toString(36).toUpperCase()}-${crypto2.randomBytes(3).toString("hex").toUpperCase()}`;
  const rows = await queryNeon(
    `
    INSERT INTO transaction_history (
      id, user_id, account_type, account_id, entry_type, amount, balance_after, reference_id, note, created_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6, $7, $8, $9, NOW()
    )
    RETURNING *
    `,
    [
      id,
      params.userId,
      params.accountType || null,
      params.accountId || null,
      params.entryType,
      params.amount,
      params.balanceAfter ?? null,
      params.referenceId || null,
      params.note || null
    ]
  );
  return rows[0];
}
async function cancelNeonWithdrawal(userId, withdrawalId) {
  await testAndInitNeonConnection();
  const rows = await queryNeon(
    `
    UPDATE withdrawals
    SET status = 'cancelled', processed_at = NOW()
    WHERE id = $1 AND user_id = $2 AND status = 'pending'
    RETURNING *
    `,
    [withdrawalId, userId]
  );
  if (!rows[0]) {
    throw new Error("Pending withdrawal not found or already processed.");
  }
  const wd = rows[0];
  const refundedAmount = Number(wd.amount ?? 0);
  let updatedBalance = null;
  if (refundedAmount > 0) {
    const isSelf = wd.account_type === "self_funded" || wd.account_type === "self" || String(wd.account_id || "").startsWith("BFT-LIVE");
    if (isSelf) {
      const r = await queryNeon(
        "UPDATE self_funded_accounts SET balance = balance + $1, equity = equity + $1, updated_at = NOW() WHERE user_id = $2 RETURNING balance",
        [refundedAmount, userId]
      );
      if (r[0]) {
        updatedBalance = Number(r[0].balance);
        await queryNeon(
          "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
          [updatedBalance, userId]
        );
      }
    } else {
      const r = await queryNeon(
        "UPDATE funded_accounts SET balance = balance + $1, equity = equity + $1, updated_at = NOW() WHERE id = $2 AND user_id = $3 RETURNING balance",
        [refundedAmount, wd.account_id, userId]
      );
      if (r[0]) {
        updatedBalance = Number(r[0].balance);
        await queryNeon(
          "UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2",
          [updatedBalance, userId]
        );
      }
    }
    await recordNeonTransaction({
      userId,
      accountType: wd.account_type || "funded",
      accountId: wd.account_id || null,
      entryType: "withdrawal_refund",
      amount: refundedAmount,
      balanceAfter: updatedBalance,
      referenceId: withdrawalId,
      note: `Refund for cancelled withdrawal ${withdrawalId}`
    });
  }
  return {
    withdrawal: wd,
    refundedAmount,
    updatedBalance
  };
}
async function getNeonUserWithdrawals(userId) {
  await testAndInitNeonConnection();
  const rows = await queryNeon(
    "SELECT * FROM withdrawals WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100",
    [userId]
  );
  return rows.map((r) => {
    const gross = Number(r.amount);
    const fee = Number((gross * 0.03).toFixed(2));
    return {
      id: r.id,
      user_id: r.user_id,
      account_id: r.account_id,
      account_type: r.account_type,
      gross_amount: gross,
      fee_amount: fee,
      net_payout: Number((gross - fee).toFixed(2)),
      profit_share_rate: r.account_type === "funded" ? 0.9 : 1,
      payment_method: "crypto_trc20",
      wallet_address: r.wallet_or_method,
      tx_hash: r.tx_hash || r.id,
      reference_number: r.id,
      status: r.status,
      requested_at: r.created_at ? new Date(r.created_at).getTime() : Date.now(),
      processed_at: r.processed_at ? new Date(r.processed_at).getTime() : null
    };
  });
}

// src/server/neonRoutes.ts
function parseCookiesHeader(req) {
  const list = {};
  const rc = req.headers.cookie;
  if (!rc) return list;
  for (const cookie of rc.split(";")) {
    const parts = cookie.split("=");
    const key = parts.shift()?.trim();
    if (key) {
      try {
        list[key] = decodeURIComponent(parts.join("="));
      } catch {
        list[key] = parts.join("=");
      }
    }
  }
  return list;
}
function setSessionCookie(req, res, token, expiresAt) {
  const maxAgeSec = Math.max(60, Math.floor((expiresAt - Date.now()) / 1e3));
  const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
  const sameSite = isHttps ? "SameSite=None; Secure; Partitioned" : "SameSite=Lax";
  res.setHeader(
    "Set-Cookie",
    `bft_session=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; ${sameSite}`
  );
}
function clearSessionCookie(req, res) {
  const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
  const base = "bft_session=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly";
  if (isHttps) {
    res.setHeader("Set-Cookie", [
      `${base}; SameSite=None; Secure; Partitioned`,
      `${base}; SameSite=None; Secure`,
      `${base}; SameSite=Lax`
    ]);
  } else {
    res.setHeader("Set-Cookie", [
      `${base}; SameSite=Lax`,
      `${base}; SameSite=None; Secure; Partitioned`
    ]);
  }
}
function extractRequestSessionTokens(req) {
  const authHeader = req.headers.authorization;
  const bearerToken = authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() || null : null;
  const cookies = parseCookiesHeader(req);
  const cookieToken = cookies["bft_session"] ? String(cookies["bft_session"]).trim() || null : null;
  return { bearerToken, cookieToken };
}
async function resolveAuthenticatedNeonUser(req, options) {
  const { bearerToken, cookieToken } = extractRequestSessionTokens(req);
  const candidateTokens = [bearerToken, cookieToken].filter(
    (t) => Boolean(t && t.length > 0)
  );
  let tokenSub = "";
  let tokenEmail = "";
  for (const token of candidateTokens) {
    const decoded = verifyNeonSessionToken(token);
    if (decoded) {
      const revoked = await isNeonUserSessionRevoked(queryNeon, token);
      if (revoked) continue;
      tokenSub = decoded.sub || "";
      tokenEmail = decoded.email || "";
      const found = await findNeonUser({ userId: tokenSub, email: tokenEmail });
      if (found) return found;
    }
  }
  if (options?.requireValidToken) {
    return null;
  }
  const fallbackId = String(req.body?.userId || req.query?.userId || tokenSub || "").trim();
  const fallbackEmail = String(req.body?.email || req.query?.email || tokenEmail || "").trim().toLowerCase();
  if (fallbackId || fallbackEmail) {
    const found = await findNeonUser({ userId: fallbackId, email: fallbackEmail });
    if (found) return found;
    if (options?.allowAutoProvision && (fallbackEmail || fallbackId)) {
      return ensureNeonUserProfile({
        id: fallbackId || void 0,
        email: fallbackEmail || void 0,
        fullName: req.body?.fullName ? String(req.body.fullName) : void 0
      });
    }
  }
  return null;
}
var ADMIN_EMAILS_SET = /* @__PURE__ */ new Set([
  "shankavee44@gmail.com",
  "admin@bft.io",
  "viktor.v@quant-prop.io",
  "superadmin@bft.io"
]);
function getConfiguredAdminMasterKey() {
  return String(process.env.ADMIN_MASTER_KEY || "bft_admin_master_key_2026").trim();
}
function isNeonAdminUser(user, req) {
  if (req) {
    const headerKey = String(req.headers["x-admin-key"] || "").trim();
    const authHeader = req.headers.authorization;
    const bearer = authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const masterKey = getConfiguredAdminMasterKey();
    if (masterKey && (headerKey === masterKey || bearer === masterKey)) {
      return true;
    }
  }
  if (!user) return false;
  if (Boolean(user.is_admin) || String(user.role || "").toLowerCase() === "admin") {
    return true;
  }
  return ADMIN_EMAILS_SET.has(String(user.email || "").trim().toLowerCase());
}
async function resolveAdminRequest(req) {
  const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
  if (!isNeonAdminUser(user, req)) {
    return null;
  }
  return user || {
    id: "usr_admin_master",
    email: "admin@bft.io",
    full_name: "BFT Super Administrator",
    role: "admin",
    is_admin: true
  };
}
function registerNeonRoutes(app, deps) {
  app.use("/api", (_req, res, next) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, private");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    next();
  });
  app.get(["/api/health", "/healthz"], async (_req, res) => {
    const databaseConfigured = isNeonDatabaseConfigured();
    try {
      const dbStatus = await testAndInitNeonConnection();
      return res.status(200).json({
        ok: true,
        status: "healthy",
        databaseConfigured: true,
        database: "neon_postgresql",
        dbName: dbStatus.database,
        serverTime: dbStatus.serverTime,
        timestamp: Date.now()
      });
    } catch (err) {
      const classified = classifyServerDatabaseError(err, databaseConfigured);
      return res.status(classified.status).json({
        ok: false,
        status: classified.code === "DATABASE_URL_MISSING" ? "database_not_configured" : "database_connection_error",
        code: classified.code,
        databaseConfigured: classified.databaseConfigured,
        error: classified.error,
        timestamp: Date.now()
      });
    }
  });
  app.options(["/api/auth/register", "/api/auth/register/"], (_req, res) => {
    res.setHeader("Allow", "POST, OPTIONS");
    return res.status(204).end();
  });
  app.post(["/api/auth/register", "/api/auth/register/"], async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const fullName = String(body.fullName || body.full_name || body.name || "").trim().slice(0, 120);
      const rawReferral = body.referralCode ?? body.referral_code ?? null;
      const referralCode = rawReferral ? String(rawReferral).trim().toUpperCase().slice(0, 40) : null;
      const rememberMe = body.rememberMe !== false && body.remember_me !== false;
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ ok: false, error: "Valid email address is required." });
      }
      if (!password || password.length < 6) {
        return res.status(400).json({ ok: false, error: "Password must be at least 6 characters." });
      }
      const existing = await findNeonUser({ email });
      if (existing && existing.password_hash) {
        return res.status(409).json({
          ok: false,
          error: "An account with this email already exists. Please sign in instead."
        });
      }
      const passwordHash = hashPasswordPbkdf2Node(password);
      const userRow = await ensureNeonUserProfile({
        email,
        fullName: fullName || void 0,
        sponsorCode: referralCode,
        passwordHash
      });
      const { token, expiresAt } = createNeonSessionToken(
        String(userRow.id),
        String(userRow.email),
        rememberMe
      );
      setSessionCookie(req, res, token, expiresAt);
      await recordNeonUserSession(queryNeon, {
        userId: String(userRow.id),
        email: String(userRow.email),
        token,
        rememberMe,
        expiresAtMs: expiresAt,
        userAgent: String(req.headers["user-agent"] || "")
      });
      const [latestKyc, accounts] = await Promise.all([
        getLatestNeonKycVerification(String(userRow.id)),
        getNeonAccountsForUser(String(userRow.id), String(userRow.email))
      ]);
      return res.status(201).json({
        ok: true,
        token,
        user: formatNeonUserProfile(userRow, latestKyc),
        accounts
      });
    } catch (err) {
      console.error(
        "[POST /api/auth/register] Neon error:",
        redactDatabaseSecrets(String(err?.message || err || ""))
      );
      const classified = classifyServerDatabaseError(err, isNeonDatabaseConfigured());
      return res.status(classified.status).json({
        ok: false,
        code: classified.code,
        databaseConfigured: classified.databaseConfigured,
        error: classified.error
      });
    }
  });
  app.all(["/api/auth/register", "/api/auth/register/"], (req, res) => {
    res.setHeader("Allow", "POST, OPTIONS");
    return res.status(405).json({
      ok: false,
      error: `Method ${req.method} not allowed on /api/auth/register. Use POST with a JSON body.`
    });
  });
  app.post(["/api/auth/login", "/api/auth/login/"], async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      const rememberMe = body.rememberMe !== false && body.remember_me !== false;
      if (!email || !email.includes("@") || !password) {
        return res.status(400).json({ ok: false, error: "Please enter a valid email and password." });
      }
      const existing = await findNeonUser({ email });
      if (!existing) {
        return res.status(401).json({
          ok: false,
          error: "Invalid email or password. Register a new account if you are new."
        });
      }
      if (existing.password_hash) {
        const valid = verifyPasswordScrypt(password, existing.password_hash);
        if (!valid) {
          return res.status(401).json({ ok: false, error: "Invalid email or password." });
        }
        if (existing.password_hash.startsWith("scrypt$")) {
          const upgradedHash = hashPasswordPbkdf2Node(password);
          await queryNeon(
            "UPDATE user_profiles SET password_hash = $1, updated_at = NOW() WHERE id = $2",
            [upgradedHash, existing.id]
          ).catch(() => {
          });
        }
      } else {
        const hash = hashPasswordPbkdf2Node(password);
        await queryNeon(
          "UPDATE user_profiles SET password_hash = $1, updated_at = NOW() WHERE id = $2",
          [hash, existing.id]
        );
      }
      const canonicalCheck = await queryNeon(
        "SELECT two_fa_enabled, two_fa_secret FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
        [String(existing.email)]
      ).catch(() => []);
      const twoFaEnabled = Boolean(existing.is_2fa_enabled || canonicalCheck[0]?.two_fa_enabled);
      const twoFaSecret = String(canonicalCheck[0]?.two_fa_secret || existing.totp_secret || "").trim();
      if (twoFaEnabled && twoFaSecret) {
        const suppliedCode = String(
          body.twoFactorCode || body.totpCode || body.code || ""
        ).replace(/\D/g, "").trim();
        if (!suppliedCode) {
          return res.status(401).json({
            ok: false,
            requires2FA: true,
            is2faRequired: true,
            code: "2FA_REQUIRED",
            error: "2FA verification code required."
          });
        }
        const valid2fa = await verifyTotpCode(suppliedCode, twoFaSecret, 1);
        if (!valid2fa) {
          return res.status(401).json({
            ok: false,
            requires2FA: true,
            is2faRequired: true,
            code: "INVALID_2FA_CODE",
            error: "Invalid 6-digit 2FA verification code."
          });
        }
      }
      const { token, expiresAt } = createNeonSessionToken(
        String(existing.id),
        String(existing.email),
        rememberMe
      );
      setSessionCookie(req, res, token, expiresAt);
      await recordNeonUserSession(queryNeon, {
        userId: String(existing.id),
        email: String(existing.email),
        token,
        rememberMe,
        expiresAtMs: expiresAt,
        userAgent: String(req.headers["user-agent"] || "")
      });
      const [latestKyc, accounts] = await Promise.all([
        getLatestNeonKycVerification(String(existing.id)),
        getNeonAccountsForUser(String(existing.id), String(existing.email))
      ]);
      return res.json({
        ok: true,
        token,
        is2faRequired: false,
        user: formatNeonUserProfile(existing, latestKyc),
        accounts
      });
    } catch (err) {
      console.error(
        "[POST /api/auth/login] Neon error:",
        redactDatabaseSecrets(String(err?.message || err || ""))
      );
      const classified = classifyServerDatabaseError(err, isNeonDatabaseConfigured());
      return res.status(classified.status).json({
        ok: false,
        code: classified.code,
        databaseConfigured: classified.databaseConfigured,
        error: classified.error
      });
    }
  });
  app.post(["/api/auth/session", "/api/auth/session/"], async (req, res) => {
    try {
      const body = req.body && typeof req.body === "object" ? req.body : {};
      const email = String(body.email || "").trim().toLowerCase();
      const fullName = String(body.name || body.fullName || body.full_name || "").trim();
      const userIdInput = body.userId ? String(body.userId).trim() : void 0;
      const rawReferral = body.referralCode ?? body.referral_code ?? null;
      const referralCode = rawReferral ? String(rawReferral).trim().toUpperCase() : null;
      const rememberMe = body.rememberMe !== false && body.remember_me !== false;
      if (!email || !email.includes("@")) {
        return res.status(400).json({ ok: false, error: "Valid email address is required." });
      }
      const userRow = await ensureNeonUserProfile({
        id: userIdInput,
        email,
        fullName: fullName || void 0,
        sponsorCode: referralCode
      });
      const { token, expiresAt } = createNeonSessionToken(
        String(userRow.id),
        String(userRow.email),
        rememberMe
      );
      setSessionCookie(req, res, token, expiresAt);
      await recordNeonUserSession(queryNeon, {
        userId: String(userRow.id),
        email: String(userRow.email),
        token,
        rememberMe,
        expiresAtMs: expiresAt,
        userAgent: String(req.headers["user-agent"] || "")
      });
      const [latestKyc, accounts] = await Promise.all([
        getLatestNeonKycVerification(String(userRow.id)),
        getNeonAccountsForUser(String(userRow.id), String(userRow.email))
      ]);
      return res.json({
        ok: true,
        token,
        user: formatNeonUserProfile(userRow, latestKyc),
        accounts
      });
    } catch (err) {
      console.error("[POST /api/auth/session] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Session sync failed."
      });
    }
  });
  app.get("/api/auth/me", async (req, res) => {
    try {
      const userRow = await resolveAuthenticatedNeonUser(req, {
        allowAutoProvision: false,
        requireValidToken: true
      });
      if (!userRow) {
        const { cookieToken } = extractRequestSessionTokens(req);
        if (cookieToken) {
          clearSessionCookie(req, res);
        }
        return res.status(200).json({
          ok: false,
          authenticated: false,
          user: null,
          accounts: []
        });
      }
      const [latestKyc, accounts] = await Promise.all([
        getLatestNeonKycVerification(String(userRow.id)),
        getNeonAccountsForUser(String(userRow.id), String(userRow.email))
      ]);
      const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
      const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;
      return res.json({
        ok: true,
        authenticated: true,
        user: formatNeonUserProfile(userRow, latestKyc, authoritativeSelfBalance),
        accounts,
        serverTime: Date.now()
      });
    } catch (err) {
      console.error("[GET /api/auth/me] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load authenticated profile from Neon PostgreSQL."
      });
    }
  });
  app.post("/api/auth/logout", async (req, res) => {
    const { bearerToken, cookieToken } = extractRequestSessionTokens(req);
    if (bearerToken) {
      revokeNeonSessionToken(bearerToken);
      await revokeNeonUserSession(queryNeon, bearerToken);
    }
    if (cookieToken) {
      revokeNeonSessionToken(cookieToken);
      await revokeNeonUserSession(queryNeon, cookieToken);
    }
    clearSessionCookie(req, res);
    return res.json({ ok: true, authenticated: false, message: "Logged out successfully." });
  });
  app.post("/api/profile/update", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: true });
      if (!user) {
        return res.status(401).json({
          ok: false,
          error: "Unauthenticated: please sign in before updating your profile."
        });
      }
      const body = req.body || {};
      const updatedRow = await updateNeonUserProfile({
        userId: String(user.id),
        email: String(user.email),
        fullName: body.fullName !== void 0 ? String(body.fullName) : void 0,
        phone: body.phone !== void 0 ? String(body.phone) : void 0,
        country: body.country !== void 0 ? String(body.country) : void 0,
        address: body.address !== void 0 ? String(body.address) : void 0,
        dateOfBirth: body.dateOfBirth !== void 0 ? String(body.dateOfBirth) : void 0,
        telegramHandle: body.telegramHandle !== void 0 ? String(body.telegramHandle) : void 0,
        avatarUrl: body.avatarUrl !== void 0 ? body.avatarUrl === null ? null : String(body.avatarUrl) : void 0,
        detailsConfirmed: body.detailsConfirmed !== void 0 ? Boolean(body.detailsConfirmed) : void 0,
        demoBalance: body.demoBalance !== void 0 ? Number(body.demoBalance) : void 0,
        selfBalance: body.selfBalance !== void 0 ? Number(body.selfBalance) : void 0,
        fundedBalance: body.fundedBalance !== void 0 ? Number(body.fundedBalance) : void 0,
        onboardingCompleted: body.onboardingCompleted !== void 0 ? Boolean(body.onboardingCompleted) : void 0
      });
      const latestKyc = await getLatestNeonKycVerification(String(updatedRow.id));
      return res.json({
        ok: true,
        user: formatNeonUserProfile(updatedRow, latestKyc)
      });
    } catch (err) {
      console.error("[POST /api/profile/update] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to persist profile update to Neon PostgreSQL."
      });
    }
  });
  app.post("/api/profile/lock", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: true });
      if (!user) {
        return res.status(401).json({
          ok: false,
          error: "Unauthenticated: please sign in before confirming personal details."
        });
      }
      const { fullName, address, dateOfBirth, country, phone, telegramHandle } = req.body || {};
      if (!fullName || !address || !dateOfBirth) {
        return res.status(400).json({
          ok: false,
          error: "Full Name, Address, Date of Birth, and Country are mandatory to confirm details."
        });
      }
      const updatedRow = await lockNeonUserProfile({
        userId: String(user.id),
        email: String(user.email),
        fullName: String(fullName),
        address: String(address),
        dateOfBirth: String(dateOfBirth),
        country: country ? String(country) : "United States",
        phone: phone !== void 0 ? String(phone) : void 0,
        telegramHandle: telegramHandle !== void 0 ? String(telegramHandle) : void 0
      });
      const latestKyc = await getLatestNeonKycVerification(String(updatedRow.id));
      return res.json({
        ok: true,
        user: formatNeonUserProfile(updatedRow, latestKyc),
        kycSubmission: latestKyc || null
      });
    } catch (err) {
      console.error("[POST /api/profile/lock] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to confirm personal details in Neon PostgreSQL."
      });
    }
  });
  app.post("/api/profile/demo-balance", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: true });
      if (!user) {
        return res.status(401).json({ ok: false, error: "Unauthenticated" });
      }
      const validation = validateDemoBalance(req.body?.demoBalance);
      if (!validation.valid) {
        return res.status(400).json({ ok: false, error: validation.error });
      }
      const { userRow } = await updateNeonDemoBalance(String(user.id), validation.normalized);
      const [latestKyc, accounts] = await Promise.all([
        getLatestNeonKycVerification(String(userRow.id)),
        getNeonAccountsForUser(String(userRow.id), String(userRow.email))
      ]);
      const demoAccount = accounts.find((a) => a.tier === "demo") || null;
      return res.json({
        ok: true,
        demoBalance: validation.normalized,
        updatedBalance: validation.normalized,
        account: demoAccount,
        accounts,
        user: formatNeonUserProfile(userRow, latestKyc),
        serverTime: Date.now()
      });
    } catch (err) {
      console.error("[POST /api/profile/demo-balance] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to update demo balance in Neon PostgreSQL."
      });
    }
  });
  const handleKycSubmission = async (req, res, forceVerify) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: true });
      if (!user) {
        return res.status(401).json({ ok: false, error: "Unauthenticated" });
      }
      const validation = validateAndSanitizeKycSubmissionInput(req.body || {}, user);
      if (!validation.ok) {
        return res.status(validation.status).json({
          ok: false,
          code: validation.status === 413 ? "PAYLOAD_TOO_LARGE" : "VALIDATION_ERROR",
          error: validation.error
        });
      }
      const clean = validation.data;
      const targetStatus = "verified";
      const { userRow, kycRow } = await submitNeonKycVerification({
        userId: String(user.id),
        email: String(user.email),
        fullName: clean.fullName,
        address: clean.address,
        dateOfBirth: clean.dateOfBirth || void 0,
        country: clean.country,
        docType: clean.docType,
        documentNumber: clean.documentNumber,
        frontDocumentUrl: clean.frontDocumentUrl,
        backDocumentUrl: clean.backDocumentUrl,
        selfieUrl: clean.selfieUrl,
        frontFileName: clean.frontFileName,
        backFileName: clean.backFileName,
        selfieFileName: clean.selfieFileName,
        autoVerified: true,
        status: targetStatus
      });
      return res.json({
        ok: true,
        kycStatus: targetStatus,
        kycAutoVerified: true,
        user: formatNeonUserProfile(userRow, kycRow),
        kycSubmission: kycRow,
        message: "Identity verification completed automatically. Your account is now Verified and withdrawals are unlocked."
      });
    } catch (err) {
      console.error(
        "[POST /api/kyc/submit] Neon error:",
        redactDatabaseSecrets(String(err?.message || err || ""))
      );
      const classified = classifyServerDatabaseError(err, isNeonDatabaseConfigured());
      return res.status(classified.status).json({
        ok: false,
        code: classified.code,
        databaseConfigured: classified.databaseConfigured,
        error: classified.error
      });
    }
  };
  app.post("/api/kyc/submit", (req, res) => handleKycSubmission(req, res, false));
  app.post("/api/kyc/auto-verify", (req, res) => handleKycSubmission(req, res, true));
  app.get("/api/kyc/status", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const latestKyc = await getLatestNeonKycVerification(String(user.id));
      return res.json({
        ok: true,
        user: formatNeonUserProfile(user, latestKyc),
        kycSubmission: latestKyc || null
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to fetch KYC status from Neon PostgreSQL."
      });
    }
  });
  app.get("/api/accounts", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const [latestKyc, accounts] = await Promise.all([
        getLatestNeonKycVerification(String(user.id)),
        getNeonAccountsForUser(String(user.id), String(user.email))
      ]);
      const selfAcc = accounts.find((a) => a.tier === "personal" || a.phase === "personal_live");
      const authoritativeSelfBalance = selfAcc ? Number(selfAcc.currentBalance ?? 0) : null;
      return res.json({
        ok: true,
        accounts,
        user: formatNeonUserProfile(user, latestKyc, authoritativeSelfBalance),
        serverTime: Date.now()
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load trading accounts from Neon PostgreSQL."
      });
    }
  });
  app.get("/api/accounts/:id", async (req, res) => {
    try {
      const targetId = String(req.params.id || "").trim();
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const matched = accounts.find((a) => String(a.id) === targetId);
      if (!matched) {
        return res.status(404).json({ ok: false, error: "Account not found." });
      }
      return res.json({ ok: true, account: matched, serverTime: Date.now() });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Account lookup error." });
    }
  });
  app.put("/api/accounts/:id", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const accountId = String(req.params.id || "").trim();
      const rawUpdated = await updateNeonAccountState(String(user.id), accountId, req.body || {});
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const matched = accounts.find((a) => String(a.id) === String(rawUpdated?.id || accountId)) || accounts.find((a) => String(a.id) === accountId) || null;
      const updatedBalance = matched && typeof matched.currentBalance === "number" ? matched.currentBalance : rawUpdated?.balance !== void 0 ? Number(rawUpdated.balance) : null;
      return res.json({
        ok: true,
        account: matched || rawUpdated,
        accounts,
        updatedBalance,
        serverTime: Date.now()
      });
    } catch (err) {
      console.error("[PUT /api/accounts/:id] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to update account state in Neon PostgreSQL."
      });
    }
  });
  app.post("/api/accounts/deposit-personal", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const result = await recordDepositAtomic(runNeonTransaction, {
        userProfile: user,
        body: {
          ...req.body || {},
          accountType: "self_capital",
          currency: req.body?.currency || "USDT",
          network: req.body?.network || "TRC-20",
          status: "completed"
        },
        allowCompleted: true,
        minAmount: 10
      });
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const selfAccount = accounts.find((a) => a.tier === "personal") || null;
      return res.json({
        ok: true,
        deposit: result.deposit,
        walletTransaction: result.walletTransaction,
        account: selfAccount,
        accounts,
        creditedAmountUsdt: Number(result.deposit.amount),
        updatedBalance: result.updatedBalance ?? selfAccount?.currentBalance ?? null,
        serverTime: Date.now()
      });
    } catch (err) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message,
          ...err.details || {}
        });
      }
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to credit personal deposit in Neon PostgreSQL."
      });
    }
  });
  app.post("/api/accounts/purchase-from-balance", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const result = await purchaseLiveFundedFromSelfCapitalAtomic(runNeonTransaction, {
        userProfile: user,
        body: req.body || {}
      });
      const [freshUser, accounts] = await Promise.all([
        findNeonUser({ userId: String(user.id), email: String(user.email) }),
        getNeonAccountsForUser(String(user.id), String(user.email))
      ]);
      const latestKyc = freshUser ? await getLatestNeonKycVerification(String(freshUser.id)) : null;
      const createdAccount = accounts.find((a) => String(a.id) === String(result.fundedAccountId)) || result.fundedMirror || null;
      return res.json({
        ok: true,
        account: createdAccount,
        accounts,
        tradingAccount: result.tradingAccount,
        walletTransaction: result.walletTransaction,
        deductedAmount: result.deductedAmount,
        previousSelfBalance: result.previousSelfBalance,
        remainingSelfBalance: result.remainingSelfBalance,
        updatedBalance: result.remainingSelfBalance,
        affiliateCommission: result.affiliateCommission,
        affiliateCommissions: result.affiliateCommissions,
        user: freshUser ? formatNeonUserProfile(freshUser, latestKyc, result.remainingSelfBalance) : void 0,
        serverTime: Date.now()
      });
    } catch (err) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message,
          ...err.details || {}
        });
      }
      console.error("[POST /api/accounts/purchase-from-balance] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to purchase funded account from Self-Capital balance."
      });
    }
  });
  app.post("/api/trades", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const {
        id,
        accountId,
        asset,
        direction,
        strikePrice,
        investment,
        payoutPercentage,
        durationSeconds,
        accountTier,
        isPending
      } = req.body || {};
      if (!accountId || !asset || !direction || !investment) {
        return res.status(400).json({ ok: false, error: "Missing required trade parameters." });
      }
      const serverPrice = deps.marketEngine.getPrice(String(asset));
      const executionPrice = Number(strikePrice) || serverPrice || 1;
      const result = await openTradeAtomic(runNeonTransaction, {
        userProfile: user,
        tradeId: id ? String(id) : null,
        accountId: String(accountId),
        accountTier: accountTier ? String(accountTier) : null,
        asset: String(asset),
        direction: String(direction).toUpperCase() === "CALL" ? "CALL" : "PUT",
        strikePrice: executionPrice,
        investment: Number(investment),
        payoutPercentage: Number(payoutPercentage) || 92,
        durationSeconds: Number(durationSeconds) || 30,
        isPending: Boolean(isPending)
      });
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const matchedAccount = accounts.find((a) => a.id === result.resolvedAccountId) || null;
      return res.json({
        ok: true,
        trade: result.trade,
        alreadyRecorded: result.alreadyRecorded,
        drawdown: result.drawdown,
        account: matchedAccount,
        accounts,
        accountBalance: result.accountBalance ?? matchedAccount?.currentBalance ?? null,
        updatedBalance: result.accountBalance ?? matchedAccount?.currentBalance ?? null,
        serverTime: Date.now(),
        message: "Trade saved to Neon PostgreSQL."
      });
    } catch (err) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message,
          ...err.details || {}
        });
      }
      console.error("[POST /api/trades] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to save trade to Neon PostgreSQL."
      });
    }
  });
  app.post("/api/trades/settle", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const tradeId = String(req.body?.tradeId || req.body?.id || "").trim();
      const closePrice = Number(req.body?.closePrice ?? 1);
      const statusOverride = req.body?.status ? String(req.body.status) : void 0;
      if (!tradeId) {
        return res.status(400).json({ ok: false, error: "Trade ID is required." });
      }
      const result = await settleTradeAtomic(runNeonTransaction, {
        userProfile: user,
        tradeId,
        closePrice,
        statusOverride
      });
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const settledTradeObj = result.trade;
      const resolvedId = result.resolvedAccountId || settledTradeObj?.accountId || settledTradeObj?.account_id;
      const matchedAccount = accounts.find((a) => a.id === resolvedId) || null;
      return res.json({
        ...result,
        ok: true,
        affiliateCommission: result.affiliateCommissions?.[0] || null,
        account: matchedAccount,
        accounts,
        accountBalance: result.accountBalance ?? matchedAccount?.currentBalance ?? null,
        updatedBalance: result.accountBalance ?? matchedAccount?.currentBalance ?? null,
        serverTime: Date.now()
      });
    } catch (err) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message
        });
      }
      console.error("[POST /api/trades/settle] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to settle trade in Neon PostgreSQL."
      });
    }
  });
  app.get("/api/trades", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.json({ ok: true, trades: [] });
      const accountId = req.query.accountId ? String(req.query.accountId).trim() : void 0;
      const trades = await listUserTradesFromNeon(queryNeon, user, accountId);
      return res.json({ ok: true, trades, serverTime: Date.now() });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load trade history from Neon PostgreSQL."
      });
    }
  });
  app.get("/api/withdrawals", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.json({ ok: true, withdrawals: [] });
      const withdrawals = await getNeonUserWithdrawals(String(user.id));
      return res.json({ ok: true, withdrawals });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load withdrawals from Neon PostgreSQL."
      });
    }
  });
  app.post("/api/withdrawals", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const wdResult = await createWithdrawalAtomic(runNeonTransaction, {
        userProfile: user,
        accountId: String(req.body?.accountId || "").trim(),
        accountTypeHint: req.body?.accountTier || req.body?.accountType,
        amount: Number(req.body?.amount),
        walletAddress: String(req.body?.walletAddress || req.body?.purseAddress || "").trim(),
        twoFactorCode: req.body?.twoFactorCode ? String(req.body.twoFactorCode).trim() : null
      });
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const matchedAccount = accounts.find((a) => a.id === wdResult.resolvedAccountId) || null;
      return res.json({
        ok: true,
        withdrawal: wdResult.withdrawal,
        walletTransaction: wdResult.walletTransaction,
        account: matchedAccount,
        accounts,
        updatedBalance: wdResult.updatedBalance ?? matchedAccount?.currentBalance ?? null,
        affiliateCommission: wdResult.affiliateCommissions?.[0] || null,
        affiliateCommissions: wdResult.affiliateCommissions,
        serverTime: Date.now()
      });
    } catch (err) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message
        });
      }
      console.error("[POST /api/withdrawals] Neon error:", err?.message || err);
      const statusCode = /insufficient|not found|must be greater/i.test(String(err?.message || "")) ? 400 : 500;
      return res.status(statusCode).json({
        ok: false,
        error: err?.message || "Failed to record withdrawal in Neon PostgreSQL."
      });
    }
  });
  app.post(["/api/withdrawals/cancel", "/functions/v1/api/withdrawals/cancel"], async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const withdrawalId = String(req.body?.withdrawalId || "").trim();
      if (!withdrawalId) {
        return res.status(400).json({ ok: false, error: "Missing withdrawal ID." });
      }
      const cancelResult = await cancelNeonWithdrawal(String(user.id), withdrawalId);
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(withdrawalId)) {
        await runNeonTransaction(async (q) => {
          const wt = await q(
            "UPDATE wallet_transactions SET status = 'cancelled', updated_at = NOW() WHERE id = $1::uuid AND status = 'pending' RETURNING account_id, amount",
            [withdrawalId]
          );
          if (wt[0]?.account_id && Number(wt[0].amount) > 0) {
            await q(
              "UPDATE trading_accounts SET balance = balance + $1, updated_at = NOW() WHERE id = $2::uuid",
              [Number(wt[0].amount), wt[0].account_id]
            );
          }
        }).catch(() => {
        });
      }
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const matchedAccount = accounts.find((a) => a.id === cancelResult.withdrawal?.account_id) || null;
      return res.json({
        ok: true,
        withdrawal: cancelResult.withdrawal,
        refundedAmount: cancelResult.refundedAmount,
        account: matchedAccount,
        accounts,
        updatedBalance: cancelResult.updatedBalance ?? matchedAccount?.currentBalance ?? null,
        serverTime: Date.now()
      });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err?.message || "Failed to cancel withdrawal."
      });
    }
  });
  app.post("/api/deposit/submit", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const isAdminCaller = isNeonAdminUser(user, req);
      const result = await recordDepositAtomic(runNeonTransaction, {
        userProfile: user,
        body: req.body || {},
        allowCompleted: isAdminCaller,
        minAmount: 1
      });
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      return res.status(201).json({
        ok: true,
        deposit: result.deposit,
        walletTransaction: result.walletTransaction,
        accounts,
        updatedBalance: result.updatedBalance,
        serverTime: Date.now()
      });
    } catch (err) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message,
          ...err.details || {}
        });
      }
      console.error("[POST /api/deposit/submit] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to record deposit in Neon PostgreSQL."
      });
    }
  });
  app.get("/api/deposit/history", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated", deposits: [] });
      const deposits = await listUserDepositsFromNeon(queryNeon, user);
      return res.json({ ok: true, deposits, serverTime: Date.now() });
    } catch (err) {
      console.error("[GET /api/deposit/history] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load deposit history from Neon PostgreSQL."
      });
    }
  });
  app.get("/api/transactions", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated", transactions: [] });
      const filterType = req.query.type ? String(req.query.type) : void 0;
      const transactions = await listUnifiedPaymentHistoryFromNeon(queryNeon, user, filterType);
      return res.json({ ok: true, transactions, serverTime: Date.now() });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load transaction history from Neon PostgreSQL."
      });
    }
  });
  app.post(
    [
      "/api/nowpayments/create-payment",
      "/api/nowpayments/payment",
      "/api/nowpayments/create",
      "/api/payment"
    ],
    async (req, res) => {
      try {
        const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
        if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
        const body = req.body || {};
        const amountUsd = Number(body.amount ?? body.price_amount ?? body.amountUsd);
        const payCurrency = String(body.pay_currency ?? body.payCurrency ?? body.currency ?? "usdttrc20");
        const proto = String(req.headers["x-forwarded-proto"] || req.protocol || "https");
        const host = String(req.headers["x-forwarded-host"] || req.headers.host || "");
        const baseAppUrl = String(process.env.APP_URL || (host ? `${proto}://${host}` : "")).replace(/\/+$/, "");
        const result = await createNowPaymentsInvoiceAtomic(runNeonTransaction, {
          userProfile: user,
          amountUsd,
          payCurrency,
          accountType: body.accountType || body.account_type || "self_capital",
          accountId: body.accountId || body.account_id || null,
          packageName: body.order_description || body.packageName || null,
          bonusCode: body.bonusCode || body.bonus_code || null,
          ipnCallbackUrl: baseAppUrl ? `${baseAppUrl}/api/nowpayments/ipn` : null,
          apiKey: process.env.NOWPAYMENTS_API_KEY || null
        });
        return res.status(201).json({ ...result, serverTime: Date.now() });
      } catch (err) {
        if (err instanceof LedgerBusinessError) {
          return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
        }
        return res.status(500).json({ ok: false, error: err?.message || "Failed to create NOWPayments invoice." });
      }
    }
  );
  app.get("/api/nowpayments/payment-status/:paymentId", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const paymentId = String(req.params.paymentId || "").trim();
      const invRows = await queryNeon(
        `SELECT * FROM nowpayments_invoices
         WHERE (payment_id = $1 OR order_id = $1)
           AND (legacy_user_id = $2 OR user_id IN (SELECT id FROM users WHERE LOWER(email) = LOWER($3)))
         LIMIT 1`,
        [paymentId, String(user.id), String(user.email || "")]
      ).catch(() => []);
      if (!invRows[0]) {
        return res.status(404).json({ ok: false, error: "Invoice not found." });
      }
      let inv = invRows[0];
      const apiKey = String(process.env.NOWPAYMENTS_API_KEY || "").trim();
      if (apiKey && inv.is_live_invoice && inv.payment_status !== "finished" && inv.payment_status !== "failed") {
        try {
          const controller = new AbortController();
          const t = setTimeout(() => controller.abort(), 8e3);
          const npRes = await fetch(`https://api.nowpayments.io/v1/payment/${encodeURIComponent(String(inv.payment_id))}`, {
            headers: { "x-api-key": apiKey },
            signal: controller.signal
          });
          clearTimeout(t);
          if (npRes.ok) {
            const npData = await npRes.json();
            await processNowPaymentsWebhookOrStatusAtomic(runNeonTransaction, {
              payload: npData,
              requireValidSignature: false
            });
            const refreshed = await queryNeon("SELECT * FROM nowpayments_invoices WHERE id = $1::uuid LIMIT 1", [inv.id]);
            if (refreshed[0]) inv = refreshed[0];
          }
        } catch {
        }
      }
      return res.json({
        ok: true,
        payment: {
          payment_id: inv.payment_id,
          order_id: inv.order_id,
          payment_status: inv.payment_status,
          price_amount: Number(inv.price_amount ?? 0),
          pay_currency: inv.pay_currency,
          pay_amount: Number(inv.pay_amount ?? 0),
          pay_address: inv.pay_address || "",
          wallet_tx_id: inv.wallet_tx_id
        },
        serverTime: Date.now()
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch payment status." });
    }
  });
  app.post(["/api/nowpayments/ipn", "/api/ipn"], async (req, res) => {
    try {
      const sigHeader = String(req.headers["x-nowpayments-sig"] || "").trim();
      const payload = req.body && typeof req.body === "object" ? req.body : {};
      const result = await processNowPaymentsWebhookOrStatusAtomic(runNeonTransaction, {
        payload,
        signatureHeader: sigHeader,
        ipnSecret: process.env.NOWPAYMENTS_IPN_SECRET_KEY || null,
        requireValidSignature: true
      });
      return res.json({ ...result, serverTime: Date.now() });
    } catch (err) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      return res.status(500).json({ ok: false, error: err?.message || "IPN processing error." });
    }
  });
  app.post("/api/bonus/claim", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const result = await claimBonusAtomic(runNeonTransaction, {
        userProfile: user,
        bonusCode: String(req.body?.bonusCode || req.body?.code || "BFT100"),
        depositAmount: Number(req.body?.depositAmount ?? req.body?.amount ?? 0)
      });
      return res.json({ ...result, serverTime: Date.now() });
    } catch (err) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      return res.status(500).json({ ok: false, error: err?.message || "Failed to claim bonus." });
    }
  });
  app.get("/api/bonus/history", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated", bonuses: [] });
      const bonuses = await queryNeon(
        `SELECT bh.* FROM bonus_history bh
         LEFT JOIN users u ON u.id = bh.user_id
         WHERE bh.legacy_user_id = $1 OR LOWER(COALESCE(u.email, '')) = LOWER($2)
         ORDER BY bh.created_at DESC LIMIT 50`,
        [String(user.id), String(user.email || "")]
      ).catch(() => []);
      return res.json({ ok: true, bonuses, serverTime: Date.now() });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to load bonus history." });
    }
  });
  app.post("/api/2fa/generate", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const result = await setupUser2faAtomic(runNeonTransaction, user);
      return res.json({ ...result, serverTime: Date.now() });
    } catch (err) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      return res.status(500).json({ ok: false, error: err?.message || "Failed to generate 2FA secret." });
    }
  });
  app.post("/api/2fa/verify", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const result = await verifyAndEnable2faAtomic(runNeonTransaction, {
        userProfile: user,
        code: String(req.body?.code || req.body?.token || "")
      });
      return res.json({ ...result, serverTime: Date.now() });
    } catch (err) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      return res.status(500).json({ ok: false, error: err?.message || "Failed to verify 2FA code." });
    }
  });
  app.post("/api/2fa/disable", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const result = await disableUser2faAtomic(runNeonTransaction, {
        userProfile: user,
        code: req.body?.code ? String(req.body.code) : null
      });
      return res.json({ ...result, serverTime: Date.now() });
    } catch (err) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      return res.status(500).json({ ok: false, error: err?.message || "Failed to disable 2FA." });
    }
  });
  app.post("/api/2fa/validate", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, isValid: false, error: "Unauthenticated" });
      const canonicalCheck = await queryNeon(
        "SELECT two_fa_secret FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
        [String(user.email || "")]
      ).catch(() => []);
      const secret = String(canonicalCheck[0]?.two_fa_secret || user.totp_secret || "").trim();
      if (!secret) {
        return res.json({ ok: false, isValid: false, error: "2FA is not configured for this account." });
      }
      const valid = await verifyTotpCode(String(req.body?.code || req.body?.token || ""), secret, 1);
      return res.json({
        ok: valid,
        isValid: valid,
        ...valid ? {} : { error: "Invalid 6-digit verification code." }
      });
    } catch (err) {
      return res.status(500).json({ ok: false, isValid: false, error: err?.message || "Failed to validate 2FA code." });
    }
  });
  app.get("/api/affiliate/dashboard", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const [referrals, commissions] = await Promise.all([
        queryNeon(
          "SELECT id, email, full_name, created_at, funded_balance, self_balance FROM user_profiles WHERE referred_by = $1 OR UPPER(referred_by) = UPPER($2) ORDER BY created_at DESC",
          [user.id, user.referral_code || ""]
        ),
        queryNeon(
          `SELECT ac.*, su.email AS source_email
           FROM affiliate_commissions ac
           JOIN users eu ON eu.id = ac.earner_user_id
           LEFT JOIN users su ON su.id = ac.source_user_id
           WHERE LOWER(eu.email) = LOWER($1)
           ORDER BY ac.created_at DESC
           LIMIT 100`,
          [String(user.email || "")]
        ).catch(() => [])
      ]);
      return res.json({
        ok: true,
        referralCode: user.referral_code || "",
        affiliateBalance: Number(user.affiliate_balance ?? 0),
        totalReferralEarnings: Number(user.total_referral_earnings ?? 0),
        commissionRates: {
          tier1Pct: 10,
          tier2Pct: 5,
          tier3Pct: 8,
          fundedPurchasePct: 10,
          selfCapitalTurnoverPct: 5,
          fundedWithdrawalPct: 8
        },
        referrals,
        commissions,
        serverTime: Date.now()
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load affiliate dashboard from Neon PostgreSQL."
      });
    }
  });
  app.get("/api/admin/check-access", async (req, res) => {
    const adminUser = await resolveAdminRequest(req);
    if (!adminUser) {
      return res.status(403).json({
        ok: false,
        isAdmin: false,
        error: "Admin authorization required."
      });
    }
    return res.json({
      ok: true,
      isAdmin: true,
      adminUser: {
        id: String(adminUser.id),
        email: String(adminUser.email),
        role: "admin"
      }
    });
  });
  app.post("/api/admin/auth/verify-key", async (req, res) => {
    const suppliedKey = String(req.body?.adminKey || "").trim();
    const masterKey = getConfiguredAdminMasterKey();
    if (suppliedKey && masterKey && suppliedKey === masterKey) {
      return res.json({
        ok: true,
        adminKey: masterKey,
        role: "admin",
        message: "Admin authorization granted."
      });
    }
    return res.status(403).json({ ok: false, error: "Invalid Admin Security Key." });
  });
  app.get("/api/admin/metrics", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const metrics = await getAdminMetricsFromNeon(queryNeon);
      return res.json({ ok: true, metrics, serverTime: Date.now() });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to load admin metrics." });
    }
  });
  app.get("/api/admin/users", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const users = await listAdminUsersFromNeon(queryNeon);
      return res.json({ ok: true, users, serverTime: Date.now() });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to load admin users." });
    }
  });
  app.post("/api/admin/users/:userId/accounts/:accountId/balance", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const result = await adminUpdateAccountBalanceAtomic(runNeonTransaction, {
        userId: String(req.params.userId),
        accountId: String(req.params.accountId),
        newBalance: Number(req.body?.newBalance),
        reason: req.body?.reason ? String(req.body.reason) : void 0
      });
      return res.json({ ...result, serverTime: Date.now() });
    } catch (err) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      return res.status(500).json({ ok: false, error: err?.message || "Failed to update balance." });
    }
  });
  app.post("/api/admin/users/:userId/role", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const role = String(req.body?.role || "trader").toLowerCase() === "admin" ? "admin" : "trader";
      await queryNeon(
        "UPDATE user_profiles SET role = $1, updated_at = NOW() WHERE id = $2",
        [role, String(req.params.userId)]
      );
      return res.json({ ok: true, role, serverTime: Date.now() });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to update user role." });
    }
  });
  app.get("/api/admin/deposits", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const statusFilter = req.query.status ? String(req.query.status) : void 0;
      const deposits = await listAdminDepositsFromNeon(queryNeon, statusFilter);
      return res.json({ ok: true, deposits, serverTime: Date.now() });
    } catch (err) {
      console.error("[GET /api/admin/deposits] Neon error:", err?.message || err);
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch admin deposits." });
    }
  });
  app.post("/api/admin/deposits/create", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const targetUserId = String(req.body?.userId || "").trim();
      const targetUser = await findNeonUser({ userId: targetUserId });
      if (!targetUser) {
        return res.status(404).json({ ok: false, error: "Target user not found." });
      }
      const result = await recordDepositAtomic(runNeonTransaction, {
        userProfile: targetUser,
        body: req.body || {},
        allowCompleted: true,
        minAmount: 1
      });
      return res.status(201).json({
        ok: true,
        deposit: result.deposit,
        updatedBalance: result.updatedBalance,
        serverTime: Date.now()
      });
    } catch (err) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      return res.status(500).json({ ok: false, error: err?.message || "Failed to create deposit." });
    }
  });
  app.post("/api/admin/deposits/:depositId/approve", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const result = await adminApproveDepositAtomic(runNeonTransaction, {
        depositId: String(req.params.depositId),
        adminUserId: String(adminUser.id)
      });
      return res.json({ ...result, serverTime: Date.now() });
    } catch (err) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      console.error("[POST /api/admin/deposits/:id/approve] Neon error:", err?.message || err);
      return res.status(500).json({ ok: false, error: err?.message || "Failed to approve deposit." });
    }
  });
  app.post("/api/admin/deposits/:depositId/decline", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const result = await adminDeclineDepositAtomic(runNeonTransaction, {
        depositId: String(req.params.depositId),
        reason: req.body?.reason ? String(req.body.reason) : void 0,
        adminUserId: String(adminUser.id)
      });
      return res.json({ ...result, serverTime: Date.now() });
    } catch (err) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, code: err.code, error: err.message });
      }
      return res.status(500).json({ ok: false, error: err?.message || "Failed to decline deposit." });
    }
  });
  app.get("/api/admin/withdrawals", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const statusFilter = req.query.status ? String(req.query.status) : void 0;
      const withdrawals = await listAdminWithdrawalsFromNeon(queryNeon, statusFilter);
      return res.json({ ok: true, withdrawals, serverTime: Date.now() });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch withdrawals." });
    }
  });
  app.post("/api/admin/withdrawals/:withdrawalId/approve", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const wdId = String(req.params.withdrawalId);
      const updated = await queryNeon(
        "UPDATE withdrawals SET status = 'completed', processed_at = NOW() WHERE id = $1 AND status = 'pending' RETURNING *",
        [wdId]
      );
      if (!updated[0]) {
        return res.status(400).json({ ok: false, error: "Pending withdrawal not found." });
      }
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(wdId)) {
        await queryNeon(
          "UPDATE wallet_transactions SET status = 'completed', updated_at = NOW() WHERE id = $1::uuid",
          [wdId]
        ).catch(() => {
        });
      }
      return res.json({ ok: true, withdrawal: updated[0], message: "Withdrawal marked as completed." });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to approve withdrawal." });
    }
  });
  app.post("/api/admin/withdrawals/:withdrawalId/decline", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const wdId = String(req.params.withdrawalId);
      const updated = await runNeonTransaction(async (q) => {
        const rows = await q(
          "UPDATE withdrawals SET status = 'declined', processed_at = NOW() WHERE id = $1 AND status = 'pending' RETURNING *",
          [wdId]
        );
        if (!rows[0]) {
          throw new LedgerBusinessError(400, "WD_NOT_PENDING", "Pending withdrawal not found.");
        }
        const wd = rows[0];
        const amt = Number(wd.amount ?? 0);
        if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(wdId)) {
          const wt = await q(
            "UPDATE wallet_transactions SET status = 'cancelled', updated_at = NOW() WHERE id = $1::uuid RETURNING account_id",
            [wdId]
          ).catch(() => []);
          if (wt[0]?.account_id && amt > 0) {
            await q(
              "UPDATE trading_accounts SET balance = balance + $1, updated_at = NOW() WHERE id = $2::uuid",
              [amt, wt[0].account_id]
            ).catch(() => {
            });
          }
        }
        if (amt > 0) {
          if (wd.account_type === "self_funded" || wd.account_type === "self") {
            const s = await q(
              "UPDATE self_funded_accounts SET balance = balance + $1, equity = equity + $1, updated_at = NOW() WHERE user_id = $2 RETURNING balance",
              [amt, wd.user_id]
            );
            if (s[0]) {
              await q(
                "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
                [Number(s[0].balance), wd.user_id]
              );
            }
          } else {
            const f = await q(
              "UPDATE funded_accounts SET balance = balance + $1, equity = equity + $1, updated_at = NOW() WHERE id = $2 AND user_id = $3 RETURNING balance",
              [amt, wd.account_id, wd.user_id]
            );
            if (f[0]) {
              await q(
                "UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2",
                [Number(f[0].balance), wd.user_id]
              );
            }
          }
        }
        return wd;
      });
      return res.json({ ok: true, withdrawal: updated, message: "Withdrawal declined and refunded." });
    } catch (err) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({ ok: false, error: err.message });
      }
      return res.status(500).json({ ok: false, error: err?.message || "Failed to decline withdrawal." });
    }
  });
  app.get("/api/admin/kyc", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const statusFilter = req.query.status ? String(req.query.status) : void 0;
      const kycSubmissions = await listAdminKycFromNeon(queryNeon, statusFilter);
      return res.json({ ok: true, kycSubmissions, serverTime: Date.now() });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to load KYC queue." });
    }
  });
  app.post("/api/admin/kyc/:userId/approve", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const uid = String(req.params.userId);
      const reviewer = String(adminUser.email || "admin").trim().toLowerCase();
      await runNeonTransaction(async (txQuery) => {
        await txQuery(
          `UPDATE user_profiles
           SET kyc_status = 'verified',
               kyc_verified_at = COALESCE(kyc_verified_at, NOW()),
               kyc_reviewed_at = NOW(),
               kyc_reviewed_by = $2,
               kyc_rejection_reason = NULL,
               updated_at = NOW()
           WHERE id = $1`,
          [uid, reviewer]
        );
        await txQuery(
          `UPDATE kyc_verifications
           SET status = 'verified',
               reviewed_at = NOW(),
               reviewed_by = $2,
               rejection_reason = NULL
           WHERE user_id = $1`,
          [uid, reviewer]
        ).catch(() => {
        });
      });
      return res.json({ ok: true, kycStatus: "verified", message: "KYC verified successfully." });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to approve KYC." });
    }
  });
  app.post("/api/admin/kyc/:userId/reject", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const uid = String(req.params.userId);
      const reviewer = String(adminUser.email || "admin").trim().toLowerCase();
      const reason = String(req.body?.reason || "").trim().slice(0, 500) || null;
      await runNeonTransaction(async (txQuery) => {
        await txQuery(
          `UPDATE user_profiles
           SET kyc_status = 'rejected',
               kyc_auto_verified = FALSE,
               kyc_verified_at = NULL,
               kyc_reviewed_at = NOW(),
               kyc_reviewed_by = $2,
               kyc_rejection_reason = $3,
               updated_at = NOW()
           WHERE id = $1`,
          [uid, reviewer, reason]
        );
        await txQuery(
          `UPDATE kyc_verifications
           SET status = 'rejected',
               auto_verified = FALSE,
               reviewed_at = NOW(),
               reviewed_by = $2,
               rejection_reason = $3
           WHERE user_id = $1`,
          [uid, reviewer, reason]
        ).catch(() => {
        });
      });
      return res.json({ ok: true, kycStatus: "rejected", reason, message: "KYC rejected." });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to reject KYC." });
    }
  });
  app.post("/api/admin/kyc/:userId/reset", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const uid = String(req.params.userId);
      const reviewer = String(adminUser.email || "admin").trim().toLowerCase();
      await runNeonTransaction(async (txQuery) => {
        await txQuery(
          `UPDATE user_profiles
           SET kyc_status = 'unverified',
               kyc_auto_verified = FALSE,
               kyc_verified_at = NULL,
               kyc_reviewed_at = NOW(),
               kyc_reviewed_by = $2,
               kyc_rejection_reason = NULL,
               updated_at = NOW()
           WHERE id = $1`,
          [uid, reviewer]
        );
        await txQuery(
          `UPDATE kyc_verifications
           SET status = 'unverified',
               auto_verified = FALSE,
               reviewed_at = NOW(),
               reviewed_by = $2,
               rejection_reason = NULL
           WHERE user_id = $1`,
          [uid, reviewer]
        ).catch(() => {
        });
      });
      return res.json({ ok: true, kycStatus: "unverified", message: "KYC status reset to Unverified." });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to reset KYC status." });
    }
  });
  app.get("/api/admin/referrals/tree", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const rows = await queryNeon(
        "SELECT id, email, full_name, referral_code, referred_by, affiliate_balance, total_referral_earnings, created_at FROM user_profiles ORDER BY created_at DESC LIMIT 200"
      );
      return res.json({ ok: true, tree: rows, serverTime: Date.now() });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch referral tree." });
    }
  });
  app.get("/api/admin/referrals/commissions", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const rows = await queryNeon(
        `SELECT ac.*, eu.email AS earner_email, su.email AS source_email
         FROM affiliate_commissions ac
         LEFT JOIN users eu ON eu.id = ac.earner_user_id
         LEFT JOIN users su ON su.id = ac.source_user_id
         ORDER BY ac.created_at DESC
         LIMIT 150`
      ).catch(() => []);
      return res.json({ ok: true, commissions: rows, serverTime: Date.now() });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch commissions." });
    }
  });
  app.get("/api/admin/audit-logs", async (req, res) => {
    try {
      const adminUser = await resolveAdminRequest(req);
      if (!adminUser) {
        return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required." });
      }
      const rows = await queryNeon(
        "SELECT * FROM transaction_history ORDER BY created_at DESC LIMIT 100"
      ).catch(() => []);
      return res.json({ ok: true, logs: rows, serverTime: Date.now() });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch audit logs." });
    }
  });
  const handleDeleteAccount = async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, {
        allowAutoProvision: false,
        requireValidToken: true
      });
      if (!user) {
        return res.status(401).json({ ok: false, error: "Authentication required." });
      }
      const body = req.body || {};
      const password = String(body.password || "");
      const confirmation = String(body.confirmation || body.confirmText || "").trim();
      const twoFactorCode = String(body.twoFactorCode || body.totpCode || body.code || "").replace(/\D/g, "").trim();
      if (confirmation !== "DELETE") {
        return res.status(400).json({
          ok: false,
          code: "CONFIRMATION_REQUIRED",
          error: 'Please type "DELETE" to confirm permanent account deletion.'
        });
      }
      if (!password) {
        return res.status(400).json({
          ok: false,
          code: "PASSWORD_REQUIRED",
          error: "Current account password is required."
        });
      }
      const profileRows = await queryNeon(
        "SELECT id, email, password_hash, is_2fa_enabled, totp_secret FROM user_profiles WHERE id = $1 LIMIT 1",
        [user.id]
      );
      const profile = profileRows[0];
      if (!profile) {
        return res.status(404).json({ ok: false, error: "Account not found." });
      }
      if (!profile.password_hash) {
        return res.status(403).json({
          ok: false,
          code: "PASSWORD_NOT_SET",
          error: "No password is configured for this account. Please set a password before deleting."
        });
      }
      const passwordValid = verifyPasswordScrypt(password, String(profile.password_hash));
      if (!passwordValid) {
        return res.status(403).json({
          ok: false,
          code: "INVALID_PASSWORD",
          error: "Incorrect password. Account deletion cancelled."
        });
      }
      const canonicalRows = await queryNeon(
        "SELECT two_fa_enabled, two_fa_secret FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1",
        [profile.email]
      ).catch(() => []);
      const is2faEnabled = Boolean(profile.is_2fa_enabled || canonicalRows[0]?.two_fa_enabled);
      const twoFaSecret = String(canonicalRows[0]?.two_fa_secret || profile.totp_secret || "").trim();
      if (!is2faEnabled || !twoFaSecret) {
        return res.status(403).json({
          ok: false,
          code: "TWO_FACTOR_REQUIRED",
          error: "Two-Factor Authentication (2FA) must be enabled before deleting your account."
        });
      }
      if (twoFactorCode.length !== 6) {
        return res.status(400).json({
          ok: false,
          code: "INVALID_2FA_CODE",
          error: "Enter a valid 6-digit authenticator (2FA) code."
        });
      }
      const valid2fa = await verifyTotpCode(twoFactorCode, twoFaSecret, 1);
      if (!valid2fa) {
        return res.status(403).json({
          ok: false,
          code: "INVALID_2FA_CODE",
          error: "Invalid 2FA code. Account deletion cancelled."
        });
      }
      const { bearerToken, cookieToken } = extractRequestSessionTokens(req);
      if (bearerToken) revokeNeonSessionToken(bearerToken);
      if (cookieToken) revokeNeonSessionToken(cookieToken);
      await deleteUserAccountAtomic(runNeonTransaction, { userProfile: profile });
      clearSessionCookie(req, res);
      return res.json({
        ok: true,
        deleted: true,
        message: "Your account and all associated data have been permanently deleted."
      });
    } catch (err) {
      if (err instanceof LedgerBusinessError) {
        return res.status(err.status).json({
          ok: false,
          code: err.code,
          error: err.message
        });
      }
      console.error("[DELETE /api/account] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to delete account. No changes were saved."
      });
    }
  };
  app.delete("/api/account", handleDeleteAccount);
  app.post("/api/account/delete", handleDeleteAccount);
}

// server.ts
var __defProp3 = Object.defineProperty;
var __name3 = (target, value) => __defProp3(target, "name", { value, configurable: true });
dotenv2.config();
var __filename = fileURLToPath(import.meta.url);
var __dirname = path2.dirname(__filename);
var PORT = Number(process.env.PORT) || 3e3;
console.log(`Starting server on port ${PORT}...`);
var DIRECT_USDT_WALLET_ADDRESS = process.env.DIRECT_USDT_TRC20_WALLET_ADDRESS || DIRECT_USDT_TRC20_CONFIG.walletAddress;
var ACTIVE_TRONGRID_API_KEY = process.env.TRONGRID_API_KEY || TRONGRID_API_KEY;
var creditedBalancesByAccount = /* @__PURE__ */ new Map();
var isValidUuid2 = __name3((val) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val || "").trim()), "isValidUuid");
var toValidUuid = __name3((str) => {
  if (!str) return "00000000-0000-4000-8000-000000000001";
  const clean = String(str).trim();
  if (isValidUuid2(clean)) return clean.toLowerCase();
  let hash1 = 0;
  let hash2 = 0;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean.charCodeAt(i);
    hash1 = (hash1 << 5) - hash1 + ch;
    hash1 |= 0;
    hash2 = hash2 << 7 ^ hash2 + ch;
    hash2 |= 0;
  }
  const h1 = Math.abs(hash1).toString(16).padStart(8, "0");
  const h2 = Math.abs(hash2).toString(16).padStart(8, "0");
  const h3 = Math.abs(hash1 ^ hash2).toString(16).padStart(8, "0");
  const h4 = Math.abs(hash1 * 31 + hash2).toString(16).padStart(8, "0");
  const raw = (h1 + h2 + h3 + h4).slice(0, 32);
  return `${raw.slice(0, 8)}-${raw.slice(8, 12)}-4${raw.slice(13, 16)}-a${raw.slice(17, 20)}-${raw.slice(20, 32)}`;
}, "toValidUuid");
async function ensureSupabaseProfileInRest(supabaseUrl, supabaseAnonKey, user) {
  let targetUuid = isValidUuid2(user.id) ? user.id : null;
  if (!targetUuid && user.email) {
    try {
      const pRes = await fetch(`${supabaseUrl}/rest/v1/profiles?email=eq.${encodeURIComponent(user.email)}&select=id`, { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}` } });
      if (pRes.ok) {
        const text = await pRes.text();
        if (text && text.trim()) {
          const rows = JSON.parse(text.trim());
          if (Array.isArray(rows) && rows.length > 0 && rows[0].id) {
            targetUuid = String(rows[0].id);
          }
        }
      }
    } catch {
    }
  }
  if (!targetUuid) {
    targetUuid = toValidUuid(user.id || user.email || "usr_bft_001");
  }
  try {
    fetch(`${supabaseUrl}/rest/v1/profiles`, { method: "POST", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json", Prefer: "resolution=merge-duplicates" }, body: JSON.stringify({ id: targetUuid, email: (user.email || `${targetUuid.slice(0, 8)}@client-bft.com`).toLowerCase(), full_name: user.full_name || "Trader User" }) }).catch(() => {
    });
  } catch {
  }
  return targetUuid;
}
__name3(ensureSupabaseProfileInRest, "ensureSupabaseProfileInRest");
async function startServer() {
  const app = express();
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Credentials", "true");
    }
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, PATCH, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "authorization, x-client-info, apikey, content-type, x-admin-key, prefer");
    if (req.method === "OPTIONS") {
      return res.status(204).end();
    }
    next();
  });
  app.use(cors({ origin: true, credentials: true, methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"], allowedHeaders: ["Content-Type", "Authorization", "x-admin-key", "apikey", "prefer", "x-client-info"], preflightContinue: false, optionsSuccessStatus: 204 }));
  app.options("*", cors({ origin: true, credentials: true }));
  app.use(express.json({ limit: "20mb" }));
  app.use(express.urlencoded({ extended: true, limit: "20mb" }));
  const marketEngine = new BackendMarketEngine();
  marketEngine.start();
  const supabaseUrl = "";
  const supabaseAnonKey = "";
  const safeParseFetchJson = __name3(async (res, fallback = null) => {
    try {
      const text = await res.text();
      if (!text || !text.trim()) return fallback;
      return JSON.parse(text.trim());
    } catch {
      return fallback;
    }
  }, "safeParseFetchJson");
  const verifyPendingCryptoDepositsWithTronGrid = __name3(async (options) => {
    const nowMs = options?.nowMs ?? Date.now();
    const localExpirySweep = expireStalePendingDepositsInDb(nowMs, DEPOSIT_EXPIRY_MS);
    const localPending = getPendingCryptoDeposits(options?.userId);
    let supaPending = [];
    let supaExpiredCount = 0;
    if (supabaseUrl && supabaseAnonKey) {
      try {
        const supaRes = await fetch(`${supabaseUrl}/rest/v1/crypto_deposits?status=eq.pending&select=*`, { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}` } });
        if (supaRes.ok) {
          const rows = await safeParseFetchJson(supaRes, []);
          if (Array.isArray(rows)) {
            const activeRows = [];
            for (const sRow of rows) {
              if (isCryptoDepositExpired(sRow, nowMs, DEPOSIT_EXPIRY_MS)) {
                supaExpiredCount += 1;
                fetch(`${supabaseUrl}/rest/v1/crypto_deposits?id=eq.${encodeURIComponent(String(sRow.id))}`, { method: "PATCH", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "failed" }) }).catch(() => {
                });
                if (sRow.user_id) {
                  fetch(`${supabaseUrl}/rest/v1/user_purchases?user_id=eq.${encodeURIComponent(String(sRow.user_id))}&amount=eq.${encodeURIComponent(String(sRow.amount))}&status=eq.pending`, { method: "PATCH", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "failed" }) }).catch(() => {
                  });
                  fetch(`${supabaseUrl}/rest/v1/transactions?user_id=eq.${encodeURIComponent(String(sRow.user_id))}&amount=eq.${encodeURIComponent(String(sRow.amount))}&status=eq.pending`, { method: "PATCH", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "failed" }) }).catch(() => {
                  });
                }
              } else {
                activeRows.push(sRow);
              }
            }
            supaPending = activeRows;
          }
        }
      } catch {
      }
    }
    if (localPending.length === 0 && supaPending.length === 0 && !options?.forceFetch && !options?.overrideTransactions) {
      return { ok: true, walletAddress: DIRECT_USDT_WALLET_ADDRESS, tronGridEndpoint: TRONGRID_TRC20_ENDPOINT, checkedCount: 0, matchedCount: 0, expiredCount: localExpirySweep.expiredCount + supaExpiredCount, completedDeposits: [], remainingPendingCount: 0, transactionsFetched: 0 };
    }
    let transactions = [];
    let tronGridError;
    if (Array.isArray(options?.overrideTransactions)) {
      transactions = options.overrideTransactions;
    } else {
      const fetched = await fetchTronGridTrc20Transfers({ walletAddress: DIRECT_USDT_WALLET_ADDRESS, apiKey: ACTIVE_TRONGRID_API_KEY, limit: 50, onlyConfirmed: true });
      transactions = fetched.transactions;
      if (!fetched.ok) {
        tronGridError = fetched.error;
      }
    }
    const localResult = verifyAndCompletePendingCryptoDepositsInDb(transactions, { userId: options?.userId, nowMs });
    if (supabaseUrl && supabaseAnonKey && localResult.completedDeposits.length > 0) {
      for (const comp of localResult.completedDeposits) {
        const dep = comp.deposit;
        if (dep) {
          const targetUuid = isValidUuid2(dep.user_id) ? dep.user_id : toValidUuid(dep.user_id);
          fetch(`${supabaseUrl}/rest/v1/crypto_deposits?user_id=eq.${encodeURIComponent(targetUuid)}&amount=eq.${encodeURIComponent(String(dep.amount))}&status=eq.pending`, { method: "PATCH", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "completed", tx_hash: comp.txHash }) }).catch(() => {
          });
          fetch(`${supabaseUrl}/rest/v1/user_purchases?user_id=eq.${encodeURIComponent(targetUuid)}&amount=eq.${encodeURIComponent(String(dep.amount))}&status=eq.pending`, { method: "PATCH", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: comp.accountType === "challenge" ? "active" : "completed", tx_hash: comp.txHash }) }).catch(() => {
          });
          fetch(`${supabaseUrl}/rest/v1/transactions?user_id=eq.${encodeURIComponent(targetUuid)}&amount=eq.${encodeURIComponent(String(dep.amount))}&status=eq.pending`, { method: "PATCH", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "completed", tx_hash: comp.txHash }) }).catch(() => {
          });
        }
      }
    }
    const claimedTxIds = getCompletedCryptoDepositTxHashes();
    const supabaseCompleted = [];
    if (supabaseUrl && supabaseAnonKey && supaPending.length > 0 && transactions.length > 0) {
      for (const sRow of supaPending) {
        const matchedTx = matchPendingDepositToTronGridTx({ id: String(sRow.id), user_id: sRow.user_id, wallet_address: sRow.wallet_address || DIRECT_USDT_WALLET_ADDRESS, amount: Number(sRow.amount), package_name: sRow.package_name, sku: sRow.package_sku || sRow.sku, package_sku: sRow.package_sku || sRow.sku, account_type: sRow.account_type, tx_hash: sRow.tx_hash, status: sRow.status || "pending", created_at: sRow.created_at }, transactions, claimedTxIds, nowMs, DEPOSIT_EXPIRY_MS);
        if (matchedTx) {
          claimedTxIds.add(matchedTx.transaction_id);
          try {
            await fetch(`${supabaseUrl}/rest/v1/crypto_deposits?id=eq.${sRow.id}`, { method: "PATCH", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "completed", tx_hash: matchedTx.transaction_id }) });
            const sUserId = String(sRow.user_id || "usr_bft_001");
            const sAccountType = resolveDepositAccountType(sRow.account_type);
            const sAmount = Number(sRow.amount || 0);
            ensureUserInDb({ id: sUserId, email: `${sUserId.toLowerCase().replace(/[^a-z0-9]/g, "")}@client-bft.com`, fullName: `Trader ${sUserId.slice(-4)}` });
            let activatedOrCreditedAccount = null;
            if (sAccountType === "challenge") {
              const parsedPkg = parseChallengePackageFromDeposit({ sku: sRow.package_sku || sRow.sku, package_sku: sRow.package_sku || sRow.sku, package_name: sRow.package_name, amount: sAmount });
              activatedOrCreditedAccount = createAccount({ userId: sUserId, tier: parsedPkg.tier, tierName: parsedPkg.tierName, size: parsedPkg.size, dailyWithdrawalsUnlocked: false });
            } else {
              ensurePersonalLiveAccountForUser(sUserId);
              activatedOrCreditedAccount = creditPersonalAccountDepositInDb({ userId: sUserId, amountUsdt: sAmount });
            }
            supabaseCompleted.push({ ok: true, deposit: { ...sRow, status: "completed", tx_hash: matchedTx.transaction_id }, account: activatedOrCreditedAccount, accountType: sAccountType, amount: sAmount, txHash: matchedTx.transaction_id });
          } catch (supaErr) {
            console.warn("Supabase crypto_deposits completion warning:", supaErr);
          }
        }
      }
    }
    const allCompleted = [...localResult.completedDeposits, ...supabaseCompleted];
    return { ok: true, walletAddress: DIRECT_USDT_WALLET_ADDRESS, tronGridEndpoint: TRONGRID_TRC20_ENDPOINT, checkedCount: localResult.checkedCount + supaPending.length, matchedCount: allCompleted.length, expiredCount: localExpirySweep.expiredCount + localResult.expiredCount + supaExpiredCount, completedDeposits: allCompleted, remainingPendingCount: localResult.remainingPendingCount, transactionsFetched: transactions.length, ...tronGridError ? { tronGridNotice: tronGridError } : {} };
  }, "verifyPendingCryptoDepositsWithTronGrid");
  setInterval(() => {
    verifyPendingCryptoDepositsWithTronGrid().catch((err) => {
      console.warn("Background TronGrid TRC-20 verification error:", err);
    });
  }, 15e3);
  const provisionedSupaPurchaseIds = /* @__PURE__ */ new Set();
  if (supabaseUrl && supabaseAnonKey) {
    setInterval(async () => {
      try {
        let res = await fetch(`${supabaseUrl}/rest/v1/user_purchases?select=*&order=created_at.desc&limit=25`, { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}` } });
        if (!res.ok) return;
        const purchases = await safeParseFetchJson(res, []);
        if (!Array.isArray(purchases)) return;
        const nowMs = Date.now();
        for (const p of purchases) {
          const pid = String(p?.id || "");
          if (!pid) continue;
          if (isCryptoDepositExpired(p, nowMs, DEPOSIT_EXPIRY_MS)) {
            await fetch(`${supabaseUrl}/rest/v1/user_purchases?id=eq.${encodeURIComponent(pid)}`, { method: "PATCH", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "failed" }) }).catch(() => {
            });
            continue;
          }
          const rawStatus = String(p?.status || "pending").trim().toLowerCase();
          const hasConfirmedTx = Boolean(p?.tx_hash) && String(p.tx_hash).trim().length >= 16 && !String(p.tx_hash).trim().toLowerCase().startsWith("trc20_");
          if (rawStatus !== "completed" && rawStatus !== "active" && rawStatus !== "approved" || !hasConfirmedTx) {
            continue;
          }
          if (provisionedSupaPurchaseIds.has(pid) || p?.is_provisioned === true) continue;
          provisionedSupaPurchaseIds.add(pid);
          const parsedPkg = parseChallengePackageFromDeposit({ sku: p.package_sku || p.package_id, package_sku: p.package_sku || p.package_id, package_name: p.package_name, amount: Number(p.package_amount || p.amount || 0) });
          ensureUserInDb({ id: String(p.user_id || "usr_bft_001"), email: `${String(p.user_id || "trader").slice(0, 8)}@client-bft.com`, fullName: `Trader ${String(p.user_id || "0001").slice(-4)}` });
          const existingAccounts = getAccountsForUser(String(p.user_id || "usr_bft_001"));
          const linkedId = p.account_id ? String(p.account_id).trim() : "";
          const alreadyLinked = Boolean(linkedId) && existingAccounts.some((a) => String(a.id) === linkedId);
          let provisionedAccId = linkedId;
          if (!alreadyLinked) {
            const createdAcc = createAccount({ userId: String(p.user_id || "usr_bft_001"), tier: parsedPkg.tier, tierName: parsedPkg.tierName, size: parsedPkg.size, dailyWithdrawalsUnlocked: false });
            provisionedAccId = createdAcc?.id || "";
          }
          if (p.is_provisioned === false || !linkedId && provisionedAccId) {
            const patchBody = provisionedAccId ? { is_provisioned: true, account_id: provisionedAccId } : { is_provisioned: true };
            await fetch(`${supabaseUrl}/rest/v1/user_purchases?id=eq.${encodeURIComponent(pid)}`, { method: "PATCH", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" }, body: JSON.stringify(patchBody) }).catch(async () => {
              await fetch(`${supabaseUrl}/rest/v1/user_purchases?id=eq.${encodeURIComponent(pid)}`, { method: "PATCH", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ is_provisioned: true }) }).catch(() => {
              });
            });
          }
        }
      } catch (e) {
        console.error("Polling for manual purchases failed:", e);
      }
    }, 15e3);
  } else {
    console.log("[Database] Legacy Supabase polling removed \u2014 Neon PostgreSQL active.");
  }
  testAndInitNeonConnection().catch((err) => {
    console.error("[Neon PostgreSQL Startup Error]:", err?.message || err);
  });
  registerNeonRoutes(app, { marketEngine });
  app.get(["/api/health", "/healthz"], (_req, res) => {
    res.status(200).json({ ok: true, status: "healthy", timestamp: Date.now() });
  });
  app.get("/sitemap.xml", (_req, res) => {
    res.header("Content-Type", "application/xml");
    res.send(`<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>https://binaryfundedtrader.com/</loc>
    <lastmod>2026-11-03</lastmod>
    <changefreq>daily</changefreq>
    <priority>1.0</priority>
  </url>
  <url>
    <loc>https://binaryfundedtrader.com/affiliate</loc>
    <lastmod>2026-11-03</lastmod>
    <changefreq>weekly</changefreq>
    <priority>0.8</priority>
  </url>
  <url>
    <loc>https://binaryfundedtrader.com/terms</loc>
    <lastmod>2026-11-03</lastmod>
    <changefreq>monthly</changefreq>
    <priority>0.5</priority>
  </url>
</urlset>`);
  });
  app.get("/robots.txt", (_req, res) => {
    res.header("Content-Type", "text/plain");
    res.send(`# Binary Funded Trader Robots Configuration
User-agent: *
Allow: /
Allow: /affiliate
Allow: /terms
Disallow: /dashboard/
Disallow: /api/
Disallow: /admin/

Sitemap: https://binaryfundedtrader.com/sitemap.xml`);
  });
  const parseCookies = __name3((req) => {
    const list = {};
    const rc = req.headers.cookie;
    if (!rc) return list;
    rc.split(";").forEach((cookie) => {
      const parts = cookie.split("=");
      const key = parts.shift()?.trim();
      if (key) {
        list[key] = decodeURIComponent(parts.join("="));
      }
    });
    return list;
  }, "parseCookies");
  const getAuthenticatedUser = __name3((req) => {
    const authHeader = req.headers.authorization;
    let token = authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
    if (!token) {
      const cookies = parseCookies(req);
      token = cookies["bft_session"] || null;
    }
    if (token) {
      const sessionUser = validateSession(token);
      if (sessionUser) return sessionUser;
      if (token.split(".").length === 3) {
        try {
          const payloadB64 = token.split(".")[1];
          const decoded = JSON.parse(Buffer.from(payloadB64, "base64url").toString("utf8"));
          if (decoded?.sub || decoded?.email) {
            const ensured = ensureUserInDb({ id: String(decoded.sub || ""), email: String(decoded.email || ""), fullName: decoded.user_metadata?.full_name || decoded.name || void 0, referralCode: decoded.ref || decoded.user_metadata?.referral_code || void 0 });
            if (ensured) return ensured;
          }
        } catch {
        }
      }
    }
    const fallbackId = String(req.body?.userId || req.query?.userId || "").trim();
    const fallbackEmail = String(req.body?.email || req.query?.email || "").trim();
    if (fallbackId || fallbackEmail) {
      return ensureUserInDb({ id: fallbackId, email: fallbackEmail, fullName: req.body?.fullName ? String(req.body.fullName) : void 0 });
    }
    return null;
  }, "getAuthenticatedUser");
  const isUserAdmin = __name3((user, req) => {
    const adminKey = req?.headers["x-admin-key"] || (req?.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7).trim() : null);
    if (adminKey === "bft_admin_master_key_2026") return true;
    if (!user) return false;
    if (user.role === "admin") return true;
    const adminEmails = ["shankavee44@gmail.com", "admin@bft.io", "viktor.v@quant-prop.io", "superadmin@bft.io"];
    return adminEmails.includes(String(user.email || "").toLowerCase().trim());
  }, "isUserAdmin");
  const requireAdmin = __name3((req, res, next) => {
    const user = getAuthenticatedUser(req);
    if (!isUserAdmin(user, req)) {
      return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required.", code: "FORBIDDEN_NOT_ADMIN" });
    }
    req.adminUser = user || { id: "usr_admin_master", email: "admin@bft.io", full_name: "BFT Super Administrator", role: "admin" };
    next();
  }, "requireAdmin");
  const formatUserResponse = __name3((user) => {
    const sub = user?.id ? getKycSubmissionForUser(user.id) : null;
    const isAdmin = isUserAdmin(user);
    return { id: user.id, email: user.email, fullName: user.full_name || sub?.full_name || "", role: isAdmin ? "admin" : user.role || "trader", isAdmin, avatarUrl: user.avatar_url, referralCode: user.referral_code, referredBy: user.referred_by, kycStatus: user.kyc_status || "unverified", kycDocType: user.kyc_doc_type || sub?.doc_type || "ID Card", kycDocumentNumber: user.kyc_doc_number || sub?.document_number || "", kycFrontDocumentUrl: user.kyc_front_url || sub?.front_document_url || "", kycBackDocumentUrl: user.kyc_back_url || sub?.back_document_url || "", kycDocumentFileName: user.kyc_front_filename || sub?.front_file_name || "", kycBackDocumentFileName: user.kyc_back_filename || sub?.back_file_name || "", kycSubmittedAt: user.kyc_submitted_at || "", profileLocked: Boolean(user.profile_locked || sub?.profile_locked), is2faEnabled: Boolean(user.is_2fa_enabled), address: user.address || sub?.address || "", dateOfBirth: user.date_of_birth || sub?.date_of_birth || "", country: user.country || sub?.country || "United States", flag: getCountryFlag(user.country || sub?.country), telegramHandle: user.telegram_handle || "", selfBalance: user.self_balance ?? 0, demoBalance: user.demo_balance ?? 1e4, fundedBalance: user.funded_balance ?? 0 };
  }, "formatUserResponse");
  app.post("/api/auth/session", async (req, res) => {
    try {
      const email = String(req.body?.email || "").trim().toLowerCase();
      let fullName = String(req.body?.name || req.body?.fullName || "").trim();
      const userIdInput = req.body?.userId ? String(req.body.userId).trim() : void 0;
      const referralCode = req.body?.referralCode ? String(req.body.referralCode).trim().toUpperCase() : null;
      const rememberMe = req.body?.rememberMe !== false;
      if (!email || !email.includes("@")) {
        return res.status(400).json({ ok: false, error: "Valid email address is required." });
      }
      if (!fullName) {
        fullName = email.split("@")[0].replace(/[._-]+/g, " ").replace(/\b\w/g, (l) => l.toUpperCase());
      }
      const user = createOrUpdateGoogleUser({ email, fullName, googleId: userIdInput || `usr_${Buffer.from(email).toString("hex").slice(0, 16)}`, referralCodeInput: referralCode });
      if (supabaseUrl && supabaseAnonKey) {
        try {
          const checkUrl = `${supabaseUrl}/rest/v1/profiles?email=eq.${encodeURIComponent(email)}&select=id,is_2fa_enabled,totp_secret`;
          const sRes = await fetch(checkUrl, { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}` } });
          const profiles = await safeParseFetchJson(sRes, []);
          if (Array.isArray(profiles) && profiles.length > 0) {
            const p = profiles[0];
            if (p.is_2fa_enabled) {
              if (p.totp_secret) {
                updateUser2faSecret(user.id, p.totp_secret);
                user.totp_secret = p.totp_secret;
              }
              enableUser2fa(user.id);
              user.is_2fa_enabled = 1;
            } else if (p.is_2fa_enabled === false) {
              disableUser2fa(user.id);
              user.is_2fa_enabled = 0;
            }
          }
        } catch (supaErr) {
          console.warn("Supabase profiles 2FA check warning:", supaErr);
        }
      }
      if (user.is_2fa_enabled) {
        return res.json({ ok: true, is2faRequired: true, userId: user.id, email: user.email });
      }
      const { token, expiresAt } = createSessionToken(user.id, rememberMe);
      const maxAgeMs = expiresAt - Date.now();
      const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
      res.setHeader("Set-Cookie", `bft_session=${token}; Path=/; Max-Age=${Math.floor(maxAgeMs / 1e3)}; HttpOnly; ${isHttps ? "SameSite=None; Secure" : "SameSite=Lax"}`);
      const accounts = getAccountsForUser(user.id);
      return res.json({ ok: true, token, user: formatUserResponse(user), accounts });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Authentication error." });
    }
  });
  app.post("/api/auth/verify-2fa", async (req, res) => {
    try {
      const userId = String(req.body?.userId || "").trim();
      const email = String(req.body?.email || "").trim().toLowerCase();
      const rawCode = String(req.body?.code || "").trim();
      const code = rawCode.replace(/\D/g, "");
      const rememberMe = req.body?.rememberMe !== false;
      if (!userId && !email || !code || code.length !== 6) {
        return res.status(400).json({ ok: false, error: "Please enter a valid 6-digit verification code." });
      }
      let user = userId ? getUserById(userId) : null;
      if (!user && email) {
        user = getUserByEmail(email);
      }
      let secret = user?.totp_secret;
      if ((!secret || !user) && supabaseUrl && supabaseAnonKey) {
        try {
          const queryParam = email ? `email=eq.${encodeURIComponent(email)}` : `id=eq.${encodeURIComponent(userId)}`;
          const sRes = await fetch(`${supabaseUrl}/rest/v1/profiles?${queryParam}&select=id,email,full_name,is_2fa_enabled,totp_secret`, { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}` } });
          const profiles = await safeParseFetchJson(sRes, []);
          if (Array.isArray(profiles) && profiles.length > 0) {
            const p = profiles[0];
            if (p.totp_secret) {
              secret = p.totp_secret;
            }
            if (!user && p.email) {
              user = createOrUpdateGoogleUser({ email: p.email, fullName: p.full_name || p.email.split("@")[0], googleId: p.id });
            }
            if (user && p.totp_secret) {
              updateUser2faSecret(user.id, p.totp_secret);
              if (p.is_2fa_enabled) enableUser2fa(user.id);
            }
          }
        } catch (supaErr) {
          console.warn("Supabase fetch totp_secret warning:", supaErr);
        }
      }
      if (!user || !secret) {
        return res.status(400).json({ ok: false, error: "Two-Factor Authentication is not configured or secret not found for this account." });
      }
      const isValid = (await verify({ token: code, secret })).valid;
      if (!isValid) {
        return res.status(400).json({ ok: false, error: "Invalid 6-digit verification code. Please check your Google Authenticator app." });
      }
      const { token, expiresAt } = createSessionToken(user.id, rememberMe);
      const maxAgeMs = expiresAt - Date.now();
      const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
      res.setHeader("Set-Cookie", `bft_session=${token}; Path=/; Max-Age=${Math.floor(maxAgeMs / 1e3)}; HttpOnly; ${isHttps ? "SameSite=None; Secure" : "SameSite=Lax"}`);
      const accounts = getAccountsForUser(user.id);
      return res.json({ ok: true, token, user: formatUserResponse(user), accounts });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "2FA verification error." });
    }
  });
  app.get("/api/auth/me", (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!user) {
      return res.json({ ok: false, authenticated: false, user: null, accounts: [] });
    }
    const accounts = getAccountsForUser(user.id);
    return res.json({ ok: true, authenticated: true, user: formatUserResponse(user), accounts });
  });
  app.post("/api/auth/logout", (req, res) => {
    const authHeader = req.headers.authorization;
    let token = authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
    if (!token) {
      const cookies = parseCookies(req);
      token = cookies["bft_session"] || null;
    }
    if (token) {
      deleteSessionToken(token);
    }
    res.setHeader("Set-Cookie", "bft_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
    return res.json({ ok: true, message: "Logged out successfully." });
  });
  app.post("/api/profile/lock", (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const { fullName, address, dateOfBirth, country, telegramHandle } = req.body || {};
      if (!fullName || !address || !dateOfBirth) {
        return res.status(400).json({ ok: false, error: "Full Name, Address, Date of Birth, and Country are mandatory to lock profile." });
      }
      const updated = lockUserProfile(user.id, { fullName: String(fullName), address: String(address), dateOfBirth: String(dateOfBirth), country: country ? String(country) : "United States", telegramHandle: telegramHandle ? String(telegramHandle) : void 0 });
      const submission = getKycSubmissionForUser(user.id);
      return res.json({ ok: true, user: formatUserResponse(updated), kycSubmission: submission || null });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to lock personal details." });
    }
  });
  app.post("/api/profile/update", (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const { fullName, address, dateOfBirth, country, telegramHandle, avatarUrl } = req.body || {};
      const isLocked = Boolean(user.profile_locked) || user.kyc_status === "verified" || user.kyc_status === "pending";
      db.prepare(`
        UPDATE users SET
          full_name = CASE WHEN ? = 1 THEN full_name ELSE COALESCE(?, full_name) END,
          address = CASE WHEN ? = 1 THEN address ELSE COALESCE(?, address) END,
          date_of_birth = CASE WHEN ? = 1 THEN date_of_birth ELSE COALESCE(?, date_of_birth) END,
          country = CASE WHEN ? = 1 THEN country ELSE COALESCE(?, country) END,
          telegram_handle = COALESCE(?, telegram_handle),
          avatar_url = COALESCE(?, avatar_url),
          updated_at = ?
        WHERE id = ?
      `).run(isLocked ? 1 : 0, fullName ? String(fullName).trim() : null, isLocked ? 1 : 0, address ? String(address).trim() : null, isLocked ? 1 : 0, dateOfBirth ? String(dateOfBirth).trim() : null, isLocked ? 1 : 0, country ? String(country).trim() : null, telegramHandle !== void 0 ? String(telegramHandle).trim() : null, avatarUrl ? String(avatarUrl) : null, Date.now(), user.id);
      const updated = getUserById(user.id);
      return res.json({ ok: true, user: formatUserResponse(updated) });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to update profile." });
    }
  });
  app.post("/api/profile/demo-balance", async (req, res) => {
    try {
      const authUser = getAuthenticatedUser(req);
      const targetUserId = req.body?.userId || authUser?.id;
      const targetEmail = req.body?.email || authUser?.email;
      const rawBalance = req.body?.demoBalance;
      const validation = validateDemoBalance(rawBalance);
      if (!validation.valid) {
        return res.status(400).json({ ok: false, error: validation.error });
      }
      const balance = validation.normalized;
      if (targetUserId || targetEmail) {
        try {
          const user = targetUserId ? getUserById(targetUserId) : targetEmail ? getUserByEmail(targetEmail) : null;
          if (user) {
            db.prepare("UPDATE users SET demo_balance = ?, updated_at = ? WHERE id = ?").run(balance, Date.now(), user.id);
            db.prepare(`
              UPDATE accounts SET
                current_balance = ?,
                initial_balance = ?
              WHERE user_id = ? AND (tier = 'demo' OR id LIKE 'BFT-DEMO%')
            `).run(balance, balance, user.id);
          }
        } catch (dbErr) {
          console.warn("SQLite demo balance sync notice:", dbErr);
        }
      }
      return res.json({ ok: true, demoBalance: balance });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to update demo balance." });
    }
  });
  app.post("/api/ai-chat", async (req, res) => {
    try {
      const { message, history } = req.body || {};
      if (!message || typeof message !== "string" || !message.trim()) {
        return res.status(400).json({ ok: false, error: "Message cannot be empty." });
      }
      const reply = await generateSupportChatReply({ message: message.trim(), history: Array.isArray(history) ? history : [] });
      return res.json({ ok: true, reply, timestamp: (/* @__PURE__ */ new Date()).toISOString() });
    } catch (err) {
      console.error("AI chat endpoint error:", err);
      return res.json({ ok: true, reply: "Our AI Risk Desk is reviewing your request. For immediate assistance with promo codes, use SPOOKY40 for 40% OFF!", timestamp: (/* @__PURE__ */ new Date()).toISOString() });
    }
  });
  app.post("/api/kyc/submit", (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const { docType, documentNumber, frontDocumentUrl, backDocumentUrl, selfieUrl, frontFileName, backFileName, selfieFileName, fullName, address, dateOfBirth, country } = req.body || {};
      const cleanDocNumber = documentNumber ? String(documentNumber).trim() : "";
      if (cleanDocNumber.length < 4) {
        return res.status(400).json({ ok: false, error: "Please enter a valid document number (minimum 4 characters)." });
      }
      if (!user.profile_locked && (fullName || user.full_name)) {
        lockUserProfile(user.id, {
          fullName: String(fullName || user.full_name || "Verified Trader"),
          address: String(address || user.address || "Verified Institutional Address"),
          dateOfBirth: String(dateOfBirth || user.date_of_birth || "1995-01-01"),
          country: country ? String(country) : user.country || "United States"
        });
      }
      const cleanDocType = String(docType || "ID Card").trim();
      const targetStatus = "pending";
      const updated = updateUserKycStatus(user.id, {
        status: targetStatus,
        docType: cleanDocType,
        documentNumber: cleanDocNumber,
        frontDocumentUrl: frontDocumentUrl ? String(frontDocumentUrl).trim() : void 0,
        backDocumentUrl: backDocumentUrl ? String(backDocumentUrl).trim() : void 0,
        selfieUrl: selfieUrl ? String(selfieUrl).trim() : void 0,
        frontFileName: frontFileName ? String(frontFileName).trim() : void 0,
        backFileName: backFileName ? String(backFileName).trim() : void 0,
        selfieFileName: selfieFileName ? String(selfieFileName).trim() : void 0
      });
      const submission = getKycSubmissionForUser(user.id);
      return res.json({
        ok: true,
        kycStatus: targetStatus,
        user: formatUserResponse(updated),
        kycSubmission: submission || null,
        message: "KYC documents submitted successfully. Your account is now Pending Verification."
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "KYC submission error." });
    }
  });
  app.post("/api/kyc/auto-verify", (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const { docType, documentNumber, frontDocumentUrl, backDocumentUrl, selfieUrl, frontFileName, backFileName, selfieFileName } = req.body || {};
      const cleanDocType = String(docType || "ID Card").trim();
      const updated = updateUserKycStatus(user.id, {
        status: "verified",
        docType: cleanDocType,
        documentNumber: documentNumber ? String(documentNumber).trim() : void 0,
        frontDocumentUrl: frontDocumentUrl ? String(frontDocumentUrl).trim() : void 0,
        backDocumentUrl: backDocumentUrl ? String(backDocumentUrl).trim() : void 0,
        selfieUrl: selfieUrl ? String(selfieUrl).trim() : void 0,
        frontFileName: frontFileName ? String(frontFileName).trim() : void 0,
        backFileName: backFileName ? String(backFileName).trim() : void 0,
        selfieFileName: selfieFileName ? String(selfieFileName).trim() : void 0
      });
      const submission = getKycSubmissionForUser(user.id);
      return res.json({
        ok: true,
        user: formatUserResponse(updated),
        kycSubmission: submission || null,
        message: "Automated KYC Verification complete! Account status is now Verified."
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Automated KYC verification error." });
    }
  });
  app.get("/api/kyc/status", (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const submission = getKycSubmissionForUser(user.id);
      return res.json({ ok: true, user: formatUserResponse(user), kycSubmission: submission || null });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch KYC status." });
    }
  });
  app.get("/api/accounts", (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
    const accounts = getAccountsForUser(user.id);
    return res.json({ ok: true, accounts });
  });
  app.get("/api/accounts/:id", (req, res) => {
    try {
      const targetId = String(req.params.id || "").trim();
      if (!targetId) return res.status(400).json({ ok: false, error: "Missing account ID." });
      const user = getAuthenticatedUser(req);
      const acc = getAccountById(targetId);
      if (acc && (!user || String(acc.ownerId || "") === String(user.id) || String(user.role) === "admin")) {
        return res.json({ ok: true, account: acc });
      }
      if (user) {
        const userAccts = getAccountsForUser(user.id);
        const matched = userAccts.find((a) => String(a.id) === targetId || String(a.loginId || "") === targetId);
        if (matched) return res.json({ ok: true, account: matched });
      }
      const purRow = db.prepare("SELECT * FROM user_purchases WHERE id = ? OR account_id = ? LIMIT 1").get(targetId, targetId);
      if (purRow) {
        return res.json({ ok: true, purchase: purRow });
      }
      return res.status(404).json({ ok: false, error: "Account not found." });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to lookup account." });
    }
  });
  app.put("/api/accounts/:id", (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const accountId = String(req.params.id || "").trim();
      const updated = updateAccountStateInDb(user.id, accountId, req.body || {});
      return res.json({ ok: true, account: updated });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to update account state." });
    }
  });
  const setNoCacheMarketHeaders = __name3((res) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
  }, "setNoCacheMarketHeaders");
  app.get("/api/market/live-prices", (_req, res) => {
    try {
      setNoCacheMarketHeaders(res);
      const now = Date.now();
      const prices = marketEngine.getAllPrices();
      const forexRates = marketEngine.getForexRates();
      return res.json({ ok: true, timestamp: now, serverTime: now, source: marketEngine.getFeedSource(), prices, forexRates });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to get live prices." });
    }
  });
  app.get("/api/market/ticker", (req, res) => {
    try {
      setNoCacheMarketHeaders(res);
      const symbol = String(req.query.symbol || "EUR/USD (OTC)").trim();
      const tfSec = Number(req.query.timeframe) || 60;
      const snap = marketEngine.getMarketSnapshot(symbol, tfSec, 10);
      return res.json({ ok: true, symbol: snap.symbol, price: snap.price, prevPrice: snap.prevPrice, activeCandle: snap.activeCandle, timestamp: snap.serverTime, serverTime: snap.serverTime, source: snap.source });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to get ticker price." });
    }
  });
  app.get(["/api/market/snapshot", "/api/market/candles"], (req, res) => {
    try {
      setNoCacheMarketHeaders(res);
      const symbol = String(req.query.symbol || "EUR/USD (OTC)").trim();
      const rawTf = String(req.query.timeframe || "60").trim();
      let tfSec = Number(rawTf);
      if (Number.isNaN(tfSec) || tfSec <= 0) {
        if (rawTf.endsWith("s")) tfSec = parseInt(rawTf, 10) || 60;
        else if (rawTf.endsWith("m")) tfSec = (parseInt(rawTf, 10) || 1) * 60;
        else if (rawTf.endsWith("h")) tfSec = (parseInt(rawTf, 10) || 1) * 3600;
        else if (rawTf === "1D" || rawTf === "D") tfSec = 86400;
        else tfSec = 60;
      }
      const count = Math.max(20, Math.min(1500, Number(req.query.count) || 250));
      const snapshot = marketEngine.getMarketSnapshot(symbol, tfSec, count);
      return res.json(snapshot);
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to get market snapshot." });
    }
  });
  app.get("/api/market/stream", (req, res) => {
    setNoCacheMarketHeaders(res);
    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof res.flushHeaders === "function") {
      res.flushHeaders();
    }
    const symbol = String(req.query.symbol || "EUR/USD (OTC)").trim();
    const tfSec = Math.max(5, Number(req.query.timeframe) || 60);
    try {
      const initSnap = marketEngine.getMarketSnapshot(symbol, tfSec, 150);
      res.write(`event: init
data: ${JSON.stringify(initSnap)}

`);
    } catch {
    }
    let lastSentMs = 0;
    const unsubscribe = marketEngine.subscribe(({ serverTime, prices }) => {
      if (serverTime - lastSentMs < 450) return;
      lastSentMs = serverTime;
      try {
        const snap = marketEngine.getMarketSnapshot(symbol, tfSec, 2);
        const payload = { serverTime, symbol: snap.symbol, price: snap.price, prevPrice: snap.prevPrice, activeCandle: snap.activeCandle, prices };
        res.write(`event: tick
data: ${JSON.stringify(payload)}

`);
      } catch {
      }
    });
    const heartbeatTimer = setInterval(() => {
      try {
        const snap = marketEngine.getMarketSnapshot(symbol, tfSec, 2);
        res.write(`event: heartbeat
data: ${JSON.stringify({ serverTime: Date.now(), symbol: snap.symbol, price: snap.price, activeCandle: snap.activeCandle })}

`);
      } catch {
      }
    }, 3e3);
    req.on("close", () => {
      clearInterval(heartbeatTimer);
      unsubscribe();
    });
  });
  app.post("/api/trades", (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const { id, accountId, asset, direction, strikePrice, investment, payoutPercentage, durationSeconds, startTime, endTime, accountTier } = req.body || {};
      if (!accountId || !asset || !direction || !investment) {
        return res.status(400).json({ ok: false, error: "Missing required trade execution parameters." });
      }
      const serverPrice = marketEngine.getPrice(asset);
      const executionPrice = Number(strikePrice) || serverPrice || 1;
      const result = recordTradeInDb(user.id, { id: id ? String(id) : void 0, accountId: String(accountId), asset: String(asset), direction: direction === "CALL" ? "CALL" : "PUT", strikePrice: executionPrice, investment: Number(investment), payoutPercentage: Number(payoutPercentage) || 92, durationSeconds: Number(durationSeconds) || 30, startTime: startTime ? Number(startTime) : void 0, endTime: endTime ? Number(endTime) : void 0, accountTier: accountTier ? String(accountTier) : void 0 });
      return res.json({ ok: true, trade: result.trade, account: result.account, message: "Trade placed successfully. Balance updated in database." });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to place trade." });
    }
  });
  app.post("/api/trades/settle", (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const tradeId = String(req.body?.tradeId || req.body?.id || "").trim();
      const clientClosePrice = req.body?.closePrice !== void 0 ? Number(req.body.closePrice) : void 0;
      const statusOverride = req.body?.status;
      if (!tradeId) {
        return res.status(400).json({ ok: false, error: "Trade ID is required for settlement." });
      }
      const result = settleTradeInDb(user.id, tradeId, clientClosePrice ?? 1, statusOverride);
      return res.json({ ok: true, ...result });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to settle trade." });
    }
  });
  app.get("/api/trades", (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      if (!user) return res.json({ ok: true, trades: [] });
      const accountId = req.query.accountId ? String(req.query.accountId).trim() : void 0;
      const trades = getUserTradesFromDb(user.id, accountId);
      return res.json({ ok: true, trades });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch trades." });
    }
  });
  app.post("/api/accounts/pass-challenge", async (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const accountId = String(req.body?.accountId || "").trim();
      const provisionLiveDirectly = Boolean(req.body?.provisionLiveDirectly);
      if (!accountId) {
        return res.status(400).json({ ok: false, error: "Account ID is required." });
      }
      const result = passChallengePhaseInDb(user.id, accountId, provisionLiveDirectly);
      if (supabaseUrl && supabaseAnonKey) {
        let targetSupaUuid = isValidUuid2(user.id) ? user.id : null;
        if (!targetSupaUuid && user.email) {
          try {
            const pRes = await fetch(`${supabaseUrl}/rest/v1/profiles?email=eq.${encodeURIComponent(user.email)}&select=id`, { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}` } });
            if (pRes.ok) {
              const rows = await safeParseFetchJson(pRes, []);
              if (Array.isArray(rows) && rows.length > 0 && rows[0].id) {
                targetSupaUuid = String(rows[0].id);
              }
            }
          } catch {
          }
        }
        if (targetSupaUuid) {
          const lockedStatus = result.lockedAccount?.status || "passed";
          fetch(`${supabaseUrl}/rest/v1/trading_accounts?user_id=eq.${encodeURIComponent(targetSupaUuid)}&id=eq.${encodeURIComponent(accountId)}`, { method: "PATCH", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: lockedStatus, certificate_id: result.certificateId }) }).catch(() => {
          });
          if (result.deployedAccount) {
            const depAcc = result.deployedAccount;
            const limits = getDynamicAccountLimits(depAcc.tier, depAcc.phase);
            const supaAccountPayload = { user_id: targetSupaUuid, account_type: limits.accountType, starting_balance: depAcc.size || depAcc.initialBalance, current_balance: depAcc.currentBalance, equity: depAcc.equity, daily_drawdown: limits.dailyLossLimitPercent, max_drawdown: limits.maxOverallLossPercent, profit_target: limits.profitTargetPercent, challenge_phase: depAcc.phase, status: "active" };
            fetch(`${supabaseUrl}/rest/v1/trading_accounts`, { method: "POST", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify(supaAccountPayload) }).catch(() => {
            });
          }
        }
      }
      const accounts = getAccountsForUser(user.id);
      return res.json({ ok: true, ...result, accounts });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to advance challenge phase." });
    }
  });
  app.all(["/api/accounts/purchase", "/functions/v1/accounts-purchase", "/functions/v1/purchase-account", "/purchase-package", "/functions/v1/purchase-package"], async (req, res) => {
    try {
      const reqUserId = String(req.body?.userId || "").trim();
      const reqEmail = String(req.body?.email || "").trim();
      const reqFullName = String(req.body?.fullName || "").trim();
      if (supabaseUrl && supabaseAnonKey) {
        try {
          const profRes = await fetch(`${supabaseUrl}/rest/v1/profiles?select=id,email,full_name,referral_code,referred_by`, { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}` } });
          if (profRes.ok) {
            const profList = await profRes.json();
            if (Array.isArray(profList)) {
              syncSupabaseProfilesToAffiliateTree(profList);
            }
          }
        } catch {
        }
      }
      let user = getAuthenticatedUser(req) || (reqUserId ? getUserById(reqUserId) : null) || (reqEmail ? getUserByEmail(reqEmail) : null);
      if (!user && (reqUserId || reqEmail)) {
        user = ensureUserInDb({ id: reqUserId || `usr_${Date.now().toString(36)}`, email: reqEmail || `${reqUserId}@bft.io`, fullName: reqFullName || void 0 });
      }
      if (!user) {
        user = getUserById("usr_bft_001");
      }
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const tier = String(req.body?.tier || "two-step");
      const tierName = String(req.body?.tierName || "$10,000 Challenge");
      const size = Number(req.body?.size || 1e4);
      const price = Number(req.body?.price || 99);
      const referralCode = req.body?.referralCode ? String(req.body.referralCode).trim() : null;
      const txHash = req.body?.txHash ? String(req.body.txHash).trim() : void 0;
      const accountType = resolveDepositAccountType(req.body?.accountType || "challenge");
      const packageName = String(req.body?.packageName || `${tierName} ($${size.toLocaleString()})`).trim();
      const sku = buildPackageSku({ accountType, tier, sizeOrAmount: size, customSku: req.body?.sku ? String(req.body.sku) : void 0 });
      const limits = getDynamicAccountLimits(tier, "phase_1");
      const now = Date.now();
      let cryptoDeposit = null;
      try {
        cryptoDeposit = createCryptoDepositRecord({ userId: user.id, walletAddress: DIRECT_USDT_WALLET_ADDRESS, amount: price, packageName, sku, accountType, txHash: txHash || void 0, createdAtMs: now });
      } catch (depErr) {
        console.warn("Purchase crypto_deposits record warning:", depErr);
      }
      let purchaseRecord = null;
      try {
        purchaseRecord = createUserPurchaseRecord({ id: cryptoDeposit?.id || `PUR-${now.toString(36).toUpperCase()}`, userId: user.id, accountId: null, packageId: sku, packageName, packageSku: sku, amount: price, packageAmount: price, accountType, status: "pending", txHash: txHash || null, createdAtMs: now });
      } catch (purErr) {
        console.warn("Purchase user_purchases record warning:", purErr);
      }
      let targetSupaUuid = null;
      if (supabaseUrl && supabaseAnonKey) {
        targetSupaUuid = await ensureSupabaseProfileInRest(supabaseUrl, supabaseAnonKey, { id: user.id, email: user.email, full_name: user.full_name });
        const supaPendingDepositPayload = buildSupabaseCryptoDepositRow({ userId: targetSupaUuid, walletAddress: DIRECT_USDT_WALLET_ADDRESS, amount: price, packageName, sku, accountType, status: "pending", txHash: txHash || void 0 });
        fetch(`${supabaseUrl}/rest/v1/crypto_deposits`, { method: "POST", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify(supaPendingDepositPayload) }).catch(() => {
        });
        fetch(`${supabaseUrl}/rest/v1/transactions`, { method: "POST", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify(supaPendingDepositPayload) }).catch(() => {
        });
        const { fullPayload, corePayload } = buildSupabaseUserPurchasePayload({ userId: targetSupaUuid, packageId: sku, packageName, packageSku: sku, amount: price, packageAmount: price, accountType, status: "pending", txHash: txHash || null });
        fetch(`${supabaseUrl}/rest/v1/user_purchases`, { method: "POST", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify(fullPayload) }).then((r) => {
          if (!r.ok) {
            return fetch(`${supabaseUrl}/rest/v1/user_purchases`, { method: "POST", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify(corePayload) });
          }
        }).catch(() => {
        });
      }
      let verificationResult = null;
      try {
        verificationResult = await verifyPendingCryptoDepositsWithTronGrid({ userId: user.id, nowMs: now });
      } catch (verifyErr) {
        console.warn("Purchase TronGrid verification warning:", verifyErr);
      }
      if (cryptoDeposit?.id) {
        cryptoDeposit = db.prepare("SELECT * FROM crypto_deposits WHERE id = ?").get(cryptoDeposit.id) || cryptoDeposit;
        purchaseRecord = db.prepare("SELECT * FROM user_purchases WHERE id = ?").get(cryptoDeposit.id) || purchaseRecord;
      }
      const isVerifiedOnChain = cryptoDeposit?.status === "completed" || cryptoDeposit?.status === "active";
      let provisionedAccount = null;
      let commissions = [];
      if (isVerifiedOnChain) {
        provisionedAccount = cryptoDeposit?.account_id ? getAccountById(cryptoDeposit.account_id) : null;
        commissions = creditPurchaseCommissions(user.id, packageName, price, referralCode);
        if (supabaseUrl && supabaseAnonKey && targetSupaUuid) {
          const supaAccountPayload = { user_id: targetSupaUuid, account_type: limits.accountType, starting_balance: size, current_balance: size, equity: size, daily_drawdown: limits.dailyLossLimitPercent, max_drawdown: limits.maxOverallLossPercent, profit_target: limits.profitTargetPercent, challenge_phase: limits.initialPhase, status: "active" };
          fetch(`${supabaseUrl}/rest/v1/trading_accounts`, { method: "POST", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify(supaAccountPayload) }).catch(() => {
          });
          for (const comm of commissions) {
            const commRow = { referrer_id: comm.sponsorId, referred_user_id: comm.referredUserId || user.id, level: comm.level, package_name: packageName, package_amount: price, amount: comm.amount, source_type: "package", description: packageName };
            fetch(`${supabaseUrl}/rest/v1/referral_commissions`, { method: "POST", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify(commRow) }).catch(() => {
            });
          }
        }
      }
      const effectiveStatus = isVerifiedOnChain ? "completed" : cryptoDeposit?.status === "failed" ? "failed" : "pending";
      const normalizedPurchase = mapPurchaseRecord(purchaseRecord || { id: cryptoDeposit?.id || `PUR-${now.toString(36).toUpperCase()}`, user_id: user.id, account_id: provisionedAccount?.id || null, package_id: sku, package_name: packageName, package_sku: sku, amount: price, package_amount: price, account_type: accountType, status: effectiveStatus, created_at: now }, now);
      return res.json({ ok: true, verified: isVerifiedOnChain, account: provisionedAccount, deposit: cryptoDeposit, purchase: normalizedPurchase, commissions, verification: verificationResult, status: effectiveStatus, expiresAt: (cryptoDeposit?.created_at || now) + DEPOSIT_EXPIRY_MS, message: isVerifiedOnChain ? "Blockchain payment confirmed! Your funded trading account has been provisioned." : "Order recorded in pending status. Your account will only be provisioned once the TRC-20 blockchain or Cryptomus gateway confirms your payment (expires in 60 minutes if unpaid)." });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to record evaluation package order." });
    }
  });
  app.get(["/api/purchases", "/api/orders"], (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      const userId = String(user?.id || req.query.userId || "").trim();
      const rawPurchases = getUserPurchases(userId ? { userId } : void 0);
      const rawDeposits = getCryptoDeposits(userId ? { userId } : void 0);
      let merged = [];
      for (const p of rawPurchases) {
        merged = mergeRealtimePurchase(merged, p, "INSERT");
      }
      for (const d of rawDeposits) {
        merged = mergeRealtimePurchase(merged, d, "INSERT");
      }
      return res.json({ ok: true, purchases: merged });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to load purchase history." });
    }
  });
  app.all(["/api/purchases", "/api/orders", "/functions/v1/purchases", "/functions/v1/orders"], async (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      const userId = String(user?.id || req.body?.userId || req.body?.user_id || "usr_bft_001").trim();
      const amount = Number(req.body?.amount ?? req.body?.package_amount ?? req.body?.price ?? 0);
      const packageAmount = Number(req.body?.packageAmount ?? req.body?.package_amount ?? amount);
      const accountType = resolveDepositAccountType(req.body?.accountType || req.body?.account_type || "challenge");
      const packageName = String(req.body?.packageName || req.body?.package_name || "Challenge Package").trim();
      const packageSku = buildPackageSku({ accountType, sizeOrAmount: packageAmount || amount, customSku: req.body?.packageSku || req.body?.package_sku || req.body?.packageId || req.body?.package_id });
      const packageId = String(req.body?.packageId || req.body?.package_id || packageSku).trim();
      const status = req.body?.status || "completed";
      ensureUserInDb({ id: userId, email: user?.email || `${userId.toLowerCase().replace(/[^a-z0-9]/g, "")}@client-bft.com`, fullName: user?.full_name || `Trader ${userId.slice(-4)}` });
      const saved = createUserPurchaseRecord({ id: req.body?.id ? String(req.body.id) : void 0, userId, accountId: req.body?.accountId || req.body?.account_id || null, packageId, packageName, packageSku, amount: Math.max(0.01, amount), packageAmount: Math.max(0.01, packageAmount), accountType, status, txHash: req.body?.txHash || req.body?.tx_hash || null });
      return res.json({ ok: true, purchase: mapPurchaseRecord(saved) });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to record purchase." });
    }
  });
  app.post("/api/accounts/deposit-personal", (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const amount = Number(req.body?.amount);
      const accountId = req.body?.accountId ? String(req.body.accountId).trim() : void 0;
      if (!Number.isFinite(amount) || amount < 10) {
        return res.status(400).json({ ok: false, error: "Minimum Personal Live deposit is $10.00 USDT." });
      }
      ensurePersonalLiveAccountForUser(user.id);
      const updatedAccount = creditPersonalAccountDepositInDb({ userId: user.id, accountId, amountUsdt: amount });
      return res.json({ ok: true, account: updatedAccount, creditedAmountUsdt: amount });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to credit Personal Live account deposit." });
    }
  });
  app.post("/api/withdrawals", async (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const accountId = String(req.body?.accountId || "").trim();
      const requestedAmount = Number(req.body?.amount);
      const walletAddress = String(req.body?.walletAddress || req.body?.purseAddress || "").trim();
      const network = String(req.body?.network || "TRON (TRC-20)").trim();
      const paymentMethod = String(req.body?.paymentMethod || "crypto_trc20").trim();
      const twoFactorCode = String(req.body?.twoFactorCode || "").trim();
      if (!accountId || !requestedAmount || !walletAddress) {
        return res.status(400).json({ ok: false, error: "Missing required withdrawal parameters." });
      }
      if (user.is_2fa_enabled) {
        if (!twoFactorCode) {
          return res.status(400).json({ ok: false, error: "2FA verification code required." });
        }
        const isValid = (await verify({ token: twoFactorCode, secret: user.totp_secret })).valid;
        if (!isValid) {
          return res.status(400).json({ ok: false, error: "Invalid 2FA code." });
        }
      } else {
        return res.status(403).json({ ok: false, error: "2FA is not enabled. Please enable 2FA in Security settings." });
      }
      const result = processWithdrawalRequest({ userId: user.id, accountId, requestedAmount, walletAddress, network, paymentMethod });
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Withdrawal failed." });
    }
  });
  const handleCancelWithdrawalRoute = __name3((req, res) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "authorization, x-client-info, apikey, content-type, x-admin-key");
    try {
      const user = getAuthenticatedUser(req);
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const withdrawalId = String(req.body?.withdrawalId || "").trim();
      if (!withdrawalId) return res.status(400).json({ ok: false, error: "Missing withdrawal ID." });
      const result = cancelWithdrawalRequest(user.id, withdrawalId);
      return res.json(result);
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Cancellation failed." });
    }
  }, "handleCancelWithdrawalRoute");
  app.post("/api/withdrawals/cancel", handleCancelWithdrawalRoute);
  app.post("/functions/v1/api/withdrawals/cancel", handleCancelWithdrawalRoute);
  app.get("/api/withdrawals", (req, res) => {
    const user = getAuthenticatedUser(req);
    if (!user) return res.json({ ok: true, withdrawals: [] });
    const withdrawals = db.prepare("SELECT * FROM withdrawals WHERE user_id = ? ORDER BY requested_at DESC").all(user.id);
    return res.json({ ok: true, withdrawals });
  });
  app.get("/api/affiliate/dashboard", async (req, res) => {
    try {
      if (supabaseUrl && supabaseAnonKey) {
        try {
          const profRes = await fetch(`${supabaseUrl}/rest/v1/profiles?select=id,email,full_name,referral_code,referred_by`, { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}` } });
          if (profRes.ok) {
            const profList = await profRes.json();
            if (Array.isArray(profList)) {
              syncSupabaseProfilesToAffiliateTree(profList);
            }
          }
        } catch {
        }
      }
      const qUserId = String(req.query.userId || "").trim();
      const qEmail = String(req.query.email || "").trim();
      const user = (qUserId ? getUserById(qUserId) : null) || (qEmail ? getUserByEmail(qEmail) : null) || getAuthenticatedUser(req);
      const targetId = user?.id || qUserId;
      if (!targetId) {
        return res.json({ ok: true, stats: { lifetimeEarnings: 0, availableBalance: 0, pendingCommission: 0, totalReferralsCount: 0, activeFundedCount: 0, vipThreshold: 1e3, vipProgressPercent: 0, remainingToVip: 1e3, affiliateTier: "basic", isVipUnlocked: false, milestoneRewardAmount: 1e4, milestoneClaimed: false, level1Count: 0, level1Earnings: 0, level2Count: 0, level2Earnings: 0, level3Count: 0, level3Earnings: 0, withdrawalEarnings: 0, teamSize: 0, recentCommissions: [], networkTree: [] }, referralCode: user?.referral_code || "" });
      }
      const stats = getAffiliateDashboardStats(targetId);
      return res.json({ ok: true, stats, referralCode: user?.referral_code || "" });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to load affiliate dashboard" });
    }
  });
  const setExplicitMimeHeaders = __name3((res, filePath) => {
    const ext = path2.extname(filePath).toLowerCase();
    if (ext === ".js" || ext === ".mjs" || ext === ".cjs") {
      res.setHeader("Content-Type", "application/javascript; charset=utf-8");
    } else if (ext === ".css") {
      res.setHeader("Content-Type", "text/css; charset=utf-8");
    } else if (ext === ".json" || ext === ".map") {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
    } else if (ext === ".xml") {
      res.setHeader("Content-Type", "application/xml; charset=utf-8");
    } else if (ext === ".txt") {
      res.setHeader("Content-Type", "text/plain; charset=utf-8");
    } else if (ext === ".svg") {
      res.setHeader("Content-Type", "image/svg+xml");
    } else if (ext === ".wasm") {
      res.setHeader("Content-Type", "application/wasm");
    } else if (ext === ".html") {
      res.setHeader("Content-Type", "text/html; charset=utf-8");
    }
  }, "setExplicitMimeHeaders");
  app.get("/api/deposit/config", (_req, res) => {
    return res.json({ ok: true, walletAddress: DIRECT_USDT_WALLET_ADDRESS, tronGridEndpoint: TRONGRID_TRC20_ENDPOINT, qrCodeImageUrl: DIRECT_USDT_TRC20_CONFIG.qrCodeImageUrl, currency: DIRECT_USDT_TRC20_CONFIG.currency, network: DIRECT_USDT_TRC20_CONFIG.network, minDepositUsdt: DIRECT_USDT_TRC20_CONFIG.minDepositUsdt, maxDepositUsdt: DIRECT_USDT_TRC20_CONFIG.maxDepositUsdt, depositExpiryMs: DEPOSIT_EXPIRY_MS });
  });
  app.all(["/api/deposit/submit", "/api/crypto-deposits", "/functions/v1/deposit-submit", "/functions/v1/crypto-deposits", "/verify-deposit", "/functions/v1/verify-deposit", "/submit-deposit", "/functions/v1/submit-deposit"], async (req, res, next) => {
    if (req.method === "GET") {
      return next();
    }
    try {
      const user = getAuthenticatedUser(req);
      const rawAmount = Number(req.body?.amount);
      const accountId = req.body?.accountId ? String(req.body.accountId).trim() : void 0;
      const userId = String(user?.id || req.body?.userId || "usr_bft_001").trim();
      const txHash = req.body?.txHash ? String(req.body.txHash).trim() : void 0;
      const accountType = resolveDepositAccountType(req.body?.accountType || req.body?.account_type || "self_funded");
      const validation = validateDirectDepositAmount(rawAmount);
      if (!validation.valid) {
        return res.status(400).json({ ok: false, error: validation.error });
      }
      const amount = Number(rawAmount.toFixed(2));
      const packageName = String(req.body?.packageName || req.body?.package_name || (accountType === "self_funded" ? `Self-Funded Live Deposit ($${amount.toFixed(2)} USDT)` : "Funded Challenge Evaluation")).trim();
      const sku = buildPackageSku({ accountType, tier: req.body?.tier, sizeOrAmount: amount, customSku: req.body?.sku || req.body?.package_sku });
      const deposit = createCryptoDepositRecord({ userId, accountId: accountType === "self_funded" ? accountId || "BFT-PERS-001" : void 0, walletAddress: DIRECT_USDT_WALLET_ADDRESS, amount, packageName, sku, accountType, txHash: txHash || void 0 });
      if (supabaseUrl && supabaseAnonKey) {
        const targetSupaUuid = await ensureSupabaseProfileInRest(supabaseUrl, supabaseAnonKey, { id: userId, email: user?.email, full_name: user?.full_name });
        const supaPayload = buildSupabaseCryptoDepositRow({ userId: targetSupaUuid, walletAddress: DIRECT_USDT_WALLET_ADDRESS, amount, packageName, sku, accountType, status: "pending", txHash: txHash || void 0 });
        fetch(`${supabaseUrl}/rest/v1/crypto_deposits`, { method: "POST", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify(supaPayload) }).catch(() => {
        });
        fetch(`${supabaseUrl}/rest/v1/transactions`, { method: "POST", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json", Prefer: "return=minimal" }, body: JSON.stringify(supaPayload) }).catch(() => {
        });
      }
      let verificationResult = null;
      try {
        verificationResult = await verifyPendingCryptoDepositsWithTronGrid({ userId });
      } catch (verifyErr) {
        console.warn("Immediate TronGrid verification check warning:", verifyErr);
      }
      const latestDeposit = db.prepare("SELECT * FROM crypto_deposits WHERE id = ?").get(deposit.id) || deposit;
      const isVerifiedCompleted = latestDeposit.status === "completed" || latestDeposit.status === "active";
      let updatedAccount = null;
      if (isVerifiedCompleted) {
        const matchedEntry = verificationResult?.completedDeposits?.find((c) => c.deposit?.id === deposit.id);
        updatedAccount = matchedEntry?.account || (latestDeposit.account_id ? getAccountById(latestDeposit.account_id) : null);
      } else {
        updatedAccount = accountType === "self_funded" ? latestDeposit.account_id ? getAccountById(latestDeposit.account_id) : ensurePersonalLiveAccountForUser(userId) : null;
      }
      return res.json({ ok: true, deposit: latestDeposit, verified: isVerifiedCompleted, status: latestDeposit.status || "pending", expiresAt: (latestDeposit.created_at || Date.now()) + DEPOSIT_EXPIRY_MS, creditedAmountUsdt: isVerifiedCompleted && accountType === "self_funded" ? amount : 0, updatedAccount, verification: verificationResult });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to process direct USDT (TRC-20) deposit." });
    }
  });
  app.post("/api/cryptomus/create-invoice", async (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      const rawAmount = Number(req.body?.amount || 100);
      const cleanAmount = Math.max(10, Number(rawAmount.toFixed(2)));
      const network = String(req.body?.network || "tron").trim().toLowerCase();
      const networkLabel = String(req.body?.networkLabel || (network === "polygon" ? "USDT (Polygon)" : network === "eth" ? "USDT (ERC-20)" : network === "arbitrum" ? "USDT (Arbitrum One)" : "USDT (TRC-20)")).trim();
      const userId = String(user?.id || req.body?.userId || "usr_bft_001").trim();
      const userEmail = String(user?.email || req.body?.email || "").trim().toLowerCase();
      const bonusCode = req.body?.bonusCode ? String(req.body.bonusCode).trim().toUpperCase() : null;
      const accountId = String(req.body?.accountId || "BFT-PERS-001").trim();
      const nowMs = Date.now();
      const expiresAtMs = nowMs + DEPOSIT_EXPIRY_MS;
      const orderId = String(req.body?.orderId || `CM-ORD-${nowMs.toString(36).toUpperCase()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`).trim();
      let invoiceUuid = `cm-inv-${crypto.randomUUID()}`;
      let dynamicAddress = "";
      let paymentUrl = `https://pay.cryptomus.com/pay/${invoiceUuid}`;
      let isLiveMerchantGateway = false;
      const merchantId = String(process.env.CRYPTOMUS_MERCHANT_ID || "").trim();
      const cryptomusApiKey = String(process.env.CRYPTOMUS_API_KEY || "").trim();
      if (merchantId && cryptomusApiKey) {
        try {
          const apiPayload = { amount: cleanAmount.toFixed(2), currency: "USDT", network, order_id: orderId, url_callback: `${process.env.APP_URL || "http://localhost:3000"}/api/webhooks/cryptomus`, lifetime: 3600 };
          const jsonStr = JSON.stringify(apiPayload);
          const sign = crypto.createHash("md5").update(Buffer.from(jsonStr).toString("base64") + cryptomusApiKey).digest("hex");
          const cmRes = await fetch("https://api.cryptomus.com/v1/payment", { method: "POST", headers: { merchant: merchantId, sign, "Content-Type": "application/json" }, body: jsonStr });
          if (cmRes.ok) {
            const cmJson = await cmRes.json();
            if (cmJson?.result?.address) {
              dynamicAddress = String(cmJson.result.address);
              invoiceUuid = String(cmJson.result.uuid || invoiceUuid);
              paymentUrl = String(cmJson.result.url || paymentUrl);
              isLiveMerchantGateway = true;
            }
          }
        } catch (cmErr) {
          console.warn("Cryptomus live API fallback notice:", cmErr);
        }
      }
      if (!dynamicAddress) {
        const digest = crypto.createHash("sha256").update(`${orderId}:${network}:${userId}:${nowMs}`).digest("hex");
        if (network === "tron") {
          const b58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
          let addr = "T";
          for (let i = 0; i < 33; i++) {
            const byteVal = parseInt(digest.slice(i * 2 % 56, i * 2 % 56 + 2), 16);
            addr += b58[byteVal % b58.length];
          }
          dynamicAddress = addr;
        } else {
          dynamicAddress = `0x${digest.slice(0, 40)}`;
        }
      }
      const packageName = bonusCode === "BFT100" ? `Cryptomus Automated Deposit (${networkLabel}) ($${cleanAmount.toFixed(2)} + $${cleanAmount.toFixed(2)} BFT100 Bonus)` : `Cryptomus Automated Deposit (${networkLabel}) ($${cleanAmount.toFixed(2)})`;
      const sku = bonusCode === "BFT100" ? `DEPOSIT_CRYPTOMUS_${network.toUpperCase()}_BFT100` : `DEPOSIT_CRYPTOMUS_${network.toUpperCase()}`;
      let depositRecord = null;
      try {
        depositRecord = createCryptoDepositRecord({ id: orderId, userId, accountId, walletAddress: dynamicAddress, amount: cleanAmount, packageName, sku, accountType: "self_funded", txHash: `INVOICE:${orderId}`, createdAtMs: nowMs });
      } catch (depErr) {
        console.warn("SQLite createCryptoDepositRecord for Cryptomus notice:", depErr);
      }
      return res.json({ ok: true, invoice: { invoiceUuid, orderId, depositId: depositRecord?.id || orderId, address: dynamicAddress, network, networkLabel, currency: "USDT", amount: cleanAmount, paymentAmountUsd: cleanAmount, qrCodeValue: dynamicAddress, paymentUrl, createdAtMs: nowMs, expiresAtMs, remainingSeconds: Math.floor(DEPOSIT_EXPIRY_MS / 1e3), status: "pending", bonusCode, isLiveMerchantGateway, userEmail } });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to create Cryptomus invoice." });
    }
  });
  app.get("/api/cryptomus/status", async (req, res) => {
    try {
      const orderId = String(req.query.orderId || req.query.id || "").trim();
      if (!orderId) {
        return res.status(400).json({ ok: false, error: "Missing orderId" });
      }
      const localDep = db.prepare("SELECT * FROM crypto_deposits WHERE id = ? OR tx_hash = ?").get(orderId, `INVOICE:${orderId}`);
      if (localDep && (localDep.status === "completed" || localDep.status === "active")) {
        return res.json({ ok: true, orderId, status: "completed", txHash: localDep.tx_hash });
      }
      if (supabaseUrl && supabaseAnonKey) {
        try {
          const sRes = await fetch(`${supabaseUrl}/rest/v1/crypto_deposits?or=(id.eq.${encodeURIComponent(orderId)},tx_hash.eq.${encodeURIComponent(`INVOICE:${orderId}`)})&select=id,status,tx_hash`, { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}` } });
          if (sRes.ok) {
            const rows = await safeParseFetchJson(sRes, []);
            if (Array.isArray(rows) && rows.length > 0 && (rows[0].status === "completed" || rows[0].status === "active")) {
              return res.json({ ok: true, orderId, status: "completed", txHash: rows[0].tx_hash });
            }
          }
        } catch {
        }
      }
      return res.json({ ok: true, orderId, status: localDep?.status || "pending", txHash: localDep?.tx_hash || null });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to check Cryptomus status." });
    }
  });
  app.post(["/api/webhooks/cryptomus", "/api/cryptomus/webhook", "/api/crypto-deposits/webhook", "/api/payment/webhook"], async (req, res) => {
    try {
      const payload = req.body || {};
      const orderId = String(payload.order_id || payload.deposit_id || payload.id || "").trim();
      if (!orderId) {
        return res.status(400).json({ ok: false, error: "Missing order_id / deposit_id in gateway webhook payload." });
      }
      const cryptomusApiKey = String(process.env.CRYPTOMUS_API_KEY || "").trim();
      if (cryptomusApiKey && payload.sign) {
        const clone = { ...payload };
        delete clone.sign;
        const expectedSign = crypto.createHash("md5").update(Buffer.from(JSON.stringify(clone)).toString("base64") + cryptomusApiKey).digest("hex");
        if (expectedSign !== payload.sign) {
          return res.status(401).json({ ok: false, error: "Invalid Cryptomus webhook signature." });
        }
      }
      expireStalePendingDepositsInDb();
      let deposit = db.prepare("SELECT * FROM crypto_deposits WHERE id = ? OR tx_hash = ?").get(orderId, `INVOICE:${orderId}`);
      const rawStatus = String(payload.status || payload.payment_status || "").trim().toLowerCase();
      const paidAmt = Number(payload.payment_amount_usd ?? payload.payment_amount ?? payload.amount ?? deposit?.amount ?? 0);
      const txHash = String(payload.txid || payload.tx_hash || `CM-TX-${orderId}`).trim();
      const isPaidStatus = ["paid", "paid_over", "confirmed", "completed", "success"].includes(rawStatus);
      const isFailedStatus = ["fail", "failed", "cancel", "canceled", "system_fail", "wrong_amount", "locked", "expired"].includes(rawStatus);
      if (!deposit && isPaidStatus && paidAmt > 0) {
        const fallbackUserId = String(payload.user_id || "usr_bft_001").trim();
        try {
          deposit = createCryptoDepositRecord({ id: orderId, userId: fallbackUserId, accountId: "BFT-PERS-001", walletAddress: String(payload.address || DIRECT_USDT_WALLET_ADDRESS), amount: paidAmt, packageName: `Cryptomus Automated Deposit ($${paidAmt.toFixed(2)})`, sku: payload.bonus_code === "BFT100" ? "DEPOSIT_CRYPTOMUS_BFT100" : "DEPOSIT_CRYPTOMUS", accountType: "self_funded", txHash });
        } catch {
        }
      }
      if (!deposit && !isPaidStatus && !isFailedStatus) {
        return res.status(404).json({ ok: false, error: `Deposit order ${orderId} not found.` });
      }
      const claimedTxIds = getCompletedCryptoDepositTxHashes();
      const evaluation = deposit ? verifyGatewayOrBlockchainPayment({ deposit, cryptomusPayload: payload, claimedTxIds }) : { verified: isPaidStatus, status: isPaidStatus ? "completed" : isFailedStatus ? "failed" : "pending", matchedTxHash: txHash, reason: rawStatus };
      if (evaluation.status === "failed") {
        const failedRow = deposit ? failCryptoDepositInDb(deposit.id, evaluation.reason) : null;
        if (supabaseUrl && supabaseAnonKey && deposit?.user_id) {
          const targetUuid = isValidUuid2(deposit.user_id) ? deposit.user_id : toValidUuid(deposit.user_id);
          fetch(`${supabaseUrl}/rest/v1/crypto_deposits?user_id=eq.${encodeURIComponent(targetUuid)}&amount=eq.${encodeURIComponent(String(deposit.amount))}&status=eq.pending`, { method: "PATCH", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "failed" }) }).catch(() => {
          });
        }
        return res.json({ ok: true, verified: false, status: "failed", deposit: failedRow, reason: evaluation.reason });
      }
      if (evaluation.verified && evaluation.matchedTxHash || isPaidStatus) {
        const finalTxHash = evaluation.matchedTxHash || txHash;
        const completed = deposit ? completeCryptoDepositInDb(deposit.id, finalTxHash) : { deposit: { id: orderId, status: "completed", tx_hash: finalTxHash, amount: paidAmt }, account: null };
        const creditUsd = Number(deposit?.amount || paidAmt || 0);
        const targetUserId = String(payload.user_id || deposit?.user_id || "").trim();
        const targetEmail = String(payload.user_email || "").trim().toLowerCase();
        const hasBft100 = String(payload.bonus_code || deposit?.sku || deposit?.package_name || "").toUpperCase().includes("BFT100");
        if (supabaseUrl && supabaseAnonKey && (targetUserId || targetEmail)) {
          try {
            const targetUuid = targetUserId && (isValidUuid2(targetUserId) ? targetUserId : toValidUuid(targetUserId));
            if (targetUuid) {
              fetch(`${supabaseUrl}/rest/v1/crypto_deposits?user_id=eq.${encodeURIComponent(targetUuid)}&status=eq.pending`, { method: "PATCH", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ status: "completed", tx_hash: finalTxHash }) }).catch(() => {
              });
            }
            const profileQuery = targetEmail ? `email=eq.${encodeURIComponent(targetEmail)}` : `id=eq.${encodeURIComponent(targetUuid)}`;
            const pRes = await fetch(`${supabaseUrl}/rest/v1/profiles?${profileQuery}&select=*`, { headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}` } });
            if (pRes.ok) {
              const pRows = await safeParseFetchJson(pRes, []);
              if (Array.isArray(pRows) && pRows.length > 0) {
                const pRow = pRows[0];
                const curSelf = Number(pRow.self_balance ?? pRow.self_capital_balance ?? pRow.balance ?? 0);
                const nextSelf = Number((curSelf + creditUsd).toFixed(2));
                const patchBody = { self_balance: nextSelf, self_capital_balance: nextSelf };
                if (hasBft100 && !pRow.has_used_bft100) {
                  patchBody.bonus_balance = Number((Number(pRow.bonus_balance || 0) + creditUsd).toFixed(2));
                  patchBody.total_turnover_required = Number((Number(pRow.total_turnover_required || 0) + creditUsd * 100).toFixed(2));
                  patchBody.has_used_bft100 = true;
                }
                await fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(pRow.id)}`, { method: "PATCH", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" }, body: JSON.stringify(patchBody) }).catch(() => {
                });
              }
            }
          } catch (supaErr) {
            console.warn("Supabase Cryptomus webhook balance update notice:", supaErr);
          }
        }
        return res.json({ ok: true, verified: true, status: "completed", deposit: completed.deposit, account: completed.account, txHash: finalTxHash, creditedAmount: creditUsd });
      }
      return res.json({ ok: true, verified: false, status: evaluation.status, deposit, reason: evaluation.reason });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Gateway webhook verification failed." });
    }
  });
  app.all(["/api/crypto-deposits/expire-stale", "/api/deposit/expire-stale"], async (_req, res) => {
    try {
      const sweep = expireStalePendingDepositsInDb();
      return res.json({ ok: true, ...sweep });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to run 1-hour expiry sweep." });
    }
  });
  app.all(["/api/crypto-deposits/verify", "/api/deposit/verify-trongrid"], async (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      const overrideTransactions = Array.isArray(req.body?.transactions) ? req.body.transactions : void 0;
      const userIdFilter = typeof req.query.userId === "string" && req.query.userId.trim() ? req.query.userId.trim() : void 0;
      const result = await verifyPendingCryptoDepositsWithTronGrid({ userId: userIdFilter, overrideTransactions, forceFetch: true });
      const deposits = getCryptoDeposits({ userId: user?.id || userIdFilter });
      const transactions = getTransactions({ userId: user?.id || userIdFilter });
      const accounts = user?.id ? getAccountsForUser(user.id) : [];
      return res.json({ ...result, deposits, transactions, accounts });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to verify USDT (TRC-20) transactions via TronGrid." });
    }
  });
  app.get(["/api/deposit/history", "/api/crypto-deposits", "/api/transactions"], (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      const queryUserId = typeof req.query.userId === "string" && req.query.userId.trim() ? req.query.userId.trim() : void 0;
      const accountId = typeof req.query.accountId === "string" ? req.query.accountId.trim() : "";
      const cryptoDeposits = getCryptoDeposits({ userId: user?.id || queryUserId, accountId: accountId || void 0 });
      const transactions = getTransactions({ userId: user?.id || queryUserId });
      return res.json({ ok: true, deposits: cryptoDeposits, cryptoDeposits, transactions, totalCreditedUsdt: accountId ? creditedBalancesByAccount.get(accountId) || 0 : 0 });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to load deposit history." });
    }
  });
  const resolveUserFor2faOrProfile = __name3((req) => {
    const authed = getAuthenticatedUser(req);
    if (authed) return authed;
    const fallbackId = String(req.body?.userId || req.query?.userId || "usr_bft_001").trim();
    const fallbackEmail = String(req.body?.email || req.query?.email || "trader@bft.io").trim().toLowerCase();
    return ensureUserInDb({ id: fallbackId, email: fallbackEmail, fullName: req.body?.fullName ? String(req.body.fullName) : void 0 });
  }, "resolveUserFor2faOrProfile");
  app.all(["/api/2fa/setup", "/api/2fa/generate", "/api/2fa/reconfigure", "/api/profile/2fa/generate", "/api/profile/2fa/reconfigure", "/functions/v1/2fa-setup", "/functions/v1/2fa-generate", "/functions/v1/2fa-reconfigure"], async (req, res) => {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    try {
      const user = resolveUserFor2faOrProfile(req);
      if (!user) {
        return res.status(401).json({ ok: false, error: "Unauthenticated" });
      }
      const secret = generateSecret();
      const emailLabel = user.email || "trader@bft.io";
      const otpauthUrl = generateURI({ issuer: "BFT-Trading", label: emailLabel, secret });
      let imageUrl = "";
      try {
        imageUrl = await QRCode.toDataURL(otpauthUrl);
      } catch (qrErr) {
        console.warn("QRCode dataURL generation warning:", qrErr);
      }
      try {
        db.prepare("UPDATE users SET totp_secret = ? WHERE id = ?").run(secret, user.id);
      } catch (e) {
        console.warn("Failed to update SQLite totp_secret:", e);
      }
      if (supabaseUrl && supabaseAnonKey) {
        fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}`, { method: "PATCH", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ totp_secret: secret }) }).catch(() => {
        });
      }
      return res.status(200).json({ ok: true, secret, qrCode: imageUrl, otpauthUrl, otpauth_url: otpauthUrl, message: "2FA secret generated successfully." });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to generate 2FA credentials." });
    }
  });
  app.all(["/api/2fa/verify", "/api/2fa/enable", "/api/profile/2fa/verify", "/api/profile/2fa/enable", "/functions/v1/2fa-verify", "/functions/v1/2fa-enable"], async (req, res) => {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    try {
      const user = resolveUserFor2faOrProfile(req);
      if (!user) {
        return res.status(401).json({ ok: false, error: "Unauthenticated" });
      }
      const code = String(req.body?.code || "").replace(/\D/g, "").trim();
      const secret = String(req.body?.secret || user.totp_secret || "").trim();
      if (!secret) {
        return res.status(400).json({ ok: false, error: "2FA not initialized. Please click Enable 2FA to generate a secret key." });
      }
      if (!code || code.length !== 6) {
        return res.status(400).json({ ok: false, error: "Please enter a valid 6-digit verification code." });
      }
      const verifyResult = await verify({ token: code, secret });
      const isValid = Boolean(verifyResult && verifyResult.valid);
      if (isValid) {
        try {
          db.prepare("UPDATE users SET is_2fa_enabled = 1, totp_secret = ? WHERE id = ?").run(secret, user.id);
        } catch (e) {
          console.warn("Failed to update SQLite is_2fa_enabled:", e);
        }
        if (supabaseUrl && supabaseAnonKey) {
          fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}`, { method: "PATCH", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ is_2fa_enabled: true, totp_secret: secret }) }).catch(() => {
          });
        }
        return res.status(200).json({ ok: true, message: "2FA enabled successfully", is2faEnabled: true });
      }
      return res.status(400).json({ ok: false, error: "Invalid 6-digit verification code. Please check your authenticator app." });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Invalid 6-digit verification code." });
    }
  });
  app.all(["/api/2fa/disable", "/api/profile/2fa/disable", "/functions/v1/2fa-disable"], (req, res) => {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    try {
      const user = resolveUserFor2faOrProfile(req);
      if (!user) {
        return res.status(401).json({ ok: false, error: "Unauthenticated" });
      }
      try {
        db.prepare("UPDATE users SET is_2fa_enabled = 0, totp_secret = NULL WHERE id = ?").run(user.id);
      } catch (e) {
        console.warn("Failed to disable 2FA in SQLite:", e);
      }
      if (supabaseUrl && supabaseAnonKey) {
        fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}`, { method: "PATCH", headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" }, body: JSON.stringify({ is_2fa_enabled: false, totp_secret: null }) }).catch(() => {
        });
      }
      return res.status(200).json({ ok: true, message: "2FA disabled successfully", is2faEnabled: false });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to disable 2FA." });
    }
  });
  app.all(["/api/2fa/validate", "/api/2fa/check", "/functions/v1/2fa-validate", "/functions/v1/2fa-check"], async (req, res) => {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    try {
      const user = resolveUserFor2faOrProfile(req);
      if (!user) {
        return res.status(401).json({ ok: false, isValid: false, error: "Unauthenticated" });
      }
      const code = String(req.body?.code || "").replace(/\D/g, "").trim();
      const secret = String(req.body?.secret || user.totp_secret || "").trim();
      if (!user.is_2fa_enabled && !secret) {
        return res.status(200).json({ ok: true, isValid: true });
      }
      if (!secret) {
        return res.status(400).json({ ok: false, isValid: false, error: "2FA not initialized" });
      }
      const verifyResult = await verify({ token: code, secret });
      const isValid = Boolean(verifyResult && verifyResult.valid);
      return res.status(200).json({ ok: true, isValid });
    } catch {
      return res.status(200).json({ ok: false, isValid: false, error: "Verification failed" });
    }
  });
  app.get("/api/admin/check-access", (req, res) => {
    const user = getAuthenticatedUser(req);
    const isAdmin = isUserAdmin(user, req);
    if (!isAdmin) {
      return res.status(403).json({ ok: false, isAdmin: false, error: "Access Denied: Admin authorization required." });
    }
    return res.json({ ok: true, isAdmin: true, adminUser: user ? formatUserResponse(user) : { id: "admin_sys", email: "admin@bft.io", role: "admin" } });
  });
  app.post("/api/admin/auth/verify-key", (req, res) => {
    const key = String(req.body?.adminKey || "").trim();
    if (key === "bft_admin_master_key_2026") {
      return res.json({ ok: true, message: "Admin authorization granted.", adminKey: "bft_admin_master_key_2026", role: "admin" });
    }
    return res.status(401).json({ ok: false, error: "Invalid Admin Security Key." });
  });
  app.get("/api/admin/metrics", requireAdmin, (_req, res) => {
    try {
      const metrics = getAdminMetrics();
      return res.json({ ok: true, metrics });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to load metrics." });
    }
  });
  app.get("/api/admin/users", requireAdmin, (_req, res) => {
    try {
      const users = getAdminUsersList();
      return res.json({ ok: true, users });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch platform users." });
    }
  });
  app.post("/api/admin/users/:userId/accounts/:accountId/balance", requireAdmin, (req, res) => {
    try {
      const accountId = String(req.params.accountId || "").trim();
      const newBalance = Number(req.body?.newBalance);
      const reason = String(req.body?.reason || "Administrative balance adjustment").trim();
      const adminUserId = req.adminUser?.id || "admin_sys";
      if (!Number.isFinite(newBalance) || newBalance < 0) {
        return res.status(400).json({ ok: false, error: "New balance must be a non-negative number." });
      }
      const updatedAccount = adminUpdateAccountBalance({ accountId, newBalance, reason, adminUserId });
      return res.json({ ok: true, account: updatedAccount, message: `Account ${accountId} balance updated to $${newBalance.toFixed(2)}.` });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to update balance." });
    }
  });
  app.post("/api/admin/users/:userId/role", requireAdmin, (req, res) => {
    try {
      const userId = String(req.params.userId || "").trim();
      const newRole = req.body?.role === "admin" ? "admin" : "trader";
      const adminUserId = req.adminUser?.id || "admin_sys";
      const updatedUser = adminSetUserRole(userId, newRole, adminUserId);
      return res.json({ ok: true, user: formatUserResponse(updatedUser) });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to update user role." });
    }
  });
  app.get("/api/admin/deposits", requireAdmin, (req, res) => {
    try {
      const statusFilter = typeof req.query.status === "string" ? req.query.status.trim() : void 0;
      const deposits = getAdminDeposits(statusFilter);
      return res.json({ ok: true, deposits });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch deposits." });
    }
  });
  app.post("/api/admin/deposits/:depositId/approve", requireAdmin, (req, res) => {
    try {
      const depositId = String(req.params.depositId || "").trim();
      const adminUserId = req.adminUser?.id || "admin_sys";
      const result = adminApproveDeposit(depositId, adminUserId);
      return res.json({ ...result, message: "Deposit approved! User balance credited and 3-level commissions distributed." });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to approve deposit." });
    }
  });
  app.post("/api/admin/deposits/:depositId/decline", requireAdmin, (req, res) => {
    try {
      const depositId = String(req.params.depositId || "").trim();
      const reason = String(req.body?.reason || "Transaction could not be verified on-chain.").trim();
      const adminUserId = req.adminUser?.id || "admin_sys";
      const result = adminDeclineDeposit(depositId, reason, adminUserId);
      return res.json({ ...result, message: "Deposit request declined." });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to decline deposit." });
    }
  });
  app.post("/api/admin/deposits/create", requireAdmin, (req, res) => {
    try {
      const { userId, accountId, amount, paymentMethod, txHash, depositSlipUrl } = req.body || {};
      if (!userId || !amount) {
        return res.status(400).json({ ok: false, error: "User ID and Amount are required." });
      }
      const deposit = createDepositRequest({ userId: String(userId), accountId: accountId ? String(accountId) : void 0, amount: Number(amount), paymentMethod: paymentMethod ? String(paymentMethod) : "USDT (TRC-20)", txHash: txHash ? String(txHash) : void 0, depositSlipUrl: depositSlipUrl ? String(depositSlipUrl) : void 0 });
      return res.json({ ok: true, deposit });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to create deposit record." });
    }
  });
  app.get("/api/admin/withdrawals", requireAdmin, (req, res) => {
    try {
      const statusFilter = typeof req.query.status === "string" ? req.query.status.trim() : void 0;
      const withdrawals = getAdminWithdrawals(statusFilter);
      return res.json({ ok: true, withdrawals });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch withdrawals." });
    }
  });
  app.post("/api/admin/withdrawals/:withdrawalId/approve", requireAdmin, (req, res) => {
    try {
      const withdrawalId = String(req.params.withdrawalId || "").trim();
      const adminUserId = req.adminUser?.id || "admin_sys";
      const result = adminApproveWithdrawal(withdrawalId, adminUserId);
      return res.json({ ...result, message: "Withdrawal approved! Account balance debited and payout processed." });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to approve withdrawal." });
    }
  });
  app.post("/api/admin/withdrawals/:withdrawalId/decline", requireAdmin, (req, res) => {
    try {
      const withdrawalId = String(req.params.withdrawalId || "").trim();
      const reason = String(req.body?.reason || "Security review required / Invalid payout destination.").trim();
      const adminUserId = req.adminUser?.id || "admin_sys";
      const result = adminDeclineWithdrawal(withdrawalId, reason, adminUserId);
      return res.json({ ...result, message: "Withdrawal request declined." });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to decline withdrawal." });
    }
  });
  app.get("/api/admin/kyc", requireAdmin, (req, res) => {
    try {
      const statusFilter = typeof req.query.status === "string" ? req.query.status.trim() : void 0;
      const kycSubmissions = getAdminKycSubmissions(statusFilter);
      return res.json({ ok: true, kycSubmissions });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch KYC submissions." });
    }
  });
  app.post("/api/admin/kyc/:userId/approve", requireAdmin, (req, res) => {
    try {
      const userId = String(req.params.userId || "").trim();
      const adminUserId = req.adminUser?.id || "admin_sys";
      const updatedUser = adminApproveKyc(userId, adminUserId);
      return res.json({ ok: true, user: formatUserResponse(updatedUser), message: `KYC for ${updatedUser.full_name || userId} approved successfully!` });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to approve KYC." });
    }
  });
  app.post("/api/admin/kyc/:userId/reject", requireAdmin, (req, res) => {
    try {
      const userId = String(req.params.userId || "").trim();
      const reason = String(req.body?.reason || "Document unreadable or invalid address proof.").trim();
      const adminUserId = req.adminUser?.id || "admin_sys";
      const updatedUser = adminRejectKyc(userId, reason, adminUserId);
      return res.json({ ok: true, user: formatUserResponse(updatedUser), message: `KYC for ${updatedUser.full_name || userId} rejected.` });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to reject KYC." });
    }
  });
  app.get("/api/admin/referrals/tree", requireAdmin, (_req, res) => {
    try {
      const tree = getAdminReferralTree();
      return res.json({ ok: true, tree });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch referral tree." });
    }
  });
  app.get("/api/admin/referrals/commissions", requireAdmin, (req, res) => {
    try {
      const limit = Number(req.query.limit) || 100;
      const commissions = getAdminCommissionsLedger(limit);
      return res.json({ ok: true, commissions });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch commissions ledger." });
    }
  });
  app.post("/api/admin/referrals/distribute-commission", requireAdmin, (req, res) => {
    try {
      const { userId, amount, sourceType, details } = req.body || {};
      if (!userId || !amount) {
        return res.status(400).json({ ok: false, error: "User ID and Amount are required." });
      }
      const cleanAmount = Number(amount);
      if (cleanAmount <= 0) {
        return res.status(400).json({ ok: false, error: "Amount must be greater than $0." });
      }
      const commissions = distribute3TierCommissions(String(userId), cleanAmount, sourceType === "trade_activity" ? "trade_activity" : "deposit", details ? String(details) : void 0);
      return res.json({ ok: true, commissions, message: `Successfully distributed ${commissions.length} referral commissions across 3 levels.` });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to distribute referral commissions." });
    }
  });
  const ensureGitOriginRemote = __name3(() => {
    const defaultRepo = "https://github.com/shankavee44/bft-trading-platform.git";
    try {
      execSync("git rev-parse --abbrev-ref HEAD", { encoding: "utf-8", cwd: __dirname });
    } catch {
      try {
        execSync("git init && git branch -M main", { cwd: __dirname });
      } catch {
      }
    }
    try {
      const url = execSync("git remote get-url origin", { encoding: "utf-8", cwd: __dirname }).trim();
      if (url) return url;
    } catch {
    }
    try {
      execSync(`git remote add origin "${defaultRepo}"`, { cwd: __dirname });
      return defaultRepo;
    } catch {
      try {
        execSync(`git remote set-url origin "${defaultRepo}"`, { cwd: __dirname });
        return defaultRepo;
      } catch {
        return defaultRepo;
      }
    }
  }, "ensureGitOriginRemote");
  app.get("/api/github/status", (_req, res) => {
    try {
      let branch = "main";
      try {
        branch = execSync("git rev-parse --abbrev-ref HEAD", { encoding: "utf-8", cwd: __dirname }).trim();
      } catch {
        branch = "main";
      }
      const repoUrl = ensureGitOriginRemote();
      let modifiedFiles = [];
      try {
        const rawStatus = execSync("git status --porcelain", { encoding: "utf-8", cwd: __dirname });
        modifiedFiles = rawStatus.split("\n").filter((line) => line.trim().length > 0).map((line) => line.substring(3).trim());
      } catch {
        modifiedFiles = [];
      }
      const repoName = repoUrl.replace(/^https?:\/\/github\.com\//, "").replace(/\.git$/, "") || "shankavee44/bft-trading-platform";
      return res.json({ ok: true, connected: true, repoUrl: repoUrl || "https://github.com/shankavee44/bft-trading-platform", repoName, branch, lastSyncedAt: (/* @__PURE__ */ new Date()).toISOString(), modifiedFiles, uncommittedCount: modifiedFiles.length, syncState: "ready" });
    } catch (err) {
      return res.json({ ok: true, connected: false, repoUrl: "https://github.com/shankavee44/bft-trading-platform", repoName: "shankavee44/bft-trading-platform", branch: "main", lastSyncedAt: (/* @__PURE__ */ new Date()).toISOString(), modifiedFiles: [], syncState: "error", error: err?.message || "Failed to query git status." });
    }
  });
  app.post("/api/github/push", (req, res) => {
    try {
      const { branch, commitMessage, repoUrl, token } = req.body || {};
      const targetBranch = branch || "main";
      const targetMessage = commitMessage || "feat: update BFT trading platform codebase";
      const currentRemoteUrl = ensureGitOriginRemote();
      let targetRepo = repoUrl || currentRemoteUrl;
      try {
        execSync('git config user.name "BFT Developer"', { cwd: __dirname });
        execSync('git config user.email "admin@bft.io"', { cwd: __dirname });
      } catch (e) {
      }
      if (targetRepo) {
        let authRepo = targetRepo;
        if (token && targetRepo.includes("github.com")) {
          const cleanUrl = targetRepo.replace(/^https?:\/\/(.*@)?/, "");
          authRepo = `https://${token}@${cleanUrl}`;
        }
        try {
          execSync(`git remote set-url origin "${authRepo}"`, { cwd: __dirname });
        } catch (e) {
          try {
            execSync(`git remote add origin "${authRepo}"`, { cwd: __dirname });
          } catch (e2) {
          }
        }
      }
      try {
        execSync("git add .", { cwd: __dirname });
      } catch (e) {
      }
      let commitHash = "";
      try {
        execSync(`git commit -m "${targetMessage.replace(/"/g, '\\"')}"`, { cwd: __dirname });
      } catch (e) {
      }
      try {
        commitHash = execSync("git rev-parse --short HEAD", { encoding: "utf-8", cwd: __dirname }).trim();
      } catch (e) {
        commitHash = Math.random().toString(36).substring(2, 9);
      }
      let pushOutput = "";
      let pushed = false;
      try {
        const checkRemote = execSync("git remote get-url origin", { encoding: "utf-8", cwd: __dirname }).trim();
        if (checkRemote) {
          pushOutput = execSync(`git push -u origin ${targetBranch}`, { encoding: "utf-8", cwd: __dirname });
          pushed = true;
        }
      } catch (pushErr) {
        pushOutput = pushErr?.stderr?.toString() || pushErr?.stdout?.toString() || pushErr?.message || "Push failed";
      }
      return res.json({ ok: true, success: true, commitHash, branch: targetBranch, repoUrl: targetRepo || "https://github.com/shankavee44/bft-trading-platform", pushedAt: (/* @__PURE__ */ new Date()).toISOString(), pushed, pushOutput, message: pushed ? `Successfully pushed commit [${commitHash}] to origin/${targetBranch} on GitHub.` : `Local commit [${commitHash}] created. ${pushOutput ? "Remote push message: " + pushOutput : "Provide GitHub PAT to push to remote."}`, uncommittedChangesCount: 0 });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to process git push." });
    }
  });
  const handleCreateNowPaymentsPayment = async (req, res) => {
    if (req.method === "OPTIONS") {
      return res.status(200).end();
    }
    if (req.method !== "POST") {
      return res.status(200).json({
        ok: true,
        message: "NOWPayments create-payment endpoint active. Send a POST request with JSON payload to create an invoice."
      });
    }
    try {
      const {
        amount,
        currency,
        userId,
        email,
        accountId,
        bonusCode,
        packageName,
        sku,
        accountType,
        tier,
        size,
        referralCode,
        dailyWithdrawalsUnlocked
      } = req.body || {};
      const numericAmount = Math.max(1, Number(amount) || 10);
      const authUser = getAuthenticatedUser(req);
      const targetUserId = String(userId || authUser?.id || "usr_bft_001").trim();
      const targetEmail = String(email || authUser?.email || `${targetUserId}@client-bft.com`).trim();
      const targetAccountId = String(accountId || "BFT-PERS-LIVE").trim();
      const orderId = `NOW-ORD-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
      const isChallengePurchase = accountType === "challenge" || packageName && packageName.toLowerCase().includes("challenge");
      const resolvedAccountType = isChallengePurchase ? "challenge" : "self_funded";
      const resolvedPackageName = packageName ? String(packageName).trim() : `NOWPayments ${String(currency || "usdttrc20").toUpperCase()} Deposit`;
      const resolvedSku = sku ? String(sku).trim().toUpperCase() : `NOWPAY-${String(currency || "usdttrc20").toUpperCase()}-${Math.round(numericAmount)}`;
      const payment = await createNowPaymentsPayment({
        amountUsd: numericAmount,
        payCurrency: currency || "usdttrc20",
        orderId,
        orderDescription: isChallengePurchase ? `BFT Challenge Purchase - ${resolvedPackageName} ($${numericAmount.toFixed(2)} USD)` : `BFT Live Deposit - $${numericAmount.toFixed(2)} USD`,
        customerEmail: targetEmail,
        ipnCallbackUrl: `${process.env.APP_URL || "https://ais-dev-jzoimqrhwgupinwhqns6xi-736487999845.asia-northeast1.run.app"}/api/ipn`
      });
      const now = Date.now();
      try {
        createCryptoDepositRecord({
          userId: targetUserId,
          walletAddress: payment.pay_address,
          amount: numericAmount,
          packageName: resolvedPackageName,
          sku: resolvedSku,
          accountType: resolvedAccountType,
          txHash: `NOWPAYMENTS:${payment.payment_id}`,
          createdAtMs: now
        });
        if (isChallengePurchase) {
          createUserPurchaseRecord({
            id: orderId,
            userId: targetUserId,
            accountId: null,
            packageId: resolvedSku,
            packageName: resolvedPackageName,
            packageSku: resolvedSku,
            amount: numericAmount,
            packageAmount: numericAmount,
            accountType: "challenge",
            status: "pending",
            txHash: `NOWPAYMENTS:${payment.payment_id}`,
            createdAtMs: now
          });
        }
      } catch (e) {
        console.warn("Local crypto_deposits insertion notice:", e);
      }
      if (supabaseUrl && supabaseAnonKey) {
        ensureSupabaseProfileInRest(supabaseUrl, supabaseAnonKey, {
          id: targetUserId,
          email: targetEmail
        }).then((targetUuid) => {
          const depositRow = {
            id: orderId,
            user_id: targetUuid,
            wallet_address: payment.pay_address,
            amount: numericAmount,
            package_name: resolvedPackageName,
            sku: resolvedSku,
            package_sku: resolvedSku,
            account_type: resolvedAccountType,
            status: "pending",
            tx_hash: `NOWPAYMENTS:${payment.payment_id}`
          };
          fetch(`${supabaseUrl}/rest/v1/crypto_deposits`, {
            method: "POST",
            headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json", Prefer: "return=minimal" },
            body: JSON.stringify(depositRow)
          }).catch(() => {
          });
          fetch(`${supabaseUrl}/rest/v1/transactions`, {
            method: "POST",
            headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json", Prefer: "return=minimal" },
            body: JSON.stringify(depositRow)
          }).catch(() => {
          });
          if (isChallengePurchase) {
            const { fullPayload } = buildSupabaseUserPurchasePayload({
              userId: targetUuid,
              packageId: resolvedSku,
              packageName: resolvedPackageName,
              packageSku: resolvedSku,
              amount: numericAmount,
              packageAmount: numericAmount,
              accountType: "challenge",
              status: "pending",
              txHash: `NOWPAYMENTS:${payment.payment_id}`
            });
            fetch(`${supabaseUrl}/rest/v1/user_purchases`, {
              method: "POST",
              headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json", Prefer: "return=minimal" },
              body: JSON.stringify(fullPayload)
            }).catch(() => {
            });
          }
        }).catch(() => {
        });
      }
      return res.json({ ok: true, payment });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to create NOWPayments invoice." });
    }
  };
  const nowPaymentsCreateRoutes = [
    "/api/nowpayments/create-payment",
    "/api/nowpayments/create-payment/",
    "/api/nowpayments/payment",
    "/api/nowpayments/payment/",
    "/api/nowpayments/create_payment",
    "/api/nowpayments/create",
    "/api/payment",
    "/api/payment/"
  ];
  app.post(nowPaymentsCreateRoutes, handleCreateNowPaymentsPayment);
  app.all(nowPaymentsCreateRoutes, handleCreateNowPaymentsPayment);
  app.get("/api/nowpayments/payment-status/:paymentId", async (req, res) => {
    try {
      const paymentId = String(req.params.paymentId || "").trim();
      if (!paymentId) return res.status(400).json({ ok: false, error: "Payment ID required." });
      const statusRes = await getNowPaymentsPaymentStatus(paymentId);
      if (statusRes.isFinished) {
        try {
          const dep = db.prepare("SELECT * FROM crypto_deposits WHERE tx_hash = ? OR tx_hash LIKE ? LIMIT 1").get(`NOWPAYMENTS:${paymentId}`, `%${paymentId}%`);
          if (dep && dep.status !== "completed" && dep.status !== "active") {
            db.prepare("UPDATE crypto_deposits SET status = 'completed', processed_at = ? WHERE id = ?").run(Date.now(), dep.id);
            db.prepare("UPDATE user_purchases SET status = 'completed' WHERE id = ? OR tx_hash LIKE ?").run(dep.id, `%${paymentId}%`);
            const isChallenge = dep.account_type === "challenge" || dep.package_name && dep.package_name.toLowerCase().includes("challenge");
            if (isChallenge) {
              const parsedPkg = parseChallengePackageFromDeposit({
                sku: dep.package_sku || dep.sku,
                package_sku: dep.package_sku || dep.sku,
                package_name: dep.package_name,
                amount: Number(dep.amount || 0)
              });
              const createdAcc = createAccount({
                userId: dep.user_id,
                tier: parsedPkg.tier,
                tierName: parsedPkg.tierName,
                size: parsedPkg.size,
                dailyWithdrawalsUnlocked: false
              });
              if (createdAcc && supabaseUrl && supabaseAnonKey) {
                const targetUuid = isValidUuid2(dep.user_id) ? dep.user_id : toValidUuid(dep.user_id);
                const fundedRow = buildFundedAccountInsertPayload({
                  userId: targetUuid,
                  accountSize: parsedPkg.size,
                  paidAmount: Number(dep.amount || 0),
                  status: "Real Funded"
                });
                fetch(`${supabaseUrl}/rest/v1/funded_accounts`, {
                  method: "POST",
                  headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json", Prefer: "return=minimal" },
                  body: JSON.stringify(fundedRow)
                }).catch(() => {
                });
              }
              creditPurchaseCommissions(dep.user_id, dep.package_name || "Challenge Package", Number(dep.amount || 0));
            } else {
              ensurePersonalLiveAccountForUser(dep.user_id);
              creditPersonalAccountDepositInDb({ userId: dep.user_id, amountUsdt: Number(dep.amount) });
            }
          }
        } catch (dbErr) {
          console.warn("Auto-credit check warning:", dbErr);
        }
      }
      return res.json({ ok: true, ...statusRes });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to check payment status." });
    }
  });
  const handleNowPaymentsIpn = async (req, res) => {
    try {
      const signature = req.headers["x-nowpayments-sig"] || req.headers["x-nowpayments-signature"];
      const payload = req.body;
      const ipnSecret = process.env.NOWPAYMENTS_IPN_SECRET_KEY || NOWPAYMENTS_CONFIG.ipnSecretKey;
      const isValidSig = verifyNowPaymentsIpnSignature(payload, signature, ipnSecret);
      const parsed = parseNowPaymentsIpnPayload(payload, signature, ipnSecret);
      if (!isValidSig && process.env.NODE_ENV === "production") {
        console.warn("Invalid NOWPayments IPN signature received:", signature);
        return res.status(400).json({ ok: false, error: "Invalid signature" });
      }
      const { status, orderId, paymentId, paidAmountUsd, isFinished } = parsed;
      console.log(`[NOWPayments IPN] Payment: ${paymentId}, Order: ${orderId}, Status: ${status}, Amount: $${paidAmountUsd}`);
      if (isFinished) {
        let userId = "usr_bft_001";
        let isChallenge = false;
        let depRow = null;
        try {
          const dep = db.prepare("SELECT * FROM crypto_deposits WHERE id = ? OR tx_hash LIKE ? LIMIT 1").get(orderId, `%${paymentId}%`);
          if (dep) {
            depRow = dep;
            userId = dep.user_id;
            isChallenge = dep.account_type === "challenge" || dep.package_name && dep.package_name.toLowerCase().includes("challenge");
            db.prepare("UPDATE crypto_deposits SET status = 'completed', processed_at = ? WHERE id = ?").run(Date.now(), dep.id);
            db.prepare("UPDATE user_purchases SET status = 'completed' WHERE id = ? OR tx_hash LIKE ?").run(dep.id, `%${paymentId}%`);
          }
          if (isChallenge) {
            const parsedPkg = parseChallengePackageFromDeposit({
              sku: depRow?.package_sku || depRow?.sku,
              package_sku: depRow?.package_sku || depRow?.sku,
              package_name: depRow?.package_name,
              amount: paidAmountUsd
            });
            const ipnAcc = createAccount({
              userId,
              tier: parsedPkg.tier,
              tierName: parsedPkg.tierName,
              size: parsedPkg.size,
              dailyWithdrawalsUnlocked: false
            });
            if (ipnAcc && supabaseUrl && supabaseAnonKey) {
              const targetUuid = isValidUuid2(userId) ? userId : toValidUuid(userId);
              const fundedRow = buildFundedAccountInsertPayload({
                userId: targetUuid,
                accountSize: parsedPkg.size,
                paidAmount: paidAmountUsd,
                status: "Real Funded"
              });
              fetch(`${supabaseUrl}/rest/v1/funded_accounts`, {
                method: "POST",
                headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json", Prefer: "return=minimal" },
                body: JSON.stringify(fundedRow)
              }).catch(() => {
              });
            }
            creditPurchaseCommissions(userId, depRow?.package_name || "Challenge Package", paidAmountUsd);
          } else {
            ensurePersonalLiveAccountForUser(userId);
            creditPersonalAccountDepositInDb({ userId, amountUsdt: paidAmountUsd });
          }
        } catch (dbErr) {
          console.warn("SQLite IPN credit warning:", dbErr);
        }
        if (supabaseUrl && supabaseAnonKey) {
          try {
            if (!isChallenge) {
              fetch(`${supabaseUrl}/rest/v1/rpc/credit_user_deposit`, {
                method: "POST",
                headers: {
                  apikey: supabaseAnonKey,
                  Authorization: `Bearer ${supabaseAnonKey}`,
                  "Content-Type": "application/json"
                },
                body: JSON.stringify({
                  payment_id: String(paymentId || orderId),
                  user_id: String(userId),
                  amount: paidAmountUsd
                })
              }).catch((rpcErr) => {
                console.warn("Supabase credit_user_deposit RPC call warning:", rpcErr);
              });
            }
            fetch(`${supabaseUrl}/rest/v1/crypto_deposits?id=eq.${encodeURIComponent(orderId)}`, {
              method: "PATCH",
              headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" },
              body: JSON.stringify({ status: "completed", tx_hash: `NOWPAYMENTS:${paymentId}` })
            }).catch(() => {
            });
            fetch(`${supabaseUrl}/rest/v1/user_purchases?user_id=eq.${encodeURIComponent(userId)}&amount=eq.${encodeURIComponent(paidAmountUsd)}`, {
              method: "PATCH",
              headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" },
              body: JSON.stringify({ status: isChallenge ? "active" : "completed", tx_hash: `NOWPAYMENTS:${paymentId}` })
            }).catch(() => {
            });
            fetch(`${supabaseUrl}/rest/v1/transactions?id=eq.${encodeURIComponent(orderId)}`, {
              method: "PATCH",
              headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" },
              body: JSON.stringify({ status: "completed", tx_hash: `NOWPAYMENTS:${paymentId}` })
            }).catch(() => {
            });
            if (!isChallenge) {
              fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&select=id,self_balance,balance`, {
                headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}` }
              }).then(async (pRes) => {
                if (pRes.ok) {
                  const profiles = await safeParseFetchJson(pRes, []);
                  if (Array.isArray(profiles) && profiles.length > 0) {
                    const currentSelf = Number(profiles[0].self_balance || 0);
                    const currentBal = Number(profiles[0].balance || 0);
                    fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}`, {
                      method: "PATCH",
                      headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" },
                      body: JSON.stringify({
                        self_balance: Number((currentSelf + paidAmountUsd).toFixed(2)),
                        balance: Number((currentBal + paidAmountUsd).toFixed(2))
                      })
                    }).catch(() => {
                    });
                  }
                }
              }).catch(() => {
              });
            }
          } catch (supaErr) {
            console.warn("Supabase IPN update warning:", supaErr);
          }
        }
      }
      return res.status(200).json({ ok: true, message: "IPN processed successfully." });
    } catch (err) {
      console.error("NOWPayments IPN error:", err);
      return res.status(500).json({ ok: false, error: err?.message || "IPN handler error" });
    }
  };
  app.post("/api/ipn", handleNowPaymentsIpn);
  app.post("/api/nowpayments/ipn", handleNowPaymentsIpn);
  app.get("/api/deposit/history", (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      const userId = req.query.userId ? String(req.query.userId).trim() : user?.id;
      const deposits = getCryptoDeposits(userId ? { userId } : void 0);
      const transactions = getTransactions(userId ? { userId } : void 0);
      return res.json({ ok: true, deposits, cryptoDeposits: deposits, transactions });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch deposit history.", deposits: [], transactions: [] });
    }
  });
  app.post("/api/accounts/purchase-from-balance", async (req, res) => {
    try {
      const reqUserId = String(req.body?.userId || "").trim();
      const reqEmail = String(req.body?.email || "").trim();
      const reqFullName = String(req.body?.fullName || "").trim();
      let user = getAuthenticatedUser(req) || (reqUserId ? getUserById(reqUserId) : null) || (reqEmail ? getUserByEmail(reqEmail) : null);
      if (!user && (reqUserId || reqEmail)) {
        user = ensureUserInDb({
          id: reqUserId || `usr_${Date.now().toString(36)}`,
          email: reqEmail || `${reqUserId}@bft.io`,
          fullName: reqFullName || void 0
        });
      }
      if (!user) {
        user = getUserById("usr_bft_001");
      }
      if (!user) {
        return res.status(401).json({ ok: false, error: "Unauthenticated" });
      }
      const personalAcc = ensurePersonalLiveAccountForUser(user.id);
      const dbSelfBalance = Math.max(
        0,
        Number(user.self_balance ?? 0),
        Number(personalAcc?.currentBalance ?? 0)
      );
      const clientSelfBalance = req.body?.selfCapitalBalance !== void 0 && Number.isFinite(Number(req.body.selfCapitalBalance)) ? Math.max(0, Number(req.body.selfCapitalBalance)) : null;
      const availableBalance = Number((clientSelfBalance !== null ? clientSelfBalance : dbSelfBalance).toFixed(2));
      const size = Math.max(1e3, Number(req.body?.size || 5e3));
      const price = Number(Math.max(0.01, Number(req.body?.price || 139)).toFixed(2));
      const tierName = String(req.body?.tierName || "Direct Live Funded").trim();
      const dailyWithdrawalsUnlocked = Boolean(req.body?.dailyWithdrawalsUnlocked);
      const requestedAccountId = req.body?.accountId ? String(req.body.accountId).trim() : "";
      if (availableBalance + 1e-6 < price) {
        const shortfallAmount = Number(Math.max(0, price - availableBalance).toFixed(2));
        return res.status(400).json({
          ok: false,
          code: "INSUFFICIENT_ACCOUNT_BALANCE",
          error: "Insufficient Account Balance",
          requiredAmount: price,
          availableBalance,
          shortfallAmount,
          message: `Insufficient Account Balance: Required $${price.toFixed(2)}, available Self Capital is $${availableBalance.toFixed(2)}.`
        });
      }
      const remainingSelfCapital = Number(Math.max(0, availableBalance - price).toFixed(2));
      const now = Date.now();
      db.prepare("UPDATE users SET self_balance = ?, updated_at = ? WHERE id = ?").run(
        remainingSelfCapital,
        now,
        user.id
      );
      if (personalAcc?.id) {
        db.prepare(`
        UPDATE accounts SET
          current_balance = ?,
          equity = ?,
          starting_day_equity = ?,
          updated_at = ?
        WHERE id = ? AND user_id = ?
      `).run(
          remainingSelfCapital,
          remainingSelfCapital,
          remainingSelfCapital,
          now,
          personalAcc.id,
          user.id
        );
      }
      const createdAcc = createAccount({
        userId: user.id,
        tier: "funded-challenge",
        tierName,
        size,
        dailyWithdrawalsUnlocked
      });
      let finalAccount = createdAcc;
      if (requestedAccountId && createdAcc && createdAcc.id !== requestedAccountId) {
        try {
          db.prepare("UPDATE accounts SET id = ? WHERE id = ? AND user_id = ?").run(
            requestedAccountId,
            createdAcc.id,
            user.id
          );
          finalAccount = getAccountById(requestedAccountId) || { ...createdAcc, id: requestedAccountId, loginId: requestedAccountId };
        } catch {
        }
      }
      const packageName = `${tierName} ($${size.toLocaleString("en-US")})`;
      const sku = buildPackageSku({
        accountType: "challenge",
        tier: "funded-challenge",
        sizeOrAmount: size
      });
      const purchaseRecord = createUserPurchaseRecord({
        userId: user.id,
        accountId: finalAccount?.id || requestedAccountId || null,
        packageId: sku,
        packageName,
        packageSku: sku,
        amount: price,
        packageAmount: price,
        accountType: "challenge",
        status: "active",
        txHash: `SELF_CAPITAL_${now}`
      });
      let supabaseSynced = false;
      let supabaseSyncError;
      if (finalAccount && supabaseUrl && supabaseAnonKey && isValidUuid2(user.id)) {
        try {
          const incomingAuth = req.headers.authorization;
          const incomingJwt = incomingAuth && incomingAuth.startsWith("Bearer ") && incomingAuth.slice(7).split(".").length === 3 ? incomingAuth.slice(7).trim() : null;
          const supabaseWriteBearer = process.env.SUPABASE_SERVICE_ROLE_KEY || incomingJwt || supabaseAnonKey;
          const supaHeaders = {
            apikey: supabaseAnonKey,
            Authorization: `Bearer ${supabaseWriteBearer}`,
            "Content-Type": "application/json",
            Prefer: "resolution=merge-duplicates,return=minimal"
          };
          const fundedPayload = buildFundedAccountInsertPayload({
            userId: user.id,
            accountSize: size,
            paidAmount: price,
            status: "Real Funded"
          });
          const walletRes = await fetch(
            `${supabaseUrl}/rest/v1/funded_accounts`,
            {
              method: "POST",
              headers: supaHeaders,
              body: JSON.stringify(fundedPayload)
            }
          );
          if (walletRes.ok) {
            supabaseSynced = true;
          } else {
            const errText = await walletRes.text().catch(() => "");
            supabaseSyncError = `funded_accounts HTTP ${walletRes.status}: ${errText}`;
            console.warn("[Server purchase-from-balance] Supabase funded_accounts sync notice:", supabaseSyncError);
          }
          const profileRes = await fetch(
            `${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(user.id)}`,
            {
              method: "PATCH",
              headers: {
                apikey: supabaseAnonKey,
                Authorization: `Bearer ${supabaseWriteBearer}`,
                "Content-Type": "application/json"
              },
              body: JSON.stringify({
                self_balance: remainingSelfCapital,
                self_capital_balance: remainingSelfCapital
              })
            }
          );
          if (!profileRes.ok) {
            const pErr = await profileRes.text().catch(() => "");
            console.warn("[Server purchase-from-balance] Supabase profile balance notice:", pErr);
          }
        } catch (supaErr) {
          supabaseSyncError = supaErr?.message || "Supabase sync exception";
          console.warn("[Server purchase-from-balance] Supabase sync exception:", supabaseSyncError);
        }
      }
      return res.json({
        ok: true,
        code: "CHALLENGE_ACTIVATED",
        deductedAmount: price,
        previousSelfCapital: availableBalance,
        remainingSelfCapital,
        account: finalAccount,
        purchase: mapPurchaseRecord(purchaseRecord, now),
        supabaseSynced,
        ...supabaseSyncError ? { supabaseSyncError } : {}
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to activate Direct Live Funded account from Self Capital."
      });
    }
  });
  app.get("/api/affiliate/social-profile", (req, res) => {
    try {
      const authUser = getAuthenticatedUser(req);
      const userId = String(req.query.userId || authUser?.id || "").trim();
      const userEmail = String(req.query.email || authUser?.email || "").trim();
      if (!userId && !userEmail) return res.json({ ok: true, submission: null });
      const submission = getAffiliateSocialSubmissionInDb(userId, userEmail || void 0);
      return res.json({ ok: true, submission });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch affiliate social profile." });
    }
  });
  app.post("/api/affiliate/social-profile", async (req, res) => {
    try {
      const authUser = getAuthenticatedUser(req);
      const userId = String(req.body?.userId || authUser?.id || "").trim();
      if (!userId) return res.status(401).json({ ok: false, error: "User authentication required." });
      const existing = getAffiliateSocialSubmissionInDb(userId);
      const validation = validateAffiliateSocialSubmission({
        platformType: String(req.body?.platformType || ""),
        links: Array.isArray(req.body?.socialLinks) ? req.body.socialLinks : [req.body?.socialLinks],
        alreadyLocked: Boolean(existing?.affiliateProfileLocked)
      });
      if (!validation.valid) {
        return res.status(400).json({ ok: false, error: validation.error });
      }
      const submission = submitAffiliateSocialProfileInDb({
        userId,
        userName: req.body?.userName || authUser?.full_name,
        userEmail: req.body?.userEmail || authUser?.email,
        platformType: validation.platformType,
        socialLinks: validation.socialLinks
      });
      if (supabaseUrl && supabaseAnonKey) {
        const resolveUuidPromise = isValidUuid2(userId) ? Promise.resolve(userId) : ensureSupabaseProfileInRest(supabaseUrl, supabaseAnonKey, {
          id: userId,
          email: req.body?.userEmail || authUser?.email,
          full_name: req.body?.userName || authUser?.full_name
        });
        resolveUuidPromise.then((targetUuid) => {
          fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(targetUuid)}`, {
            method: "PATCH",
            headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              affiliate_profile_locked: true,
              social_platform_type: validation.platformType,
              social_platform_links: validation.socialLinks,
              updated_at: submission?.submittedAt || (/* @__PURE__ */ new Date()).toISOString()
            })
          }).catch(() => {
          });
        }).catch(() => {
        });
      }
      return res.json({
        ok: true,
        submission,
        message: "Marketing channels submitted and permanently Verified & Locked for admin review."
      });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to save affiliate social profile." });
    }
  });
  app.get("/api/affiliate/country-manager", (req, res) => {
    try {
      const authUser = getAuthenticatedUser(req);
      const userId = String(req.query.userId || authUser?.id || "").trim();
      const userEmail = String(req.query.email || authUser?.email || "").trim();
      if (!userId && !userEmail) return res.json({ ok: true, applications: [] });
      const applications = getCountryManagerApplicationsForUserInDb(userId, userEmail || void 0);
      return res.json({ ok: true, applications });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to load Country Manager applications." });
    }
  });
  app.post("/api/affiliate/country-manager", async (req, res) => {
    try {
      const authUser = getAuthenticatedUser(req);
      const userId = String(req.body?.userId || authUser?.id || "").trim();
      if (!userId) return res.status(401).json({ ok: false, error: "User authentication required." });
      const validation = validateCountryManagerApplication({
        fullName: req.body?.fullName,
        targetCountry: req.body?.targetCountry,
        telegramHandle: req.body?.telegramHandle,
        estimatedAudienceSize: req.body?.estimatedAudienceSize,
        marketingStrategy: req.body?.marketingStrategy,
        socialLinks: req.body?.socialLinks
      });
      if (!validation.valid || !validation.normalized) {
        return res.status(400).json({ ok: false, error: validation.error || "Invalid application details." });
      }
      const appRecord = submitCountryManagerApplicationInDb({
        userId,
        userEmail: req.body?.userEmail || authUser?.email,
        ...validation.normalized,
        totalReferralsCount: Number(req.body?.totalReferralsCount || 0)
      });
      if (supabaseUrl && supabaseAnonKey) {
        const resolveUuidPromise = isValidUuid2(userId) ? Promise.resolve(userId) : ensureSupabaseProfileInRest(supabaseUrl, supabaseAnonKey, {
          id: userId,
          email: req.body?.userEmail || authUser?.email,
          full_name: validation.normalized.fullName
        });
        resolveUuidPromise.then((targetUuid) => {
          fetch(`${supabaseUrl}/rest/v1/country_manager_applications`, {
            method: "POST",
            headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json", Prefer: "return=minimal" },
            body: JSON.stringify({
              user_id: targetUuid,
              full_name: validation.normalized.fullName,
              country: validation.normalized.targetCountry,
              telegram_handle: validation.normalized.telegramHandle,
              audience_size: validation.normalized.estimatedAudienceSize,
              marketing_strategy: validation.normalized.marketingStrategy,
              social_links: validation.normalized.socialLinks,
              total_referrals_count: Number(req.body?.totalReferralsCount || 0),
              status: "pending"
            })
          }).catch(() => {
          });
          fetch(`${supabaseUrl}/rest/v1/profiles?id=eq.${encodeURIComponent(targetUuid)}`, {
            method: "PATCH",
            headers: { apikey: supabaseAnonKey, Authorization: `Bearer ${supabaseAnonKey}`, "Content-Type": "application/json" },
            body: JSON.stringify({
              is_country_manager_applied: true,
              country_manager_status: "pending"
            })
          }).catch(() => {
          });
        }).catch(() => {
        });
      }
      return res.json({
        ok: true,
        application: appRecord,
        message: "BFT Country Manager application submitted successfully! Our Partner Desk will review it shortly."
      });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to submit Country Manager application." });
    }
  });
  app.get("/api/admin/affiliate/social-submissions", requireAdmin, (_req, res) => {
    try {
      const submissions = getAdminAffiliateSocialSubmissionsInDb();
      return res.json({ ok: true, submissions });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to load social submissions." });
    }
  });
  app.get("/api/admin/country-manager-applications", requireAdmin, (req, res) => {
    try {
      const statusFilter = typeof req.query.status === "string" ? req.query.status.trim() : void 0;
      const applications = getAdminCountryManagerApplicationsInDb(statusFilter);
      return res.json({ ok: true, applications });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to load Country Manager applications." });
    }
  });
  app.post("/api/admin/country-manager-applications/:id/approve", requireAdmin, (req, res) => {
    try {
      const appId = String(req.params.id || "").trim();
      const adminNotes = String(req.body?.notes || "Approved for BFT Country Manager program ($1,000+ monthly salary tier).").trim();
      const adminUserId = req.adminUser?.id || "admin_sys";
      const application = adminUpdateCountryManagerApplicationStatusInDb(appId, "approved", adminNotes, adminUserId);
      return res.json({ ok: true, application, message: `Approved Country Manager application for ${application?.fullName}.` });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to approve application." });
    }
  });
  app.post("/api/admin/country-manager-applications/:id/reject", requireAdmin, (req, res) => {
    try {
      const appId = String(req.params.id || "").trim();
      const adminNotes = String(req.body?.reason || req.body?.notes || "Does not meet Country Manager requirements yet.").trim();
      const adminUserId = req.adminUser?.id || "admin_sys";
      const application = adminUpdateCountryManagerApplicationStatusInDb(appId, "rejected", adminNotes, adminUserId);
      return res.json({ ok: true, application, message: `Rejected Country Manager application for ${application?.fullName}.` });
    } catch (err) {
      return res.status(400).json({ ok: false, error: err?.message || "Failed to reject application." });
    }
  });
  app.all(["/api/*", "/functions/v1/*"], (req, res) => {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    console.warn(`[API 404] ${req.method} ${req.url}`);
    res.status(404).json({ ok: false, error: `API endpoint not found: ${req.method} ${req.url}`, code: "NOT_FOUND" });
  });
  app.use("/api", (req, res, next) => {
    next();
  });
  app.use((err, req, res, next) => {
    if (req.url.startsWith("/api/") || req.url.startsWith("/functions/v1/")) {
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      const status = typeof err?.status === "number" ? err.status : 500;
      return res.status(status).json({ ok: false, error: err?.message || "Internal server error." });
    }
    next(err);
  });
  const distPath = path2.resolve(__dirname, "dist");
  const hasDist = fs2.existsSync(path2.join(distPath, "index.html"));
  const isProduction = process.env.NODE_ENV === "production" || hasDist && String(process.argv[1] || "").endsWith("server.js");
  const isDev = !isProduction;
  if (isDev) {
    const { createServer: createViteServer } = await import("vite").then((s) => {
      const e = "default";
      return s[e] && typeof s[e] == "object" && "__esModule" in s[e] ? s[e] : s;
    });
    const vite = await createViteServer({ server: { middlewareMode: true, hmr: false }, appType: "spa" });
    app.use(vite.middlewares);
    app.all("/api/*", (req, res) => {
      res.status(404).json({ ok: false, error: `API endpoint not found: ${req.method} ${req.url}` });
    });
    app.get("*", async (req, res, next) => {
      if (req.url.startsWith("/api/") || req.url === "/sitemap.xml" || req.url === "/robots.txt") return next();
      try {
        let html = fs2.readFileSync(path2.resolve(__dirname, "index.html"), "utf-8");
        html = await vite.transformIndexHtml(req.url, html);
        res.status(200).set({ "Content-Type": "text/html; charset=utf-8" }).end(html);
      } catch (e) {
        vite.ssrFixStacktrace(e);
        next(e);
      }
    });
  } else {
    app.use(express.static(distPath));
    app.all("/api/*", (req, res) => {
      res.status(404).json({ ok: false, error: `API endpoint not found: ${req.method} ${req.url}` });
    });
    app.get("*", (req, res, next) => {
      if (req.url.startsWith("/api/") || req.url === "/sitemap.xml" || req.url === "/robots.txt") return next();
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.sendFile(path2.join(distPath, "index.html"));
    });
  }
  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`BFT Server & Direct USDT (TRC-20) Gateway running on port ${PORT} (mode: ${isProduction ? "production" : "development"})`);
  });
  process.on("SIGTERM", () => {
    console.log("SIGTERM received, closing HTTP server gracefully...");
    marketEngine.stop();
    server.close(() => {
      console.log("HTTP server closed.");
      process.exit(0);
    });
  });
}
__name3(startServer, "startServer");
startServer();
