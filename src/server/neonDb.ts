import pkg from "pg";
const { Pool } = pkg;

const connectionString = process.env.DATABASE_URL || "postgres://neondb_owner:npg_placeholder@ep-neon-db.us-east-1.aws.neon.tech/neondb?sslmode=require";

export const pool = new Pool({
  connectionString,
  ssl: { rejectUnauthorized: false },
});

export async function queryNeon(text: string, params: any[] = []) {
  const client = await pool.connect();
  try {
    const res = await client.query(text, params);
    return res.rows;
  } finally {
    client.release();
  }
}

export async function initNeonTables() {
  await queryNeon(`
    CREATE TABLE IF NOT EXISTS profiles (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      email VARCHAR(255) UNIQUE NOT NULL,
      full_name VARCHAR(255),
      numeric_id VARCHAR(50),
      avatar_url TEXT,
      role VARCHAR(50) DEFAULT 'trader',
      status VARCHAR(50) DEFAULT 'active',
      balance DECIMAL(15, 2) DEFAULT 0.00,
      self_balance DECIMAL(15, 2) DEFAULT 0.00,
      demo_balance DECIMAL(15, 2) DEFAULT 10000.00,
      funded_balance DECIMAL(15, 2) DEFAULT 0.00,
      referral_code VARCHAR(50) UNIQUE,
      referred_by UUID REFERENCES profiles(id),
      kyc_status VARCHAR(50) DEFAULT 'unverified',
      profile_locked BOOLEAN DEFAULT FALSE,
      address TEXT,
      date_of_birth VARCHAR(50),
      country VARCHAR(100),
      phone VARCHAR(50),
      telegram_handle VARCHAR(100),
      two_factor_enabled BOOLEAN DEFAULT FALSE,
      totp_secret TEXT,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS kyc_submissions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
      doc_type VARCHAR(50) NOT NULL,
      document_number VARCHAR(100) NOT NULL,
      front_document_url TEXT,
      back_document_url TEXT,
      selfie_url TEXT,
      front_file_name VARCHAR(255),
      back_file_name VARCHAR(255),
      selfie_file_name VARCHAR(255),
      status VARCHAR(50) DEFAULT 'pending',
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS trading_accounts (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
      account_type VARCHAR(50) NOT NULL,
      starting_balance DECIMAL(15, 2) NOT NULL,
      current_balance DECIMAL(15, 2) NOT NULL,
      equity DECIMAL(15, 2) NOT NULL,
      daily_drawdown DECIMAL(5, 2) DEFAULT 8.00,
      max_drawdown DECIMAL(5, 2) DEFAULT 20.00,
      profit_target DECIMAL(5, 2) DEFAULT 10.00,
      challenge_phase VARCHAR(50) DEFAULT 'phase_1',
      status VARCHAR(50) DEFAULT 'active',
      breach_reason VARCHAR(255),
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS trades (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
      account_id UUID REFERENCES trading_accounts(id) ON DELETE CASCADE,
      asset VARCHAR(50) NOT NULL,
      direction VARCHAR(10) NOT NULL,
      strike_price DECIMAL(18, 6) NOT NULL,
      close_price DECIMAL(18, 6),
      investment DECIMAL(15, 2) NOT NULL,
      payout_percentage DECIMAL(5, 2) NOT NULL,
      duration_seconds INT NOT NULL,
      status VARCHAR(50) DEFAULT 'active',
      net_pnl DECIMAL(15, 2) DEFAULT 0.00,
      breach_flag BOOLEAN DEFAULT FALSE,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      settled_at TIMESTAMP WITH TIME ZONE
    );

    CREATE TABLE IF NOT EXISTS affiliate_commissions (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      affiliate_user_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
      referred_user_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
      commission_type VARCHAR(50) NOT NULL, -- 'funded_purchase' (10%), 'self_capital_turnover' (5%), 'referral_funded_withdrawal' (8%)
      amount DECIMAL(15, 2) NOT NULL,
      status VARCHAR(50) DEFAULT 'completed',
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS payouts_and_transfers (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id UUID REFERENCES profiles(id) ON DELETE CASCADE,
      account_id UUID REFERENCES trading_accounts(id) ON DELETE CASCADE,
      transaction_type VARCHAR(50) NOT NULL, -- 'withdrawal' or 'p2p_transfer'
      amount DECIMAL(15, 2) NOT NULL,
      fee DECIMAL(15, 2) DEFAULT 0.00,
      net_amount DECIMAL(15, 2) NOT NULL,
      status VARCHAR(50) DEFAULT 'pending',
      destination_address TEXT,
      created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `);
  console.log("Neon tables initialized successfully.");
}