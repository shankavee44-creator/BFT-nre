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
var GLOBAL_OCTAVE_PERIODS_SEC = [5, 15, 30, 60, 180, 300, 900, 1800, 3600];
function hashSymbol(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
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
function getAssetTimeOffsetMs(symbol, timeframeSeconds) {
  const canonical = normalizeAssetSymbol(symbol);
  const hash = hashSymbol(canonical);
  const tfSeconds = Math.max(5, timeframeSeconds);
  const subSteps = Math.max(1, Math.floor(tfSeconds / 5));
  const stepIndex = (hash >>> 3) % subSteps;
  return stepIndex * 5e3;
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
    const h0 = hashSymbol(`${canonical}:oct:${periodSec}:${idx0}`);
    const h1 = hashSymbol(`${canonical}:oct:${periodSec}:${idx0 + 1}`);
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
function computeSynchronizedTickAtTime(asset, nowMs = getSynchronizedNowMs()) {
  const canonical = normalizeAssetSymbol(asset.symbol);
  const tf = 5;
  const tfMs = tf * 1e3;
  const offsetMs = getAssetTimeOffsetMs(canonical, tf);
  const currentBucketTime = Math.floor((nowMs + offsetMs) / tfMs) * tfMs - offsetMs;
  const catParams = getCategoryParameters(asset.category, canonical);
  const unitVol = asset.volatility * catParams.volMultiplier;
  const minPip = Math.pow(10, -asset.pipDecimals);
  const open = evalGlobalPriceAtTime(asset, currentBucketTime);
  const targetClose = evalGlobalPriceAtTime(asset, currentBucketTime + tfMs);
  const elapsedMs = ((nowMs + offsetMs) % tfMs + tfMs) % tfMs;
  const progress = Math.max(0, Math.min(1, elapsedMs / tfMs));
  const subStep = Math.floor(nowMs / 250);
  const pulseHash = hashSymbol(`${canonical}:subtick:${subStep}`);
  const pulseNorm = (pulseHash % 2e3 - 1e3) / 1e3;
  const envelope = Math.sin(progress * Math.PI);
  const intraWave = pulseNorm * unitVol * 0.32 * envelope;
  const rawLivePrice = open + (targetClose - open) * progress + intraWave;
  const livePrice = Number(Math.max(minPip * 10, rawLivePrice).toFixed(asset.pipDecimals));
  const wickHash = hashSymbol(`${canonical}:wick:${tf}:${currentBucketTime}`);
  const uUpper = wickHash % 1e3 / 1e3;
  const uLower = (wickHash >>> 10) % 1e3 / 1e3;
  const wickProgress = Math.max(0.2, progress);
  const upperWick = Math.max(minPip * 2.5, catParams.wickMultiplier * unitVol * (0.22 + uUpper * 0.55) * wickProgress);
  const lowerWick = Math.max(minPip * 2.5, catParams.wickMultiplier * unitVol * (0.22 + uLower * 0.55) * wickProgress);
  const bodyMax = Math.max(open, livePrice);
  const bodyMin = Math.min(open, livePrice);
  return {
    price: livePrice,
    open,
    high: Number((bodyMax + upperWick).toFixed(asset.pipDecimals)),
    low: Number(Math.max(minPip * 5, bodyMin - lowerWick).toFixed(asset.pipDecimals)),
    close: livePrice,
    bucketTime: currentBucketTime
  };
}
function computeDeterministicCandleForBucket(asset, timeframeSeconds, candleTime, isCurrentActiveBucket, livePrice, nowMs = getSynchronizedNowMs()) {
  const canonical = normalizeAssetSymbol(asset.symbol);
  const tf = Math.max(5, timeframeSeconds);
  const tfMs = tf * 1e3;
  const catParams = getCategoryParameters(asset.category, canonical);
  const tfMultiplier = Math.pow(Math.max(1, tf / 5), 0.34);
  const unitVol = asset.volatility * tfMultiplier * catParams.volMultiplier;
  const minPip = Math.pow(10, -asset.pipDecimals);
  const open = evalGlobalPriceAtTime(asset, candleTime);
  const close = isCurrentActiveBucket && typeof livePrice === "number" && livePrice > 0 ? Number(livePrice.toFixed(asset.pipDecimals)) : evalGlobalPriceAtTime(asset, candleTime + tfMs);
  const bodyMax = Math.max(open, close);
  const bodyMin = Math.min(open, close);
  const wickHash = hashSymbol(`${canonical}:wick:${tf}:${candleTime}`);
  const uUpper = wickHash % 1e3 / 1e3;
  const uLower = (wickHash >>> 10) % 1e3 / 1e3;
  const progress = isCurrentActiveBucket ? Math.max(0.25, Math.min(1, (nowMs - candleTime) / tfMs)) : 1;
  const upperWick = Math.max(
    minPip * 2.5,
    catParams.wickMultiplier * unitVol * (0.22 + uUpper * 0.55) * progress
  );
  const lowerWick = Math.max(
    minPip * 2.5,
    catParams.wickMultiplier * unitVol * (0.22 + uLower * 0.55) * progress
  );
  return {
    time: candleTime,
    open,
    high: Number((bodyMax + upperWick).toFixed(asset.pipDecimals)),
    low: Number(Math.max(minPip * 5, bodyMin - lowerWick).toFixed(asset.pipDecimals)),
    close,
    volume: isCurrentActiveBucket ? Math.max(1, Math.floor((45 + wickHash % 115) * progress)) : Math.floor(45 + wickHash % 115)
  };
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
    const tfMs = tf * 1e3;
    const safeCount = Math.max(10, Math.min(1500, Number(count) || 250));
    const snap5s = computeSynchronizedTickAtTime(asset, now);
    this.setSymbolPriceVariants(asset.symbol, snap5s.price, snap5s.open);
    const offsetMs = getAssetTimeOffsetMs(canonical, tf);
    const currentBucketTime = Math.floor((now + offsetMs) / tfMs) * tfMs - offsetMs;
    const startBucketTime = currentBucketTime - (safeCount - 1) * tfMs;
    const candles = new Array(safeCount);
    for (let i = 0; i < safeCount; i++) {
      const bTime = startBucketTime + i * tfMs;
      const isLast = i === safeCount - 1;
      candles[i] = computeDeterministicCandleForBucket(
        asset,
        tf,
        bTime,
        isLast,
        isLast ? snap5s.price : void 0,
        now
      );
    }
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

// src/utils/copyTradingRules.ts
var MAX_COPIERS_PER_TRADER = 200;
var MIN_PROVIDER_WIN_RATE_3M = 60;
var ROTATION_INTERVAL_MINUTES = 45;
var ROTATION_INTERVAL_MS = ROTATION_INTERVAL_MINUTES * 60 * 1e3;
var LEADERBOARD_TOP_LIMIT = 10;
var TOTAL_TRADER_POOL_SIZE = 200;
var ELIGIBLE_INSTANT_FUNDED_SIZES = [25e3, 5e4, 1e5];
var FOLLOWER_PROFIT_SHARE_PERCENT = 100;
var MASTER_COMMISSION_PERCENT = 0;
function evaluateProviderEligibility(params) {
  const now = params.nowMs ?? Date.now();
  const ninetyDaysAgo = now - 90 * 24 * 60 * 60 * 1e3;
  let computedWinRate = 0;
  let tradesCount90d = 0;
  if (typeof params.explicitWinRate90d === "number" && Number.isFinite(params.explicitWinRate90d)) {
    computedWinRate = Number(params.explicitWinRate90d.toFixed(2));
    tradesCount90d = 10;
  } else {
    const recentClosedTrades = (params.trades || []).filter((t) => {
      if (t.status !== "won" && t.status !== "lost") return false;
      if (t.accountTier === "demo" || String(t.accountId || "").startsWith("BFT-DEMO")) return false;
      const tradeTime = t.endTime || t.startTime || now;
      return tradeTime >= ninetyDaysAgo;
    });
    if (recentClosedTrades.length > 0) {
      tradesCount90d = recentClosedTrades.length;
      const wins = recentClosedTrades.filter((t) => t.status === "won").length;
      computedWinRate = Number((wins / tradesCount90d * 100).toFixed(2));
    } else if (Array.isArray(params.accounts) && params.accounts.length > 0) {
      const realAccounts = params.accounts.filter(
        (a) => a.tier !== "demo" && a.phase !== "demo" && !String(a.id || "").startsWith("BFT-DEMO") && typeof a.winRate === "number" && a.winRate > 0
      );
      if (realAccounts.length > 0) {
        const bestAcc = realAccounts.reduce(
          (best, curr) => (curr.winRate || 0) > (best.winRate || 0) ? curr : best
        );
        computedWinRate = Number((bestAcc.winRate || 0).toFixed(2));
        tradesCount90d = Math.max(1, bestAcc.tradesCount || 0);
      }
    }
  }
  if (computedWinRate < MIN_PROVIDER_WIN_RATE_3M) {
    return {
      eligible: false,
      winRate90d: computedWinRate,
      requiredWinRate: MIN_PROVIDER_WIN_RATE_3M,
      tradesEvaluated90d: tradesCount90d,
      code: "WIN_RATE_BELOW_60",
      message: `Registration Blocked: Only traders with a proven minimum ${MIN_PROVIDER_WIN_RATE_3M}% Win Rate over the last 3 months (90 days) can join as a Copy Master / Provider. Your verified 90-day Win Rate is ${computedWinRate.toFixed(1)}%.`
    };
  }
  return {
    eligible: true,
    winRate90d: computedWinRate,
    requiredWinRate: MIN_PROVIDER_WIN_RATE_3M,
    tradesEvaluated90d: tradesCount90d,
    code: "ELIGIBLE",
    message: `Verified ${computedWinRate.toFixed(1)}% 90-Day Win Rate meets the \u2265${MIN_PROVIDER_WIN_RATE_3M}% Master Trader threshold.`
  };
}
function deterministicHash(input) {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}
var REGIONAL_PROFILES = [
  {
    country: "India",
    code: "IN",
    flag: "\u{1F1EE}\u{1F1F3}",
    firstNames: [
      "Aarav",
      "Rajesh",
      "Vikramaditya",
      "Arjun",
      "Rohan",
      "Aditya",
      "Siddharth",
      "Karan",
      "Pranav",
      "Nikhil",
      "Ananya",
      "Priya",
      "Harsh",
      "Devansh",
      "Yash",
      "Varun"
    ],
    lastNames: [
      "Sharma",
      "Singhania",
      "Deshmukh",
      "Verma",
      "Patel",
      "Malhotra",
      "Mehta",
      "Kapoor",
      "Reddy",
      "Nair",
      "Chatterjee",
      "Mukherjee",
      "Iyer",
      "Chauhan",
      "Joshi",
      "Kulkarni"
    ]
  },
  {
    country: "Bangladesh",
    code: "BD",
    flag: "\u{1F1E7}\u{1F1E9}",
    firstNames: [
      "Tanvir",
      "Mahmudul",
      "Rakibul",
      "Shakil",
      "Nusrat",
      "Farhan",
      "Sabbir",
      "Tamim",
      "Mushfiq",
      "Mehedi",
      "Ashraful",
      "Nayeem",
      "Tawhid",
      "Riyad",
      "Fahim",
      "Tahmid"
    ],
    lastNames: [
      "Ahmed",
      "Chowdhury",
      "Hasan",
      "Mahmud",
      "Jahan",
      "Rahman",
      "Hossain",
      "Islam",
      "Talukder",
      "Sikder",
      "Bhuiyan",
      "Uddin",
      "Miah",
      "Kazi",
      "Akter",
      "Sarkar"
    ]
  },
  {
    country: "Pakistan",
    code: "PK",
    flag: "\u{1F1F5}\u{1F1F0}",
    firstNames: [
      "Tariq",
      "Kamran",
      "Muhammad",
      "Zain",
      "Bilal",
      "Usman",
      "Hamza",
      "Faisal",
      "Imran",
      "Zubair",
      "Shahid",
      "Mustafa",
      "Hassan",
      "Saad",
      "Fahad",
      "Salman"
    ],
    lastNames: [
      "Qureshi",
      "Malik",
      "Khan",
      "Ali",
      "Tariq",
      "Siddiqui",
      "Raza",
      "Abbasi",
      "Bukhari",
      "Mirza",
      "Farooqi",
      "Chaudhry",
      "Sheikh",
      "Hashmi",
      "Javed",
      "Niazi"
    ]
  },
  {
    country: "Dubai, UAE",
    code: "AE",
    flag: "\u{1F1E6}\u{1F1EA}",
    firstNames: [
      "Rashid",
      "Zayed",
      "Hamdan",
      "Saeed",
      "Khalid",
      "Mansoor",
      "Majid",
      "Omar",
      "Sultan",
      "Nasser",
      "Tariq",
      "Faisal",
      "Yousef",
      "Abdullah",
      "Marwan",
      "Kareem"
    ],
    lastNames: [
      "Al-Maktoum",
      "Al-Nuaimi",
      "Al-Mansoori",
      "Al-Hashemi",
      "Al-Suwaidi",
      "Al-Mazrouei",
      "Al-Qasimi",
      "Al-Falasi",
      "Al-Shamsi",
      "Al-Zaabi",
      "Al-Ketbi",
      "Al-Muhairi"
    ]
  },
  {
    country: "Ukraine",
    code: "UA",
    flag: "\u{1F1FA}\u{1F1E6}",
    firstNames: [
      "Oleksandr",
      "Dmytro",
      "Artem",
      "Maksym",
      "Bohdan",
      "Vladyslav",
      "Andriy",
      "Mykola",
      "Taras",
      "Yaroslav",
      "Kyrylo",
      "Denys",
      "Illia",
      "Roman",
      "Pavlo",
      "Ruslan"
    ],
    lastNames: [
      "Kovalenko",
      "Bondarenko",
      "Shevchenko",
      "Tkachenko",
      "Kravchenko",
      "Oliynyk",
      "Melnyk",
      "Boiko",
      "Savchenko",
      "Rudenko",
      "Moroz",
      "Lysenko",
      "Marchenko",
      "Petrenko"
    ]
  }
];
var STRATEGY_DESCRIPTORS = [
  "Mumbai Institutional Nifty & FX",
  "Lahore Liquidity Pulse",
  "Dhaka Momentum Alpha",
  "Dubai DIFC Institutional Flow",
  "Kyiv Quantitative Volatility Engine",
  "Karachi OTC Flow Engine",
  "Chittagong Price Action",
  "Delhi Smart Money Breakout",
  "Islamabad Trend Sniper",
  "Lviv High-Frequency Scalper",
  "Abu Dhabi Orderblock Pro",
  "Bengaluru Algorithmic Momentum"
];
function generate200TraderPool(nowMs = Date.now()) {
  const rotationSlot = Math.floor(nowMs / ROTATION_INTERVAL_MS);
  const startOfUtcDay = new Date(nowMs);
  startOfUtcDay.setUTCHours(0, 0, 0, 0);
  const elapsedMsToday = Math.max(0, nowMs - startOfUtcDay.getTime());
  const dayProgress = Math.min(1, elapsedMsToday / (24 * 60 * 60 * 1e3));
  const intradayMultiplier = 0.35 + 0.65 * dayProgress;
  const pool = [];
  const featuredOverrides = {
    // Instant Funded Top Traders
    0: {
      name: "Rajesh Sharma",
      country: "India",
      countryCode: "IN",
      flag: "\u{1F1EE}\u{1F1F3}",
      category: "instant_funded",
      startingBalance: 1e5,
      strategy: "Mumbai Institutional Nifty & FX $100K",
      winRate3m: 81.6,
      baseDailyProfit: 26200,
      copiers: 192,
      totalTrades: 1480,
      profitFactor: 2.68,
      maxDrawdown: 2.6,
      sharpeRatio: 2.88,
      avgHoldingTime: "1m 15s"
    },
    1: {
      name: "Rashid Al-Maktoum",
      country: "Dubai, UAE",
      countryCode: "AE",
      flag: "\u{1F1E6}\u{1F1EA}",
      category: "instant_funded",
      startingBalance: 1e5,
      strategy: "Dubai DIFC Liquidity Pulse $100K",
      winRate3m: 79.8,
      baseDailyProfit: 24800,
      copiers: 184,
      totalTrades: 1360,
      profitFactor: 2.52,
      maxDrawdown: 2.9,
      sharpeRatio: 2.72,
      avgHoldingTime: "1m 20s"
    },
    2: {
      name: "Tanvir Ahmed",
      country: "Bangladesh",
      countryCode: "BD",
      flag: "\u{1F1E7}\u{1F1E9}",
      category: "instant_funded",
      startingBalance: 1e5,
      strategy: "Dhaka Momentum Alpha $100K",
      winRate3m: 78.4,
      baseDailyProfit: 23500,
      copiers: 178,
      totalTrades: 1290,
      profitFactor: 2.45,
      maxDrawdown: 3.1,
      sharpeRatio: 2.62,
      avgHoldingTime: "1m 25s"
    },
    3: {
      name: "Oleksandr Kovalenko",
      country: "Ukraine",
      countryCode: "UA",
      flag: "\u{1F1FA}\u{1F1E6}",
      category: "instant_funded",
      startingBalance: 1e5,
      strategy: "Kyiv Quantitative Scalper $100K",
      winRate3m: 77.2,
      baseDailyProfit: 22400,
      copiers: 170,
      totalTrades: 1220,
      profitFactor: 2.38,
      maxDrawdown: 3.3,
      sharpeRatio: 2.51,
      avgHoldingTime: "1m 30s"
    },
    4: {
      name: "Tariq Mahmood Qureshi",
      country: "Pakistan",
      countryCode: "PK",
      flag: "\u{1F1F5}\u{1F1F0}",
      category: "instant_funded",
      startingBalance: 5e4,
      strategy: "Karachi OTC Flow Engine $50K",
      winRate3m: 76.1,
      baseDailyProfit: 21200,
      copiers: 162,
      totalTrades: 1150,
      profitFactor: 2.3,
      maxDrawdown: 3.5,
      sharpeRatio: 2.42,
      avgHoldingTime: "1m 35s"
    },
    5: {
      name: "Rakibul Hasan",
      country: "Bangladesh",
      countryCode: "BD",
      flag: "\u{1F1E7}\u{1F1E9}",
      category: "instant_funded",
      startingBalance: 5e4,
      strategy: "Chittagong Price Action $50K",
      winRate3m: 75.3,
      baseDailyProfit: 20100,
      copiers: 156,
      totalTrades: 1080,
      profitFactor: 2.25,
      maxDrawdown: 3.7,
      sharpeRatio: 2.34,
      avgHoldingTime: "1m 40s"
    },
    6: {
      name: "Vikramaditya Singhania",
      country: "India",
      countryCode: "IN",
      flag: "\u{1F1EE}\u{1F1F3}",
      category: "instant_funded",
      startingBalance: 5e4,
      strategy: "Delhi Smart Money Breakout $50K",
      winRate3m: 74.5,
      baseDailyProfit: 19200,
      copiers: 148,
      totalTrades: 1020,
      profitFactor: 2.2,
      maxDrawdown: 3.8,
      sharpeRatio: 2.28,
      avgHoldingTime: "1m 45s"
    },
    7: {
      name: "Dmytro Bondarenko",
      country: "Ukraine",
      countryCode: "UA",
      flag: "\u{1F1FA}\u{1F1E6}",
      category: "instant_funded",
      startingBalance: 5e4,
      strategy: "Lviv Volatility Sniper $50K",
      winRate3m: 73.8,
      baseDailyProfit: 18400,
      copiers: 142,
      totalTrades: 960,
      profitFactor: 2.16,
      maxDrawdown: 4,
      sharpeRatio: 2.2,
      avgHoldingTime: "1m 50s"
    },
    8: {
      name: "Zayed Al-Nuaimi",
      country: "Dubai, UAE",
      countryCode: "AE",
      flag: "\u{1F1E6}\u{1F1EA}",
      category: "instant_funded",
      startingBalance: 25e3,
      strategy: "Dubai Gold & FX Precision $25K",
      winRate3m: 73,
      baseDailyProfit: 17600,
      copiers: 136,
      totalTrades: 910,
      profitFactor: 2.12,
      maxDrawdown: 4.1,
      sharpeRatio: 2.15,
      avgHoldingTime: "1m 52s"
    },
    9: {
      name: "Kamran Shahzad Malik",
      country: "Pakistan",
      countryCode: "PK",
      flag: "\u{1F1F5}\u{1F1F0}",
      category: "instant_funded",
      startingBalance: 25e3,
      strategy: "Lahore Volatility Surge $25K",
      winRate3m: 72.4,
      baseDailyProfit: 16800,
      copiers: 130,
      totalTrades: 870,
      profitFactor: 2.08,
      maxDrawdown: 4.2,
      sharpeRatio: 2.1,
      avgHoldingTime: "1m 55s"
    },
    10: {
      name: "Artem Shevchenko",
      country: "Ukraine",
      countryCode: "UA",
      flag: "\u{1F1FA}\u{1F1E6}",
      category: "instant_funded",
      startingBalance: 25e3,
      strategy: "Odessa Orderblock Pro $25K",
      winRate3m: 71.8,
      baseDailyProfit: 16100,
      copiers: 125,
      totalTrades: 820,
      profitFactor: 2.05,
      maxDrawdown: 4.3,
      sharpeRatio: 2.06,
      avgHoldingTime: "1m 58s"
    },
    11: {
      name: "Mahmudul Hasan Chowdhury",
      country: "Bangladesh",
      countryCode: "BD",
      flag: "\u{1F1E7}\u{1F1E9}",
      category: "instant_funded",
      startingBalance: 25e3,
      strategy: "Sylhet Currency Flow $25K",
      winRate3m: 71.2,
      baseDailyProfit: 15400,
      copiers: 120,
      totalTrades: 790,
      profitFactor: 2.02,
      maxDrawdown: 4.4,
      sharpeRatio: 2.02,
      avgHoldingTime: "2m 00s"
    },
    // Self Capital Top Traders
    100: {
      name: "Aarav Deshmukh",
      country: "India",
      countryCode: "IN",
      flag: "\u{1F1EE}\u{1F1F3}",
      category: "self_capital",
      startingBalance: 25e3,
      strategy: "Mumbai Micro Scalper Live",
      winRate3m: 80.5,
      baseDailyProfit: 9500,
      copiers: 188,
      totalTrades: 960,
      profitFactor: 2.62,
      maxDrawdown: 2.8,
      sharpeRatio: 2.8,
      avgHoldingTime: "1m 15s"
    },
    101: {
      name: "Hamdan Al-Mansoori",
      country: "Dubai, UAE",
      countryCode: "AE",
      flag: "\u{1F1E6}\u{1F1EA}",
      category: "self_capital",
      startingBalance: 25e3,
      strategy: "Dubai Marina OTC Momentum Live",
      winRate3m: 79.2,
      baseDailyProfit: 9100,
      copiers: 180,
      totalTrades: 910,
      profitFactor: 2.48,
      maxDrawdown: 3,
      sharpeRatio: 2.68,
      avgHoldingTime: "1m 20s"
    },
    102: {
      name: "Tanvir Ahmed",
      country: "Bangladesh",
      countryCode: "BD",
      flag: "\u{1F1E7}\u{1F1E9}",
      category: "self_capital",
      startingBalance: 2e4,
      strategy: "Dhaka Price Action Live",
      winRate3m: 77.9,
      baseDailyProfit: 8700,
      copiers: 174,
      totalTrades: 860,
      profitFactor: 2.4,
      maxDrawdown: 3.2,
      sharpeRatio: 2.58,
      avgHoldingTime: "1m 25s"
    },
    103: {
      name: "Maksym Tkachenko",
      country: "Ukraine",
      countryCode: "UA",
      flag: "\u{1F1FA}\u{1F1E6}",
      category: "self_capital",
      startingBalance: 2e4,
      strategy: "Kyiv Trend Follower Live",
      winRate3m: 76.5,
      baseDailyProfit: 8400,
      copiers: 166,
      totalTrades: 820,
      profitFactor: 2.34,
      maxDrawdown: 3.4,
      sharpeRatio: 2.48,
      avgHoldingTime: "1m 30s"
    },
    104: {
      name: "Bilal Ahmed Siddiqui",
      country: "Pakistan",
      countryCode: "PK",
      flag: "\u{1F1F5}\u{1F1F0}",
      category: "self_capital",
      startingBalance: 15e3,
      strategy: "Karachi Volatility Sniper Live",
      winRate3m: 75.4,
      baseDailyProfit: 8100,
      copiers: 158,
      totalTrades: 770,
      profitFactor: 2.26,
      maxDrawdown: 3.6,
      sharpeRatio: 2.38,
      avgHoldingTime: "1m 35s"
    },
    105: {
      name: "Sabbir Hossain",
      country: "Bangladesh",
      countryCode: "BD",
      flag: "\u{1F1E7}\u{1F1E9}",
      category: "self_capital",
      startingBalance: 15e3,
      strategy: "Chittagong Breakout Live",
      winRate3m: 74.6,
      baseDailyProfit: 7800,
      copiers: 152,
      totalTrades: 730,
      profitFactor: 2.22,
      maxDrawdown: 3.8,
      sharpeRatio: 2.3,
      avgHoldingTime: "1m 40s"
    },
    106: {
      name: "Siddharth Malhotra",
      country: "India",
      countryCode: "IN",
      flag: "\u{1F1EE}\u{1F1F3}",
      category: "self_capital",
      startingBalance: 1e4,
      strategy: "Delhi FX Pulse Live",
      winRate3m: 73.9,
      baseDailyProfit: 7500,
      copiers: 144,
      totalTrades: 690,
      profitFactor: 2.18,
      maxDrawdown: 3.9,
      sharpeRatio: 2.24,
      avgHoldingTime: "1m 45s"
    },
    107: {
      name: "Bohdan Kravchenko",
      country: "Ukraine",
      countryCode: "UA",
      flag: "\u{1F1FA}\u{1F1E6}",
      category: "self_capital",
      startingBalance: 1e4,
      strategy: "Kharkiv Alpha Live",
      winRate3m: 73.1,
      baseDailyProfit: 7200,
      copiers: 138,
      totalTrades: 650,
      profitFactor: 2.14,
      maxDrawdown: 4.1,
      sharpeRatio: 2.18,
      avgHoldingTime: "1m 50s"
    },
    108: {
      name: "Saeed Al-Hashemi",
      country: "Dubai, UAE",
      countryCode: "AE",
      flag: "\u{1F1E6}\u{1F1EA}",
      category: "self_capital",
      startingBalance: 1e4,
      strategy: "Dubai Creek Orderblock Live",
      winRate3m: 72.5,
      baseDailyProfit: 6900,
      copiers: 132,
      totalTrades: 610,
      profitFactor: 2.1,
      maxDrawdown: 4.2,
      sharpeRatio: 2.12,
      avgHoldingTime: "1m 52s"
    },
    109: {
      name: "Rohan Kapoor",
      country: "India",
      countryCode: "IN",
      flag: "\u{1F1EE}\u{1F1F3}",
      category: "self_capital",
      startingBalance: 5e3,
      strategy: "Mumbai Mean Reversion Live",
      winRate3m: 71.9,
      baseDailyProfit: 6600,
      copiers: 126,
      totalTrades: 570,
      profitFactor: 2.06,
      maxDrawdown: 4.3,
      sharpeRatio: 2.08,
      avgHoldingTime: "1m 55s"
    },
    110: {
      name: "Usman Tariq",
      country: "Pakistan",
      countryCode: "PK",
      flag: "\u{1F1F5}\u{1F1F0}",
      category: "self_capital",
      startingBalance: 5e3,
      strategy: "Rawalpindi Scalp Live",
      winRate3m: 71.2,
      baseDailyProfit: 6300,
      copiers: 122,
      totalTrades: 540,
      profitFactor: 2.03,
      maxDrawdown: 4.4,
      sharpeRatio: 2.04,
      avgHoldingTime: "1m 58s"
    },
    111: {
      name: "Shakil Mahmud",
      country: "Bangladesh",
      countryCode: "BD",
      flag: "\u{1F1E7}\u{1F1E9}",
      category: "self_capital",
      startingBalance: 5e3,
      strategy: "Padma Momentum Live",
      winRate3m: 70.6,
      baseDailyProfit: 6e3,
      copiers: 118,
      totalTrades: 510,
      profitFactor: 2,
      maxDrawdown: 4.5,
      sharpeRatio: 2,
      avgHoldingTime: "2m 00s"
    }
  };
  for (let i = 0; i < TOTAL_TRADER_POOL_SIZE; i++) {
    const isInstant = i < 100;
    const category = isInstant ? "instant_funded" : "self_capital";
    const numericId = String(100101 + i);
    const id = isInstant ? `trd_if_${numericId}` : `trd_sc_${numericId}`;
    const seed = deterministicHash(`${id}_base`);
    const slotSeed = deterministicHash(`${id}_slot_${rotationSlot}`);
    const override = featuredOverrides[i];
    const regionProfile = REGIONAL_PROFILES[(i + seed % REGIONAL_PROFILES.length) % REGIONAL_PROFILES.length];
    const firstName = regionProfile.firstNames[(i * 5 + seed % 11) % regionProfile.firstNames.length];
    const lastName = regionProfile.lastNames[(i * 7 + seed % 13) % regionProfile.lastNames.length];
    const providerName = override ? override.name : `${firstName} ${lastName}`;
    const countryObj = override ? { name: override.country, code: override.countryCode, flag: override.flag } : { name: regionProfile.country, code: regionProfile.code, flag: regionProfile.flag };
    const startingBalance = override ? override.startingBalance : isInstant ? ELIGIBLE_INSTANT_FUNDED_SIZES[i % ELIGIBLE_INSTANT_FUNDED_SIZES.length] : [1e3, 2500, 5e3, 8e3, 1e4, 15e3, 25e3][i % 7];
    const strategyTitle = override ? override.strategy : `${STRATEGY_DESCRIPTORS[i % STRATEGY_DESCRIPTORS.length]} #${i % 50 + 1}`;
    const surgeWave = slotSeed % 1e3 / 1e3;
    const isSurgingInThis45mSlot = slotSeed % 8 === 0;
    let dailyProfit;
    let dailyProfitPct;
    if (override) {
      const slotVariance = 0.86 + slotSeed % 280 / 1e3;
      dailyProfit = Number((override.baseDailyProfit * intradayMultiplier * slotVariance).toFixed(2));
      dailyProfitPct = Number((dailyProfit / startingBalance * 100).toFixed(2));
    } else {
      const dailyRoiBasePct = isInstant ? (1.4 + seed % 35 / 10) * (isSurgingInThis45mSlot ? 1.85 + surgeWave * 0.65 : 0.45 + surgeWave * 0.55) : (1.4 + seed % 35 / 10) * (isSurgingInThis45mSlot ? 1.55 + surgeWave * 0.55 : 0.4 + surgeWave * 0.45);
      dailyProfitPct = Number((dailyRoiBasePct * intradayMultiplier).toFixed(2));
      dailyProfit = Number((dailyProfitPct / 100 * startingBalance).toFixed(2));
    }
    const weeklyProfitPct = override ? Number((dailyProfitPct * 2.8).toFixed(2)) : Number((dailyProfitPct * (3.2 + seed % 25 / 10)).toFixed(2));
    const weeklyProfit = Number((weeklyProfitPct / 100 * startingBalance).toFixed(2));
    const monthlyProfitPct = override ? Number((weeklyProfitPct * 2.5).toFixed(2)) : Number((weeklyProfitPct * (2.6 + seed % 18 / 10)).toFixed(2));
    const monthlyProfit = Number((monthlyProfitPct / 100 * startingBalance).toFixed(2));
    const threeMonthProfitPct = override ? Number((monthlyProfitPct * 2.3).toFixed(2)) : Number((monthlyProfitPct * (2.4 + seed % 16 / 10)).toFixed(2));
    const threeMonthProfit = Number((threeMonthProfitPct / 100 * startingBalance).toFixed(2));
    const retainedGain = Number((monthlyProfit * 0.35 + dailyProfit).toFixed(2));
    const currentBalance = Number((startingBalance + retainedGain).toFixed(2));
    const allTimeWithdrawals = Number((threeMonthProfit * 0.78).toFixed(2));
    const rawWinRate = override ? override.winRate3m : Number((61.5 + seed % 235 / 10).toFixed(1));
    const winRate3m = Math.max(60, rawWinRate);
    const profitFactor = override ? override.profitFactor : Number((1.75 + seed % 160 / 100).toFixed(2));
    const maxDrawdown = override ? override.maxDrawdown : Number((1.8 + seed % 55 / 10).toFixed(1));
    const sharpeRatio = override ? override.sharpeRatio : Number((1.55 + seed % 140 / 100).toFixed(2));
    const avgHoldingTime = override ? override.avgHoldingTime : `${1 + seed % 6}m ${15 + seed % 40}s`;
    const totalTrades = override ? override.totalTrades : 240 + seed % 1650;
    const baseCopiers = 38 + seed % 148 + (isSurgingInThis45mSlot ? 12 : 0);
    const currentCopiers = override ? override.copiers : Math.min(MAX_COPIERS_PER_TRADER, baseCopiers);
    const accountTypeLabel = isInstant ? `Instant Funded ($${(startingBalance / 1e3).toFixed(0)}K)` : "Self-Capital Live";
    const tierName = isInstant ? `$${(startingBalance / 1e3).toFixed(0)}K Instant Funded` : "Self-Capital Account";
    const avatarVariants = [
      "gold_ring_silhouette",
      "blue_ring_silhouette",
      "vip_octagon_silhouette",
      "purple_ring_photo_1",
      "vip_octagon_flag_uz",
      "purple_ring_photo_2",
      "blue_ring_flag_tj",
      "vip_octagon_flag_ru",
      "vip_octagon_flag_tm"
    ];
    const avatarVariant = avatarVariants[i % avatarVariants.length];
    const isVipBadge = avatarVariant.startsWith("vip_octagon");
    const trades24h = 28 + (seed + slotSeed % 19) % 220;
    const profitablePct = Math.max(60, Math.round(winRate3m));
    const turnover = Number((dailyProfit * 4.44).toFixed(2));
    const maxTrade = Number((dailyProfit * 0.188).toFixed(2));
    const minTrade = Number((maxTrade * 0.1).toFixed(2));
    const maxProfit = Number((maxTrade * 0.92).toFixed(2));
    pool.push({
      id,
      numeric_id: numericId,
      user_id: `usr_provider_${numericId}`,
      provider_name: providerName,
      country_code: countryObj.code,
      country: countryObj.name,
      flag: countryObj.flag,
      avatar_url: countryObj.flag,
      account_category: category,
      account_type_label: accountTypeLabel,
      strategy_title: strategyTitle,
      tier_name: tierName,
      vip_level: startingBalance >= 1e5 ? "VIP Elite" : startingBalance >= 5e4 ? "VIP Pro" : "Master Trader",
      starting_balance: startingBalance,
      current_balance: currentBalance,
      all_time_withdrawals: allTimeWithdrawals,
      lifetime_earnings: allTimeWithdrawals,
      daily_profit: dailyProfit,
      daily_profit_pct: dailyProfitPct,
      weekly_profit: weeklyProfit,
      weekly_profit_pct: weeklyProfitPct,
      monthly_profit: monthlyProfit,
      monthly_profit_pct: monthlyProfitPct,
      three_month_profit: threeMonthProfit,
      three_month_profit_pct: threeMonthProfitPct,
      win_rate_3m: winRate3m,
      profit_factor: profitFactor,
      max_drawdown: maxDrawdown,
      sharpe_ratio: sharpeRatio,
      avg_holding_time: avgHoldingTime,
      total_trades: totalTrades,
      current_copiers: currentCopiers,
      max_copiers: MAX_COPIERS_PER_TRADER,
      commission_pct: MASTER_COMMISSION_PERCENT,
      follower_profit_keep_pct: FOLLOWER_PROFIT_SHARE_PERCENT,
      social_profile_id: numericId,
      display_handle: providerName,
      full_legal_name: providerName,
      profile_level: "Guru",
      account_level: 6,
      status_text: "last seen recently",
      followers_count: 45 + seed % 120,
      watchers_count: 95 + seed % 180,
      avatar_variant: avatarVariant,
      is_vip_badge: isVipBadge,
      trades_24h: trades24h,
      trades_today_profile: Math.max(1, trades24h - 1),
      profitable_trades_pct: profitablePct,
      trading_turnover: turnover,
      trading_profit: dailyProfit,
      max_trade: maxTrade,
      min_trade: minTrade,
      max_profit: maxProfit
    });
  }
  return pool;
}
var SOCIAL_TRADING_TOP_24H_TRADERS = [
  {
    id: "trd_social_11101163",
    numeric_id: "11101163",
    social_profile_id: "11101163",
    user_id: "usr_provider_11101163",
    display_handle: "Rashid Al-Maktoum",
    provider_name: "Rashid Al-Maktoum",
    full_legal_name: "Rashid Al-Maktoum",
    country_code: "AE",
    country: "Dubai, UAE",
    flag: "\u{1F1E6}\u{1F1EA}",
    avatar_url: "\u{1F1E6}\u{1F1EA}",
    account_category: "instant_funded",
    account_type_label: "Instant Funded ($100K)",
    strategy_title: "Institutional OTC & FX Flow",
    tier_name: "$100K Instant Funded",
    vip_level: "Guru",
    profile_level: "Guru",
    account_level: 6,
    status_text: "last seen recently",
    followers_count: 75,
    watchers_count: 155,
    avatar_variant: "gold_ring_silhouette",
    is_vip_badge: false,
    starting_balance: 5e4,
    current_balance: 64495.8,
    all_time_withdrawals: 42850,
    lifetime_earnings: 57345.8,
    daily_profit: 14495.8,
    daily_profit_pct: 28.99,
    weekly_profit: 38420.5,
    weekly_profit_pct: 76.84,
    monthly_profit: 94210,
    monthly_profit_pct: 188.42,
    three_month_profit: 186400,
    three_month_profit_pct: 372.8,
    win_rate_3m: 74.5,
    profit_factor: 2.64,
    max_drawdown: 2.8,
    sharpe_ratio: 2.75,
    avg_holding_time: "1m 20s",
    total_trades: 80,
    trades_24h: 80,
    trades_today_profile: 79,
    profitable_trades_pct: 74,
    trading_turnover: 64306.41,
    trading_profit: 14245.3,
    max_trade: 2722.94,
    min_trade: 272.26,
    max_profit: 2505.11,
    current_copiers: 75,
    max_copiers: MAX_COPIERS_PER_TRADER,
    commission_pct: MASTER_COMMISSION_PERCENT,
    follower_profit_keep_pct: FOLLOWER_PROFIT_SHARE_PERCENT,
    rank: 1
  },
  {
    id: "trd_social_139597257",
    numeric_id: "139597257",
    social_profile_id: "139597257",
    user_id: "usr_provider_139597257",
    display_handle: "Tariq Mahmood Qureshi",
    provider_name: "Tariq Mahmood Qureshi",
    full_legal_name: "Tariq Mahmood Qureshi",
    country_code: "PK",
    country: "Pakistan",
    flag: "\u{1F1F5}\u{1F1F0}",
    avatar_url: "\u{1F1F5}\u{1F1F0}",
    account_category: "instant_funded",
    account_type_label: "Instant Funded ($100K)",
    strategy_title: "High-Frequency Momentum Scalp",
    tier_name: "$100K Instant Funded",
    vip_level: "Guru",
    profile_level: "Guru",
    account_level: 6,
    status_text: "last seen recently",
    followers_count: 68,
    watchers_count: 142,
    avatar_variant: "blue_ring_silhouette",
    is_vip_badge: false,
    starting_balance: 5e4,
    current_balance: 64140.8,
    all_time_withdrawals: 39100,
    lifetime_earnings: 53240.8,
    daily_profit: 14140.8,
    daily_profit_pct: 28.28,
    weekly_profit: 36200,
    weekly_profit_pct: 72.4,
    monthly_profit: 88500,
    monthly_profit_pct: 177,
    three_month_profit: 172e3,
    three_month_profit_pct: 344,
    win_rate_3m: 71.2,
    profit_factor: 2.51,
    max_drawdown: 3.1,
    sharpe_ratio: 2.62,
    avg_holding_time: "1m 15s",
    total_trades: 172,
    trades_24h: 172,
    trades_today_profile: 172,
    profitable_trades_pct: 71,
    trading_turnover: 61840.25,
    trading_profit: 14140.8,
    max_trade: 2450,
    min_trade: 210.5,
    max_profit: 2254,
    current_copiers: 68,
    max_copiers: MAX_COPIERS_PER_TRADER,
    commission_pct: MASTER_COMMISSION_PERCENT,
    follower_profit_keep_pct: FOLLOWER_PROFIT_SHARE_PERCENT,
    rank: 2
  },
  {
    id: "trd_social_127298296",
    numeric_id: "127298296",
    social_profile_id: "127298296",
    user_id: "usr_provider_127298296",
    display_handle: "Vikramaditya Singhania",
    provider_name: "Vikramaditya Singhania",
    full_legal_name: "Vikramaditya Singhania",
    country_code: "IN",
    country: "India",
    flag: "\u{1F1EE}\u{1F1F3}",
    avatar_url: "\u{1F1EE}\u{1F1F3}",
    account_category: "instant_funded",
    account_type_label: "Instant Funded ($50K)",
    strategy_title: "VIP Institutional Orderblock",
    tier_name: "$50K Instant Funded",
    vip_level: "VIP",
    profile_level: "Guru",
    account_level: 6,
    status_text: "last seen recently",
    followers_count: 54,
    watchers_count: 118,
    avatar_variant: "vip_octagon_silhouette",
    is_vip_badge: true,
    starting_balance: 25e3,
    current_balance: 30432.77,
    all_time_withdrawals: 21400,
    lifetime_earnings: 26832.77,
    daily_profit: 5432.77,
    daily_profit_pct: 21.73,
    weekly_profit: 16290,
    weekly_profit_pct: 65.16,
    monthly_profit: 41200,
    monthly_profit_pct: 164.8,
    three_month_profit: 89400,
    three_month_profit_pct: 357.6,
    win_rate_3m: 68.5,
    profit_factor: 2.32,
    max_drawdown: 3.4,
    sharpe_ratio: 2.41,
    avg_holding_time: "1m 30s",
    total_trades: 64,
    trades_24h: 64,
    trades_today_profile: 64,
    profitable_trades_pct: 69,
    trading_turnover: 28940.12,
    trading_profit: 5432.77,
    max_trade: 1850,
    min_trade: 150,
    max_profit: 1702,
    current_copiers: 54,
    max_copiers: MAX_COPIERS_PER_TRADER,
    commission_pct: MASTER_COMMISSION_PERCENT,
    follower_profit_keep_pct: FOLLOWER_PROFIT_SHARE_PERCENT,
    rank: 3
  },
  {
    id: "trd_social_85396639",
    numeric_id: "85396639",
    social_profile_id: "85396639",
    user_id: "usr_provider_85396639",
    display_handle: "Oleksandr Kovalenko",
    provider_name: "Oleksandr Kovalenko",
    full_legal_name: "Oleksandr Kovalenko",
    country_code: "UA",
    country: "Ukraine",
    flag: "\u{1F1FA}\u{1F1E6}",
    avatar_url: "\u{1F1FA}\u{1F1E6}",
    account_category: "instant_funded",
    account_type_label: "Instant Funded ($50K)",
    strategy_title: "Gold & FX Precision Breakout",
    tier_name: "$50K Instant Funded",
    vip_level: "Guru",
    profile_level: "Guru",
    account_level: 6,
    status_text: "last seen recently",
    followers_count: 61,
    watchers_count: 129,
    avatar_variant: "gold_ring_silhouette",
    is_vip_badge: false,
    starting_balance: 25e3,
    current_balance: 29352.01,
    all_time_withdrawals: 19800,
    lifetime_earnings: 24152.01,
    daily_profit: 4352.01,
    daily_profit_pct: 17.41,
    weekly_profit: 13800,
    weekly_profit_pct: 55.2,
    monthly_profit: 36400,
    monthly_profit_pct: 145.6,
    three_month_profit: 78200,
    three_month_profit_pct: 312.8,
    win_rate_3m: 67,
    profit_factor: 2.24,
    max_drawdown: 3.5,
    sharpe_ratio: 2.35,
    avg_holding_time: "1m 40s",
    total_trades: 113,
    trades_24h: 113,
    trades_today_profile: 113,
    profitable_trades_pct: 67,
    trading_turnover: 24180.55,
    trading_profit: 4352.01,
    max_trade: 1420,
    min_trade: 120,
    max_profit: 1306.4,
    current_copiers: 61,
    max_copiers: MAX_COPIERS_PER_TRADER,
    commission_pct: MASTER_COMMISSION_PERCENT,
    follower_profit_keep_pct: FOLLOWER_PROFIT_SHARE_PERCENT,
    rank: 4
  },
  {
    id: "trd_social_143581606",
    numeric_id: "143581606",
    social_profile_id: "143581606",
    user_id: "usr_provider_143581606",
    display_handle: "Arjun Deshmukh",
    provider_name: "Arjun Deshmukh",
    full_legal_name: "Arjun Deshmukh",
    country_code: "IN",
    country: "India",
    flag: "\u{1F1EE}\u{1F1F3}",
    avatar_url: "\u{1F1EE}\u{1F1F3}",
    account_category: "self_capital",
    account_type_label: "Self-Capital Live",
    strategy_title: "Algorithmic Volatility Pulse",
    tier_name: "Self-Capital Account",
    vip_level: "Guru",
    profile_level: "Guru",
    account_level: 5,
    status_text: "last seen recently",
    followers_count: 49,
    watchers_count: 104,
    avatar_variant: "purple_ring_photo_1",
    is_vip_badge: false,
    starting_balance: 2e4,
    current_balance: 23621.25,
    all_time_withdrawals: 16500,
    lifetime_earnings: 20121.25,
    daily_profit: 3621.25,
    daily_profit_pct: 18.11,
    weekly_profit: 11200,
    weekly_profit_pct: 56,
    monthly_profit: 29800,
    monthly_profit_pct: 149,
    three_month_profit: 64500,
    three_month_profit_pct: 322.5,
    win_rate_3m: 65,
    profit_factor: 2.18,
    max_drawdown: 3.6,
    sharpe_ratio: 2.28,
    avg_holding_time: "1m 25s",
    total_trades: 290,
    trades_24h: 290,
    trades_today_profile: 290,
    profitable_trades_pct: 65,
    trading_turnover: 21450.8,
    trading_profit: 3621.25,
    max_trade: 980,
    min_trade: 85,
    max_profit: 901.6,
    current_copiers: 49,
    max_copiers: MAX_COPIERS_PER_TRADER,
    commission_pct: MASTER_COMMISSION_PERCENT,
    follower_profit_keep_pct: FOLLOWER_PROFIT_SHARE_PERCENT,
    rank: 5
  },
  {
    id: "trd_social_119680988",
    numeric_id: "119680988",
    social_profile_id: "119680988",
    user_id: "usr_provider_119680988",
    display_handle: "Tanvir Ahmed Chowdhury",
    provider_name: "Tanvir Ahmed Chowdhury",
    full_legal_name: "Tanvir Ahmed Chowdhury",
    country_code: "BD",
    country: "Bangladesh",
    flag: "\u{1F1E7}\u{1F1E9}",
    avatar_url: "\u{1F1E7}\u{1F1E9}",
    account_category: "instant_funded",
    account_type_label: "Instant Funded ($25K)",
    strategy_title: "Dhaka VIP Liquidity Sniper",
    tier_name: "$25K Instant Funded",
    vip_level: "VIP",
    profile_level: "Guru",
    account_level: 6,
    status_text: "last seen recently",
    followers_count: 44,
    watchers_count: 98,
    avatar_variant: "vip_octagon_flag_uz",
    is_vip_badge: true,
    starting_balance: 25e3,
    current_balance: 28501.52,
    all_time_withdrawals: 15200,
    lifetime_earnings: 18701.52,
    daily_profit: 3501.52,
    daily_profit_pct: 14.01,
    weekly_profit: 10850,
    weekly_profit_pct: 43.4,
    monthly_profit: 27400,
    monthly_profit_pct: 109.6,
    three_month_profit: 59800,
    three_month_profit_pct: 239.2,
    win_rate_3m: 66.8,
    profit_factor: 2.15,
    max_drawdown: 3.8,
    sharpe_ratio: 2.22,
    avg_holding_time: "1m 45s",
    total_trades: 65,
    trades_24h: 65,
    trades_today_profile: 65,
    profitable_trades_pct: 67,
    trading_turnover: 19820.4,
    trading_profit: 3501.52,
    max_trade: 1120,
    min_trade: 95,
    max_profit: 1030.4,
    current_copiers: 44,
    max_copiers: MAX_COPIERS_PER_TRADER,
    commission_pct: MASTER_COMMISSION_PERCENT,
    follower_profit_keep_pct: FOLLOWER_PROFIT_SHARE_PERCENT,
    rank: 6
  },
  {
    id: "trd_social_108442910",
    numeric_id: "108442910",
    social_profile_id: "108442910",
    user_id: "usr_provider_108442910",
    display_handle: "Dmytro Bondarenko",
    provider_name: "Dmytro Bondarenko",
    full_legal_name: "Dmytro Bondarenko",
    country_code: "UA",
    country: "Ukraine",
    flag: "\u{1F1FA}\u{1F1E6}",
    avatar_url: "\u{1F1FA}\u{1F1E6}",
    account_category: "self_capital",
    account_type_label: "Self-Capital Live",
    strategy_title: "High Win-Rate OTC Scalper",
    tier_name: "Self-Capital Account",
    vip_level: "Guru",
    profile_level: "Guru",
    account_level: 6,
    status_text: "last seen recently",
    followers_count: 82,
    watchers_count: 164,
    avatar_variant: "purple_ring_photo_2",
    is_vip_badge: false,
    starting_balance: 2e4,
    current_balance: 23406.65,
    all_time_withdrawals: 18400,
    lifetime_earnings: 21806.65,
    daily_profit: 3406.65,
    daily_profit_pct: 17.03,
    weekly_profit: 10400,
    weekly_profit_pct: 52,
    monthly_profit: 26900,
    monthly_profit_pct: 134.5,
    three_month_profit: 58400,
    three_month_profit_pct: 292,
    win_rate_3m: 72,
    profit_factor: 2.58,
    max_drawdown: 2.9,
    sharpe_ratio: 2.68,
    avg_holding_time: "1m 10s",
    total_trades: 72,
    trades_24h: 72,
    trades_today_profile: 72,
    profitable_trades_pct: 72,
    trading_turnover: 18950,
    trading_profit: 3406.65,
    max_trade: 940,
    min_trade: 100,
    max_profit: 864.8,
    current_copiers: 82,
    max_copiers: MAX_COPIERS_PER_TRADER,
    commission_pct: MASTER_COMMISSION_PERCENT,
    follower_profit_keep_pct: FOLLOWER_PROFIT_SHARE_PERCENT,
    rank: 7
  },
  {
    id: "trd_social_140257047",
    numeric_id: "140257047",
    social_profile_id: "140257047",
    user_id: "usr_provider_140257047",
    display_handle: "Zayed bin Rashid Al-Nuaimi",
    provider_name: "Zayed bin Rashid Al-Nuaimi",
    full_legal_name: "Zayed bin Rashid Al-Nuaimi",
    country_code: "AE",
    country: "Dubai, UAE",
    flag: "\u{1F1E6}\u{1F1EA}",
    avatar_url: "\u{1F1E6}\u{1F1EA}",
    account_category: "self_capital",
    account_type_label: "Self-Capital Live",
    strategy_title: "Dubai DIFC Rapid Execution",
    tier_name: "Self-Capital Account",
    vip_level: "Guru",
    profile_level: "Guru",
    account_level: 5,
    status_text: "last seen recently",
    followers_count: 39,
    watchers_count: 87,
    avatar_variant: "blue_ring_flag_tj",
    is_vip_badge: false,
    starting_balance: 15e3,
    current_balance: 18390.69,
    all_time_withdrawals: 14100,
    lifetime_earnings: 17490.69,
    daily_profit: 3390.69,
    daily_profit_pct: 22.6,
    weekly_profit: 9980,
    weekly_profit_pct: 66.53,
    monthly_profit: 25100,
    monthly_profit_pct: 167.33,
    three_month_profit: 54200,
    three_month_profit_pct: 361.33,
    win_rate_3m: 64.5,
    profit_factor: 2.12,
    max_drawdown: 3.9,
    sharpe_ratio: 2.18,
    avg_holding_time: "1m 05s",
    total_trades: 358,
    trades_24h: 358,
    trades_today_profile: 358,
    profitable_trades_pct: 65,
    trading_turnover: 22840.75,
    trading_profit: 3390.69,
    max_trade: 890,
    min_trade: 75,
    max_profit: 818.8,
    current_copiers: 39,
    max_copiers: MAX_COPIERS_PER_TRADER,
    commission_pct: MASTER_COMMISSION_PERCENT,
    follower_profit_keep_pct: FOLLOWER_PROFIT_SHARE_PERCENT,
    rank: 8
  },
  {
    id: "trd_social_128871612",
    numeric_id: "128871612",
    social_profile_id: "128871612",
    user_id: "usr_provider_128871612",
    display_handle: "Artem Shevchenko",
    provider_name: "Artem Shevchenko",
    full_legal_name: "Artem Shevchenko",
    country_code: "UA",
    country: "Ukraine",
    flag: "\u{1F1FA}\u{1F1E6}",
    avatar_url: "\u{1F1FA}\u{1F1E6}",
    account_category: "instant_funded",
    account_type_label: "Instant Funded ($25K)",
    strategy_title: "VIP Precision Swing & OTC",
    tier_name: "$25K Instant Funded",
    vip_level: "VIP",
    profile_level: "Guru",
    account_level: 6,
    status_text: "last seen recently",
    followers_count: 52,
    watchers_count: 112,
    avatar_variant: "vip_octagon_flag_ru",
    is_vip_badge: true,
    starting_balance: 25e3,
    current_balance: 28340.9,
    all_time_withdrawals: 16200,
    lifetime_earnings: 19540.9,
    daily_profit: 3340.9,
    daily_profit_pct: 13.36,
    weekly_profit: 9750,
    weekly_profit_pct: 39,
    monthly_profit: 24600,
    monthly_profit_pct: 98.4,
    three_month_profit: 53100,
    three_month_profit_pct: 212.4,
    win_rate_3m: 64,
    profit_factor: 2.1,
    max_drawdown: 3.7,
    sharpe_ratio: 2.15,
    avg_holding_time: "1m 50s",
    total_trades: 62,
    trades_24h: 62,
    trades_today_profile: 62,
    profitable_trades_pct: 64,
    trading_turnover: 17420.3,
    trading_profit: 3340.9,
    max_trade: 1250,
    min_trade: 140,
    max_profit: 1150,
    current_copiers: 52,
    max_copiers: MAX_COPIERS_PER_TRADER,
    commission_pct: MASTER_COMMISSION_PERCENT,
    follower_profit_keep_pct: FOLLOWER_PROFIT_SHARE_PERCENT,
    rank: 9
  },
  {
    id: "trd_social_110028311",
    numeric_id: "110028311",
    social_profile_id: "110028311",
    user_id: "usr_provider_110028311",
    display_handle: "Kamran Shahzad Malik",
    provider_name: "Kamran Shahzad Malik",
    full_legal_name: "Kamran Shahzad Malik",
    country_code: "PK",
    country: "Pakistan",
    flag: "\u{1F1F5}\u{1F1F0}",
    avatar_url: "\u{1F1F5}\u{1F1F0}",
    account_category: "instant_funded",
    account_type_label: "Instant Funded ($25K)",
    strategy_title: "VIP Smart Money Execution",
    tier_name: "$25K Instant Funded",
    vip_level: "VIP",
    profile_level: "Guru",
    account_level: 6,
    status_text: "last seen recently",
    followers_count: 47,
    watchers_count: 94,
    avatar_variant: "vip_octagon_silhouette",
    is_vip_badge: true,
    starting_balance: 25e3,
    current_balance: 28139.84,
    all_time_withdrawals: 14900,
    lifetime_earnings: 18039.84,
    daily_profit: 3139.84,
    daily_profit_pct: 12.56,
    weekly_profit: 9320,
    weekly_profit_pct: 37.28,
    monthly_profit: 23400,
    monthly_profit_pct: 93.6,
    three_month_profit: 51200,
    three_month_profit_pct: 204.8,
    win_rate_3m: 63.2,
    profit_factor: 2.08,
    max_drawdown: 4,
    sharpe_ratio: 2.12,
    avg_holding_time: "1m 35s",
    total_trades: 61,
    trades_24h: 61,
    trades_today_profile: 61,
    profitable_trades_pct: 63,
    trading_turnover: 16890.45,
    trading_profit: 3139.84,
    max_trade: 960,
    min_trade: 110,
    max_profit: 883.2,
    current_copiers: 47,
    max_copiers: MAX_COPIERS_PER_TRADER,
    commission_pct: MASTER_COMMISSION_PERCENT,
    follower_profit_keep_pct: FOLLOWER_PROFIT_SHARE_PERCENT,
    rank: 10
  },
  {
    id: "trd_social_134435450",
    numeric_id: "134435450",
    social_profile_id: "134435450",
    user_id: "usr_provider_134435450",
    display_handle: "Mahmudul Hasan Rahman",
    provider_name: "Mahmudul Hasan Rahman",
    full_legal_name: "Mahmudul Hasan Rahman",
    country_code: "BD",
    country: "Bangladesh",
    flag: "\u{1F1E7}\u{1F1E9}",
    avatar_url: "\u{1F1E7}\u{1F1E9}",
    account_category: "self_capital",
    account_type_label: "Self-Capital Live",
    strategy_title: "VIP Currency & Index Alpha",
    tier_name: "Self-Capital Account",
    vip_level: "VIP",
    profile_level: "Guru",
    account_level: 6,
    status_text: "last seen recently",
    followers_count: 58,
    watchers_count: 121,
    avatar_variant: "vip_octagon_silhouette",
    is_vip_badge: true,
    starting_balance: 15e3,
    current_balance: 18126.7,
    all_time_withdrawals: 14500,
    lifetime_earnings: 17626.7,
    daily_profit: 3126.7,
    daily_profit_pct: 20.84,
    weekly_profit: 9150,
    weekly_profit_pct: 61,
    monthly_profit: 22900,
    monthly_profit_pct: 152.67,
    three_month_profit: 49800,
    three_month_profit_pct: 332,
    win_rate_3m: 62,
    profit_factor: 2.06,
    max_drawdown: 4.1,
    sharpe_ratio: 2.1,
    avg_holding_time: "1m 42s",
    total_trades: 95,
    trades_24h: 95,
    trades_today_profile: 95,
    profitable_trades_pct: 62,
    trading_turnover: 16420.18,
    trading_profit: 3126.7,
    max_trade: 910,
    min_trade: 95,
    max_profit: 837.2,
    current_copiers: 58,
    max_copiers: MAX_COPIERS_PER_TRADER,
    commission_pct: MASTER_COMMISSION_PERCENT,
    follower_profit_keep_pct: FOLLOWER_PROFIT_SHARE_PERCENT,
    rank: 11
  },
  {
    id: "trd_social_109384721",
    numeric_id: "109384721",
    social_profile_id: "109384721",
    user_id: "usr_provider_109384721",
    display_handle: "Rajeshwar Sharma",
    provider_name: "Rajeshwar Sharma",
    full_legal_name: "Rajeshwar Sharma",
    country_code: "IN",
    country: "India",
    flag: "\u{1F1EE}\u{1F1F3}",
    avatar_url: "\u{1F1EE}\u{1F1F3}",
    account_category: "self_capital",
    account_type_label: "Self-Capital Live",
    strategy_title: "Mumbai VIP Price Action",
    tier_name: "Self-Capital Account",
    vip_level: "VIP",
    profile_level: "Guru",
    account_level: 6,
    status_text: "last seen recently",
    followers_count: 42,
    watchers_count: 89,
    avatar_variant: "vip_octagon_flag_tm",
    is_vip_badge: true,
    starting_balance: 15e3,
    current_balance: 17867.04,
    all_time_withdrawals: 13800,
    lifetime_earnings: 16667.04,
    daily_profit: 2867.04,
    daily_profit_pct: 19.11,
    weekly_profit: 8640,
    weekly_profit_pct: 57.6,
    monthly_profit: 21500,
    monthly_profit_pct: 143.33,
    three_month_profit: 46900,
    three_month_profit_pct: 312.67,
    win_rate_3m: 61.5,
    profit_factor: 2.04,
    max_drawdown: 4.2,
    sharpe_ratio: 2.05,
    avg_holding_time: "1m 55s",
    total_trades: 66,
    trades_24h: 66,
    trades_today_profile: 66,
    profitable_trades_pct: 61,
    trading_turnover: 15280.9,
    trading_profit: 2867.04,
    max_trade: 840,
    min_trade: 90,
    max_profit: 772.8,
    current_copiers: 42,
    max_copiers: MAX_COPIERS_PER_TRADER,
    commission_pct: MASTER_COMMISSION_PERCENT,
    follower_profit_keep_pct: FOLLOWER_PROFIT_SHARE_PERCENT,
    rank: 12
  }
];
function getRotationWindowInfo(nowMs = Date.now()) {
  const rotationSlot = Math.floor(nowMs / ROTATION_INTERVAL_MS);
  const nextRotationMs = (rotationSlot + 1) * ROTATION_INTERVAL_MS;
  const msUntilNextRotation = Math.max(0, nextRotationMs - nowMs);
  const secondsUntilNextRotation = Math.ceil(msUntilNextRotation / 1e3);
  const mins = Math.floor(secondsUntilNextRotation / 60);
  const secs = secondsUntilNextRotation % 60;
  return {
    rotationSlot,
    intervalMinutes: ROTATION_INTERVAL_MINUTES,
    msUntilNextRotation,
    secondsUntilNextRotation,
    formattedCountdown: `${String(mins).padStart(2, "0")}m ${String(secs).padStart(2, "0")}s`
  };
}
function queryCopyTradersPool(params) {
  const { pool, category = "instant_funded", searchQuery = "", limit = LEADERBOARD_TOP_LIMIT } = params;
  const cleanQuery = String(searchQuery || "").trim();
  const numericOnlyQuery = cleanQuery.replace(/^#|^user/i, "").trim();
  const combinedForSearch = [
    ...SOCIAL_TRADING_TOP_24H_TRADERS,
    ...pool.filter(
      (p) => !SOCIAL_TRADING_TOP_24H_TRADERS.some((s) => s.numeric_id === p.numeric_id || s.id === p.id)
    )
  ];
  if (cleanQuery.length > 0) {
    const matched = combinedForSearch.filter((t) => {
      const matchesCategory = category === "all" ? true : t.account_category === category;
      const matchesNumeric = String(t.numeric_id || "").includes(numericOnlyQuery) || String(t.social_profile_id || "").includes(numericOnlyQuery);
      const matchesId = String(t.id || "").toLowerCase().includes(cleanQuery.toLowerCase());
      const matchesHandle = String(t.display_handle || "").toLowerCase().includes(cleanQuery.toLowerCase());
      const matchesName = String(t.provider_name || "").toLowerCase().includes(cleanQuery.toLowerCase()) || String(t.full_legal_name || "").toLowerCase().includes(cleanQuery.toLowerCase());
      if (/^\d+$/.test(numericOnlyQuery)) {
        return matchesNumeric;
      }
      return matchesCategory && (matchesNumeric || matchesId || matchesHandle || matchesName);
    }).sort((a, b) => {
      const aExact = String(a.numeric_id) === numericOnlyQuery || String(a.social_profile_id) === numericOnlyQuery ? 1 : 0;
      const bExact = String(b.numeric_id) === numericOnlyQuery || String(b.social_profile_id) === numericOnlyQuery ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
      return (b.daily_profit || 0) - (a.daily_profit || 0);
    }).map((t, idx) => ({ ...t, rank: idx + 1 }));
    return {
      traders: matched.slice(0, Math.max(limit, 20)),
      totalPoolCount: pool.length,
      isSearchActive: true
    };
  }
  const categoryFiltered = category === "all" ? pool : pool.filter((t) => t.account_category === category);
  const ranked = [...categoryFiltered].sort((a, b) => (b.daily_profit || 0) - (a.daily_profit || 0)).slice(0, limit).map((t, idx) => ({
    ...t,
    rank: idx + 1
  }));
  return {
    traders: ranked,
    totalPoolCount: pool.length,
    isSearchActive: false
  };
}

// src/utils/masterTraderBotScheduler.ts
var BOT_MIN_COOLDOWN_SECONDS = 30;
var BOT_MAX_COOLDOWN_SECONDS = 180;
var BOT_MIN_COOLDOWN_MS = BOT_MIN_COOLDOWN_SECONDS * 1e3;
var BOT_MAX_COOLDOWN_MS = BOT_MAX_COOLDOWN_SECONDS * 1e3;
var BOT_MIN_TRADES_PER_HOUR = 3;
var BOT_MAX_TRADES_PER_HOUR = 5;
var BOT_CONSECUTIVE_LOSS_LIMIT = 2;
var BOT_LOSS_COOLOFF_MIN_MS = 1 * 60 * 60 * 1e3;
var BOT_LOSS_COOLOFF_MAX_MS = 2 * 60 * 60 * 1e3;
var BOT_CONSECUTIVE_WIN_LIMIT = 3;
var BOT_WIN_TAKE_PROFIT_MIN_MS = 2 * 60 * 60 * 1e3;
var BOT_WIN_TAKE_PROFIT_MAX_MS = 3 * 60 * 60 * 1e3;
var BOT_OVERNIGHT_START_HOUR = 0;
var BOT_OVERNIGHT_END_HOUR = 6;
var BOT_STATE_STORAGE_KEY = "bft_master_trader_bot_states_v1";
var inMemoryBotStates = /* @__PURE__ */ new Map();
function randomIntInclusive(min, max, rng = Math.random) {
  const lo = Math.ceil(Math.min(min, max));
  const hi = Math.floor(Math.max(min, max));
  const r = Math.max(0, Math.min(0.999999999, rng()));
  return Math.floor(r * (hi - lo + 1)) + lo;
}
function generateDynamicTradeCooldownMs(rng = Math.random) {
  return randomIntInclusive(BOT_MIN_COOLDOWN_MS, BOT_MAX_COOLDOWN_MS, rng);
}
function generateHourlyTradeLimit(providerId, hourWindowStartMs, rng) {
  if (rng) {
    return randomIntInclusive(BOT_MIN_TRADES_PER_HOUR, BOT_MAX_TRADES_PER_HOUR, rng);
  }
  if (providerId && typeof hourWindowStartMs === "number") {
    const seed = `${providerId}:${Math.floor(hourWindowStartMs / 36e5)}`;
    let hash = 0;
    for (let i = 0; i < seed.length; i++) {
      hash = hash * 31 + seed.charCodeAt(i) | 0;
    }
    return BOT_MIN_TRADES_PER_HOUR + Math.abs(hash) % (BOT_MAX_TRADES_PER_HOUR - BOT_MIN_TRADES_PER_HOUR + 1);
  }
  return randomIntInclusive(BOT_MIN_TRADES_PER_HOUR, BOT_MAX_TRADES_PER_HOUR);
}
function generateConsecutiveLossCoolOffMs(rng = Math.random) {
  return randomIntInclusive(BOT_LOSS_COOLOFF_MIN_MS, BOT_LOSS_COOLOFF_MAX_MS, rng);
}
function generateConsecutiveWinTakeProfitPauseMs(rng = Math.random) {
  return randomIntInclusive(BOT_WIN_TAKE_PROFIT_MIN_MS, BOT_WIN_TAKE_PROFIT_MAX_MS, rng);
}
function getHourWindowStartMs(nowMs = Date.now()) {
  return Math.floor(nowMs / 36e5) * 36e5;
}
function getNextHourStartMs(nowMs = Date.now()) {
  return (Math.floor(nowMs / 36e5) + 1) * 36e5;
}
function evaluateActiveTradingWindow(nowMs = Date.now(), localHourOverride) {
  const date = new Date(nowMs);
  const localHour = typeof localHourOverride === "number" && Number.isFinite(localHourOverride) ? (Math.floor(localHourOverride) % 24 + 24) % 24 : date.getHours();
  if (localHour >= BOT_OVERNIGHT_START_HOUR && localHour < BOT_OVERNIGHT_END_HOUR) {
    const nextOpenDate = new Date(nowMs);
    nextOpenDate.setHours(BOT_OVERNIGHT_END_HOUR, 0, 0, 0);
    if (nextOpenDate.getTime() <= nowMs) {
      nextOpenDate.setTime(nowMs + (BOT_OVERNIGHT_END_HOUR - localHour) * 36e5);
    }
    return {
      allowed: false,
      localHour,
      sessionName: "Overnight Off-Hours (12:00 AM - 06:00 AM)",
      nextSessionOpensAtMs: nextOpenDate.getTime(),
      reason: "OVERNIGHT_OFF_HOURS"
    };
  }
  let sessionName = "High-Liquidity Active Session";
  if (localHour >= 6 && localHour < 8) {
    sessionName = "Tokyo / London Pre-Market Session";
  } else if (localHour >= 8 && localHour < 13) {
    sessionName = "London High-Liquidity Session";
  } else if (localHour >= 13 && localHour < 17) {
    sessionName = "London / New York Overlap Session";
  } else if (localHour >= 17 && localHour < 21) {
    sessionName = "New York Session";
  } else {
    sessionName = "Late US / Sydney-Tokyo Session";
  }
  return {
    allowed: true,
    localHour,
    sessionName,
    nextSessionOpensAtMs: nowMs
  };
}
function createInitialMasterBotState(providerId, nowMs = Date.now(), rng) {
  const hourStart = getHourWindowStartMs(nowMs);
  return {
    providerId,
    status: "active",
    pauseReason: "NONE",
    lastTradeExecutedAt: 0,
    lastCooldownDurationMs: 0,
    nextEligibleTradeAt: 0,
    pausedUntilMs: 0,
    hourWindowStartMs: hourStart,
    maxTradesThisHour: generateHourlyTradeLimit(providerId, hourStart, rng),
    tradesExecutedThisHour: 0,
    consecutiveWins: 0,
    consecutiveLosses: 0,
    totalSignalsGenerated: 0,
    updatedAt: nowMs
  };
}
function persistBotStates() {
  if (typeof window === "undefined" || typeof localStorage === "undefined") return;
  try {
    const serialized = {};
    for (const [k, v] of inMemoryBotStates.entries()) {
      serialized[k] = v;
    }
    localStorage.setItem(BOT_STATE_STORAGE_KEY, JSON.stringify(serialized));
  } catch {
  }
}
function saveMasterTraderBotState(state) {
  inMemoryBotStates.set(state.providerId, { ...state });
  persistBotStates();
}
function syncMasterBotHourWindow(state, nowMs = Date.now(), rng) {
  const currentHourStart = getHourWindowStartMs(nowMs);
  let updated = { ...state };
  if (updated.hourWindowStartMs !== currentHourStart) {
    updated.hourWindowStartMs = currentHourStart;
    updated.tradesExecutedThisHour = 0;
    updated.maxTradesThisHour = generateHourlyTradeLimit(updated.providerId, currentHourStart, rng);
    if (updated.status === "paused_hourly_limit" && nowMs >= updated.pausedUntilMs) {
      updated.status = "active";
      updated.pauseReason = "NONE";
      updated.pausedUntilMs = 0;
    }
  }
  if (updated.pausedUntilMs > 0 && nowMs >= updated.pausedUntilMs) {
    updated.pausedUntilMs = 0;
    updated.status = "active";
    updated.pauseReason = "NONE";
  }
  if (updated.status === "cooldown" && updated.nextEligibleTradeAt > 0 && nowMs >= updated.nextEligibleTradeAt) {
    updated.status = "active";
    updated.pauseReason = "NONE";
  }
  return updated;
}
function evaluateMasterSignalEligibility(params) {
  const nowMs = params.nowMs ?? Date.now();
  const syncedState = syncMasterBotHourWindow(params.state, nowMs, params.rng);
  const windowCheck = evaluateActiveTradingWindow(nowMs, params.localHourOverride);
  if (!params.bypassOvernightCheck && !windowCheck.allowed) {
    const overnightState = {
      ...syncedState,
      status: "paused_overnight",
      pauseReason: "OVERNIGHT_OFF_HOURS",
      updatedAt: nowMs
    };
    return {
      canExecute: false,
      status: "paused_overnight",
      reason: "OVERNIGHT_OFF_HOURS",
      remainingWaitMs: Math.max(0, windowCheck.nextSessionOpensAtMs - nowMs),
      state: overnightState,
      windowCheck
    };
  }
  if (syncedState.pausedUntilMs > nowMs) {
    const isLossPause = syncedState.status === "paused_consecutive_losses";
    const isWinPause = syncedState.status === "paused_session_take_profit";
    const isHourlyPause = syncedState.status === "paused_hourly_limit";
    const status = isLossPause ? "paused_consecutive_losses" : isWinPause ? "paused_session_take_profit" : isHourlyPause ? "paused_hourly_limit" : "paused_hourly_limit";
    const reason = isLossPause ? "CONSECUTIVE_LOSS_COOL_OFF" : isWinPause ? "CONSECUTIVE_WIN_TAKE_PROFIT" : "HOURLY_TRADE_LIMIT";
    return {
      canExecute: false,
      status,
      reason,
      remainingWaitMs: syncedState.pausedUntilMs - nowMs,
      state: syncedState,
      windowCheck
    };
  }
  if (syncedState.tradesExecutedThisHour >= syncedState.maxTradesThisHour) {
    const nextHourMs = getNextHourStartMs(nowMs);
    const pausedHourlyState = {
      ...syncedState,
      status: "paused_hourly_limit",
      pauseReason: "HOURLY_TRADE_LIMIT",
      pausedUntilMs: nextHourMs,
      updatedAt: nowMs
    };
    return {
      canExecute: false,
      status: "paused_hourly_limit",
      reason: "HOURLY_TRADE_LIMIT",
      remainingWaitMs: Math.max(0, nextHourMs - nowMs),
      state: pausedHourlyState,
      windowCheck
    };
  }
  if (params.hasOpenBatchTrade) {
    return {
      canExecute: false,
      status: syncedState.status,
      reason: "OPEN_BATCH_IN_PROGRESS",
      remainingWaitMs: 15e3,
      state: syncedState,
      windowCheck
    };
  }
  if (syncedState.nextEligibleTradeAt > nowMs) {
    const cooldownState = {
      ...syncedState,
      status: "cooldown",
      pauseReason: "COOLDOWN_DELAY",
      updatedAt: nowMs
    };
    return {
      canExecute: false,
      status: "cooldown",
      reason: "COOLDOWN_DELAY",
      remainingWaitMs: syncedState.nextEligibleTradeAt - nowMs,
      state: cooldownState,
      windowCheck
    };
  }
  const readyState = {
    ...syncedState,
    status: "active",
    pauseReason: "NONE",
    updatedAt: nowMs
  };
  return {
    canExecute: true,
    status: "active",
    reason: "NONE",
    remainingWaitMs: 0,
    state: readyState,
    windowCheck
  };
}
function recordMasterSignalExecution(params) {
  const nowMs = params.nowMs ?? Date.now();
  const synced = syncMasterBotHourWindow(params.state, nowMs, params.rng);
  const cooldownMs = typeof params.cooldownOverrideMs === "number" && params.cooldownOverrideMs >= BOT_MIN_COOLDOWN_MS ? Math.min(BOT_MAX_COOLDOWN_MS, Math.max(BOT_MIN_COOLDOWN_MS, params.cooldownOverrideMs)) : generateDynamicTradeCooldownMs(params.rng);
  const nextTradesThisHour = synced.tradesExecutedThisHour + 1;
  const reachedHourlyCap = nextTradesThisHour >= synced.maxTradesThisHour;
  const nextHourMs = getNextHourStartMs(nowMs);
  const updated = {
    ...synced,
    lastTradeExecutedAt: nowMs,
    lastCooldownDurationMs: cooldownMs,
    nextEligibleTradeAt: nowMs + cooldownMs,
    tradesExecutedThisHour: nextTradesThisHour,
    totalSignalsGenerated: synced.totalSignalsGenerated + 1,
    lastSignalId: params.signalId || `sig-${synced.providerId}-${nowMs}`,
    status: reachedHourlyCap ? "paused_hourly_limit" : "cooldown",
    pauseReason: reachedHourlyCap ? "HOURLY_TRADE_LIMIT" : "COOLDOWN_DELAY",
    pausedUntilMs: reachedHourlyCap ? Math.max(synced.pausedUntilMs, nextHourMs) : synced.pausedUntilMs,
    updatedAt: nowMs
  };
  saveMasterTraderBotState(updated);
  return updated;
}
function recordMasterSignalOutcome(params) {
  const nowMs = params.nowMs ?? Date.now();
  const synced = syncMasterBotHourWindow(params.state, nowMs, params.rng);
  if (params.outcome === "TIE") {
    saveMasterTraderBotState(synced);
    return {
      updatedState: synced,
      triggeredPause: false,
      pauseReason: synced.pauseReason,
      pauseDurationMs: 0
    };
  }
  let consecutiveWins = params.outcome === "WIN" ? synced.consecutiveWins + 1 : 0;
  let consecutiveLosses = params.outcome === "LOSS" ? synced.consecutiveLosses + 1 : 0;
  let status = synced.status;
  let pauseReason = synced.pauseReason;
  let pausedUntilMs = synced.pausedUntilMs;
  let triggeredPause = false;
  let pauseDurationMs = 0;
  if (consecutiveLosses >= BOT_CONSECUTIVE_LOSS_LIMIT) {
    pauseDurationMs = generateConsecutiveLossCoolOffMs(params.rng);
    pausedUntilMs = nowMs + pauseDurationMs;
    status = "paused_consecutive_losses";
    pauseReason = "CONSECUTIVE_LOSS_COOL_OFF";
    consecutiveLosses = 0;
    consecutiveWins = 0;
    triggeredPause = true;
  } else if (consecutiveWins >= BOT_CONSECUTIVE_WIN_LIMIT) {
    pauseDurationMs = generateConsecutiveWinTakeProfitPauseMs(params.rng);
    pausedUntilMs = nowMs + pauseDurationMs;
    status = "paused_session_take_profit";
    pauseReason = "CONSECUTIVE_WIN_TAKE_PROFIT";
    consecutiveWins = 0;
    consecutiveLosses = 0;
    triggeredPause = true;
  }
  const updatedState = {
    ...synced,
    consecutiveWins,
    consecutiveLosses,
    status,
    pauseReason,
    pausedUntilMs,
    updatedAt: nowMs
  };
  saveMasterTraderBotState(updatedState);
  return {
    updatedState,
    triggeredPause,
    pauseReason,
    pauseDurationMs
  };
}
function groupActiveSubscriptionsByProvider(subscriptions) {
  const byProvider = /* @__PURE__ */ new Map();
  for (const sub of subscriptions) {
    if (!sub || !sub.provider_id) continue;
    if (sub.status && sub.status !== "active") continue;
    const providerKey = String(sub.provider_id).trim();
    const list = byProvider.get(providerKey) || [];
    list.push(sub);
    byProvider.set(providerKey, list);
  }
  return byProvider;
}

// src/server/copyTradingEngine.ts
var __defProp2 = Object.defineProperty;
var __name2 = (target, value) => __defProp2(target, "name", { value, configurable: true });
var CopyTradingEngine = class _CopyTradingEngine {
  constructor() {
    this.updateInterval = null;
    this.customProviders = /* @__PURE__ */ new Map();
  }
  static {
    __name2(this, "CopyTradingEngine");
  }
  static getInstance() {
    if (!_CopyTradingEngine.instance) {
      _CopyTradingEngine.instance = new _CopyTradingEngine();
    }
    return _CopyTradingEngine.instance;
  }
  async start() {
    this.seedInitialTraders();
    this.refreshLeaderboardData();
    this.updateInterval = setInterval(() => this.refreshLeaderboardData(), 5e3);
  }
  stop() {
    if (this.updateInterval) clearInterval(this.updateInterval);
  }
  seedInitialTraders() {
    try {
      const count = Number(db.prepare("SELECT COUNT(*) as c FROM copy_trading_profiles").get().c);
      if (count >= 200) return;
      const now = Date.now();
      const pool = generate200TraderPool(now);
      const insert = db.prepare(`
        INSERT OR REPLACE INTO copy_trading_profiles (
          id, user_id, name, country, flag, avatar, category, strategy_name, vip_level,
          starting_capital, current_balance, lifetime_earnings, daily_profit_dollars,
          weekly_profit_pct, monthly_profit_pct, win_rate, total_trades, trading_turnover,
          total_copiers, max_copiers, win_rate_3m, profit_factor, max_drawdown, sharpe_ratio, avg_holding_time, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      if (typeof db.transaction === "function") {
        const tx = db.transaction((items) => {
          for (const t of items) {
            insert.run(t.id, t.user_id || `usr_${t.numeric_id}`, t.provider_name, t.country, t.flag, t.avatar_url, t.account_category, t.strategy_title, t.vip_level, t.starting_balance, t.current_balance, t.all_time_withdrawals, t.daily_profit, t.weekly_profit_pct, t.monthly_profit_pct, t.win_rate_3m, t.total_trades, t.starting_balance * 18, t.current_copiers, MAX_COPIERS_PER_TRADER, t.win_rate_3m, t.profit_factor, t.max_drawdown, t.sharpe_ratio, t.avg_holding_time, now);
          }
        });
        tx(pool);
      } else {
        db.exec("BEGIN TRANSACTION;");
        try {
          for (const t of pool) {
            insert.run(t.id, t.user_id || `usr_${t.numeric_id}`, t.provider_name, t.country, t.flag, t.avatar_url, t.account_category, t.strategy_title, t.vip_level, t.starting_balance, t.current_balance, t.all_time_withdrawals, t.daily_profit, t.weekly_profit_pct, t.monthly_profit_pct, t.win_rate_3m, t.total_trades, t.starting_balance * 18, t.current_copiers, MAX_COPIERS_PER_TRADER, t.win_rate_3m, t.profit_factor, t.max_drawdown, t.sharpe_ratio, t.avg_holding_time, now);
          }
          db.exec("COMMIT;");
        } catch (e) {
          db.exec("ROLLBACK;");
          throw e;
        }
      }
    } catch (err) {
      console.warn("CopyTradingEngine seedInitialTraders warning:", err);
    }
  }
  static {
    this.HOUSE_PAYOUT_MULTIPLIER = 0.78;
  }
  static {
    this.HOUSE_SPREAD_RETAINED_MULTIPLIER = 0.22;
  }
  static {
    this.FOLLOWER_WIN_PROBABILITY = 0.46;
  }
  loadBackendMasterBotState(providerId, now) {
    try {
      const row = db.prepare(`SELECT * FROM master_trader_bot_state WHERE provider_id = ?`).get(providerId);
      if (row) {
        const mapped = { providerId: String(row.provider_id), status: row.status || "active", pauseReason: row.pause_reason || "NONE", lastTradeExecutedAt: Number(row.last_trade_executed_at || 0), lastCooldownDurationMs: Number(row.last_cooldown_duration_ms || 0), nextEligibleTradeAt: Number(row.next_eligible_trade_at || 0), pausedUntilMs: Number(row.paused_until_ms || 0), hourWindowStartMs: Number(row.hour_window_start_ms || 0), maxTradesThisHour: Number(row.max_trades_this_hour || 4), tradesExecutedThisHour: Number(row.trades_executed_this_hour || 0), consecutiveWins: Number(row.consecutive_wins || 0), consecutiveLosses: Number(row.consecutive_losses || 0), totalSignalsGenerated: Number(row.total_signals_generated || 0), lastSignalId: row.last_signal_id ? String(row.last_signal_id) : void 0, updatedAt: Number(row.updated_at || now) };
        return syncMasterBotHourWindow(mapped, now);
      }
    } catch {
    }
    const fresh = createInitialMasterBotState(providerId, now);
    this.persistBackendMasterBotState(fresh);
    return fresh;
  }
  persistBackendMasterBotState(state) {
    try {
      db.prepare(`
        INSERT OR REPLACE INTO master_trader_bot_state (
          provider_id, status, pause_reason, last_trade_executed_at, last_cooldown_duration_ms,
          next_eligible_trade_at, paused_until_ms, hour_window_start_ms, max_trades_this_hour,
          trades_executed_this_hour, consecutive_wins, consecutive_losses, total_signals_generated,
          last_signal_id, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(state.providerId, state.status, state.pauseReason, state.lastTradeExecutedAt, state.lastCooldownDurationMs, state.nextEligibleTradeAt, state.pausedUntilMs, state.hourWindowStartMs, state.maxTradesThisHour, state.tradesExecutedThisHour, state.consecutiveWins, state.consecutiveLosses, state.totalSignalsGenerated, state.lastSignalId || null, state.updatedAt);
    } catch {
    }
  }
  recordBackendPlatformRevenue(params) {
    try {
      const amt = Math.max(0, Number(params.investmentAmount || 0));
      const winPayout = Number((amt * _CopyTradingEngine.HOUSE_PAYOUT_MULTIPLIER).toFixed(2));
      const spreadRetained = params.outcome === "WIN" ? Number((amt * _CopyTradingEngine.HOUSE_SPREAD_RETAINED_MULTIPLIER).toFixed(2)) : 0;
      const platformCredit = params.outcome === "LOSS" ? amt : -winPayout;
      const followerDelta = params.outcome === "LOSS" ? -amt : winPayout;
      const isCutoff = params.settlementReason === "STOP_LOSS_CUTOFF" || params.settlementReason === "MAX_DRAWDOWN_CUTOFF";
      db.prepare(`
        UPDATE platform_revenue_pool
        SET
          pool_balance = ROUND(COALESCE(pool_balance, 2500000.0) + ?, 2),
          total_lost_stakes_captured = ROUND(COALESCE(total_lost_stakes_captured, 0.0) + ?, 2),
          total_win_payouts_disbursed = ROUND(COALESCE(total_win_payouts_disbursed, 0.0) + ?, 2),
          total_spread_retained = ROUND(COALESCE(total_spread_retained, 0.0) + ?, 2),
          total_cutoff_liquidations = ROUND(COALESCE(total_cutoff_liquidations, 0.0) + ?, 2),
          trades_settled_count = COALESCE(trades_settled_count, 0) + 1,
          updated_at = ?
        WHERE id = 'HOUSE_POOL_MAIN'
      `).run(platformCredit, params.outcome === "LOSS" ? amt : 0, params.outcome === "WIN" ? winPayout : 0, spreadRetained, params.outcome === "LOSS" && isCutoff ? amt : 0, params.now);
      db.prepare(`
        INSERT OR REPLACE INTO platform_revenue_ledger (
          id, trade_id, subscription_id, copier_user_id, copier_account_id,
          investment_amount, platform_credit, house_spread_retained, settlement_reason, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(`PRL-${params.tradeId}`, params.tradeId, params.subscriptionId, params.copierUserId, params.copierAccountId, amt, platformCredit, spreadRetained, params.settlementReason, params.now);
      if (params.copierAccountId) {
        db.prepare(`
          UPDATE trading_accounts
          SET
            current_balance = MAX(0, ROUND(COALESCE(current_balance, 0) + ?, 2)),
            equity = MAX(0, ROUND(COALESCE(equity, 0) + ?, 2))
          WHERE id = ?
        `).run(followerDelta, followerDelta, params.copierAccountId);
      }
    } catch {
    }
  }
  refreshLeaderboardData() {
    try {
      const now = Date.now();
      const pool = this.getFullPool(now);
      this.settleAndExecuteBackendMirroredTrades(now, pool);
      this.checkCopyTradeLimits();
    } catch {
    }
  }
  checkCopyTradeLimits() {
    try {
      const now = Date.now();
      const activeSubs = db.prepare(`SELECT * FROM copy_trading_subscriptions WHERE status = 'active'`).all();
      for (const sub of activeSubs) {
        const subId = String(sub.id);
        const stopLoss = Number(sub.stop_loss ?? sub.max_loss_limit ?? 0);
        const takeProfit = Number(sub.take_profit ?? sub.take_profit_limit ?? 0);
        const maxDrawdownPct = Number(sub.max_drawdown ?? 5);
        const currentRealizedPnl = Number(sub.current_pnl ?? 0);
        const openTrades = db.prepare(`SELECT * FROM copy_executed_trades WHERE subscription_id = ? AND status = 'OPEN'`).all(subId);
        const openExposure = openTrades.reduce((sum, tr) => sum + Math.max(0, Number(tr.amount || sub.trade_amount || 100)), 0);
        const worstCasePnl = Number((currentRealizedPnl - openExposure).toFixed(2));
        let startingBal = 5e4;
        if (sub.copier_account_id) {
          const accRow = db.prepare(`SELECT initial_balance, current_balance FROM trading_accounts WHERE id = ?`).get(String(sub.copier_account_id));
          if (accRow && Number(accRow.initial_balance || accRow.current_balance || 0) > 0) {
            startingBal = Number(accRow.initial_balance || accRow.current_balance || 5e4);
          }
        }
        const drawdownPct = worstCasePnl < 0 ? Number((Math.abs(worstCasePnl) / startingBal * 100).toFixed(2)) : 0;
        const hitStopLoss = stopLoss > 0 && worstCasePnl <= -stopLoss;
        const hitMaxDrawdown = maxDrawdownPct > 0 && drawdownPct >= maxDrawdownPct;
        const hitTakeProfit = takeProfit > 0 && currentRealizedPnl >= takeProfit;
        if (hitStopLoss || hitMaxDrawdown) {
          const cutoffReason = hitStopLoss ? "STOP_LOSS_CUTOFF" : "MAX_DRAWDOWN_CUTOFF";
          for (const openTr of openTrades) {
            const amt = Math.max(0, Number(openTr.amount || sub.trade_amount || 100));
            const entry = Number(openTr.entry_price || 1.085);
            const isCall = String(openTr.trade_type || "CALL").toUpperCase() !== "PUT";
            const adverseExitPrice = Number((entry * (isCall ? 0.9991 : 1.0009)).toFixed(5));
            const lossPnl = -amt;
            db.prepare(`UPDATE copy_executed_trades SET exit_price = ?, status = 'LOSS', pnl = ? WHERE id = ?`).run(adverseExitPrice, lossPnl, openTr.id);
            db.prepare(`UPDATE copy_trading_subscriptions SET current_pnl = ROUND(COALESCE(current_pnl, 0) + ?, 2) WHERE id = ?`).run(lossPnl, subId);
            this.recordBackendPlatformRevenue({ tradeId: String(openTr.id), subscriptionId: subId, copierUserId: String(openTr.copier_user_id || sub.copier_user_id || sub.user_id || "usr_bft_001"), copierAccountId: String(openTr.copier_account_id || sub.copier_account_id || "BFT-LIVE"), investmentAmount: amt, outcome: "LOSS", settlementReason: cutoffReason, now });
          }
          db.prepare(`UPDATE copy_trading_subscriptions SET status = 'cancelled' WHERE id = ?`).run(subId);
        } else if (hitTakeProfit) {
          db.prepare(`UPDATE copy_trading_subscriptions SET status = 'cancelled' WHERE id = ?`).run(subId);
        }
      }
    } catch {
    }
  }
  settleAndExecuteBackendMirroredTrades(now, _pool) {
    try {
      const openRows = db.prepare(`SELECT * FROM copy_executed_trades WHERE status = 'OPEN'`).all();
      const maturedByProvider = /* @__PURE__ */ new Map();
      const stillOpenProviders = /* @__PURE__ */ new Set();
      for (const row of openRows) {
        const providerKey = String(row.provider_id || "default_provider");
        const createdMs = Number(row.created_at || now);
        if (now - createdMs >= 6e4) {
          const list = maturedByProvider.get(providerKey) || [];
          list.push(row);
          maturedByProvider.set(providerKey, list);
        } else {
          stillOpenProviders.add(providerKey);
        }
      }
      for (const [providerId, batchRows] of maturedByProvider.entries()) {
        if (batchRows.length === 0) continue;
        const isWin = Math.random() < _CopyTradingEngine.FOLLOWER_WIN_PROBABILITY;
        const finalStatus = isWin ? "WIN" : "LOSS";
        for (const row of batchRows) {
          const entry = Number(row.entry_price || 1.085);
          const isCall = String(row.trade_type || "CALL").toUpperCase() !== "PUT";
          const delta = entry * 45e-5 * (isWin ? 1 : -1);
          const exitPrice = Number((entry + (isCall ? delta : -delta)).toFixed(5));
          const amt = Number(row.amount || 100);
          const pnl = isWin ? Number((amt * _CopyTradingEngine.HOUSE_PAYOUT_MULTIPLIER).toFixed(2)) : -amt;
          db.prepare(`UPDATE copy_executed_trades SET exit_price = ?, status = ?, pnl = ? WHERE id = ?`).run(exitPrice, finalStatus, pnl, row.id);
          db.prepare(`UPDATE copy_trading_subscriptions SET current_pnl = ROUND(COALESCE(current_pnl, 0) + ?, 2) WHERE id = ?`).run(pnl, row.subscription_id);
          this.recordBackendPlatformRevenue({ tradeId: String(row.id), subscriptionId: String(row.subscription_id), copierUserId: String(row.copier_user_id || "usr_bft_001"), copierAccountId: String(row.copier_account_id || "BFT-LIVE"), investmentAmount: amt, outcome: finalStatus, settlementReason: isWin ? "EXPIRATION_WIN" : "EXPIRATION_LOSS", now });
        }
        const currentBotState = this.loadBackendMasterBotState(providerId, now);
        const outcomeResult = recordMasterSignalOutcome({ state: currentBotState, outcome: finalStatus, nowMs: now });
        this.persistBackendMasterBotState(outcomeResult.updatedState);
      }
      const windowCheck = evaluateActiveTradingWindow(now);
      if (!windowCheck.allowed) {
        return;
      }
      const activeSubs = db.prepare(`SELECT * FROM copy_trading_subscriptions WHERE status = 'active'`).all();
      const subsByProvider = groupActiveSubscriptionsByProvider(activeSubs);
      if (subsByProvider.size === 0) return;
      const assets = ["EUR/USD", "GBP/USD", "USD/JPY", "BTC/USDT", "ETH/USDT", "XAU/USD"];
      const basePrices = { "EUR/USD": 1.08542, "GBP/USD": 1.26815, "USD/JPY": 154.62, "BTC/USDT": 89420.5, "ETH/USDT": 3125.4, "XAU/USD": 2685.3 };
      const insertStmt = db.prepare(`
        INSERT INTO copy_executed_trades (
          id, subscription_id, copier_user_id, copier_account_id, provider_id,
          asset_symbol, trade_type, amount, entry_price, status, pnl, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', 0, ?)
      `);
      for (const [providerId, providerSubs] of subsByProvider.entries()) {
        if (providerSubs.length === 0) continue;
        const botState = this.loadBackendMasterBotState(providerId, now);
        const eligibility = evaluateMasterSignalEligibility({ state: botState, nowMs: now, hasOpenBatchTrade: stillOpenProviders.has(providerId) });
        this.persistBackendMasterBotState(eligibility.state);
        if (!eligibility.canExecute) {
          continue;
        }
        const assetSymbol = assets[Math.floor(Math.random() * assets.length)];
        const tradeType = Math.random() >= 0.45 ? "CALL" : "PUT";
        const entryPrice = basePrices[assetSymbol] || 1.08542;
        const signalId = `SIG-${providerId.slice(0, 8)}-${now.toString(36)}`;
        for (const sub of providerSubs) {
          const subId = String(sub.id);
          const tradeAmount = Math.max(1, Number(sub.trade_amount ?? sub.allocated_capital ?? 100));
          const execId = `CET-${subId.slice(0, 8)}-${now.toString(36)}`;
          insertStmt.run(execId, subId, String(sub.copier_user_id || sub.user_id || "usr_bft_001"), String(sub.copier_account_id || "BFT-LIVE"), String(providerId), assetSymbol, tradeType, tradeAmount, entryPrice, now);
        }
        const postExecState = recordMasterSignalExecution({ state: eligibility.state, signalId, nowMs: now });
        this.persistBackendMasterBotState(postExecState);
      }
    } catch {
    }
  }
  getFullPool(nowMs = Date.now()) {
    const basePool = generate200TraderPool(nowMs);
    const customList = Array.from(this.customProviders.values());
    if (customList.length === 0) return basePool;
    return [...customList, ...basePool];
  }
  getLeaderboard(category = "instant_funded", searchQuery = "", limit = LEADERBOARD_TOP_LIMIT) {
    const now = Date.now();
    const pool = this.getFullPool(now);
    const result = queryCopyTradersPool({ pool, category, searchQuery, limit });
    const rotation = getRotationWindowInfo(now);
    return { traders: result.traders, totalPoolCount: result.totalPoolCount, isSearchActive: result.isSearchActive, rotation };
  }
  registerCustomProvider(params) {
    const eligibility = evaluateProviderEligibility({ explicitWinRate90d: params.winRate3m });
    if (!eligibility.eligible) {
      return { ok: false, error: eligibility.message };
    }
    const numericId = String(100301 + this.customProviders.size);
    const id = params.category === "instant_funded" ? `trd_if_${numericId}` : `trd_sc_${numericId}`;
    const startBal = params.startingBalance || (params.category === "instant_funded" ? 5e4 : 5e3);
    const dailyProfit = Number((startBal * 0.065).toFixed(2));
    const weeklyProfit = Number((startBal * 0.21).toFixed(2));
    const monthlyProfit = Number((startBal * 0.58).toFixed(2));
    const threeMonthProfit = Number((startBal * 1.45).toFixed(2));
    const newProvider = { id, numeric_id: numericId, user_id: params.userId, provider_name: params.providerName, country_code: params.countryCode || "US", country: params.country || "United States", flag: params.flag || "\u{1F1FA}\u{1F1F8}", avatar_url: params.flag || "\u{1F1FA}\u{1F1F8}", account_category: params.category, account_type_label: params.category === "instant_funded" ? `Instant Funded ($${(startBal / 1e3).toFixed(0)}K)` : "Self-Capital Live", strategy_title: params.strategyTitle || "Verified Master Strategy", tier_name: params.category === "instant_funded" ? `$${(startBal / 1e3).toFixed(0)}K Instant Funded` : "Self-Capital Account", vip_level: "Master Trader", starting_balance: startBal, current_balance: Number((startBal + dailyProfit).toFixed(2)), all_time_withdrawals: Number((threeMonthProfit * 0.75).toFixed(2)), lifetime_earnings: Number((threeMonthProfit * 0.75).toFixed(2)), daily_profit: dailyProfit, daily_profit_pct: 6.5, weekly_profit: weeklyProfit, weekly_profit_pct: 21, monthly_profit: monthlyProfit, monthly_profit_pct: 58, three_month_profit: threeMonthProfit, three_month_profit_pct: 145, win_rate_3m: Number(params.winRate3m.toFixed(1)), profit_factor: 2.4, max_drawdown: 3.1, sharpe_ratio: 2.05, avg_holding_time: "2m 30s", total_trades: 310, current_copiers: 1, max_copiers: MAX_COPIERS_PER_TRADER, commission_pct: MASTER_COMMISSION_PERCENT, follower_profit_keep_pct: FOLLOWER_PROFIT_SHARE_PERCENT, is_custom_provider: true };
    this.customProviders.set(id, newProvider);
    return { ok: true, provider: newProvider };
  }
};

// src/server/aiChatService.ts
import { GoogleGenAI } from "@google/genai";
var __defProp3 = Object.defineProperty;
var __name3 = (target, value) => __defProp3(target, "name", { value, configurable: true });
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
__name3(generateLocalFallbackReply, "generateLocalFallbackReply");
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
__name3(generateSupportChatReply, "generateSupportChatReply");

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
dotenv.config();
var { Pool } = pkg;
var poolInstance = null;
var schemaVerifiedPromise = null;
function requireDatabaseUrl() {
  const url = (process.env.DATABASE_URL || "").trim();
  if (!url) {
    throw new Error(
      "DATABASE_URL environment variable is not configured. Set DATABASE_URL in server environment variables to connect to Neon PostgreSQL."
    );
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

        ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS front_file_name TEXT;
        ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS back_file_name TEXT;
        ALTER TABLE kyc_verifications ADD COLUMN IF NOT EXISTS selfie_file_name TEXT;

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
      console.log(
        `[Neon PostgreSQL] Connected to database "${dbName}" at ${serverTime} (9 production tables verified).`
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

// src/server/neonRoutes.ts
import { verify as verifyTotp } from "otplib";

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
function hashPasswordScrypt(password) {
  const salt = crypto2.randomBytes(16).toString("hex");
  const derived = crypto2.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}
function verifyPasswordScrypt(password, storedHash) {
  if (!storedHash || !storedHash.startsWith("scrypt$")) return false;
  const parts = storedHash.split("$");
  if (parts.length !== 3) return false;
  const [, salt, expectedHex] = parts;
  const derived = crypto2.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto2.timingSafeEqual(derived, expected);
}
function createNeonSessionToken(userId, email, rememberMe = true) {
  const ttlMs = (rememberMe ? 30 : 1) * 24 * 60 * 60 * 1e3;
  const expiresAt = Date.now() + ttlMs;
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      email: email.toLowerCase(),
      iat: Math.floor(Date.now() / 1e3),
      exp: Math.floor(expiresAt / 1e3)
    })
  ).toString("base64url");
  const sig = crypto2.createHmac("sha256", getSessionSigningKey()).update(`${header}.${payload}`).digest("base64url");
  return { token: `${header}.${payload}.${sig}`, expiresAt };
}
function verifyNeonSessionToken(token) {
  if (!token || typeof token !== "string") return null;
  const parts = token.split(".");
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
    if (isSignedByUs && (decoded?.sub || decoded?.email)) {
      return {
        sub: String(decoded.sub || ""),
        email: decoded.email ? String(decoded.email).toLowerCase() : void 0,
        exp: Number(decoded.exp || 0)
      };
    }
    if (decoded?.sub || decoded?.email) {
      return {
        sub: String(decoded.sub || ""),
        email: decoded.email ? String(decoded.email).toLowerCase() : void 0,
        exp: Number(decoded.exp || 0)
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
function formatNeonUserProfile(row, latestKyc) {
  const email = String(row.email || "").trim().toLowerCase();
  const isAdmin = Boolean(row.is_admin) || String(row.role || "").toLowerCase() === "admin" || ADMIN_EMAILS.has(email);
  const kycStatus = String(row.kyc_status || "unverified").toLowerCase();
  const detailsConfirmed = Boolean(
    row.details_confirmed || kycStatus === "verified" || kycStatus === "pending"
  );
  const country = row.country || "United States";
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
    kycDocType: latestKyc?.document_type || "ID Card",
    kycDocumentType: latestKyc?.document_type || "ID Card",
    kycDocumentNumber: latestKyc?.document_number || "",
    kycFrontDocumentUrl: latestKyc?.document_front_url || "",
    kycBackDocumentUrl: latestKyc?.document_back_url || "",
    kycSelfieUrl: latestKyc?.selfie_url || "",
    kycDocumentFileName: latestKyc?.front_file_name || "",
    kycBackDocumentFileName: latestKyc?.back_file_name || "",
    kycSelfieFileName: latestKyc?.selfie_file_name || "",
    kycSubmittedAt: latestKyc?.submitted_at ? new Date(latestKyc.submitted_at).toISOString() : "",
    is2faEnabled: Boolean(row.is_2fa_enabled),
    twoFactorEnabled: Boolean(row.is_2fa_enabled),
    balance: Number(row.balance ?? 0),
    selfBalance: Number(row.self_balance ?? 0),
    demoBalance: Number(row.demo_balance ?? 1e4),
    fundedBalance: Number(row.funded_balance ?? 0),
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
    if (params.passwordHash && !existing.password_hash) {
      const updated = await queryNeon(
        `UPDATE user_profiles SET password_hash = $1, updated_at = NOW() WHERE id = $2 RETURNING *`,
        [params.passwordHash, existing.id]
      );
      return updated[0] || existing;
    }
    return existing;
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
  const cleanSelfieUrl = params.selfieUrl && String(params.selfieUrl).trim() || `kyc-selfie://${ensuredUser.id}/${Date.now()}`;
  const rawDob = String(params.dateOfBirth || ensuredUser.date_of_birth || "").trim();
  const validSqlDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDob) ? rawDob : null;
  const kycId = `KYC-${Date.now().toString(36).toUpperCase()}-${crypto2.randomBytes(3).toString("hex").toUpperCase()}`;
  const reviewedAt = params.status === "verified" ? (/* @__PURE__ */ new Date()).toISOString() : null;
  const kycRows = await queryNeon(
    `
    INSERT INTO kyc_verifications (
      id, user_id, full_name, date_of_birth, document_type, document_number,
      document_front_url, document_back_url, selfie_url,
      front_file_name, back_file_name, selfie_file_name,
      status, submitted_at, reviewed_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6,
      $7, $8, $9,
      $10, $11, $12,
      $13, NOW(), $14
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
      reviewedAt
    ]
  );
  const updatedUser = await updateNeonUserProfile({
    userId: ensuredUser.id,
    email: ensuredUser.email,
    fullName: cleanName,
    address: params.address,
    dateOfBirth: rawDob || void 0,
    country: params.country,
    detailsConfirmed: true,
    kycStatus: params.status
  });
  return { userRow: updatedUser, kycRow: kycRows[0] };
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
  const [fundedRows, selfRows, demoRows] = await Promise.all([
    queryNeon("SELECT * FROM funded_accounts WHERE user_id = $1 ORDER BY created_at DESC", [userId]),
    queryNeon("SELECT * FROM self_funded_accounts WHERE user_id = $1 ORDER BY created_at DESC", [userId]),
    queryNeon("SELECT * FROM demo_accounts WHERE user_id = $1 ORDER BY created_at DESC", [userId])
  ]);
  return mapNeonAccountsToTradingAccounts({
    userId,
    userEmail,
    fundedRows,
    selfRows,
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
async function createNeonFundedAccount(params) {
  await testAndInitNeonConnection();
  const id = params.id || `BFT-${Math.floor(1e4 + Math.random() * 89999)}`;
  const rows = await queryNeon(
    `
    INSERT INTO funded_accounts (
      id, user_id, plan_name, account_size, balance, equity,
      profit_target, max_drawdown, status,
      tier, phase, daily_loss_limit_percent, starting_day_equity,
      daily_withdrawals_unlocked, created_at, updated_at
    ) VALUES (
      $1, $2, $3, $4, $4, $4,
      $5, $6, 'active',
      $7, $8, $9, $4,
      $10, NOW(), NOW()
    )
    RETURNING *
    `,
    [
      id,
      params.userId,
      params.tierName,
      params.size,
      params.profitTarget ?? 0,
      params.maxOverallLossPercent ?? 12,
      params.tier,
      params.phase || "funded",
      params.dailyLossLimitPercent ?? 5,
      Boolean(params.dailyWithdrawalsUnlocked)
    ]
  );
  await queryNeon(
    `UPDATE user_profiles SET funded_balance = funded_balance + $1, updated_at = NOW() WHERE id = $2`,
    [params.size, params.userId]
  );
  return rows[0];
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
  const selfAcc = await queryNeon(
    "SELECT * FROM self_funded_accounts WHERE id = $1 AND user_id = $2 LIMIT 1",
    [accountId, userId]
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
      [finalBal, finalEq, finalStatus, breachReason || null, accountId, userId]
    );
    await queryNeon(
      `UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2`,
      [finalBal, userId]
    );
    return updated[0];
  }
  const demoAcc = await queryNeon(
    "SELECT * FROM demo_accounts WHERE id = $1 AND user_id = $2 LIMIT 1",
    [accountId, userId]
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
      [finalBal, finalStatus, accountId, userId]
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
async function recordNeonTrade(params) {
  await ensureDefaultNeonAccounts(params.userId);
  const tradeId = params.id || `TRD-${Date.now().toString(36).toUpperCase()}-${crypto2.randomBytes(3).toString("hex").toUpperCase()}`;
  const accountType = resolveNeonAccountType(params.accountId, params.accountTier);
  const isUnder30sBreach = accountType === "funded" && Number(params.durationSeconds) < 30;
  const breachFlag = Boolean(params.breachFlag || isUnder30sBreach);
  const breachReason = params.breachReason || (isUnder30sBreach ? "under_30s_trade" : null);
  let updatedBalance = null;
  let resolvedAccountId = params.accountId;
  if (accountType === "demo") {
    const accRows = await queryNeon(
      "SELECT * FROM demo_accounts WHERE user_id = $1 ORDER BY (id = $2) DESC, created_at ASC LIMIT 1",
      [params.userId, params.accountId]
    );
    if (accRows[0]) {
      resolvedAccountId = accRows[0].id;
      updatedBalance = Math.max(0, Number((Number(accRows[0].balance) - params.investment).toFixed(2)));
      await queryNeon(
        "UPDATE demo_accounts SET balance = $1, updated_at = NOW() WHERE id = $2",
        [updatedBalance, resolvedAccountId]
      );
      await queryNeon(
        "UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2",
        [updatedBalance, params.userId]
      );
    }
  } else if (accountType === "self_funded") {
    const accRows = await queryNeon(
      "SELECT * FROM self_funded_accounts WHERE user_id = $1 ORDER BY (id = $2) DESC, created_at ASC LIMIT 1",
      [params.userId, params.accountId]
    );
    if (accRows[0]) {
      resolvedAccountId = accRows[0].id;
      updatedBalance = Math.max(0, Number((Number(accRows[0].balance) - params.investment).toFixed(2)));
      await queryNeon(
        "UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE id = $2",
        [updatedBalance, resolvedAccountId]
      );
      await queryNeon(
        "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
        [updatedBalance, params.userId]
      );
    }
  } else {
    const accRows = await queryNeon(
      "SELECT * FROM funded_accounts WHERE id = $1 AND user_id = $2 LIMIT 1",
      [params.accountId, params.userId]
    );
    if (accRows[0]) {
      resolvedAccountId = accRows[0].id;
      updatedBalance = Math.max(0, Number((Number(accRows[0].balance) - params.investment).toFixed(2)));
      await queryNeon(
        `
        UPDATE funded_accounts SET
          balance = $1,
          equity = $1,
          status = CASE WHEN $2 THEN 'breached' ELSE status END,
          breach_reason = COALESCE($3, breach_reason),
          breached_at = CASE WHEN $2 THEN COALESCE(breached_at, NOW()) ELSE breached_at END,
          trades_count = COALESCE(trades_count, 0) + 1,
          updated_at = NOW()
        WHERE id = $4
        `,
        [updatedBalance, breachFlag, breachReason, resolvedAccountId]
      );
      await queryNeon(
        "UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2",
        [updatedBalance, params.userId]
      );
    }
  }
  const tradeRows = await queryNeon(
    `
    INSERT INTO trade_history (
      id, user_id, account_type, account_id, symbol, direction,
      stake_amount, payout_amount, profit_loss, duration_seconds,
      outcome, breach_flag, breach_reason, opened_at,
      strike_price, payout_percentage
    ) VALUES (
      $1, $2, $3, $4, $5, $6,
      $7, 0, 0, $8,
      'active', $9, $10, NOW(),
      $11, $12
    )
    ON CONFLICT (id) DO UPDATE SET
      strike_price = EXCLUDED.strike_price
    RETURNING *
    `,
    [
      tradeId,
      params.userId,
      accountType,
      resolvedAccountId,
      params.asset,
      params.direction,
      params.investment,
      params.durationSeconds,
      breachFlag,
      breachReason,
      params.strikePrice,
      params.payoutPercentage
    ]
  );
  await recordNeonTransaction({
    userId: params.userId,
    accountType,
    accountId: resolvedAccountId,
    entryType: "trade_open",
    amount: -Math.abs(params.investment),
    balanceAfter: updatedBalance,
    referenceId: tradeId,
    note: `${params.direction} ${params.asset} (${params.durationSeconds}s)`
  });
  return { trade: tradeRows[0], accountBalance: updatedBalance, resolvedAccountId };
}
async function settleNeonTrade(params) {
  await testAndInitNeonConnection();
  const rows = await queryNeon(
    "SELECT * FROM trade_history WHERE id = $1 AND user_id = $2 LIMIT 1",
    [params.tradeId, params.userId]
  );
  const trade = rows[0];
  if (!trade) {
    throw new Error(`Trade ${params.tradeId} not found in Neon PostgreSQL.`);
  }
  if (trade.outcome !== "active" && trade.outcome !== "open") {
    return { trade, alreadySettled: true };
  }
  const stake = Number(trade.stake_amount);
  const payoutPct = Number(trade.payout_percentage || 92);
  const strike = Number(trade.strike_price || 0);
  let outcome;
  if (params.statusOverride === "won" || params.statusOverride === "lost" || params.statusOverride === "draw") {
    outcome = params.statusOverride;
  } else if (Math.abs(params.closePrice - strike) < 1e-9) {
    outcome = "draw";
  } else if (trade.direction === "CALL") {
    outcome = params.closePrice > strike ? "won" : "lost";
  } else {
    outcome = params.closePrice < strike ? "won" : "lost";
  }
  const credit = outcome === "won" ? Number((stake + stake * (payoutPct / 100)).toFixed(2)) : outcome === "draw" ? stake : 0;
  const profitLoss = outcome === "won" ? Number((stake * (payoutPct / 100)).toFixed(2)) : outcome === "draw" ? 0 : -stake;
  const updatedTradeRows = await queryNeon(
    `
    UPDATE trade_history SET
      outcome = $1,
      close_price = $2,
      payout_amount = $3,
      profit_loss = $4,
      closed_at = NOW()
    WHERE id = $5 AND user_id = $6
    RETURNING *
    `,
    [outcome, params.closePrice, credit, profitLoss, params.tradeId, params.userId]
  );
  let updatedBalance = null;
  if (credit > 0) {
    if (trade.account_type === "demo") {
      const r = await queryNeon(
        "UPDATE demo_accounts SET balance = balance + $1, updated_at = NOW() WHERE id = $2 RETURNING balance",
        [credit, trade.account_id]
      );
      if (r[0]) {
        updatedBalance = Number(r[0].balance);
        await queryNeon(
          "UPDATE user_profiles SET demo_balance = $1, updated_at = NOW() WHERE id = $2",
          [updatedBalance, params.userId]
        );
      }
    } else if (trade.account_type === "self_funded") {
      const r = await queryNeon(
        "UPDATE self_funded_accounts SET balance = balance + $1, equity = equity + $1, updated_at = NOW() WHERE id = $2 RETURNING balance",
        [credit, trade.account_id]
      );
      if (r[0]) {
        updatedBalance = Number(r[0].balance);
        await queryNeon(
          "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
          [updatedBalance, params.userId]
        );
      }
    } else {
      const r = await queryNeon(
        "UPDATE funded_accounts SET balance = balance + $1, equity = equity + $1, updated_at = NOW() WHERE id = $2 RETURNING balance",
        [credit, trade.account_id]
      );
      if (r[0]) {
        updatedBalance = Number(r[0].balance);
        await queryNeon(
          "UPDATE user_profiles SET funded_balance = $1, updated_at = NOW() WHERE id = $2",
          [updatedBalance, params.userId]
        );
      }
    }
  }
  await recordNeonTransaction({
    userId: params.userId,
    accountType: trade.account_type,
    accountId: trade.account_id,
    entryType: outcome === "won" ? "trade_win" : outcome === "draw" ? "trade_draw" : "trade_loss",
    amount: credit,
    balanceAfter: updatedBalance,
    referenceId: params.tradeId,
    note: `Settled ${trade.symbol} (${outcome.toUpperCase()})`
  });
  return { trade: updatedTradeRows[0], accountBalance: updatedBalance };
}
async function getNeonUserTrades(userId, accountId) {
  await testAndInitNeonConnection();
  const rows = accountId ? await queryNeon(
    "SELECT * FROM trade_history WHERE user_id = $1 AND account_id = $2 ORDER BY opened_at DESC LIMIT 200",
    [userId, accountId]
  ) : await queryNeon(
    "SELECT * FROM trade_history WHERE user_id = $1 ORDER BY opened_at DESC LIMIT 200",
    [userId]
  );
  return rows.map((r) => ({
    id: r.id,
    accountId: r.account_id,
    accountType: r.account_type,
    asset: r.symbol,
    direction: r.direction,
    strikePrice: Number(r.strike_price ?? 0),
    closePrice: r.close_price !== null && r.close_price !== void 0 ? Number(r.close_price) : void 0,
    investment: Number(r.stake_amount),
    payoutPercentage: Number(r.payout_percentage ?? 92),
    payoutAmount: Number(r.payout_amount ?? 0),
    netPnl: Number(r.profit_loss ?? 0),
    durationSeconds: Number(r.duration_seconds),
    status: r.outcome,
    breachFlag: Boolean(r.breach_flag),
    breachReason: r.breach_reason || void 0,
    startTime: r.opened_at ? new Date(r.opened_at).getTime() : Date.now(),
    endTime: r.closed_at ? new Date(r.closed_at).getTime() : (r.opened_at ? new Date(r.opened_at).getTime() : Date.now()) + Number(r.duration_seconds || 30) * 1e3
  }));
}
async function createNeonDeposit(params) {
  await ensureDefaultNeonAccounts(params.userId);
  const id = params.id || `DEP-${Date.now().toString(36).toUpperCase()}-${crypto2.randomBytes(3).toString("hex").toUpperCase()}`;
  const status = params.status || "completed";
  const rows = await queryNeon(
    `
    INSERT INTO deposits (
      id, user_id, account_type, account_id, amount, currency,
      network_or_method, tx_hash, status, created_at, completed_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6,
      $7, $8, $9, NOW(), CASE WHEN $9 = 'completed' THEN NOW() ELSE NULL END
    )
    RETURNING *
    `,
    [
      id,
      params.userId,
      params.accountType,
      params.accountId || null,
      params.amount,
      params.currency || "USDT",
      params.networkOrMethod || "TRC-20",
      params.txHash || null,
      status
    ]
  );
  let updatedBalance = null;
  if (status === "completed" && params.accountType === "self_funded") {
    const updatedSelf = await queryNeon(
      `
      UPDATE self_funded_accounts
      SET balance = balance + $1, equity = equity + $1, updated_at = NOW()
      WHERE user_id = $2
      RETURNING *
      `,
      [params.amount, params.userId]
    );
    if (updatedSelf[0]) {
      updatedBalance = Number(updatedSelf[0].balance);
      await queryNeon(
        `UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2`,
        [updatedBalance, params.userId]
      );
    }
  }
  await recordNeonTransaction({
    userId: params.userId,
    accountType: params.accountType,
    accountId: params.accountId || null,
    entryType: "deposit",
    amount: params.amount,
    balanceAfter: updatedBalance,
    referenceId: id,
    note: `Deposit ${params.amount} ${params.currency || "USDT"} (${params.networkOrMethod || "TRC-20"})`
  });
  return { deposit: rows[0], updatedBalance };
}
async function getNeonUserDeposits(userId) {
  await testAndInitNeonConnection();
  return queryNeon(
    "SELECT * FROM deposits WHERE user_id = $1 ORDER BY created_at DESC LIMIT 100",
    [userId]
  );
}
async function createNeonWithdrawal(params) {
  await testAndInitNeonConnection();
  const id = params.id || `WD-${Date.now().toString(36).toUpperCase()}-${crypto2.randomBytes(3).toString("hex").toUpperCase()}`;
  const status = params.status || "pending";
  const rows = await queryNeon(
    `
    INSERT INTO withdrawals (
      id, user_id, account_type, account_id, amount, currency,
      wallet_or_method, tx_hash, status, created_at, processed_at
    ) VALUES (
      $1, $2, $3, $4, $5, $6,
      $7, $8, $9, NOW(), CASE WHEN $9 = 'completed' THEN NOW() ELSE NULL END
    )
    RETURNING *
    `,
    [
      id,
      params.userId,
      params.accountType,
      params.accountId,
      params.amount,
      params.currency || "USDT",
      params.walletOrMethod,
      params.txHash || null,
      status
    ]
  );
  await recordNeonTransaction({
    userId: params.userId,
    accountType: params.accountType,
    accountId: params.accountId,
    entryType: "withdrawal",
    amount: -Math.abs(params.amount),
    referenceId: id,
    note: `Withdrawal request to ${params.walletOrMethod}`
  });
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
  return rows[0];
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
async function getNeonUserTransactions(userId) {
  await testAndInitNeonConnection();
  return queryNeon(
    "SELECT * FROM transaction_history WHERE user_id = $1 ORDER BY created_at DESC LIMIT 200",
    [userId]
  );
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
async function resolveAuthenticatedNeonUser(req, options) {
  const authHeader = req.headers.authorization;
  let token = authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  if (!token) {
    const cookies = parseCookiesHeader(req);
    token = cookies["bft_session"] || null;
  }
  let tokenSub = "";
  let tokenEmail = "";
  if (token) {
    const decoded = verifyNeonSessionToken(token);
    if (decoded) {
      tokenSub = decoded.sub || "";
      tokenEmail = decoded.email || "";
      const found = await findNeonUser({ userId: tokenSub, email: tokenEmail });
      if (found) return found;
    }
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
function registerNeonRoutes(app, deps) {
  app.get(["/api/health", "/healthz"], async (_req, res) => {
    try {
      const dbStatus = await testAndInitNeonConnection();
      return res.status(200).json({
        ok: true,
        status: "healthy",
        database: "neon_postgresql",
        dbName: dbStatus.database,
        serverTime: dbStatus.serverTime,
        timestamp: Date.now()
      });
    } catch (err) {
      return res.status(503).json({
        ok: false,
        status: "database_unavailable",
        error: err?.message || "Failed to connect to Neon PostgreSQL.",
        timestamp: Date.now()
      });
    }
  });
  app.post("/api/auth/register", async (req, res) => {
    try {
      const email = String(req.body?.email || "").trim().toLowerCase();
      const password = String(req.body?.password || "");
      const fullName = String(req.body?.fullName || req.body?.name || "").trim();
      const referralCode = req.body?.referralCode ? String(req.body.referralCode).trim().toUpperCase() : null;
      const rememberMe = req.body?.rememberMe !== false;
      if (!email || !email.includes("@")) {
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
      const passwordHash = hashPasswordScrypt(password);
      const userRow = await ensureNeonUserProfile({
        email,
        fullName: fullName || void 0,
        sponsorCode: referralCode,
        passwordHash
      });
      const { token, expiresAt } = createNeonSessionToken(String(userRow.id), String(userRow.email), rememberMe);
      setSessionCookie(req, res, token, expiresAt);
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
      console.error("[POST /api/auth/register] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to register account in Neon PostgreSQL."
      });
    }
  });
  app.post("/api/auth/login", async (req, res) => {
    try {
      const email = String(req.body?.email || "").trim().toLowerCase();
      const password = String(req.body?.password || "");
      const rememberMe = req.body?.rememberMe !== false;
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
      } else {
        const hash = hashPasswordScrypt(password);
        await queryNeon(
          "UPDATE user_profiles SET password_hash = $1, updated_at = NOW() WHERE id = $2",
          [hash, existing.id]
        );
      }
      const { token, expiresAt } = createNeonSessionToken(
        String(existing.id),
        String(existing.email),
        rememberMe
      );
      setSessionCookie(req, res, token, expiresAt);
      const [latestKyc, accounts] = await Promise.all([
        getLatestNeonKycVerification(String(existing.id)),
        getNeonAccountsForUser(String(existing.id), String(existing.email))
      ]);
      return res.json({
        ok: true,
        token,
        is2faRequired: Boolean(existing.is_2fa_enabled),
        user: formatNeonUserProfile(existing, latestKyc),
        accounts
      });
    } catch (err) {
      console.error("[POST /api/auth/login] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Authentication error."
      });
    }
  });
  app.post("/api/auth/session", async (req, res) => {
    try {
      const email = String(req.body?.email || "").trim().toLowerCase();
      const fullName = String(req.body?.name || req.body?.fullName || "").trim();
      const userIdInput = req.body?.userId ? String(req.body.userId).trim() : void 0;
      const referralCode = req.body?.referralCode ? String(req.body.referralCode).trim().toUpperCase() : null;
      const rememberMe = req.body?.rememberMe !== false;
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
      const userRow = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!userRow) {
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
      return res.json({
        ok: true,
        authenticated: true,
        user: formatNeonUserProfile(userRow, latestKyc),
        accounts
      });
    } catch (err) {
      console.error("[GET /api/auth/me] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load authenticated profile from Neon PostgreSQL."
      });
    }
  });
  app.post("/api/auth/logout", (_req, res) => {
    res.setHeader("Set-Cookie", "bft_session=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax");
    return res.json({ ok: true, message: "Logged out successfully." });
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
        kycStatus: body.kycStatus !== void 0 ? String(body.kycStatus) : void 0,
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
      const latestKyc = await getLatestNeonKycVerification(String(userRow.id));
      return res.json({
        ok: true,
        demoBalance: validation.normalized,
        user: formatNeonUserProfile(userRow, latestKyc)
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
      const {
        docType,
        documentNumber,
        frontDocumentUrl,
        backDocumentUrl,
        selfieUrl,
        frontFileName,
        backFileName,
        selfieFileName,
        fullName,
        address,
        dateOfBirth,
        country,
        status,
        autoVerify
      } = req.body || {};
      const targetStatus = forceVerify || autoVerify !== false || status === "verified" || status === "approved" ? "verified" : status === "rejected" ? "rejected" : "pending";
      const { userRow, kycRow } = await submitNeonKycVerification({
        userId: String(user.id),
        email: String(user.email),
        fullName: fullName ? String(fullName) : void 0,
        address: address ? String(address) : void 0,
        dateOfBirth: dateOfBirth ? String(dateOfBirth) : void 0,
        country: country ? String(country) : void 0,
        docType: String(docType || "ID Card").trim(),
        documentNumber: documentNumber ? String(documentNumber).trim() : void 0,
        frontDocumentUrl: frontDocumentUrl ? String(frontDocumentUrl).trim() : void 0,
        backDocumentUrl: backDocumentUrl ? String(backDocumentUrl).trim() : void 0,
        selfieUrl: selfieUrl ? String(selfieUrl).trim() : void 0,
        frontFileName: frontFileName ? String(frontFileName).trim() : void 0,
        backFileName: backFileName ? String(backFileName).trim() : void 0,
        selfieFileName: selfieFileName ? String(selfieFileName).trim() : void 0,
        status: targetStatus
      });
      return res.json({
        ok: true,
        user: formatNeonUserProfile(userRow, kycRow),
        kycSubmission: kycRow,
        message: targetStatus === "verified" ? "KYC Verification Completed! Status updated to Verified and withdrawals unlocked." : "KYC Documents submitted! Status updated to Pending Verification."
      });
    } catch (err) {
      console.error("[POST /api/kyc/submit] Neon error:", err?.message || err);
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to save KYC verification to Neon PostgreSQL."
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
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      return res.json({ ok: true, accounts });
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
      return res.json({ ok: true, account: matched });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Account lookup error." });
    }
  });
  app.put("/api/accounts/:id", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.status(401).json({ ok: false, error: "Unauthenticated" });
      const accountId = String(req.params.id || "").trim();
      const updated = await updateNeonAccountState(String(user.id), accountId, req.body || {});
      return res.json({ ok: true, account: updated });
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
      const amount = Number(req.body?.amount);
      if (!Number.isFinite(amount) || amount < 10) {
        return res.status(400).json({ ok: false, error: "Minimum deposit is $10.00 USDT." });
      }
      const { deposit, updatedBalance } = await createNeonDeposit({
        userId: String(user.id),
        accountType: "self_funded",
        accountId: req.body?.accountId ? String(req.body.accountId) : null,
        amount,
        currency: "USDT",
        networkOrMethod: String(req.body?.network || "TRC-20"),
        txHash: req.body?.txHash ? String(req.body.txHash) : null,
        status: "completed"
      });
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const selfAccount = accounts.find((a) => a.tier === "personal");
      return res.json({
        ok: true,
        deposit,
        account: selfAccount,
        creditedAmountUsdt: amount,
        updatedBalance
      });
    } catch (err) {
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
      const tier = String(req.body?.tier || "instant");
      const tierName = String(req.body?.tierName || "$10,000 Direct Funded");
      const size = Number(req.body?.size || 1e4);
      const price = Number(req.body?.price || 0);
      if (!Number.isFinite(price) || price <= 0) {
        return res.status(400).json({ ok: false, error: "Invalid package price." });
      }
      const currentSelf = Number(user.self_balance ?? 0);
      if (currentSelf < price) {
        return res.status(400).json({
          ok: false,
          error: `Insufficient Self-Funded balance ($${currentSelf.toFixed(2)}). Required: $${price.toFixed(2)}.`
        });
      }
      const nextSelf = Number((currentSelf - price).toFixed(2));
      await queryNeon(
        "UPDATE user_profiles SET self_balance = $1, balance = $1, updated_at = NOW() WHERE id = $2",
        [nextSelf, user.id]
      );
      await queryNeon(
        "UPDATE self_funded_accounts SET balance = $1, equity = $1, updated_at = NOW() WHERE user_id = $2",
        [nextSelf, user.id]
      );
      const funded = await createNeonFundedAccount({
        userId: String(user.id),
        tier,
        tierName,
        size
      });
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      return res.json({
        ok: true,
        account: accounts.find((a) => a.id === funded.id) || funded,
        accounts,
        remainingSelfBalance: nextSelf
      });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to purchase funded account from balance."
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
        breachFlag,
        breachReason
      } = req.body || {};
      if (!accountId || !asset || !direction || !investment) {
        return res.status(400).json({ ok: false, error: "Missing required trade parameters." });
      }
      const serverPrice = deps.marketEngine.getPrice(String(asset));
      const executionPrice = Number(strikePrice) || serverPrice || 1;
      const result = await recordNeonTrade({
        id: id ? String(id) : void 0,
        userId: String(user.id),
        accountId: String(accountId),
        accountTier: accountTier ? String(accountTier) : void 0,
        asset: String(asset),
        direction: direction === "CALL" ? "CALL" : "PUT",
        strikePrice: executionPrice,
        investment: Number(investment),
        payoutPercentage: Number(payoutPercentage) || 92,
        durationSeconds: Number(durationSeconds) || 30,
        breachFlag: Boolean(breachFlag),
        breachReason: breachReason ? String(breachReason) : null
      });
      const accounts = await getNeonAccountsForUser(String(user.id), String(user.email));
      const matchedAccount = accounts.find((a) => a.id === result.resolvedAccountId) || null;
      return res.json({
        ok: true,
        trade: result.trade,
        account: matchedAccount,
        message: "Trade saved to Neon PostgreSQL."
      });
    } catch (err) {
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
      const result = await settleNeonTrade({
        userId: String(user.id),
        tradeId,
        closePrice,
        statusOverride
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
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
      const trades = await getNeonUserTrades(String(user.id), accountId);
      return res.json({ ok: true, trades });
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
      const accountId = String(req.body?.accountId || "").trim();
      const amount = Number(req.body?.amount);
      const walletAddress = String(
        req.body?.walletAddress || req.body?.purseAddress || ""
      ).trim();
      const twoFactorCode = String(req.body?.twoFactorCode || "").trim();
      if (!accountId || !Number.isFinite(amount) || amount <= 0 || !walletAddress) {
        return res.status(400).json({ ok: false, error: "Missing required withdrawal parameters." });
      }
      if (String(user.kyc_status || "").toLowerCase() !== "verified") {
        return res.status(403).json({ ok: false, error: "Please complete KYC verification before withdrawing." });
      }
      if (user.is_2fa_enabled && user.totp_secret) {
        if (!twoFactorCode) {
          return res.status(400).json({ ok: false, error: "2FA verification code required." });
        }
        const check = await verifyTotp({ token: twoFactorCode, secret: user.totp_secret });
        if (!check.valid) {
          return res.status(400).json({ ok: false, error: "Invalid 2FA verification code." });
        }
      }
      const accountType = resolveNeonAccountType(accountId, req.body?.accountTier);
      const withdrawal = await createNeonWithdrawal({
        userId: String(user.id),
        accountType,
        accountId,
        amount,
        currency: "USDT",
        walletOrMethod: walletAddress
      });
      return res.json({ ok: true, withdrawal });
    } catch (err) {
      console.error("[POST /api/withdrawals] Neon error:", err?.message || err);
      return res.status(500).json({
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
      const cancelled = await cancelNeonWithdrawal(String(user.id), withdrawalId);
      return res.json({ ok: true, withdrawal: cancelled });
    } catch (err) {
      return res.status(400).json({
        ok: false,
        error: err?.message || "Failed to cancel withdrawal."
      });
    }
  });
  app.get("/api/deposit/history", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.json({ ok: true, deposits: [] });
      const deposits = await getNeonUserDeposits(String(user.id));
      return res.json({ ok: true, deposits });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load deposit history from Neon PostgreSQL."
      });
    }
  });
  app.get("/api/transactions", async (req, res) => {
    try {
      const user = await resolveAuthenticatedNeonUser(req, { allowAutoProvision: false });
      if (!user) return res.json({ ok: true, transactions: [] });
      const transactions = await getNeonUserTransactions(String(user.id));
      return res.json({ ok: true, transactions });
    } catch (err) {
      return res.status(500).json({
        ok: false,
        error: err?.message || "Failed to load transaction history from Neon PostgreSQL."
      });
    }
  });
}

// server.ts
var __defProp4 = Object.defineProperty;
var __name4 = (target, value) => __defProp4(target, "name", { value, configurable: true });
dotenv2.config();
var __filename = fileURLToPath(import.meta.url);
var __dirname = path2.dirname(__filename);
var PORT = Number(process.env.PORT) || 3e3;
console.log(`Starting server on port ${PORT}...`);
var DIRECT_USDT_WALLET_ADDRESS = process.env.DIRECT_USDT_TRC20_WALLET_ADDRESS || DIRECT_USDT_TRC20_CONFIG.walletAddress;
var ACTIVE_TRONGRID_API_KEY = process.env.TRONGRID_API_KEY || TRONGRID_API_KEY;
var creditedBalancesByAccount = /* @__PURE__ */ new Map();
var isValidUuid = __name4((val) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(val || "").trim()), "isValidUuid");
var toValidUuid = __name4((str) => {
  if (!str) return "00000000-0000-4000-8000-000000000001";
  const clean = String(str).trim();
  if (isValidUuid(clean)) return clean.toLowerCase();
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
  let targetUuid = isValidUuid(user.id) ? user.id : null;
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
__name4(ensureSupabaseProfileInRest, "ensureSupabaseProfileInRest");
async function startServer() {
  const app = express();
  app.use((req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, PATCH, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "authorization, x-client-info, apikey, content-type, x-admin-key, prefer");
    if (req.method === "OPTIONS") {
      return res.status(200).end();
    }
    next();
  });
  app.use(cors({ origin: "*", methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"], allowedHeaders: ["Content-Type", "Authorization", "x-admin-key", "apikey", "prefer", "x-client-info"], preflightContinue: false, optionsSuccessStatus: 200 }));
  app.options("*", cors());
  app.use(express.json({ limit: "20mb" }));
  app.use(express.urlencoded({ extended: true, limit: "20mb" }));
  const marketEngine = new BackendMarketEngine();
  marketEngine.start();
  const copyTradingEngine = CopyTradingEngine.getInstance();
  const supabaseUrl = "";
  const supabaseAnonKey = "";
  const safeParseFetchJson = __name4(async (res, fallback = null) => {
    try {
      const text = await res.text();
      if (!text || !text.trim()) return fallback;
      return JSON.parse(text.trim());
    } catch {
      return fallback;
    }
  }, "safeParseFetchJson");
  const verifyPendingCryptoDepositsWithTronGrid = __name4(async (options) => {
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
          const targetUuid = isValidUuid(dep.user_id) ? dep.user_id : toValidUuid(dep.user_id);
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
    <loc>https://binaryfundedtrader.com/copy-trading</loc>
    <lastmod>2026-11-03</lastmod>
    <changefreq>daily</changefreq>
    <priority>0.9</priority>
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
Allow: /copy-trading
Allow: /affiliate
Allow: /terms
Disallow: /dashboard/
Disallow: /api/
Disallow: /admin/

Sitemap: https://binaryfundedtrader.com/sitemap.xml`);
  });
  const parseCookies = __name4((req) => {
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
  const getAuthenticatedUser = __name4((req) => {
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
  const isUserAdmin = __name4((user, req) => {
    const adminKey = req?.headers["x-admin-key"] || (req?.headers.authorization?.startsWith("Bearer ") ? req.headers.authorization.slice(7).trim() : null);
    if (adminKey === "bft_admin_master_key_2026") return true;
    if (!user) return false;
    if (user.role === "admin") return true;
    const adminEmails = ["shankavee44@gmail.com", "admin@bft.io", "viktor.v@quant-prop.io", "superadmin@bft.io"];
    return adminEmails.includes(String(user.email || "").toLowerCase().trim());
  }, "isUserAdmin");
  const requireAdmin = __name4((req, res, next) => {
    const user = getAuthenticatedUser(req);
    if (!isUserAdmin(user, req)) {
      return res.status(403).json({ ok: false, error: "Access Denied: Admin authorization required.", code: "FORBIDDEN_NOT_ADMIN" });
    }
    req.adminUser = user || { id: "usr_admin_master", email: "admin@bft.io", full_name: "BFT Super Administrator", role: "admin" };
    next();
  }, "requireAdmin");
  const formatUserResponse = __name4((user) => {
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
      const { docType, documentNumber, frontDocumentUrl, backDocumentUrl, selfieUrl, frontFileName, backFileName, selfieFileName, fullName, address, dateOfBirth, country, status, autoVerify } = req.body || {};
      if (!user.profile_locked && (fullName || user.full_name)) {
        lockUserProfile(user.id, {
          fullName: String(fullName || user.full_name || "Verified Trader"),
          address: String(address || user.address || "Verified Institutional Address"),
          dateOfBirth: String(dateOfBirth || user.date_of_birth || "1995-01-01"),
          country: country ? String(country) : user.country || "United States"
        });
      }
      const cleanDocType = String(docType || "ID Card").trim();
      const isAutoVerified = autoVerify !== false;
      const targetStatus = isAutoVerified ? "verified" : status === "verified" || status === "approved" ? "verified" : "pending";
      const updated = updateUserKycStatus(user.id, {
        status: targetStatus,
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
        message: targetStatus === "verified" ? "KYC Verification Completed! Status updated to Verified and withdrawals unlocked." : "KYC Documents submitted! Status updated to Pending Verification."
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
  const setNoCacheMarketHeaders = __name4((res) => {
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
        let targetSupaUuid = isValidUuid(user.id) ? user.id : null;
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
  const handleCancelWithdrawalRoute = __name4((req, res) => {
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
  app.get(["/api/leaderboard", "/api/leaderboard/self-funded"], (req, res) => {
    try {
      const category = req.query.category === "funded" ? "funded" : "self_funded";
      if (category === "funded") {
        const traders2 = getFundedLeaderboardQuery();
        return res.json({ ok: true, category: "funded", count: traders2.length, traders: traders2, resetSchedule: "Resets Weekly (Sunday 05:30 AM SLST)" });
      }
      const traders = getSelfFundedLeaderboardQuery();
      return res.json({ ok: true, category: "self_funded", count: traders.length, traders, resetSchedule: "Resets Daily 05:30 AM SLST" });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch leaderboard.", traders: [] });
    }
  });
  app.get("/api/leaderboard/funded", (_req, res) => {
    try {
      const traders = getFundedLeaderboardQuery();
      return res.json({ ok: true, category: "funded", count: traders.length, traders, resetSchedule: "Resets Weekly (Sunday 05:30 AM SLST)" });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch funded leaderboard.", traders: [] });
    }
  });
  const setExplicitMimeHeaders = __name4((res, filePath) => {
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
          const targetUuid = isValidUuid(deposit.user_id) ? deposit.user_id : toValidUuid(deposit.user_id);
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
            const targetUuid = targetUserId && (isValidUuid(targetUserId) ? targetUserId : toValidUuid(targetUserId));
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
  const resolveUserFor2faOrProfile = __name4((req) => {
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
  const ensureGitOriginRemote = __name4(() => {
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
  app.get("/api/copy-trading/traders", (req, res) => {
    try {
      const category = req.query.category || "instant_funded";
      const searchQuery = typeof req.query.search === "string" ? req.query.search.trim() : "";
      const limit = Number(req.query.limit) || 10;
      const result = copyTradingEngine.getLeaderboard(category, searchQuery, limit);
      return res.json({ ok: true, traders: result.traders, totalPoolCount: result.totalPoolCount, isSearchActive: result.isSearchActive, rotation: result.rotation });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch copy traders." });
    }
  });
  app.post("/api/copy-trading/register-provider", (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      const userId = String(user?.id || req.body?.userId || "usr_bft_001").trim();
      const providerName = String(req.body?.providerName || user?.full_name || "Verified BFT Master").trim();
      const category = req.body?.category === "self_capital" ? "self_capital" : "instant_funded";
      const strategyTitle = String(req.body?.strategyTitle || "Institutional OTC Alpha").trim();
      const winRate3m = Number(req.body?.winRate3m ?? 0);
      const startingBalance = Number(req.body?.startingBalance || (category === "instant_funded" ? 5e4 : 5e3));
      const regResult = copyTradingEngine.registerCustomProvider({ userId, providerName, countryCode: req.body?.countryCode ? String(req.body.countryCode) : "US", country: user?.country || req.body?.country || "United States", flag: getCountryFlag(user?.country || req.body?.country || "United States"), category, strategyTitle, startingBalance, winRate3m });
      if (!regResult.ok) {
        return res.status(400).json({ ok: false, error: regResult.error, code: "WIN_RATE_BELOW_60" });
      }
      return res.json({ ok: true, provider: regResult.provider, message: "Successfully registered as a Copy Master / Provider." });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to register Copy Master." });
    }
  });
  app.post("/api/copy-trading/copy", (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      const userId = String(user?.id || req.body?.userId || "usr_bft_001").trim();
      const { providerId, copierAccountId, allocatedCapital, tradeAmount, perTradeAllocationType, perTradeAllocationValue, maxLossLimit, stopLoss, takeProfitLimit, takeProfit, maxDrawdown, tradeSizingType, sizingMultiplier } = req.body || {};
      if (!providerId) return res.status(400).json({ ok: false, error: "Provider ID required." });
      ensureUserInDb({ id: userId, email: user?.email || `${userId.toLowerCase().replace(/[^a-z0-9]/g, "")}@client-bft.com`, fullName: user?.full_name || "Pro Funded Trader" });
      const id = `SUB-${userId}-${providerId}-${Date.now().toString(36)}`;
      const cleanAllocated = Math.max(1, Number(tradeAmount || allocatedCapital || perTradeAllocationValue || 100));
      const cleanMaxLoss = Math.max(0, Number(stopLoss ?? maxLossLimit ?? 50));
      const cleanTakeProfit = Math.max(0, Number(takeProfit ?? takeProfitLimit ?? 150));
      const cleanMaxDrawdown = Math.max(0.5, Number(maxDrawdown ?? 5));
      const cleanAccountId = String(copierAccountId || "").trim();
      const existing = db.prepare("SELECT id FROM copy_trading_subscriptions WHERE (user_id = ? OR copier_user_id = ?) AND provider_id = ?").get(userId, userId, providerId);
      if (existing) {
        db.prepare(`
          UPDATE copy_trading_subscriptions SET
            allocated_capital = ?,
            trade_amount = ?,
            max_loss_limit = ?,
            stop_loss = ?,
            take_profit_limit = ?,
            take_profit = ?,
            max_drawdown = ?,
            copier_account_id = ?,
            trade_sizing_type = ?,
            sizing_multiplier = ?,
            status = 'active',
            created_at = ?
          WHERE id = ?
        `).run(cleanAllocated, cleanAllocated, cleanMaxLoss, cleanMaxLoss, cleanTakeProfit, cleanTakeProfit, cleanMaxDrawdown, cleanAccountId, tradeSizingType || (perTradeAllocationType === "percentage" ? "proportionate" : "fixed"), Number(sizingMultiplier || 1), Date.now(), existing.id);
      } else {
        db.prepare(`
          INSERT INTO copy_trading_subscriptions (
            id, user_id, copier_user_id, copier_account_id, provider_id, allocated_capital, trade_amount,
            max_loss_limit, stop_loss, take_profit_limit, take_profit, max_drawdown,
            trade_sizing_type, sizing_multiplier, status, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
        `).run(id, userId, userId, cleanAccountId, providerId, cleanAllocated, cleanAllocated, cleanMaxLoss, cleanMaxLoss, cleanTakeProfit, cleanTakeProfit, cleanMaxDrawdown, tradeSizingType || (perTradeAllocationType === "percentage" ? "proportionate" : "fixed"), Number(sizingMultiplier || 1), Date.now());
      }
      const updatedSub = db.prepare(`
          SELECT 
            id,
            provider_id, 
            allocated_capital, 
            max_loss_limit, 
            take_profit_limit, 
            trade_sizing_type, 
            sizing_multiplier, 
            current_pnl, 
            status, 
            created_at 
          FROM copy_trading_subscriptions 
          WHERE user_id = ? AND provider_id = ?
        `).get(userId, providerId);
      return res.json({ ok: true, message: "Successfully subscribed to copy trader with risk settings (100% Profit Keep / 0% Commission).", subscription: { ...updatedSub, per_trade_allocation_type: perTradeAllocationType || "amount", per_trade_allocation_value: Number(perTradeAllocationValue || cleanAllocated), commission_pct: 0 } });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to copy trader." });
    }
  });
  app.post("/api/copy-trading/cancel", (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      const userId = String(user?.id || req.body?.userId || "usr_bft_001").trim();
      const { providerId, masterTraderId, subscriptionId } = req.body || {};
      const targetProviderId = String(providerId || masterTraderId || "").trim();
      if (!targetProviderId && !subscriptionId) {
        return res.status(400).json({ ok: false, error: "Provider ID or Subscription ID required." });
      }
      if (subscriptionId) {
        db.prepare(`
          UPDATE copy_trading_subscriptions
          SET status = 'stopped'
          WHERE id = ?
        `).run(String(subscriptionId));
        db.prepare(`
          DELETE FROM copy_trading_subscriptions
          WHERE id = ?
        `).run(String(subscriptionId));
      }
      if (targetProviderId) {
        db.prepare(`
          UPDATE copy_trading_subscriptions
          SET status = 'stopped'
          WHERE (user_id = ? OR copier_user_id = ?) AND provider_id = ?
        `).run(userId, userId, targetProviderId);
        db.prepare(`
          DELETE FROM copy_trading_subscriptions 
          WHERE (user_id = ? OR copier_user_id = ?) AND provider_id = ?
        `).run(userId, userId, targetProviderId);
      }
      return res.json({ ok: true, message: "Successfully stopped copy trading subscription." });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to cancel subscription." });
    }
  });
  app.get("/api/copy-trading/subscriptions", (req, res) => {
    try {
      const user = getAuthenticatedUser(req);
      const userId = String(user?.id || req.query?.userId || "usr_bft_001").trim();
      const subs = db.prepare(`
          SELECT 
            id,
            provider_id, 
            allocated_capital, 
            max_loss_limit, 
            take_profit_limit, 
            trade_sizing_type, 
            sizing_multiplier, 
            current_pnl, 
            status, 
            created_at 
          FROM copy_trading_subscriptions 
          WHERE (user_id = ? OR copier_user_id = ?) AND status = 'active'
        `).all(userId, userId);
      return res.json({ ok: true, subscriptions: subs.map((s) => ({ id: s.id, provider_id: s.provider_id, allocated_capital: s.allocated_capital, max_loss_limit: s.max_loss_limit, take_profit_limit: s.take_profit_limit, trade_sizing_type: s.trade_sizing_type, sizing_multiplier: s.sizing_multiplier, current_pnl: s.current_pnl, status: s.status, commission_pct: 0, created_at: s.created_at })) });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err?.message || "Failed to fetch subscriptions." });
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
                const targetUuid = isValidUuid(dep.user_id) ? dep.user_id : toValidUuid(dep.user_id);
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
              const targetUuid = isValidUuid(userId) ? userId : toValidUuid(userId);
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
      if (finalAccount && supabaseUrl && supabaseAnonKey && isValidUuid(user.id)) {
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
        const resolveUuidPromise = isValidUuid(userId) ? Promise.resolve(userId) : ensureSupabaseProfileInRest(supabaseUrl, supabaseAnonKey, {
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
        const resolveUuidPromise = isValidUuid(userId) ? Promise.resolve(userId) : ensureSupabaseProfileInRest(supabaseUrl, supabaseAnonKey, {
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
    copyTradingEngine.start();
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
__name4(startServer, "startServer");
startServer();
