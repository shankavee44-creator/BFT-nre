import test from "node:test";
import assert from "node:assert/strict";
import {
  listAdminAffiliateSocialSubmissionsFromNeon,
  listAdminCountryManagerApplicationsFromNeon,
  listAdminTradersFromNeon,
  updateAdminCountryManagerApplicationInNeon,
} from "./neonAdminOperations.ts";

test("listAdminTradersFromNeon uses safe numeric_id::text cast and returns paginated rows + KPIs", async () => {
  const executedSql: string[] = [];
  const mockQuery = async <R = Record<string, any>>(
    text: string,
    params: any[] = []
  ): Promise<R[]> => {
    executedSql.push(text);
    if (text.includes("FROM user_profiles") && text.includes("numeric_id::text")) {
      assert.equal(
        text.includes("COALESCE(numeric_id, '')"),
        false,
        "Must never coalesce integer numeric_id with empty text literal"
      );
      return [
        {
          id: "usr_1",
          email: "trader1@bft.io",
          full_name: "Trader One",
          numeric_id: 141992,
          role: "trader",
          is_admin: false,
          kyc_status: "verified",
          country: "United States",
          referral_code: "BFT-TRD1",
          referred_by: null,
          self_balance: 500,
          funded_balance: 5000,
          demo_balance: 10000,
          affiliate_balance: 40,
          total_referral_earnings: 120,
          two_fa_enabled: true,
          created_at: "2026-05-01T10:00:00Z",
        },
      ] as unknown as R[];
    }
    if (text.includes("COUNT(*)::int AS total_traders")) {
      return [{ total_traders: 1 }] as unknown as R[];
    }
    if (text.includes("AS active_funded")) {
      return [{ active_funded: 1 }] as unknown as R[];
    }
    if (text.includes("AS self_capital_balance")) {
      return [{ self_capital_balance: 500 }] as unknown as R[];
    }
    if (text.includes("AS total_deposits")) {
      return [{ total_deposits: 500 }] as unknown as R[];
    }
    if (text.includes("AS pending_withdrawals")) {
      return [{ pending_withdrawals: 0 }] as unknown as R[];
    }
    if (text.includes("AS won_count")) {
      return [{ won_count: 3, lost_count: 1 }] as unknown as R[];
    }
    if (text.includes("FROM trading_accounts")) {
      return [
        {
          id: "ta-1",
          user_id: "cu-1",
          account_type: "live_funded",
          initial_balance: 5000,
          balance: 5250,
          status: "active",
          breach_reason: null,
        },
      ] as unknown as R[];
    }
    if (text.includes("FROM users")) {
      return [
        {
          id: "cu-1",
          email: "trader1@bft.io",
          two_fa_enabled: true,
          two_fa_verified_at: "2026-05-01T11:00:00Z",
          referral_code: "BFT-TRD1",
        },
      ] as unknown as R[];
    }
    return [] as R[];
  };

  const result = await listAdminTradersFromNeon(mockQuery, {
    q: "141992",
    page: "1",
    limit: "20",
  });

  assert.equal(result.total, 1);
  assert.equal(result.traders.length, 1);
  assert.equal(result.traders[0].numericId, "141992");
  assert.equal(result.traders[0].fundedBalance, 5250);
  assert.equal(result.kpis.totalTraders, 1);
  assert.equal(result.kpis.totalDeposits, 500);
  assert.equal(result.kpis.winLossRatio, 75);
  assert.ok(executedSql.some((s) => s.includes("numeric_id::text")));
});

test("listAdminTradersFromNeon falls back cleanly when optional columns throw on legacy schema", async () => {
  const mockQuery = async <R = Record<string, any>>(
    text: string
  ): Promise<R[]> => {
    if (text.includes("numeric_id::text")) {
      throw new Error('column "two_fa_verified_at" does not exist');
    }
    if (text.startsWith("SELECT * FROM user_profiles")) {
      return [
        {
          id: "usr_legacy",
          email: "legacy@bft.io",
          full_name: "Legacy Trader",
          numeric_id: 778899,
          password_hash: "SECRET_HASH_SHOULD_BE_STRIPPED",
          two_fa_secret: "SECRET_TOTP",
          self_balance: 250,
          demo_balance: 10000,
          created_at: "2026-04-01T00:00:00Z",
        },
      ] as unknown as R[];
    }
    if (text.includes("COUNT(*)::int AS total_traders")) {
      return [{ total_traders: 1 }] as unknown as R[];
    }
    return [] as R[];
  };

  const result = await listAdminTradersFromNeon(mockQuery, {
    q: "legacy",
    page: "1",
    limit: "20",
  });

  assert.equal(result.total, 1);
  assert.equal(result.traders[0].email, "legacy@bft.io");
  assert.equal((result.traders[0] as any).password_hash, undefined);
  assert.equal((result.traders[0] as any).two_fa_secret, undefined);
});

test("Country Manager and Affiliate Social Admin helpers return empty arrays safely when tables are absent and normalize rows when present", async () => {
  const failingQuery = async (): Promise<any[]> => {
    throw new Error('relation "country_manager_applications" does not exist');
  };

  assert.deepEqual(await listAdminCountryManagerApplicationsFromNeon(failingQuery, "all"), []);
  assert.deepEqual(await listAdminAffiliateSocialSubmissionsFromNeon(failingQuery), []);

  const workingQuery = async (text: string, params: any[] = []): Promise<any[]> => {
    if (text.includes("FROM country_manager_applications")) {
      assert.equal(params[0], "pending");
      return [
        {
          id: "CMA-1",
          user_id: "usr_1",
          user_email: "cm@bft.io",
          full_name: "Alex Partner",
          target_country: "Singapore",
          telegram_handle: "@alex_bft",
          estimated_audience_size: "10,000+",
          marketing_strategy: "YouTube + Telegram signals",
          social_links_json: ["https://youtube.com/@alex"],
          total_referrals_count: 14,
          status: "pending",
          created_at: "2026-05-02T09:00:00Z",
        },
      ];
    }
    if (text.includes("UPDATE country_manager_applications")) {
      return [
        {
          id: "CMA-1",
          user_id: "usr_1",
          user_email: "cm@bft.io",
          full_name: "Alex Partner",
          target_country: "Singapore",
          telegram_handle: "@alex_bft",
          status: "approved",
          admin_notes: "Approved!",
          reviewed_at: "2026-05-02T10:00:00Z",
          created_at: "2026-05-02T09:00:00Z",
        },
      ];
    }
    if (text.includes("FROM affiliate_social_submissions")) {
      return [
        {
          id: "soc-1",
          user_id: "usr_2",
          user_name: "Creator Two",
          user_email: "creator@bft.io",
          platform_type: "YouTube",
          social_links_json: ["https://youtube.com/@creator2"],
          created_at: "2026-05-01T12:00:00Z",
        },
      ];
    }
    return [];
  };

  const apps = await listAdminCountryManagerApplicationsFromNeon(workingQuery, "pending");
  assert.equal(apps.length, 1);
  assert.equal(apps[0].targetCountry, "Singapore");
  assert.deepEqual(apps[0].socialLinks, ["https://youtube.com/@alex"]);

  const approved = await updateAdminCountryManagerApplicationInNeon(workingQuery, {
    appId: "CMA-1",
    nextStatus: "approved",
    notesOrReason: "Approved!",
    adminUser: { id: "usr_admin", email: "admin@bft.io" },
  });
  assert.equal(approved?.status, "approved");

  const subs = await listAdminAffiliateSocialSubmissionsFromNeon(workingQuery);
  assert.equal(subs.length, 1);
  assert.equal(subs[0].platformType, "YouTube");
});
