import React, { useState } from 'react';
import {
  ChevronDown,
  HelpCircle,
  Search,
  Zap,
  ShieldCheck,
  TrendingUp,
  Layers,
  MessageSquare,
  Send
} from 'lucide-react';

interface FAQItem {
  id: string;
  category: 'evaluation' | 'withdrawals' | 'rules' | 'technical';
  question: string;
  answer: string;
  highlight?: string;
}

const FAQ_DATA: FAQItem[] = [
  {
    id: 'faq-1',
    category: 'evaluation',
    question: 'What are the Direct Live Funded account sizes, prices, and trading criteria?',
    answer:
      'Binaryfundedtrader offers Direct Live Funded accounts across six sizes: $5,000 ($139), $10,000 ($179), $25,000 ($399), $50,000 ($1,199), $100,000 ($2,599), and $200,000 ($4,499). There is no challenge phase, no profit target, and no minimum trading days—accounts start directly as Live Funded upon purchase with a 12% maximum loss limit, 2% max risk/open position, and a 90% reward split.',
    highlight: 'No Target · 12% Max Loss · No Min Days · 90% Split.',
  },
  {
    id: 'faq-2',
    category: 'evaluation',
    question: 'How is the 12% Maximum Loss Limit calculated?',
    answer:
      'Your account is protected by a single 12% maximum loss limit calculated from your initial balance (there is no separate daily-only cap). Reaching 12% drawdown immediately triggers a permanent HARD_BREACH and disables trading on that account.',
    highlight: '12% Max Loss Limit → Immediate HARD_BREACH.',
  },
  {
    id: 'faq-3',
    category: 'evaluation',
    question: 'When does my account become a Live Funded account?',
    answer:
      'Immediately upon purchase. Every package ($5,000 to $200,000) is a Direct Live Funded account—there is no evaluation or challenge phase, no profit target, and no minimum trading days required before trading live.',
    highlight: 'Direct Live Funded immediately upon purchase.',
  },
  {
    id: 'faq-4',
    category: 'withdrawals',
    question: 'How does the 3-Minute Instant Withdrawal Guarantee work?',
    answer:
      'We process payouts within 3 minutes; if we fail, we pay double! All profit payout requests are routed directly into our high-throughput USDT liquidity contract with a 10% Withdrawal Fee deducted at settlement.',
    highlight: 'We process payouts within 3 minutes; if we fail, we pay double!',
  },
  {
    id: 'faq-5',
    category: 'withdrawals',
    question: 'Under what conditions is the Double Payout Guarantee activated?',
    answer:
      'If our automated payout pipeline fails to complete and broadcast your withdrawal transaction within 180 seconds (3 minutes), Binaryfundedtrader automatically doubles your requested withdrawal amount (2x payout).',
    highlight: 'Contractual Double Payout at > 180 seconds.',
  },
  {
    id: 'faq-6',
    category: 'withdrawals',
    question: 'What are the minimum withdrawal threshold, weekly schedule, and daily payout add-on rules?',
    answer:
      'The minimum withdrawal amount is strictly $250.00 in realized net trading profits with a 10% Withdrawal Fee. Standard payouts run on a Weekly schedule—every 7 days starting from your purchase/activation date; adding the optional Daily Withdrawal Add-On (+30% of the account purchase price) unlocks daily payouts.',
    highlight: 'Weekly (Every 7d) · +30% Daily Add-On · 90% Split.',
  },
  {
    id: 'faq-7',
    category: 'withdrawals',
    question: 'Which cryptocurrency networks and stablecoins are supported?',
    answer:
      'To guarantee sub-3-minute settlement and near-zero gas fees, all payments and payouts are conducted exclusively in USDT via the TRON network (TRC-20). Please ensure your receiving address begins with the letter "T".',
  },
  {
    id: 'faq-8',
    category: 'rules',
    question: 'What are the strict 2% Max Risk and 2% Max Open Position rules?',
    answer:
      'On Direct Live Funded accounts, maximum risk per trade is 2% of your account capital, and your maximum total open position across all active trades cannot exceed 2% of capital in aggregate. Violating either limit immediately triggers a permanent HARD_BREACH.',
    highlight: 'Max 2% Risk & Max 2% Open Position → HARD_BREACH.',
  },
  {
    id: 'faq-9',
    category: 'rules',
    question: 'Can I open multiple trades at the same time on the same asset?',
    answer:
      'No. A maximum of 1 open trade is allowed per asset at a time. Opening a 2nd concurrent trade on the same asset permanently breaches the account (HARD_BREACH). You may hold open trades across different assets only while total open position stays within 2% of capital.',
    highlight: 'Max 1 Open Trade Per Asset (2nd = Breach).',
  },
  {
    id: 'faq-10',
    category: 'rules',
    question: 'Why is there a 30-second minimum trade duration rule?',
    answer:
      'Funded binary options contracts must have an expiration window of at least 30 seconds (Self-Capital accounts are exempt and support trades from 5 seconds). This rule prevents tick-scalping latency abuse and ensures genuine directional trading.',
    highlight: 'Funded accounts require ≥ 30s expiry.',
  },
  {
    id: 'faq-11',
    category: 'rules',
    question: 'Are Martingale and Hedging strategies allowed?',
    answer:
      'No. Both Martingale trading (stake doubling after a loss) and Hedging (simultaneous opposing CALL/PUT positions on the same currency pair) are strictly prohibited and immediately trigger a permanent HARD_BREACH.',
    highlight: 'Martingale & Hedging → Immediate HARD_BREACH.',
  },
  {
    id: 'faq-12',
    category: 'technical',
    question: 'When is KYC identity verification required?',
    answer:
      'You can purchase Direct Live Funded accounts and trade immediately without KYC. Identity verification (government ID or passport upload via our automated OCR portal) is required prior to your first approved profit withdrawal to comply with global AML/CFT standards.',
  },
  {
    id: 'faq-13',
    category: 'technical',
    question: 'Can I trade on weekends or during OTC market hours?',
    answer:
      'Yes! Crypto pairs (BTC/USD, ETH/USD, SOL/USD) trade 24/7/365 with uninterrupted liquidity. Traditional FX pairs trade during institutional forex market sessions (Sunday 5 PM EST to Friday 5 PM EST).',
  },
  {
    id: 'faq-14',
    category: 'technical',
    question: 'What happens if my account remains inactive for 14 days?',
    answer:
      'Accounts with zero trading activity for 14 consecutive calendar days are automatically suspended to reallocate liquidity pools. To keep your account active, simply execute at least one binary option contract every two weeks.',
  },
];

export const FAQSection: React.FC = () => {
  const [expandedId, setExpandedId] = useState<string | null>('faq-4');
  const [activeCategory, setActiveCategory] = useState<'all' | 'evaluation' | 'withdrawals' | 'rules' | 'technical'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  const toggleAccordion = (id: string) => {
    setExpandedId(expandedId === id ? null : id);
  };

  const categories = [
    { id: 'all', label: 'All Questions', count: FAQ_DATA.length },
    { id: 'withdrawals', label: '3-Min Withdrawals', count: FAQ_DATA.filter((f) => f.category === 'withdrawals').length },
    { id: 'evaluation', label: 'Direct Live Funding', count: FAQ_DATA.filter((f) => f.category === 'evaluation').length },
    { id: 'rules', label: 'Risk & Prop Rules', count: FAQ_DATA.filter((f) => f.category === 'rules').length },
    { id: 'technical', label: 'Technical & KYC', count: FAQ_DATA.filter((f) => f.category === 'technical').length },
  ];

  const filteredFaqs = FAQ_DATA.filter((item) => {
    const matchesCategory = activeCategory === 'all' || item.category === activeCategory;
    const matchesSearch =
      searchQuery.trim() === '' ||
      item.question.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.answer.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (item.highlight && item.highlight.toLowerCase().includes(searchQuery.toLowerCase()));
    return matchesCategory && matchesSearch;
  });

  return (
    <section
      id="support"
      data-testid="faq-section"
      className="py-16 md:py-24 relative bg-[#07080A] border-b border-white/[0.08] font-sans overflow-x-clip"
    >
      <div id="faq" className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 min-w-0">
        {/* Header */}
        <div className="text-center max-w-3xl mx-auto mb-12">
          <div className="text-xs font-semibold uppercase tracking-[0.14em] text-[#22C55E] mb-3">
            Support &amp; Knowledge Base
          </div>
          <h2 className="font-display text-3xl sm:text-5xl font-bold text-white tracking-[-0.025em] leading-[1.1] mb-4">
            Frequently Asked Questions
          </h2>
          <p className="text-[#9BA3AF] text-base sm:text-[17px] font-normal leading-relaxed">
            Everything you need to know about our Direct Live Funded accounts, 3-minute withdrawal guarantee SLA, and trading rules.
          </p>
        </div>

        {/* Search Bar */}
        <div className="relative max-w-xl mx-auto mb-8">
          <Search className="w-4 h-4 text-[#9BA3AF] absolute left-4 top-3.5" />
          <input
            type="text"
            placeholder="Search rules, withdrawal speed, drawdown formulas..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full bg-[#11141A] border border-white/[0.1] rounded-xl py-3 pl-11 pr-10 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-[#22C55E]"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-3.5 top-3 text-xs text-[#9BA3AF] hover:text-white cursor-pointer"
            >
              Clear
            </button>
          )}
        </div>

        {/* Category Filter Controls */}
        <div className="flex flex-wrap items-center justify-center gap-2 mb-10">
          {categories.map((cat) => (
            <button
              key={cat.id}
              onClick={() => setActiveCategory(cat.id as any)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
                activeCategory === cat.id
                  ? 'bg-[#22C55E] text-[#05120A] font-bold'
                  : 'bg-[#11141A] text-slate-300 hover:text-white border border-white/[0.08]'
              }`}
            >
              <span>{cat.label}</span>
              <span
                className={`text-[10px] font-mono ${
                  activeCategory === cat.id ? 'text-[#05120A]/80' : 'text-[#9BA3AF]'
                }`}
              >
                ({cat.count})
              </span>
            </button>
          ))}
        </div>

        {/* Accordion List */}
        <div className="space-y-3 mb-14">
          {filteredFaqs.length > 0 ? (
            filteredFaqs.map((faq) => {
              const isExpanded = expandedId === faq.id;
              return (
                <div
                  key={faq.id}
                  data-testid={`faq-item-${faq.id}`}
                  className={`rounded-xl transition-colors border overflow-hidden ${
                    isExpanded
                      ? 'bg-[#11141A] border-[#22C55E]/45'
                      : 'bg-[#11141A]/80 hover:bg-[#11141A] border-white/[0.08]'
                  }`}
                >
                  <button
                    onClick={() => toggleAccordion(faq.id)}
                    aria-expanded={isExpanded}
                    className="w-full p-4 sm:p-5 flex items-center justify-between gap-4 text-left cursor-pointer select-none"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border transition-colors ${
                          isExpanded
                            ? 'bg-[#22C55E]/15 border-[#22C55E]/35 text-[#22C55E]'
                            : 'bg-[#07080A] border-white/[0.08] text-[#9BA3AF]'
                        }`}
                      >
                        {faq.category === 'withdrawals' ? (
                          <Zap className="w-4 h-4" />
                        ) : faq.category === 'rules' ? (
                          <ShieldCheck className="w-4 h-4" />
                        ) : faq.category === 'evaluation' ? (
                          <TrendingUp className="w-4 h-4" />
                        ) : (
                          <Layers className="w-4 h-4" />
                        )}
                      </div>
                      <span className="text-sm sm:text-base font-semibold text-white">
                        {faq.question}
                      </span>
                    </div>

                    <ChevronDown
                      className={`w-5 h-5 text-[#9BA3AF] transition-transform duration-200 shrink-0 ${
                        isExpanded ? 'rotate-180 text-[#22C55E]' : ''
                      }`}
                    />
                  </button>

                  <div
                    className={`grid transition-all duration-300 ease-in-out ${
                      isExpanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
                    }`}
                  >
                    <div className="overflow-hidden">
                      <div className="px-5 pb-5 pt-2 text-xs sm:text-sm text-slate-300 leading-relaxed border-t border-white/[0.08]">
                        <p>{faq.answer}</p>
                        {faq.highlight && (
                          <div className="mt-3 text-xs font-mono text-[#22C55E] font-semibold">
                            Key Rule: {faq.highlight}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="text-center py-10 p-6 rounded-xl bg-[#11141A] border border-white/[0.08]">
              <HelpCircle className="w-8 h-8 text-[#9BA3AF] mx-auto mb-2" />
              <div className="text-sm font-semibold text-white">No questions match your search query</div>
              <p className="text-xs text-[#9BA3AF] mt-1">
                Try keywords like &quot;withdrawal&quot;, &quot;30s&quot;, &quot;drawdown&quot;, or &quot;KYC&quot;.
              </p>
            </div>
          )}
        </div>

        {/* 24/7 Support Desk Card */}
        <div className="p-6 sm:p-8 rounded-2xl bg-[#11141A] border border-white/[0.08] flex flex-col sm:flex-row items-center justify-between gap-6">
          <div className="flex items-center gap-4 text-center sm:text-left">
            <div className="w-12 h-12 rounded-xl bg-[#22C55E]/15 border border-[#22C55E]/30 flex items-center justify-center text-[#22C55E] shrink-0">
              <MessageSquare className="w-6 h-6" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-white">Still have questions before getting funded?</h3>
              <p className="text-xs text-[#9BA3AF] mt-0.5">
                Our institutional risk desk and trader support team are available 24/7.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <a
              href="https://t.me/bft_admin"
              target="_blank"
              rel="noopener noreferrer"
              data-testid="faq-support-desk-link"
              className="px-5 py-3 rounded-xl bg-[#22C55E] hover:bg-[#16A34A] text-[#05120A] font-bold text-xs flex items-center gap-2 transition-colors"
            >
              <Send className="w-4 h-4" />
              <span>Support Desk</span>
            </a>
          </div>
        </div>
      </div>
    </section>
  );
};
