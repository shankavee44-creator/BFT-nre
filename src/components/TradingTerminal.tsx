import React, { useState, useEffect, useRef, useCallback } from 'react';
import { ScopedErrorBoundary } from './ScopedErrorBoundary';
import { safeFiniteNumber, safeFormatCurrency, safeFormatFixed } from '../utils/workspaceRecovery';
import { AnimatePresence, motion } from 'motion/react';
import {
  TrendingUp,
  TrendingDown,
  Clock,
  AlertCircle,
  CheckCircle2,
  Zap,
  Activity,
  ChevronDown,
  Sliders,
  ToggleLeft,
  ToggleRight,
  AlertOctagon,
  ShieldAlert,
  Volume2,
  VolumeX,
  X,
  Plus,
  Radio,
  ZoomIn,
  ZoomOut,
  HelpCircle,
  ShieldCheck,
  BellRing,
  Lock,
  Keyboard,
  RotateCcw,
  Headphones,
  User,
  PenTool,
  Move,
  Trash2,
  Minus,
  Sparkles,
  Users,
  ChevronLeft,
  ChevronUp,
  MoreHorizontal,
  Target,
  Copy,
  Maximize2,
  Minimize2,
  LineChart,
} from 'lucide-react';
import {
  TradingAccount,
  BinaryTrade,
  BinaryOptionDirection,
  AssetInfo,
  Candle,
  UserProfile,
} from '../types';
import {
  DEFAULT_ASSETS,
  getLivePayoutPercentage,
  findAssetBySymbol,
  normalizeAssetSymbol,
  loadSelectedAssetSymbol,
  saveSelectedAssetSymbol,
  loadOpenAssetTabSymbols,
  saveOpenAssetTabSymbols,
  loadSelectedTimeframe,
  saveSelectedTimeframe,
  loadChartType,
  saveChartType,
  registerDynamicAssets,
  getTopVolatileAssets,
  BUILTIN_AVATARS,
  purgeStaleAccountCacheFromStorage,
} from '../utils/storage';
import { loadCustomAvatarBackup, resolveCustomAvatarUrl } from '../utils/profileAvatar';
import { broadcastSyncEvent, subscribeToSyncEvents } from '../utils/crossTabSync';
import { resolveTradeExecutionPrice } from '../utils/tradeChartOverlay';
import { formatTradeCountdown } from '../utils/tradeCountdown';
import { formatTimeHHMM } from '../utils/tradeRowFormatter';
import { useUserTimezone } from '../hooks/useUserTimezone';
import { generateUniqueTradeId } from '../utils/tradeSettlementMath';
import {
  isValidTradeDuration,
  isPositionSizeSpike,
  calculateDrawdownMetrics,
  isMartingalePattern,
  isHedgingViolation,
  isRiskBarricadeActive,
  evaluateAccountBreach,
  getNextDailyResetTimestamp,
  resetSoftBreachedAccount,
  isDuringRestrictedNewsWindow,
  checkMaxRiskPerTradeViolation,
  isLiveFundedAccount,
  isPersonalLiveAccount,
  isDemoAccount,
  resolveAccountBadgeMeta,
  getChallengeProfitTarget,
  sanitizeAccountForAntiBreach,
  calculateLiveAccountEquity,
  liquidateActiveTradesOnSoftBreach,
  validateZeroToleranceTradeExecution,
  isAccountSoftBreached,
  isAccountHardBreached,
  evaluateRealtimeTradingEngine,
  evaluateFundedTradeRiskRules,
  validateTradeDurationForAccount,
  isFundedDurationRestrictedAccount,
  clampCustomTradeDuration,
  MAX_SINGLE_TRADE_INVESTMENT_USD,
} from '../utils/propRules';
import { BftLogo } from './BftLogo';
import { TimeTimerSelectorPopover } from './TimeTimerSelectorPopover';
import { HeaderNotificationCenter } from './HeaderNotificationCenter';
import {
  SelfCapitalDiamondIcon,
  FundedIceDiamondIcon,
} from './AccountMenuIcons';
import {
  getAuthoritativeAccountBalance,
  resolveAccountBalanceColumn,
  recordAtomicTradePlacement,
  computeAuthoritativeSettledBalance,
  recordAtomicTradeSettlement,
  isTradeAlreadySettled,
  commitProfileBalanceToSupabase,
  updateSupabaseTradingAccountState,
} from '../utils/supabaseRealtimeSync';
import { updateFundedAccountInSupabase } from '../utils/fundedAccountsSync';
import {
  clearExpiredSoftBreachInFundedWallet,
  DEFAULT_SOFT_BREACH_COOLDOWN_MS,
  findWalletForAccount,
  purgeBreachedOrRemovedFundedWallets,
  readLocalFundedWallets,
  resolveFundedWalletBreachState,
  syncFundedWalletBreachState,
  syncFundedWalletOnTradeClose,
} from '../utils/fundedWalletAnalytics';
import {
  filterEligibleActiveAccounts,
  isSingleAccountEligible,
  resolveFallbackActiveAccount,
} from '../utils/accountBreachFilter';
import {
  extractProfileBonusState,
  calculateTradePlacementWithBonusPriority,
  calculateTradeSettlementWithBonusAndTurnover,
  syncProfileBonusColumnsToSupabase,
} from '../utils/depositBonus';
import {
  parseAccountIdFromSearch,
  buildTerminalUrlWithAccountId,
  fetchAccountByIdFromDatabase,
  isExplicitNonDemoAccountId,
  findMatchingAccount,
} from '../utils/accountLoader';
import {
  computeAssetActiveTradeBadge,
  normalizeTradeAssetKey,
  isTradeActiveOrOpen,
  fetchActiveOpenTradesFromSupabase,
  fetchCompletedHistoryTradesFromSupabase,
  fetchUserTrades,
  createSupabaseTrade,
  updateSupabaseTrade,
  resolveOptimisticTradeResult,
} from '../utils/supabaseTradeSync';

import {
  calculateHeikinAshi,
  calculateSMA,
  calculateEMA,
  calculateBollingerBands,
  calculateRSI,
  calculateMACD,
  calculateFibonacciLevels,
  IndicatorSettings,
} from '../utils/technicalIndicators';
import {
  INDICATORS_STORAGE_KEY,
  clearAllIndicators,
  disableIndicatorFlag,
  hasActiveIndicators,
  loadPersistedIndicators,
  savePersistedIndicators,
  toggleIndicatorFlag,
  type IndicatorToggleKey,
} from '../utils/indicatorPersistence';
import {
  CHART_DRAWINGS_STORAGE_PREFIX,
  loadPersistedDrawings,
  loadPersistedDrawingsEnvelope,
  reconcileChartDrawingEnvelopes,
  savePersistedDrawings,
  savePersistedDrawingsEnvelope,
  sanitizeDrawingList,
} from '../utils/chartDrawingsPersistence';
import {
  getOrCreateMasterHistory,
  stepOrganicLiveTick,
  aggregateCandlesForTimeframe,
  prependHistoricalCandles,
  getAssetMarketState,
  getAssetTimeOffsetMs,
  isValidPriceForAsset,
  getSynchronizedNowMs,
  syncAssetStoreWithServerTime,
  computeDeterministicCandleForBucket,
} from '../utils/priceFeedEngine';
import {
  calculateVisibleWindow,
  computeReleaseVelocity,
  stepMomentum,
  calculateAnchoredZoom,
  translatePanOffsetForTimeframe,
  DragSample,
} from '../utils/chartVirtualizationEngine';
import {
  computeTradeHistoryChartMarkers,
  findHoveredTradeMarker,
  generateSeededPastTradesForCandles,
  TradeChartMarkerPoint,
  computeInlineTradeResultBadgeBox,
  formatInlineTradeResultBadge,
  priceToCanvasY,
  timestampToCanvasX,
} from '../utils/tradeChartOverlay';
import {
  DrawingToolId,
  DrawingLineStyle,
  ChartDrawingObject,
  DRAWING_COLOR_PALETTE,
  getDrawingToolLabel,
  createInitialDrawing,
  updateDrawingOnDrag,
  finalizeDrawingObject,
  translateDrawing,
  updateDrawingHandle,
  findHitDrawing,
  findHitDrawingHandle,
  renderDrawingOnCanvas,
} from '../utils/drawingToolsEngine';
import { IndicatorSettingsModal } from './IndicatorSettingsModal';
import { TradingDrawer } from './TradingDrawer';
import { DrawingToolsDrawer } from './DrawingToolsDrawer';
import { AccountBreachModal } from './AccountBreachModal';
import {
  BreachStatusBadge,
  isBreachedOrTerminatedAccount,
  resolveBreachAccountLabel,
  resolveBreachReasonText,
} from './BreachStatusBadge';
import { requestAccountStateSync } from '../utils/accountSync';
import { QuotexAssetModal } from './QuotexAssetModal';
import { QuotexMobileDock } from './QuotexMobileDock';
import { QuotexMobileNav } from './QuotexMobileNav';
import { PriceAlertModal, PriceAlert } from './PriceAlertModal';
import { LightweightTradingChart } from './LightweightTradingChart';
import { AssetFlagIcon } from './CountryFlagIcon';
import { AssetFavoriteTabBar } from './AssetFavoriteTabBar';
import { QuotexCompactTradeHistory } from './QuotexCompactTradeHistory';
import { soundEngine } from '../utils/soundEffects';
import { supabaseMarketSync } from '../utils/supabaseMarketSync';
import { supabase } from '../utils/supabase';
import { derivClient } from '../utils/derivWebSocketClient';
import { appendLiveTick } from '../utils/priceFeedEngine';
import {
  liveMarketFeed,
  LiveFeedStatus,
  calculateTradeSettlement,
  computeAccountWinRate,
} from '../utils/liveMarketFeed';
import {
  alignBucketStartMs,
  hasAlignedTimeframeSpacing,
} from '../utils/candleResync';
import {
  apiGetChartDrawings,
  apiPlaceTrade,
  apiSaveChartDrawings,
  apiSettleTrade,
  apiUpdateAccountState,
} from '../utils/apiClient';

import {
  calculateCandleCountdown,
  calculatePinchZoomLevel,
  calculateTouchPanOffset,
  formatMobileAccountBalance,
  resolveMobileTradesDrawerAction,
  MobileTradesTab,
} from '../utils/quotexMobile';
import {
  resolveTradingViewSymbol,
  evaluateLockedTradeSettlement,
} from '../utils/tradingViewOrderLineEngine';
import {
  CLOCK_QUICK_PRESETS,
  MIN_CLOCK_EXPIRY_BUFFER_SECONDS,
  formatClockSlotHHMM,
  getNextValidClockSlot,
  mapTimerDurationToClockInterval,
  resolveActiveClockExpirySlot,
  resolveTradeExpiryTiming,
  stepClockExpirySlot,
} from '../utils/clockExpiry';

interface TradingTerminalProps {
  account?: TradingAccount | null;
  accounts?: TradingAccount[];
  requestedAccountId?: string | null;
  isResolvingAccount?: boolean;
  onSelectAccount?: (id: string) => void;
  onUpdateAccount: (updated: TradingAccount, options?: { skipServerPersist?: boolean }) => void;
  trades: BinaryTrade[];
  onAddTrade: (trade: BinaryTrade) => void;
  onUpdateTrade: (trade: BinaryTrade) => void;
  onSyncTrades?: (trades: BinaryTrade[]) => void;
  onOpenWithdrawalModal: () => void;
  onOpenDepositModal?: () => void;
  onOpenChallengeModal?: () => void;
  onNavigateTab?: (tab: string) => void;
  userProfile?: UserProfile;
  onUpdateProfile?: (profile: UserProfile) => void;
  onPassChallengePhase?: (account: TradingAccount) => void;
  onNavigateToPricing?: () => void;
}

export type ChartType = 'candles' | 'heikin-ashi' | 'line' | 'bars';
export type Timeframe = '5s' | '15s' | '30s' | '1m' | '5m' | '15m' | '1h' | '4h' | '1D';
export type DrawingTool = DrawingToolId;
export type ChartDrawing = ChartDrawingObject;

const TIMEFRAME_SECONDS: Record<Timeframe, number> = {
  '5s': 5,
  '15s': 15,
  '30s': 30,
  '1m': 60,
  '5m': 300,
  '15m': 900,
  '1h': 3600,
  '4h': 14400,
  '1D': 86400,
};

const EXPIRY_PRESETS = [5, 10, 15, 30, 60, 120, 300, 900, 1800, 3600, 7200, 14400];

function formatTimerDisplay(seconds: number): string {
  if (seconds < 60) {
    return `00:00:${seconds < 10 ? '0' : ''}${seconds}`;
  }
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hours > 0) {
    return `${hours < 10 ? '0' : ''}${hours}:${minutes < 10 ? '0' : ''}${minutes}:${secs < 10 ? '0' : ''}${secs}`;
  }
  return `00:${minutes < 10 ? '0' : ''}${minutes}:${secs < 10 ? '0' : ''}${secs}`;
}




function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number
): void {
  if (typeof ctx.roundRect === 'function') {
    ctx.beginPath();
    ctx.roundRect(x, y, width, height, radius);
  } else {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + width - r, y);
    ctx.arcTo(x + width, y, x + width, y + r, r);
    ctx.lineTo(x + width, y + height - r);
    ctx.arcTo(x + width, y + height, x + width - r, y + height, r);
    ctx.lineTo(x + r, y + height);
    ctx.arcTo(x, y + height, x, y + height - r, r);
    ctx.lineTo(x, y + r);
    ctx.arcTo(x, y, x + r, y, r);
    ctx.closePath();
  }
}

export const TradingTerminal: React.FC<TradingTerminalProps> = ({
  account,
  accounts = [],
  requestedAccountId = null,
  isResolvingAccount = false,
  onSelectAccount,
  onUpdateAccount,
  trades,
  onAddTrade,
  onUpdateTrade,
  onSyncTrades,
  onOpenWithdrawalModal,
  onOpenDepositModal,
  onOpenChallengeModal,
  onNavigateTab,
  userProfile,
  onUpdateProfile,
  onPassChallengePhase,
  onNavigateToPricing,
}) => {
  const [isLoadingAssets, setIsLoadingAssets] = useState(false);
  // Quotex Open OTC Asset Tabs across Forex, Crypto, Commodities & Stocks
  const [openTabs, setOpenTabs] = useState<AssetInfo[]>(() => {
    const savedSymbols = loadOpenAssetTabSymbols();
    const resolved = savedSymbols.map((s) => findAssetBySymbol(s)).filter(Boolean) as AssetInfo[];
    if (resolved.length > 0) return resolved;
    return [
      findAssetBySymbol('EUR/USD (OTC)'),
      findAssetBySymbol('GBP/JPY (OTC)'),
      findAssetBySymbol('BTC/USDT (OTC)'),
      findAssetBySymbol('XAU/USD (OTC)'),
      findAssetBySymbol('AAPL (OTC)'),
    ];
  });
  const [selectedAsset, setSelectedAsset] = useState<AssetInfo>(() => {
    const savedSym = loadSelectedAssetSymbol();
    return findAssetBySymbol(savedSym);
  });
  const selectedAssetRef = useRef(selectedAsset);
  useEffect(() => {
    selectedAssetRef.current = selectedAsset;
  }, [selectedAsset]);
  const [currentPrice, setCurrentPrice] = useState<number>(() => {
    const store = getAssetMarketState(selectedAsset?.symbol || 'EUR/USD (OTC)');
    return store?.lastPrice ?? selectedAsset?.basePrice ?? 1.08425;
  });
  const [candles, setCandles] = useState<Candle[]>([]);
  const [candlesAssetSymbol, setCandlesAssetSymbol] = useState<string>(selectedAsset.symbol);
  const [chartResyncVersion, setChartResyncVersion] = useState<number>(0);
  const [isLoadingChart, setIsLoadingChart] = useState<boolean>(true);
  const isLoadingChartRef = useRef<boolean>(false);
  isLoadingChartRef.current = isLoadingChart;
  const lastUiTickUpdateMsRef = useRef<number>(0);
  const lastAcceptedTickTsRef = useRef<number>(0);
  const [payoutSeed, setPayoutSeed] = useState<number>(() => Math.floor(Date.now() / 3000));

  // Charting controls & Asset-Specific State Isolation for Indicators & Drawings
  const [timeframe, setTimeframe] = useState<Timeframe>(() => {
    const savedTf = loadSelectedTimeframe() as Timeframe;
    if (savedTf && TIMEFRAME_SECONDS[savedTf]) return savedTf;
    return '1m';
  });
  const [candlesTimeframe, setCandlesTimeframe] = useState<Timeframe>(timeframe);
  const prevTimeframeRef = useRef<Timeframe>(timeframe);
  const [chartType, setChartType] = useState<ChartType>(() => {
    const savedCt = loadChartType() as ChartType;
    if (savedCt && ['candles', 'heikin-ashi', 'line', 'bars'].includes(savedCt)) return savedCt;
    return 'candles';
  });
  const [indicators, setIndicators] = useState<IndicatorSettings>(() => loadPersistedIndicators());
  const updateIndicators = useCallback(
    (updater: IndicatorSettings | ((prev: IndicatorSettings) => IndicatorSettings)) => {
      setIndicators((prev) => {
        const nextRaw = typeof updater === 'function' ? updater(prev) : updater;
        return savePersistedIndicators(nextRaw);
      });
    },
    []
  );
  const handleToggleIndicator = useCallback(
    (key: IndicatorToggleKey) => {
      updateIndicators((prev) => toggleIndicatorFlag(prev, key));
    },
    [updateIndicators]
  );
  const handleRemoveIndicator = useCallback(
    (key: IndicatorToggleKey) => {
      soundEngine.playUiClick();
      updateIndicators((prev) => disableIndicatorFlag(prev, key));
    },
    [updateIndicators]
  );
  const handleClearAllIndicators = useCallback(() => {
    updateIndicators((prev) => clearAllIndicators(prev));
  }, [updateIndicators]);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === INDICATORS_STORAGE_KEY) {
        setIndicators(loadPersistedIndicators());
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const [zoomLevel, setZoomLevel] = useState<number>(1);

  // Mobile Responsiveness, Practice Fallback Account & Canvas Resize State
  const [isMobileMoreMenuOpen, setIsMobileMoreMenuOpen] = useState<boolean>(false);
  const [mobileNavTab, setMobileNavTab] = useState<'chart' | 'hub'>('chart');
  const [isMobileQuickToolsOpen, setIsMobileQuickToolsOpen] = useState<boolean>(false);
  const [candleCountdown, setCandleCountdown] = useState(() =>
    calculateCandleCountdown(Date.now(), TIMEFRAME_SECONDS['1m'])
  );
  const [canvasSize, setCanvasSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [demoPracticeAccount, setDemoPracticeAccount] = useState<TradingAccount>(() => {
    const initialDemoBal =
      userProfile?.demoBalance !== undefined && userProfile?.demoBalance !== null
        ? Number(userProfile.demoBalance)
        : 10000.9;
    return {
      id: 'BFT-DEMO-001',
      loginId: 'BFT-DEMO-001',
      passwordHash: '',
      tier: 'demo',
      accountType: 'demo',
      accountCategory: 'demo',
      tierName: 'Demo Practice Account',
      size: 10000,
      initialBalance: initialDemoBal,
      currentBalance: initialDemoBal,
      startingDayEquity: initialDemoBal,
      equity: initialDemoBal,
      dailyLossLimitPercent: 8,
      maxOverallLossPercent: 20,
      maxRiskPerTradePercent: 5,
      status: 'active',
      createdDate: '2026-10-27',
      lastActiveDate: '2026-10-27',
      phase: 'demo',
      tradingDaysCompleted: 1,
      tradesCount: 0,
      winRate: 100,
    };
  });

  useEffect(() => {
    if (userProfile?.demoBalance !== undefined && userProfile?.demoBalance !== null) {
      const nextBal = Number(userProfile.demoBalance);
      if (Number.isFinite(nextBal)) {
        setDemoPracticeAccount((prev) =>
          prev.currentBalance === nextBal ? prev : { ...prev, currentBalance: nextBal, equity: nextBal }
        );
      }
    }
  }, [userProfile?.demoBalance]);

  const [resolvedExternalAccount, setResolvedExternalAccount] = useState<TradingAccount | null>(null);
  const [isFetchingExternalAccount, setIsFetchingExternalAccount] = useState<boolean>(false);

  const urlSearchAccountId =
    typeof window !== 'undefined' ? parseAccountIdFromSearch(window.location.search) : null;
  const effectiveRequestedAccountId = (requestedAccountId || urlSearchAccountId || '').trim();
  const hasExplicitNonDemoRequest = isExplicitNonDemoAccountId(effectiveRequestedAccountId);

  const localTerminalWallets = readLocalFundedWallets();
  const safeAccountsProp = React.useMemo(
    () => (Array.isArray(accounts) ? accounts.filter((a): a is TradingAccount => Boolean(a && typeof a === 'object')) : []),
    [accounts]
  );
  const eligibleAccountsProp = React.useMemo(
    () => filterEligibleActiveAccounts(safeAccountsProp, localTerminalWallets),
    [safeAccountsProp, localTerminalWallets]
  );

  useEffect(() => {
    if (!hasExplicitNonDemoRequest) {
      setIsFetchingExternalAccount(false);
      return;
    }

    const propMatches =
      account &&
      (account.id === effectiveRequestedAccountId ||
        account.supabaseAccountId === effectiveRequestedAccountId ||
        account.loginId === effectiveRequestedAccountId);
    if (propMatches && isSingleAccountEligible(account, localTerminalWallets)) {
      setResolvedExternalAccount(null);
      setIsFetchingExternalAccount(false);
      return;
    }
    if (propMatches && !isSingleAccountEligible(account, localTerminalWallets)) {
      const eligibleFallback = resolveFallbackActiveAccount(
        eligibleAccountsProp,
        undefined,
        localTerminalWallets
      );
      setResolvedExternalAccount(null);
      if (eligibleFallback) {
        onSelectAccount?.(eligibleFallback.id);
        if (typeof window !== 'undefined' && window.location.pathname.includes('/terminal')) {
          const nextUrl = buildTerminalUrlWithAccountId(eligibleFallback.id, window.location.search);
          if (window.location.pathname + window.location.search !== nextUrl) {
            window.history.replaceState(null, '', nextUrl);
          }
        }
      }
      setIsFetchingExternalAccount(false);
      return;
    }

    const listMatch = findMatchingAccount(accounts, effectiveRequestedAccountId);
    if (listMatch) {
      if (!isSingleAccountEligible(listMatch, localTerminalWallets)) {
        const eligibleFallback = resolveFallbackActiveAccount(
          eligibleAccountsProp,
          undefined,
          localTerminalWallets
        );
        setResolvedExternalAccount(null);
        if (eligibleFallback) {
          onSelectAccount?.(eligibleFallback.id);
          if (typeof window !== 'undefined' && window.location.pathname.includes('/terminal')) {
            const nextUrl = buildTerminalUrlWithAccountId(eligibleFallback.id, window.location.search);
            if (window.location.pathname + window.location.search !== nextUrl) {
              window.history.replaceState(null, '', nextUrl);
            }
          }
          requestAccountStateSync('breached_url_account_redirect');
        }
        setIsFetchingExternalAccount(false);
        return;
      }
      setResolvedExternalAccount(listMatch);
      onSelectAccount?.(listMatch.id);
      setIsFetchingExternalAccount(false);
      return;
    }

    if (
      resolvedExternalAccount &&
      (resolvedExternalAccount.id === effectiveRequestedAccountId ||
        resolvedExternalAccount.supabaseAccountId === effectiveRequestedAccountId ||
        resolvedExternalAccount.loginId === effectiveRequestedAccountId)
    ) {
      setIsFetchingExternalAccount(false);
      return;
    }

    let cancelled = false;
    setIsFetchingExternalAccount(true);
    fetchAccountByIdFromDatabase(effectiveRequestedAccountId, {
      userId: userProfile?.id,
      userEmail: userProfile?.email,
    })
      .then((fetched) => {
        if (cancelled || !fetched) return;
        const ownedFetched: TradingAccount = {
          ...fetched,
          ownerId: fetched.ownerId || userProfile?.id,
          ownerEmail: fetched.ownerEmail || userProfile?.email,
        };
        if (!isSingleAccountEligible(ownedFetched, localTerminalWallets)) {
          setResolvedExternalAccount(null);
          onUpdateAccount(ownedFetched);
          const eligibleFallback = resolveFallbackActiveAccount(
            eligibleAccountsProp,
            undefined,
            localTerminalWallets
          );
          if (eligibleFallback) {
            onSelectAccount?.(eligibleFallback.id);
            if (typeof window !== 'undefined' && window.location.pathname.includes('/terminal')) {
              const nextUrl = buildTerminalUrlWithAccountId(eligibleFallback.id, window.location.search);
              if (window.location.pathname + window.location.search !== nextUrl) {
                window.history.replaceState(null, '', nextUrl);
              }
            }
          }
          requestAccountStateSync('breached_fetched_account_blocked');
          return;
        }
        setResolvedExternalAccount(ownedFetched);
        onUpdateAccount(ownedFetched);
        onSelectAccount?.(ownedFetched.id);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) {
          setIsFetchingExternalAccount(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    effectiveRequestedAccountId,
    hasExplicitNonDemoRequest,
    account?.id,
    account?.supabaseAccountId,
    account?.loginId,
    accounts,
    userProfile?.id,
    userProfile?.email,
  ]);

  const matchedRequestedAccount = React.useMemo(() => {
    if (!hasExplicitNonDemoRequest) {
      if (account && isSingleAccountEligible(account, localTerminalWallets)) {
        return account;
      }
      return resolveFallbackActiveAccount(eligibleAccountsProp, account?.id, localTerminalWallets) || null;
    }
    if (
      account &&
      (account.id === effectiveRequestedAccountId ||
        account.supabaseAccountId === effectiveRequestedAccountId ||
        account.loginId === effectiveRequestedAccountId)
    ) {
      return account;
    }
    const inList = findMatchingAccount(accounts, effectiveRequestedAccountId);
    if (inList) return inList;
    if (
      resolvedExternalAccount &&
      (resolvedExternalAccount.id === effectiveRequestedAccountId ||
        resolvedExternalAccount.supabaseAccountId === effectiveRequestedAccountId ||
        resolvedExternalAccount.loginId === effectiveRequestedAccountId)
    ) {
      return resolvedExternalAccount;
    }
    return null;
  }, [
    account,
    accounts,
    eligibleAccountsProp,
    localTerminalWallets,
    resolvedExternalAccount,
    effectiveRequestedAccountId,
    hasExplicitNonDemoRequest,
  ]);

  const isWaitingForRequestedAccount = Boolean(
    hasExplicitNonDemoRequest &&
      !matchedRequestedAccount &&
      (isResolvingAccount || isFetchingExternalAccount)
  );

  const rawMatchedOrPassedAccount =
    matchedRequestedAccount || (!hasExplicitNonDemoRequest ? demoPracticeAccount : account || demoPracticeAccount);
  const isRawMatchedBreachedOrInactive = Boolean(
    rawMatchedOrPassedAccount &&
      !isSingleAccountEligible(rawMatchedOrPassedAccount, localTerminalWallets)
  );
  const breachedSourceAccount = isRawMatchedBreachedOrInactive
    ? rawMatchedOrPassedAccount
    : account && !isSingleAccountEligible(account, localTerminalWallets)
    ? account
    : null;

  const eligibleFallbackAccount = React.useMemo(
    () =>
      resolveFallbackActiveAccount(eligibleAccountsProp, undefined, localTerminalWallets) ||
      demoPracticeAccount,
    [eligibleAccountsProp, localTerminalWallets, demoPracticeAccount]
  );

  const rawEffectiveAccount = isRawMatchedBreachedOrInactive
    ? eligibleFallbackAccount
    : rawMatchedOrPassedAccount;
  const safeBaseAccount =
    rawEffectiveAccount && isSingleAccountEligible(rawEffectiveAccount, localTerminalWallets)
      ? rawEffectiveAccount
      : eligibleFallbackAccount;
  const authoritativeEffectiveBalance = getAuthoritativeAccountBalance(
    safeBaseAccount,
    userProfile
  );
  const profileBonusState = extractProfileBonusState(userProfile, safeBaseAccount);
  const effectiveAccount: TradingAccount = React.useMemo(() => {
    const isPersonal = isPersonalLiveAccount(safeBaseAccount);
    const nextBonusBal = isPersonal ? profileBonusState.bonus_balance : (safeBaseAccount?.bonusBalance ?? 0);
    const nextTurnoverReq = isPersonal
      ? profileBonusState.total_turnover_required
      : (safeBaseAccount?.totalTurnoverRequired ?? 0);
    const nextCurrTurnover = isPersonal
      ? profileBonusState.current_turnover
      : (safeBaseAccount?.currentTurnover ?? 0);

    if (
      safeBaseAccount.currentBalance === authoritativeEffectiveBalance &&
      safeBaseAccount.equity === authoritativeEffectiveBalance &&
      (safeBaseAccount.bonusBalance ?? 0) === nextBonusBal &&
      (safeBaseAccount.totalTurnoverRequired ?? 0) === nextTurnoverReq &&
      (safeBaseAccount.currentTurnover ?? 0) === nextCurrTurnover
    ) {
      return safeBaseAccount;
    }
    return {
      ...safeBaseAccount,
      currentBalance: authoritativeEffectiveBalance,
      equity: authoritativeEffectiveBalance,
      bonusBalance: nextBonusBal,
      bonus_balance: nextBonusBal,
      totalTurnoverRequired: nextTurnoverReq,
      total_turnover_required: nextTurnoverReq,
      currentTurnover: nextCurrTurnover,
      current_turnover: nextCurrTurnover,
    };
  }, [
    safeBaseAccount,
    authoritativeEffectiveBalance,
    profileBonusState.bonus_balance,
    profileBonusState.total_turnover_required,
    profileBonusState.current_turnover,
  ]);
  const personalLiveAccount = eligibleAccountsProp.find((a) => isPersonalLiveAccount(a));
  const demoModeAccount = eligibleAccountsProp.find((a) => isDemoAccount(a));
  const personalLiveBalance =
    userProfile?.selfBalance !== undefined && userProfile?.selfBalance !== null
      ? Number(userProfile.selfBalance)
      : Number(personalLiveAccount?.currentBalance ?? 0);
  const demoModeBalance =
    userProfile?.demoBalance !== undefined && userProfile?.demoBalance !== null
      ? Number(userProfile.demoBalance)
      : Number(demoModeAccount?.currentBalance ?? 10000);
  const chartContainerRef = useRef<HTMLDivElement | null>(null);
  const touchStartDistRef = useRef<number | null>(null);
  const initialTouchZoomRef = useRef<number>(1);

  // Technical Drawing Suite & Pencil Side-Drawer State (Isolated Per Asset Pair)
  const [isDrawingDrawerOpen, setIsDrawingDrawerOpen] = useState<boolean>(false);
  const [drawerActiveSection, setDrawerActiveSection] = useState<'drawings' | 'indicators'>('drawings');
  const [activeDrawingTool, setActiveDrawingTool] = useState<DrawingTool>('none');
  const [lastUsedDrawingTool, setLastUsedDrawingTool] = useState<DrawingTool>('trendline');
  const [drawingColor, setDrawingColor] = useState<string>('#ff8800');
  const [drawingWidth, setDrawingWidth] = useState<number>(2);
  const [drawingLineStyle, setDrawingLineStyle] = useState<DrawingLineStyle>('solid');
  const drawingUserId = String(userProfile?.id || userProfile?.email || 'guest');
  const drawingUserIdRef = useRef<string>(drawingUserId);
  drawingUserIdRef.current = drawingUserId;
  const selectedDrawingSymbolRef = useRef<string>(selectedAsset.symbol);
  selectedDrawingSymbolRef.current = selectedAsset.symbol;
  const isAuthenticatedDrawingSync = Boolean(
    userProfile?.isLoggedIn && (userProfile?.id || userProfile?.email)
  );
  const isAuthenticatedDrawingSyncRef = useRef<boolean>(isAuthenticatedDrawingSync);
  isAuthenticatedDrawingSyncRef.current = isAuthenticatedDrawingSync;
  const pendingDrawingSyncRef = useRef<{
    timer: number | null;
    symbol: string;
    drawings: ChartDrawing[];
    updatedAtMs: number;
  } | null>(null);
  const drawingSyncSeqRef = useRef<number>(0);
  const lastDrawingSyncAtBySymbolRef = useRef<Record<string, number>>({});

  const flushPendingRemoteDrawingsSave = React.useCallback(() => {
    const pending = pendingDrawingSyncRef.current;
    if (!pending) return;
    if (pending.timer !== null && typeof window !== 'undefined') {
      window.clearTimeout(pending.timer);
    }
    pendingDrawingSyncRef.current = null;
    if (!isAuthenticatedDrawingSyncRef.current) return;
    void apiSaveChartDrawings(pending.symbol, pending.drawings, pending.updatedAtMs).catch(() => {
      // Offline/transient save failures leave localStorage envelope intact for next visibility/mount reconcile
    });
  }, []);

  const scheduleRemoteDrawingsSave = React.useCallback(
    (
      sym: string,
      cleanDrawings: ChartDrawing[],
      updatedAtMs: number,
      immediate: boolean = false
    ) => {
      if (!isAuthenticatedDrawingSyncRef.current) return;
      const prevPending = pendingDrawingSyncRef.current;
      if (prevPending && prevPending.symbol !== sym) {
        flushPendingRemoteDrawingsSave();
      } else if (prevPending && prevPending.timer !== null && typeof window !== 'undefined') {
        window.clearTimeout(prevPending.timer);
        pendingDrawingSyncRef.current = null;
      }

      if (immediate || typeof window === 'undefined') {
        pendingDrawingSyncRef.current = null;
        void apiSaveChartDrawings(sym, cleanDrawings, updatedAtMs).catch(() => {});
        return;
      }

      const timer = window.setTimeout(() => {
        flushPendingRemoteDrawingsSave();
      }, 350);
      pendingDrawingSyncRef.current = {
        timer,
        symbol: sym,
        drawings: cleanDrawings,
        updatedAtMs,
      };
    },
    [flushPendingRemoteDrawingsSave]
  );

  useEffect(() => {
    return () => {
      flushPendingRemoteDrawingsSave();
    };
  }, [flushPendingRemoteDrawingsSave]);

  const syncSymbolDrawingsFromServer = React.useCallback(
    async (sym: string, force: boolean = false) => {
      if (!isAuthenticatedDrawingSyncRef.current) return;
      const now = Date.now();
      const lastSync = lastDrawingSyncAtBySymbolRef.current[sym] || 0;
      if (!force && now - lastSync < 1500) return;
      lastDrawingSyncAtBySymbolRef.current[sym] = now;

      const seq = ++drawingSyncSeqRef.current;
      const uid = drawingUserIdRef.current;

      try {
        const res = await apiGetChartDrawings(sym);
        if (!res || !res.ok) return;
        if (drawingUserIdRef.current !== uid || seq !== drawingSyncSeqRef.current) return;

        // Preserve any unsaved local edit that occurred while the GET request was in flight
        const pending = pendingDrawingSyncRef.current;
        if (pending && pending.symbol === sym && pending.updatedAtMs > (res.updatedAtMs || 0)) {
          return;
        }

        const localEnv = loadPersistedDrawingsEnvelope(uid, sym);
        const reconciled = reconcileChartDrawingEnvelopes({
          localDrawings: localEnv.drawings,
          localUpdatedAt: localEnv.updatedAt,
          remoteDrawings: Array.isArray(res.drawings) ? res.drawings : [],
          remoteUpdatedAt: Number(res.updatedAtMs || 0),
        });

        savePersistedDrawingsEnvelope(uid, sym, reconciled.drawings, reconciled.updatedAt);
        setDrawingsByAsset((prev) => {
          const cur = prev[sym] || [];
          if (JSON.stringify(cur) === JSON.stringify(reconciled.drawings)) return prev;
          return { ...prev, [sym]: reconciled.drawings };
        });

        if (reconciled.shouldPushRemote && reconciled.drawings.length > 0) {
          void apiSaveChartDrawings(sym, reconciled.drawings, reconciled.updatedAt).catch(() => {});
        } else if (
          reconciled.shouldPushRemote &&
          localEnv.hasStoredRecord &&
          localEnv.updatedAt > (res.updatedAtMs || 0)
        ) {
          void apiSaveChartDrawings(sym, reconciled.drawings, reconciled.updatedAt).catch(() => {});
        }
      } catch {
        // Ignore transient network errors cleanly; localStorage remains active
      }
    },
    []
  );

  const [drawingsByAsset, setDrawingsByAsset] = useState<Record<string, ChartDrawing[]>>(() => {
    const initialSym = selectedAsset.symbol;
    const loaded = loadPersistedDrawings(drawingUserId, initialSym);
    return loaded.length > 0 ? { [initialSym]: loaded } : {};
  });
  const drawings = drawingsByAsset[selectedAsset.symbol] || [];
  const setDrawings: React.Dispatch<React.SetStateAction<ChartDrawing[]>> = React.useCallback(
    (updater) => {
      const sym = selectedAsset.symbol;
      const uid = drawingUserIdRef.current;
      const nowTs = Date.now();
      setDrawingsByAsset((prev) => {
        const cur = prev[sym] || [];
        const rawNext = typeof updater === 'function' ? updater(cur) : updater;
        const cleanRaw = sanitizeDrawingList(rawNext);
        if (JSON.stringify(cur) === JSON.stringify(cleanRaw)) {
          return prev;
        }
        const saved = savePersistedDrawingsEnvelope(uid, sym, cleanRaw, nowTs);
        scheduleRemoteDrawingsSave(sym, saved.drawings, saved.updatedAt, false);
        return { ...prev, [sym]: saved.drawings };
      });
    },
    [selectedAsset.symbol, scheduleRemoteDrawingsSave]
  );

  // Hydrate persisted chart drawings when user session or active asset pair changes
  const prevDrawingUserRef = useRef<string>(drawingUserId);
  useEffect(() => {
    const sym = selectedAsset.symbol;
    const loaded = loadPersistedDrawings(drawingUserId, sym);
    const userChanged = prevDrawingUserRef.current !== drawingUserId;
    prevDrawingUserRef.current = drawingUserId;

    setDrawingsByAsset((prev) => {
      const existing = prev[sym] || [];
      if (existing.length === 0 && loaded.length === 0) return prev;
      if (!userChanged && existing.length > 0) return prev;
      if (userChanged && loaded.length > 0) {
        const byId = new Map<string, ChartDrawing>();
        for (const d of loaded) byId.set(d.id, d);
        for (const d of existing) byId.set(d.id, d);
        const merged = savePersistedDrawings(drawingUserId, sym, Array.from(byId.values()));
        return { ...prev, [sym]: merged };
      }
      if (existing.length === 0 && loaded.length > 0) {
        return { ...prev, [sym]: loaded };
      }
      if (userChanged && existing.length > 0 && loaded.length === 0) {
        savePersistedDrawings(drawingUserId, sym, existing);
      }
      return prev;
    });

    if (isAuthenticatedDrawingSync) {
      void syncSymbolDrawingsFromServer(sym, true);
    }
  }, [drawingUserId, selectedAsset.symbol, isAuthenticatedDrawingSync, syncSymbolDrawingsFromServer]);

  // Keep drawings synced across tabs, devices, and visibility restoration without clearing active analysis
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (!e.key || e.key.startsWith(CHART_DRAWINGS_STORAGE_PREFIX)) {
        const sym = selectedDrawingSymbolRef.current;
        const uid = drawingUserIdRef.current;
        const loaded = loadPersistedDrawings(uid, sym);
        setDrawingsByAsset((prev) => {
          const cur = prev[sym] || [];
          if (JSON.stringify(cur) === JSON.stringify(loaded)) return prev;
          return { ...prev, [sym]: loaded };
        });
      }
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        const sym = selectedDrawingSymbolRef.current;
        const uid = drawingUserIdRef.current;
        const loaded = loadPersistedDrawings(uid, sym);
        if (loaded.length > 0) {
          setDrawingsByAsset((prev) => {
            const cur = prev[sym] || [];
            if (cur.length === 0) return { ...prev, [sym]: loaded };
            return prev;
          });
        }
        if (isAuthenticatedDrawingSyncRef.current) {
          void syncSymbolDrawingsFromServer(sym, false);
        }
      } else {
        flushPendingRemoteDrawingsSave();
      }
    };
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [flushPendingRemoteDrawingsSave, syncSymbolDrawingsFromServer]);

  const [currentDrawing, setCurrentDrawing] = useState<ChartDrawing | null>(null);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [hoveredDrawingId, setHoveredDrawingId] = useState<string | null>(null);
  const draggingDrawingRef = useRef<{
    id: string;
    mode: 'move' | 'start' | 'end' | 'control';
    lastX: number;
    lastY: number;
  } | null>(null);

  // Reset active selection when switching asset pair so drawings never bleed across markets
  useEffect(() => {
    setCurrentDrawing(null);
    setSelectedDrawingId(null);
    setHoveredDrawingId(null);
  }, [selectedAsset.symbol]);

  // Derived smoothPrice keeps 100% parity with currentPrice without triggering a redundant second render per tick
  const smoothPrice = currentPrice;
  const targetPriceRef = useRef<number>(currentPrice);
  const smoothPriceRef = useRef<number>(currentPrice);
  smoothPriceRef.current = currentPrice;
  const candlesRef = useRef<Candle[]>([]);
  candlesRef.current = candles;
  const lastSmoothStateUpdateRef = useRef<number>(0);
  const bgTickCounterRef = useRef<number>(0);
  const candleSyncCounterRef = useRef<number>(0);

  // Chart Navigation, 60fps Inertia Panning & TradingView Crosshair / OHLC Inspector
  const [panOffset, setPanOffset] = useState<number>(0);
  const panOffsetFloatRef = useRef<number>(0);
  const panVelocityRef = useRef<number>(0);
  const dragSamplesRef = useRef<DragSample[]>([]);
  const [isInteracting, setIsInteracting] = useState<boolean>(false);
  const [crosshairPos, setCrosshairPos] = useState<{ x: number; y: number } | null>(null);
  const [hoveredCandle, setHoveredCandle] = useState<Candle | null>(null);
  const dragStartXRef = useRef<number>(0);
  const initialPanOffsetRef = useRef<number>(0);

  // Dual-Mode Expiry: 'timer' (duration) vs 'time' (authoritative UTC fixed-clock expiry)
  const [expiryMode, setExpiryMode] = useState<'timer' | 'time'>('timer');
  const [duration, setDuration] = useState<number>(60);
  const [clockBoundaryNowMs, setClockBoundaryNowMs] = useState<number>(() =>
    getSynchronizedNowMs()
  );
  const [clockExpiryMs, setClockExpiryMs] = useState<number>(() =>
    getNextValidClockSlot(getSynchronizedNowMs(), 60, MIN_CLOCK_EXPIRY_BUFFER_SECONDS)
  );
  const [isTimeSelectorOpen, setIsTimeSelectorOpen] = useState<boolean>(false);
  const [isMobileViewport, setIsMobileViewport] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 768 : false
  );

  // Auto-rollover selected fixed-clock expiry slot when synced UTC clock enters the 30s cutoff window
  useEffect(() => {
    if (expiryMode !== 'time') return;
    const syncAndRollover = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const nowMs = getSynchronizedNowMs();
      setClockBoundaryNowMs(nowMs);
      setClockExpiryMs((prev) =>
        resolveActiveClockExpirySlot(prev, nowMs, MIN_CLOCK_EXPIRY_BUFFER_SECONDS)
      );
    };
    syncAndRollover();
    const interval = setInterval(syncAndRollover, 1000);
    const handleResumeSync = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      syncAndRollover();
    };
    window.addEventListener('focus', handleResumeSync);
    document.addEventListener('visibilitychange', handleResumeSync);
    return () => {
      clearInterval(interval);
      window.removeEventListener('focus', handleResumeSync);
      document.removeEventListener('visibilitychange', handleResumeSync);
    };
  }, [expiryMode]);

  const { timezone: userTimezone } = useUserTimezone();

  const resolvedClockExpiryMs = React.useMemo(
    () =>
      resolveActiveClockExpirySlot(
        clockExpiryMs,
        clockBoundaryNowMs,
        MIN_CLOCK_EXPIRY_BUFFER_SECONDS
      ),
    [clockExpiryMs, clockBoundaryNowMs]
  );

  const clockExpiryDisplayHHMM = React.useMemo(
    () => formatClockSlotHHMM(resolvedClockExpiryMs, userTimezone),
    [resolvedClockExpiryMs, userTimezone]
  );

  const activeClockIntervalSeconds = React.useMemo(() => {
    const matched = CLOCK_QUICK_PRESETS.find(
      (preset) =>
        getNextValidClockSlot(
          clockBoundaryNowMs,
          preset.intervalSeconds,
          MIN_CLOCK_EXPIRY_BUFFER_SECONDS
        ) === resolvedClockExpiryMs
    );
    return matched ? matched.intervalSeconds : null;
  }, [clockBoundaryNowMs, resolvedClockExpiryMs]);

  const effectiveChartDurationSeconds = React.useMemo(() => {
    if (expiryMode === 'time') {
      return Math.max(
        MIN_CLOCK_EXPIRY_BUFFER_SECONDS,
        Math.round((resolvedClockExpiryMs - clockBoundaryNowMs) / 1000)
      );
    }
    return duration;
  }, [expiryMode, resolvedClockExpiryMs, clockBoundaryNowMs, duration]);

  const handleChangeExpiryMode = useCallback(
    (nextMode: 'timer' | 'time') => {
      if (nextMode === 'time') {
        const nowMs = getSynchronizedNowMs();
        const snappedInterval = mapTimerDurationToClockInterval(duration);
        setClockBoundaryNowMs(nowMs);
        setClockExpiryMs(
          getNextValidClockSlot(nowMs, snappedInterval, MIN_CLOCK_EXPIRY_BUFFER_SECONDS)
        );
      }
      setExpiryMode(nextMode);
    },
    [duration]
  );

  const handleToggleExpiryMode = useCallback(() => {
    handleChangeExpiryMode(expiryMode === 'timer' ? 'time' : 'timer');
  }, [expiryMode, handleChangeExpiryMode]);

  const handleSelectClockInterval = useCallback((intervalSeconds: number) => {
    const nowMs = getSynchronizedNowMs();
    setClockBoundaryNowMs(nowMs);
    setClockExpiryMs(
      getNextValidClockSlot(nowMs, intervalSeconds, MIN_CLOCK_EXPIRY_BUFFER_SECONDS)
    );
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    let mq: MediaQueryList;
    try {
      mq = window.matchMedia('(max-width: 767px)');
    } catch {
      return;
    }
    const update = () => setIsMobileViewport(Boolean(mq.matches));
    update();
    try {
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', update);
        return () => {
          try {
            mq.removeEventListener('change', update);
          } catch {
            // ignore
          }
        };
      }
      if (typeof mq.addListener === 'function') {
        mq.addListener(update);
        return () => {
          try {
            mq.removeListener(update);
          } catch {
            // ignore
          }
        };
      }
    } catch {
      // ignore unsupported MediaQueryList listener errors
    }
  }, []);

  // Investment parameters & Quotex Right-Panel controls
  const [investment, setInvestment] = useState<number>(50);
  const [investmentMode, setInvestmentMode] = useState<'usd' | 'percent'>('usd');
  const [pendingOrderEnabled, setPendingOrderEnabled] = useState<boolean>(false);
  const [pendingTriggerPrice, setPendingTriggerPrice] = useState<string>('');
  const [rightPanelTab, setRightPanelTab] = useState<'trades' | 'history'>('trades');
  const [oneClickTrading, setOneClickTrading] = useState<boolean>(true);
  const [pendingTradeDirection, setPendingTradeDirection] = useState<BinaryOptionDirection | null>(null);

  // Notifications & Modals
  const [tradeError, setTradeError] = useState<string | null>(null);
  const [tradeSuccess, setTradeSuccess] = useState<string | null>(null);
  const [isAssetModalOpen, setIsAssetModalOpen] = useState(false);
  const [isRulesModalOpen, setIsRulesModalOpen] = useState(false);
  const [isBreachModalOpen, setIsBreachModalOpen] = useState(false);
  const [isIndicatorModalOpen, setIsIndicatorModalOpen] = useState(false);
  const [isPriceAlertModalOpen, setIsPriceAlertModalOpen] = useState(false);
  const [accountDropdownOpen, setAccountDropdownOpen] = useState(false);
  const [isTradesDrawerOpen, setIsTradesDrawerOpen] = useState(false);
  const [mobileTradesTab, setMobileTradesTab] = useState<MobileTradesTab>('trades');
  const [isMobileOhlcExpanded, setIsMobileOhlcExpanded] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(soundEngine.isEnabled());
  const terminalRootRef = useRef<HTMLDivElement | null>(null);
  const [isTerminalFullscreen, setIsTerminalFullscreen] = useState<boolean>(false);
  const [mobileToolbarPopover, setMobileToolbarPopover] = useState<'none' | 'timeframe' | 'chartType'>('none');

  const handleToggleTerminalFullscreen = React.useCallback(() => {
    soundEngine.playUiClick();
    setIsTerminalFullscreen((prev) => {
      const next = !prev;
      if (typeof document !== 'undefined') {
        if (next && !document.fullscreenElement && terminalRootRef.current?.requestFullscreen) {
          terminalRootRef.current.requestFullscreen().catch(() => {});
        } else if (!next && document.fullscreenElement && document.exitFullscreen) {
          document.exitFullscreen().catch(() => {});
        }
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const handleFsChange = () => {
      if (document.fullscreenElement) {
        setIsTerminalFullscreen(true);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileToolbarPopover('none');
        setIsTimeSelectorOpen(false);
      }
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('fullscreenchange', handleFsChange);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const handleTradeRejected = (evt: Event) => {
      const customEvt = evt as CustomEvent<{ error?: string; code?: string }>;
      const code = String(customEvt?.detail?.code || '');
      const msg = customEvt?.detail?.error || 'Order rejected by funded account rules.';
      setTradeError(msg);
      setActiveAlertToast(msg);
      if (code === 'ACCOUNT_BREACHED' || code === 'ACCOUNT_NOT_ACTIVE') {
        requestAccountStateSync('account_breached_403');
      }
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => setActiveAlertToast(null), 5000);
    };
    const handleTradeSettled = (evt: Event) => {
      const customEvt = evt as CustomEvent<{
        tradeId?: string;
        status?: 'won' | 'lost' | 'tie';
        pnl?: number;
        closePrice?: number;
        ok?: boolean;
      }>;
      const d = customEvt?.detail;
      if (!d?.ok || !d.tradeId || !d.status) return;
      setTradeResultOverlay((prev) => {
        if (!prev || prev.id !== d.tradeId) return prev;
        const isWin = d.status === 'won';
        const isTie = d.status === 'tie';
        const nextPnl = typeof d.pnl === 'number' && Number.isFinite(d.pnl) ? d.pnl : prev.profitAmount;
        const nextClose =
          typeof d.closePrice === 'number' && Number.isFinite(d.closePrice) && d.closePrice > 0
            ? d.closePrice
            : prev.closePrice;
        if (
          prev.isWin === isWin &&
          Boolean(prev.isTie) === isTie &&
          prev.profitAmount === nextPnl &&
          prev.closePrice === nextClose
        ) {
          return prev;
        }
        return {
          ...prev,
          isWin,
          isTie,
          profitAmount: nextPnl,
          closePrice: nextClose,
        };
      });
    };
    window.addEventListener('bft-trade-rejected', handleTradeRejected);
    window.addEventListener('bft-trade-settled', handleTradeSettled);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('bft-trade-rejected', handleTradeRejected);
      window.removeEventListener('bft-trade-settled', handleTradeSettled);
    };
  }, []);

  // Real-time Price Alerts state
  const [alerts, setAlerts] = useState<PriceAlert[]>([]);
  const [activeAlertToast, setActiveAlertToast] = useState<string | null>(null);

  // Precise Inline Trade Outcome Badge State (Anchored at exact trade entry/expiration coordinate)
  const [tradeResultOverlay, setTradeResultOverlay] = useState<{
    id: string;
    isWin: boolean;
    isTie?: boolean;
    profitAmount: number;
    investment: number;
    asset: string;
    direction: BinaryOptionDirection;
    strikePrice: number;
    closePrice: number;
    rawClosePrice?: number;
    settlementAdjustmentReason?: string | null;
    payoutPercentage: number;
    startTime: number;
    endTime: number;
  } | null>(null);

  // Live Market Feed Status State (Binance WebSocket & Interbank FX)
  const [feedStatus, setFeedStatus] = useState<LiveFeedStatus>(liveMarketFeed.getStatus());

  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Interactive Chart Trade History Overlay State (Disabled by default; no hardcoded history dots clutter)
  const [showHistoryOverlay, setShowHistoryOverlay] = useState<boolean>(false);
  const [hoveredTradeMarker, setHoveredTradeMarker] = useState<TradeChartMarkerPoint | null>(null);
  const [selectedTradeMarker, setSelectedTradeMarker] = useState<TradeChartMarkerPoint | null>(null);
  const tradeMarkersRef = useRef<TradeChartMarkerPoint[]>([]);

  const safeTrades = React.useMemo(
    () => (Array.isArray(trades) ? trades.filter((t): t is BinaryTrade => Boolean(t && typeof t === 'object')) : []),
    [trades]
  );
  const safeAccounts = React.useMemo(
    () => (Array.isArray(accounts) ? accounts.filter((a): a is TradingAccount => Boolean(a && typeof a === 'object')) : []),
    [accounts]
  );

  // Hoisted live refs declared before closedTrades useMemo and effects to prevent TDZ ReferenceErrors
  const currentPriceRef = useRef(currentPrice);
  currentPriceRef.current = currentPrice;

  const openTradesRef = useRef<BinaryTrade[]>([]);
  openTradesRef.current = safeTrades.filter((t) => isTradeActiveOrOpen(t));
  const activeTradesRef = openTradesRef;

  const accountRef = useRef(effectiveAccount);
  accountRef.current = effectiveAccount;

  // Tick interval for trade expiration & countdown precision (authoritative synchronized clock, paused when tab is hidden)
  const [terminalTick, setTerminalTick] = useState(() => getSynchronizedNowMs());
  useEffect(() => {
    const openTrades = safeTrades.filter((t) => isTradeActiveOrOpen(t));
    if (openTrades.length === 0) return;
    const nowInit = getSynchronizedNowMs();
    setTerminalTick(nowInit);
    const soonestRemaining = openTrades.reduce(
      (min, t) => Math.min(min, Math.max(0, safeFiniteNumber(t.endTime, nowInit) - nowInit)),
      Infinity
    );
    const cadenceMs = soonestRemaining <= 3500 ? 250 : 500;
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      setTerminalTick(getSynchronizedNowMs());
    }, cadenceMs);
    return () => clearInterval(interval);
  }, [safeTrades]);

  // Active and real closed trades for this account (zero fake seeded trades)
  const activeTrades = React.useMemo(
    () => safeTrades.filter((t) => isTradeActiveOrOpen(t) && terminalTick < safeFiniteNumber(t.endTime, 0)),
    [safeTrades, terminalTick]
  );
  // Avoid re-mapping & re-sorting the entire closed trades list on every price tick unless a trade just hit expiry
  const hasExpiredOpenTrade = React.useMemo(
    () => safeTrades.some((t) => isTradeActiveOrOpen(t) && terminalTick >= safeFiniteNumber(t.endTime, 0)),
    [safeTrades, terminalTick]
  );
  const closedTrades = React.useMemo(() => {
    return safeTrades
      .filter((t) => !isTradeActiveOrOpen(t) || terminalTick >= safeFiniteNumber(t.endTime, 0))
      .map((t) => {
        if (isTradeActiveOrOpen(t) && terminalTick >= safeFiniteNumber(t.endTime, 0)) {
          const livePriceFromFeed = liveMarketFeed.getLatestPrice(t.asset);
          const tradeMarket = getAssetMarketState(t.asset);
          const finalPrice =
            livePriceFromFeed ??
            (t.asset === selectedAsset?.symbol ? currentPriceRef.current : undefined) ??
            tradeMarket?.lastPrice ??
            (t.closePrice && t.closePrice !== t.strikePrice ? t.closePrice : undefined) ??
            t.strikePrice;
          return resolveOptimisticTradeResult(t, finalPrice);
        }
        return t;
      })
      .sort(
        (a, b) =>
          safeFiniteNumber(b.endTime || b.startTime, 0) -
          safeFiniteNumber(a.endTime || a.startTime, 0)
      );
  }, [safeTrades, hasExpiredOpenTrade, terminalTick, selectedAsset?.symbol]);

  // Ensure any asset with a running/active trade is automatically present in the top asset tabs bar
  useEffect(() => {
    if (activeTrades.length === 0) return;
    setOpenTabs((prevTabs) => {
      const existingKeys = new Set(prevTabs.map((t) => normalizeTradeAssetKey(t.symbol)));
      const additions: AssetInfo[] = [];
      for (const tr of activeTrades) {
        const trSymbol = (tr as any).asset_symbol || tr.asset || (tr as any).symbol;
        const key = normalizeTradeAssetKey(trSymbol);
        if (key && !existingKeys.has(key)) {
          const matchedAsset = findAssetBySymbol(trSymbol);
          if (matchedAsset) {
            existingKeys.add(key);
            additions.push(matchedAsset);
          }
        }
      }
      if (additions.length === 0) return prevTabs;
      const nextTabs = [...prevTabs, ...additions];
      saveOpenAssetTabSymbols(nextTabs.map((t) => t.symbol));
      return nextTabs;
    });
  }, [activeTrades]);

  // Query active ('OPEN') trades and completed history trades from Supabase on mount and account/tab changes
  useEffect(() => {
    let isCancelled = false;
    const syncTerminalTradesFromDb = async () => {
      try {
        const [openFromDb, accountFromDb, allFromDb] = await Promise.all([
          fetchActiveOpenTradesFromSupabase(userProfile?.id, effectiveAccount),
          fetchUserTrades(userProfile?.id, effectiveAccount),
          fetchUserTrades(userProfile?.id),
        ]);
        if (isCancelled) return;
        const combined = [
          ...(Array.isArray(openFromDb) ? openFromDb : []),
          ...(Array.isArray(accountFromDb) ? accountFromDb : []),
          ...(Array.isArray(allFromDb) ? allFromDb : []),
        ];
        if (combined.length > 0 && onSyncTrades) {
          onSyncTrades(combined);
        }
      } catch {
        // Ignore transient network errors
      }
    };

    syncTerminalTradesFromDb();
    return () => {
      isCancelled = true;
    };
  }, [userProfile?.id, effectiveAccount?.id, effectiveAccount?.tier, onSyncTrades]);

  // Re-verify completed trades when user switches to History tab on desktop or mobile drawer
  useEffect(() => {
    const isHistoryVisible =
      rightPanelTab === 'history' || (isTradesDrawerOpen && mobileTradesTab === 'history');
    if (!isHistoryVisible || !onSyncTrades) return;

    let isCancelled = false;
    fetchCompletedHistoryTradesFromSupabase(userProfile?.id, effectiveAccount)
      .then((completed) => {
        if (!isCancelled && completed.length > 0) {
          onSyncTrades(completed);
        }
      })
      .catch(() => {});

    return () => {
      isCancelled = true;
    };
  }, [rightPanelTab, isTradesDrawerOpen, mobileTradesTab, userProfile?.id, effectiveAccount?.id, onSyncTrades]);

  // Auto-trading bots and mirrored copy-trading execution loops are permanently disabled;
  // all trades are strictly initiated by explicit user action.

  const activeInspectedMarker = hoveredTradeMarker || selectedTradeMarker;
  const effectiveInvestment =
    investmentMode === 'percent'
      ? Math.max(
          1,
          Number(
            safeFormatFixed(
              (safeFiniteNumber(effectiveAccount?.currentBalance, 0) * safeFiniteNumber(investment, 0)) / 100,
              2,
              '1'
            )
          ) || 1
        )
      : safeFiniteNumber(investment, 1);

  // Calculate live mark-to-market equity on every tick without double-deducting active stakes
  const { liveEquity, netFloatingPnL: liveUnrealizedPnL } = calculateLiveAccountEquity(
    safeFiniteNumber(effectiveAccount?.currentBalance, 0),
    activeTrades,
    (sym, strike) => {
      if (sym === selectedAsset?.symbol) return currentPrice;
      const feedPrice = liveMarketFeed.getLatestPrice(sym);
      const tradeMarket = getAssetMarketState(sym);
      return feedPrice ?? tradeMarket?.lastPrice ?? strike;
    },
    true
  );

  // Real-time drawdown & cumulative buffer calculations synchronized with liveEquity on every tick
  const metrics = calculateDrawdownMetrics({
    ...effectiveAccount,
    equity: liveEquity,
  });

  // Dual-Breach System vs No Active Account State
  const hasNoAccount = !effectiveAccount;
  const breachInspectAccount = breachedSourceAccount || effectiveAccount;
  const activeFundedWallet =
    breachInspectAccount &&
    !isPersonalLiveAccount(breachInspectAccount) &&
    !isDemoAccount(breachInspectAccount)
      ? findWalletForAccount(localTerminalWallets, breachInspectAccount)
      : null;
  const fundedWalletBreachState = activeFundedWallet
    ? resolveFundedWalletBreachState(activeFundedWallet, breachInspectAccount, Date.now())
    : null;
  const isSoftBreached =
    Boolean(breachedSourceAccount && isAccountSoftBreached(breachedSourceAccount)) ||
    isAccountSoftBreached(effectiveAccount) ||
    Boolean(fundedWalletBreachState?.isSoftBreach);
  const isHardBreached =
    Boolean(breachedSourceAccount && isAccountHardBreached(breachedSourceAccount)) ||
    isAccountHardBreached(effectiveAccount) ||
    Boolean(fundedWalletBreachState?.isHardBreach);
  const isBreached = Boolean(breachedSourceAccount) && (isSoftBreached || isHardBreached);
  const otherActiveAccounts = eligibleAccountsProp.filter(
    (a) => a.id !== breachedSourceAccount?.id && a.id !== account?.id
  );
  const [terminalBreachNotice, setTerminalBreachNotice] = useState<{
    accountId: string;
    accountLabel: string;
    isSoft: boolean;
    reason: string;
  } | null>(null);
  const autoSwitchedBreachRef = useRef<string | null>(null);
  const onSelectAccountRef = useRef(onSelectAccount);
  onSelectAccountRef.current = onSelectAccount;

  const isAccountCurrentlyBreached = Boolean(breachedSourceAccount);
  const resolvedTerminalBreachReason = isAccountCurrentlyBreached
    ? fundedWalletBreachState?.breachReason ||
      resolveBreachReasonText(breachedSourceAccount, isSoftBreached)
    : '';
  const resolvedTerminalAccountLabel = isAccountCurrentlyBreached
    ? resolveBreachAccountLabel(breachedSourceAccount)
    : '';
  const preferredBreachFallbackId =
    eligibleFallbackAccount?.id ||
    otherActiveAccounts[0]?.id ||
    '';

  useEffect(() => {
    const activeId = breachedSourceAccount?.id;
    if (!activeId || !isAccountCurrentlyBreached) {
      autoSwitchedBreachRef.current = null;
      return;
    }

    setTerminalBreachNotice((prev) => {
      if (
        prev &&
        prev.accountId === activeId &&
        prev.isSoft === isSoftBreached &&
        prev.reason === resolvedTerminalBreachReason
      ) {
        return prev;
      }
      return {
        accountId: activeId,
        accountLabel: resolvedTerminalAccountLabel,
        isSoft: isSoftBreached,
        reason: resolvedTerminalBreachReason,
      };
    });

    purgeStaleAccountCacheFromStorage(localTerminalWallets);
    purgeBreachedOrRemovedFundedWallets(
      new Set(eligibleAccountsProp.map((a) => String(a.id || '')))
    );

    if (
      preferredBreachFallbackId &&
      preferredBreachFallbackId !== activeId &&
      autoSwitchedBreachRef.current !== activeId
    ) {
      autoSwitchedBreachRef.current = activeId;
      onSelectAccountRef.current?.(preferredBreachFallbackId);
      if (typeof window !== 'undefined' && window.location.pathname.includes('/terminal')) {
        const nextUrl = buildTerminalUrlWithAccountId(preferredBreachFallbackId, window.location.search);
        if (window.location.pathname + window.location.search !== nextUrl) {
          window.history.replaceState(null, '', nextUrl);
        }
      }
      requestAccountStateSync('breached_account_autoswitch');
    }
  }, [
    breachedSourceAccount?.id,
    isAccountCurrentlyBreached,
    isSoftBreached,
    resolvedTerminalBreachReason,
    resolvedTerminalAccountLabel,
    preferredBreachFallbackId,
    eligibleAccountsProp,
    localTerminalWallets,
  ]);

  // Live countdown timer for soft breach daily reset
  const [softResetSecondsRemaining, setSoftResetSecondsRemaining] = useState<number>(() => {
    const softUntilMs = fundedWalletBreachState?.softBreachUntilIso
      ? Date.parse(fundedWalletBreachState.softBreachUntilIso)
      : account?.softBreachResetTime || 0;
    if (!softUntilMs || Number.isNaN(softUntilMs)) return 0;
    return Math.max(0, Math.floor((softUntilMs - Date.now()) / 1000));
  });

  const handleResetSoftBreach = () => {
    if (!account) return;
    const unbreached = resetSoftBreachedAccount(account);
    onUpdateAccount(unbreached);
    updateSupabaseTradingAccountState({
      accountId: unbreached.id,
      supabaseAccountId: unbreached.supabaseAccountId,
      userId: userProfile?.id || unbreached.ownerId,
      userEmail: userProfile?.email || unbreached.ownerEmail,
      accountType: unbreached.accountType || unbreached.tier,
      startingBalance: unbreached.initialBalance || unbreached.size,
      currentBalance: unbreached.currentBalance,
      equity: unbreached.equity,
      startingDayEquity: unbreached.startingDayEquity,
      status: 'active',
      phase: unbreached.phase,
    }).catch(() => {});
    const wallet = findWalletForAccount(readLocalFundedWallets(), unbreached);
    if (wallet) {
      clearExpiredSoftBreachInFundedWallet(wallet).catch(() => {});
    } else {
      syncFundedWalletBreachState({
        account: unbreached,
        status: 'ACTIVE',
        userId: userProfile?.id || unbreached.ownerId,
      }).catch(() => {});
    }
    soundEngine.playTradeWin();
  };

  useEffect(() => {
    if (!isSoftBreached) return;
    const interval = setInterval(() => {
      const wallet = account ? findWalletForAccount(readLocalFundedWallets(), account) : null;
      const walletUntil = wallet?.soft_breach_until ? Date.parse(wallet.soft_breach_until) : 0;
      const target =
        (walletUntil && Number.isFinite(walletUntil) ? walletUntil : 0) ||
        account?.softBreachResetTime ||
        Date.now() + 5 * 3600 * 1000;
      const left = Math.max(0, Math.floor((target - Date.now()) / 1000));
      setSoftResetSecondsRemaining(left);
      if (left === 0 && account) {
        handleResetSoftBreach();
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [isSoftBreached, account]);

  const autoPassTriggeredIdsRef = useRef<Set<string>>(new Set());

  const riskBarricade = isRiskBarricadeActive(
    metrics.dailyDrawdownPercent,
    effectiveAccount?.dailyLossLimitPercent ?? 0,
    metrics.overallLossPercent,
    effectiveAccount?.maxOverallLossPercent ?? 12,
    1.0
  );

  // Real-Time Event-Driven Trading Engine: Instant Drawdown Breach, Auto-Liquidation, Target Reached & Dynamic Supabase Status Updates
  useEffect(() => {
    if (
      !account ||
      isAccountHardBreached(account) ||
      isAccountSoftBreached(account) ||
      account.status === 'passed' ||
      account.status === 'passed_phase_1' ||
      isPersonalLiveAccount(account) ||
      isDemoAccount(account)
    ) {
      return;
    }

    const nowMs = Date.now();
    const getLivePriceForAsset = (sym: string, strike: number) => {
      if (sym === selectedAssetRef.current.symbol) return currentPriceRef.current;
      const feedPrice = liveMarketFeed.getLatestPrice(sym);
      const tradeMarket = getAssetMarketState(sym);
      return feedPrice ?? tradeMarket?.lastPrice ?? strike;
    };

    const engineResult = evaluateRealtimeTradingEngine({
      account,
      activeTrades: activeTradesRef.current,
      getLivePrice: getLivePriceForAsset,
      nowMs,
      stakesAlreadyDeducted: true,
    });

    if (engineResult.action === 'soft_breach' || engineResult.action === 'hard_breach') {
      soundEngine.playTradeLoss();
      const balanceCol = resolveAccountBalanceColumn(engineResult.updatedAccount);

      for (const closedTrade of engineResult.liquidatedTrades) {
        recordAtomicTradeSettlement({
          tradeId: closedTrade.id,
          accountId: engineResult.updatedAccount.id,
          column: balanceCol,
          finalBalance: engineResult.updatedAccount.currentBalance,
          nowMs,
        });
        onUpdateTrade(closedTrade);
      }

      accountRef.current = engineResult.updatedAccount;
      onUpdateAccount(engineResult.updatedAccount);

      // Instantly persist 'soft_breached' or 'hard_breached' and realized balance/equity to Supabase trading_accounts
      updateSupabaseTradingAccountState({
        accountId: engineResult.updatedAccount.id,
        supabaseAccountId: engineResult.updatedAccount.supabaseAccountId,
        userId: userProfile?.id || engineResult.updatedAccount.ownerId,
        userEmail: userProfile?.email || engineResult.updatedAccount.ownerEmail,
        accountType: engineResult.updatedAccount.accountType || engineResult.updatedAccount.tier,
        startingBalance:
          engineResult.updatedAccount.initialBalance || engineResult.updatedAccount.size,
        currentBalance: engineResult.updatedAccount.currentBalance,
        equity: engineResult.updatedAccount.equity,
        startingDayEquity: engineResult.updatedAccount.startingDayEquity,
        status: engineResult.databaseStatus,
        phase: engineResult.updatedAccount.phase,
        tradesCount: engineResult.updatedAccount.tradesCount,
        winRate: engineResult.updatedAccount.winRate,
      }).catch(() => {});

      syncFundedWalletBreachState({
        account: engineResult.updatedAccount,
        status: 'HARD_BREACH',
        breachReason:
          engineResult.reason ||
          engineResult.updatedAccount.breachReason ||
          (engineResult.action === 'hard_breach'
            ? 'Max Drawdown Limit Exceeded.'
            : 'Daily Drawdown Limit Exceeded.'),
        userId: userProfile?.id || engineResult.updatedAccount.ownerId,
        nowMs,
      }).catch(() => {});

      setIsBreachModalOpen(true);
    } else if (engineResult.action === 'target_reached') {
      // Automatically update status to 'passed' (or 'passed_phase_1') and transition phase without page refresh
      updateSupabaseTradingAccountState({
        accountId: engineResult.updatedAccount.id,
        supabaseAccountId: engineResult.updatedAccount.supabaseAccountId,
        userId: userProfile?.id || engineResult.updatedAccount.ownerId,
        userEmail: userProfile?.email || engineResult.updatedAccount.ownerEmail,
        accountType: engineResult.updatedAccount.accountType || engineResult.updatedAccount.tier,
        startingBalance:
          engineResult.updatedAccount.initialBalance || engineResult.updatedAccount.size,
        currentBalance: engineResult.updatedAccount.currentBalance,
        equity: engineResult.updatedAccount.equity,
        startingDayEquity: engineResult.updatedAccount.startingDayEquity,
        status: engineResult.databaseStatus,
        phase: engineResult.updatedAccount.phase,
        tradesCount: engineResult.updatedAccount.tradesCount,
        winRate: engineResult.updatedAccount.winRate,
      }).catch(() => {});

      syncFundedWalletBreachState({
        account: engineResult.updatedAccount,
        status: 'PASSED',
        userId: userProfile?.id || engineResult.updatedAccount.ownerId,
        nowMs,
      }).catch(() => {});

      if (!autoPassTriggeredIdsRef.current.has(engineResult.updatedAccount.id)) {
        autoPassTriggeredIdsRef.current.add(engineResult.updatedAccount.id);
        onPassChallengePhase?.(engineResult.updatedAccount);
      }
    }
  }, [liveEquity, account, onUpdateAccount, onUpdateTrade, onPassChallengePhase, userProfile?.id, userProfile?.email]);

  // Sound toggle handler
  const handleToggleSound = () => {
    const newState = soundEngine.toggle();
    setSoundEnabled(newState);
  };

  // 1. Centralized Deterministic Candle Engine & Timeframe Scaling
  const prevAssetSymbolRef = useRef<string>(selectedAsset.symbol);

  const handleSelectTimeframe = useCallback((nextTf: Timeframe) => {
    const activeAsset = selectedAssetRef.current;
    const prevSec = TIMEFRAME_SECONDS[prevTimeframeRef.current];
    const nextSec = TIMEFRAME_SECONDS[nextTf];
    prevTimeframeRef.current = nextTf;

    const aggregated = syncAssetStoreWithServerTime(activeAsset, nextSec);
    const store = getOrCreateMasterHistory(activeAsset);
    const immediateCountdown = calculateCandleCountdown(getSynchronizedNowMs(), nextSec, 0);
    lastAcceptedTickTsRef.current = 0;
    lastUiTickUpdateMsRef.current = 0;

    setTimeframe(nextTf);
    setCandlesAssetSymbol(activeAsset.symbol);
    setCandlesTimeframe(nextTf);
    setCandles(aggregated);
    setChartResyncVersion((v) => v + 1);
    setCurrentPrice(store.lastPrice);
    targetPriceRef.current = store.lastPrice;
    setCandleCountdown(immediateCountdown);
    isLoadingChartRef.current = false;
    setIsLoadingChart(false);
    setPanOffset((prevOffset) => {
      if (prevOffset <= 0) {
        panOffsetFloatRef.current = 0;
        return 0;
      }
      const translated = translatePanOffsetForTimeframe(prevOffset, prevSec, nextSec);
      panOffsetFloatRef.current = translated;
      return Math.round(translated);
    });
    panVelocityRef.current = 0;
  }, []);

  useEffect(() => {
    selectedAssetRef.current = selectedAsset;
    const isNewAsset = prevAssetSymbolRef.current !== selectedAsset.symbol;
    prevAssetSymbolRef.current = selectedAsset.symbol;

    if (isNewAsset) {
      isLoadingChartRef.current = true;
      setIsLoadingChart(true);
    }

    const prevSec = TIMEFRAME_SECONDS[prevTimeframeRef.current];
    const nextSec = TIMEFRAME_SECONDS[timeframe];
    prevTimeframeRef.current = timeframe;

    // Immediately sync local store with server-aligned timestamp without loading stale cached state
    const aggregated = syncAssetStoreWithServerTime(selectedAsset, nextSec);
    const store = getOrCreateMasterHistory(selectedAsset);

    // Safety: only set candles if it matches the current asset symbol
    if (selectedAssetRef.current.symbol === selectedAsset.symbol) {
      lastAcceptedTickTsRef.current = 0;
      lastUiTickUpdateMsRef.current = 0;
      setCandlesAssetSymbol(selectedAsset.symbol);
      setCandlesTimeframe(timeframe);
      setCandles(aggregated);
      setChartResyncVersion((v) => v + 1);
      setCurrentPrice(store.lastPrice);
      targetPriceRef.current = store.lastPrice;
      isLoadingChartRef.current = false;
      setIsLoadingChart(false);
    }

    // Immediately synchronize candle expiry countdown for the newly selected timeframe
    const immediateCountdown = calculateCandleCountdown(getSynchronizedNowMs(), nextSec, 0);
    setCandleCountdown(immediateCountdown);

    // Preserve relative historical scroll position when switching timeframes on same asset;
    // Reset to 0 when switching asset pairs
    setPanOffset((prevOffset) => {
      if (isNewAsset || prevOffset <= 0) {
        panOffsetFloatRef.current = 0;
        return 0;
      }
      const translated = translatePanOffsetForTimeframe(
        prevOffset,
        prevSec,
        nextSec
      );
      panOffsetFloatRef.current = translated;
      return Math.round(translated);
    });
    panVelocityRef.current = 0;
  }, [selectedAsset, timeframe]);

  useEffect(() => {
    saveSelectedTimeframe(timeframe);
  }, [timeframe]);

  useEffect(() => {
    saveChartType(chartType);
  }, [chartType]);

  // 1a-2. Unified Global Real-Time Market Stream Subscription (SSE + Snapshot Resync + Heartbeat Auto-Recovery)
  useEffect(() => {
    const activeSymNormalized = normalizeAssetSymbol(selectedAsset.symbol);
    const activeTfSeconds = TIMEFRAME_SECONDS[timeframe];

    liveMarketFeed.setActiveSymbol(selectedAsset.symbol, activeTfSeconds);
    const unsubStatus = liveMarketFeed.addStatusListener((status) => {
      setFeedStatus((prev) =>
        prev.binanceStatus === status.binanceStatus &&
        prev.forexStatus === status.forexStatus &&
        prev.activePairsCount === status.activePairsCount
          ? prev
          : status
      );
    });

    const applyIncomingTickForSelectedAsset = (price: number, tickTsMs?: number) => {
      if (isLoadingChartRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (normalizeAssetSymbol(selectedAssetRef.current.symbol) !== activeSymNormalized) return;
      if (!isValidPriceForAsset(selectedAssetRef.current, price)) return;

      const nowMs = getSynchronizedNowMs();
      const effectiveTs =
        typeof tickTsMs === 'number' && Number.isFinite(tickTsMs) && tickTsMs > 0
          ? tickTsMs
          : nowMs;
      // Monotonic guard: reject stale out-of-order ticks arriving after a reconnect/resync
      if (lastAcceptedTickTsRef.current > 0 && effectiveTs < lastAcceptedTickTsRef.current) {
        return;
      }
      lastAcceptedTickTsRef.current = Math.max(lastAcceptedTickTsRef.current, effectiveTs);

      const rawDecimals = safeFiniteNumber(selectedAssetRef.current?.pipDecimals, 5);
      const decimals = Math.max(0, Math.min(8, Math.floor(rawDecimals)));
      const roundedPrice = Number(price.toFixed(decimals));
      // Always keep authoritative ref synced on every tick (even during UI throttling)
      targetPriceRef.current = roundedPrice;

      const sec = TIMEFRAME_SECONDS[timeframe];
      const bucketMs = sec * 1000;
      const currentBucketTime = alignBucketStartMs(nowMs, sec);
      const isBucketRollover =
        lastUiTickUpdateMsRef.current > 0 &&
        Math.floor(lastUiTickUpdateMsRef.current / bucketMs) !== Math.floor(nowMs / bucketMs);

      const isMobile = typeof window !== 'undefined' && window.innerWidth < 768;
      // LightweightTradingChart subscribes directly to liveMarketFeed ticks in refs at 60fps,
      // so mobile only needs coarse React UI state updates intra-bucket (instant on candle rollover).
      const minThrottleMs = isMobile ? 1200 : 320;
      if (!isBucketRollover && nowMs - lastUiTickUpdateMsRef.current < minThrottleMs) return;
      lastUiTickUpdateMsRef.current = nowMs;

      setCurrentPrice((prev) => (prev === roundedPrice ? prev : roundedPrice));

      setCandles((prevCandles) => {
        const hasMatchingInterval =
          prevCandles.length >= 2 &&
          hasAlignedTimeframeSpacing(prevCandles, sec) &&
          prevCandles[prevCandles.length - 1].time - prevCandles[prevCandles.length - 2].time === bucketMs;
        if (hasMatchingInterval) {
          const last = prevCandles[prevCandles.length - 1];
          if (last && last.time === currentBucketTime) {
            const detActive = computeDeterministicCandleForBucket(
              selectedAssetRef.current,
              sec,
              currentBucketTime,
              true,
              roundedPrice,
              nowMs
            );
            const nextHigh = Math.max(detActive.open, detActive.high, roundedPrice);
            const nextLow = Math.min(detActive.open, detActive.low, roundedPrice);
            if (
              last.open === detActive.open &&
              last.close === roundedPrice &&
              last.high === nextHigh &&
              last.low === nextLow
            ) {
              return prevCandles;
            }
            const updatedLast = {
              ...last,
              open: detActive.open,
              close: roundedPrice,
              high: nextHigh,
              low: nextLow,
            };
            const next = prevCandles.slice();
            next[next.length - 1] = updatedLast;
            return next;
          }
        }
        return aggregateCandlesForTimeframe(selectedAssetRef.current, sec);
      });

      const nextCountdown = calculateCandleCountdown(nowMs, sec, 0);
      setCandleCountdown((prev) =>
        prev.remainingSeconds === nextCountdown.remainingSeconds ? prev : nextCountdown
      );
    };

    const unsubLiveTicks = liveMarketFeed.addTickListener((tick) => {
      if (normalizeAssetSymbol(tick.symbol) !== activeSymNormalized) return;
      const tickTs = tick.serverTime ?? tick.timestamp;
      if (
        typeof tickTs === 'number' &&
        lastAcceptedTickTsRef.current > 0 &&
        tickTs < lastAcceptedTickTsRef.current
      ) {
        return;
      }
      const matchedAsset = findAssetBySymbol(tick.symbol);
      if (matchedAsset && isValidPriceForAsset(matchedAsset, tick.price)) {
        appendLiveTick(matchedAsset, tick.price, true, tickTs);
      }
      applyIncomingTickForSelectedAsset(tick.price, tickTs);
    });

    // Subscribe to full snapshot & auto-reconnection catch-up events from the server stream
    const unsubResync = liveMarketFeed.addResyncListener((resync) => {
      if (normalizeAssetSymbol(resync.symbol) !== activeSymNormalized) return;
      const sec = TIMEFRAME_SECONDS[timeframe];
      if (resync.timeframeSeconds !== sec) return;
      if (!isValidPriceForAsset(selectedAssetRef.current, resync.price)) return;

      lastAcceptedTickTsRef.current = resync.serverTime || getSynchronizedNowMs();
      lastUiTickUpdateMsRef.current = 0;
      setCurrentPrice(resync.price);
      targetPriceRef.current = resync.price;

      const freshCandles =
        resync.candles &&
        resync.candles.length >= 250 &&
        hasAlignedTimeframeSpacing(resync.candles, sec)
          ? resync.candles
          : aggregateCandlesForTimeframe(selectedAssetRef.current, sec);

      setCandlesAssetSymbol(selectedAssetRef.current.symbol);
      setCandlesTimeframe(timeframe);
      setCandles(freshCandles);
      if (resync.forceFullReplace !== false) {
        setChartResyncVersion((v) => v + 1);
      }
      isLoadingChartRef.current = false;
      setIsLoadingChart(false);

      const nowMs = getSynchronizedNowMs();
      setCandleCountdown(calculateCandleCountdown(nowMs, sec, 0));
    });

    // Subscribe to synchronized market broadcast ticks from backend sync
    const unsubscribe = supabaseMarketSync.subscribeTicks((payload) => {
      if (normalizeAssetSymbol(payload.symbol) === activeSymNormalized) {
        applyIncomingTickForSelectedAsset(payload.price);
      }
    });

    // Subscribe to Deriv WebSocket feed if it's a Deriv asset; otherwise OTC assets use unified server stream
    const isDerivAsset =
      String(selectedAsset?.symbol || '').includes('R_') ||
      String(selectedAsset?.category || '').includes('Deriv');
    let unsubDeriv = () => {};
    if (isDerivAsset) {
      unsubDeriv = derivClient.subscribeTicks(selectedAsset.symbol, (tick) => {
        if (
          tick &&
          tick.price > 0 &&
          normalizeAssetSymbol(selectedAssetRef.current.symbol) === activeSymNormalized &&
          isValidPriceForAsset(selectedAssetRef.current, tick.price)
        ) {
          appendLiveTick(selectedAssetRef.current, tick.price, true);
          applyIncomingTickForSelectedAsset(tick.price);
        }
      });
    }

    return () => {
      unsubStatus();
      unsubLiveTicks();
      unsubResync();
      unsubscribe();
      unsubDeriv();
      derivClient.unsubscribeAll();
      liveMarketFeed.unsubscribeActiveSymbol();
    };
  }, [selectedAsset, timeframe]);

  // 1c. Initial Global Market Bootstrap ONCE on mount
  const alertsRef = useRef(alerts);
  alertsRef.current = alerts;
  const openTabsRef = useRef(openTabs);
  openTabsRef.current = openTabs;
  const initialSyncDoneRef = useRef(false);
  const timeframeRef = useRef(timeframe);
  timeframeRef.current = timeframe;

  useEffect(() => {
    let isMounted = true;
    const bootstrapGlobalMarket = async () => {
      const allAssets = await supabaseMarketSync.fetchAllOtcAssets();
      if (!isMounted) return;
      if (allAssets.length > 0) {
        registerDynamicAssets(allAssets);

        setOpenTabs((prev) =>
          prev.map((tab) => {
            const fresh = allAssets.find((a) => a.symbol === tab.symbol);
            return fresh ? { ...tab, payout: fresh.payout, basePrice: fresh.basePrice } : tab;
          })
        );
        setSelectedAsset((prev) => {
          if (!prev || !prev.symbol) {
            selectedAssetRef.current = allAssets[0];
            return allAssets[0];
          }
          const fresh = allAssets.find((a) => a.symbol === prev.symbol);
          const next = fresh ? { ...prev, payout: fresh.payout, basePrice: fresh.basePrice } : prev;
          selectedAssetRef.current = next;
          return next;
        });

        if (openTabsRef.current.length === 0) {
          const defaultSymbols = [
            'EUR/USD (OTC)',
            'GBP/JPY (OTC)',
            'BTC/USD (OTC)',
            'XAU/USD (OTC)',
            'TSLA (OTC)',
          ];
          const defaults = defaultSymbols
            .map((s) => allAssets.find((a) => a.symbol === s))
            .filter(Boolean) as AssetInfo[];
          setOpenTabs(defaults);
          if (defaults.length > 0) {
            selectedAssetRef.current = defaults[0];
            setSelectedAsset(defaults[0]);
          }
        }
      }

      supabaseMarketSync.initGlobalMarketSync((updated) => {
        if (
          selectedAssetRef.current &&
          updated.symbol &&
          normalizeAssetSymbol(updated.symbol) ===
            normalizeAssetSymbol(selectedAssetRef.current.symbol)
        ) {
          if (updated.payout !== undefined) {
            setSelectedAsset((prev) => ({ ...prev, payout: updated.payout! }));
          }
          if (
            updated.basePrice !== undefined &&
            lastAcceptedTickTsRef.current === 0 &&
            isValidPriceForAsset(selectedAssetRef.current, updated.basePrice)
          ) {
            setCurrentPrice(updated.basePrice);
            targetPriceRef.current = updated.basePrice;

            const sec = TIMEFRAME_SECONDS[timeframeRef.current];
            const liveCandlesSeries = aggregateCandlesForTimeframe(selectedAssetRef.current, sec);
            setCandles(liveCandlesSeries);
          }
        }
      });

      setIsLoadingAssets(false);
      initialSyncDoneRef.current = true;
    };

    bootstrapGlobalMarket();

    return () => {
      isMounted = false;
      supabaseMarketSync.cleanup();
    };
  }, []);

  // 1d. Real-Time Price Pulse Interval Synchronized to Server Clock (Paused when hidden, O(1) incremental candle updates)
  useEffect(() => {
    const isMobileViewport =
      typeof window !== 'undefined' && window.innerWidth < 768;
    const tickIntervalMs = isMobileViewport ? 1000 : 400;

    const interval = setInterval(() => {
      if (isLoadingChartRef.current) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const activeAsset = selectedAssetRef.current;
      if (!activeAsset || activeAsset.symbol !== selectedAsset.symbol) return;

      const nowMs = getSynchronizedNowMs();
      // Skip synthetic pulse if a real-time SSE/WebSocket tick already updated the UI moments ago
      if (nowMs - lastUiTickUpdateMsRef.current < (isMobileViewport ? 900 : 320)) {
        return;
      }

      const sec = TIMEFRAME_SECONDS[timeframe];
      const assetActiveTrades = activeTradesRef.current.filter(
        (t) => t.asset === activeAsset.symbol && t.status === 'active'
      );

      let newPrice = 0;
      try {
        newPrice = stepOrganicLiveTick(activeAsset, {
          timeframeSeconds: sec,
          activeTrades: assetActiveTrades,
          nowMs,
        });
      } catch {
        return;
      }

      if (!isValidPriceForAsset(activeAsset, newPrice)) return;

      lastUiTickUpdateMsRef.current = nowMs;
      const rawDecimals = safeFiniteNumber(activeAsset?.pipDecimals, 5);
      const decimals = Math.max(0, Math.min(8, Math.floor(rawDecimals)));
      const roundedPrice = Number(newPrice.toFixed(decimals));
      setCurrentPrice((prev) => (prev === roundedPrice ? prev : roundedPrice));
      targetPriceRef.current = roundedPrice;

      const bucketMs = sec * 1000;
      const currentBucketTime = alignBucketStartMs(nowMs, sec);

      setCandles((prevCandles) => {
        const hasMatchingInterval =
          prevCandles.length >= 2 &&
          hasAlignedTimeframeSpacing(prevCandles, sec) &&
          prevCandles[prevCandles.length - 1].time - prevCandles[prevCandles.length - 2].time === bucketMs;
        if (hasMatchingInterval) {
          const last = prevCandles[prevCandles.length - 1];
          if (last && last.time === currentBucketTime) {
            const detActive = computeDeterministicCandleForBucket(
              activeAsset,
              sec,
              currentBucketTime,
              true,
              roundedPrice,
              nowMs
            );
            const nextHigh = Math.max(detActive.open, detActive.high, roundedPrice);
            const nextLow = Math.min(detActive.open, detActive.low, roundedPrice);
            if (
              last.open === detActive.open &&
              last.close === roundedPrice &&
              last.high === nextHigh &&
              last.low === nextLow
            ) {
              return prevCandles;
            }
            const updatedLast = {
              ...last,
              open: detActive.open,
              close: roundedPrice,
              high: nextHigh,
              low: nextLow,
            };
            const next = prevCandles.slice();
            next[next.length - 1] = updatedLast;
            return next;
          }
        }
        return aggregateCandlesForTimeframe(activeAsset, sec);
      });

      const nextCountdown = calculateCandleCountdown(nowMs, sec, 0);
      setCandleCountdown((prev) =>
        prev.remainingSeconds === nextCountdown.remainingSeconds ? prev : nextCountdown
      );

      // Stagger background tab updates to every 12 ticks, ONLY for tabs with active trades
      bgTickCounterRef.current = (bgTickCounterRef.current + 1) % 12;
      if (bgTickCounterRef.current === 0 && activeTradesRef.current.length > 0) {
        openTabsRef.current.forEach((tab) => {
          if (tab.symbol !== activeAsset.symbol) {
            const tabTrades = activeTradesRef.current.filter(
              (t) => t.asset === tab.symbol && t.status === 'active'
            );
            if (tabTrades.length > 0) {
              stepOrganicLiveTick(tab, {
                timeframeSeconds: sec,
                activeTrades: tabTrades,
                nowMs,
              });
            }
          }
        });
      }

      // Check real-time price alerts
      const currentAlerts = alertsRef.current;
      let anyAlertTriggered = false;
      const updatedAlerts = currentAlerts.map((alt) => {
        if (!alt.active || alt.triggered || alt.symbol !== activeAsset.symbol) {
          return alt;
        }
        let triggered = false;
        if (alt.condition === 'ABOVE' && newPrice >= alt.targetPrice) {
          triggered = true;
        } else if (alt.condition === 'BELOW' && newPrice <= alt.targetPrice) {
          triggered = true;
        }

        if (triggered) {
          anyAlertTriggered = true;
          soundEngine.playTradeWin();
          const msg = `🔔 Alert: ${alt.symbol} reached ${safeFormatFixed(alt.targetPrice, activeAsset?.pipDecimals ?? 5, '0')} (${alt.condition})`;
          setActiveAlertToast(msg);
          setTimeout(() => setActiveAlertToast(null), 5000);

          if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
            try {
              new Notification('BFT Prop Alert', { body: msg });
            } catch {
              // Ignore error
            }
          }
          return { ...alt, triggered: true };
        }
        return alt;
      });

      if (anyAlertTriggered) {
        setAlerts(updatedAlerts);
      }

      const nextSeed = Math.floor(Date.now() / 3000);
      setPayoutSeed((prev) => (prev === nextSeed ? prev : nextSeed));
    }, tickIntervalMs);

    return () => {
      clearInterval(interval);
    };
  }, [selectedAsset, timeframe]);

  // 3. Trade resolution timer with stable refs (hoisted above to prevent TDZ) & Inline On-Chart Coordinate Outcome Badge
  useEffect(() => {
    const timer = setInterval(() => {
      const now = getSynchronizedNowMs();
      const currentPriceVal = currentPriceRef.current;
      const tradesList = activeTradesRef.current;
      let runningAccount = accountRef.current;
      if (!runningAccount) return;

      tradesList.forEach((trade) => {
        if (isTradeAlreadySettled(trade.id)) return;

        const livePriceFromFeed = liveMarketFeed.getLatestPrice(trade.asset);
        const tradeMarket = getAssetMarketState(trade.asset);
        const tradeAssetMeta = findAssetBySymbol(trade.asset);
        const freshestTargetPrice =
          Number.isFinite(targetPriceRef.current) && targetPriceRef.current > 0
            ? targetPriceRef.current
            : currentPriceVal;
        const finalPrice =
          trade.asset === selectedAsset.symbol
            ? (livePriceFromFeed ?? freshestTargetPrice)
            : (livePriceFromFeed ?? tradeMarket?.lastPrice ?? trade.strikePrice);

        const lockedSettlement = evaluateLockedTradeSettlement(
          trade,
          finalPrice,
          runningAccount.currentBalance,
          now,
          tradeAssetMeta?.pipDecimals
        );

        if (lockedSettlement.shouldSettleNow) {
          const settlement = computeAuthoritativeSettledBalance({
            tradeId: trade.id,
            currentAccountBalance: runningAccount.currentBalance,
            stake: trade.investment,
            payoutPercentage: trade.payoutPercentage,
            direction: trade.direction,
            strikePrice: trade.strikePrice,
            closePrice: finalPrice,
            pipDecimals: tradeAssetMeta?.pipDecimals,
          });

          const isPersonalLive = isPersonalLiveAccount(runningAccount);
          const curBonusInfo = extractProfileBonusState(userProfile, runningAccount);
          const bonusSettlement = isPersonalLive
            ? calculateTradeSettlementWithBonusAndTurnover({
                status: settlement.status,
                stake: trade.investment,
                payoutPercentage: trade.payoutPercentage,
                postPlacementSelfBalance: runningAccount.currentBalance,
                postPlacementBonusBalance: runningAccount.bonusBalance ?? curBonusInfo.bonus_balance,
                stakeFromSelf: trade.stakeFromSelf,
                stakeFromBonus: trade.stakeFromBonus,
                currentTurnover: runningAccount.currentTurnover ?? curBonusInfo.current_turnover,
                totalTurnoverRequired:
                  runningAccount.totalTurnoverRequired ?? curBonusInfo.total_turnover_required,
              })
            : null;

          const newBalance = bonusSettlement ? bonusSettlement.finalSelfBalance : settlement.finalBalance;
          const balanceColumn = resolveAccountBalanceColumn(runningAccount);
          recordAtomicTradeSettlement({
            tradeId: trade.id,
            accountId: runningAccount.id,
            column: balanceColumn,
            finalBalance: newBalance,
            nowMs: now,
          });

          if (settlement.status === 'won') {
            soundEngine.playTradeWin();
          } else if (settlement.status === 'lost') {
            soundEngine.playTradeLoss();
          } else {
            soundEngine.playUiClick();
          }

          // Trigger inline floating badge anchored directly at trade entry/expiration coordinate on the chart
          // only if the expired trade belongs to the currently viewed market
          if (trade.asset === selectedAsset.symbol) {
            setTradeResultOverlay({
              id: trade.id,
              isWin: settlement.status === 'won',
              isTie: settlement.status === 'tie',
              profitAmount: settlement.pnl,
              investment: trade.investment,
              asset: trade.asset,
              direction: trade.direction,
              strikePrice: trade.strikePrice,
              closePrice: settlement.closePrice,
              rawClosePrice: settlement.rawClosePrice,
              settlementAdjustmentReason: settlement.settlementAdjustmentReason,
              payoutPercentage: trade.payoutPercentage,
              startTime: trade.startTime,
              endTime: trade.endTime,
            });
            setTimeout(() => {
              setTradeResultOverlay((prev) => (prev?.id === trade.id ? null : prev));
            }, 4200);
          }

          const updatedTrade: BinaryTrade = {
            ...trade,
            status: settlement.status,
            closePrice: settlement.closePrice,
            settlementPrice: settlement.closePrice,
            currentPrice: settlement.closePrice,
            rawClosePrice: settlement.rawClosePrice,
            settlementAdjustmentReason: settlement.settlementAdjustmentReason,
            pnl: settlement.pnl,
            creditedAmount: settlement.creditedAmount,
            payoutAmount: settlement.creditedAmount,
          };
          onUpdateTrade(updatedTrade);

          const allTradesList = [...trades.filter((t) => t.id !== trade.id), updatedTrade];
          const newWinRate = computeAccountWinRate(allTradesList);

          const updatedAccount: TradingAccount = {
            ...runningAccount,
            currentBalance: newBalance,
            tradesCount: runningAccount.tradesCount + 1,
            winRate: newWinRate,
            equity: newBalance,
            ...(bonusSettlement
              ? {
                  bonusBalance: bonusSettlement.finalBonusBalance,
                  bonus_balance: bonusSettlement.finalBonusBalance,
                  currentTurnover: bonusSettlement.newCurrentTurnover,
                  current_turnover: bonusSettlement.newCurrentTurnover,
                  totalTurnoverRequired: bonusSettlement.newTotalTurnoverRequired,
                  total_turnover_required: bonusSettlement.newTotalTurnoverRequired,
                }
              : {}),
          };

          runningAccount = updatedAccount;
          accountRef.current = updatedAccount;

          onUpdateAccount(updatedAccount, { skipServerPersist: true });
          if (!account) {
            setDemoPracticeAccount(updatedAccount);
          }

          if (bonusSettlement && userProfile && onUpdateProfile) {
            onUpdateProfile({
              ...userProfile,
              selfBalance: newBalance,
              self_capital_balance: newBalance,
              bonusBalance: bonusSettlement.finalBonusBalance,
              bonus_balance: bonusSettlement.finalBonusBalance,
              currentTurnover: bonusSettlement.newCurrentTurnover,
              current_turnover: bonusSettlement.newCurrentTurnover,
              totalTurnoverRequired: bonusSettlement.newTotalTurnoverRequired,
              total_turnover_required: bonusSettlement.newTotalTurnoverRequired,
            });
          }

          if (balanceColumn && (userProfile?.id || userProfile?.email)) {
            commitProfileBalanceToSupabase({
              userId: userProfile.id,
              userEmail: userProfile.email,
              column: balanceColumn,
              newBalance,
            }).catch(() => {});

            if (bonusSettlement) {
              syncProfileBonusColumnsToSupabase({
                userId: userProfile.id,
                userEmail: userProfile.email,
                self_balance: newBalance,
                bonus_balance: bonusSettlement.finalBonusBalance,
                current_turnover: bonusSettlement.newCurrentTurnover,
                total_turnover_required: bonusSettlement.newTotalTurnoverRequired,
              }).catch(() => {});
            }
          }

          // Permanently persist current_balance and equity in Supabase trading_accounts on every closed trade
          if (!isDemoAccount(updatedAccount) && !isPersonalLiveAccount(updatedAccount)) {
            updateSupabaseTradingAccountState({
              accountId: updatedAccount.id,
              supabaseAccountId: updatedAccount.supabaseAccountId,
              userId: userProfile?.id || updatedAccount.ownerId,
              userEmail: userProfile?.email || updatedAccount.ownerEmail,
              accountType: updatedAccount.accountType || updatedAccount.tier,
              startingBalance: updatedAccount.initialBalance || updatedAccount.size,
              currentBalance: newBalance,
              equity: newBalance,
              startingDayEquity: updatedAccount.startingDayEquity,
              status: updatedAccount.status,
              phase: updatedAccount.phase,
              tradesCount: updatedAccount.tradesCount,
              winRate: updatedAccount.winRate,
            }).catch(() => {});

            // Update funded_accounts analytics, profitable day check (>= 1%), auto-pass & auto-breach check
            syncFundedWalletOnTradeClose({
              account: updatedAccount,
              tradePnl: settlement.pnl,
              userId: userProfile?.id || updatedAccount.ownerId,
              nowMs: now,
            })
              .then((walletSync) => {
                if (!walletSync.wallet) return;
                let latestAcc = updatedAccount;
                if (
                  walletSync.incrementedProfitableDay ||
                  walletSync.wallet.completed_profitable_days !== updatedAccount.tradingDaysCompleted
                ) {
                  latestAcc = {
                    ...updatedAccount,
                    currentBalance: accountRef.current?.currentBalance ?? updatedAccount.currentBalance,
                    equity: accountRef.current?.equity ?? updatedAccount.equity,
                    tradingDaysCompleted: walletSync.wallet.completed_profitable_days,
                  };
                  runningAccount = latestAcc;
                  accountRef.current = latestAcc;
                  onUpdateAccount(latestAcc, { skipServerPersist: true });
                }
                if (walletSync.triggeredBreach === 'HARD_BREACH') {
                  const breachedAcc: TradingAccount = {
                    ...latestAcc,
                    status: 'hard_breached',
                    breachType: 'hard',
                    breachReason:
                      walletSync.wallet.breach_reason ||
                      '12% Max Loss Limit Exceeded.',
                    breachedAt: now,
                  };
                  runningAccount = breachedAcc;
                  accountRef.current = breachedAcc;
                  onUpdateAccount(breachedAcc);
                  updateSupabaseTradingAccountState({
                    accountId: breachedAcc.id,
                    supabaseAccountId: breachedAcc.supabaseAccountId,
                    userId: userProfile?.id || breachedAcc.ownerId,
                    userEmail: userProfile?.email || breachedAcc.ownerEmail,
                    status: 'hard_breached',
                  }).catch(() => {});
                  updateFundedAccountInSupabase({
                    accountId: breachedAcc.id,
                    supabaseAccountId: breachedAcc.supabaseAccountId,
                    fundedAccountId: breachedAcc.fundedAccountId,
                    currentBalance: breachedAcc.currentBalance,
                    status: 'Breached',
                  }).catch(() => {});
                  setIsBreachModalOpen(true);
                } else if (
                  walletSync.becamePassed &&
                  !isLiveFundedAccount(latestAcc) &&
                  !autoPassTriggeredIdsRef.current.has(latestAcc.id)
                ) {
                  autoPassTriggeredIdsRef.current.add(latestAcc.id);
                  setTimeout(() => {
                    onPassChallengePhase?.(latestAcc);
                  }, 700);
                }
              })
              .catch(() => {});
          }

          // Legacy compatibility check if a pre-existing challenge account meets an explicit target
          if (
            account &&
            settlement.status === 'won' &&
            !isLiveFundedAccount(updatedAccount) &&
            !autoPassTriggeredIdsRef.current.has(updatedAccount.id)
          ) {
            const targetStatus = getChallengeProfitTarget(
              updatedAccount,
              updatedAccount.tradingDaysCompleted
            );
            if (targetStatus.isTargetMet) {
              autoPassTriggeredIdsRef.current.add(updatedAccount.id);
              setTimeout(() => {
                onPassChallengePhase?.(updatedAccount);
              }, 900);
            }
          }
        }
      });
    }, 250);

    return () => clearInterval(timer);
  }, [account, onUpdateTrade, onUpdateAccount, onPassChallengePhase, trades, selectedAsset.symbol, userProfile?.id, userProfile?.email]);

  // Dynamic backward historical candle loading when scrolling into the past
  const handleLoadMoreHistory = React.useCallback(() => {
    const activeSym = selectedAssetRef.current;
    if (!activeSym) return;
    const sec = TIMEFRAME_SECONDS[timeframe];
    const expanded = prependHistoricalCandles(activeSym, sec, 1000);
    setCandles(expanded);
  }, [timeframe]);

  // Asset Tab Switching with Persistent Cross-View Synchronization
  const handleSelectTabAsset = (asset: AssetInfo) => {
    if (asset.symbol === selectedAsset.symbol) return;
    soundEngine.playUiClick();
    // Strictly unsubscribe previous asset WebSocket and polling feeds before switching
    derivClient.unsubscribeAll();
    liveMarketFeed.unsubscribeActiveSymbol();
    selectedAssetRef.current = asset;
    isLoadingChartRef.current = true;
    setIsLoadingChart(true);
    setCandles([]);
    setCandlesAssetSymbol(asset.symbol);
    setHoveredCandle(null);
    setSelectedAsset(asset);
    saveSelectedAssetSymbol(asset.symbol);
    broadcastSyncEvent('ASSET_SELECTED', asset.symbol);
    if (!openTabs.find((t) => t.symbol === asset.symbol)) {
      const updatedTabs = [...openTabs, asset];
      setOpenTabs(updatedTabs);
      saveOpenAssetTabSymbols(updatedTabs.map((t) => t.symbol));
      broadcastSyncEvent('TABS_UPDATED', updatedTabs.map((t) => t.symbol));
    }
  };

  const handleCloseTab = (e: React.MouseEvent, symbol: string) => {
    e.stopPropagation();
    soundEngine.playUiClick();
    const remaining = openTabs.filter((t) => t.symbol !== symbol);
    if (remaining.length === 0) return;
    setOpenTabs(remaining);
    saveOpenAssetTabSymbols(remaining.map((t) => t.symbol));
    broadcastSyncEvent('TABS_UPDATED', remaining.map((t) => t.symbol));
    if (selectedAsset.symbol === symbol) {
      derivClient.unsubscribeAll();
      liveMarketFeed.unsubscribeActiveSymbol();
      selectedAssetRef.current = remaining[0];
      isLoadingChartRef.current = true;
      setIsLoadingChart(true);
      setCandles([]);
      setCandlesAssetSymbol(remaining[0].symbol);
      setHoveredCandle(null);
      setSelectedAsset(remaining[0]);
      saveSelectedAssetSymbol(remaining[0].symbol);
      broadcastSyncEvent('ASSET_SELECTED', remaining[0].symbol);
    }
  };

  // Trade Execution with Prop Firm Guardrails
  const executeTradeAction = (
    direction: BinaryOptionDirection,
    targetAsset?: AssetInfo,
    targetDuration?: number,
    customInvestment?: number
  ) => {
    if (hasNoAccount) {
      soundEngine.playErrorAlert();
      setTradeError('Trading Terminal Locked: Please purchase a Direct Live Funded plan to unlock live trading.');
      return;
    }
    const activeAcc = effectiveAccount;
    const localWalletForAcc =
      !isPersonalLiveAccount(activeAcc) && !isDemoAccount(activeAcc)
        ? findWalletForAccount(readLocalFundedWallets(), activeAcc)
        : null;
    const walletLockState = resolveFundedWalletBreachState(localWalletForAcc, activeAcc, Date.now());
    if (
      !isSingleAccountEligible(activeAcc, localWalletForAcc ? [localWalletForAcc] : localTerminalWallets) ||
      isAccountHardBreached(activeAcc) ||
      isAccountSoftBreached(activeAcc) ||
      isBreachedOrTerminatedAccount(activeAcc, localWalletForAcc ? [localWalletForAcc] : undefined) ||
      walletLockState.isLaunchBlocked
    ) {
      soundEngine.playTradeLoss();
      setTradeError(
        walletLockState.isSoftBreach || isAccountSoftBreached(activeAcc)
          ? `Soft Breach Cooldown Active (Resumes in ${walletLockState.countdownFormatted}): ${walletLockState.breachReason || 'Account temporarily locked.'}`
          : `Account Breached — Trading Disabled: ${walletLockState.breachReason || resolveBreachReasonText(activeAcc, false)}`
      );
      setIsBreachModalOpen(true);
      requestAccountStateSync('trade_blocked_breached_client');
      return;
    }

    const assetToTrade = targetAsset || selectedAsset;
    const syncedExecutionNowMs = getSynchronizedNowMs();
    const expiryTiming = resolveTradeExpiryTiming({
      expiryMode,
      syncedNowMs: syncedExecutionNowMs,
      timerDurationSeconds: duration,
      selectedClockExpiryMs: clockExpiryMs,
      explicitTargetDurationSeconds: targetDuration,
      minClockBufferSeconds: MIN_CLOCK_EXPIRY_BUFFER_SECONDS,
    });
    const durationToUse = expiryTiming.durationSeconds;
    const stakeToUse = customInvestment || effectiveInvestment;

    setTradeError(null);
    setTradeSuccess(null);

    const isUnrestrictedPersonalOrDemo =
      isPersonalLiveAccount(activeAcc) || isDemoAccount(activeAcc);

    if (stakeToUse > MAX_SINGLE_TRADE_INVESTMENT_USD) {
      soundEngine.playTradeLoss();
      setTradeError(
        `Per-Trade Risk Limit Exceeded: Maximum investment is $${MAX_SINGLE_TRADE_INVESTMENT_USD.toLocaleString()} per single trade across both Self-Capital and Funded accounts.`
      );
      return;
    }

    const triggerImmediateHardBreach = (
      reasonText: string,
      ruleName = 'Funded Rule Violation',
      baseAcc: TradingAccount = activeAcc
    ) => {
      const breachTs = Date.now();
      const prevLogs = Array.isArray(baseAcc.violationLogs) ? baseAcc.violationLogs : [];
      const hardLockedAcc: TradingAccount = {
        ...baseAcc,
        status: 'hard_breached',
        breachType: 'hard',
        breachReason: reasonText,
        breachedAt: breachTs,
        violationLogs: [
          ...prevLogs,
          {
            id: `VIO-${breachTs}`,
            timestamp: breachTs,
            ruleName,
            message: reasonText,
            severity: 'critical',
          },
        ],
      };
      accountRef.current = hardLockedAcc;
      onUpdateAccount(hardLockedAcc);
      updateSupabaseTradingAccountState({
        accountId: hardLockedAcc.id,
        supabaseAccountId: hardLockedAcc.supabaseAccountId,
        userId: userProfile?.id || hardLockedAcc.ownerId,
        userEmail: userProfile?.email || hardLockedAcc.ownerEmail,
        accountType: hardLockedAcc.accountType || hardLockedAcc.tier,
        startingBalance: hardLockedAcc.initialBalance || hardLockedAcc.size,
        currentBalance: hardLockedAcc.currentBalance,
        equity: hardLockedAcc.equity,
        startingDayEquity: hardLockedAcc.startingDayEquity,
        status: 'hard_breached',
        phase: hardLockedAcc.phase,
        tradesCount: hardLockedAcc.tradesCount,
        winRate: hardLockedAcc.winRate,
      }).catch(() => {});
      syncFundedWalletBreachState({
        account: hardLockedAcc,
        status: 'HARD_BREACH',
        breachReason: reasonText,
        userId: userProfile?.id || hardLockedAcc.ownerId,
        nowMs: breachTs,
      }).catch(() => {});
      updateFundedAccountInSupabase({
        accountId: hardLockedAcc.id,
        supabaseAccountId: hardLockedAcc.supabaseAccountId,
        fundedAccountId: hardLockedAcc.fundedAccountId,
        currentBalance: hardLockedAcc.currentBalance,
        status: 'Breached',
      }).catch(() => {});
      setTerminalBreachNotice({
        accountId: hardLockedAcc.id,
        accountLabel: resolveBreachAccountLabel(hardLockedAcc),
        isSoft: false,
        reason: reasonText,
      });
      setTradeError(reasonText);
      setIsBreachModalOpen(true);
    };

    // Detect prohibited funded rules (Sub-30s, Hedging, Martingale) WITHOUT blocking submission:
    // the trade executes normally, and the account is immediately hard-breached upon detection.
    let deferredHardBreach: { ruleName: string; reason: string } | null = null;

    // Strict Funded & Challenge Trading Rules
    if (!isUnrestrictedPersonalOrDemo) {
      const accountTradeHistory = trades.filter(
        (t) => !t.accountId || t.accountId === activeAcc.id
      );

      if (durationToUse < 30) {
        deferredHardBreach = {
          ruleName: 'Sub-30s Trade Violation',
          reason: `HARD BREACH — Sub-30s Trade Violation: Trade duration of ${durationToUse}s is prohibited on funded accounts (minimum 30s).`,
        };
      } else {
        const hedgeCheck = isHedgingViolation(direction, assetToTrade.symbol, activeTrades);
        if (hedgeCheck.detected) {
          deferredHardBreach = {
            ruleName: 'Hedging Violation',
            reason: `HARD BREACH — ${hedgeCheck.reason || `Hedging violation detected on ${assetToTrade.symbol}.`}`,
          };
        } else {
          const martingaleCheck = isMartingalePattern(stakeToUse, accountTradeHistory);
          if (martingaleCheck.detected) {
            deferredHardBreach = {
              ruleName: 'Martingale Violation',
              reason: `HARD BREACH — ${martingaleCheck.reason || 'Martingale stake-doubling violation detected after a loss.'}`,
            };
          } else {
            const strictRiskResult = evaluateFundedTradeRiskRules({
              account: activeAcc,
              stake: stakeToUse,
              assetSymbol: assetToTrade.symbol,
              direction,
              activeTrades,
              allTrades: accountTradeHistory,
              stakesAlreadyDeducted: true,
            });

            if (strictRiskResult.violated) {
              soundEngine.playTradeLoss();
              const reasonText =
                strictRiskResult.reason ||
                'Strict Funded Trading Rule Violation: Immediate HARD BREACH triggered.';
              if (strictRiskResult.triggerHardBreach) {
                triggerImmediateHardBreach(reasonText, 'Funded Risk Violation');
              } else {
                setTradeError(reasonText);
              }
              return;
            }
          }
        }
      }

      if (isDuringRestrictedNewsWindow(Date.now()).restricted) {
        soundEngine.playTradeLoss();
        const reasonText =
          'Economic News Window: Trading within 2 minutes of High-Impact Macro Releases is restricted.';
        const untilIso = new Date(Date.now() + DEFAULT_SOFT_BREACH_COOLDOWN_MS).toISOString();
        const softLockedAcc: TradingAccount = {
          ...activeAcc,
          status: 'soft_breached',
          breachType: 'soft',
          breachReason: reasonText,
          softBreachResetTime: Date.parse(untilIso),
        };
        onUpdateAccount(softLockedAcc);
        syncFundedWalletBreachState({
          account: softLockedAcc,
          status: 'SOFT_BREACH',
          breachReason: reasonText,
          softBreachUntilIso: untilIso,
          userId: userProfile?.id || activeAcc.ownerId,
        }).catch(() => {});
        setTradeError(reasonText);
        return;
      }
    }

    // Zero-Tolerance Balance & Drawdown Guard
    const zeroToleranceCheck = validateZeroToleranceTradeExecution({
      account: activeAcc,
      stake: stakeToUse,
      liveEquity,
    });

    if (!zeroToleranceCheck.allowed) {
      soundEngine.playTradeLoss();
      setTradeError(
        zeroToleranceCheck.reason ||
          'Trade blocked by Zero-Tolerance Prop Risk Guard.'
      );
      if (
        zeroToleranceCheck.code === 'ACCOUNT_HARD_BREACHED' ||
        zeroToleranceCheck.code === 'ACCOUNT_SOFT_BREACHED'
      ) {
        setIsBreachModalOpen(true);
      }
      return;
    }

    // Atomic balance deduction on trade placement (local state + Supabase profiles table)
    soundEngine.playTradePlacement(direction);
    const startTimeMs = expiryTiming.startTimeMs;
    const endTimeMs = expiryTiming.endTimeMs;
    if (expiryMode === 'time' && !targetDuration) {
      setClockBoundaryNowMs(startTimeMs);
      if (endTimeMs !== clockExpiryMs) {
        setClockExpiryMs(endTimeMs);
      }
    }
    const tradeId = generateUniqueTradeId(startTimeMs);
    const currentAuthoritativeBal = accountRef.current?.currentBalance ?? activeAcc.currentBalance;
    const balanceColumn = resolveAccountBalanceColumn(activeAcc);
    const isPersonalLive = isPersonalLiveAccount(activeAcc);
    const currentBonusState = extractProfileBonusState(userProfile, accountRef.current || activeAcc);

    const bonusPlacement = isPersonalLive
      ? calculateTradePlacementWithBonusPriority({
          stake: stakeToUse,
          selfBalance: currentAuthoritativeBal,
          bonusBalance: currentBonusState.bonus_balance,
        })
      : null;

    const stakeDeductedFromMainBalance = bonusPlacement ? bonusPlacement.stakeFromSelf : stakeToUse;

    const { deductedBalance: newBalance } = recordAtomicTradePlacement({
      tradeId,
      accountId: activeAcc.id,
      column: balanceColumn,
      stake: stakeDeductedFromMainBalance,
      preTradeBalance: currentAuthoritativeBal,
      durationSeconds: durationToUse,
      endTime: endTimeMs,
      nowMs: startTimeMs,
    });

    const deductedAcc: TradingAccount = {
      ...activeAcc,
      currentBalance: newBalance,
      equity: newBalance,
      ...(bonusPlacement
        ? {
            bonusBalance: bonusPlacement.newBonusBalance,
            bonus_balance: bonusPlacement.newBonusBalance,
          }
        : {}),
    };
    accountRef.current = deductedAcc;

    onUpdateAccount(deductedAcc, { skipServerPersist: true });
    if (!account) {
      setDemoPracticeAccount(deductedAcc);
    }

    if (bonusPlacement && userProfile && onUpdateProfile) {
      onUpdateProfile({
        ...userProfile,
        selfBalance: newBalance,
        self_capital_balance: newBalance,
        bonusBalance: bonusPlacement.newBonusBalance,
        bonus_balance: bonusPlacement.newBonusBalance,
      });
    }

    if (balanceColumn && (userProfile?.id || userProfile?.email)) {
      commitProfileBalanceToSupabase({
        userId: userProfile.id,
        userEmail: userProfile.email,
        column: balanceColumn,
        newBalance,
      }).catch(() => {});

      if (bonusPlacement && bonusPlacement.stakeFromBonus > 0) {
        syncProfileBonusColumnsToSupabase({
          userId: userProfile.id,
          userEmail: userProfile.email,
          self_balance: newBalance,
          bonus_balance: bonusPlacement.newBonusBalance,
        }).catch(() => {});
      }
    }

    // Accurately determine trade strike price from synchronized live feed / refs (never stale mobile closures)
    const tradeMarket = getAssetMarketState(assetToTrade.symbol);
    const liveFeedPrice = liveMarketFeed.getLatestPrice(assetToTrade.symbol);
    const isSelectedSym =
      normalizeAssetSymbol(assetToTrade.symbol) ===
      normalizeAssetSymbol(selectedAssetRef.current.symbol);
    const latestDisplayedClose =
      isSelectedSym && candlesRef.current.length > 0
        ? candlesRef.current[candlesRef.current.length - 1]?.close
        : null;
    const assetLivePrice = resolveTradeExecutionPrice({
      asset: assetToTrade,
      isSelectedAsset: isSelectedSym,
      liveFeedPrice,
      targetRefPrice: targetPriceRef.current,
      marketStatePrice: tradeMarket?.lastPrice ?? null,
      latestCandleClose: latestDisplayedClose,
      reactCurrentPrice: currentPrice,
    });

    // Immediately sync the live chart price & active candle close to the exact execution price
    // so mobile and desktop render the entry price line & marker dead-on the current live price
    if (isSelectedSym) {
      targetPriceRef.current = assetLivePrice;
      setCurrentPrice((prev) => (prev === assetLivePrice ? prev : assetLivePrice));
      setCandles((prevCandles) => {
        if (prevCandles.length === 0) return prevCandles;
        const last = prevCandles[prevCandles.length - 1];
        if (!last || last.close === assetLivePrice) return prevCandles;
        const next = prevCandles.slice();
        next[next.length - 1] = {
          ...last,
          close: assetLivePrice,
          high: Math.max(last.high, assetLivePrice),
          low: Math.min(last.low, assetLivePrice),
        };
        return next;
      });
    }

    const newTrade: BinaryTrade & { supabaseAccountId?: string } = {
      id: tradeId,
      accountId: activeAcc.id,
      supabaseAccountId: activeAcc.supabaseAccountId,
      asset: assetToTrade.symbol,
      direction,
      strikePrice: assetLivePrice,
      currentPrice: assetLivePrice,
      investment: stakeToUse,
      stakeFromSelf: bonusPlacement ? bonusPlacement.stakeFromSelf : stakeToUse,
      stakeFromBonus: bonusPlacement ? bonusPlacement.stakeFromBonus : 0,
      payoutPercentage: assetToTrade.payout,
      potentialPayout: Number((stakeToUse + (stakeToUse * assetToTrade.payout) / 100).toFixed(2)),
      startTime: startTimeMs,
      durationSeconds: durationToUse,
      endTime: endTimeMs,
      expiresAt: endTimeMs,
      expiryMode: expiryTiming.usedClockSlot ? 'clock' : 'timer',
      status: 'active',
      accountTier: activeAcc.tier,
    };

    onAddTrade(newTrade);

    if (deferredHardBreach) {
      soundEngine.playTradeLoss();
      triggerImmediateHardBreach(
        deferredHardBreach.reason,
        deferredHardBreach.ruleName,
        deductedAcc
      );
      return;
    }

    setTradeSuccess(`Trade opened with price: ${assetLivePrice.toFixed(assetToTrade.pipDecimals)} ${assetToTrade.symbol}`);
    setTimeout(() => setTradeSuccess(null), 4000);
  };

  // Quotex "Double up (x2)" Feature: Replicate an open trade
  const handleDoubleUp = (trade: BinaryTrade) => {
    soundEngine.playUiClick();
    const targetAssetObj = openTabs.find((a) => a.symbol === trade.asset) || selectedAsset;
    executeTradeAction(trade.direction, targetAssetObj, trade.durationSeconds, trade.investment);
  };

  const handleSelectDuration = (nextSeconds: number) => {
    const clamped = clampCustomTradeDuration(nextSeconds);
    setTradeError(null);
    setDuration(clamped);
  };

  const handleChangeInvestmentAmount = (nextVal: number) => {
    const sanitized = Math.max(1, Number.isFinite(nextVal) ? nextVal : 1);
    setInvestment(sanitized);
    const computedUsd =
      investmentMode === 'percent'
        ? Math.max(1, Number(((effectiveAccount.currentBalance * sanitized) / 100).toFixed(2)))
        : sanitized;
    if (computedUsd > MAX_SINGLE_TRADE_INVESTMENT_USD) {
      setTradeError(
        `Per-Trade Risk Limit Exceeded: Maximum investment is $${MAX_SINGLE_TRADE_INVESTMENT_USD.toLocaleString()} per single trade across both Self-Capital and Funded accounts.`
      );
    } else if (tradeError && tradeError.includes('Per-Trade Risk Limit')) {
      setTradeError(null);
    }
  };

  const handleTriggerTrade = (direction: BinaryOptionDirection) => {
    if (isAccountCurrentlyBreached) {
      soundEngine.playTradeLoss();
      setTradeError(
        isSoftBreached
          ? resolvedTerminalBreachReason || 'Daily Pause active. Trading temporarily disabled.'
          : resolvedTerminalBreachReason || 'Account breached — trading disabled.'
      );
      requestAccountStateSync('trade_trigger_blocked_breached');
      return;
    }
    if (effectiveInvestment > MAX_SINGLE_TRADE_INVESTMENT_USD) {
      soundEngine.playTradeLoss();
      setTradeError(
        `Per-Trade Risk Limit Exceeded: Maximum investment is $${MAX_SINGLE_TRADE_INVESTMENT_USD.toLocaleString()} per single trade across both Self-Capital and Funded accounts.`
      );
      return;
    }
    if (oneClickTrading) {
      executeTradeAction(direction);
    } else {
      soundEngine.playUiClick();
      setPendingTradeDirection(direction);
    }
  };

  // Stable ref-backed handler so memoized QuotexMobileDock always invokes the latest trade execution closure
  const handleTriggerTradeRef = useRef(handleTriggerTrade);
  handleTriggerTradeRef.current = handleTriggerTrade;
  const handleMobileTriggerTrade = useCallback((direction: BinaryOptionDirection) => {
    handleTriggerTradeRef.current(direction);
  }, []);

  // Step duration (Timer Mode) or fixed wall-clock expiry slots (Clock Mode)
  const handleStepDuration = (dir: 'up' | 'down') => {
    soundEngine.playUiClick();
    if (expiryMode === 'time') {
      const nowMs = getSynchronizedNowMs();
      setClockBoundaryNowMs(nowMs);
      setClockExpiryMs((prev) =>
        stepClockExpirySlot(prev, dir, nowMs, MIN_CLOCK_EXPIRY_BUFFER_SECONDS)
      );
      return;
    }
    if (dir === 'up') {
      const nextPreset = EXPIRY_PRESETS.find((p) => p > duration);
      const target = nextPreset ?? EXPIRY_PRESETS[EXPIRY_PRESETS.length - 1];
      handleSelectDuration(target);
    } else {
      const lowerPresets = EXPIRY_PRESETS.filter((p) => p < duration);
      const target =
        lowerPresets.length > 0 ? lowerPresets[lowerPresets.length - 1] : EXPIRY_PRESETS[0];
      handleSelectDuration(target);
    }
  };

  // Stable ref-backed mobile dock callbacks so memoized QuotexMobileDock always invokes the latest closure
  const handleStepDurationRef = useRef(handleStepDuration);
  handleStepDurationRef.current = handleStepDuration;
  const handleMobileStepDuration = useCallback((dir: 'up' | 'down') => {
    handleStepDurationRef.current(dir);
  }, []);

  const handleToggleExpiryModeRef = useRef(handleToggleExpiryMode);
  handleToggleExpiryModeRef.current = handleToggleExpiryMode;
  const handleMobileToggleExpiryMode = useCallback(() => {
    handleToggleExpiryModeRef.current();
  }, []);

  const handleSelectClockIntervalRef = useRef(handleSelectClockInterval);
  handleSelectClockIntervalRef.current = handleSelectClockInterval;
  const handleMobileSelectClockInterval = useCallback((intervalSeconds: number) => {
    handleSelectClockIntervalRef.current(intervalSeconds);
  }, []);

  // 4. Global Keyboard Shortcuts ('B' for Buy/Higher, 'S' for Sell/Lower, '1-5' for Timeframe)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }

      const key = e.key.toUpperCase();
      if (key === 'B') {
        e.preventDefault();
        handleTriggerTrade('CALL');
      } else if (key === 'S') {
        e.preventDefault();
        handleTriggerTrade('PUT');
      } else if (e.key === '1') {
        e.preventDefault();
        soundEngine.playUiClick();
        handleSelectTimeframe('5s');
      } else if (e.key === '2') {
        e.preventDefault();
        soundEngine.playUiClick();
        handleSelectTimeframe('15s');
      } else if (e.key === '3') {
        e.preventDefault();
        soundEngine.playUiClick();
        handleSelectTimeframe('30s');
      } else if (e.key === '4') {
        e.preventDefault();
        soundEngine.playUiClick();
        handleSelectTimeframe('1m');
      } else if (e.key === '5') {
        e.preventDefault();
        soundEngine.playUiClick();
        handleSelectTimeframe('5m');
      } else if (e.key === '6') {
        e.preventDefault();
        soundEngine.playUiClick();
        handleSelectTimeframe('15m');
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [oneClickTrading, duration, investment, selectedAsset, account, activeTrades, trades, handleSelectTimeframe]);

  // Helper to arm any technical analysis drawing tool from the side drawer or toolbar
  const handleSelectDrawingTool = (tool: DrawingToolId) => {
    soundEngine.playUiClick();
    if (tool === 'none') {
      setActiveDrawingTool('none');
      setCurrentDrawing(null);
      return;
    }
    setLastUsedDrawingTool(tool);
    setCurrentDrawing(null);
    setSelectedDrawingId(null);
    // Always arm the tool immediately for a fresh drawing action on the canvas
    setActiveDrawingTool(tool);
    if (typeof window !== 'undefined' && window.innerWidth < 640) {
      setIsDrawingDrawerOpen(false);
    }
  };

  const handleAddNewDrawing = (newDrawing: ChartDrawingObject) => {
    soundEngine.playUiClick();
    setDrawings((prev) => [...prev, newDrawing]);
    setSelectedDrawingId(newDrawing.id);
  };

  const handleUpdateDrawing = (updatedDrawing: ChartDrawingObject) => {
    setDrawings((prev) => prev.map((d) => (d.id === updatedDrawing.id ? updatedDrawing : d)));
  };

  const selectedDrawing = React.useMemo(
    () => drawings.find((d) => d.id === selectedDrawingId) || null,
    [drawings, selectedDrawingId]
  );

  // 5. Interactive Mouse Handlers for Panning & Technical Drawing Suite
  const getCanvasCoords = (e: React.MouseEvent) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: e.clientX - rect.left,
      y: e.clientY - rect.top,
    };
  };

  const handleMouseDown = (e: React.MouseEvent) => {
    const coords = getCanvasCoords(e);
    const canvas = canvasRef.current;
    const width = canvas?.width || 900;
    const height = canvas?.height || 500;

    // 1. If a drawing tool is armed, begin drawing immediately on canvas
    if (activeDrawingTool !== 'none') {
      setIsInteracting(true);
      const newDraw = createInitialDrawing(
        activeDrawingTool,
        coords.x,
        coords.y,
        drawingColor,
        drawingWidth,
        drawingLineStyle
      );
      setCurrentDrawing(newDraw);
      setSelectedDrawingId(null);
      return;
    }

    // 2. Check if user clicked a resize handle of the currently selected drawing
    if (selectedDrawing) {
      const hitHandle = findHitDrawingHandle(coords.x, coords.y, selectedDrawing, 12);
      if (hitHandle) {
        soundEngine.playUiClick();
        draggingDrawingRef.current = {
          id: selectedDrawing.id,
          mode: hitHandle,
          lastX: coords.x,
          lastY: coords.y,
        };
        setIsInteracting(true);
        return;
      }
    }

    // 3. Check if user clicked on any drawn object on the chart to select/move it
    const hitDrawing = findHitDrawing(coords.x, coords.y, drawings, width, height, 10);
    if (hitDrawing) {
      soundEngine.playUiClick();
      setSelectedDrawingId(hitDrawing.id);
      draggingDrawingRef.current = {
        id: hitDrawing.id,
        mode: 'move',
        lastX: coords.x,
        lastY: coords.y,
      };
      setIsInteracting(true);
      return;
    }

    // 4. Check if user clicked an execution or settlement dot marker on the chart history overlay
    if (showHistoryOverlay) {
      const hitMarker = findHoveredTradeMarker(coords.x, coords.y, tradeMarkersRef.current, 13);
      if (hitMarker) {
        soundEngine.playUiClick();
        setSelectedTradeMarker((prev) => (prev?.id === hitMarker.id ? null : hitMarker));
        return;
      }
    }

    // Deselect drawing when clicking empty chart background & start panning
    if (selectedDrawingId) {
      setSelectedDrawingId(null);
    }
    setIsInteracting(true);
    dragStartXRef.current = e.clientX;
    initialPanOffsetRef.current = panOffset;
    panOffsetFloatRef.current = panOffset;
    panVelocityRef.current = 0;
    dragSamplesRef.current = [{ x: e.clientX, time: performance.now() }];
  };

  const handleWheel = (e: React.WheelEvent) => {
    e.preventDefault();
    const canvas = canvasRef.current;
    // Support horizontal trackpad two-finger swipe panning
    if (Math.abs(e.deltaX) > Math.abs(e.deltaY) && Math.abs(e.deltaX) > 2) {
      const candleWidthEst = Math.max(4, 11 * zoomLevel);
      const offsetDiff = Math.round(e.deltaX / candleWidthEst);
      setPanOffset((prev) => {
        const next = Math.max(0, Math.min(Math.max(0, candles.length - 18), prev - offsetDiff));
        panOffsetFloatRef.current = next;
        return next;
      });
      return;
    }

    const zoomFactor = e.deltaY < 0 ? 0.16 : -0.16;
    if (canvas && candles.length > 0) {
      const coords = getCanvasCoords(e);
      const focalRatio = Math.max(0, Math.min(1, coords.x / Math.max(1, canvas.width)));
      const anchored = calculateAnchoredZoom(
        zoomLevel,
        zoomFactor,
        focalRatio,
        panOffset
      );
      setZoomLevel(anchored.nextZoom);
      const clampedPan = Math.max(0, Math.min(Math.max(0, candles.length - 18), Math.round(anchored.nextPanOffset)));
      setPanOffset(clampedPan);
      panOffsetFloatRef.current = clampedPan;
    } else {
      setZoomLevel((prev) => Number(Math.max(0.35, Math.min(3.5, prev + zoomFactor)).toFixed(2)));
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    const coords = getCanvasCoords(e);
    const canvas = canvasRef.current;

    if (canvas && candles.length > 0) {
      const width = canvas.width;
      const maxVisibleCandles = Math.max(18, Math.floor((width - 75) / (11 * zoomLevel)));
      const endIndex = Math.max(maxVisibleCandles, candles.length - panOffset);
      const startIndex = Math.max(0, endIndex - maxVisibleCandles);
      const visibleSlice = candles.slice(startIndex, endIndex);
      const slotWidth = (width - 78) / Math.max(1, visibleSlice.length);
      const idx = Math.min(
        visibleSlice.length - 1,
        Math.max(0, Math.floor((coords.x - 10) / Math.max(1, slotWidth)))
      );
      setHoveredCandle(visibleSlice[idx] || null);
      setCrosshairPos(coords);
    }

    if (!isInteracting) {
      if (activeDrawingTool === 'none') {
        const hitDraw = findHitDrawing(
          coords.x,
          coords.y,
          drawings,
          canvas?.width || 900,
          canvas?.height || 500,
          10
        );
        setHoveredDrawingId((prev) => (prev === (hitDraw?.id || null) ? prev : hitDraw?.id || null));
      } else if (hoveredDrawingId) {
        setHoveredDrawingId(null);
      }

      if (showHistoryOverlay && activeDrawingTool === 'none') {
        const hitMarker = findHoveredTradeMarker(coords.x, coords.y, tradeMarkersRef.current, 13);
        setHoveredTradeMarker((prev) => (prev?.id === hitMarker?.id ? prev : hitMarker));
      } else if (hoveredTradeMarker) {
        setHoveredTradeMarker(null);
      }
      return;
    }

    // Moving or resizing an existing selected drawing
    if (draggingDrawingRef.current) {
      const dragState = draggingDrawingRef.current;
      const dx = coords.x - dragState.lastX;
      const dy = coords.y - dragState.lastY;
      draggingDrawingRef.current = {
        ...dragState,
        lastX: coords.x,
        lastY: coords.y,
      };
      setDrawings((prev) =>
        prev.map((d) => {
          if (d.id !== dragState.id) return d;
          if (dragState.mode === 'move') {
            return translateDrawing(d, dx, dy);
          }
          return updateDrawingHandle(d, dragState.mode, coords.x, coords.y);
        })
      );
      return;
    }

    if (activeDrawingTool === 'none') {
      // Pan chart history smoothly at 60fps + record velocity samples
      const nowMs = performance.now();
      dragSamplesRef.current.push({ x: e.clientX, time: nowMs });
      if (dragSamplesRef.current.length > 8) {
        dragSamplesRef.current.shift();
      }

      const deltaX = e.clientX - dragStartXRef.current;
      const candleWidthEst = Math.max(4, 11 * zoomLevel);
      const offsetDiff = deltaX / candleWidthEst;
      const maxOffset = Math.max(0, candles.length - 18);
      const floatOffset = Math.max(0, Math.min(maxOffset, initialPanOffsetRef.current + offsetDiff));
      const newOffset = Math.round(floatOffset);
      panOffsetFloatRef.current = floatOffset;
      setPanOffset(newOffset);

      // Dynamically prepend older historical candles if user pans near the start of history
      if (newOffset >= candles.length - 120 && candles.length < 5000) {
        setCandles((prev) =>
          prev.length < 5000
            ? prependHistoricalCandles(selectedAsset, TIMEFRAME_SECONDS[timeframe], 500)
            : prev
        );
      }
    } else if (currentDrawing) {
      setCurrentDrawing((prev) => (prev ? updateDrawingOnDrag(prev, coords.x, coords.y) : null));
    }
  };

  const handleMouseUp = () => {
    if (draggingDrawingRef.current) {
      draggingDrawingRef.current = null;
    }
    if (currentDrawing) {
      const finalized = finalizeDrawingObject(currentDrawing);
      const canvas = canvasRef.current;
      const width = canvas?.width || 800;
      const height = canvas?.height || 500;
      const subPaneH = (indicators.showRsi ? 60 : 0) + (indicators.showMacd ? 70 : 0);
      const chartH = Math.max(180, height - subPaneH - 25);
      const maxVis = Math.max(18, Math.floor((width - 75) / (11 * zoomLevel)));
      const endIdx = Math.max(maxVis, candles.length - panOffset);
      const startIdx = Math.max(0, endIdx - maxVis);
      const visibleSlice = candles.slice(startIdx, endIdx);
      const slotW = (width - 78) / Math.max(1, visibleSlice.length);

      const prices = visibleSlice.map((c) => [c.high, c.low]).flat();
      let minP = Math.min(...prices);
      let maxP = Math.max(...prices);
      const pad = (maxP - minP) * 0.14 || 0.0005;
      minP -= pad;
      maxP += pad;

      const sCandle = startIdx + Math.max(0, (finalized.startX - 10) / Math.max(0.001, slotW));
      const sPrice = maxP - ((finalized.startY - 10) / Math.max(1, chartH)) * (maxP - minP);
      const eCandle = startIdx + Math.max(0, (finalized.endX - 10) / Math.max(0.001, slotW));
      const ePrice = maxP - ((finalized.endY - 10) / Math.max(1, chartH)) * (maxP - minP);
      let cCandle = finalized.controlX !== undefined ? startIdx + Math.max(0, (finalized.controlX - 10) / Math.max(0.001, slotW)) : undefined;
      let cPrice = finalized.controlY !== undefined ? maxP - ((finalized.controlY - 10) / Math.max(1, chartH)) * (maxP - minP) : undefined;

      const tfMs = (TIMEFRAME_SECONDS[timeframe] || 60) * 1000;
      const firstBarTime = visibleSlice[0]?.time;
      const baseTimeMs =
        typeof firstBarTime === 'number' && Number.isFinite(firstBarTime)
          ? (firstBarTime > 1e11 ? firstBarTime : firstBarTime * 1000)
          : Date.now();
      const idxToTimeMs = (cIdx: number) =>
        Math.round(baseTimeMs + (cIdx - startIdx) * tfMs);

      const lockedDrawing: ChartDrawingObject = {
        ...finalized,
        startCandleIndex: sCandle,
        startTimeMs: finalized.startTimeMs ?? idxToTimeMs(sCandle),
        startPrice: sPrice,
        endCandleIndex: eCandle,
        endTimeMs: finalized.endTimeMs ?? idxToTimeMs(eCandle),
        endPrice: ePrice,
        controlCandleIndex: cCandle,
        controlTimeMs:
          cCandle !== undefined ? (finalized.controlTimeMs ?? idxToTimeMs(cCandle)) : finalized.controlTimeMs,
        controlPrice: cPrice,
      };

      const sanitizedBatch = sanitizeDrawingList([lockedDrawing]);
      if (sanitizedBatch.length > 0) {
        setDrawings((prev) => [...prev, sanitizedBatch[0]]);
        setSelectedDrawingId(sanitizedBatch[0].id);
      }
      setCurrentDrawing(null);
      // Disarm after completing the drawing; clicking the tool again in the drawer immediately re-arms it
      setActiveDrawingTool('none');
    } else if (activeDrawingTool === 'none' && dragSamplesRef.current.length >= 2) {
      const releaseVel = computeReleaseVelocity(dragSamplesRef.current, Math.max(4, 11 * zoomLevel));
      if (Math.abs(releaseVel) >= 0.15) {
        panVelocityRef.current = releaseVel;
      }
    }
    dragSamplesRef.current = [];
    setIsInteracting(false);
  };

  const handleMouseLeave = () => {
    if (draggingDrawingRef.current) {
      draggingDrawingRef.current = null;
    }
    if (currentDrawing) {
      const finalized = finalizeDrawingObject(currentDrawing);
      setDrawings((prev) => [...prev, finalized]);
      setSelectedDrawingId(finalized.id);
      setCurrentDrawing(null);
      setActiveDrawingTool('none');
    }
    dragSamplesRef.current = [];
    setHoveredDrawingId(null);
    setHoveredTradeMarker(null);
    setHoveredCandle(null);
    setCrosshairPos(null);
    setIsInteracting(false);
  };

  // 6. Seamless Mobile Touch Gestures (Single-Finger Pan & Two-Finger Pinch-to-Zoom)
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      const touch = e.touches[0];
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const x = touch.clientX - rect.left;
      const y = touch.clientY - rect.top;

      dragStartXRef.current = touch.clientX;
      initialPanOffsetRef.current = panOffset;
      panOffsetFloatRef.current = panOffset;
      panVelocityRef.current = 0;
      dragSamplesRef.current = [{ x: touch.clientX, time: performance.now() }];
      setIsInteracting(true);

      if (showHistoryOverlay && activeDrawingTool === 'none') {
        const hitMarker = findHoveredTradeMarker(x, y, tradeMarkersRef.current, 18);
        if (hitMarker) {
          soundEngine.playUiClick();
          setSelectedTradeMarker((prev) => (prev?.id === hitMarker.id ? null : hitMarker));
        }
      }
    } else if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      touchStartDistRef.current = Math.hypot(dx, dy);
      initialTouchZoomRef.current = zoomLevel;
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (e.touches.length === 1 && isInteracting) {
      const touch = e.touches[0];
      dragSamplesRef.current.push({ x: touch.clientX, time: performance.now() });
      if (dragSamplesRef.current.length > 8) {
        dragSamplesRef.current.shift();
      }
      const deltaX = touch.clientX - dragStartXRef.current;
      const newOffset = calculateTouchPanOffset(
        initialPanOffsetRef.current,
        deltaX,
        zoomLevel,
        candles.length
      );
      panOffsetFloatRef.current = newOffset;
      setPanOffset(newOffset);

      if (newOffset >= candles.length - 120 && candles.length < 5000) {
        setCandles((prev) =>
          prev.length < 5000
            ? prependHistoricalCandles(selectedAsset, TIMEFRAME_SECONDS[timeframe], 500)
            : prev
        );
      }

      const canvas = canvasRef.current;
      if (canvas && candles.length > 0) {
        const rect = canvas.getBoundingClientRect();
        const coords = { x: touch.clientX - rect.left, y: touch.clientY - rect.top };
        const width = canvas.width;
        const maxVisibleCandles = Math.max(18, Math.floor((width - 75) / (11 * zoomLevel)));
        const endIndex = Math.max(maxVisibleCandles, candles.length - newOffset);
        const startIndex = Math.max(0, endIndex - maxVisibleCandles);
        const visibleSlice = candles.slice(startIndex, endIndex);
        const slotWidth = (width - 78) / Math.max(1, visibleSlice.length);
        const idx = Math.min(
          visibleSlice.length - 1,
          Math.max(0, Math.floor((coords.x - 10) / Math.max(1, slotWidth)))
        );
        setHoveredCandle(visibleSlice[idx] || null);
        setCrosshairPos(coords);
      }
    } else if (e.touches.length === 2 && touchStartDistRef.current !== null) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const newZoom = calculatePinchZoomLevel(
        initialTouchZoomRef.current,
        touchStartDistRef.current,
        dist
      );
      setZoomLevel(newZoom);
    }
  };

  const handleTouchEnd = () => {
    if (dragSamplesRef.current.length >= 2) {
      const releaseVel = computeReleaseVelocity(dragSamplesRef.current, zoomLevel);
      if (Math.abs(releaseVel) >= 0.15) {
        panVelocityRef.current = releaseVel;
      }
    }
    dragSamplesRef.current = [];
    setIsInteracting(false);
    touchStartDistRef.current = null;
  };

  // 6. High-Performance Hardware-Accelerated Canvas Chart Renderer with Drawing Suite & MACD
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || candles.length === 0) return;

    const containerRect =
      chartContainerRef.current?.getBoundingClientRect() || canvas.getBoundingClientRect();
    const width = Math.max(300, Math.floor(containerRect.width || canvasSize.width || 390));
    const height = Math.max(220, Math.floor(containerRect.height || canvasSize.height || 360));

    const safeDprRaw =
      typeof window !== 'undefined' && Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0
        ? window.devicePixelRatio
        : 1;
    const dpr = Math.max(1, Math.min(2, safeDprRaw));
    const safeW = Number.isFinite(width) && width > 0 ? width : 1;
    const safeH = Number.isFinite(height) && height > 0 ? height : 1;
    const targetWidth = Math.max(1, Math.floor(safeW * dpr));
    const targetHeight = Math.max(1, Math.floor(safeH * dpr));

    if (canvas.width !== targetWidth) {
      canvas.width = targetWidth;
    }
    if (canvas.height !== targetHeight) {
      canvas.height = targetHeight;
    }
    canvas.style.width = `${safeW}px`;
    canvas.style.height = `${safeH}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let savedCtx = false;
    try {
      ctx.save();
      savedCtx = true;
      ctx.scale(dpr, dpr);

    // Terminal Background: Deep Matte Black `#0a0a0a`
    ctx.fillStyle = '#0a0a0a';
    ctx.fillRect(0, 0, safeW, safeH);

    // Compute visible slice of candles based on panOffset and zoomLevel
    const safeZoom = Number.isFinite(zoomLevel) && zoomLevel > 0 ? zoomLevel : 1;
    const maxVisibleCandles = Math.max(18, Math.floor((safeW - 75) / (11 * safeZoom)));
    const safeCandles = Array.isArray(candles) ? candles : [];
    const totalCandles = safeCandles.length;
    if (totalCandles === 0) {
      ctx.restore();
      return;
    }
    const endIndex = Math.max(maxVisibleCandles, totalCandles - panOffset);
    const startIndex = Math.max(0, endIndex - maxVisibleCandles);
    const rawVisibleCandles = safeCandles.slice(startIndex, endIndex);
    // Apply 60fps smoothPrice interpolation to the active live candle when at latest view
    const visibleCandles =
      panOffset === 0 && rawVisibleCandles.length > 0 && Number.isFinite(smoothPrice) && smoothPrice > 0
        ? rawVisibleCandles.map((c, idx) =>
            idx === rawVisibleCandles.length - 1
              ? {
                  ...c,
                  close: smoothPrice,
                  high: Math.max(safeFiniteNumber(c.high, smoothPrice), smoothPrice),
                  low: Math.min(safeFiniteNumber(c.low, smoothPrice), smoothPrice),
                }
              : c
          )
        : rawVisibleCandles;

    const displayCandles = chartType === 'heikin-ashi' ? calculateHeikinAshi(visibleCandles) : visibleCandles;

    // Price scaling isolated strictly to current asset (safe against empty/NaN arrays)
    const prices: number[] = [];
    for (const c of displayCandles) {
      if (Number.isFinite(c?.high)) prices.push(c.high);
      if (Number.isFinite(c?.low)) prices.push(c.low);
    }
    const currentAssetActiveTrades = activeTrades.filter((t) => t.asset === selectedAsset?.symbol);
    if (panOffset === 0) {
      if (Number.isFinite(smoothPrice) && smoothPrice > 0) prices.push(smoothPrice);
      for (const t of currentAssetActiveTrades) {
        if (Number.isFinite(t?.strikePrice)) prices.push(t.strikePrice);
      }
    }
    if (prices.length === 0) {
      ctx.restore();
      return;
    }

    let minPrice = prices[0];
    let maxPrice = prices[0];
    for (let i = 1; i < prices.length; i++) {
      if (prices[i] < minPrice) minPrice = prices[i];
      if (prices[i] > maxPrice) maxPrice = prices[i];
    }
    const padding = (maxPrice - minPrice) * 0.14 || 0.0005;
    minPrice -= padding;
    maxPrice += padding;

    const subPaneHeight = (indicators.showRsi ? 60 : 0) + (indicators.showMacd ? 70 : 0);
    const chartHeight = height - subPaneHeight - 25;

    const getY = (val: number) => {
      return chartHeight - ((val - minPrice) / (maxPrice - minPrice)) * chartHeight + 10;
    };

    // 1. Grid Lines & Right Price Scale
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.04)';
    ctx.lineWidth = 1;
    const gridCount = 5;
    for (let i = 0; i <= gridCount; i++) {
      const y = (chartHeight / gridCount) * i + 10;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width - 65, y);
      ctx.stroke();

      const priceAtY = maxPrice - (i / gridCount) * (maxPrice - minPrice);
      ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
      ctx.font = '10px JetBrains Mono, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(safeFormatFixed(priceAtY, selectedAsset?.pipDecimals ?? 5, '0'), width - 8, y + 3);
    }

    // 2. Candlestick / Line / Bars rendering (Crisp Mint Green `#00e676` & Crimson Red `#ff3355` with prominent wicks)
    const slotWidth = (width - 78) / Math.max(1, displayCandles.length);
    const candleGap = Math.max(2, Math.round(slotWidth * 0.24));
    const candleWidth = Math.max(4, Math.floor(slotWidth - candleGap));
    const getCandleCenterX = (idx: number) => Math.floor(Math.round(idx * slotWidth + 10) + candleWidth / 2) + 0.5;

    if (chartType === 'line') {
      // Smooth Institutional Area + Price Line
      ctx.beginPath();
      displayCandles.forEach((c, idx) => {
        const cx = getCandleCenterX(idx);
        const cy = getY(c.close);
        if (idx === 0) ctx.moveTo(cx, cy);
        else ctx.lineTo(cx, cy);
      });
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 2.2;
      ctx.stroke();

      if (displayCandles.length > 1) {
        const firstX = getCandleCenterX(0);
        const lastX = getCandleCenterX(displayCandles.length - 1);
        ctx.lineTo(lastX, chartHeight + 10);
        ctx.lineTo(firstX, chartHeight + 10);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, 10, 0, chartHeight + 10);
        grad.addColorStop(0, 'rgba(34, 197, 94, 0.22)');
        grad.addColorStop(1, 'rgba(34, 197, 94, 0.0)');
        ctx.fillStyle = grad;
        ctx.fill();
      }
    } else if (chartType === 'bars') {
      // Institutional OHLC Bars
      displayCandles.forEach((c, idx) => {
        const x = Math.round(idx * slotWidth + 10);
        const centerX = getCandleCenterX(idx);
        const openY = getY(c.open);
        const closeY = getY(c.close);
        const highY = getY(c.high);
        const lowY = getY(c.low);
        const isGreen = c.close >= c.open;
        const barColor = isGreen ? '#00e676' : '#ff3355';

        ctx.strokeStyle = barColor;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(centerX, highY);
        ctx.lineTo(centerX, lowY);
        ctx.moveTo(x, openY);
        ctx.lineTo(centerX, openY);
        ctx.moveTo(centerX, closeY);
        ctx.lineTo(x + candleWidth, closeY);
        ctx.stroke();
      });
    } else {
      displayCandles.forEach((c, idx) => {
        const x = Math.round(idx * slotWidth + 10);
        const centerX = getCandleCenterX(idx);
        const openY = getY(c.open);
        const closeY = getY(c.close);
        const highY = getY(c.high);
        const lowY = getY(c.low);
        const isGreen = c.close >= c.open;

        const candleColor = isGreen ? '#00e676' : '#ff3355';
        const topBodyY = Math.min(openY, closeY);
        const bottomBodyY = Math.max(openY, closeY);
        const bodyH = Math.max(1, Math.round(bottomBodyY - topBodyY));

        // Upper & Lower Wicks (Shadow Rejections from highY down to lowY)
        ctx.strokeStyle = candleColor;
        ctx.lineWidth = Math.max(1.2, Math.min(2.0, candleWidth * 0.18));
        ctx.beginPath();
        ctx.moveTo(centerX, highY);
        ctx.lineTo(centerX, lowY);
        ctx.stroke();

        // Candle Body
        ctx.fillStyle = candleColor;
        ctx.fillRect(x, Math.round(topBodyY), candleWidth, bodyH);
      });
    }

    // 3. Technical Indicators (SMA, EMA, Bollinger Bands)
    if (indicators.showSma) {
      const smaValues = calculateSMA(displayCandles, indicators.smaPeriod);
      ctx.strokeStyle = indicators.smaColor || '#2962ff';
      ctx.lineWidth = indicators.smaWidth || 2;
      ctx.beginPath();
      let started = false;
      smaValues.forEach((val, idx) => {
        if (val !== null) {
          const x = getCandleCenterX(idx);
          const y = getY(val);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
      });
      ctx.stroke();
    }

    if (indicators.showEma) {
      const emaValues = calculateEMA(displayCandles, indicators.emaPeriod);
      ctx.strokeStyle = indicators.emaColor || '#ff9800';
      ctx.lineWidth = indicators.emaWidth || 2;
      ctx.beginPath();
      let started = false;
      emaValues.forEach((val, idx) => {
        if (val !== null) {
          const x = getCandleCenterX(idx);
          const y = getY(val);
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
      });
      ctx.stroke();
    }

    if (indicators.showBollinger) {
      const { upper, middle, lower } = calculateBollingerBands(
        displayCandles,
        indicators.bollingerPeriod,
        indicators.bollingerStd
      );
      const bandColor = indicators.bollingerColor || '#00e5ff';
      ctx.strokeStyle = bandColor;
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 3]);
      [upper, lower].forEach((band) => {
        ctx.beginPath();
        let started = false;
        band.forEach((val, idx) => {
          if (val !== null) {
            const x = getCandleCenterX(idx);
            const y = getY(val);
            if (!started) {
              ctx.moveTo(x, y);
              started = true;
            } else {
              ctx.lineTo(x, y);
            }
          }
        });
        ctx.stroke();
      });
      ctx.setLineDash([]);

      // Middle Bollinger Band
      ctx.strokeStyle = bandColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      let startedMid = false;
      middle.forEach((val, idx) => {
        if (val !== null) {
          const x = getCandleCenterX(idx);
          const y = getY(val);
          if (!startedMid) {
            ctx.moveTo(x, y);
            startedMid = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
      });
      ctx.stroke();
    }

    if (indicators.showFib && displayCandles.length >= 2) {
      const fibLevels = calculateFibonacciLevels(maxPrice, minPrice);
      if (fibLevels && fibLevels.length > 0) {
        ctx.save();
        ctx.font = 'bold 9px JetBrains Mono, monospace';
        ctx.textAlign = 'right';
        fibLevels.forEach((lvl) => {
          const y = getY(lvl.price);
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.beginPath();
          ctx.moveTo(10, y);
          ctx.lineTo(width - 68, y);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.fillStyle = '#9BA3AF';
          ctx.fillText(`Fib ${lvl.label} (${safeFormatFixed(lvl.price, selectedAsset?.pipDecimals ?? 5, '0')})`, width - 72, y - 3);
        });
        ctx.restore();
      }
    }

    // 4. Current Market Price 60fps Line, Axis Badge & Live Candle Expiry Countdown Timer
    const curY = getY(smoothPrice);
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = 1.3;
    ctx.setLineDash([4, 2]);
    ctx.beginPath();
    ctx.moveTo(0, curY);
    ctx.lineTo(width - 65, curY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Right Axis Price Tag
    ctx.fillStyle = '#22c55e';
    ctx.fillRect(width - 65, curY - 10, 65, 20);
    ctx.fillStyle = '#07080a';
    ctx.font = 'bold 10px JetBrains Mono, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(safeFormatFixed(currentPrice, selectedAsset?.pipDecimals ?? 5, '0'), width - 32, curY + 4);

    // Live Candle Expiry Countdown Timer rendered directly next to/above the active live candle & on price axis
    if (displayCandles.length > 0 && panOffset === 0) {
      const liveCandle = displayCandles[displayCandles.length - 1];
      const liveCandleCenterX = getCandleCenterX(displayCandles.length - 1);
      const liveHighY = getY(liveCandle.high);
      const timerBadgeW = 54;
      const timerBadgeH = 17;
      const timerBadgeX = Math.max(
        10,
        Math.min(width - 68 - timerBadgeW, liveCandleCenterX - timerBadgeW / 2)
      );
      const timerBadgeY = Math.max(14, liveHighY - 24);

      ctx.save();
      ctx.fillStyle = '#11141a';
      ctx.fillRect(timerBadgeX, timerBadgeY, timerBadgeW, timerBadgeH);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 1;
      ctx.strokeRect(timerBadgeX, timerBadgeY, timerBadgeW, timerBadgeH);
      ctx.fillStyle = '#f5f7fa';
      ctx.font = 'bold 9.5px JetBrains Mono, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(
        `⏱ ${candleCountdown.formatted}`,
        timerBadgeX + timerBadgeW / 2,
        timerBadgeY + 12
      );

      // Right-axis synchronized candle expiry countdown tag right below live price pill
      const axisTimerY = Math.min(chartHeight - 8, curY + 12);
      ctx.fillStyle = '#11141a';
      ctx.fillRect(width - 65, axisTimerY, 65, 16);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.strokeRect(width - 65, axisTimerY, 65, 16);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 9px JetBrains Mono, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(candleCountdown.formatted, width - 32, axisTimerY + 11);
      ctx.restore();
    }

    // 5. Sleek Visual Trade Overlay (Quotex-style minimal compact badge, clean entry level, and unobtrusive markers)
    if (currentAssetActiveTrades.length > 0) {
      const isMobile = width < 560;
      const isCompactMobile = width < 420;

      const liveX = displayCandles.length > 0 ? getCandleCenterX(displayCandles.length - 1) : width - 120;
      const endLineX = Math.min(width - (isMobile ? 70 : 75), Math.max(liveX + (isMobile ? 36 : 55), width - (isMobile ? 80 : 95)));

      // Expiration vertical marker line ("End of trade")
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(endLineX, 10);
      ctx.lineTo(endLineX, chartHeight + 10);
      ctx.stroke();
      ctx.setLineDash([]);

      // Responsive top header for expiration vertical line (concise or hidden on tight mobile screens)
      if (width >= 350) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.38)';
        ctx.font = isMobile ? '8px JetBrains Mono, monospace' : '8.5px JetBrains Mono, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(isMobile ? 'End' : 'End of trade', endLineX, 18);
      }
      ctx.restore();

      currentAssetActiveTrades.forEach((trade, index) => {
        const strikeY = getY(trade.strikePrice);
        const isCall = trade.direction === 'CALL';
        const tradeColor = isCall ? '#00c26f' : '#ff334b';

        // Check if trade entry point (startTime) is visible on canvas
        const timeframeSec = TIMEFRAME_SECONDS[timeframe] || 60;
        const entryX = timestampToCanvasX(trade.startTime, displayCandles, timeframeSec, width);

        // 1. If entry candle is in view, draw subtle vertical "Beginning of trade" line and entry node
        if (entryX && entryX >= 10 && entryX <= width - 70) {
          ctx.save();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(entryX, 10);
          ctx.lineTo(entryX, chartHeight + 10);
          ctx.stroke();

          // Subtle top header for entry line (suppressed if too close to expiration header)
          const headerDistance = Math.abs(endLineX - entryX);
          if (width >= 380 && headerDistance >= 60) {
            ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
            ctx.font = isMobile ? '8px JetBrains Mono, monospace' : '8.5px JetBrains Mono, monospace';
            ctx.textAlign = 'center';
            ctx.fillText(isMobile ? 'Start' : 'Beginning of trade', entryX, 18);
          }

          // Entry node at execution price
          ctx.fillStyle = tradeColor;
          ctx.beginPath();
          ctx.arc(entryX, strikeY, isMobile ? 2.5 : 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        // 2. Clean, thin dashed entry price line across chart (low opacity, thin dashed, never occludes candles)
        const lineStartX = entryX && entryX >= 10 && entryX <= width - 70 ? entryX : 0;
        ctx.save();
        ctx.strokeStyle = isCall ? 'rgba(0, 194, 111, 0.45)' : 'rgba(255, 51, 75, 0.45)';
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(lineStartX, strikeY);
        ctx.lineTo(width - 65, strikeY);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        // 3. Clean Entry Level Tag on Right Price Scale (Y-axis) - Scaled for mobile
        ctx.save();
        const axisTagW = isCompactMobile ? 58 : isMobile ? 60 : 63;
        const axisTagH = isCompactMobile ? 15 : 17;
        const axisTagX = width - axisTagW - 1;
        const axisTagY = Math.max(8, Math.min(chartHeight - axisTagH - 4, strikeY - axisTagH / 2));
        ctx.fillStyle = '#0084ff'; // Quotex standard clean blue entry level badge on price axis
        drawRoundedRect(ctx, axisTagX, axisTagY, axisTagW, axisTagH, 3);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = isCompactMobile ? 'bold 8px JetBrains Mono, monospace' : isMobile ? 'bold 8.5px JetBrains Mono, monospace' : 'bold 9.5px JetBrains Mono, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(safeFormatFixed(trade.strikePrice, selectedAsset?.pipDecimals ?? 5, '0'), axisTagX + axisTagW / 2, axisTagY + axisTagH / 2 + 3);
        ctx.restore();

        // 4. Responsive compact badge displaying trade direction (PUT/CALL), amount, and live countdown timer
        const secondsLeft = Math.max(
          0,
          Math.ceil((trade.endTime - getSynchronizedNowMs()) / 1000)
        );
        const timeFormatted = formatTradeCountdown(secondsLeft);
        const dirLabel = isCall ? '▲ CALL' : '▼ PUT';

        // Adaptive typography & label sizing for mobile viewports
        const fontSize = isCompactMobile ? 8 : isMobile ? 8.5 : 9.5;
        ctx.save();
        ctx.font = `bold ${fontSize}px JetBrains Mono, -apple-system, monospace`;

        const badgeText = isCompactMobile && width < 360
          ? `${isCall ? '▲' : '▼'} $${trade.investment} ${timeFormatted}`
          : `${dirLabel} $${trade.investment}  ${timeFormatted}`;

        const textMetrics = ctx.measureText(badgeText);
        const pillPaddingH = isCompactMobile ? 10 : isMobile ? 12 : 16;
        const pillWidth = Math.ceil(textMetrics.width + pillPaddingH);
        const pillHeight = isCompactMobile ? 17 : isMobile ? 18.5 : 20;
        const pillRadius = isCompactMobile ? 8.5 : isMobile ? 9.2 : 10;

        // Position badge right next to the current price level or entry point without overflowing into axis or blocking candles
        const maxPillX = width - 66 - pillWidth;
        let pillX: number;
        if (liveX + 6 + pillWidth <= maxPillX) {
          pillX = liveX + 6;
        } else if (liveX - pillWidth - 6 >= 10) {
          pillX = liveX - pillWidth - 6;
        } else {
          pillX = Math.max(8, maxPillX);
        }

        // Slight vertical offset if multiple active trades share similar strike prices
        const yOffset = currentAssetActiveTrades.length > 1
          ? (index - (currentAssetActiveTrades.length - 1) / 2) * (pillHeight + 3)
          : 0;
        const pillY = Math.max(16, Math.min(chartHeight - pillHeight - 4, strikeY - pillHeight / 2 + yOffset));

        // Draw sleek pill background with subtle shadow
        ctx.shadowColor = isMobile ? 'transparent' : 'rgba(0, 0, 0, 0.4)';
        ctx.shadowBlur = isMobile ? 0 : 6;
        ctx.shadowOffsetY = isMobile ? 0 : 1;
        ctx.fillStyle = tradeColor;
        drawRoundedRect(ctx, pillX, pillY, pillWidth, pillHeight, pillRadius);
        ctx.fill();
        ctx.shadowColor = 'transparent';

        // Crisp white text inside badge: direction (PUT/CALL), amount, and live countdown timer
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.fillText(badgeText, pillX + pillWidth / 2, pillY + pillHeight / 2 + (fontSize >= 9 ? 3.5 : 3));

        // Small connection node circle at current price level / line
        ctx.fillStyle = tradeColor;
        ctx.beginPath();
        ctx.arc(liveX, strikeY + yOffset, isMobile ? 2 : 2.5, 0, Math.PI * 2);
        ctx.fill();

        // Micro countdown tag on the vertical expiration line (shown when space allows on larger displays)
        if (!isCompactMobile && endLineX > pillX + pillWidth + 8 && endLineX + 38 < width - 66) {
          const microTagW = 34;
          const microTagH = 15;
          const microTagX = endLineX + 3;
          const microTagY = strikeY + yOffset - microTagH / 2;
          ctx.fillStyle = '#141722';
          drawRoundedRect(ctx, microTagX, microTagY, microTagW, microTagH, 3);
          ctx.fill();
          ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
          ctx.lineWidth = 0.8;
          ctx.stroke();
          ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
          ctx.font = 'bold 8.5px JetBrains Mono, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(timeFormatted, microTagX + microTagW / 2, strikeY + yOffset + 3);
        }

        ctx.restore();
      });
    }

    // 5b. Interactive Trade History Overlay & Inline Coordinate Win/Loss Floating Badges (+1.80 $)
    if (showHistoryOverlay) {
      const { markers, trajectories } = computeTradeHistoryChartMarkers({
        trades: closedTrades,
        assetSymbol: selectedAsset.symbol,
        visibleCandles: displayCandles,
        timeframeSeconds: TIMEFRAME_SECONDS[timeframe],
        canvasWidth: width,
        chartHeight,
        minPrice,
        maxPrice,
      });
      tradeMarkersRef.current = markers;

      // Draw dashed trajectory connectors between Execution (startTime) and Settlement (endTime)
      trajectories.forEach((traj) => {
        const isHighlighted = activeInspectedMarker?.tradeId === traj.tradeId;
        ctx.save();
        ctx.strokeStyle = traj.color;
        ctx.globalAlpha = isHighlighted ? 0.95 : 0.65;
        ctx.lineWidth = isHighlighted ? 2.2 : 1.5;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(traj.entryPoint.x, traj.entryPoint.y);
        ctx.lineTo(traj.exitPoint.x, traj.exitPoint.y);
        ctx.stroke();
        ctx.restore();
      });

      // Draw crisp green (#00e676) and red (#ff334b) execution & settlement indicator dots + Inline Floating Profit/Loss Boxes
      markers.forEach((marker) => {
        const isExactHover = activeInspectedMarker?.id === marker.id;
        const isSameTradeHover = activeInspectedMarker?.tradeId === marker.tradeId;
        const dotRadius = isExactHover ? 6 : isSameTradeHover ? 5.2 : 4.2;

        ctx.save();
        // Outer subtle ring
        ctx.beginPath();
        ctx.arc(marker.x, marker.y, isExactHover ? 10 : 7, 0, Math.PI * 2);
        ctx.fillStyle = marker.isWin
          ? isExactHover
            ? 'rgba(0, 230, 118, 0.32)'
            : 'rgba(0, 230, 118, 0.16)'
          : isExactHover
          ? 'rgba(255, 51, 75, 0.32)'
          : 'rgba(255, 51, 75, 0.16)';
        ctx.fill();

        // Main green/red dot indicator
        ctx.beginPath();
        ctx.arc(marker.x, marker.y, dotRadius, 0, Math.PI * 2);
        ctx.fillStyle = marker.color;
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = '#0a0a0a';
        ctx.stroke();

        if (marker.pointType === 'execution') {
          // Execution dot center pinpoint
          ctx.beginPath();
          ctx.arc(marker.x, marker.y, 1.6, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
        } else {
          // Settlement coordinate: Render Quotex-exact floating box badge ("+44.00 $" / "+1.80 $" bright green for wins, red/muted box for losses)
          const badgeBox = computeInlineTradeResultBadgeBox({
            anchorX: marker.x,
            anchorY: marker.y,
            canvasWidth: width,
            chartHeight,
            isWin: marker.isWin,
            profitOrPnl: marker.pnl,
            investment: marker.investment,
            direction: marker.direction,
          });

          // Connector stem from settlement coordinate to floating badge
          ctx.beginPath();
          ctx.strokeStyle = badgeBox.borderColor;
          ctx.lineWidth = 1.2;
          ctx.moveTo(marker.x, marker.y);
          ctx.lineTo(
            Math.max(badgeBox.boxX + 6, Math.min(badgeBox.boxX + badgeBox.boxWidth - 6, marker.x)),
            badgeBox.boxY < marker.y ? badgeBox.boxY + badgeBox.boxHeight : badgeBox.boxY
          );
          ctx.stroke();

          // Floating Box Fill & Crisp Border
          ctx.fillStyle = badgeBox.bgColor;
          ctx.fillRect(badgeBox.boxX, badgeBox.boxY, badgeBox.boxWidth, badgeBox.boxHeight);
          ctx.strokeStyle = badgeBox.borderColor;
          ctx.lineWidth = 1.2;
          ctx.strokeRect(badgeBox.boxX, badgeBox.boxY, badgeBox.boxWidth, badgeBox.boxHeight);

          // Exact Profit / Loss Text (e.g. "+44.00 $" or "+1.80 $")
          ctx.fillStyle = badgeBox.textColor;
          ctx.font = 'bold 10px JetBrains Mono, monospace';
          ctx.textAlign = 'center';
          ctx.fillText(
            badgeBox.label,
            badgeBox.boxX + badgeBox.boxWidth / 2,
            badgeBox.boxY + 14.5
          );
        }
        ctx.restore();
      });
    } else {
      tradeMarkersRef.current = [];
    }

    // 6. User Technical Drawings Render (All 11 Quotex Drawing Tools + Selection Handles with Zoom/Pan Coordinate Lock)
    const allDrawings = [...drawings, ...(currentDrawing ? [currentDrawing] : [])].map((d) => {
      const maxVis = Math.max(18, Math.floor((width - 75) / (11 * zoomLevel)));
      const endIdx = Math.max(maxVis, candles.length - panOffset);
      const startIdx = Math.max(0, endIdx - maxVis);
      const visibleSlice = candles.slice(startIdx, endIdx);
      const slotW = (width - 78) / Math.max(1, visibleSlice.length);

      let sCandle = d.startCandleIndex;
      let sPrice = d.startPrice;
      let eCandle = d.endCandleIndex;
      let ePrice = d.endPrice;
      let cCandle = d.controlCandleIndex;
      let cPrice = d.controlPrice;

      if (sCandle === undefined || sPrice === undefined) {
        sCandle = startIdx + Math.max(0, (d.startX - 10) / Math.max(0.001, slotW));
        sPrice = maxPrice - ((d.startY - 10) / Math.max(1, chartHeight)) * (maxPrice - minPrice);
      }
      if (eCandle === undefined || ePrice === undefined) {
        eCandle = startIdx + Math.max(0, (d.endX - 10) / Math.max(0.001, slotW));
        ePrice = maxPrice - ((d.endY - 10) / Math.max(1, chartHeight)) * (maxPrice - minPrice);
      }
      if (d.controlX !== undefined && d.controlY !== undefined && (cCandle === undefined || cPrice === undefined)) {
        cCandle = startIdx + Math.max(0, (d.controlX - 10) / Math.max(0.001, slotW));
        cPrice = maxPrice - ((d.controlY - 10) / Math.max(1, chartHeight)) * (maxPrice - minPrice);
      }

      const startPx = (sCandle - startIdx) * slotW + 10;
      const startPy = chartHeight - ((sPrice - minPrice) / Math.max(1e-8, maxPrice - minPrice)) * chartHeight + 10;
      const endPx = (eCandle - startIdx) * slotW + 10;
      const endPy = chartHeight - ((ePrice - minPrice) / Math.max(1e-8, maxPrice - minPrice)) * chartHeight + 10;

      let ctrlPx = d.controlX;
      let ctrlPy = d.controlY;
      if (cCandle !== undefined && cPrice !== undefined) {
        ctrlPx = (cCandle - startIdx) * slotW + 10;
        ctrlPy = chartHeight - ((cPrice - minPrice) / Math.max(1e-8, maxPrice - minPrice)) * chartHeight + 10;
      }

      return {
        ...d,
        startCandleIndex: sCandle,
        startPrice: sPrice,
        endCandleIndex: eCandle,
        endPrice: ePrice,
        controlCandleIndex: cCandle,
        controlPrice: cPrice,
        startX: startPx,
        startY: startPy,
        endX: endPx,
        endY: endPy,
        controlX: ctrlPx,
        controlY: ctrlPy,
      };
    });

    allDrawings.forEach((d) => {
      const isSelectedOrHovered = d.id === selectedDrawingId || d.id === hoveredDrawingId;
      renderDrawingOnCanvas(
        ctx,
        d,
        width,
        height,
        chartHeight,
        minPrice,
        maxPrice,
        selectedAsset.pipDecimals,
        isSelectedOrHovered
      );
    });

    // 7. RSI Sub-Pane at Bottom (if enabled)
    let currentBottomY = height - 10;
    if (indicators.showRsi) {
      const rsiH = 55;
      const rsiYStart = currentBottomY - rsiH;
      currentBottomY = rsiYStart - 10;

      ctx.fillStyle = '#11141e';
      ctx.fillRect(0, rsiYStart, width, rsiH);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.strokeRect(0, rsiYStart, width, rsiH);

      const rsi70 = rsiYStart + rsiH * 0.3;
      const rsi30 = rsiYStart + rsiH * 0.7;
      ctx.strokeStyle = 'rgba(255, 51, 75, 0.4)';
      ctx.setLineDash([2, 2]);
      ctx.beginPath();
      ctx.moveTo(0, rsi70);
      ctx.lineTo(width, rsi70);
      ctx.stroke();

      ctx.strokeStyle = 'rgba(0, 230, 118, 0.4)';
      ctx.beginPath();
      ctx.moveTo(0, rsi30);
      ctx.lineTo(width, rsi30);
      ctx.stroke();
      ctx.setLineDash([]);

      const rsiValues = calculateRSI(displayCandles, indicators.rsiPeriod);
      ctx.strokeStyle = indicators.rsiColor || '#00e5ff';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      let started = false;
      rsiValues.forEach((val, idx) => {
        if (val !== null) {
          const x = getCandleCenterX(idx);
          const y = rsiYStart + rsiH - (val / 100) * rsiH;
          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
      });
      ctx.stroke();

      const lastRsi = rsiValues[rsiValues.length - 1];
      ctx.fillStyle = indicators.rsiColor || '#00e5ff';
      ctx.font = '10px JetBrains Mono, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`RSI (${indicators.rsiPeriod}): ${Number.isFinite(lastRsi) ? safeFormatFixed(lastRsi, 1, '--') : '--'}`, width - 70, rsiYStart + 14);
    }

    // 8. MACD Sub-Pane at Bottom (if enabled)
    if (indicators.showMacd) {
      const macdH = 60;
      const macdYStart = currentBottomY - macdH;

      ctx.fillStyle = '#0f131c';
      ctx.fillRect(0, macdYStart, width, macdH);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
      ctx.strokeRect(0, macdYStart, width, macdH);

      const macdData = calculateMACD(displayCandles, indicators.macdFast, indicators.macdSlow, indicators.macdSignal);
      const zeroY = macdYStart + macdH / 2;

      const allMacdMags = [
        ...macdData.macd.filter((v): v is number => v !== null).map((v) => Math.abs(v)),
        ...macdData.signal.filter((v): v is number => v !== null).map((v) => Math.abs(v)),
        ...macdData.histogram.filter((v): v is number => v !== null).map((v) => Math.abs(v)),
      ];
      const maxMacdAbs = Math.max(0.00001, ...allMacdMags);
      const macdScale = (macdH * 0.42) / maxMacdAbs;

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.15)';
      ctx.beginPath();
      ctx.moveTo(0, zeroY);
      ctx.lineTo(width, zeroY);
      ctx.stroke();

      // Histogram bars
      macdData.histogram.forEach((hist, idx) => {
        if (hist !== null) {
          const x = Math.round(idx * slotWidth + 10);
          const barH = hist * macdScale;
          ctx.fillStyle = hist >= 0 ? '#00e676' : '#ff334b';
          ctx.fillRect(x, zeroY - barH, Math.max(2, candleWidth - 1), barH);
        }
      });

      // MACD line
      ctx.strokeStyle = indicators.macdColor || '#2962ff';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      let startedMacd = false;
      macdData.macd.forEach((val, idx) => {
        if (val !== null) {
          const x = getCandleCenterX(idx);
          const y = zeroY - val * macdScale;
          if (!startedMacd) {
            ctx.moveTo(x, y);
            startedMacd = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
      });
      ctx.stroke();

      // Signal line
      ctx.strokeStyle = indicators.macdSignalColor || '#ff334b';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      let startedSig = false;
      macdData.signal.forEach((val, idx) => {
        if (val !== null) {
          const x = getCandleCenterX(idx);
          const y = zeroY - val * macdScale;
          if (!startedSig) {
            ctx.moveTo(x, y);
            startedSig = true;
          } else {
            ctx.lineTo(x, y);
          }
        }
      });
      ctx.stroke();

      ctx.fillStyle = '#00e5ff';
      ctx.font = '9px JetBrains Mono, monospace';
      ctx.textAlign = 'right';
      ctx.fillText(`MACD (${indicators.macdFast}, ${indicators.macdSlow}, ${indicators.macdSignal})`, width - 70, macdYStart + 12);
    }

    // 9. TradingView Interactive Crosshair & Axis Callout Labels on Hover
    if (crosshairPos && crosshairPos.x > 0 && crosshairPos.x < width - 65 && crosshairPos.y > 10 && crosshairPos.y < chartHeight + 10) {
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);

      // Vertical crosshair line
      ctx.beginPath();
      ctx.moveTo(crosshairPos.x, 10);
      ctx.lineTo(crosshairPos.x, chartHeight + 10);
      ctx.stroke();

      // Horizontal crosshair line
      ctx.beginPath();
      ctx.moveTo(0, crosshairPos.y);
      ctx.lineTo(width - 65, crosshairPos.y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Price callout pill on right price scale
      const hoverPrice =
        maxPrice - ((crosshairPos.y - 10) / Math.max(1, chartHeight)) * (maxPrice - minPrice);
      ctx.fillStyle = '#171B23';
      ctx.fillRect(width - 64, crosshairPos.y - 9, 62, 18);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.25)';
      ctx.strokeRect(width - 64, crosshairPos.y - 9, 62, 18);
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 9.5px JetBrains Mono, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(safeFormatFixed(hoverPrice, selectedAsset?.pipDecimals ?? 5, '0'), width - 33, crosshairPos.y + 3);
      ctx.restore();
    }
    } catch (err) {
      console.error('Canvas render error:', err);
      if (savedCtx) {
        try {
          ctx.restore();
        } catch {
          // ignore
        }
      }
    }
  }, [
    candles,
    currentPrice,
    smoothPrice,
    selectedAsset,
    timeframe,
    chartType,
    indicators,
    activeTrades,
    closedTrades,
    showHistoryOverlay,
    activeInspectedMarker,
    crosshairPos,
    zoomLevel,
    panOffset,
    drawings,
    currentDrawing,
    selectedDrawingId,
    hoveredDrawingId,
    activeDrawingTool,
    drawingColor,
    canvasSize,
    candleCountdown.formatted,
  ]);

  // Observe chart container resize so canvas never collapses to 0x0 on mobile or desktop
  useEffect(() => {
    const container = chartContainerRef.current;
    if (!container) return;

    const updateDimensions = () => {
      try {
        const rect = container.getBoundingClientRect();
        if (
          rect &&
          Number.isFinite(rect.width) &&
          Number.isFinite(rect.height) &&
          rect.width > 0 &&
          rect.height > 0
        ) {
          setCanvasSize((prev) => {
            const w = Math.max(1, Math.floor(rect.width));
            const h = Math.max(1, Math.floor(rect.height));
            return prev.width === w && prev.height === h ? prev : { width: w, height: h };
          });
        }
      } catch {
        // ignore transient layout read errors during mobile rotation/bfcache
      }
    };

    updateDimensions();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      try {
        observer = new ResizeObserver(() => updateDimensions());
        observer.observe(container);
      } catch {
        observer = null;
      }
    }
    window.addEventListener('resize', updateDimensions);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateDimensions);
    };
  }, []);

  return (
    <div
      ref={terminalRootRef}
      data-testid="trading-terminal-root"
      data-fullscreen={isTerminalFullscreen ? 'true' : 'false'}
      className={`flex flex-col bg-[#090b0f] text-[#F5F7FA] w-full max-w-[100vw] overflow-hidden hw-accelerate gpu-accelerated font-sans select-none ${
        isTerminalFullscreen
          ? 'fixed inset-0 z-[120] w-screen h-[100dvh]'
          : 'h-[100dvh] md:h-[calc(100vh-98px)] md:min-h-[640px] relative'
      }`}
    >
      {/* Requested Account Loading Overlay (prevents Demo flash while fetching ?accountId=...) */}
      {isWaitingForRequestedAccount && (
        <div
          data-testid="terminal-resolving-account-overlay"
          className="absolute inset-0 z-[110] flex flex-col items-center justify-center bg-[#07080A] font-mono text-center px-6"
        >
          <div className="w-16 h-16 rounded-full border-2 border-white/10 border-t-[#22C55E] animate-spin mb-5" />
          <h2 className="text-base sm:text-lg font-bold text-white uppercase tracking-wider font-display">
            Loading Account {effectiveRequestedAccountId}
          </h2>
          <p className="text-xs text-[#9BA3AF] mt-2">
            Fetching verified account balance &amp; institutional risk rules from database...
          </p>
        </div>
      )}

      {/* Global Assets Loading Overlay */}
      {isLoadingAssets && (
        <div className="absolute inset-0 z-[100] flex flex-col items-center justify-center bg-[#07080A]/95 pointer-events-auto font-mono text-center px-6">
          <div className="relative mb-8 flex items-center justify-center">
            <div className="w-24 h-24 rounded-full border-2 border-white/10 border-t-[#22C55E] animate-spin" />
            <div className="absolute inset-0 flex items-center justify-center">
              <BftLogo
                imgClassName="h-14 w-auto"
                testId="terminal-loading-bft-logo"
                alt="BFT Bull Logo"
              />
            </div>
          </div>
          <div className="space-y-3">
            <h2 className="text-lg font-bold text-white uppercase tracking-[0.25em] ml-1 font-display">
              Synchronizing Markets
            </h2>
            <div className="flex flex-col items-center gap-1.5">
              <p className="text-[11px] text-[#9BA3AF] font-semibold uppercase tracking-widest">
                Fetching 250+ Institutional OTC Feeds...
              </p>
              <p className="text-[10px] text-[#22C55E] font-semibold tracking-tight">
                Verifying Global Price Synchronization
              </p>
            </div>
          </div>
        </div>
      )}
      {/* 0. COMPACT MOBILE TOP NAVIGATION HEADER (Reference Minimalist Matte-Dark Bar) */}
      <div
        data-testid="quotex-mobile-top-header"
        className="flex md:hidden h-11 bg-[#090b0f] border-b border-white/10 items-center justify-between gap-1.5 px-2 shrink-0 z-40 mobile-trading-controls"
      >
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          {/* Green Hexagonal BFT Brand Badge */}
          <button
            type="button"
            onClick={() => {
              soundEngine.playUiClick();
              onNavigateTab?.('dashboard');
            }}
            className="flex items-center gap-1.5 h-8 px-2 rounded-lg bg-[#11151d] border border-white/10 text-[11.5px] font-sans font-bold text-[#F5F7FA] shrink-0 cursor-pointer active:scale-[0.97] transition-transform"
            title="Return to Dashboard"
          >
            <BftLogo
              imgClassName="h-5 w-5"
              testId="terminal-mobile-bft-logo"
              alt="BFT Logo"
            />
            <span className="font-bold text-white text-[11.5px] tracking-tight">BFT</span>
          </button>

          {/* Compact Mobile Account Switcher Pill */}
          <div className="relative min-w-0">
            <button
              type="button"
              onClick={() => {
                soundEngine.playUiClick();
                setAccountDropdownOpen(!accountDropdownOpen);
              }}
              data-testid="mobile-account-switcher"
              className={`flex items-center gap-1.5 min-h-[34px] py-1 px-2.5 rounded-lg text-[11px] font-mono max-w-full cursor-pointer active:scale-[0.98] transition-transform border ${
                resolveAccountBadgeMeta(effectiveAccount).account_tier === 'REAL_FUNDED'
                  ? 'bg-[#0b1119] border-sky-300/35 shadow-[0_0_12px_-6px_rgba(56,189,248,0.3)]'
                  : isPersonalLiveAccount(effectiveAccount)
                  ? 'bg-[#0a1712] border-emerald-400/35 shadow-[0_0_12px_-6px_rgba(16,185,129,0.28)]'
                  : 'bg-[#11151d] border-white/10'
              }`}
            >
              {(() => {
                const effBadge = resolveAccountBadgeMeta(effectiveAccount);
                const isDemoAcc = isDemoAccount(effectiveAccount);
                const isSelfCapAcc = isPersonalLiveAccount(effectiveAccount);
                const isRealFunded = effBadge.account_tier === 'REAL_FUNDED';
                const dotColor = isBreached
                  ? 'bg-rose-500'
                  : isDemoAcc
                  ? 'bg-amber-400'
                  : isSelfCapAcc || effBadge.badge_color === 'green' || effBadge.isPassedChallenge
                  ? 'bg-[#0ECB81]'
                  : effBadge.badge_color === 'yellow'
                  ? 'bg-amber-400'
                  : isRealFunded
                  ? 'bg-[#7dd3fc]'
                  : 'bg-[#0ECB81]';
                const labelText = isDemoAcc
                  ? 'DEMO'
                  : isSelfCapAcc
                  ? 'SELF-CAPITAL'
                  : 'Funded Account';
                const labelTone = isDemoAcc
                  ? 'text-amber-300'
                  : isSelfCapAcc
                  ? 'text-[#0ECB81]'
                  : isRealFunded
                  ? 'text-[#7dd3fc]'
                  : 'text-emerald-300';
                return (
                  <>
                    {isSelfCapAcc ? (
                      <SelfCapitalDiamondIcon className="w-[22px] h-[22px] shrink-0" />
                    ) : isRealFunded ? (
                      <FundedIceDiamondIcon className="w-[22px] h-[22px] shrink-0" />
                    ) : (
                      <div className={`w-2 h-2 rounded-full shrink-0 ${dotColor}`} />
                    )}
                    <div className="flex flex-col items-start min-w-0 leading-none">
                      <span
                        data-testid="terminal-active-account-badge"
                        data-badge-color={
                          effBadge.isPassedChallenge
                            ? 'emerald'
                            : isRealFunded
                            ? 'ice-blue'
                            : effBadge.badge_color
                        }
                        className={`text-[9px] ${
                          isDemoAcc || isSelfCapAcc ? 'uppercase ' : ''
                        }font-bold tracking-wide leading-none whitespace-nowrap ${labelTone}`}
                      >
                        {labelText}
                      </span>
                      <span className="text-[11.5px] font-bold font-mono text-white tabular-nums leading-tight mt-0.5 whitespace-nowrap">
                        ${formatMobileAccountBalance(effectiveAccount.currentBalance, 2)}
                      </span>
                    </div>
                  </>
                );
              })()}
              <ChevronDown className="w-3 h-3 text-[#8B94A3] shrink-0" />
            </button>

            {/* Compact Account Switcher Dropdown */}
            {accountDropdownOpen && (
              <>
                <div
                  onClick={() => setAccountDropdownOpen(false)}
                  className="fixed inset-0 z-[60] bg-black/50"
                  aria-hidden="true"
                />
                <div
                  data-testid="mobile-account-switcher-dropdown"
                  className="fixed inset-x-3 top-12 max-h-[calc(100dvh-68px)] overflow-y-auto bg-[#0D1016] border border-white/10 rounded-xl shadow-[0_20px_50px_rgba(0,0,0,0.85)] p-2.5 z-[70] font-mono"
                >
                  <div className="grid grid-cols-2 gap-1.5 mb-2">
                    <button
                      type="button"
                      data-testid="mobile-switch-mode-personal-btn"
                      onClick={() => {
                        soundEngine.playUiClick();
                        onSelectAccount?.(personalLiveAccount?.id || 'personal_live');
                        setAccountDropdownOpen(false);
                      }}
                      className={`p-2 rounded-lg border text-left transition-colors cursor-pointer ${
                        isPersonalLiveAccount(effectiveAccount)
                          ? 'bg-[#22C55E]/15 border-[#22C55E]/70 text-white'
                          : 'bg-[#141821] border-white/10 text-[#F5F7FA]'
                      }`}
                    >
                      <div className="text-[9px] font-bold uppercase text-[#22C55E]">
                        Self-Capital
                      </div>
                      <div className="text-[11px] font-bold text-white mt-0.5 tabular-nums">
                        ${safeFormatCurrency(personalLiveBalance)}
                      </div>
                    </button>
                    <button
                      type="button"
                      data-testid="mobile-switch-mode-demo-btn"
                      onClick={() => {
                        soundEngine.playUiClick();
                        onSelectAccount?.(demoModeAccount?.id || 'BFT-DEMO-001');
                        setAccountDropdownOpen(false);
                      }}
                      className={`p-2 rounded-lg border text-left transition-colors cursor-pointer ${
                        isDemoAccount(effectiveAccount)
                          ? 'bg-[#161B24] border-white/30 text-white'
                          : 'bg-[#141821]/70 border-white/10 text-[#F5F7FA]'
                      }`}
                    >
                      <div className="text-[9px] font-bold uppercase text-[#9BA3AF]">
                        Demo Mode
                      </div>
                      <div className="text-[11px] font-bold text-white mt-0.5 tabular-nums">
                        ${safeFormatCurrency(demoModeBalance)}
                      </div>
                    </button>
                  </div>
                  <div className="text-[10px] text-[#8B94A3] font-semibold px-1.5 py-1 uppercase tracking-wider border-t border-white/[0.08]">
                    Trading Accounts
                  </div>
                  {filterEligibleActiveAccounts(safeAccounts, localTerminalWallets)
                      .sort((a, b) => {
                        const rank = (item: typeof a) => {
                          const badge = resolveAccountBadgeMeta(item);
                          if (badge.account_tier === 'REAL_FUNDED') return 0;
                          if (isPersonalLiveAccount(item)) return 1;
                          if (isDemoAccount(item)) return 3;
                          return 2;
                        };
                        const rDiff = rank(a) - rank(b);
                        if (rDiff !== 0) return rDiff;
                        if (a.id === effectiveAccount?.id) return -1;
                        if (b.id === effectiveAccount?.id) return 1;
                        return 0;
                      })
                      .map((acc) => {
                      const accBal = getAuthoritativeAccountBalance(acc, userProfile);
                      const accBadge = resolveAccountBadgeMeta(acc);
                      const isRealFunded = accBadge.account_tier === 'REAL_FUNDED';
                      const isAccChallenge =
                        accBadge.account_tier === 'CHALLENGE' && !accBadge.isPassedChallenge;
                      const rowBadgeClasses =
                        accBadge.badge_color === 'green'
                          ? 'bg-[#00c853]/15 text-[#00e676] border border-[#00e676]/35'
                          : accBadge.badge_color === 'yellow'
                          ? 'bg-amber-400/15 text-amber-300 border border-amber-400/35'
                          : accBadge.badge_color === 'purple'
                          ? 'bg-sky-400/15 text-[#7dd3fc] border border-sky-300/40'
                          : accBadge.isPassedChallenge
                          ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
                          : 'bg-red-500/15 text-red-400 border border-red-500/40';
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => {
                            onSelectAccount?.(acc.id);
                            setAccountDropdownOpen(false);
                          }}
                          className={`w-full flex items-center justify-between p-2 rounded-lg text-left transition-colors mb-1 cursor-pointer ${
                            acc.id === effectiveAccount?.id
                              ? isRealFunded
                                ? 'bg-[#0e1520] border border-sky-400/55 shadow-[0_0_16px_-6px_rgba(56,189,248,0.28)] text-white'
                                : 'bg-[#171B23] border border-white/20 text-white'
                              : isRealFunded
                              ? 'bg-[#0b1119] hover:bg-[#101824] border border-sky-300/20 text-white'
                              : 'hover:bg-[#141821] text-[#9BA3AF]'
                          }`}
                        >
                          <div className="min-w-0 pr-2">
                            <div className="font-semibold text-xs text-white truncate flex items-center gap-1.5">
                              {isPersonalLiveAccount(acc) && (
                                <SelfCapitalDiamondIcon className="w-[22px] h-[22px] shrink-0" />
                              )}
                              {isRealFunded && (
                                <FundedIceDiamondIcon className="w-[22px] h-[22px] shrink-0" />
                              )}
                              <span className="truncate">
                                {isPersonalLiveAccount(acc)
                                  ? 'Live Account'
                                  : isDemoAccount(acc)
                                  ? 'Demo Account'
                                  : isAccChallenge
                                  ? 'Direct Live Funded'
                                  : 'Funded Account'}
                              </span>
                            </div>
                            <div className="text-[10.5px] text-[#1ECB7B] font-mono tabular-nums">
                              ${safeFormatCurrency(accBal)}
                            </div>
                          </div>
                          {!isRealFunded && (
                            <span
                              data-testid={`terminal-dropdown-badge-${acc.id}`}
                              data-badge-color={
                                accBadge.isPassedChallenge
                                  ? 'emerald'
                                  : accBadge.badge_color
                              }
                              className={`text-[9px] px-1.5 py-0.5 rounded font-bold uppercase shrink-0 ${rowBadgeClasses}`}
                            >
                              {isAccChallenge ? 'FUNDED' : accBadge.label}
                            </span>
                          )}
                        </button>
                      );
                    })}
                </div>
              </>
            )}
          </div>
          {/* Profile Icon Button */}
          <button
            type="button"
            data-testid="terminal-mobile-profile-avatar-btn"
            aria-label="Open Profile & KYC"
            title="Profile & KYC Verification"
            onClick={() => {
              soundEngine.playUiClick();
              onNavigateTab?.('profile');
            }}
            className="w-8 h-8 rounded-lg bg-[#11151d] border border-white/10 hover:border-white/25 flex items-center justify-center overflow-hidden shrink-0 cursor-pointer transition-colors"
          >
            {(() => {
              let mobileTermAvatar: string | null = null;
              try {
                mobileTermAvatar =
                  resolveCustomAvatarUrl(userProfile?.avatarUrl, BUILTIN_AVATARS) ||
                  resolveCustomAvatarUrl(loadCustomAvatarBackup(userProfile), BUILTIN_AVATARS);
              } catch {
                mobileTermAvatar = null;
              }
              return mobileTermAvatar ? (
                <img
                  data-testid="terminal-mobile-profile-avatar-img"
                  src={mobileTermAvatar}
                  alt={userProfile?.fullName || 'Trader'}
                  className="w-full h-full object-cover"
                />
              ) : (
                <User className="w-4 h-4 text-[#9BA3AF]" />
              );
            })()}
          </button>
        </div>

        {/* Right Action Buttons (Notification Center, Price Alerts & Expand/Fullscreen) */}
        <div className="flex items-center gap-1.5 shrink-0">
          <ScopedErrorBoundary scope="Notifications" compact resetKeys={[userProfile?.id]}>
            <HeaderNotificationCenter
              userId={userProfile?.id}
              compact
              buttonTestId="mobile-terminal-notifications-bell-btn"
            />
          </ScopedErrorBoundary>

          <button
            type="button"
            data-testid="mobile-alerts-btn"
            onClick={() => {
              soundEngine.playUiClick();
              setIsPriceAlertModalOpen(true);
            }}
            className="w-8 h-8 rounded-lg bg-[#11151d] border border-white/10 hover:border-white/25 text-[#CBD5E1] hover:text-white flex items-center justify-center relative transition-colors cursor-pointer"
            title="Price Alerts"
            aria-label="Price Alerts"
          >
            <BellRing className="w-4 h-4" />
            {alerts.filter((a) => a.active).length > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#0ECB81] text-[#05120A] text-[8.5px] font-bold flex items-center justify-center leading-none tabular-nums">
                {alerts.filter((a) => a.active).length}
              </span>
            )}
          </button>

          <button
            type="button"
            data-testid="mobile-fullscreen-toggle-btn"
            onClick={handleToggleTerminalFullscreen}
            className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
              isTerminalFullscreen
                ? 'bg-[#0ECB81]/15 border-[#0ECB81]/45 text-[#0ECB81]'
                : 'bg-[#11151d] border-white/10 hover:border-white/25 text-[#CBD5E1] hover:text-white'
            }`}
            title={isTerminalFullscreen ? 'Exit Fullscreen' : 'Expand Fullscreen'}
            aria-label={isTerminalFullscreen ? 'Exit Fullscreen' : 'Expand Fullscreen'}
          >
            {isTerminalFullscreen ? (
              <Minimize2 className="w-4 h-4" />
            ) : (
              <Maximize2 className="w-4 h-4" />
            )}
          </button>
        </div>
      </div>

      {/* Main Trading Stage: Left Action Toolbar + Central Chart + Right Execution Panel */}
      <div className="flex-1 flex flex-col md:flex-row overflow-hidden relative min-h-0">
        {/* 2. QUOTEX-STYLE LEFT-HAND ACTION & NAVIGATION TOOLBAR */}
        <div
          data-testid="quotex-left-toolbar"
          className="hidden md:flex w-14 bg-[#0B0D10] border-r border-white/[0.08] flex-col items-center justify-between py-2.5 shrink-0 z-30 relative"
        >
          {/* Top Section: Navigation & Feature Triggers */}
          <div className="flex flex-col items-center gap-1.5">
            {/* Trade / Terminal Icon (Active) */}
            <button
              className="w-10 h-10 rounded-lg bg-[#171B23] border border-white/15 flex flex-col items-center justify-center text-white cursor-pointer"
              title="Trade Terminal"
            >
              <Activity className="w-4 h-4 text-[#22C55E]" />
              <span className="text-[8px] font-bold uppercase tracking-tighter mt-0.5">Trade</span>
            </button>

          </div>
        </div>

        {/* 3. CENTRAL SUPER-SMOOTH OTC ALGORITHMIC CHART ENGINE */}
        <div className="flex-1 flex flex-col relative overflow-hidden bg-[#090b0f] min-h-0">

          {/* 1. TOP MULTI-ASSET SCROLLING FAVORITE TAB BAR */}
          <ScopedErrorBoundary scope="Asset Tabs" compact resetKeys={[selectedAsset?.symbol]}>
            <AssetFavoriteTabBar
              openTabs={openTabs}
              selectedAsset={selectedAsset}
              smoothPrice={smoothPrice}
              payoutSeed={payoutSeed}
              activeTrades={activeTrades}
              onOpenAssetModal={() => {
                soundEngine.playUiClick();
                setIsAssetModalOpen(true);
              }}
              onSelectTab={handleSelectTabAsset}
              onCloseTab={handleCloseTab}
            />
          </ScopedErrorBoundary>

          {/* Active Price Alert Floating Toast Notification */}
          {activeAlertToast && (
            <div className="absolute top-4 right-4 max-w-sm px-4 py-2.5 bg-[#11141A] border border-white/15 text-[#F5F7FA] font-bold text-xs font-mono rounded-xl shadow-lg flex items-center justify-between gap-3 z-40 animate-in slide-in-from-top-2">
              <div className="flex items-center gap-2">
                <BellRing className="w-4 h-4 text-[#22C55E] shrink-0" />
                <span>{activeAlertToast}</span>
              </div>
              <button
                onClick={() => setActiveAlertToast(null)}
                className="p-1 rounded hover:bg-white/10 text-[#9BA3AF] hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5 stroke-[2.5]" />
              </button>
            </div>
          )}

          {/* SLEEK TECHNICAL ANALYSIS DRAWING TOOLS & INDICATORS SIDE-DRAWER MENU */}
          <DrawingToolsDrawer
            isOpen={isDrawingDrawerOpen}
            onClose={() => setIsDrawingDrawerOpen(false)}
            assetSymbol={selectedAsset.symbol}
            activeSection={drawerActiveSection}
            onChangeSection={setDrawerActiveSection}
            activeDrawingTool={activeDrawingTool}
            onSelectDrawingTool={handleSelectDrawingTool}
            drawings={drawings}
            selectedDrawing={selectedDrawing}
            drawingColor={drawingColor}
            drawingWidth={drawingWidth}
            drawingLineStyle={drawingLineStyle}
            onChangeColor={(c) => {
              setDrawingColor(c);
              if (selectedDrawingId) {
                setDrawings((prev) =>
                  prev.map((d) => (d.id === selectedDrawingId ? { ...d, color: c } : d))
                );
              }
            }}
            onChangeWidth={(w) => {
              setDrawingWidth(w);
              if (selectedDrawingId) {
                setDrawings((prev) =>
                  prev.map((d) => (d.id === selectedDrawingId ? { ...d, width: w } : d))
                );
              }
            }}
            onChangeLineStyle={(st) => {
              setDrawingLineStyle(st);
              if (selectedDrawingId) {
                setDrawings((prev) =>
                  prev.map((d) => (d.id === selectedDrawingId ? { ...d, lineStyle: st } : d))
                );
              }
            }}
            onDeleteSelectedDrawing={() => {
              if (!selectedDrawing) return;
              soundEngine.playUiClick();
              setDrawings((prev) => prev.filter((d) => d.id !== selectedDrawing.id));
              setSelectedDrawingId(null);
              window.setTimeout(() => flushPendingRemoteDrawingsSave(), 0);
            }}
            onClearAllDrawings={() => {
              soundEngine.playUiClick();
              const sym = selectedAsset.symbol;
              const nowTs = Date.now();
              savePersistedDrawingsEnvelope(drawingUserIdRef.current, sym, [], nowTs);
              setDrawingsByAsset((prev) => {
                if (!prev[sym] || prev[sym].length === 0) return prev;
                return { ...prev, [sym]: [] };
              });
              scheduleRemoteDrawingsSave(sym, [], nowTs, true);
              setSelectedDrawingId(null);
              setCurrentDrawing(null);
            }}
            indicators={indicators}
            onToggleIndicator={handleToggleIndicator}
            onClearAllIndicators={handleClearAllIndicators}
            onOpenIndicatorSettings={() => setIsIndicatorModalOpen(true)}
          />

          {/* FLOATING ON-CHART DRAWING OBJECT CUSTOMIZATION & MOVE/DELETE BAR */}
          {selectedDrawing && (
            <div
              data-testid="drawing-customization-toolbar"
              className="absolute top-14 right-20 z-30 px-3 py-2 rounded-xl bg-[#11141A]/95 border border-white/15 flex flex-wrap items-center gap-2 font-mono text-xs text-[#F5F7FA] select-none"
            >
              <span className="text-[10px] font-bold uppercase text-[#22C55E]">
                {getDrawingToolLabel(selectedDrawing.type)}
              </span>

              {/* Quick Color Swatches */}
              <div className="flex items-center gap-1 pl-1.5 border-l border-white/[0.08]">
                {DRAWING_COLOR_PALETTE.slice(0, 5).map((c) => (
                  <button
                    key={c}
                    type="button"
                    data-testid={`customize-drawing-color-${c.replace('#', '')}`}
                    onClick={() =>
                      setDrawings((prev) =>
                        prev.map((d) => (d.id === selectedDrawing.id ? { ...d, color: c } : d))
                      )
                    }
                    className={`w-3.5 h-3.5 rounded-full border cursor-pointer ${
                      selectedDrawing.color === c ? 'scale-125 border-white' : 'border-transparent'
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>

              {/* Nudge / Move Controls (updates both screen pixels AND world prices for cross-device parity) */}
              <div className="flex items-center gap-1 pl-1.5 border-l border-white/[0.08]">
                <button
                  type="button"
                  data-testid="move-drawing-up-btn"
                  onClick={() =>
                    setDrawings((prev) =>
                      prev.map((d) => {
                        if (d.id !== selectedDrawing.id) return d;
                        const moved = translateDrawing(d, 0, -12);
                        const slice = candlesRef.current.slice(-60);
                        let span = 0;
                        if (slice.length > 0) {
                          let lo = Infinity;
                          let hi = -Infinity;
                          for (const c of slice) {
                            if (c.low < lo) lo = c.low;
                            if (c.high > hi) hi = c.high;
                          }
                          if (Number.isFinite(lo) && Number.isFinite(hi)) span = hi - lo;
                        }
                        if (!(span > 0)) span = Math.max(1e-5, Number(currentPrice || 1) * 0.002);
                        const chartH = Math.max(200, (chartContainerRef.current?.clientHeight || 460) - 40);
                        const priceDelta = (12 / chartH) * span;
                        const shiftPrice = (p?: number) =>
                          typeof p === 'number' && Number.isFinite(p) && p + priceDelta > 0
                            ? p + priceDelta
                            : p;
                        return {
                          ...moved,
                          startPrice: shiftPrice(moved.startPrice),
                          endPrice: shiftPrice(moved.endPrice),
                          controlPrice: shiftPrice(moved.controlPrice),
                          pointsWorld: moved.pointsWorld
                            ? moved.pointsWorld.map((pt) => ({
                                ...pt,
                                price: shiftPrice(pt.price) ?? pt.price,
                              }))
                            : undefined,
                        };
                      })
                    )
                  }
                  className="px-1.5 py-0.5 rounded bg-[#171B23] hover:bg-white/10 text-[10px] font-bold text-[#F5F7FA] cursor-pointer"
                  title="Move Drawing Up"
                >
                  ↑
                </button>
                <button
                  type="button"
                  data-testid="move-drawing-down-btn"
                  onClick={() =>
                    setDrawings((prev) =>
                      prev.map((d) => {
                        if (d.id !== selectedDrawing.id) return d;
                        const moved = translateDrawing(d, 0, 12);
                        const slice = candlesRef.current.slice(-60);
                        let span = 0;
                        if (slice.length > 0) {
                          let lo = Infinity;
                          let hi = -Infinity;
                          for (const c of slice) {
                            if (c.low < lo) lo = c.low;
                            if (c.high > hi) hi = c.high;
                          }
                          if (Number.isFinite(lo) && Number.isFinite(hi)) span = hi - lo;
                        }
                        if (!(span > 0)) span = Math.max(1e-5, Number(currentPrice || 1) * 0.002);
                        const chartH = Math.max(200, (chartContainerRef.current?.clientHeight || 460) - 40);
                        const priceDelta = (-12 / chartH) * span;
                        const shiftPrice = (p?: number) =>
                          typeof p === 'number' && Number.isFinite(p) && p + priceDelta > 0
                            ? p + priceDelta
                            : p;
                        return {
                          ...moved,
                          startPrice: shiftPrice(moved.startPrice),
                          endPrice: shiftPrice(moved.endPrice),
                          controlPrice: shiftPrice(moved.controlPrice),
                          pointsWorld: moved.pointsWorld
                            ? moved.pointsWorld.map((pt) => ({
                                ...pt,
                                price: shiftPrice(pt.price) ?? pt.price,
                              }))
                            : undefined,
                        };
                      })
                    )
                  }
                  className="px-1.5 py-0.5 rounded bg-[#171B23] hover:bg-white/10 text-[10px] font-bold text-[#F5F7FA] cursor-pointer"
                  title="Move Drawing Down"
                >
                  ↓
                </button>
              </div>

              {/* Re-Arm Same Tool for Continuous Drawing */}
              <button
                type="button"
                data-testid="rearm-drawing-tool-btn"
                onClick={() => handleSelectDrawingTool(selectedDrawing.type)}
                className="px-2 py-0.5 rounded bg-[#22C55E] text-white font-bold text-[10px] flex items-center gap-1 cursor-pointer"
                title="Arm tool to draw another instance"
              >
                <Copy className="w-3 h-3" />
                <span>Draw Again</span>
              </button>

              {/* Delete Selected Drawing */}
              <button
                type="button"
                data-testid="delete-selected-drawing-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  setDrawings((prev) => prev.filter((d) => d.id !== selectedDrawing.id));
                  setSelectedDrawingId(null);
                  window.setTimeout(() => flushPendingRemoteDrawingsSave(), 0);
                }}
                className="p-1 rounded bg-rose-500/20 hover:bg-rose-500/35 text-rose-400 hover:text-rose-200 border border-rose-500/40 cursor-pointer"
                title="Delete Selected Drawing"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Risk Barricade Warning (80% threshold) */}
          {riskBarricade.barricaded && !isBreached && (
            <div className="px-4 py-1.5 bg-[#171B23] border-b border-rose-500/40 flex items-center justify-between text-xs font-mono text-rose-300 z-20">
              <span className="flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-rose-400" />
                <strong>Live Risk Barricade Active</strong>: Account loss is at 80% threshold. Orders locked to protect funded capital.
              </span>
            </div>
          )}

          {/* Minimalist Live Symbol Selector & Quiet OHLC Inspector Bar */}
          {(() => {
            const safeCandleList = Array.isArray(candles) ? candles : [];
            const inspectedCandle =
              hoveredCandle || (safeCandleList.length > 0 ? safeCandleList[safeCandleList.length - 1] : null);
            if (!inspectedCandle || !Number.isFinite(inspectedCandle.open) || !Number.isFinite(inspectedCandle.close)) {
              return null;
            }
            const isBull = inspectedCandle.close >= inspectedCandle.open;
            const changeAbs = inspectedCandle.close - inspectedCandle.open;
            const changePct =
              inspectedCandle.open !== 0
                ? (changeAbs / inspectedCandle.open) * 100
                : 0;
            const assetSym = String(selectedAsset?.symbol || 'EUR/USD (OTC)');
            const tvResolved = resolveTradingViewSymbol(
              assetSym,
              selectedAsset?.category || 'Forex'
            );
            const cleanSymbol = assetSym.replace(/\s*\(OTC\)/i, '');
            return (
              <div
                data-testid="chart-ohlc-bar"
                style={{ contain: 'layout paint' }}
                className="absolute top-[42px] left-2 md:top-[48px] md:left-3 z-20 px-1.5 py-0.5 md:px-2.5 md:py-1 rounded-md bg-transparent md:bg-[#0B0D10]/88 md:border md:border-white/[0.06] flex flex-col gap-1 font-mono text-[10px] md:text-[10.5px] select-none"
              >
                <div className="flex items-center gap-1.5 md:gap-2.5">
                  <button
                    type="button"
                    data-testid="tv-chart-symbol-selector-btn"
                    onClick={() => {
                      soundEngine.playUiClick();
                      setIsAssetModalOpen(true);
                    }}
                    title="Switch Market (Forex, Crypto, Stocks, Commodities)"
                    className="font-semibold text-[#E5E7EB] flex items-center gap-1 hover:text-white transition-colors cursor-pointer pointer-events-auto"
                  >
                    <span data-testid="tv-chart-active-symbol">
                      <span className="md:hidden">{cleanSymbol}</span>
                      <span className="hidden md:inline">{selectedAsset.symbol}</span>
                    </span>
                    <span
                      data-testid="tv-chart-resolved-symbol"
                      className="text-[8.5px] text-[#6E7681] font-medium hidden md:inline"
                    >
                      {tvResolved.tvSymbol}
                    </span>
                    <span
                      data-testid="tv-chart-category-badge"
                      className="sr-only"
                    >
                      {tvResolved.marketCategory}
                    </span>
                    <span className="text-[9.5px] text-[#8B94A3] font-medium">
                      · {timeframe}
                    </span>
                    <ChevronDown className="w-3 h-3 text-[#6E7681]" />
                  </button>
                  <span className="text-[#6E7681] pointer-events-none hidden sm:inline tabular-nums">
                    O{' '}
                    <strong className={isBull ? 'text-[#1ECB7B] font-semibold' : 'text-[#F6465D] font-semibold'}>
                      {safeFormatFixed(inspectedCandle?.open, selectedAsset?.pipDecimals ?? 5, '--')}
                    </strong>
                  </span>
                  <span className="text-[#6E7681] pointer-events-none hidden sm:inline tabular-nums">
                    H{' '}
                    <strong className={isBull ? 'text-[#1ECB7B] font-semibold' : 'text-[#F6465D] font-semibold'}>
                      {safeFormatFixed(inspectedCandle?.high, selectedAsset?.pipDecimals ?? 5, '--')}
                    </strong>
                  </span>
                  <span className="text-[#6E7681] pointer-events-none hidden sm:inline tabular-nums">
                    L{' '}
                    <strong className={isBull ? 'text-[#1ECB7B] font-semibold' : 'text-[#F6465D] font-semibold'}>
                      {safeFormatFixed(inspectedCandle?.low, selectedAsset?.pipDecimals ?? 5, '--')}
                    </strong>
                  </span>
                  <span className="text-[#6E7681] pointer-events-none tabular-nums">
                    C{' '}
                    <strong className={isBull ? 'text-[#1ECB7B] font-semibold' : 'text-[#F6465D] font-semibold'}>
                      {safeFormatFixed(inspectedCandle?.close, selectedAsset?.pipDecimals ?? 5, '--')}
                    </strong>
                  </span>
                  <button
                    type="button"
                    data-testid="mobile-ohlc-toggle-btn"
                    onClick={() => {
                      soundEngine.playUiClick();
                      setIsMobileOhlcExpanded((prev) => !prev);
                    }}
                    className="sm:hidden inline-flex items-center gap-0.5 px-1.5 py-[2px] rounded bg-[#141821]/85 border border-white/10 text-[9px] text-[#9BA3AF] hover:text-white cursor-pointer"
                  >
                    <span>OHLC</span>
                    <ChevronDown
                      className={`w-2.5 h-2.5 transition-transform duration-150 ${
                        isMobileOhlcExpanded ? 'rotate-180 text-white' : ''
                      }`}
                    />
                  </button>
                  <span
                    className={`font-medium hidden md:inline pointer-events-none tabular-nums ${
                      isBull ? 'text-[#1ECB7B]/90' : 'text-[#F6465D]/90'
                    }`}
                  >
                    {Number.isFinite(changePct) && changePct >= 0 ? '+' : ''}
                    {safeFormatFixed(changePct, 2, '0.00')}%
                  </span>
                </div>
                {isMobileOhlcExpanded && (
                  <div
                    data-testid="mobile-ohlc-expanded-values"
                    className="sm:hidden inline-flex items-center gap-1.5 px-1.5 py-[2px] rounded bg-[#0d1016]/95 border border-white/10 text-[9px] tabular-nums w-fit"
                  >
                    <span className="text-[#6E7681]">
                      O <strong className={isBull ? 'text-[#1ECB7B]' : 'text-[#F6465D]'}>{safeFormatFixed(inspectedCandle?.open, selectedAsset?.pipDecimals ?? 5, '--')}</strong>
                    </span>
                    <span className="text-[#6E7681]">
                      H <strong className={isBull ? 'text-[#1ECB7B]' : 'text-[#F6465D]'}>{safeFormatFixed(inspectedCandle?.high, selectedAsset?.pipDecimals ?? 5, '--')}</strong>
                    </span>
                    <span className="text-[#6E7681]">
                      L <strong className={isBull ? 'text-[#1ECB7B]' : 'text-[#F6465D]'}>{safeFormatFixed(inspectedCandle?.low, selectedAsset?.pipDecimals ?? 5, '--')}</strong>
                    </span>
                  </div>
                )}
              </div>
            );
          })()}

          {/* Official TradingView Lightweight Charts Area with Live Trade Overlays */}
          <div
            ref={chartContainerRef}
            data-testid="otc-chart-container"
            className="tradingview-chart-container tv-chart-container flex-1 min-h-0 relative w-full select-none overflow-hidden hw-accelerate gpu-accelerated"
            style={{
              touchAction: 'pan-x pan-y pinch-zoom',
              WebkitOverflowScrolling: 'touch',
              willChange: 'transform',
              transform: 'translateZ(0)',
            }}
          >
            <ScopedErrorBoundary
              scope="Chart"
              resetKeys={[selectedAsset?.symbol, timeframe, chartType]}
              diagnosticContext={{
                accountMode: effectiveAccount?.accountType || effectiveAccount?.tier || 'unknown',
                timezone: userTimezone,
              }}
              fallbackClassName="h-full min-h-[220px]"
            >
              <LightweightTradingChart
                asset={selectedAsset}
                candles={
                  candlesAssetSymbol === selectedAsset.symbol && candlesTimeframe === timeframe
                    ? candles
                    : []
                }
                currentPrice={currentPrice}
                liveTargetPriceRef={targetPriceRef}
                resyncVersion={chartResyncVersion}
                timeframe={timeframe}
                chartType={chartType}
                activeTrades={activeTrades}
                tradeResultOverlay={tradeResultOverlay}
                indicators={indicators}
                onRemoveIndicator={handleRemoveIndicator}
                zoomLevel={zoomLevel}
                tradeDurationSeconds={effectiveChartDurationSeconds}
                clockExpiryLabel={expiryMode === 'time' ? clockExpiryDisplayHHMM : null}
                onHoverCandle={setHoveredCandle}
                drawings={drawings}
                activeDrawingTool={activeDrawingTool}
                drawingColor={drawingColor}
                drawingWidth={drawingWidth}
                drawingLineStyle={drawingLineStyle}
                selectedDrawingId={selectedDrawingId}
                onSelectDrawing={setSelectedDrawingId}
                onAddDrawing={handleAddNewDrawing}
                onUpdateDrawing={handleUpdateDrawing}
                onCompleteDrawingTool={() => setActiveDrawingTool('none')}
                onLoadMoreHistory={handleLoadMoreHistory}
                onZoomOut={() => {
                  soundEngine.playUiClick();
                  setZoomLevel((prev) => Number(Math.max(0.2, prev - 0.18).toFixed(2)));
                }}
                onZoomIn={() => {
                  soundEngine.playUiClick();
                  setZoomLevel((prev) => Number(Math.min(3.5, prev + 0.22).toFixed(2)));
                }}
                onResetView={() => {
                  soundEngine.playUiClick();
                  setPanOffset(0);
                  setZoomLevel(1);
                }}
              />
            </ScopedErrorBoundary>

            {/* Minimal Bottom-Left Vertical Chart Control Stack (Timeframe, Chart Type, Indicators, Drawing Tools) */}
            <div
              data-testid="chart-floating-left-controls"
              className="absolute bottom-7 left-2.5 sm:bottom-8 sm:left-3 z-25 flex flex-col items-start gap-1.5 select-none"
            >
              {/* 1. Timeframe Selector Pill */}
              <div className="relative">
                <button
                  type="button"
                  data-testid="chart-timeframe-btn"
                  onClick={() => {
                    soundEngine.playUiClick();
                    setMobileToolbarPopover((prev) => (prev === 'timeframe' ? 'none' : 'timeframe'));
                  }}
                  className={`w-8 h-8 sm:w-9 sm:h-8 rounded-lg border font-mono text-[11px] font-bold flex items-center justify-center transition-colors cursor-pointer ${
                    mobileToolbarPopover === 'timeframe'
                      ? 'bg-[#262B34] border-white/25 text-white'
                      : 'bg-[#13161C]/92 hover:bg-[#1E222A] border-white/[0.09] text-[#E5E7EB]'
                  }`}
                  title={`Timeframe: ${timeframe}`}
                >
                  {timeframe}
                </button>
                {mobileToolbarPopover === 'timeframe' && (
                  <div
                    data-testid="chart-timeframe-popover"
                    style={{ contain: 'layout paint' }}
                    className="absolute left-full bottom-0 ml-2 p-1.5 rounded-lg bg-[#11141A] border border-white/[0.12] shadow-lg flex items-center gap-1 z-40"
                  >
                    {(['5s', '15s', '30s', '1m', '5m', '15m'] as Timeframe[]).map((tf) => (
                      <button
                        key={tf}
                        type="button"
                        data-testid={`chart-timeframe-option-${tf}`}
                        onClick={() => {
                          soundEngine.playUiClick();
                          handleSelectTimeframe(tf);
                          setMobileToolbarPopover('none');
                        }}
                        className={`px-2 py-1 rounded-md font-mono text-[11px] font-bold transition-colors cursor-pointer ${
                          timeframe === tf
                            ? 'bg-[#F5F7FA] text-[#090B0E]'
                            : 'text-[#9BA3AF] hover:text-white hover:bg-white/[0.08]'
                        }`}
                      >
                        {tf}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* 2. Chart Type Selector */}
              <div className="relative">
                <button
                  type="button"
                  data-testid="mobile-chart-type-btn"
                  onClick={() => {
                    soundEngine.playUiClick();
                    setMobileToolbarPopover((prev) => (prev === 'chartType' ? 'none' : 'chartType'));
                  }}
                  className={`w-8 h-8 sm:w-9 sm:h-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                    mobileToolbarPopover === 'chartType'
                      ? 'bg-[#262B34] border-white/25 text-white'
                      : 'bg-[#13161C]/92 hover:bg-[#1E222A] border-white/[0.09] text-[#D1D5DB] hover:text-white'
                  }`}
                  title={`Chart Type: ${chartType}`}
                >
                  {chartType === 'line' ? (
                    <LineChart className="w-4 h-4" />
                  ) : (
                    <svg className="w-4 h-4" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M6.5 3.5v2.5M6.5 13v3.5" />
                      <rect x="4.5" y="6" width="4" height="7" rx="0.8" />
                      <path d="M13.5 4.5v3M13.5 13.5v3" />
                      <rect x="11.5" y="7.5" width="4" height="6" rx="0.8" />
                    </svg>
                  )}
                </button>
                {mobileToolbarPopover === 'chartType' && (
                  <div
                    data-testid="chart-type-floating-popover"
                    style={{ contain: 'layout paint' }}
                    className="absolute left-full bottom-0 ml-2 w-36 p-1.5 rounded-lg bg-[#11141A] border border-white/[0.12] shadow-lg space-y-1 z-40 font-mono"
                  >
                    {(
                      [
                        { id: 'candles', label: 'Candles' },
                        { id: 'heikin-ashi', label: 'Heikin-Ashi' },
                        { id: 'line', label: 'Area / Line' },
                        { id: 'bars', label: 'OHLC Bars' },
                      ] as { id: ChartType; label: string }[]
                    ).map((ct) => (
                      <button
                        key={ct.id}
                        type="button"
                        onClick={() => {
                          soundEngine.playUiClick();
                          setChartType(ct.id);
                          setMobileToolbarPopover('none');
                        }}
                        className={`w-full px-2.5 py-1.5 rounded-md text-[11px] font-semibold text-left flex items-center justify-between transition-colors cursor-pointer ${
                          chartType === ct.id
                            ? 'bg-[#F5F7FA] text-[#090B0E]'
                            : 'text-[#D1D5DB] hover:text-white hover:bg-white/[0.08]'
                        }`}
                      >
                        <span>{ct.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* 3. Technical Indicators Overlay Button */}
              <button
                type="button"
                data-testid="mobile-chart-indicators-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  setMobileToolbarPopover('none');
                  setIsIndicatorModalOpen(true);
                }}
                className="relative w-8 h-8 sm:w-9 sm:h-8 rounded-lg bg-[#13161C]/92 hover:bg-[#1E222A] border border-white/[0.09] flex items-center justify-center text-[#D1D5DB] hover:text-white transition-colors cursor-pointer"
                title="Technical Indicators"
              >
                <Radio className="w-4 h-4" />
                {hasActiveIndicators(indicators) && (
                  <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[#1ECB7B]" />
                )}
              </button>

              {/* 4. Drawing Tools Button */}
              <button
                type="button"
                data-testid="mobile-chart-tools-btn"
                onClick={() => {
                  soundEngine.playUiClick();
                  setMobileToolbarPopover('none');
                  setIsDrawingDrawerOpen((prev) => !prev);
                }}
                className={`relative w-8 h-8 sm:w-9 sm:h-8 rounded-lg border flex items-center justify-center transition-colors cursor-pointer ${
                  isDrawingDrawerOpen || activeDrawingTool !== 'none'
                    ? 'bg-[#1ECB7B]/20 border-[#1ECB7B]/50 text-[#1ECB7B]'
                    : 'bg-[#13161C]/92 hover:bg-[#1E222A] border-white/[0.09] text-[#D1D5DB] hover:text-white'
                }`}
                title="Drawing Tools"
              >
                <PenTool className="w-3.5 h-3.5" />
                {drawings.length > 0 && (
                  <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-[#1ECB7B]" />
                )}
              </button>
            </div>

            {/* Sleek floating notification pill when trade is opened (desktop; mobile uses inline dock banner) */}
            {tradeSuccess && (
              <div
                data-testid="chart-trade-opened-toast"
                className="hidden md:flex absolute top-2.5 left-1/2 -translate-x-1/2 max-w-md z-30 items-center gap-2 px-3 py-1.5 rounded-lg bg-[#1ECB7B] text-[#060709] font-sans text-xs font-semibold shadow-lg border border-white/20 animate-in fade-in slide-in-from-top-2 duration-200"
              >
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-slate-950" />
                <span className="truncate">{tradeSuccess}</span>
                <button
                  type="button"
                  onClick={() => setTradeSuccess(null)}
                  className="ml-1 sm:ml-1.5 p-0.5 rounded hover:bg-black/15 text-slate-950/70 hover:text-slate-950 cursor-pointer transition-colors shrink-0"
                  aria-label="Close notification"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Interactive Chart Trade History Marker Tooltip (Hover / Click on Green/Red Execution & Settlement Dots) */}
            {showHistoryOverlay && activeInspectedMarker && (
              <div
                data-testid="chart-trade-history-tooltip"
                style={{
                  left: `${Math.max(16, Math.min(520, activeInspectedMarker.x - 130))}px`,
                  top: `${Math.max(58, Math.min(340, activeInspectedMarker.y + 16))}px`,
                  contain: 'layout paint',
                }}
                className="absolute z-30 w-72 rounded-xl bg-[#11141A] border border-white/15 shadow-lg p-3 font-mono text-xs text-[#F5F7FA]"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="flex items-center justify-between gap-2 pb-2 mb-2 border-b border-white/[0.08]">
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`w-2.5 h-2.5 rounded-full ${
                        activeInspectedMarker.isWin ? 'bg-[#00e676]' : 'bg-[#ff334b]'
                      }`}
                    />
                    <span
                      data-testid="tooltip-point-type"
                      className="text-[10px] font-bold uppercase tracking-wider text-white"
                    >
                      {activeInspectedMarker.pointType === 'execution'
                        ? 'Execution Dot'
                        : 'Settlement Dot'}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                        activeInspectedMarker.isWin
                          ? 'bg-[#00e676]/20 text-[#00e676] border border-[#00e676]/40'
                          : 'bg-[#ff334b]/20 text-[#ff334b] border border-[#ff334b]/40'
                      }`}
                    >
                      {activeInspectedMarker.isWin ? 'WON' : 'LOST'}
                    </span>
                  </div>
                  <button
                    type="button"
                    aria-label="Close trade marker tooltip"
                    onClick={() => {
                      setHoveredTradeMarker(null);
                      setSelectedTradeMarker(null);
                    }}
                    className="p-0.5 rounded hover:bg-[#171B23] text-[#9BA3AF] hover:text-white cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="flex items-center justify-between text-[11px] mb-2">
                  <span className="font-bold text-white">{activeInspectedMarker.asset}</span>
                  <span
                    className={`font-bold ${
                      activeInspectedMarker.direction === 'CALL'
                        ? 'text-[#00e676]'
                        : 'text-[#ff334b]'
                    }`}
                  >
                    {activeInspectedMarker.direction === 'CALL' ? '▲ BUY (CALL)' : '▼ SELL (PUT)'} • $
                    {safeFormatFixed(activeInspectedMarker?.investment, 2, '0.00')}
                  </span>
                </div>

                <div className="space-y-1.5 bg-[#0B0D10] rounded-lg p-2 border border-white/[0.08] text-[10px]">
                  <div
                    className={`flex items-center justify-between p-1 rounded ${
                      activeInspectedMarker.pointType === 'execution'
                        ? 'bg-[#171B23] border border-white/15 text-white font-bold'
                        : 'text-[#9BA3AF]'
                    }`}
                  >
                    <span>● Executed ({formatTimeHHMM(activeInspectedMarker.startTime, userTimezone)}):</span>
                    <span className="font-bold text-[#F5F7FA]">
                      {safeFormatFixed(activeInspectedMarker?.strikePrice, selectedAsset?.pipDecimals ?? 5, '--')}
                    </span>
                  </div>
                  <div
                    className={`flex items-center justify-between p-1 rounded ${
                      activeInspectedMarker.pointType === 'settlement'
                        ? 'bg-[#171B23] border border-white/15 text-white font-bold'
                        : 'text-[#9BA3AF]'
                    }`}
                  >
                    <span>◉ Settled ({formatTimeHHMM(activeInspectedMarker.endTime, userTimezone)}):</span>
                    <span className="font-bold text-[#F5F7FA]">
                      {safeFormatFixed(activeInspectedMarker?.closePrice, selectedAsset?.pipDecimals ?? 5, '--')}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between mt-2.5 pt-2 border-t border-white/[0.08]">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      data-testid="switch-marker-point-btn"
                      onClick={() => {
                        const targetType =
                          activeInspectedMarker.pointType === 'execution'
                            ? 'settlement'
                            : 'execution';
                        const partner = tradeMarkersRef.current.find(
                          (m) =>
                            m.tradeId === activeInspectedMarker.tradeId &&
                            m.pointType === targetType
                        );
                        if (partner) {
                          setSelectedTradeMarker(partner);
                        }
                      }}
                      className="px-2 py-0.5 rounded bg-[#171B23] hover:bg-white/10 text-[9px] font-bold text-[#F5F7FA] border border-white/[0.12] cursor-pointer"
                    >
                      View {activeInspectedMarker.pointType === 'execution' ? 'Settlement' : 'Execution'} Dot
                    </button>
                  </div>
                  <div
                    data-testid="tooltip-net-pnl"
                    className={`text-xs font-bold ${
                      activeInspectedMarker.isWin ? 'text-[#22C55E]' : 'text-[#F43F5E]'
                    }`}
                  >
                    {formatInlineTradeResultBadge(
                      activeInspectedMarker.isWin,
                      activeInspectedMarker.pnl,
                      activeInspectedMarker.investment
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Snap back to Live button when panned backwards */}
            {panOffset > 0 && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  soundEngine.playUiClick();
                  setPanOffset(0);
                }}
                className="absolute top-16 right-20 z-20 px-3 py-1.5 rounded-xl bg-[#22C55E] text-white font-bold text-xs font-mono flex items-center gap-1.5 shadow-xl hover:bg-[#16A34A] cursor-pointer transition-all"
              >
                <RotateCcw className="w-3.5 h-3.5 stroke-[2.5]" />
                <span>Snap to Live Chart</span>
              </button>
            )}

            {/* Chart controls removed per user request */}



            {/* COMPACT NON-BLOCKING BREACH STATUS INDICATOR */}
            {(isBreached || terminalBreachNotice) && (
              <div className="absolute top-3 left-3 z-30">
                <BreachStatusBadge
                  isSoft={isBreached ? isSoftBreached : Boolean(terminalBreachNotice?.isSoft)}
                  accountLabel={
                    isBreached
                      ? resolveBreachAccountLabel(account)
                      : terminalBreachNotice?.accountLabel
                  }
                  reason={
                    isBreached
                      ? fundedWalletBreachState?.breachReason ||
                        resolveBreachReasonText(account, isSoftBreached)
                      : terminalBreachNotice?.reason || 'Account breached due to rule violation.'
                  }
                  countdownText={
                    isSoftBreached
                      ? `${Math.floor(softResetSecondsRemaining / 3600)
                          .toString()
                          .padStart(2, '0')}:${Math.floor(
                          (softResetSecondsRemaining % 3600) / 60
                        )
                          .toString()
                          .padStart(2, '0')}:${(softResetSecondsRemaining % 60)
                          .toString()
                          .padStart(2, '0')}`
                      : undefined
                  }
                  onDismiss={
                    !isBreached && terminalBreachNotice
                      ? () => setTerminalBreachNotice(null)
                      : undefined
                  }
                />
              </div>
            )}
          </div>

        </div>

        {isMobileViewport && (
          <TimeTimerSelectorPopover
            isOpen={isTimeSelectorOpen}
            onClose={() => setIsTimeSelectorOpen(false)}
            duration={duration}
            expiryMode={expiryMode}
            clockExpiryMs={resolvedClockExpiryMs}
            syncedNowMs={clockBoundaryNowMs}
            userTimezone={userTimezone}
            onChangeExpiryMode={handleChangeExpiryMode}
            onChangeDuration={(sec: number) => handleSelectDuration(sec)}
            onSelectClockExpiry={(ms: number) => {
              setClockBoundaryNowMs(getSynchronizedNowMs());
              setClockExpiryMs(ms);
            }}
            onSelectClockInterval={handleSelectClockInterval}
            isFundedRestricted={false}
            onNotifyViolation={(msg) => {
              soundEngine.playTradeLoss();
              setTradeError(msg);
            }}
          />
        )}
        {/* 4. DESKTOP MINIMALIST MATTE-DARK ORDER EXECUTION & TRADES PANEL */}
        <div
          data-testid="quotex-right-panel"
          className="hidden md:flex w-full md:w-[278px] lg:w-[292px] bg-[#090b0f] border-t md:border-t-0 md:border-l border-white/10 flex-col shrink-0 z-10 md:overflow-hidden"
        >
          <div className="px-3 py-2.5 space-y-2.5 md:px-3.5 md:pt-3 md:pb-2.5 md:space-y-3 shrink-0">
            {/* 1. Compact Asset Selector & Pending Toggle */}
            <div className="pb-2.5 md:pb-3 border-b border-white/[0.08] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  data-testid="open-asset-modal-btn"
                  onClick={() => {
                    soundEngine.playUiClick();
                    setIsAssetModalOpen(true);
                  }}
                  className="flex items-center gap-2 text-left hover:opacity-90 transition-opacity duration-200 cursor-pointer min-w-0"
                >
                  <AssetFlagIcon
                    symbol={selectedAsset.symbol}
                    category={selectedAsset.category}
                    flagEmoji={selectedAsset.flag}
                    size="xs"
                  />
                  <span className="font-semibold text-white text-[13px] tracking-tight whitespace-nowrap truncate">
                    {selectedAsset.symbol}
                  </span>
                  <span className="text-[12.5px] font-mono font-semibold text-[#1ECB7B] shrink-0 tabular-nums">
                    {selectedAsset.payout}%
                  </span>
                  <ChevronDown className="w-3.5 h-3.5 text-[#8B94A3] shrink-0" />
                </button>

                {/* Minimalist Pending Toggle Switch */}
                <button
                  type="button"
                  data-testid="pending-trade-toggle"
                  role="switch"
                  aria-checked={pendingOrderEnabled}
                  onClick={() => {
                    soundEngine.playUiClick();
                    if (!pendingOrderEnabled && !pendingTriggerPrice) {
                      setPendingTriggerPrice(
                        safeFormatFixed(currentPrice, selectedAsset?.pipDecimals ?? 5, '0')
                      );
                    }
                    setPendingOrderEnabled(!pendingOrderEnabled);
                  }}
                  className="flex items-center gap-2 shrink-0 cursor-pointer group"
                  title="Toggle Pending Trade Execution"
                >
                  <span className="text-[12px] font-medium text-[#8B94A3] group-hover:text-white transition-colors duration-200">
                    Pending
                  </span>
                  <span
                    className={`relative inline-flex items-center w-9 h-5 rounded-full border transition-colors duration-200 ${
                      pendingOrderEnabled
                        ? 'bg-[#16B978]/25 border-[#1ECB7B]/70'
                        : 'bg-[#0e1218] border-white/15 group-hover:border-white/25'
                    }`}
                  >
                    <span
                      className={`w-3.5 h-3.5 rounded-full transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                        pendingOrderEnabled
                          ? 'translate-x-[18px] bg-[#1ECB7B]'
                          : 'translate-x-[3px] border border-white/55 bg-transparent'
                      }`}
                    />
                  </span>
                </button>
              </div>

              {pendingOrderEnabled && (
                <div className="pt-2 border-t border-white/[0.07] flex items-center justify-between gap-2 font-mono text-[11px]">
                  <span className="text-[#8B94A3]">Trigger Price</span>
                  <input
                    type="text"
                    aria-label="Pending Trigger Price"
                    value={pendingTriggerPrice}
                    onChange={(e) => setPendingTriggerPrice(e.target.value)}
                    className="w-28 px-2 py-1 rounded-md bg-[#0d1016] border border-white/15 text-white text-right font-semibold text-[11.5px] tabular-nums focus:outline-none focus:border-[#1ECB7B]"
                  />
                </div>
              )}
            </div>

            {/* 2. Streamlined Timer / Fixed Clock Expiry Section */}
            <div className="relative pb-3 border-b border-white/[0.08]">
              <div className="flex items-center justify-between mb-1.5">
                <span
                  data-testid="expiry-mode-label"
                  className="text-[12px] font-medium text-[#9BA3AF]"
                >
                  {expiryMode === 'timer' ? 'Timer' : 'Time'}
                </span>
                <button
                  type="button"
                  data-testid="switch-time-btn"
                  onClick={() => {
                    soundEngine.playUiClick();
                    handleToggleExpiryMode();
                  }}
                  className="text-[11.5px] font-medium text-[#8B94A3] hover:text-white cursor-pointer transition-colors duration-200"
                >
                  {expiryMode === 'timer' ? 'Switch Time' : 'Switch Timer'}
                </button>
              </div>

              <div className="h-9.5 flex items-center justify-between bg-[#0d1016] border border-white/10 rounded-lg px-1.5 mb-2">
                <button
                  type="button"
                  data-testid="time-step-down-btn"
                  onClick={() => handleStepDuration('down')}
                  className="w-7 h-7 rounded-md bg-[#161b24] hover:bg-[#1e2531] text-[#E5E7EB] hover:text-white font-medium text-sm flex items-center justify-center cursor-pointer transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95"
                  title={
                    expiryMode === 'time' ? 'Previous Fixed Clock Slot' : 'Decrease Expiry Time'
                  }
                  aria-label="Decrease Expiry Time"
                >
                  −
                </button>
                <button
                  type="button"
                  data-testid="quotex-time-display"
                  data-expiry-mode={expiryMode}
                  data-clock-expiry-ms={expiryMode === 'time' ? String(resolvedClockExpiryMs) : ''}
                  onClick={() => {
                    soundEngine.playUiClick();
                    setIsTimeSelectorOpen((prev) => !prev);
                  }}
                  className="flex-1 mx-1.5 h-7 rounded-md hover:bg-white/[0.04] text-center font-mono font-semibold text-white text-[14.5px] tracking-wider tabular-nums cursor-pointer transition-colors flex items-center justify-center"
                  title={
                    expiryMode === 'time'
                      ? `Fixed UTC Clock Expiry (${clockExpiryDisplayHHMM}) — click to pick slot`
                      : 'Click to open Custom Time & Timer Selector (5s – 4h)'
                  }
                >
                  {expiryMode === 'timer' ? formatTimerDisplay(duration) : clockExpiryDisplayHHMM}
                </button>
                <button
                  type="button"
                  data-testid="time-step-up-btn"
                  onClick={() => handleStepDuration('up')}
                  className="w-7 h-7 rounded-md bg-[#161b24] hover:bg-[#1e2531] text-[#E5E7EB] hover:text-white font-medium text-sm flex items-center justify-center cursor-pointer transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95"
                  title={expiryMode === 'time' ? 'Next Fixed Clock Slot' : 'Increase Expiry Time'}
                  aria-label="Increase Expiry Time"
                >
                  +
                </button>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {expiryMode === 'time'
                  ? CLOCK_QUICK_PRESETS.map((p) => {
                      const isActive = activeClockIntervalSeconds === p.intervalSeconds;
                      return (
                        <button
                          key={p.label}
                          type="button"
                          data-testid={`quick-clock-${p.label}`}
                          onClick={() => {
                            soundEngine.playUiClick();
                            handleSelectClockInterval(p.intervalSeconds);
                          }}
                          className={`h-7 rounded-md border font-mono text-[11px] tabular-nums cursor-pointer transition-[transform,opacity,colors] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.97] flex items-center justify-center ${
                            isActive
                              ? 'bg-sky-400/15 border-sky-300/70 text-sky-300 font-semibold'
                              : 'bg-[#0d1016] border-white/10 text-[#9BA3AF] hover:text-white hover:border-white/20 font-medium'
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })
                  : [
                      { label: '5s', val: 5 },
                      { label: '30s', val: 30 },
                      { label: '1m', val: 60 },
                      { label: '5m', val: 300 },
                    ].map((p) => {
                      const isActive = duration === p.val;
                      return (
                        <button
                          key={p.val}
                          type="button"
                          data-testid={`quick-duration-${p.val}s`}
                          onClick={() => {
                            soundEngine.playUiClick();
                            handleSelectDuration(p.val);
                          }}
                          className={`h-7 rounded-md border font-mono text-[11px] tabular-nums cursor-pointer transition-[transform,opacity,colors] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.97] flex items-center justify-center ${
                            isActive
                              ? 'bg-[#1ECB7B]/12 border-[#1ECB7B]/75 text-[#1ECB7B] font-semibold'
                              : 'bg-[#0d1016] border-white/10 text-[#9BA3AF] hover:text-white hover:border-white/20 font-medium'
                          }`}
                        >
                          {p.label}
                        </button>
                      );
                    })}
              </div>

              {!isMobileViewport && (
                <TimeTimerSelectorPopover
                  isOpen={isTimeSelectorOpen}
                  onClose={() => setIsTimeSelectorOpen(false)}
                  duration={duration}
                  expiryMode={expiryMode}
                  clockExpiryMs={resolvedClockExpiryMs}
                  syncedNowMs={clockBoundaryNowMs}
                  userTimezone={userTimezone}
                  onChangeExpiryMode={handleChangeExpiryMode}
                  onChangeDuration={(sec: number) => handleSelectDuration(sec)}
                  onSelectClockExpiry={(ms: number) => {
                    setClockBoundaryNowMs(getSynchronizedNowMs());
                    setClockExpiryMs(ms);
                  }}
                  onSelectClockInterval={handleSelectClockInterval}
                  isFundedRestricted={false}
                  onNotifyViolation={(msg) => {
                    soundEngine.playTradeLoss();
                    setTradeError(msg);
                  }}
                />
              )}
            </div>

            {/* 3. Streamlined Investment Section */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[12px] font-medium text-[#9BA3AF]">Investment</span>
                <span
                  data-testid="terminal-max-risk-label"
                  className="text-[11.5px] font-medium text-[#8B94A3] font-mono tabular-nums"
                >
                  {isPersonalLiveAccount(effectiveAccount) || isDemoAccount(effectiveAccount)
                    ? `Max $${MAX_SINGLE_TRADE_INVESTMENT_USD.toLocaleString()}`
                    : `Max $${Math.min(
                        MAX_SINGLE_TRADE_INVESTMENT_USD,
                        ((effectiveAccount?.initialBalance || effectiveAccount?.size || 10000) *
                          (effectiveAccount?.maxRiskPerTradePercent || 2)) /
                          100
                      ).toLocaleString(undefined, { maximumFractionDigits: 0 })}`}
                </span>
              </div>

              <div
                className={`h-9.5 flex items-center justify-between bg-[#0d1016] border rounded-lg px-1.5 mb-2 transition-colors ${
                  effectiveInvestment > MAX_SINGLE_TRADE_INVESTMENT_USD
                    ? 'border-rose-500/70'
                    : 'border-white/10 focus-within:border-white/25'
                }`}
              >
                <button
                  type="button"
                  data-testid="investment-step-down-btn"
                  onClick={() => {
                    soundEngine.playUiClick();
                    handleChangeInvestmentAmount(Math.max(1, investment - (investment <= 10 ? 1 : 10)));
                  }}
                  className="w-7 h-7 rounded-md bg-[#161b24] hover:bg-[#1e2531] text-[#E5E7EB] hover:text-white font-medium text-sm flex items-center justify-center cursor-pointer transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95"
                  title="Decrease Investment"
                  aria-label="Decrease Investment"
                >
                  −
                </button>

                <div className="flex-1 flex items-center justify-center font-mono font-semibold text-white text-[14.5px] tabular-nums">
                  <button
                    type="button"
                    data-testid="switch-investment-btn"
                    onClick={() => {
                      soundEngine.playUiClick();
                      if (investmentMode === 'usd') {
                        setInvestmentMode('percent');
                        setInvestment(2);
                      } else {
                        setInvestmentMode('usd');
                        setInvestment(50);
                      }
                    }}
                    title={`Switch stake unit (${investmentMode === 'usd' ? '$ → %' : '% → $'})`}
                    className="text-white hover:text-[#1ECB7B] transition-colors cursor-pointer select-none"
                  >
                    {investmentMode === 'usd' ? '$' : ''}
                  </button>
                  <input
                    aria-label="Investment Amount"
                    data-testid="investment-amount-input"
                    type="number"
                    min={1}
                    max={investmentMode === 'usd' ? MAX_SINGLE_TRADE_INVESTMENT_USD : 100}
                    value={investment}
                    onChange={(e) => handleChangeInvestmentAmount(Number(e.target.value))}
                    style={{ width: `${Math.max(2, String(investment).length + 0.5)}ch` }}
                    className="bg-transparent text-center focus:outline-none font-mono font-semibold text-white tabular-nums [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                  {investmentMode === 'percent' && (
                    <button
                      type="button"
                      onClick={() => {
                        soundEngine.playUiClick();
                        setInvestmentMode('usd');
                        setInvestment(50);
                      }}
                      title="Switch back to USD"
                      className="text-white hover:text-[#1ECB7B] transition-colors cursor-pointer select-none ml-0.5"
                    >
                      %
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  data-testid="investment-step-up-btn"
                  onClick={() => {
                    soundEngine.playUiClick();
                    const step = investment < 10 ? 1 : investment < 100 ? 10 : 100;
                    const nextVal = investment + step;
                    if (investmentMode === 'usd' && nextVal > MAX_SINGLE_TRADE_INVESTMENT_USD) {
                      setInvestment(MAX_SINGLE_TRADE_INVESTMENT_USD);
                      setTradeError(
                        `Per-Trade Risk Limit Exceeded: Maximum investment is $${MAX_SINGLE_TRADE_INVESTMENT_USD.toLocaleString()} per single trade across both Self-Capital and Funded accounts.`
                      );
                      return;
                    }
                    handleChangeInvestmentAmount(nextVal);
                  }}
                  className="w-7 h-7 rounded-md bg-[#161b24] hover:bg-[#1e2531] text-[#E5E7EB] hover:text-white font-medium text-sm flex items-center justify-center cursor-pointer transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-95"
                  title="Increase Investment (Max $5,000)"
                  aria-label="Increase Investment"
                >
                  +
                </button>
              </div>

              <div className="grid grid-cols-4 gap-1.5">
                {[10, 50, 500, 5000].map((amt) => {
                  const isActive = investmentMode === 'usd' && investment === amt;
                  return (
                    <button
                      key={amt}
                      type="button"
                      data-testid={`quick-investment-${amt}`}
                      onClick={() => {
                        soundEngine.playUiClick();
                        setInvestmentMode('usd');
                        handleChangeInvestmentAmount(amt);
                      }}
                      className={`h-7 rounded-md border font-mono text-[11px] tabular-nums cursor-pointer transition-[transform,opacity,colors] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.97] flex items-center justify-center ${
                        isActive
                          ? 'bg-[#1ECB7B]/12 border-[#1ECB7B]/75 text-[#1ECB7B] font-semibold'
                          : 'bg-[#0d1016] border-white/10 text-[#9BA3AF] hover:text-white hover:border-white/20 font-medium'
                      }`}
                    >
                      ${amt >= 1000 ? `${amt / 1000}k` : amt}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Compact Notification Banners */}
            {tradeError && (
              <div className="px-2.5 py-1.5 rounded-lg bg-rose-950/80 border border-rose-500/40 text-[10.5px] text-rose-200 flex items-start gap-1.5 font-mono">
                <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                <span>{tradeError}</span>
              </div>
            )}
            {tradeSuccess && (
              <div className="px-2.5 py-1.5 rounded-lg bg-emerald-950/80 border border-[#1ECB7B]/40 text-[10.5px] text-emerald-200 flex items-start gap-1.5 font-mono">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#1ECB7B] shrink-0 mt-0.5" />
                <span>{tradeSuccess}</span>
              </div>
            )}

            {/* 4. Crisp Buy / Payout / Sell Stack */}
            {hasNoAccount ? (
              <div className="p-2.5 rounded-lg bg-[#0d1016] border border-white/10 text-center space-y-1.5">
                <Lock className="w-4 h-4 text-[#1ECB7B] mx-auto" />
                <div className="font-semibold text-white text-[11px]">Trading Panel Locked</div>
                <p className="text-[10.5px] text-[#8B94A3] leading-tight">
                  Chart viewing unlocked. Choose a plan to trade.
                </p>
                <button
                  type="button"
                  data-testid="choose-plan-to-trade-btn"
                  onClick={() => onOpenChallengeModal?.()}
                  className="w-full h-9 rounded-lg bg-[#16B978] hover:bg-[#18CB84] text-white font-semibold text-xs cursor-pointer transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.985]"
                >
                  Choose a Plan to Trade
                </button>
              </div>
            ) : isSoftBreached ? (
              <div className="p-3 rounded-lg bg-[#0d1016] border border-white/10 flex flex-col items-center gap-2 text-center">
                <BreachStatusBadge
                  isSoft
                  align="right"
                  accountLabel={resolveBreachAccountLabel(account)}
                  reason={
                    fundedWalletBreachState?.breachReason ||
                    resolveBreachReasonText(account, true)
                  }
                />
                <span className="text-[10.5px] text-[#8B94A3]">Trading paused until reset</span>
              </div>
            ) : isHardBreached || isAccountCurrentlyBreached ? (
              <div
                data-testid="desktop-breached-lock-notice"
                className="p-3 rounded-lg bg-[#0d1016] border border-rose-500/35 flex flex-col items-center gap-2 text-center"
              >
                <BreachStatusBadge
                  align="right"
                  accountLabel={resolveBreachAccountLabel(account)}
                  reason={
                    fundedWalletBreachState?.breachReason ||
                    resolveBreachReasonText(account, false)
                  }
                />
                <span className="text-[10.5px] text-rose-300">Account breached — trading disabled</span>
                <div className="grid grid-cols-2 gap-1.5 w-full pt-0.5">
                  <button
                    type="button"
                    disabled
                    data-testid="quotex-buy-btn"
                    className="h-9 rounded-lg bg-[#16B978]/25 text-white/45 font-semibold text-xs cursor-not-allowed border border-white/10"
                  >
                    Buy
                  </button>
                  <button
                    type="button"
                    disabled
                    data-testid="quotex-sell-btn"
                    className="h-9 rounded-lg bg-[#EF4444]/25 text-white/45 font-semibold text-xs cursor-not-allowed border border-white/10"
                  >
                    Sell
                  </button>
                </div>
              </div>
            ) : riskBarricade.barricaded ? (
              <div className="space-y-1.5">
                <div className="p-2 rounded-lg bg-rose-950/40 border border-rose-500/40 text-[10.5px] text-rose-300 text-center">
                  <strong>Risk Barricade Active</strong>: Orders locked.
                </div>
                <button
                  disabled
                  className="w-full h-9 rounded-lg bg-[#0d1016] text-slate-500 font-semibold text-xs cursor-not-allowed border border-white/10"
                >
                  Trading Locked
                </button>
              </div>
            ) : (
              <div className="space-y-2 pt-0.5">
                {/* Full-width Green Buy CTA */}
                <button
                  type="button"
                  data-testid="quotex-buy-btn"
                  onClick={() => handleTriggerTrade('CALL')}
                  className="w-full h-10.5 rounded-lg bg-[#16B978] hover:bg-[#19CB83] text-white font-semibold text-[14px] flex items-center justify-center gap-2 transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.985] cursor-pointer"
                  title="Execute Buy / Higher Order (Shortcut: [B])"
                >
                  <span>Buy</span>
                  <TrendingUp className="w-4 h-4 text-white stroke-[2.25]" />
                </button>

                {/* Compact Payout Summary Bar */}
                <div
                  data-testid="quotex-payout-display"
                  className="h-9 rounded-lg bg-[#11151d] border border-white/10 px-3 flex items-center justify-between text-[12px] tabular-nums"
                >
                  <span className="text-[#8B94A3] font-medium">Payout:</span>
                  <div className="flex items-center gap-1.5 font-mono">
                    <span className="text-white font-semibold">
                      $
                      {safeFormatFixed(
                        safeFiniteNumber(effectiveInvestment, 0) +
                          (safeFiniteNumber(effectiveInvestment, 0) * safeFiniteNumber(selectedAsset?.payout, 0)) / 100,
                        2,
                        '0.00'
                      )}
                    </span>
                    <span className="text-[#1ECB7B] font-semibold">
                      (+{selectedAsset.payout}%)
                    </span>
                  </div>
                </div>

                {/* Full-width Red/Coral Sell CTA */}
                <button
                  type="button"
                  data-testid="quotex-sell-btn"
                  onClick={() => handleTriggerTrade('PUT')}
                  className="w-full h-10.5 rounded-lg bg-[#EF4444] hover:bg-[#F55555] text-white font-semibold text-[14px] flex items-center justify-center gap-2 transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.985] cursor-pointer"
                  title="Execute Sell / Lower Order (Shortcut: [S])"
                >
                  <span>Sell</span>
                  <TrendingDown className="w-4 h-4 text-white stroke-[2.25]" />
                </button>
              </div>
            )}
          </div>

          {/* 5. LOWER TRADES & HISTORY TABS + EMPTY / ACTIVE TRADES LIST */}
          <div className="flex-1 flex flex-col min-h-[140px] overflow-hidden">
            <ScopedErrorBoundary scope="Trades Panel" compact resetKeys={[rightPanelTab, effectiveAccount?.id]}>
              <QuotexCompactTradeHistory
                trades={safeTrades}
                currentPrice={currentPrice}
                selectedAssetSymbol={selectedAsset.symbol}
                onDoubleUp={handleDoubleUp}
                onSelectTradeForChart={(t) => {
                  soundEngine.playUiClick();
                  setShowHistoryOverlay(true);
                  const marker =
                    tradeMarkersRef.current.find(
                      (m) => m.tradeId === t.id && m.pointType === 'settlement'
                    ) ||
                    tradeMarkersRef.current.find((m) => m.tradeId === t.id) ||
                    null;
                  if (marker) {
                    setSelectedTradeMarker(marker);
                  }
                }}
                initialTab={rightPanelTab}
                onTabChange={(tab) => setRightPanelTab(tab)}
              />
            </ScopedErrorBoundary>
          </div>

          {/* 6. SLIM BOTTOM STATUS LINE */}
          <div
            data-testid="right-panel-status-footer"
            className="h-8 px-3 border-t border-white/[0.08] bg-[#090b0f] flex items-center justify-center gap-1.5 text-[10.5px] font-mono text-[#8B94A3] tabular-nums shrink-0 whitespace-nowrap"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                isHardBreached
                  ? 'bg-rose-500'
                  : isSoftBreached
                  ? 'bg-amber-400'
                  : 'bg-[#1ECB7B]'
              }`}
            />
            <span className="text-[#CBD5E1] font-medium">
              {isSoftBreached
                ? 'Paused'
                : isHardBreached
                ? 'Breached'
                : 'Active'}
            </span>
            <span className="text-white/25" aria-hidden="true">·</span>
            <span>18ms</span>
            <span className="text-white/25" aria-hidden="true">·</span>
            <span className="truncate">TRC-20 Ultra Low Latency</span>
          </div>
        </div>

      </div>

      {/* MOBILE COMPACT ORDER EXECUTION DOCK & 3-ITEM BOTTOM NAVIGATION */}
      <ScopedErrorBoundary
        scope="Order Dock"
        compact
        resetKeys={[selectedAsset?.symbol, effectiveAccount?.id, expiryMode]}
        diagnosticContext={{
          accountMode: effectiveAccount?.accountType || effectiveAccount?.tier || 'unknown',
          timezone: userTimezone,
        }}
      >
        <QuotexMobileDock
          selectedAsset={selectedAsset}
          currentPrice={currentPrice}
          effectiveInvestment={effectiveInvestment}
          duration={duration}
          expiryMode={expiryMode}
          clockExpiryMs={resolvedClockExpiryMs}
          clockExpiryLabel={clockExpiryDisplayHHMM}
          activeClockIntervalSeconds={activeClockIntervalSeconds}
          investment={investment}
          investmentMode={investmentMode}
          pendingOrderEnabled={pendingOrderEnabled}
          pendingTriggerPrice={pendingTriggerPrice}
          onChangePendingTriggerPrice={setPendingTriggerPrice}
          isSoftBreached={isSoftBreached}
          isHardBreached={isHardBreached || isAccountCurrentlyBreached}
          riskBarricaded={riskBarricade.barricaded}
          isFundedRestricted={isFundedDurationRestrictedAccount(effectiveAccount)}
          tradeError={tradeError}
          tradeSuccess={tradeSuccess}
          activeTradesCount={activeTrades.length}
          closedTradesCount={closedTrades.length}
          dailyDrawdownPercent={safeFiniteNumber(metrics?.dailyDrawdownPercent, 0)}
          isTradesDrawerOpen={isTradesDrawerOpen}
          activeTradesTab={mobileTradesTab}
          onOpenAssetModal={() => setIsAssetModalOpen(true)}
          onTogglePendingTrade={() => {
            if (!pendingOrderEnabled && !pendingTriggerPrice) {
              setPendingTriggerPrice(
                safeFormatFixed(currentPrice, selectedAsset?.pipDecimals ?? 5, '0')
              );
            }
            setPendingOrderEnabled((prev) => !prev);
          }}
          onChangeDuration={(sec) => handleSelectDuration(sec)}
          onToggleExpiryMode={handleMobileToggleExpiryMode}
          onSelectClockInterval={handleMobileSelectClockInterval}
          onStepDuration={handleMobileStepDuration}
          onOpenTimeSelector={() => setIsTimeSelectorOpen(true)}
          onChangeInvestment={(amt) => handleChangeInvestmentAmount(amt)}
          onToggleInvestmentMode={() => {
            if (investmentMode === 'usd') {
              setInvestmentMode('percent');
              setInvestment(2);
            } else {
              setInvestmentMode('usd');
              setInvestment(50);
            }
          }}
          onTriggerTrade={handleMobileTriggerTrade}
          onToggleTradesDrawer={() => setIsTradesDrawerOpen((prev) => !prev)}
          onSelectTradesTab={(tab) => {
            const next = resolveMobileTradesDrawerAction(isTradesDrawerOpen, mobileTradesTab, tab);
            setIsTradesDrawerOpen(next.isOpen);
            setMobileTradesTab(next.activeTab);
          }}
          onDismissNotice={() => {
            setTradeError(null);
            setTradeSuccess(null);
          }}
        />
      </ScopedErrorBoundary>

      <ScopedErrorBoundary scope="Navigation" compact resetKeys={[mobileNavTab]}>
        <QuotexMobileNav
          activeTab={mobileNavTab}
          onChangeTab={(tab) => {
            setMobileNavTab(tab);
            if (tab === 'chart') {
              setIsTradesDrawerOpen(false);
            }
          }}
          onNavigateToHub={() => onNavigateTab?.('profile')}
          onNavigateTab={onNavigateTab}
          onOpenDepositModal={onOpenDepositModal}
          isSoundMuted={!soundEnabled}
          onToggleSound={() => {
            const next = !soundEnabled;
            setSoundEnabled(next);
            soundEngine.setEnabled(next);
          }}
        />
      </ScopedErrorBoundary>

      {/* Mobile Slide-Up Trades & History Sheet */}
      {isTradesDrawerOpen && (
        <div
          data-testid="mobile-trades-sheet-overlay"
          className="md:hidden fixed inset-0 z-[80] bg-black/75 flex flex-col justify-end"
          onClick={() => setIsTradesDrawerOpen(false)}
        >
          <div
            data-testid="mobile-trades-sheet"
            className="bg-[#090b0f] border-t border-white/15 rounded-t-2xl shadow-[0_-16px_48px_rgba(0,0,0,0.9)] h-[56dvh] max-h-[460px] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-3.5 pt-2.5 pb-1.5 border-b border-white/[0.08] shrink-0">
              <div className="flex items-center gap-2">
                <span className="w-8 h-1 rounded-full bg-white/15" aria-hidden="true" />
                <span className="text-xs font-semibold text-white">
                  {mobileTradesTab === 'trades' ? 'Active Trades' : 'Trade History'}
                </span>
              </div>
              <button
                type="button"
                aria-label="Close Trades Sheet"
                onClick={() => setIsTradesDrawerOpen(false)}
                className="p-1 rounded-lg text-[#8B94A3] hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-hidden flex flex-col">
              <ScopedErrorBoundary scope="Trades Drawer" compact resetKeys={[mobileTradesTab, effectiveAccount?.id]}>
                <QuotexCompactTradeHistory
                  trades={safeTrades}
                  currentPrice={currentPrice}
                  selectedAssetSymbol={selectedAsset.symbol}
                  onDoubleUp={handleDoubleUp}
                  onSelectTradeForChart={(t) => {
                    soundEngine.playUiClick();
                    setIsTradesDrawerOpen(false);
                    setShowHistoryOverlay(true);
                    const marker =
                      tradeMarkersRef.current.find(
                        (m) => m.tradeId === t.id && m.pointType === 'settlement'
                      ) ||
                      tradeMarkersRef.current.find((m) => m.tradeId === t.id) ||
                      null;
                    if (marker) {
                      setSelectedTradeMarker(marker);
                    }
                  }}
                  initialTab={mobileTradesTab}
                  onTabChange={(tab) => setMobileTradesTab(tab)}
                />
              </ScopedErrorBoundary>
            </div>
          </div>
        </div>
      )}

      {/* 5. SLIM LIVE BOTTOM METRICS BAR (Desktop Only) */}
      <div className="hidden md:flex h-8 bg-[#090b0f] border-t border-white/[0.08] px-4 items-center justify-between font-mono text-[10.5px] tabular-nums shrink-0 z-20">
        {/* Left: Capital, Profit Target & Drawdown Metrics */}
        <div className="flex items-center gap-5 overflow-x-auto no-scrollbar">
          {/* Current Capital / Balance */}
          <div className="flex items-center gap-1.5 shrink-0" data-testid="terminal-bottom-capital">
            <span className="text-[#8B94A3]">Capital</span>
            <span className="text-white font-semibold">
              ${safeFormatCurrency(effectiveAccount?.currentBalance)}
            </span>
            <span className="text-[#64748B]">
              (${safeFormatFixed(liveEquity, 2, '0.00')} Eq)
            </span>
          </div>

          {/* Profit Target */}
          <div className="flex items-center gap-1.5 shrink-0" data-testid="terminal-bottom-profit-target">
            <span className="text-[#8B94A3]">Target</span>
            {isPersonalLiveAccount(effectiveAccount) ||
            isDemoAccount(effectiveAccount) ||
            effectiveAccount?.tier === 'instant' ||
            effectiveAccount?.accountType === 'instant' ||
            effectiveAccount?.phase === 'funded' ||
            !effectiveAccount?.profitTargetPercent ? (
              <span className="font-semibold text-[#CBD5E1]">None</span>
            ) : (
              <span className="font-semibold text-[#1ECB7B]">
                {effectiveAccount.profitTargetPercent}% ($
                {safeFormatCurrency(
                  ((effectiveAccount.initialBalance || effectiveAccount.size || 10000) *
                    effectiveAccount.profitTargetPercent) /
                    100
                )}
                )
              </span>
            )}
          </div>

          {/* Live Daily Drawdown */}
          <div className="flex items-center gap-1.5 shrink-0" data-testid="terminal-bottom-daily-dd">
            <span className="text-[#8B94A3]">Daily DD</span>
            {isPersonalLiveAccount(effectiveAccount) ||
            isDemoAccount(effectiveAccount) ||
            !effectiveAccount?.dailyLossLimitPercent ? (
              <span className="font-semibold text-[#CBD5E1]">None</span>
            ) : (
              <>
                <span
                  className={`font-semibold ${
                    (metrics?.dailyDrawdownPercent ?? 0) >= effectiveAccount.dailyLossLimitPercent
                      ? 'text-rose-400'
                      : (metrics?.dailyDrawdownPercent ?? 0) >= effectiveAccount.dailyLossLimitPercent * 0.8
                      ? 'text-white'
                      : 'text-[#1ECB7B]'
                  }`}
                >
                  {safeFormatFixed(metrics?.dailyDrawdownPercent, 2, '0.00')}% / {effectiveAccount.dailyLossLimitPercent}%
                </span>
                <span className="text-[#64748B] hidden sm:inline">
                  (Rem ${safeFormatFixed(metrics?.remainingDailyBuffer, 0, '0')})
                </span>
              </>
            )}
          </div>

          {/* Live Overall Max Drawdown */}
          <div className="flex items-center gap-1.5 shrink-0 hidden md:flex" data-testid="terminal-bottom-max-dd">
            <span className="text-[#8B94A3]">Max DD</span>
            {isPersonalLiveAccount(effectiveAccount) ||
            isDemoAccount(effectiveAccount) ||
            !effectiveAccount?.maxOverallLossPercent ? (
              <span className="font-semibold text-[#CBD5E1]">None</span>
            ) : (
              <>
                <span
                  className={`font-semibold ${
                    (metrics?.overallLossPercent ?? 0) >= effectiveAccount.maxOverallLossPercent
                      ? 'text-rose-400'
                      : 'text-white'
                  }`}
                >
                  {safeFormatFixed(metrics?.overallLossPercent, 2, '0.00')}% / {effectiveAccount.maxOverallLossPercent}%
                </span>
                <span className="text-[#64748B]">
                  (Rem ${safeFormatFixed(metrics?.remainingOverallBuffer, 0, '0')})
                </span>
              </>
            )}
          </div>
        </div>

        {/* Right: Quiet Keyboard Shortcut Reference */}
        <div className="hidden lg:flex items-center gap-1.5 text-[10px] text-[#64748B] shrink-0">
          <Keyboard className="w-3 h-3 text-[#64748B]" />
          <span>[B] Buy · [S] Sell · [1-5] Timeframe</span>
        </div>
      </div>

      {/* Confirmation Modal (only if One-Click is disabled) */}
      {pendingTradeDirection && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/84 animate-in fade-in duration-150">
          <div className="w-full max-w-sm rounded-2xl bg-[#11141A] border border-white/[0.12] p-6 shadow-none sm:shadow-2xl text-center font-mono">
            <h4 className="text-base font-bold text-white mb-2 font-display">Confirm Binary Option Order</h4>
            <p className="text-xs text-[#9BA3AF] mb-4">
              Place <strong className="text-white">{pendingTradeDirection}</strong> on <strong className="text-white">{selectedAsset.symbol}</strong> for{' '}
              <strong className="text-[#22C55E]">${investment}</strong>{' '}
              {expiryMode === 'time'
                ? `expiring at ${clockExpiryDisplayHHMM} UTC?`
                : `with ${duration}s expiry?`}
            </p>
            <div className="flex gap-2">
              <button
                onClick={() => setPendingTradeDirection(null)}
                className="flex-1 py-2.5 rounded-xl bg-[#0B0D10] text-[#F5F7FA] hover:text-white font-bold text-xs cursor-pointer border border-white/[0.08]"
              >
                Cancel
              </button>
              <button
                onClick={() => {
                  executeTradeAction(pendingTradeDirection);
                  setPendingTradeDirection(null);
                }}
                className="flex-1 py-2.5 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-white font-bold text-xs cursor-pointer"
              >
                Confirm Order
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quotex Asset Selector Modal */}
      <QuotexAssetModal
        isOpen={isAssetModalOpen}
        onClose={() => setIsAssetModalOpen(false)}
        onSelectAsset={handleSelectTabAsset}
        currentAssetSymbol={selectedAsset.symbol}
        activeTrades={activeTrades}
      />

      {/* Indicator Settings Modal */}
      <IndicatorSettingsModal
        isOpen={isIndicatorModalOpen}
        onClose={() => setIsIndicatorModalOpen(false)}
        settings={indicators}
        onSave={(s: IndicatorSettings) => updateIndicators(s)}
      />

      {/* Real-Time Price Alerts Modal */}
      <PriceAlertModal
        isOpen={isPriceAlertModalOpen}
        onClose={() => setIsPriceAlertModalOpen(false)}
        selectedAsset={selectedAsset}
        currentPrice={currentPrice}
        alerts={alerts}
        onAddAlert={(alt) => setAlerts((prev) => [alt, ...prev])}
        onDeleteAlert={(id) => setAlerts((prev) => prev.filter((a) => a.id !== id))}
        onToggleAlert={(id) =>
          setAlerts((prev) => prev.map((a) => (a.id === id ? { ...a, active: !a.active } : a)))
        }
      />

      {/* Account Breach Modal - Dual Breach System */}
      {account && (
        <AccountBreachModal
          isOpen={isBreachModalOpen}
          onClose={() => setIsBreachModalOpen(false)}
          account={account}
          accounts={accounts}
          onSelectAccount={onSelectAccount}
          onOpenChallengeModal={onOpenChallengeModal}
          onResetSoftBreach={handleResetSoftBreach}
        />
      )}
    </div>
  );
};
