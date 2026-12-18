// @ts-nocheck
var __defProp=Object.defineProperty;var __name=(target,value)=>__defProp(target,"name",{value,configurable:true});import{DatabaseSync}from"node:sqlite";import path from"node:path";import fs from"node:fs";import os from"node:os";import{DEPOSIT_EXPIRY_MS,isCryptoDepositExpired,normalizeCryptoDepositStatus,matchPendingDepositToTronGridTx,parseChallengePackageFromDeposit}from"../config/directDeposit.ts";import{getDynamicAccountLimits,normalizeChallengeAccountType}from"../utils/propRules.ts";function openResilientDatabase(){const candidates=[path.resolve(process.cwd(),"data"),path.resolve(os.tmpdir(),"bft_data")];for(const dir of candidates){try{if(!fs.existsSync(dir)){fs.mkdirSync(dir,{recursive:true})}const dbFile=path.join(dir,"bft_platform.sqlite");try{const instance=new DatabaseSync(dbFile);instance.exec("SELECT count(*) FROM sqlite_master;");try{instance.exec("PRAGMA journal_mode = WAL;")}catch{}return instance}catch(err){const msg=String(err?.message||"").toLowerCase();if(msg.includes("malformed")||msg.includes("disk image")||msg.includes("file is not a database")){try{const backupFile=`${dbFile}.corrupted_${Date.now()}`;if(fs.existsSync(dbFile)){fs.renameSync(dbFile,backupFile);console.warn(`Renamed corrupted SQLite database to ${backupFile}`)}const freshInstance=new DatabaseSync(dbFile);return freshInstance}catch{}}throw err}}catch{}}return new DatabaseSync(":memory:")}__name(openResilientDatabase,"openResilientDatabase");const db=openResilientDatabase();db.exec(`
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
`);try{db.prepare(`
    INSERT OR IGNORE INTO platform_revenue_pool (
      id, pool_balance, total_lost_stakes_captured, total_win_payouts_disbursed,
      total_spread_retained, total_cutoff_liquidations, trades_settled_count, updated_at
    ) VALUES ('HOUSE_POOL_MAIN', 2500000.0, 0.0, 0.0, 0.0, 0.0, 0, ?)
  `).run(Date.now())}catch{}const copyTradingAlterColumns=[`ALTER TABLE copy_trading_subscriptions ADD COLUMN allocated_capital REAL DEFAULT 100;`,`ALTER TABLE copy_trading_subscriptions ADD COLUMN max_loss_limit REAL DEFAULT 0;`,`ALTER TABLE copy_trading_subscriptions ADD COLUMN take_profit_limit REAL DEFAULT 0;`,`ALTER TABLE copy_trading_subscriptions ADD COLUMN trade_sizing_type TEXT DEFAULT 'proportionate';`,`ALTER TABLE copy_trading_subscriptions ADD COLUMN sizing_multiplier REAL DEFAULT 1.0;`,`ALTER TABLE copy_trading_subscriptions ADD COLUMN current_pnl REAL DEFAULT 0;`,`ALTER TABLE copy_trading_subscriptions ADD COLUMN copier_user_id TEXT;`,`ALTER TABLE copy_trading_subscriptions ADD COLUMN copier_account_id TEXT;`,`ALTER TABLE copy_trading_subscriptions ADD COLUMN trade_amount REAL DEFAULT 100;`,`ALTER TABLE copy_trading_subscriptions ADD COLUMN stop_loss REAL DEFAULT 0;`,`ALTER TABLE copy_trading_subscriptions ADD COLUMN take_profit REAL DEFAULT 0;`,`ALTER TABLE copy_trading_subscriptions ADD COLUMN max_drawdown REAL DEFAULT 5.0;`,`ALTER TABLE copy_trading_profiles ADD COLUMN profit_factor REAL DEFAULT 2.15;`,`ALTER TABLE copy_trading_profiles ADD COLUMN max_drawdown REAL DEFAULT 4.2;`,`ALTER TABLE copy_trading_profiles ADD COLUMN sharpe_ratio REAL DEFAULT 1.85;`,`ALTER TABLE copy_trading_profiles ADD COLUMN avg_holding_time TEXT DEFAULT '4h 12m';`,`ALTER TABLE commissions ADD COLUMN affiliate_tier TEXT DEFAULT 'basic';`,`ALTER TABLE users ADD COLUMN registered_tier TEXT DEFAULT 'basic';`];for(const stmt of copyTradingAlterColumns){try{db.exec(stmt)}catch{}}function seedInitialData(){const userCount=Number(db.prepare("SELECT COUNT(*) as c FROM users").get().c);if(userCount>0)return;const now=Date.now();db.prepare(`
    INSERT INTO users (id, email, full_name, referral_code, referred_by, kyc_status, profile_locked, address, date_of_birth, country, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run("USR-MASTER-88","viktor.v@quant-prop.io","Viktor Vance","BFT-VIKTOR88",null,"verified",1,"Level 42, Al Saada St, Dubai Financial Centre","1985-04-12","United Arab Emirates",now-864e5*60,now-864e5*60);db.prepare(`
    INSERT INTO users (id, email, full_name, referral_code, referred_by, kyc_status, profile_locked, address, date_of_birth, country, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run("USR-PARENT-55","elena.rostova@alpha-traders.com","Elena Rostova","BFT-ELENA55","USR-MASTER-88","verified",1,"12 Bishopsgate, London EC2N 4BQ","1991-08-20","United Kingdom",now-864e5*45,now-864e5*45);db.prepare(`
    INSERT INTO users (id, email, full_name, referral_code, referred_by, kyc_status, profile_locked, address, date_of_birth, country, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run("usr_bft_001","alex.mercer@gmail.com","Alex Mercer","BFT-ALEX77","USR-PARENT-55","verified",1,"742 Evergreen Terrace, Springfield, OR 97477","1994-06-15","United States",now-864e5*30,now-864e5*30);db.prepare(`
    INSERT INTO accounts (
      id, user_id, tier, tier_name, size, initial_balance, current_balance, starting_day_equity, equity,
      daily_loss_limit_percent, max_overall_loss_percent, max_risk_per_trade_percent, status, phase,
      trading_days_completed, trades_count, win_rate, daily_withdrawals_unlocked, first_withdrawal_completed,
      created_date, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run("BFT-91823","usr_bft_001","instant","$10,000 Instant Funded",1e4,1e4,10680,10680,10680,5,12,5,"active","funded",14,42,76.2,1,1,"2026-10-01",now-864e5*20,now);db.prepare(`
    INSERT INTO withdrawals (
      id, user_id, account_id, gross_amount, net_profit, max_allowed_profit, profit_share_rate, fee_amount, net_payout,
      wallet_address, network, payment_method, status, tx_hash, reference_number, requested_at, processed_at
    ) VALUES (?, ?, ?, ?, ?, ?, 0.80, ?, ?, ?, ?, 'crypto_trc20', 'completed', ?, ?, ?, ?)
  `).run("WD-51940284910","usr_bft_001","BFT-91823",350,680,544,35,315,"0x71C94F8B92E1048A3B99D2E54C1A82F901D3E84A","BSC (BEP20)","0x9fb8c14d5e23a0781b4d0812eac92b8d4f0980598125cfb881329a1b9e21","REF-51940284910",now-864e5*1,now-864e5*1+92e3)}__name(seedInitialData,"seedInitialData");function syncLeaderboardData() {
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
    { rank: 1, name: "Mateus Domingos", country: "Angola", flag: "🇦🇴", isoCode: "AO", tier: "$100,000 Instant Funded", profit: 72876.98, winRate: 84.2, payout: "1m 12s" },
    { rank: 2, name: "Rajesh Kumar", country: "India", flag: "🇮🇳", isoCode: "IN", tier: "$100,000 Two-Step", profit: 64280.45, winRate: 81.5, payout: "1m 24s" },
    { rank: 3, name: "Tanvir Ahmed", country: "Bangladesh", flag: "🇧🇩", isoCode: "BD", tier: "$50,000 One-Step", profit: 54820.90, winRate: 78.7, payout: "1m 21s" },
    { rank: 4, name: "Rohan Gupta", country: "India", flag: "🇮🇳", isoCode: "IN", tier: "$50,000 Instant Funded", profit: 50150.80, winRate: 77.6, payout: "1m 31s" },
    { rank: 5, name: "Muhammad Hamza", country: "Pakistan", flag: "🇵🇰", isoCode: "PK", tier: "$100,000 Instant Funded", profit: 46890.65, winRate: 76.8, payout: "1m 29s" },
    { rank: 6, name: "Tariq Al-Mansoor", country: "Dubai, UAE", flag: "🇦🇪", isoCode: "AE", tier: "$50,000 One-Step", profit: 43280.50, winRate: 76.3, payout: "1m 30s" },
    { rank: 7, name: "Vikramjit Singh", country: "India", flag: "🇮🇳", isoCode: "IN", tier: "$50,000 Two-Step", profit: 40820.60, winRate: 75.9, payout: "1m 42s" },
    { rank: 8, name: "Shakib Hasan", country: "Bangladesh", flag: "🇧🇩", isoCode: "BD", tier: "$25,000 Instant Funded", profit: 38420.55, winRate: 75.2, payout: "1m 34s" },
    { rank: 9, name: "Usman Khan", country: "Pakistan", flag: "🇵🇰", isoCode: "PK", tier: "$50,000 Two-Step", profit: 36430.10, winRate: 74.6, payout: "1m 35s" },
    { rank: 10, name: "Ananya Iyer", country: "India", flag: "🇮🇳", isoCode: "IN", tier: "$25,000 Instant Funded", profit: 34640.30, winRate: 74.1, payout: "1m 27s" },
    { rank: 11, name: "Faizal Zulkifli", country: "Malaysia", flag: "🇲🇾", isoCode: "MY", tier: "$25,000 Instant Funded", profit: 32410.00, winRate: 73.0, payout: "1m 18s" },
    { rank: 12, name: "Siddharth Nair", country: "India", flag: "🇮🇳", isoCode: "IN", tier: "$25,000 One-Step", profit: 30480.15, winRate: 72.5, payout: "1m 38s" },
    { rank: 13, name: "Mahmudul Islam", country: "Bangladesh", flag: "🇧🇩", isoCode: "BD", tier: "$10,000 One-Step", profit: 28950.40, winRate: 71.8, payout: "1m 41s" },
    { rank: 14, name: "Priya Patel", country: "India", flag: "🇮🇳", isoCode: "IN", tier: "$25,000 Two-Step", profit: 27890.00, winRate: 71.4, payout: "1m 20s" },
    { rank: 15, name: "Karthik Reddy", country: "India", flag: "🇮🇳", isoCode: "IN", tier: "$10,000 Instant Funded", profit: 27321.11, winRate: 71.0, payout: "1m 45s" }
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
    { rank: 1, name: "Aarav Sharma", country: "India", flag: "🇮🇳", isoCode: "IN", tier: "Self-Funded VIP Live", profit: 40056.61, winRate: 83.1, payout: "0m 58s" },
    { rank: 2, name: "Devansh Mehta", country: "India", flag: "🇮🇳", isoCode: "IN", tier: "Self-Funded Live", profit: 32650.20, winRate: 79.4, payout: "1m 05s" },
    { rank: 3, name: "Faisal Mahmood", country: "Pakistan", flag: "🇵🇰", isoCode: "PK", tier: "Self-Funded Live", profit: 29890.10, winRate: 78.2, payout: "1m 11s" },
    { rank: 4, name: "Zayed Al-Hashemi", country: "Dubai, UAE", flag: "🇦🇪", isoCode: "AE", tier: "Self-Funded VIP Live", profit: 27520.80, winRate: 77.4, payout: "1m 09s" },
    { rank: 5, name: "Kavya Krishnan", country: "India", flag: "🇮🇳", isoCode: "IN", tier: "Self-Funded Live", profit: 25230.90, winRate: 76.2, payout: "1m 18s" },
    { rank: 6, name: "Bilal Qureshi", country: "Pakistan", flag: "🇵🇰", isoCode: "PK", tier: "Self-Funded Live", profit: 23490.40, winRate: 75.1, payout: "1m 20s" },
    { rank: 7, name: "Rashid Al-Maktoum", country: "Dubai, UAE", flag: "🇦🇪", isoCode: "AE", tier: "Self-Funded Live", profit: 21340.50, winRate: 74.5, payout: "1m 16s" },
    { rank: 8, name: "Harshvardhan Rao", country: "India", flag: "🇮🇳", isoCode: "IN", tier: "Self-Funded Live", profit: 19840.60, winRate: 73.8, payout: "1m 25s" },
    { rank: 9, name: "Nafis Rahman", country: "Bangladesh", flag: "🇧🇩", isoCode: "BD", tier: "Self-Funded Live", profit: 18120.75, winRate: 73.0, payout: "1m 24s" },
    { rank: 10, name: "Ayesha Tariq", country: "Pakistan", flag: "🇵🇰", isoCode: "PK", tier: "Self-Funded Live", profit: 16430.50, winRate: 72.3, payout: "1m 29s" },
    { rank: 11, name: "Pranav Kulkarni", country: "India", flag: "🇮🇳", isoCode: "IN", tier: "Self-Funded Live", profit: 14620.15, winRate: 71.0, payout: "1m 35s" },
    { rank: 12, name: "Omar Al-Suwaidi", country: "Dubai, UAE", flag: "🇦🇪", isoCode: "AE", tier: "Self-Funded Live", profit: 13170.25, winRate: 70.2, payout: "1m 31s" },
    { rank: 13, name: "Saad Afridi", country: "Pakistan", flag: "🇵🇰", isoCode: "PK", tier: "Self-Funded Live", profit: 11960.35, winRate: 69.4, payout: "1m 38s" },
    { rank: 14, name: "Arjun Malhotra", country: "India", flag: "🇮🇳", isoCode: "IN", tier: "Self-Funded Live", profit: 10480.40, winRate: 68.5, payout: "1m 42s" },
    { rank: 15, name: "Yohan Siriwardhana", country: "Sri Lanka", flag: "🇱🇰", isoCode: "LK", tier: "Self-Funded Live", profit: 10067.81, winRate: 74.6, payout: "1m 14s" }
  ];

  try {
    db.prepare(`DELETE FROM self_funded_leaderboard WHERE id = 'SLF-LB-1'`).run();
  } catch {}

  for (const lb of selfFundedSeed) {
    db.prepare(`
      INSERT OR REPLACE INTO self_funded_leaderboard (id, rank, name, country, flag, iso_code, account_tier, profit, win_rate, payout_time, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(`SLF-LB-${lb.rank}`, lb.rank, lb.name, lb.country, lb.flag, lb.isoCode, lb.tier, lb.profit, lb.winRate, lb.payout, now);
  }
}__name(syncLeaderboardData,"syncLeaderboardData");seedInitialData();syncLeaderboardData();function getUserById(userId){return db.prepare("SELECT * FROM users WHERE id = ?").get(userId)}__name(getUserById,"getUserById");function getUserByEmail(email){return db.prepare("SELECT * FROM users WHERE email = ? COLLATE NOCASE").get(email)}__name(getUserByEmail,"getUserByEmail");function getUserByReferralCode(code){return db.prepare("SELECT * FROM users WHERE referral_code = ? COLLATE NOCASE").get(code)}__name(getUserByReferralCode,"getUserByReferralCode");function createOrUpdateGoogleUser(params){const existing=getUserByEmail(params.email);const now=Date.now();if(existing){db.prepare(`
      UPDATE users SET
        full_name = CASE WHEN profile_locked = 1 THEN full_name ELSE ? END,
        google_id = COALESCE(?, google_id),
        avatar_url = COALESCE(?, avatar_url),
        updated_at = ?
      WHERE id = ?
    `).run(params.fullName,params.googleId||null,params.avatarUrl||null,now,existing.id);return getUserById(existing.id)}const sanitizedName=params.fullName.replace(/[^A-Za-z0-9]/g,"").slice(0,4).toUpperCase();const randomSuffix=Math.floor(1e3+Math.random()*9e3);const newRefCode=`BFT-${sanitizedName||"TRD"}${randomSuffix}`;const newUserId=`usr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2,6)}`;let sponsorId=null;if(params.referralCodeInput){const sponsor=getUserByReferralCode(params.referralCodeInput);if(sponsor&&sponsor.id!==newUserId){sponsorId=sponsor.id}}db.prepare(`
    INSERT INTO users (id, email, full_name, avatar_url, google_id, referral_code, referred_by, kyc_status, profile_locked, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, 'unverified', 0, ?, ?)
  `).run(newUserId,params.email.toLowerCase(),params.fullName,params.avatarUrl||null,params.googleId||null,newRefCode,sponsorId,now,now);if(sponsorId){linkUplineReferrals(sponsorId,newUserId,now)}return getUserById(newUserId)}__name(createOrUpdateGoogleUser,"createOrUpdateGoogleUser");function linkUplineReferrals(l1SponsorId,newUserId,nowMs){db.prepare(`
    INSERT OR IGNORE INTO referrals (id, sponsor_id, referred_user_id, tier_level, created_at)
    VALUES (?, ?, ?, 1, ?)
  `).run(`REF-L1-${l1SponsorId}-${newUserId}`,l1SponsorId,newUserId,nowMs);const l1User=getUserById(l1SponsorId);if(l1User?.referred_by){const l2SponsorId=l1User.referred_by;db.prepare(`
      INSERT OR IGNORE INTO referrals (id, sponsor_id, referred_user_id, tier_level, created_at)
      VALUES (?, ?, ?, 2, ?)
    `).run(`REF-L2-${l2SponsorId}-${newUserId}`,l2SponsorId,newUserId,nowMs);const l2User=getUserById(l2SponsorId);if(l2User?.referred_by){const l3SponsorId=l2User.referred_by;db.prepare(`
        INSERT OR IGNORE INTO referrals (id, sponsor_id, referred_user_id, tier_level, created_at)
        VALUES (?, ?, ?, 3, ?)
      `).run(`REF-L3-${l3SponsorId}-${newUserId}`,l3SponsorId,newUserId,nowMs)}}}__name(linkUplineReferrals,"linkUplineReferrals");function createSessionToken(userId,rememberMe=true){const token=`bft_sess_${Math.random().toString(36).substring(2)}${Date.now().toString(36)}${Math.random().toString(36).substring(2)}`;const expiresAt=Date.now()+(rememberMe?30*86400*1e3:86400*1e3);db.prepare(`
    INSERT INTO sessions (token, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(token,userId,expiresAt,Date.now());return{token,expiresAt}}__name(createSessionToken,"createSessionToken");function validateSession(token){if(!token)return null;const session=db.prepare("SELECT * FROM sessions WHERE token = ?").get(token);if(!session)return null;if(session.expires_at<Date.now()){db.prepare("DELETE FROM sessions WHERE token = ?").run(token);return null}return getUserById(session.user_id)}__name(validateSession,"validateSession");function deleteSessionToken(token){db.prepare("DELETE FROM sessions WHERE token = ?").run(token)}__name(deleteSessionToken,"deleteSessionToken");function mapAccountRowToTradingAccount(row){if(!row)return null;const accountCategory=row.account_category||(row.tier==="personal"||row.phase==="personal_live"?"personal_live":row.tier==="demo"||row.phase==="demo"?"demo":"prop");return{...row,id:row.id,userId:row.user_id,user_id:row.user_id,loginId:row.id,passwordHash:"bft_live_"+String(row.id).replace(/[^a-zA-Z0-9]/g,"").toLowerCase(),tier:row.tier,tierName:row.tier_name,accountCategory,depositedCapital:Number(row.deposited_capital??(accountCategory==="personal_live"?row.initial_balance:0)),size:row.size,initialBalance:row.initial_balance,currentBalance:row.current_balance,startingDayEquity:row.starting_day_equity,equity:row.equity,dailyLossLimitPercent:row.daily_loss_limit_percent,maxOverallLossPercent:row.max_overall_loss_percent,maxRiskPerTradePercent:row.max_risk_per_trade_percent,status:row.status,phase:row.phase,tradingDaysCompleted:row.trading_days_completed,tradesCount:row.trades_count,winRate:row.win_rate,dailyWithdrawalsUnlocked:Boolean(row.daily_withdrawals_unlocked),firstWithdrawalCompleted:Boolean(row.first_withdrawal_completed),monthsCompleted:row.months_completed||1,scalingActive:Boolean(row.scaling_active),createdDate:row.created_date,lastActiveDate:row.last_active_date||row.created_date,certificateId:row.certificate_id||void 0}}__name(mapAccountRowToTradingAccount,"mapAccountRowToTradingAccount");const accountAlterColumns=[`ALTER TABLE accounts ADD COLUMN certificate_id TEXT;`,`ALTER TABLE accounts ADD COLUMN account_category TEXT DEFAULT 'prop';`,`ALTER TABLE accounts ADD COLUMN deposited_capital REAL DEFAULT 0;`];for(const stmt of accountAlterColumns){try{db.exec(stmt)}catch{}}const kycAlterColumns=[`ALTER TABLE users ADD COLUMN kyc_doc_number TEXT;`,`ALTER TABLE users ADD COLUMN kyc_front_url TEXT;`,`ALTER TABLE users ADD COLUMN kyc_back_url TEXT;`,`ALTER TABLE users ADD COLUMN kyc_selfie_url TEXT;`,`ALTER TABLE users ADD COLUMN kyc_front_filename TEXT;`,`ALTER TABLE users ADD COLUMN kyc_back_filename TEXT;`,`ALTER TABLE users ADD COLUMN kyc_selfie_filename TEXT;`,`ALTER TABLE users ADD COLUMN kyc_submitted_at TEXT;`,`ALTER TABLE users ADD COLUMN is_2fa_enabled INTEGER DEFAULT 0;`,`ALTER TABLE users ADD COLUMN totp_secret TEXT;`,`ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'trader';`,`ALTER TABLE users ADD COLUMN self_balance REAL DEFAULT 0;`,`ALTER TABLE users ADD COLUMN demo_balance REAL DEFAULT 10000;`,`ALTER TABLE users ADD COLUMN funded_balance REAL DEFAULT 0;`,`ALTER TABLE withdrawals ADD COLUMN admin_notes TEXT;`];for(const stmt of kycAlterColumns){try{db.exec(stmt)}catch{}}db.exec(`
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

const affiliateSocialAlterColumns = [
  `ALTER TABLE users ADD COLUMN affiliate_profile_locked INTEGER DEFAULT 0;`,
  `ALTER TABLE users ADD COLUMN affiliate_social_platform TEXT;`,
  `ALTER TABLE users ADD COLUMN affiliate_social_links TEXT;`,
  `ALTER TABLE users ADD COLUMN affiliate_social_submitted_at TEXT;`
];
for (const stmt of affiliateSocialAlterColumns) {
  try {
    db.exec(stmt);
  } catch {}
}function getKycSubmissionForUser(userId){return db.prepare("SELECT * FROM kyc_submissions WHERE user_id = ?").get(userId)}__name(getKycSubmissionForUser,"getKycSubmissionForUser");function ensureUserInDb(params){if(!params.id&&!params.email)return null;let existing=params.id?getUserById(params.id):null;if(!existing&&params.email){existing=getUserByEmail(params.email)}if(existing){return existing}const now=Date.now();const cleanEmail=(params.email||`${params.id}@bft.io`).trim().toLowerCase();const cleanName=(params.fullName||cleanEmail.split("@")[0]||"BFT Trader").trim();const sanitizedRef=(params.referralCode||`BFT-${Math.random().toString(36).substring(2,8).toUpperCase()}`).trim();const userId=params.id||`usr_${now.toString(36)}_${Math.random().toString(36).slice(2,6)}`;try{db.prepare(`
      INSERT INTO users (id, email, full_name, referral_code, kyc_status, profile_locked, country, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'unverified', 0, 'United States', ?, ?)
    `).run(userId,cleanEmail,cleanName,sanitizedRef,now,now)}catch{const fallbackRef=`BFT-${Math.floor(1e5+Math.random()*899999)}`;db.prepare(`
      INSERT OR IGNORE INTO users (id, email, full_name, referral_code, kyc_status, profile_locked, country, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'unverified', 0, 'United States', ?, ?)
    `).run(userId,cleanEmail,cleanName,fallbackRef,now,now)}return getUserById(userId)||getUserByEmail(cleanEmail)}__name(ensureUserInDb,"ensureUserInDb");const COUNTRY_FLAGS={"United States":"\u{1F1FA}\u{1F1F8}","Sri Lanka":"\u{1F1F1}\u{1F1F0}","United Kingdom":"\u{1F1EC}\u{1F1E7}","United Arab Emirates":"\u{1F1E6}\u{1F1EA}","Dubai, UAE":"\u{1F1E6}\u{1F1EA}","India":"\u{1F1EE}\u{1F1F3}","Malaysia":"\u{1F1F2}\u{1F1FE}","Pakistan":"\u{1F1F5}\u{1F1F0}","Singapore":"\u{1F1F8}\u{1F1EC}","Canada":"\u{1F1E8}\u{1F1E6}","Australia":"\u{1F1E6}\u{1F1FA}","Germany":"\u{1F1E9}\u{1F1EA}","France":"\u{1F1EB}\u{1F1F7}","Japan":"\u{1F1EF}\u{1F1F5}","Switzerland":"\u{1F1E8}\u{1F1ED}","Brazil":"\u{1F1E7}\u{1F1F7}","Nigeria":"\u{1F1F3}\u{1F1EC}","South Africa":"\u{1F1FF}\u{1F1E6}"};function getCountryFlag(country){if(!country)return"\u{1F1FA}\u{1F1F8}";return COUNTRY_FLAGS[country.trim()]||"\u{1F310}"}__name(getCountryFlag,"getCountryFlag");function ensurePersonalLiveAccountForUser(userId){if(!userId)return null;const user=getUserById(userId);if(!user)return null;const existing=db.prepare(`SELECT * FROM accounts WHERE user_id = ? AND (tier = 'personal' OR account_category = 'personal_live' OR phase = 'personal_live') LIMIT 1`).get(userId);if(existing){return mapAccountRowToTradingAccount(existing)}const now=Date.now();const nowIso=new Date(now).toISOString().split("T")[0];const suffix=userId.replace(/[^a-zA-Z0-9]/g,"").slice(-5).toUpperCase()||"001";const accountId=userId==="usr_bft_001"?"BFT-PERS-001":`BFT-PERS-${suffix}`;const initialDeposit=0;db.prepare(`
    INSERT OR IGNORE INTO accounts (
      id, user_id, tier, tier_name, account_category, deposited_capital, size,
      initial_balance, current_balance, starting_day_equity, equity,
      daily_loss_limit_percent, max_overall_loss_percent, max_risk_per_trade_percent,
      status, phase, trading_days_completed, trades_count, win_rate,
      daily_withdrawals_unlocked, first_withdrawal_completed, created_date, created_at, updated_at
    ) VALUES (?, ?, 'personal', 'Personal Live Balance (Self-Funded)', 'personal_live', ?, ?, ?, ?, ?, ?, 0, 0, 100, 'active', 'personal_live', 14, 0, 0, 1, 1, ?, ?, ?)
  `).run(accountId,userId,initialDeposit,initialDeposit,initialDeposit,initialDeposit,initialDeposit,initialDeposit,nowIso,now-864e5*25,now);return getAccountById(accountId)}__name(ensurePersonalLiveAccountForUser,"ensurePersonalLiveAccountForUser");function creditPersonalAccountDepositInDb(params){const cleanAmount=Number(params.amountUsdt);if(!Number.isFinite(cleanAmount)||cleanAmount<=0){throw new Error("Deposit amount must be greater than $0.00.")}let personalAcc=ensurePersonalLiveAccountForUser(params.userId);if(params.accountId){const specific=getAccountById(params.accountId);if(specific&&specific.user_id===params.userId&&(specific.tier==="personal"||specific.accountCategory==="personal_live")){personalAcc=specific}}if(!personalAcc){throw new Error("Personal Live account could not be initialized for deposit.")}const now=Date.now();const nextDeposited=Number(((personalAcc.depositedCapital||0)+cleanAmount).toFixed(2));const nextInitial=Number(((personalAcc.initialBalance||0)+cleanAmount).toFixed(2));const nextCurrent=Number(((personalAcc.currentBalance||0)+cleanAmount).toFixed(2));const nextEquity=Number(((personalAcc.equity||0)+cleanAmount).toFixed(2));const nextStartingDay=Number(((personalAcc.startingDayEquity||0)+cleanAmount).toFixed(2));db.prepare(`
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
  `).run(nextDeposited,nextInitial,nextInitial,nextCurrent,nextStartingDay,nextEquity,now,personalAcc.id,params.userId);try{db.prepare(`UPDATE users SET self_balance = ? WHERE id = ?`).run(nextCurrent,params.userId)}catch{}return getAccountById(personalAcc.id)}__name(creditPersonalAccountDepositInDb,"creditPersonalAccountDepositInDb");function getAccountsForUser(userId){ensurePersonalLiveAccountForUser(userId);const rows=db.prepare(`SELECT * FROM accounts WHERE user_id = ? ORDER BY CASE WHEN tier = 'personal' OR account_category = 'personal_live' THEN 1 ELSE 0 END ASC, created_at DESC`).all(userId);return rows.map(mapAccountRowToTradingAccount)}__name(getAccountsForUser,"getAccountsForUser");function getAccountById(accountId){const row=db.prepare("SELECT * FROM accounts WHERE id = ?").get(accountId);return mapAccountRowToTradingAccount(row)}__name(getAccountById,"getAccountById");function createAccount(params){const now=Date.now();const nowIso=new Date(now).toISOString().split("T")[0];const newAccountId=`BFT-${Math.floor(1e4+Math.random()*89999)}`;const limits=getDynamicAccountLimits(params.tier,"funded");db.prepare(`
    INSERT INTO accounts (
      id, user_id, tier, tier_name, size, initial_balance, current_balance, starting_day_equity, equity,
      daily_loss_limit_percent, max_overall_loss_percent, max_risk_per_trade_percent, status, phase,
      trading_days_completed, trades_count, win_rate, daily_withdrawals_unlocked, first_withdrawal_completed,
      created_date, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, 0, 0, 0, ?, 0, ?, ?, ?)
  `).run(newAccountId,params.userId,limits.tier,params.tierName||"Direct Live Funded",params.size,params.size,params.size,params.size,params.size,limits.dailyLossLimitPercent,limits.maxOverallLossPercent,limits.maxRiskPerTradePercent||2,limits.initialPhase,params.dailyWithdrawalsUnlocked?1:0,nowIso,now,now);return getAccountById(newAccountId)}__name(createAccount,"createAccount");function terminateAllTrades(accountId){const now=Date.now();const openTrades=db.prepare("SELECT * FROM trades WHERE account_id = ? AND status = 'active'").all(accountId);for(const trade of openTrades){db.prepare("UPDATE trades SET status = 'cancelled', close_price = ?, pnl = ?, updated_at = ? WHERE id = ?").run(trade.strike_price,-Number(trade.investment),now,trade.id)}return{ok:true,terminatedCount:openTrades.length}}__name(terminateAllTrades,"terminateAllTrades");function updateAccountStateInDb(userId,accountId,updates){const existing=db.prepare("SELECT * FROM accounts WHERE id = ? AND user_id = ?").get(accountId,userId);if(!existing)throw new Error("Account not found or unauthorized.");if(updates.status==="breached"||updates.status==="hard-breached"){terminateAllTrades(accountId)}const now=Date.now();db.prepare(`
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
  `).run(updates.currentBalance!==void 0?updates.currentBalance:null,updates.equity!==void 0?updates.equity:null,updates.startingDayEquity!==void 0?updates.startingDayEquity:null,updates.status||null,updates.phase||null,updates.tradesCount!==void 0?updates.tradesCount:null,updates.winRate!==void 0?updates.winRate:null,updates.tradingDaysCompleted!==void 0?updates.tradingDaysCompleted:null,updates.certificateId||null,now,accountId,userId);return getAccountById(accountId)}__name(updateAccountStateInDb,"updateAccountStateInDb");function passChallengePhaseInDb(userId,accountId,provisionLiveDirectly=false){const existing=db.prepare("SELECT * FROM accounts WHERE id = ? AND user_id = ?").get(accountId,userId);if(!existing)throw new Error("Challenge account not found or unauthorized.");const now=Date.now();const nowIso=new Date(now).toISOString().split("T")[0];const certId=existing.certificate_id||`CERT-${existing.id}-${Math.floor(1e3+Math.random()*9e3)}`;const normType=normalizeChallengeAccountType(existing.tier||existing.account_type);const isToPhase2=!provisionLiveDirectly&&normType==="two_step"&&(existing.phase==="phase_1"||existing.challenge_phase==="phase_1");const lockedStatus=isToPhase2?"passed_phase_1":"passed";db.prepare(`
    UPDATE accounts SET
      status = ?,
      certificate_id = ?,
      updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(lockedStatus,certId,now,accountId,userId);const nextPhase=isToPhase2?"phase_2":"funded";const nextLimits=getDynamicAccountLimits(normType,nextPhase,{dailyDrawdown:existing.daily_loss_limit_percent,maxDrawdown:existing.max_overall_loss_percent});const nextPrefix=isToPhase2?"BFT-P2":"BFT-LIVE";const nextAccountId=`${nextPrefix}-${Math.floor(1e4+Math.random()*89999)}`;const baseTierName=String(existing.tier_name||"").replace(/\s*\(Phase \d\)/i,"");const nextTierName=isToPhase2?`${baseTierName} (Phase 2)`:`Real Funded (${baseTierName})`;const nextBalance=isToPhase2?Number(existing.size):Math.max(Number(existing.size),Number(existing.current_balance));db.prepare(`
    INSERT INTO accounts (
      id, user_id, tier, tier_name, size, initial_balance, current_balance, starting_day_equity, equity,
      daily_loss_limit_percent, max_overall_loss_percent, max_risk_per_trade_percent, status, phase,
      trading_days_completed, trades_count, win_rate, daily_withdrawals_unlocked, first_withdrawal_completed,
      certificate_id, created_date, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, 14, 0, 0, ?, 0, ?, ?, ?, ?)
  `).run(nextAccountId,userId,nextLimits.tier,nextTierName,existing.size,existing.size,nextBalance,nextBalance,nextBalance,nextLimits.dailyLossLimitPercent,nextLimits.maxOverallLossPercent,existing.max_risk_per_trade_percent||5,nextPhase,existing.daily_withdrawals_unlocked||0,!isToPhase2?certId:null,nowIso,now+1,now+1);return{lockedAccount:getAccountById(accountId),deployedAccount:getAccountById(nextAccountId),certificateId:certId,isRealFundedDeployed:!isToPhase2}}__name(passChallengePhaseInDb,"passChallengePhaseInDb");function lockUserProfile(userId,data){const user=getUserById(userId);if(!user)throw new Error("User not found.");const now=Date.now();if(user.profile_locked===1){db.prepare(`
      UPDATE users SET
        telegram_handle = COALESCE(?, telegram_handle),
        updated_at = ?
      WHERE id = ?
    `).run(data.telegramHandle||null,now,userId);return getUserById(userId)}const cleanName=data.fullName.trim();const cleanAddress=data.address.trim();const cleanDob=data.dateOfBirth.trim();const cleanCountry=(data.country||user.country||"United States").trim();db.prepare(`
    UPDATE users SET
      full_name = ?,
      address = ?,
      date_of_birth = ?,
      country = ?,
      telegram_handle = COALESCE(?, telegram_handle),
      profile_locked = 1,
      updated_at = ?
    WHERE id = ?
  `).run(cleanName,cleanAddress,cleanDob,cleanCountry,data.telegramHandle?.trim()||null,now,userId);const existingSub=getKycSubmissionForUser(userId);if(existingSub){db.prepare(`
      UPDATE kyc_submissions SET
        full_name = ?,
        address = ?,
        date_of_birth = ?,
        country = ?,
        profile_locked = 1,
        updated_at = ?
      WHERE user_id = ?
    `).run(cleanName,cleanAddress,cleanDob,cleanCountry,now,userId)}else{db.prepare(`
      INSERT INTO kyc_submissions (
        id, user_id, full_name, address, date_of_birth, country, profile_locked, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `).run(`KYC-SUB-${userId}-${now.toString(36)}`,userId,cleanName,cleanAddress,cleanDob,cleanCountry,user.kyc_status||"unverified",now,now)}return getUserById(userId)}__name(lockUserProfile,"lockUserProfile");function createKycDocumentRecord(data: {
  userId: string;
  docType?: string;
  documentNumber?: string;
  idFrontUrl?: string;
  idBackUrl?: string;
  selfieUrl?: string;
  extractedName?: string;
  status?: string;
  rejectionReason?: string;
}) {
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
      data.docType || 'ID Card',
      data.documentNumber || null,
      data.idFrontUrl || null,
      data.idBackUrl || null,
      data.selfieUrl || null,
      data.extractedName || null,
      data.status || 'pending',
      data.rejectionReason || null,
      now,
      now
    );
  } catch (err) {
    console.warn('Failed to insert kyc_documents record:', err);
  }
  return db.prepare('SELECT * FROM kyc_documents WHERE id = ?').get(id);
}
__name(createKycDocumentRecord, "createKycDocumentRecord");

function getKycDocumentsForUser(userId: string) {
  return db.prepare('SELECT * FROM kyc_documents WHERE user_id = ? ORDER BY created_at DESC').all(userId);
}
__name(getKycDocumentsForUser, "getKycDocumentsForUser");

function updateUserKycStatus(userId,data){const now=Date.now();const submittedIso=data.submittedAt||new Date(now).toISOString().split("T")[0];db.prepare(`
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
  `).run(data.status,data.docType||null,data.documentNumber||null,data.frontDocumentUrl||null,data.backDocumentUrl||null,data.selfieUrl||null,data.frontFileName||null,data.backFileName||null,data.selfieFileName||null,submittedIso,data.timerEndsAt||null,data.status,now,data.status,now,userId);const user=getUserById(userId);if(user){const existingSub=getKycSubmissionForUser(userId);const subStatus=data.status==="pending"?"Pending Verification":data.status;if(existingSub){db.prepare(`
        INSERT OR REPLACE INTO kyc_submissions (
          id, user_id, full_name, address, date_of_birth, country, profile_locked,
          doc_type, document_number, front_document_url, back_document_url, selfie_url, front_file_name, back_file_name, selfie_file_name,
          status, created_at, updated_at
        ) VALUES (
          (SELECT id FROM kyc_submissions WHERE user_id = ?), ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT created_at FROM kyc_submissions WHERE user_id = ?), ?
        )
      `).run(userId,userId,user.full_name,user.address||"N/A",user.date_of_birth||"N/A",user.country||"United States",data.docType||null,data.documentNumber||null,data.frontDocumentUrl||null,data.backDocumentUrl||null,data.selfieUrl||null,data.frontFileName||null,data.backFileName||null,data.selfieFileName||null,subStatus,userId,now)}else{db.prepare(`
        INSERT INTO kyc_submissions (
          id, user_id, full_name, address, date_of_birth, country, profile_locked,
          doc_type, document_number, front_document_url, back_document_url, selfie_url, front_file_name, back_file_name, selfie_file_name,
          status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(`KYC-SUB-${userId}-${now.toString(36)}`,userId,user.full_name||"Verified Trader",user.address||"",user.date_of_birth||"",user.country||"United States",data.docType||"ID Card",data.documentNumber||null,data.frontDocumentUrl||null,data.backDocumentUrl||null,data.selfieUrl||null,data.frontFileName||null,data.backFileName||null,data.selfieFileName||null,subStatus,now,now)}createKycDocumentRecord({userId,docType:data.docType,documentNumber:data.documentNumber,idFrontUrl:data.frontDocumentUrl,idBackUrl:data.backDocumentUrl,selfieUrl:data.selfieUrl,extractedName:user.full_name,status:data.status,rejectionReason:data.rejectionReason})}return getUserById(userId)}__name(updateUserKycStatus,"updateUserKycStatus");function processWithdrawalRequest(params){const user=getUserById(params.userId);if(!user)throw new Error("User not found.");if(user.kyc_status!=="verified"){throw new Error("Please complete your KYC verification to unlock withdrawals.")}const account=getAccountById(params.accountId);if(!account||account.user_id!==params.userId){throw new Error("Trading account not found or unauthorized.")}const isPersonalLive=account.tier==="personal"||account.account_category==="personal_live"||account.accountCategory==="personal_live"||account.phase==="personal_live";if(isPersonalLive){if(account.status!=="active"){throw new Error("Account is not active.")}const availableBalance=Math.max(0,Number(account.current_balance.toFixed(2)));if(availableBalance<10){throw new Error(`Minimum withdrawal threshold is $10.00. Current Personal Live balance is $${availableBalance.toFixed(2)}.`)}if(params.requestedAmount<10){throw new Error("Minimum withdrawal amount is $10.00 USD.")}if(params.requestedAmount>availableBalance){throw new Error(`Cannot withdraw more than your available Personal Live balance ($${availableBalance.toFixed(2)}).`)}const feeAmount2=Number((params.requestedAmount*.03).toFixed(2));const netPayout2=Number((params.requestedAmount-feeAmount2).toFixed(2));const now2=Date.now();const withdrawalId2=`WD-${Math.floor(5194e7+Math.random()*99999999)}`;const refNumber2=`0x${Math.random().toString(16).slice(2,10)}${Math.random().toString(16).slice(2,10)}`;db.prepare(`
      INSERT INTO withdrawals (
        id, user_id, account_id, gross_amount, net_profit, max_allowed_profit, profit_share_rate, fee_amount, net_payout,
        wallet_address, network, payment_method, status, reference_number, tx_hash, requested_at, processed_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1.00, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, NULL)
    `).run(withdrawalId2,params.userId,params.accountId,params.requestedAmount,availableBalance,availableBalance,feeAmount2,netPayout2,params.walletAddress,params.network,params.paymentMethod,refNumber2,refNumber2,now2);const updatedAccount2=getAccountById(account.id);const withdrawalRecord2=db.prepare("SELECT * FROM withdrawals WHERE id = ?").get(withdrawalId2);return{ok:true,withdrawal:withdrawalRecord2,updatedAccount:updatedAccount2,breakdown:{requestedAmount:params.requestedAmount,netProfit:availableBalance,maxAllowed80Percent:availableBalance,maxAllowed90Percent:availableBalance,profitShareRate:1,feeAmount:feeAmount2,netPayout:netPayout2,isPersonalLive:true}}}const isLiveFunded=account.tier!=="demo"&&account.tier!=="personal";if(!isLiveFunded){throw new Error("Account is not eligible for funded withdrawals.")}if(account.status!=="active"){throw new Error("Account is not active.")}const hasDailyAddon=Boolean(account.daily_withdrawals_unlocked||account.dailyWithdrawalsUnlocked);const lastFundedWd=db.prepare("SELECT MAX(requested_at) as last_req FROM withdrawals WHERE account_id = ? AND status NOT IN ('cancelled', 'rejected')").get(account.id);const lastReqMs=Number(lastFundedWd?.last_req||0);const nowCheckMs=Date.now();if(hasDailyAddon){if(lastReqMs>0&&(nowCheckMs-lastReqMs)<864e5){const hrsLeft=Math.max(1,Math.ceil(24-(nowCheckMs-lastReqMs)/36e5));throw new Error(`Daily Withdrawal Add-On active: Next payout unlocks in ${hrsLeft} hour(s).`)}}else{const createdBaseMs=Number(account.created_at||Date.parse(account.created_date||"")||nowCheckMs);const elapsedSinceCreationDays=Math.max(Math.floor((nowCheckMs-createdBaseMs)/864e5),Number(account.trading_days_completed||0));if(lastReqMs>0){const daysSinceLast=Math.floor((nowCheckMs-lastReqMs)/864e5);if(daysSinceLast<7){throw new Error(`Weekly Withdrawal Schedule: Standard payouts are available every 7 days (${7-daysSinceLast} day(s) remaining).`)}}else if(account.first_withdrawal_completed===0&&elapsedSinceCreationDays<7){throw new Error(`Weekly Withdrawal Schedule: Withdrawals unlock every 7 days starting from purchase/activation (${7-elapsedSinceCreationDays} day(s) remaining).`)}}const netProfit=Math.max(0,Number((account.current_balance-account.initial_balance).toFixed(2)));if(netProfit<250){throw new Error(`Minimum profit requirement is $250.00. Current net profit is $${netProfit.toFixed(2)}.`)}if(params.requestedAmount<250){throw new Error("Minimum withdrawal amount is $250.00 USD.")}if(params.requestedAmount>netProfit){throw new Error(`Cannot withdraw more than total accumulated profit ($${netProfit.toFixed(2)}). Initial funded balance cannot be withdrawn directly.`)}const maxAllowed90Percent=Number((netProfit*.9).toFixed(2));if(params.requestedAmount>maxAllowed90Percent){throw new Error(`Withdrawal exceeds the 90% reward split limit. Maximum allowable withdrawal is $${maxAllowed90Percent.toFixed(2)} (90% of $${netProfit.toFixed(2)} net generated profit).`)}const feeAmount=Number((params.requestedAmount*.1).toFixed(2));const netPayout=Number((params.requestedAmount-feeAmount).toFixed(2));const now=Date.now();const withdrawalId=`WD-${Math.floor(5194e7+Math.random()*99999999)}`;const refNumber=`0x${Math.random().toString(16).slice(2,10)}${Math.random().toString(16).slice(2,10)}`;db.prepare(`
    INSERT INTO withdrawals (
      id, user_id, account_id, gross_amount, net_profit, max_allowed_profit, profit_share_rate, fee_amount, net_payout,
      wallet_address, network, payment_method, status, reference_number, tx_hash, requested_at, processed_at
    ) VALUES (?, ?, ?, ?, ?, ?, 0.90, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, NULL)
  `).run(withdrawalId,params.userId,params.accountId,params.requestedAmount,netProfit,maxAllowed90Percent,feeAmount,netPayout,params.walletAddress,params.network,params.paymentMethod,refNumber,refNumber,now);if(user.referred_by){const isVip=user.registered_tier==="vip";const bonusRate=isVip?.1:.08;const affiliateTier=isVip?"vip":"basic";const bonusAmount=Number((params.requestedAmount*bonusRate).toFixed(2));const commId=`COMM-WD-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,6)}`;db.prepare(`
      INSERT INTO commissions (
        id, sponsor_id, referred_user_id, source_type, tier_level, package_name, base_amount, rate, commission_amount, affiliate_tier, status, created_at
      ) VALUES (?, ?, ?, 'withdrawal', 1, ?, ?, ?, ?, ?, 'paid', ?)
    `).run(commId,user.referred_by,user.id,`Direct Referral Payout Bonus (${(bonusRate*100).toFixed(0)}% of $${params.requestedAmount.toFixed(2)} Withdrawal by ${user.full_name})`,params.requestedAmount,bonusRate,bonusAmount,affiliateTier,now)}const updatedAccount=getAccountById(account.id);const withdrawalRecord=db.prepare("SELECT * FROM withdrawals WHERE id = ?").get(withdrawalId);return{ok:true,withdrawal:withdrawalRecord,updatedAccount,breakdown:{requestedAmount:params.requestedAmount,netProfit,maxAllowed80Percent:maxAllowed90Percent,maxAllowed90Percent,feeAmount,netPayout}}}__name(processWithdrawalRequest,"processWithdrawalRequest");function syncSupabaseProfilesToAffiliateTree(profilesList){if(!Array.isArray(profilesList)||profilesList.length===0)return;const now=Date.now();for(const p of profilesList){if(!p?.id)continue;const id=String(p.id).trim();const email=String(p.email||`${id.slice(0,8)}@bft.io`).trim().toLowerCase();const fullName=String(p.full_name||p.name||email.split("@")[0]||"Trader").trim();const refCode=String(p.referral_code||`BFT-${id.replace(/[^a-zA-Z0-9]/g,"").slice(0,6).toUpperCase()}`).trim();const referredBy=p.referred_by?String(p.referred_by).trim():null;const existing=getUserById(id)||getUserByEmail(email);if(!existing){try{db.prepare(`
          INSERT OR IGNORE INTO users (id, email, full_name, referral_code, referred_by, kyc_status, profile_locked, country, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'unverified', 0, 'United States', ?, ?)
        `).run(id,email,fullName,refCode,referredBy,now,now)}catch{const fallbackRef=`BFT-${Math.floor(1e5+Math.random()*899999)}`;db.prepare(`
          INSERT OR IGNORE INTO users (id, email, full_name, referral_code, referred_by, kyc_status, profile_locked, country, created_at, updated_at)
          VALUES (?, ?, ?, ?, ?, 'unverified', 0, 'United States', ?, ?)
        `).run(id,email,fullName,fallbackRef,referredBy,now,now)}}else if(referredBy&&!existing.referred_by&&existing.id!==referredBy){db.prepare("UPDATE users SET referred_by = ?, updated_at = ? WHERE id = ?").run(referredBy,now,existing.id)}}for(const p of profilesList){if(!p?.id||!p?.referred_by)continue;const userId=String(p.id).trim();const sponsorId=String(p.referred_by).trim();if(userId&&sponsorId&&userId!==sponsorId){try{linkUplineReferrals(sponsorId,userId,now)}catch{}}}}__name(syncSupabaseProfilesToAffiliateTree,"syncSupabaseProfilesToAffiliateTree");function creditPurchaseCommissions(buyerUserId,packageName,packagePrice,referralCodeUsed){let buyer=getUserById(buyerUserId);const now=Date.now();if(referralCodeUsed&&buyer&&!buyer.referred_by){const sponsor=getUserByReferralCode(referralCodeUsed);if(sponsor&&sponsor.id!==buyer.id){const sponsorNetwork=db.prepare("SELECT referred_user_id FROM referrals WHERE sponsor_id = ?").all(sponsor.id);let sponsorActiveCount=0;for(const node of sponsorNetwork){const pur=getLatestPurchaseForUserInDb(node.referred_user_id);if(pur&&Number(pur.amount)>0)sponsorActiveCount+=1}const regTier=sponsorActiveCount>=1e3?"vip":"basic";db.prepare("UPDATE users SET referred_by = ?, registered_tier = ? WHERE id = ?").run(sponsor.id,regTier,buyer.id);linkUplineReferrals(sponsor.id,buyer.id,now);buyer=getUserById(buyerUserId)}}if(!buyer?.referred_by)return[];try{linkUplineReferrals(buyer.referred_by,buyer.id,now)}catch{}const isVipReferral=buyer.registered_tier==="vip";const effectiveTier=isVipReferral?"vip":"basic";const l1Rate=isVipReferral?.15:.1;const l2Rate=isVipReferral?.08:.05;const l3Rate=isVipReferral?.05:.02;const commissionsRecorded=[];const l1SponsorId=buyer.referred_by;const l1Amount=Number((packagePrice*l1Rate).toFixed(2));const l1Id=`COMM-P1-${now.toString(36)}-${Math.random().toString(36).slice(2,5)}`;db.prepare(`
    INSERT INTO commissions (id, sponsor_id, referred_user_id, source_type, tier_level, package_name, base_amount, rate, commission_amount, affiliate_tier, status, created_at)
    VALUES (?, ?, ?, 'purchase', 1, ?, ?, ?, ?, ?, 'paid', ?)
  `).run(l1Id,l1SponsorId,buyer.id,packageName,packagePrice,l1Rate,l1Amount,effectiveTier,now);commissionsRecorded.push({id:l1Id,level:1,sponsorId:l1SponsorId,referredUserId:buyer.id,referredUserName:buyer.full_name,referredUserEmail:buyer.email,packageName,packagePrice,rate:l1Rate,amount:l1Amount,affiliateTier:effectiveTier});const l1User=getUserById(l1SponsorId);if(l1User?.referred_by&&l1User.referred_by!==buyer.id){const l2SponsorId=l1User.referred_by;const l2Amount=Number((packagePrice*l2Rate).toFixed(2));const l2Id=`COMM-P2-${now.toString(36)}-${Math.random().toString(36).slice(2,5)}`;db.prepare(`
      INSERT INTO commissions (id, sponsor_id, referred_user_id, source_type, tier_level, package_name, base_amount, rate, commission_amount, affiliate_tier, status, created_at)
      VALUES (?, ?, ?, 'purchase', 2, ?, ?, ?, ?, ?, 'paid', ?)
    `).run(l2Id,l2SponsorId,buyer.id,packageName,packagePrice,l2Rate,l2Amount,effectiveTier,now);commissionsRecorded.push({id:l2Id,level:2,sponsorId:l2SponsorId,referredUserId:buyer.id,referredUserName:buyer.full_name,referredUserEmail:buyer.email,packageName,packagePrice,rate:l2Rate,amount:l2Amount,affiliateTier:effectiveTier});const l2User=getUserById(l2SponsorId);if(l2User?.referred_by&&l2User.referred_by!==buyer.id){const l3SponsorId=l2User.referred_by;const l3Amount=Number((packagePrice*l3Rate).toFixed(2));const l3Id=`COMM-P3-${now.toString(36)}-${Math.random().toString(36).slice(2,5)}`;db.prepare(`
        INSERT INTO commissions (id, sponsor_id, referred_user_id, source_type, tier_level, package_name, base_amount, rate, commission_amount, affiliate_tier, status, created_at)
        VALUES (?, ?, ?, 'purchase', 3, ?, ?, ?, ?, ?, 'paid', ?)
      `).run(l3Id,l3SponsorId,buyer.id,packageName,packagePrice,l3Rate,l3Amount,effectiveTier,now);commissionsRecorded.push({id:l3Id,level:3,sponsorId:l3SponsorId,referredUserId:buyer.id,referredUserName:buyer.full_name,referredUserEmail:buyer.email,packageName,packagePrice,rate:l3Rate,amount:l3Amount,affiliateTier:effectiveTier})}}return commissionsRecorded}__name(creditPurchaseCommissions,"creditPurchaseCommissions");const DB_INACTIVE_STATUSES=new Set(["pending","failed","declined","rejected","expired","cancelled","canceled","unpaid","void","registered","breached","hard-breached","soft-breached"]);function isDbItemActive(status){const s=String(status||"").trim().toLowerCase();return!s||!DB_INACTIVE_STATUSES.has(s)}function isDbItemSelfFunded(item){const t=String(item?.accountType||item?.account_type||item?.tier||"").trim().toLowerCase();const sku=String(item?.sku||item?.package_sku||"").trim().toUpperCase();const name=String(item?.name||item?.package_name||"").trim();if(t==="self_funded"||t==="self-funded"||t==="personal"||t==="personal_live"||t==="self_capital")return true;if(sku.startsWith("BFT-SELF")||sku.startsWith("PERS"))return true;return/self[-\s]*funded|self[-\s]*capital|personal\s*live/i.test(name)&&!/1[-\s]*step|2[-\s]*step|one[-\s]*step|two[-\s]*step|instant\s*funded|evaluation/i.test(name)}function isDbItemFundedChallenge(item){const t=String(item?.accountType||item?.account_type||item?.tier||"").trim().toLowerCase();const name=String(item?.name||item?.package_name||"").trim();if(t==="demo"||/\bdemo\b/i.test(name))return false;if(isDbItemSelfFunded(item))return false;return Number(item?.amount||0)>0}function getAllPurchasesForUserInDb(userId){if(!userId)return[];const collected=[];const seenIds=new Set;const representedAccountIds=new Set;const pushItem=item=>{const amt=Number(item.amount||0);if(!Number.isFinite(amt)||amt<=0)return;const cleanId=item.id?String(item.id).trim():"";const isSynthetic=cleanId.startsWith("TA-");if(cleanId&&seenIds.has(cleanId))return;if(isSynthetic&&item.accountId&&representedAccountIds.has(String(item.accountId)))return;if(cleanId)seenIds.add(cleanId);if(item.accountId)representedAccountIds.add(String(item.accountId));collected.push(item)};try{const rows=db.prepare("SELECT * FROM user_purchases WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").all(userId);for(const pur of rows){if(String(pur.id||"").startsWith("PUR-SYNC-"))continue;pushItem({id:String(pur.id),accountId:pur.account_id?String(pur.account_id):null,name:pur.package_name||"Challenge Package",sku:pur.package_sku||pur.package_id||"BFT-PKG",amount:Number(pur.package_amount??pur.amount??0),accountType:pur.account_type||"challenge",status:pur.status||"completed",createdAt:pur.created_at?new Date(Number(pur.created_at)).toISOString():void 0})}}catch{}try{const deps=db.prepare("SELECT * FROM crypto_deposits WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").all(userId);for(const dep of deps){pushItem({id:String(dep.id),accountId:dep.account_id?String(dep.account_id):null,name:dep.package_name||(dep.account_type==="self_funded"?"Self-Funded Deposit":"Challenge Package"),sku:dep.package_sku||dep.sku||"BFT-PKG",amount:Number(dep.amount??0),accountType:dep.account_type||"challenge",status:dep.status||"pending",createdAt:dep.created_at?new Date(Number(dep.created_at)).toISOString():void 0})}}catch{}try{const bankDeps=db.prepare("SELECT * FROM deposits WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").all(userId);for(const dep of bankDeps){pushItem({id:String(dep.id),accountId:dep.account_id?String(dep.account_id):null,name:dep.package_name||(dep.account_type==="self_funded"?"Self-Funded Deposit":"Challenge Package"),sku:dep.package_sku||dep.sku||"BFT-PKG",amount:Number(dep.amount??0),accountType:dep.account_type||"self_funded",status:dep.status||"pending",createdAt:dep.created_at?new Date(Number(dep.created_at)).toISOString():void 0})}}catch{}try{const accts=db.prepare("SELECT * FROM accounts WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").all(userId);for(const acc of accts){const tierLower=String(acc.tier||"").toLowerCase();const catLower=String(acc.account_category||"").toLowerCase();if(tierLower==="demo"||catLower==="demo")continue;const isPersonal=tierLower==="personal"||catLower==="personal_live"||String(acc.phase||"").toLowerCase()==="personal_live";const amt=Number(isPersonal?acc.deposited_capital??acc.initial_balance??acc.current_balance??0:acc.size??acc.initial_balance??0);if(amt<=0)continue;pushItem({id:`TA-${acc.id}`,accountId:String(acc.id),name:acc.tier_name||(isPersonal?"Self-Funded Live Wallet":`Funded ${acc.tier||"Challenge"}`),sku:isPersonal?"BFT-SELF":"BFT-CHAL",amount:amt,accountType:isPersonal?"self_funded":"challenge",status:acc.status||"active",createdAt:acc.created_at?new Date(Number(acc.created_at)).toISOString():void 0})}}catch{}if(collected.length===0){try{const comms=db.prepare("SELECT * FROM commissions WHERE referred_user_id = ? AND source_type != 'withdrawal' ORDER BY created_at DESC LIMIT 100").all(userId);for(const comm of comms){const amt=Number(comm.base_amount??0);if(amt<=0)continue;const cleanName=String(comm.package_name||"").replace(/^Level\s*\d+\s*Commission:\s*/i,"").trim();pushItem({id:String(comm.id),accountId:null,name:cleanName||"Challenge Package",sku:"BFT-PKG",amount:amt,accountType:"challenge",status:comm.status||"completed",createdAt:comm.created_at?new Date(Number(comm.created_at)).toISOString():void 0})}}catch{}}return collected}__name(getAllPurchasesForUserInDb,"getAllPurchasesForUserInDb");function getLatestPurchaseForUserInDb(userId){const all=getAllPurchasesForUserInDb(userId);const activeAll=all.filter(p=>isDbItemActive(p.status));const first=activeAll[0]||all[0];if(!first)return null;return{package_name:first.name,package_sku:first.sku||"BFT-PKG",amount:first.amount,status:first.status,accountType:first.accountType,created_at:first.createdAt}}__name(getLatestPurchaseForUserInDb,"getLatestPurchaseForUserInDb");function getAffiliateDashboardStats(userId){let targetId=(userId||"").trim();if(!targetId){return{stats:{totalEarned:0,unpaidEarnings:0,paidEarnings:0,level1Earnings:0,level2Earnings:0,level3Earnings:0,withdrawalEarnings:0,teamSize:0,totalRegisteredReferrals:0,activeDepositedCount:0,activeFundedCount:0,totalPurchasedAccountsCount:0,isVipUnlocked:false,recentCommissions:[],networkTree:[]}}}let commissions=db.prepare(`SELECT c.*, u.full_name as referred_user_name, u.email as referred_user_email
        FROM commissions c
        LEFT JOIN users u ON c.referred_user_id = u.id
        WHERE c.sponsor_id = ?
        ORDER BY c.created_at DESC`).all(targetId);let referrals=db.prepare(`SELECT r.*, u.full_name, u.email, u.self_balance, u.created_at as joined_at
        FROM referrals r
        JOIN users u ON r.referred_user_id = u.id
        WHERE r.sponsor_id = ?
        ORDER BY r.tier_level ASC, r.created_at DESC`).all(targetId);let totalEarnings=0;let level1Earnings=0;let level2Earnings=0;let level3Earnings=0;let withdrawalBonusEarnings=0;for(const c of commissions){totalEarnings+=c.commission_amount;if(c.source_type==="withdrawal"){withdrawalBonusEarnings+=c.commission_amount}if(c.tier_level===1)level1Earnings+=c.commission_amount;if(c.tier_level===2)level2Earnings+=c.commission_amount;if(c.tier_level===3)level3Earnings+=c.commission_amount}const enrichedReferrals=referrals.map(r=>{const allPurchases=getAllPurchasesForUserInDb(r.referred_user_id);const activePurchases=allPurchases.filter(p=>isDbItemActive(p.status)&&Number(p.amount||0)>0);const activeFundedChallenges=activePurchases.filter(p=>isDbItemFundedChallenge(p));const activeSelfDeposits=activePurchases.filter(p=>isDbItemSelfFunded(p));const hasActiveFunded=activeFundedChallenges.length>0;const selfCapitalDepositAmount=Number(activeSelfDeposits.reduce((s,p)=>s+Number(p.amount||0),0).toFixed(2));const liveSelfBalance=Number(r.self_balance||0);const hasActiveSelfCapitalDeposit=selfCapitalDepositAmount>0||liveSelfBalance>0;const latestPurchase=activePurchases[0]||allPurchases[0];const totalPurchaseAmount=Number(allPurchases.reduce((s,p)=>s+Number(p.amount||0),0).toFixed(2));return{...r,package_name:latestPurchase?.name||null,package_sku:latestPurchase?.sku||null,package_price:latestPurchase?.amount||0,latestPurchase:latestPurchase?{id:latestPurchase.id,accountId:latestPurchase.accountId,name:latestPurchase.name,sku:latestPurchase.sku,amount:latestPurchase.amount,accountType:latestPurchase.accountType,status:latestPurchase.status,createdAt:latestPurchase.createdAt}:void 0,purchases:allPurchases,accountCount:allPurchases.length,totalPurchaseAmount,hasActiveFunded,hasActiveSelfCapitalDeposit,selfCapitalDepositAmount:selfCapitalDepositAmount>0?selfCapitalDepositAmount:liveSelfBalance,accountBalance:liveSelfBalance}});const networkTree=enrichedReferrals.map(r=>({id:r.referred_user_id,fullName:r.full_name||"Trader",email:r.email,level:r.tier_level||1,joinedDate:r.joined_at?new Date(Number(r.joined_at)).toISOString():void 0,latestPurchase:r.latestPurchase,purchases:r.purchases,accountCount:r.accountCount,totalPurchaseAmount:r.totalPurchaseAmount,hasActiveFunded:r.hasActiveFunded,hasActiveSelfCapitalDeposit:r.hasActiveSelfCapitalDeposit,selfCapitalDepositAmount:r.selfCapitalDepositAmount,accountBalance:r.accountBalance}));const totalRegisteredReferrals=networkTree.length;const activeDepositedCount=networkTree.filter(n=>n.hasActiveSelfCapitalDeposit).length;const activeFundedCount=networkTree.filter(n=>n.hasActiveFunded).length;const totalPurchasedAccountsCount=networkTree.reduce((sum,n)=>sum+(Array.isArray(n.purchases)?n.purchases.filter(p=>isDbItemActive(p.status)).length:0),0);const vipThreshold=1e3;const isVipUnlocked=activeFundedCount>=vipThreshold;const remainingToVip=Math.max(0,vipThreshold-activeFundedCount);const vipProgressPercent=Math.min(100,Number((activeFundedCount/vipThreshold*100).toFixed(1)));const affiliateTier=isVipUnlocked?"vip":"basic";const milestoneRewardAmount=1e4;const normalizedCommissions=commissions.map(c=>({...c,affiliate_tier:c.affiliate_tier||(c.rate>=.15||c.source_type==="withdrawal"&&c.rate>=.1?"vip":"basic")}));return{totalEarnings:Number(totalEarnings.toFixed(2)),level1Earnings:Number(level1Earnings.toFixed(2)),level2Earnings:Number(level2Earnings.toFixed(2)),level3Earnings:Number(level3Earnings.toFixed(2)),withdrawalBonusEarnings:Number(withdrawalBonusEarnings.toFixed(2)),teamSize:totalRegisteredReferrals,totalRegisteredReferrals,activeDepositedCount,activeFundedCount,totalPurchasedAccountsCount,vipThreshold,vipProgressPercent,remainingToVip,isVipUnlocked,affiliateTier,milestoneRewardAmount,level1Count:networkTree.filter(r=>r.level===1&&r.hasActiveFunded).length,level2Count:networkTree.filter(r=>r.level===2&&r.hasActiveFunded).length,level3Count:networkTree.filter(r=>r.level===3&&r.hasActiveFunded).length,registeredLevel1Count:referrals.filter(r=>r.tier_level===1).length,registeredLevel2Count:referrals.filter(r=>r.tier_level===2).length,registeredLevel3Count:referrals.filter(r=>r.tier_level===3).length,recentCommissions:normalizedCommissions.slice(0,50),referrals:enrichedReferrals.slice(0,50),networkTree}}__name(getAffiliateDashboardStats,"getAffiliateDashboardStats");function getWeeklyLeaderboardQuery(){const rows=db.prepare("SELECT * FROM leaderboard ORDER BY rank ASC").all();return rows.map(r=>({id:r.id,rank:r.rank,name:r.name,country:r.country,flag:r.flag,accountTier:r.account_tier,profit:r.profit,winRate:r.win_rate,payoutTime:r.payout_time}))}__name(getWeeklyLeaderboardQuery,"getWeeklyLeaderboardQuery");function getFundedLeaderboardQuery(){const rows=db.prepare("SELECT * FROM funded_leaderboard ORDER BY rank ASC").all();return rows.map(r=>({id:r.id,rank:r.rank,name:r.name,country:r.country,flag:r.flag,isoCode:r.iso_code,accountTier:r.account_tier,profit:r.profit,winRate:r.win_rate,payoutTime:r.payout_time,category:"funded"}))}__name(getFundedLeaderboardQuery,"getFundedLeaderboardQuery");function getSelfFundedLeaderboardQuery(){const seedRows=db.prepare("SELECT * FROM self_funded_leaderboard ORDER BY rank ASC").all();const activeUsers=db.prepare(`
    SELECT u.id, u.full_name, u.email, u.country, u.self_balance,
           (SELECT COUNT(*) FROM trades t WHERE t.user_id = u.id AND t.status IN ('won', 'lost')) as trade_count,
           (SELECT COUNT(*) FROM trades t WHERE t.user_id = u.id AND t.status = 'won') as win_count
    FROM users u
    WHERE u.self_balance > 0 AND u.role != 'admin'
    ORDER BY u.self_balance DESC
    LIMIT 20
  `).all();const aaravEntry={id:"slf_in_01",rank:1,name:"Aarav Sharma",country:"India",flag:"🇮🇳",isoCode:"IN",category:"self_funded",accountTier:"Self-Funded VIP Live",profit:40056.61,winRate:83.1,payoutTime:"0m 58s"};const yohanEntry={id:"slf_lk_yohan",rank:8,name:"Yohan Siriwardhana",country:"Sri Lanka",flag:"🇱🇰",isoCode:"LK",category:"self_funded",accountTier:"Self-Funded Live",profit:10067.81,winRate:74.6,payoutTime:"1m 14s"};const pool=[yohanEntry];const addedNames=new Set(["aarav sharma","yohan siriwardhana","ashen fernando"]);for(const u of activeUsers){const rawName=String(u.full_name||u.email?.split("@")[0]||"Trader").trim();const lower=rawName.toLowerCase();if(addedNames.has(lower)||lower==="loading"||lower==="null")continue;addedNames.add(lower);const winRate=u.trade_count>0?Number(((u.win_count/u.trade_count)*100).toFixed(1)):76.5;const profit=Math.min(38500,Number(Number(u.self_balance).toFixed(2)));pool.push({id:`usr_slf_${u.id}`,rank:2,name:rawName,country:u.country||"Bangladesh",flag:getCountryFlag(u.country||"Bangladesh"),isoCode:(u.country||"BD").slice(0,2).toUpperCase(),countryCode:(u.country||"BD").slice(0,2).toUpperCase(),category:"self_funded",accountTier:profit>2e4?"Self-Funded VIP Live":"Self-Funded Live",profit,winRate,payoutTime:"1m 15s"})}for(const s of seedRows){const sName=String(s.name||"").trim();const lower=sName.toLowerCase();if(s.rank===1||lower.includes("ashen fernando")||addedNames.has(lower))continue;addedNames.add(lower);pool.push({id:s.id,rank:s.rank,name:s.name,country:s.country,flag:s.flag,isoCode:s.iso_code||"IN",category:"self_funded",accountTier:s.account_tier,profit:Math.min(s.profit,39900),winRate:s.win_rate,payoutTime:s.payout_time})}pool.sort((a,b)=>b.profit-a.profit);return[aaravEntry,...pool.slice(0,14)].sort((a,b)=>b.profit-a.profit).map((t,idx)=>({...t,rank:idx+1}))}__name(getSelfFundedLeaderboardQuery,"getSelfFundedLeaderboardQuery");function recordAdminAuditLog(adminUserId,action,targetId,targetType,details){const id=`AUDIT-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,6)}`;db.prepare(`
    INSERT INTO admin_audit_logs (id, admin_user_id, action, target_id, target_type, details, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id,adminUserId,action,targetId,targetType,details?typeof details==="string"?details:JSON.stringify(details):null,Date.now())}__name(recordAdminAuditLog,"recordAdminAuditLog");function getAdminMetrics(){const totalUsers=Number(db.prepare("SELECT COUNT(*) as c FROM users").get()?.c||0);const totalAccounts=Number(db.prepare("SELECT COUNT(*) as c FROM accounts").get()?.c||0);const totalActiveBalance=Number(db.prepare("SELECT SUM(current_balance) as s FROM accounts").get()?.s||0);const totalDeposited=Number(db.prepare("SELECT SUM(deposited_capital) as s FROM accounts").get()?.s||0);const pendingDeposits=Number(db.prepare("SELECT COUNT(*) as c FROM deposits WHERE status = 'pending'").get()?.c||0);const pendingDepositsSum=Number(db.prepare("SELECT SUM(amount) as s FROM deposits WHERE status = 'pending'").get()?.s||0);const pendingWithdrawals=Number(db.prepare("SELECT COUNT(*) as c FROM withdrawals WHERE status = 'pending'").get()?.c||0);const pendingWithdrawalsSum=Number(db.prepare("SELECT SUM(gross_amount) as s FROM withdrawals WHERE status = 'pending'").get()?.s||0);const pendingKyc=Number(db.prepare("SELECT COUNT(*) as c FROM users WHERE kyc_status IN ('pending', 'Pending Verification')").get()?.c||0);const totalCommissions=Number(db.prepare("SELECT SUM(commission_amount) as s FROM commissions WHERE status = 'paid'").get()?.s||0);const totalAffiliates=Number(db.prepare("SELECT COUNT(DISTINCT sponsor_id) as c FROM referrals").get()?.c||0);return{totalUsers,totalAccounts,totalActiveBalance:Number(totalActiveBalance.toFixed(2)),totalDeposited:Number(totalDeposited.toFixed(2)),pendingDepositsCount:pendingDeposits,pendingDepositsAmount:Number(pendingDepositsSum.toFixed(2)),pendingWithdrawalsCount:pendingWithdrawals,pendingWithdrawalsAmount:Number(pendingWithdrawalsSum.toFixed(2)),pendingKycCount:pendingKyc,totalCommissionsPaid:Number(totalCommissions.toFixed(2)),totalAffiliatesCount:totalAffiliates}}__name(getAdminMetrics,"getAdminMetrics");function getAdminUsersList(){const users=db.prepare(`
    SELECT u.*,
           (SELECT COUNT(*) FROM accounts a WHERE a.user_id = u.id) as accounts_count,
           (SELECT SUM(current_balance) FROM accounts a WHERE a.user_id = u.id) as total_balance,
           (SELECT full_name FROM users s WHERE s.id = u.referred_by) as sponsor_name
    FROM users u
    ORDER BY u.created_at DESC
  `).all();return users.map(u=>{const userAccounts=db.prepare("SELECT * FROM accounts WHERE user_id = ? ORDER BY created_at DESC").all(u.id);return{id:u.id,email:u.email,fullName:u.full_name,role:u.role||"trader",avatarUrl:u.avatar_url,country:u.country,referralCode:u.referral_code,referredBy:u.referred_by,sponsorName:u.sponsor_name||null,kycStatus:u.kyc_status,profileLocked:Boolean(u.profile_locked),address:u.address,dateOfBirth:u.date_of_birth,telegramHandle:u.telegram_handle,selfBalance:u.self_balance??0,accountsCount:u.accounts_count||0,totalBalance:Number((u.total_balance||0).toFixed(2)),createdAt:u.created_at,accounts:userAccounts.map(mapAccountRowToTradingAccount)}})}__name(getAdminUsersList,"getAdminUsersList");function adminUpdateAccountBalance(params){const account=db.prepare("SELECT * FROM accounts WHERE id = ?").get(params.accountId);if(!account)throw new Error(`Trading account ${params.accountId} not found.`);const oldBalance=Number(account.current_balance);const targetBalance=Number(Number(params.newBalance).toFixed(2));if(!Number.isFinite(targetBalance)||targetBalance<0){throw new Error("New balance must be a non-negative number.")}const delta=targetBalance-oldBalance;const newEquity=Number((account.equity+delta).toFixed(2));const newStartingDay=Number((account.starting_day_equity+delta).toFixed(2));const now=Date.now();db.prepare(`
    UPDATE accounts SET
      current_balance = ?,
      equity = ?,
      starting_day_equity = ?,
      updated_at = ?
    WHERE id = ?
  `).run(targetBalance,newEquity,newStartingDay,now,params.accountId);if(account.tier==="personal"||account.account_category==="personal_live"||String(params.accountId).includes("PERS")){try{db.prepare(`UPDATE users SET self_balance = ? WHERE id = ?`).run(targetBalance,account.user_id)}catch{}}else if(account.tier==="demo"||account.account_category==="demo"||String(params.accountId).includes("DEMO")){try{db.prepare(`UPDATE users SET demo_balance = ? WHERE id = ?`).run(targetBalance,account.user_id)}catch{}}else if(account.phase==="funded"){try{db.prepare(`UPDATE users SET funded_balance = ? WHERE id = ?`).run(targetBalance,account.user_id)}catch{}}recordAdminAuditLog(params.adminUserId,"MODIFY_BALANCE",params.accountId,"account",{oldBalance,newBalance:targetBalance,delta,reason:params.reason});return getAccountById(params.accountId)}__name(adminUpdateAccountBalance,"adminUpdateAccountBalance");function adminSetUserRole(userId,newRole,adminUserId){const user=getUserById(userId);if(!user)throw new Error("User not found.");db.prepare("UPDATE users SET role = ?, updated_at = ? WHERE id = ?").run(newRole,Date.now(),userId);recordAdminAuditLog(adminUserId,"CHANGE_ROLE",userId,"user",{oldRole:user.role,newRole});return getUserById(userId)}__name(adminSetUserRole,"adminSetUserRole");const depositAlterColumns=[`ALTER TABLE deposits ADD COLUMN wallet_address TEXT DEFAULT 'TWr3rLWrWGBcfwix5osJwAwMXmpcu4PNSp';`,`ALTER TABLE deposits ADD COLUMN package_name TEXT;`,`ALTER TABLE deposits ADD COLUMN sku TEXT;`,`ALTER TABLE deposits ADD COLUMN package_sku TEXT;`,`ALTER TABLE deposits ADD COLUMN account_type TEXT DEFAULT 'self_funded';`,`ALTER TABLE deposits ADD COLUMN is_fulfilled INTEGER DEFAULT 0;`,`ALTER TABLE deposits ADD COLUMN expires_at INTEGER;`,`ALTER TABLE crypto_deposits ADD COLUMN package_sku TEXT;`,`ALTER TABLE crypto_deposits ADD COLUMN is_fulfilled INTEGER DEFAULT 0;`,`ALTER TABLE crypto_deposits ADD COLUMN processed_at INTEGER;`,`ALTER TABLE crypto_deposits ADD COLUMN expires_at INTEGER;`,`CREATE TABLE IF NOT EXISTS user_purchases (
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
  );`,`ALTER TABLE user_purchases ADD COLUMN processed_at INTEGER;`,`ALTER TABLE user_purchases ADD COLUMN expires_at INTEGER;`,`CREATE TABLE IF NOT EXISTS transactions (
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
  );`];for(const stmt of depositAlterColumns){try{db.exec(stmt)}catch{}}function expireStalePendingDepositsInDb(nowMs=Date.now(),expiryWindowMs=DEPOSIT_EXPIRY_MS){const cutoffMs=nowMs-expiryWindowMs;let expiredRows=[];try{expiredRows=db.prepare(`SELECT id FROM crypto_deposits WHERE status = 'pending' AND created_at <= ?`).all(cutoffMs)}catch{expiredRows=[]}const expiredIds=expiredRows.map(r=>String(r.id));try{db.prepare(`UPDATE crypto_deposits
       SET status = 'failed',
           is_fulfilled = 0,
           account_id = NULL,
           processed_at = ?
       WHERE status = 'pending' AND created_at <= ?`).run(nowMs,cutoffMs)}catch{}try{db.prepare(`UPDATE deposits
       SET status = 'failed',
           is_fulfilled = 0,
           account_id = NULL,
           decline_reason = 'Expired after 1 hour (60 minutes) without blockchain confirmation',
           processed_at = ?
       WHERE status = 'pending' AND created_at <= ?`).run(nowMs,cutoffMs)}catch{}try{db.prepare(`UPDATE transactions
       SET status = 'failed',
           account_id = NULL,
           processed_at = ?
       WHERE status = 'pending' AND created_at <= ?`).run(nowMs,cutoffMs)}catch{}try{db.prepare(`UPDATE user_purchases
       SET status = 'failed',
           account_id = NULL,
           processed_at = ?
       WHERE status = 'pending' AND created_at <= ?`).run(nowMs,cutoffMs)}catch{}return{expiredCount:expiredIds.length,expiredIds,cutoffMs}}__name(expireStalePendingDepositsInDb,"expireStalePendingDepositsInDb");function createUserPurchaseRecord(params){const now=params.createdAtMs??Date.now();const expiresAt=now+DEPOSIT_EXPIRY_MS;const id=params.id||`PUR-${now.toString(36).toUpperCase()}-${Math.floor(1e3+Math.random()*9e3)}`;const cleanAmount=Number(Math.max(.01,Number(params.amount||0)).toFixed(2));const cleanPkgAmount=Number(Math.max(.01,Number(params.packageAmount??params.amount??0)).toFixed(2));const accountType=params.accountType==="self_funded"?"self_funded":"challenge";const sku=String(params.packageSku||params.packageId||"BFT-2S-10K").trim().toUpperCase();const packageId=String(params.packageId||sku).trim();const packageName=String(params.packageName||"Challenge Package").trim();const status=normalizeCryptoDepositStatus(params.status,"pending");db.prepare(`
    INSERT OR REPLACE INTO user_purchases (
      id, user_id, account_id, package_id, package_name, package_sku,
      amount, package_amount, account_type, status, tx_hash, created_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id,params.userId,params.accountId||null,packageId,packageName,sku,cleanAmount,cleanPkgAmount,accountType,status,params.txHash||null,now,expiresAt);return db.prepare("SELECT * FROM user_purchases WHERE id = ?").get(id)}__name(createUserPurchaseRecord,"createUserPurchaseRecord");function getUserPurchases(params){expireStalePendingDepositsInDb();if(params?.userId){return db.prepare("SELECT * FROM user_purchases WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").all(params.userId)}return db.prepare("SELECT * FROM user_purchases ORDER BY created_at DESC LIMIT 100").all()}__name(getUserPurchases,"getUserPurchases");function getTransactions(params){expireStalePendingDepositsInDb();if(params?.userId){return db.prepare("SELECT * FROM transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT 100").all(params.userId)}return db.prepare("SELECT * FROM transactions ORDER BY created_at DESC LIMIT 100").all()}__name(getTransactions,"getTransactions");function createDepositRequest(params){const now=params.createdAtMs??Date.now();const expiresAt=now+DEPOSIT_EXPIRY_MS;const id=`DEP-${now.toString(36).toUpperCase()}-${Math.floor(1e3+Math.random()*9e3)}`;const cleanAmount=Number(params.amount.toFixed(2));if(cleanAmount<=0)throw new Error("Deposit amount must be greater than $0.");const walletAddress=params.walletAddress||"TWr3rLWrWGBcfwix5osJwAwMXmpcu4PNSp";const accountType=params.accountType==="challenge"?"challenge":"self_funded";const packageName=params.packageName||(accountType==="challenge"?"Funded Challenge Evaluation":`Self-Funded Personal Live Deposit ($${cleanAmount.toFixed(2)} USDT)`);const sku=params.sku||(accountType==="challenge"?`BFT-CHALLENGE-${Math.round(cleanAmount)}`:`BFT-SELF-${Math.round(cleanAmount)}`);ensureUserInDb({id:params.userId,email:`${String(params.userId).toLowerCase().replace(/[^a-z0-9]/g,"")}@client-bft.com`,fullName:`Trader ${String(params.userId).slice(-4)}`});db.prepare(`
    INSERT INTO deposits (
      id, user_id, account_id, amount, payment_method, currency, network,
      wallet_address, package_name, sku, package_sku, account_type,
      tx_hash, deposit_slip_url, status, created_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `).run(id,params.userId,params.accountId||null,cleanAmount,params.paymentMethod,params.currency||"USDT",params.network||"TRC-20",walletAddress,packageName,sku,sku,accountType,params.txHash||null,params.depositSlipUrl||null,now,expiresAt);db.prepare(`
    INSERT OR REPLACE INTO crypto_deposits (
      id, user_id, account_id, wallet_address, amount, package_name, sku, package_sku,
      account_type, currency, network, tx_hash, status, created_at, expires_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `).run(id,params.userId,params.accountId||null,walletAddress,cleanAmount,packageName,sku,sku,accountType,params.currency||"USDT",params.network||"TRC-20",params.txHash||null,now,expiresAt);try{db.prepare(`
      INSERT OR REPLACE INTO transactions (
        id, user_id, account_id, wallet_address, amount, package_name, package_sku,
        account_type, currency, network, tx_hash, status, created_at, expires_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    `).run(id,params.userId,params.accountId||null,walletAddress,cleanAmount,packageName,sku,accountType,params.currency||"USDT",params.network||"TRC-20",params.txHash||null,now,expiresAt)}catch{}try{createUserPurchaseRecord({id,userId:params.userId,accountId:params.accountId||null,packageId:sku,packageName,packageSku:sku,amount:cleanAmount,packageAmount:cleanAmount,accountType,status:"pending",txHash:params.txHash||null,createdAtMs:now})}catch{}return db.prepare("SELECT * FROM crypto_deposits WHERE id = ?").get(id)}__name(createDepositRequest,"createDepositRequest");function createCryptoDepositRecord(params){return createDepositRequest({userId:params.userId,accountId:params.accountId,amount:params.amount,paymentMethod:"USDT (TRC-20)",walletAddress:params.walletAddress||"TWr3rLWrWGBcfwix5osJwAwMXmpcu4PNSp",packageName:params.packageName,sku:params.sku,accountType:params.accountType,currency:"USDT",network:"TRC-20",txHash:params.txHash,createdAtMs:params.createdAtMs??params.createdAt})}__name(createCryptoDepositRecord,"createCryptoDepositRecord");function getCryptoDeposits(params){expireStalePendingDepositsInDb();if(params?.userId){return db.prepare("SELECT * FROM crypto_deposits WHERE user_id = ? ORDER BY created_at DESC LIMIT 50").all(params.userId)}if(params?.accountId){return db.prepare("SELECT * FROM crypto_deposits WHERE account_id = ? ORDER BY created_at DESC LIMIT 50").all(params.accountId)}return db.prepare("SELECT * FROM crypto_deposits ORDER BY created_at DESC LIMIT 50").all()}__name(getCryptoDeposits,"getCryptoDeposits");function getPendingCryptoDeposits(userId){expireStalePendingDepositsInDb();if(userId){return db.prepare(`SELECT * FROM crypto_deposits WHERE status = 'pending' AND user_id = ? ORDER BY created_at ASC`).all(userId)}return db.prepare(`SELECT * FROM crypto_deposits WHERE status = 'pending' ORDER BY created_at ASC`).all()}__name(getPendingCryptoDeposits,"getPendingCryptoDeposits");function getCompletedCryptoDepositTxHashes(){const rows=db.prepare(`SELECT tx_hash FROM crypto_deposits WHERE status IN ('completed', 'active', 'approved') AND tx_hash IS NOT NULL`).all();const claimed=new Set;for(const row of rows){const hash=String(row?.tx_hash||"").trim();if(hash&&!hash.toLowerCase().startsWith("trc20_")){claimed.add(hash)}}return claimed}__name(getCompletedCryptoDepositTxHashes,"getCompletedCryptoDepositTxHashes");function failCryptoDepositInDb(depositId,reason="Payment failed or expired after 60 minutes without confirmation."){const now=Date.now();db.prepare(`UPDATE crypto_deposits
     SET status = 'failed',
         is_fulfilled = 0,
         account_id = NULL,
         processed_at = ?
     WHERE id = ? AND status = 'pending'`).run(now,depositId);try{db.prepare(`UPDATE deposits
       SET status = 'failed',
           is_fulfilled = 0,
           account_id = NULL,
           decline_reason = ?,
           processed_at = ?
       WHERE id = ? AND status = 'pending'`).run(reason,now,depositId)}catch{}try{db.prepare(`UPDATE transactions
       SET status = 'failed',
           account_id = NULL,
           processed_at = ?
       WHERE id = ? AND status = 'pending'`).run(now,depositId)}catch{}try{db.prepare(`UPDATE user_purchases
       SET status = 'failed',
           account_id = NULL,
           processed_at = ?
       WHERE id = ? AND status = 'pending'`).run(now,depositId)}catch{}return db.prepare("SELECT * FROM crypto_deposits WHERE id = ?").get(depositId)}__name(failCryptoDepositInDb,"failCryptoDepositInDb");function completeCryptoDepositInDb(depositId,matchedTxHash,options){const now=options?.nowMs??Date.now();expireStalePendingDepositsInDb(now);let deposit=db.prepare("SELECT * FROM crypto_deposits WHERE id = ?").get(depositId);if(!deposit){deposit=db.prepare("SELECT * FROM deposits WHERE id = ?").get(depositId)}if(!deposit){throw new Error(`Crypto deposit record ${depositId} not found.`)}if(deposit.status==="failed"||deposit.status==="declined"||isCryptoDepositExpired(deposit,now)){failCryptoDepositInDb(depositId,"Order expired after 1 hour without blockchain confirmation and cannot be claimed.");throw new Error(`Crypto deposit ${depositId} has expired (over 60 minutes) or failed and cannot be claimed.`)}const cleanTxHash=String(matchedTxHash||deposit.tx_hash||"").trim();const wasAlreadyFulfilled=Number(deposit.is_fulfilled)===1||deposit.status==="completed"||deposit.status==="active"||deposit.status==="approved";const accountType=String(deposit.account_type||"").toLowerCase()==="challenge"?"challenge":"self_funded";const amount=Number(deposit.amount||0);const userId=String(deposit.user_id||"usr_bft_001");ensureUserInDb({id:userId,email:`${userId.toLowerCase().replace(/[^a-z0-9]/g,"")}@client-bft.com`,fullName:`Trader ${userId.slice(-4)}`});let targetAccount=null;if(accountType==="challenge"){const existingAcc=deposit.account_id?getAccountById(deposit.account_id):null;if(existingAcc){db.prepare(`
        UPDATE accounts SET
          status = 'active',
          updated_at = ?
        WHERE id = ?
      `).run(now,existingAcc.id);targetAccount=getAccountById(existingAcc.id)}else{const parsedPkg=parseChallengePackageFromDeposit({sku:deposit.sku,package_sku:deposit.package_sku,package_name:deposit.package_name,amount});targetAccount=createAccount({userId,tier:parsedPkg.tier,tierName:parsedPkg.tierName,size:parsedPkg.size,dailyWithdrawalsUnlocked:false})}}else{if(!wasAlreadyFulfilled&&!options?.skipBalanceCreditIfAlreadyCredited){ensurePersonalLiveAccountForUser(userId);targetAccount=creditPersonalAccountDepositInDb({userId,accountId:deposit.account_id||void 0,amountUsdt:amount})}else{targetAccount=(deposit.account_id?getAccountById(deposit.account_id):null)||ensurePersonalLiveAccountForUser(userId)}}const linkedAccountId=targetAccount?.id||deposit.account_id||null;db.prepare(`
    UPDATE crypto_deposits SET
      status = 'completed',
      account_id = COALESCE(?, account_id),
      tx_hash = COALESCE(?, tx_hash),
      is_fulfilled = 1,
      processed_at = ?
    WHERE id = ?
  `).run(linkedAccountId,cleanTxHash||null,now,depositId);try{db.prepare(`
      UPDATE deposits SET
        status = 'completed',
        account_id = COALESCE(?, account_id),
        tx_hash = COALESCE(?, tx_hash),
        is_fulfilled = 1,
        processed_at = ?
      WHERE id = ?
    `).run(linkedAccountId,cleanTxHash||null,now,depositId)}catch{}try{db.prepare(`
      UPDATE transactions SET
        status = ?,
        account_id = COALESCE(?, account_id),
        tx_hash = COALESCE(?, tx_hash),
        processed_at = ?
      WHERE id = ?
    `).run(accountType==="challenge"?"active":"completed",linkedAccountId,cleanTxHash||null,now,depositId)}catch{}try{db.prepare(`
      UPDATE user_purchases SET
        status = ?,
        account_id = COALESCE(?, account_id),
        tx_hash = COALESCE(?, tx_hash),
        processed_at = ?
      WHERE id = ?
    `).run(accountType==="challenge"?"active":"completed",linkedAccountId,cleanTxHash||null,now,depositId)}catch{}let commissionsDistributed=[];if(!wasAlreadyFulfilled&&amount>0){try{commissionsDistributed=distribute3TierCommissions(userId,amount,accountType==="challenge"?"purchase":"deposit",`Verified USDT (TRC-20) ${accountType} payment of $${amount.toFixed(2)} USDT (${deposit.package_name||deposit.sku||deposit.package_sku||"BFT"})`)}catch{}}const updatedDeposit=db.prepare("SELECT * FROM crypto_deposits WHERE id = ?").get(depositId);return{ok:true,deposit:updatedDeposit,account:targetAccount,accountType,amount,txHash:cleanTxHash,commissionsDistributed}}__name(completeCryptoDepositInDb,"completeCryptoDepositInDb");function verifyAndCompletePendingCryptoDepositsInDb(transactions,options){const nowMs=options?.nowMs??Date.now();const expiredSweep=expireStalePendingDepositsInDb(nowMs);const pendingDeposits=getPendingCryptoDeposits(options?.userId);const claimedTxIds=getCompletedCryptoDepositTxHashes();const completedResults=[];for(const pending of pendingDeposits){const matchedTx=matchPendingDepositToTronGridTx(pending,transactions,claimedTxIds,nowMs);if(matchedTx){claimedTxIds.add(matchedTx.transaction_id);const completed=completeCryptoDepositInDb(pending.id,matchedTx.transaction_id,{nowMs});completedResults.push(completed)}}return{checkedCount:pendingDeposits.length,matchedCount:completedResults.length,expiredCount:expiredSweep.expiredCount,expiredIds:expiredSweep.expiredIds,completedDeposits:completedResults,remainingPendingCount:Math.max(0,pendingDeposits.length-completedResults.length)}}__name(verifyAndCompletePendingCryptoDepositsInDb,"verifyAndCompletePendingCryptoDepositsInDb");function getAdminDeposits(statusFilter){let query=`
    SELECT d.*, u.full_name as user_name, u.email as user_email, a.tier_name as account_tier
    FROM deposits d
    JOIN users u ON d.user_id = u.id
    LEFT JOIN accounts a ON d.account_id = a.id
  `;const params=[];if(statusFilter&&statusFilter!=="all"){query+=" WHERE d.status = ?";params.push(statusFilter)}query+=" ORDER BY d.created_at DESC";return db.prepare(query).all(...params)}__name(getAdminDeposits,"getAdminDeposits");function adminApproveDeposit(depositId,adminUserId){const deposit=db.prepare("SELECT * FROM deposits WHERE id = ?").get(depositId);if(!deposit)throw new Error("Deposit record not found.");if(deposit.status==="approved")throw new Error("Deposit is already approved.");const now=Date.now();db.prepare(`
    UPDATE deposits SET
      status = 'approved',
      processed_at = ?
    WHERE id = ?
  `).run(now,depositId);try{db.prepare(`
      UPDATE crypto_deposits SET
        status = 'approved',
        processed_at = ?
      WHERE id = ?
    `).run(now,depositId)}catch{}let targetAccount=deposit.account_id?getAccountById(deposit.account_id):null;if(!targetAccount){targetAccount=ensurePersonalLiveAccountForUser(deposit.user_id)}let updatedAccount=null;if(targetAccount){updatedAccount=creditPersonalAccountDepositInDb({userId:deposit.user_id,accountId:targetAccount.id,amountUsdt:deposit.amount})}const commissionsDistributed=distribute3TierCommissions(deposit.user_id,deposit.amount,"deposit",`Deposit of $${deposit.amount.toFixed(2)} USDT by ${deposit.user_name||"Trader"}`);recordAdminAuditLog(adminUserId,"APPROVE_DEPOSIT",depositId,"deposit",{amount:deposit.amount,userId:deposit.user_id,creditedAccountId:targetAccount?.id,commissionsDistributed});return{ok:true,deposit:db.prepare("SELECT * FROM deposits WHERE id = ?").get(depositId),updatedAccount,commissionsDistributed}}__name(adminApproveDeposit,"adminApproveDeposit");function adminDeclineDeposit(depositId,reason,adminUserId){const deposit=db.prepare("SELECT * FROM deposits WHERE id = ?").get(depositId);if(!deposit)throw new Error("Deposit record not found.");if(deposit.status!=="pending")throw new Error(`Deposit cannot be declined from status: ${deposit.status}`);const now=Date.now();db.prepare(`
    UPDATE deposits SET
      status = 'declined',
      decline_reason = ?,
      processed_at = ?
    WHERE id = ?
  `).run(reason||"Declined by administrator",now,depositId);try{db.prepare(`
      UPDATE crypto_deposits SET
        status = 'declined',
        processed_at = ?
      WHERE id = ?
    `).run(now,depositId)}catch{}recordAdminAuditLog(adminUserId,"DECLINE_DEPOSIT",depositId,"deposit",{reason});return{ok:true,deposit:db.prepare("SELECT * FROM deposits WHERE id = ?").get(depositId)}}__name(adminDeclineDeposit,"adminDeclineDeposit");function getAdminWithdrawals(statusFilter){let query=`
    SELECT w.*, u.full_name as user_name, u.email as user_email, a.tier_name as account_tier, a.current_balance as account_balance
    FROM withdrawals w
    JOIN users u ON w.user_id = u.id
    LEFT JOIN accounts a ON w.account_id = a.id
  `;const params=[];if(statusFilter&&statusFilter!=="all"){query+=" WHERE w.status = ?";params.push(statusFilter)}query+=" ORDER BY w.requested_at DESC";return db.prepare(query).all(...params)}__name(getAdminWithdrawals,"getAdminWithdrawals");function adminApproveWithdrawal(withdrawalId,adminUserId){const withdrawal=db.prepare("SELECT * FROM withdrawals WHERE id = ?").get(withdrawalId);if(!withdrawal)throw new Error("Withdrawal record not found.");if(withdrawal.status==="completed"||withdrawal.status==="success")throw new Error("Withdrawal is already approved/completed.");const now=Date.now();const txHash=withdrawal.tx_hash||`tron_tx_${Date.now().toString(16)}${Math.random().toString(16).slice(2,10)}`;db.prepare(`
    UPDATE withdrawals SET
      status = 'success',
      tx_hash = ?,
      processed_at = ?
    WHERE id = ?
  `).run(txHash,now,withdrawalId);const account=getAccountById(withdrawal.account_id);let updatedAccount=null;if(account){const newBalance=Math.max(0,Number((account.currentBalance-withdrawal.gross_amount).toFixed(2)));const newEquity=Math.max(0,Number((account.equity-withdrawal.gross_amount).toFixed(2)));db.prepare(`
      UPDATE accounts SET
        current_balance = ?,
        equity = ?,
        first_withdrawal_completed = 1,
        updated_at = ?
      WHERE id = ?
    `).run(newBalance,newEquity,now,account.id);updatedAccount=getAccountById(account.id)}const user=getUserById(withdrawal.user_id);if(user?.referred_by){const existingBonus=db.prepare(`
      SELECT * FROM commissions WHERE source_type = 'withdrawal' AND referred_user_id = ? AND base_amount = ?
    `).get(withdrawal.user_id,withdrawal.gross_amount);if(!existingBonus){const bonusAmount=Number((withdrawal.gross_amount*.08).toFixed(2));const commId=`COMM-WD-${Date.now().toString(36)}-${Math.random().toString(36).slice(2,6)}`;db.prepare(`
        INSERT INTO commissions (
          id, sponsor_id, referred_user_id, source_type, tier_level, package_name, base_amount, rate, commission_amount, status, created_at
        ) VALUES (?, ?, ?, 'withdrawal', 1, ?, ?, 0.08, ?, 'paid', ?)
      `).run(commId,user.referred_by,user.id,`Direct Referral Payout Bonus (8% of $${withdrawal.gross_amount.toFixed(2)} Withdrawal by ${user.full_name})`,withdrawal.gross_amount,bonusAmount,now)}}recordAdminAuditLog(adminUserId,"APPROVE_WITHDRAWAL",withdrawalId,"withdrawal",{grossAmount:withdrawal.gross_amount,netPayout:withdrawal.net_payout,txHash});return{ok:true,withdrawal:db.prepare("SELECT * FROM withdrawals WHERE id = ?").get(withdrawalId),updatedAccount}}__name(adminApproveWithdrawal,"adminApproveWithdrawal");function adminDeclineWithdrawal(withdrawalId,reason,adminUserId){const withdrawal=db.prepare("SELECT * FROM withdrawals WHERE id = ?").get(withdrawalId);if(!withdrawal)throw new Error("Withdrawal record not found.");if(withdrawal.status!=="pending")throw new Error(`Withdrawal cannot be declined from status: ${withdrawal.status}`);const now=Date.now();try{db.exec("BEGIN TRANSACTION");db.prepare(`
      UPDATE withdrawals SET
        status = 'rejected',
        rejection_reason = ?,
        processed_at = ?
      WHERE id = ? AND status = 'pending'
    `).run(reason||"Declined by administrator",now,withdrawalId);const account=getAccountById(withdrawal.account_id);if(account){const newBalance=Number((account.currentBalance+withdrawal.gross_amount).toFixed(2));const newEquity=Number((account.equity+withdrawal.gross_amount).toFixed(2));db.prepare(`
        UPDATE accounts SET
          current_balance = ?,
          equity = ?,
          updated_at = ?
        WHERE id = ?
      `).run(newBalance,newEquity,now,account.id);if(account.tier==="personal"||account.accountCategory==="personal_live"||String(withdrawal.account_id).includes("PERS")){db.prepare(`UPDATE users SET self_balance = ? WHERE id = ?`).run(newBalance,withdrawal.user_id)}else if(account.phase==="funded"){db.prepare(`UPDATE users SET funded_balance = ? WHERE id = ?`).run(newBalance,withdrawal.user_id)}}db.exec("COMMIT")}catch(error){db.exec("ROLLBACK");throw error}recordAdminAuditLog(adminUserId,"DECLINE_WITHDRAWAL",withdrawalId,"withdrawal",{reason,refundedAmount:withdrawal.gross_amount});return{ok:true,withdrawal:db.prepare("SELECT * FROM withdrawals WHERE id = ?").get(withdrawalId),updatedAccount:getAccountById(withdrawal.account_id)}}__name(adminDeclineWithdrawal,"adminDeclineWithdrawal");function getAdminKycSubmissions(statusFilter){let query=`
    SELECT k.*, u.email as user_email, u.full_name as user_name, u.country as user_country, u.created_at as user_created_at
    FROM kyc_submissions k
    JOIN users u ON k.user_id = u.id
  `;const params=[];if(statusFilter&&statusFilter!=="all"){if(statusFilter==="pending"){query+=" WHERE k.status IN ('pending', 'Pending Verification')"}else{query+=" WHERE k.status = ?";params.push(statusFilter)}}query+=" ORDER BY k.updated_at DESC";return db.prepare(query).all(...params)}__name(getAdminKycSubmissions,"getAdminKycSubmissions");function adminApproveKyc(userId,adminUserId){const user=getUserById(userId);if(!user)throw new Error("User not found.");const now=Date.now();db.prepare(`
    UPDATE users SET
      kyc_status = 'verified',
      kyc_verified_at = ?,
      profile_locked = 1,
      updated_at = ?
    WHERE id = ?
  `).run(now,now,userId);db.prepare(`
    UPDATE kyc_submissions SET
      status = 'verified',
      profile_locked = 1,
      updated_at = ?
    WHERE user_id = ?
  `).run(now,userId);recordAdminAuditLog(adminUserId,"APPROVE_KYC",userId,"user",{previousStatus:user.kyc_status});return getUserById(userId)}__name(adminApproveKyc,"adminApproveKyc");function adminRejectKyc(userId,reason,adminUserId){const user=getUserById(userId);if(!user)throw new Error("User not found.");const now=Date.now();db.prepare(`
    UPDATE users SET
      kyc_status = 'rejected',
      updated_at = ?
    WHERE id = ?
  `).run(now,userId);db.prepare(`
    UPDATE kyc_submissions SET
      status = 'rejected',
      updated_at = ?
    WHERE user_id = ?
  `).run(now,userId);recordAdminAuditLog(adminUserId,"REJECT_KYC",userId,"user",{reason});return getUserById(userId)}__name(adminRejectKyc,"adminRejectKyc");function distribute3TierCommissions(buyerUserId,baseAmount,sourceType="deposit",details){const buyer=getUserById(buyerUserId);if(!buyer?.referred_by)return[];const now=Date.now();const commissions=[];const l1SponsorId=buyer.referred_by;const l1Amount=Number((baseAmount*.1).toFixed(2));const l1Id=`COMM-L1-${now.toString(36)}-${Math.random().toString(36).slice(2,5)}`;db.prepare(`
    INSERT INTO commissions (
      id, sponsor_id, referred_user_id, source_type, tier_level, package_name, base_amount, rate, commission_amount, status, created_at
    ) VALUES (?, ?, ?, ?, 1, ?, ?, 0.10, ?, 'paid', ?)
  `).run(l1Id,l1SponsorId,buyer.id,sourceType,details||`Level 1 Commission: 10% of $${baseAmount.toFixed(2)} ${sourceType}`,baseAmount,l1Amount,now);commissions.push({id:l1Id,level:1,sponsorId:l1SponsorId,amount:l1Amount});const l1User=getUserById(l1SponsorId);if(l1User?.referred_by){const l2SponsorId=l1User.referred_by;const l2Amount=Number((baseAmount*.05).toFixed(2));const l2Id=`COMM-L2-${now.toString(36)}-${Math.random().toString(36).slice(2,5)}`;db.prepare(`
      INSERT INTO commissions (
        id, sponsor_id, referred_user_id, source_type, tier_level, package_name, base_amount, rate, commission_amount, status, created_at
      ) VALUES (?, ?, ?, ?, 2, ?, ?, 0.05, ?, 'paid', ?)
    `).run(l2Id,l2SponsorId,buyer.id,sourceType,details||`Level 2 Commission: 5% of $${baseAmount.toFixed(2)} ${sourceType}`,baseAmount,l2Amount,now);commissions.push({id:l2Id,level:2,sponsorId:l2SponsorId,amount:l2Amount});const l2User=getUserById(l2SponsorId);if(l2User?.referred_by){const l3SponsorId=l2User.referred_by;const l3Amount=Number((baseAmount*.02).toFixed(2));const l3Id=`COMM-L3-${now.toString(36)}-${Math.random().toString(36).slice(2,5)}`;db.prepare(`
        INSERT INTO commissions (
          id, sponsor_id, referred_user_id, source_type, tier_level, package_name, base_amount, rate, commission_amount, status, created_at
        ) VALUES (?, ?, ?, ?, 3, ?, ?, 0.02, ?, 'paid', ?)
      `).run(l3Id,l3SponsorId,buyer.id,sourceType,details||`Level 3 Commission: 2% of $${baseAmount.toFixed(2)} ${sourceType}`,baseAmount,l3Amount,now);commissions.push({id:l3Id,level:3,sponsorId:l3SponsorId,amount:l3Amount})}}return commissions}__name(distribute3TierCommissions,"distribute3TierCommissions");function getAdminReferralTree(){const sponsors=db.prepare(`
    SELECT DISTINCT u.id, u.full_name, u.email, u.referral_code,
           (SELECT COUNT(*) FROM referrals r WHERE r.sponsor_id = u.id AND r.tier_level = 1) as l1_count,
           (SELECT COUNT(*) FROM referrals r WHERE r.sponsor_id = u.id AND r.tier_level = 2) as l2_count,
           (SELECT COUNT(*) FROM referrals r WHERE r.sponsor_id = u.id AND r.tier_level = 3) as l3_count,
           (SELECT SUM(commission_amount) FROM commissions c WHERE c.sponsor_id = u.id AND c.status = 'paid') as total_earned
    FROM users u
    WHERE EXISTS (SELECT 1 FROM referrals r WHERE r.sponsor_id = u.id)
       OR EXISTS (SELECT 1 FROM commissions c WHERE c.sponsor_id = u.id)
    ORDER BY total_earned DESC
  `).all();return sponsors.map(s=>{const l1Referrals=db.prepare(`
      SELECT r.referred_user_id, u.full_name, u.email, u.created_at,
             (SELECT SUM(current_balance) FROM accounts a WHERE a.user_id = u.id) as balance
      FROM referrals r
      JOIN users u ON r.referred_user_id = u.id
      WHERE r.sponsor_id = ? AND r.tier_level = 1
    `).all(s.id);return{sponsorId:s.id,sponsorName:s.full_name,sponsorEmail:s.email,referralCode:s.referral_code,level1Count:s.l1_count||0,level2Count:s.l2_count||0,level3Count:s.l3_count||0,totalDownlineCount:(s.l1_count||0)+(s.l2_count||0)+(s.l3_count||0),totalEarned:Number((s.total_earned||0).toFixed(2)),level1Members:l1Referrals.map(m=>({id:m.referred_user_id,name:m.full_name,email:m.email,balance:Number((m.balance||0).toFixed(2)),joinedAt:m.created_at}))}})}__name(getAdminReferralTree,"getAdminReferralTree");function getAdminCommissionsLedger(limit=100){return db.prepare(`
    SELECT c.*,
           s.full_name as sponsor_name, s.email as sponsor_email,
           b.full_name as buyer_name, b.email as buyer_email
    FROM commissions c
    JOIN users s ON c.sponsor_id = s.id
    JOIN users b ON c.referred_user_id = b.id
    ORDER BY c.created_at DESC
    LIMIT ?
  `).all(limit)}__name(getAdminCommissionsLedger,"getAdminCommissionsLedger");function getAdminAuditLogs(limit=50){return db.prepare(`
    SELECT a.*, u.full_name as admin_name, u.email as admin_email
    FROM admin_audit_logs a
    LEFT JOIN users u ON a.admin_user_id = u.id
    ORDER BY a.created_at DESC
    LIMIT ?
  `).all(limit)}__name(getAdminAuditLogs,"getAdminAuditLogs");function updateUser2faSecret(userId,secret){db.prepare(`UPDATE users SET totp_secret = ? WHERE id = ?`).run(secret,userId)}__name(updateUser2faSecret,"updateUser2faSecret");function enableUser2fa(userId){db.prepare(`UPDATE users SET is_2fa_enabled = 1 WHERE id = ?`).run(userId)}__name(enableUser2fa,"enableUser2fa");function disableUser2fa(userId){db.prepare(`UPDATE users SET is_2fa_enabled = 0, totp_secret = NULL WHERE id = ?`).run(userId)}__name(disableUser2fa,"disableUser2fa");function ensureAdminSeedData(){const now=Date.now();const shankavee=getUserByEmail("shankavee44@gmail.com");if(shankavee){db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(shankavee.id)}else{ensureUserInDb({id:"usr_admin_shankavee",email:"shankavee44@gmail.com",fullName:"Shankavee (Admin)"});db.prepare("UPDATE users SET role = 'admin' WHERE email = 'shankavee44@gmail.com'").run()}const bftAdmin=getUserByEmail("admin@bft.io");if(bftAdmin){db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(bftAdmin.id)}else{ensureUserInDb({id:"usr_admin_master",email:"admin@bft.io",fullName:"BFT Super Administrator"});db.prepare("UPDATE users SET role = 'admin' WHERE email = 'admin@bft.io'").run()}db.prepare("UPDATE users SET role = 'admin' WHERE id = 'USR-MASTER-88'").run();const depositCount=Number(db.prepare("SELECT COUNT(*) as c FROM deposits").get()?.c||0);if(depositCount===0){const seedDeposits=[{id:"DEP-REQ-981",userId:"USR-SUB-101",accId:null,amount:750,method:"USDT (TRC-20)",status:"pending",tx:"0x8f7d6a5e4c3b2a10",ts:now-36e5*2},{id:"DEP-REQ-982",userId:"USR-SUB-102",accId:null,amount:1500,method:"USDT (TRC-20)",status:"pending",tx:"0x1a2b3c4d5e6f7a8b",ts:now-36e5*5},{id:"DEP-REQ-980",userId:"usr_bft_001",accId:"BFT-91823",amount:500,method:"USDT (TRC-20)",status:"approved",tx:"0x99aa88bb77cc66dd",ts:now-864e5*3}];for(const d of seedDeposits){db.prepare(`
        INSERT INTO deposits (id, user_id, account_id, amount, payment_method, status, tx_hash, created_at, processed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(d.id,d.userId,d.accId,d.amount,d.method,d.status,d.tx,d.ts,d.status==="approved"?d.ts+6e4:null)}}const pendingWdCount=Number(db.prepare("SELECT COUNT(*) as c FROM withdrawals WHERE status = 'pending'").get()?.c||0);if(pendingWdCount===0){db.prepare(`
      INSERT INTO withdrawals (
        id, user_id, account_id, gross_amount, net_profit, max_allowed_profit, profit_share_rate, fee_amount, net_payout,
        wallet_address, network, payment_method, status, reference_number, tx_hash, requested_at, processed_at
      ) VALUES (?, ?, ?, ?, ?, ?, 0.80, ?, ?, ?, 'TRON (TRC-20)', 'crypto_trc20', 'pending', ?, NULL, ?, NULL)
    `).run("WD-REQ-77401","USR-SUB-101","BFT-91823",420,600,480,42,378,"TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE","REF-77401",now-36e5*4)}const pendingKycCount=Number(db.prepare("SELECT COUNT(*) as c FROM kyc_submissions WHERE status IN ('pending', 'Pending Verification')").get()?.c||0);if(pendingKycCount===0){db.prepare(`
      INSERT OR REPLACE INTO kyc_submissions (
        id, user_id, full_name, address, date_of_birth, country, profile_locked, doc_type, document_number,
        front_document_url, back_document_url, front_file_name, back_file_name, status, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    `).run("KYC-SUB-USR-SUB-101","USR-SUB-101","Marco Rossi","Via Montenapoleone 8, 20121 Milan","1992-03-14","Italy","ID Card","ITA-8910482","https://images.unsplash.com/photo-1544717305-2782549b5136?w=600","https://images.unsplash.com/photo-1544717305-2782549b5136?w=600","marco_id_front.jpg","marco_id_back.jpg",now-864e5*2,now-864e5*2);db.prepare("UPDATE users SET kyc_status = 'pending' WHERE id = 'USR-SUB-101'").run()}const seedPurchases=[{id:"PUR-SEED-101",userId:"USR-SUB-101",pkgId:"BFT-FC-100K",pkgName:"$100K Direct Live Funded",sku:"BFT-FC-100K",amt:2599,ts:now-864e5*12},{id:"PUR-SEED-102",userId:"USR-SUB-102",pkgId:"BFT-FC-25K",pkgName:"$25K Direct Live Funded",sku:"BFT-FC-25K",amt:399,ts:now-864e5*9},{id:"PUR-SEED-201",userId:"USR-GRAND-201",pkgId:"BFT-FC-50K",pkgName:"$50K Direct Live Funded",sku:"BFT-FC-50K",amt:1199,ts:now-864e5*7},{id:"PUR-SEED-202",userId:"USR-GRAND-202",pkgId:"BFT-FC-10K",pkgName:"$10K Direct Live Funded",sku:"BFT-FC-10K",amt:179,ts:now-864e5*5},{id:"PUR-SEED-301",userId:"USR-LEAF-301",pkgId:"BFT-FC-50K",pkgName:"$50K Direct Live Funded",sku:"BFT-FC-50K",amt:1199,ts:now-864e5*4},{id:"PUR-SEED-302",userId:"USR-LEAF-302",pkgId:"BFT-FC-100K",pkgName:"$100K Direct Live Funded",sku:"BFT-FC-100K",amt:2599,ts:now-864e5*3}];for(const sp of seedPurchases){try{const existingPur=db.prepare("SELECT id FROM user_purchases WHERE user_id = ? LIMIT 1").get(sp.userId);if(!existingPur){db.prepare(`
          INSERT OR IGNORE INTO user_purchases (
            id, user_id, account_id, package_id, package_name, package_sku,
            amount, package_amount, account_type, status, tx_hash, created_at
          ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, 'challenge', 'completed', NULL, ?)
        `).run(sp.id,sp.userId,sp.pkgId,sp.pkgName,sp.sku,sp.amt,sp.amt,sp.ts)}}catch{}}}__name(ensureAdminSeedData,"ensureAdminSeedData");ensureAdminSeedData();function recordTradeInDb(userId,trade){const account=getAccountById(trade.accountId);if(!account)throw new Error("Account not found.");if(["breached","hard-breached","hard_breached","soft-breached","soft_breached"].includes(account.status)){throw new Error("Trading blocked: Account is breached.")}const ownerId=account.user_id||account.userId;if(ownerId&&ownerId!==userId)throw new Error("Unauthorized account trade.");const cleanInvestment=Number(trade.investment);if(cleanInvestment<=0)throw new Error("Invalid trade investment amount.");if(account.currentBalance<cleanInvestment){throw new Error("Insufficient account balance for trade placement.")}const isPersonalOrDemo=account.tier==="personal"||account.accountCategory==="personal_live"||account.tier==="demo"||account.accountCategory==="demo"||String(trade.accountId).includes("PERS")||String(trade.accountId).includes("DEMO");if(!isPersonalOrDemo){const openTrades=db.prepare("SELECT asset, investment FROM trades WHERE account_id = ? AND status = 'active'").all(trade.accountId);const normAsset=String(trade.asset||"").trim().toLowerCase();const dupTrade=openTrades.find(t=>String(t.asset||"").trim().toLowerCase()===normAsset);const nowBreach=Date.now();if(dupTrade){db.prepare("UPDATE accounts SET status = 'hard-breached', updated_at = ? WHERE id = ?").run(nowBreach,trade.accountId);terminateAllTrades(trade.accountId);throw new Error(`HARD BREACH: Maximum 1 open trade per asset at a time (${trade.asset}). Opening a 2nd concurrent trade has permanently breached the account.`)}const openExposure=openTrades.reduce((s,t)=>s+Math.max(0,Number(t.investment||0)),0);const walletBal=Number((Number(account.currentBalance||0)+openExposure).toFixed(2));const maxRiskUsd=Number((walletBal*.02).toFixed(2));if(cleanInvestment>maxRiskUsd+1e-6||openExposure+cleanInvestment>maxRiskUsd+1e-6){db.prepare("UPDATE accounts SET status = 'hard-breached', updated_at = ? WHERE id = ?").run(nowBreach,trade.accountId);terminateAllTrades(trade.accountId);throw new Error(`HARD BREACH: Trade exposure exceeds the 2% Max Risk / Max Open Position limit ($${maxRiskUsd.toFixed(2)}).`)}}const now=Date.now();const tradeId=trade.id||`TRD-${now.toString().slice(-6)}-${Math.floor(100+Math.random()*899)}`;const startTime=trade.startTime||now;const durationSec=Number(trade.durationSeconds)||30;const endTime=trade.endTime||startTime+durationSec*1e3;const payoutPct=Number(trade.payoutPercentage)||92;const potentialPayout=Number((cleanInvestment+cleanInvestment*payoutPct/100).toFixed(2));const nextBalance=Number((account.currentBalance-cleanInvestment).toFixed(2));db.prepare(`
    INSERT INTO trades (
      id, user_id, account_id, asset, direction, strike_price, close_price,
      investment, payout_percentage, potential_payout, pnl, credited_amount,
      start_time, end_time, duration_seconds, status, account_tier, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(tradeId,userId,trade.accountId,trade.asset,trade.direction,Number(trade.strikePrice),Number(trade.strikePrice),cleanInvestment,payoutPct,potentialPayout,0,0,startTime,endTime,durationSec,"active",trade.accountTier||account.tier,now);db.prepare(`
    UPDATE accounts SET
      current_balance = ?,
      equity = ?,
      updated_at = ?
    WHERE id = ?
  `).run(nextBalance,nextBalance,now,trade.accountId);if(account.tier==="personal"||account.accountCategory==="personal_live"||String(trade.accountId).includes("PERS")){try{db.prepare(`UPDATE users SET self_balance = ? WHERE id = ?`).run(nextBalance,userId)}catch(e){console.warn("SQLite self_balance recordTrade sync error:",e)}}else if(account.tier==="demo"||account.accountCategory==="demo"||String(trade.accountId).includes("DEMO")){try{db.prepare(`UPDATE users SET demo_balance = ? WHERE id = ?`).run(nextBalance,userId)}catch(e){console.warn("SQLite demo_balance recordTrade sync error:",e)}}else if(account.phase==="funded"||account.status==="active"){try{db.prepare(`UPDATE users SET funded_balance = ? WHERE id = ?`).run(nextBalance,userId)}catch(e){console.warn("SQLite funded_balance recordTrade sync error:",e)}}const savedTrade=db.prepare("SELECT * FROM trades WHERE id = ?").get(tradeId);const updatedAccount=getAccountById(trade.accountId);return{trade:mapTradeRow(savedTrade),account:updatedAccount}}__name(recordTradeInDb,"recordTradeInDb");function settleTradeInDb(userId,tradeId,closePrice,manualStatus){const tradeRow=db.prepare("SELECT * FROM trades WHERE id = ? AND user_id = ?").get(tradeId,userId);if(!tradeRow)throw new Error("Trade not found or unauthorized.");if(tradeRow.status!=="active"){const acc=getAccountById(tradeRow.account_id);return{trade:mapTradeRow(tradeRow),account:acc,alreadySettled:true}}const nowCheck=Date.now();if(nowCheck+1e3<Number(tradeRow.end_time)){const secsLeft=Math.ceil((Number(tradeRow.end_time)-nowCheck)/1e3);throw new Error(`Trade is locked until expiration (${secsLeft}s remaining) and cannot be closed or cancelled early.`)}const finalPrice=Number(closePrice);const strike=Number(tradeRow.strike_price);const investment=Number(tradeRow.investment);const payoutPct=Number(tradeRow.payout_percentage);let status="lost";let pnl=-investment;let creditedAmount=0;const diff=finalPrice-strike;const isTie=manualStatus==="tie"||Math.abs(diff)<1e-7;if(isTie){status="tie";pnl=0;creditedAmount=investment}else{const isWin=manualStatus==="won"||tradeRow.direction==="CALL"&&diff>0||tradeRow.direction==="PUT"&&diff<0;if(isWin){status="won";pnl=Number((investment*payoutPct/100).toFixed(2));creditedAmount=Number((investment+pnl).toFixed(2))}}const now=Date.now();db.prepare(`
    UPDATE trades SET
      close_price = ?,
      pnl = ?,
      credited_amount = ?,
      status = ?,
      settled_at = ?
    WHERE id = ?
  `).run(finalPrice,pnl,creditedAmount,status,now,tradeId);const account=getAccountById(tradeRow.account_id);const nextBalance=Number(((account?.currentBalance||0)+creditedAmount).toFixed(2));const nextTradesCount=(account?.tradesCount||0)+1;const resolvedTrades=db.prepare("SELECT status FROM trades WHERE account_id = ? AND status IN ('won', 'lost', 'tie')").all(tradeRow.account_id);const wonCount=resolvedTrades.filter(s=>s.status==="won").length;const totalCount=resolvedTrades.length;const nextWinRate=totalCount>0?Number((wonCount/totalCount*100).toFixed(1)):0;db.prepare(`
    UPDATE accounts SET
      current_balance = ?,
      equity = ?,
      trades_count = ?,
      win_rate = ?,
      updated_at = ?
    WHERE id = ?
  `).run(nextBalance,nextBalance,nextTradesCount,nextWinRate,now,tradeRow.account_id);const updatedTrade=db.prepare("SELECT * FROM trades WHERE id = ?").get(tradeId);const updatedAccount=getAccountById(tradeRow.account_id);if(updatedAccount){if(updatedAccount.tier==="personal"||updatedAccount.accountCategory==="personal_live"||updatedAccount.phase==="personal_live"){try{db.prepare(`UPDATE users SET self_balance = ? WHERE id = ?`).run(nextBalance,userId)}catch{}}else if(updatedAccount.tier==="demo"||updatedAccount.accountCategory==="demo"||updatedAccount.phase==="demo"){try{db.prepare(`UPDATE users SET demo_balance = ? WHERE id = ?`).run(nextBalance,userId)}catch{}}else if(updatedAccount.phase==="funded"){try{db.prepare(`UPDATE users SET funded_balance = ? WHERE id = ?`).run(nextBalance,userId)}catch{}}}return{trade:mapTradeRow(updatedTrade),account:updatedAccount,settlement:{status,pnl,creditedAmount,closePrice:finalPrice}}}__name(settleTradeInDb,"settleTradeInDb");function getUserTradesFromDb(userId,accountId){const query=accountId?"SELECT * FROM trades WHERE user_id = ? AND account_id = ? ORDER BY created_at DESC LIMIT 200":"SELECT * FROM trades WHERE user_id = ? ORDER BY created_at DESC LIMIT 200";const rows=accountId?db.prepare(query).all(userId,accountId):db.prepare(query).all(userId);return rows.map(mapTradeRow)}__name(getUserTradesFromDb,"getUserTradesFromDb");function mapTradeRow(row){if(!row)return null;return{id:row.id,accountId:row.account_id,userId:row.user_id,asset:row.asset,direction:row.direction,strikePrice:Number(row.strike_price),currentPrice:Number(row.close_price||row.strike_price),closePrice:row.close_price?Number(row.close_price):void 0,investment:Number(row.investment),payoutPercentage:Number(row.payout_percentage),potentialPayout:Number(row.potential_payout),pnl:Number(row.pnl||0),creditedAmount:Number(row.credited_amount||0),startTime:Number(row.start_time),endTime:Number(row.end_time),durationSeconds:Number(row.duration_seconds),status:row.status,accountTier:row.account_tier,createdAt:Number(row.created_at),settledAt:row.settled_at?Number(row.settled_at):void 0}}__name(mapTradeRow,"mapTradeRow");function cancelWithdrawalRequest(userId,withdrawalId){const withdrawal=db.prepare("SELECT * FROM withdrawals WHERE id = ? AND user_id = ?").get(withdrawalId,userId);if(!withdrawal)throw new Error("Withdrawal record not found.");if(withdrawal.status!=="pending")throw new Error(`Withdrawal cannot be cancelled from status: ${withdrawal.status}`);const now=Date.now();try{db.exec("BEGIN TRANSACTION");const info=db.prepare(`
      UPDATE withdrawals SET
        status = 'cancelled',
        processed_at = ?
      WHERE id = ? AND status = 'pending'
    `).run(now,withdrawalId);if(info.changes===0){throw new Error("Withdrawal request is no longer pending or already processed.")}const account=getAccountById(withdrawal.account_id);if(account){const newBalance=Number((account.currentBalance+withdrawal.gross_amount).toFixed(2));const newEquity=Number((account.equity+withdrawal.gross_amount).toFixed(2));db.prepare(`
        UPDATE accounts SET
          current_balance = ?,
          equity = ?,
          updated_at = ?
        WHERE id = ?
      `).run(newBalance,newEquity,now,account.id);if(account.tier==="personal"||account.account_category==="personal_live"||String(withdrawal.account_id).includes("PERS")){db.prepare(`UPDATE users SET self_balance = ? WHERE id = ?`).run(newBalance,userId)}else if(account.phase==="funded"){db.prepare(`UPDATE users SET funded_balance = ? WHERE id = ?`).run(newBalance,userId)}}db.exec("COMMIT");return{ok:true,withdrawal:db.prepare("SELECT * FROM withdrawals WHERE id = ?").get(withdrawalId)}}catch(error){db.exec("ROLLBACK");throw error}}__name(cancelWithdrawalRequest,"cancelWithdrawalRequest");function declineWithdrawalRequest(adminUserId,userId,withdrawalId,reason){const withdrawal=db.prepare("SELECT * FROM withdrawals WHERE id = ? AND user_id = ?").get(withdrawalId,userId);if(!withdrawal)throw new Error("Withdrawal record not found.");if(withdrawal.status!=="pending")throw new Error(`Withdrawal cannot be declined from status: ${withdrawal.status}`);const now=Date.now();try{db.exec("BEGIN TRANSACTION");const info=db.prepare(`
      UPDATE withdrawals SET
        status = 'rejected',
        rejection_reason = ?,
        processed_at = ?
      WHERE id = ? AND status = 'pending'
    `).run(reason,now,withdrawalId);if(info.changes===0){throw new Error("Withdrawal request is no longer pending or already processed.")}const account=getAccountById(withdrawal.account_id);if(account){const newBalance=Number((account.currentBalance+withdrawal.gross_amount).toFixed(2));const newEquity=Number((account.equity+withdrawal.gross_amount).toFixed(2));db.prepare(`
        UPDATE accounts SET
          current_balance = ?,
          equity = ?,
          updated_at = ?
        WHERE id = ?
      `).run(newBalance,newEquity,now,account.id);if(account.tier==="personal"||account.account_category==="personal_live"||String(withdrawal.account_id).includes("PERS")){db.prepare(`UPDATE users SET self_balance = ? WHERE id = ?`).run(newBalance,userId)}else if(account.phase==="funded"){db.prepare(`UPDATE users SET funded_balance = ? WHERE id = ?`).run(newBalance,userId)}}db.exec("COMMIT");return{ok:true,withdrawal:db.prepare("SELECT * FROM withdrawals WHERE id = ?").get(withdrawalId)}}catch(error){db.exec("ROLLBACK");throw error}}__name(declineWithdrawalRequest,"declineWithdrawalRequest");

function parseJsonStringArray(raw: any): string[] {
  if (Array.isArray(raw)) return raw.map((s) => String(s || "").trim()).filter(Boolean);
  if (typeof raw === "string" && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map((s) => String(s || "").trim()).filter(Boolean);
    } catch {}
    return raw.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
  }
  return [];
}

function mapSocialSubmissionRow(row: any) {
  if (!row) return null;
  return {
    id: String(row.id),
    userId: String(row.user_id),
    userName: row.user_name || row.full_name || "",
    userEmail: row.user_email || row.email || "",
    platformType: String(row.platform_type || row.affiliate_social_platform || ""),
    socialLinks: parseJsonStringArray(row.social_links_json ?? row.affiliate_social_links),
    affiliateProfileLocked: Boolean(row.affiliate_profile_locked ?? 1),
    submittedAt: String(row.submitted_at || row.affiliate_social_submitted_at || new Date(Number(row.created_at || Date.now())).toISOString()),
  };
}

function getAffiliateSocialSubmissionInDb(userId: string, userEmail?: string) {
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
      submittedAt: String(user.affiliate_social_submitted_at || new Date().toISOString()),
    };
  }
  return null;
}

function submitAffiliateSocialProfileInDb(params: {
  userId: string;
  userName?: string;
  userEmail?: string;
  platformType: string;
  socialLinks: string[];
}) {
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
    fullName: params.userName || "BFT Affiliate",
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
  } catch {}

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

function mapCountryManagerRow(row: any) {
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
    reviewedAt: row.reviewed_at || undefined,
    createdAt: row.created_at ? new Date(Number(row.created_at)).toISOString() : new Date().toISOString(),
  };
}

function submitCountryManagerApplicationInDb(params: {
  userId: string;
  userEmail?: string;
  fullName: string;
  targetCountry: string;
  telegramHandle: string;
  estimatedAudienceSize: string;
  marketingStrategy: string;
  socialLinks: string[];
  totalReferralsCount?: number;
}) {
  const now = Date.now();
  const id = `CMA-${now.toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const linksJson = JSON.stringify(params.socialLinks || []);

  ensureUserInDb({
    id: params.userId,
    email: params.userEmail || `${params.userId}@bft.io`,
    fullName: params.fullName,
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

function getCountryManagerApplicationsForUserInDb(userId: string, userEmail?: string) {
  if (!userId && !userEmail) return [];
  const rows = userEmail
    ? db.prepare("SELECT * FROM country_manager_applications WHERE user_id = ? OR LOWER(user_email) = LOWER(?) ORDER BY created_at DESC").all(userId || "", userEmail)
    : db.prepare("SELECT * FROM country_manager_applications WHERE user_id = ? ORDER BY created_at DESC").all(userId);
  return rows.map(mapCountryManagerRow);
}

function getAdminCountryManagerApplicationsInDb(statusFilter?: string) {
  let query = "SELECT * FROM country_manager_applications";
  const params: any[] = [];
  if (statusFilter && statusFilter !== "all") {
    query += " WHERE status = ?";
    params.push(statusFilter);
  }
  query += " ORDER BY created_at DESC";
  return db.prepare(query).all(...params).map(mapCountryManagerRow);
}

function adminUpdateCountryManagerApplicationStatusInDb(
  appId: string,
  status: "approved" | "rejected",
  adminNotes: string,
  adminUserId: string
) {
  const existing = db.prepare("SELECT * FROM country_manager_applications WHERE id = ?").get(appId);
  if (!existing) throw new Error("Country Manager application not found.");
  const reviewedAt = new Date().toISOString();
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
      adminNotes,
    }
  );

  return mapCountryManagerRow(db.prepare("SELECT * FROM country_manager_applications WHERE id = ?").get(appId));
}

export{COUNTRY_FLAGS,adminApproveDeposit,adminApproveKyc,adminApproveWithdrawal,adminDeclineDeposit,adminDeclineWithdrawal,adminRejectKyc,adminSetUserRole,adminUpdateAccountBalance,adminUpdateCountryManagerApplicationStatusInDb,cancelWithdrawalRequest,completeCryptoDepositInDb,createAccount,createCryptoDepositRecord,createDepositRequest,createOrUpdateGoogleUser,createSessionToken,createUserPurchaseRecord,creditPersonalAccountDepositInDb,creditPurchaseCommissions,db,declineWithdrawalRequest,deleteSessionToken,disableUser2fa,distribute3TierCommissions,enableUser2fa,ensureAdminSeedData,ensurePersonalLiveAccountForUser,ensureUserInDb,expireStalePendingDepositsInDb,failCryptoDepositInDb,getAccountById,getAccountsForUser,getAdminAffiliateSocialSubmissionsInDb,getAdminAuditLogs,getAdminCommissionsLedger,getAdminCountryManagerApplicationsInDb,getAdminDeposits,getAdminKycSubmissions,getAdminMetrics,getAdminReferralTree,getAdminUsersList,getAdminWithdrawals,getAffiliateDashboardStats,getAffiliateSocialSubmissionInDb,getCompletedCryptoDepositTxHashes,getCountryFlag,getCountryManagerApplicationsForUserInDb,getCryptoDeposits,getKycSubmissionForUser,getLatestPurchaseForUserInDb,getPendingCryptoDeposits,getTransactions,getUserByEmail,getUserById,getUserByReferralCode,getUserPurchases,getUserTradesFromDb,getWeeklyLeaderboardQuery,getFundedLeaderboardQuery,getSelfFundedLeaderboardQuery,lockUserProfile,mapAccountRowToTradingAccount,passChallengePhaseInDb,processWithdrawalRequest,recordAdminAuditLog,recordTradeInDb,settleTradeInDb,submitAffiliateSocialProfileInDb,submitCountryManagerApplicationInDb,syncLeaderboardData,syncSupabaseProfilesToAffiliateTree,terminateAllTrades,updateAccountStateInDb,updateUser2faSecret,updateUserKycStatus,validateSession,verifyAndCompletePendingCryptoDepositsInDb};

