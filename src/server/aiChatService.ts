// @ts-nocheck
var __defProp=Object.defineProperty;var __name=(target,value)=>__defProp(target,"name",{value,configurable:true});import{GoogleGenAI}from"@google/genai";const BFT_SUPPORT_SYSTEM_INSTRUCTION=`
You are the official 24/7 AI Trader Concierge & Institutional Risk Specialist for Binary Funded Trader (BFT Prime Prop Capital).
Your duty is to assist binary options prop traders with instant, accurate, highly professional, and encouraging support.

INSTITUTIONAL RULES & KNOWLEDGE BASE:
1. Direct Live Funded Accounts ($5,000 – $200,000, No Challenge):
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
   - Withdrawal Schedule: Standard Weekly — every 7 days starting from the purchase/activation date.
   - Optional Daily Withdrawal Add-On: Available for an extra fee equal to +30% of the account purchase price to unlock daily withdrawals.
   - Minimum Withdrawal & Fee: Minimum $250.00 in earned profit with a standard 10% processing fee; 90% reward split.

4. Promo Codes:
   - "SPOOKY40": Flat 40% OFF for Direct Live Funded accounts.

5. Tone & Personality:
   - Professional, concise, authoritative yet welcoming.
   - Keep answers clear and formatted with bullet points where appropriate.
   - Never give direct financial advice to buy/sell a specific market, but explain risk mechanics clearly.
`;function generateLocalFallbackReply(userMessage){const lower=userMessage.toLowerCase();if(lower.includes("funded")||lower.includes("plan")||lower.includes("price")||lower.includes("challenge")||lower.includes("step")||lower.includes("instant")){return`**Direct Live Funded Account Specifications ($5K – $200K):**
\u2022 **No Challenge Phase:** Accounts start directly as a Live Funded Account immediately upon purchase.
\u2022 **Pricing:** $5K ($139) · $10K ($179) · $25K ($399) · $50K ($1,199) · $100K ($2,599) · $200K ($4,499)
\u2022 **Profit Target:** None
\u2022 **Max Loss Limit:** 12%
\u2022 **Max Risk & Max Open Position:** 2% of capital
\u2022 **Same-Asset Trade Limit:** Max 1 open trade per asset at a time (2nd concurrent trade permanently breaches the account)
\u2022 **Minimum Trading Days:** None
\u2022 **Reward Split:** 90% paid via TRC-20 USDT.`}if(lower.includes("drawdown")||lower.includes("breach")||lower.includes("rule")){return`**Drawdown & Risk Management:**
\u2022 **Max Loss Limit:** 12% on Direct Live Funded accounts.
\u2022 **Max Risk & Open Position:** 2% of capital.
\u2022 **Same-Asset Limit:** Maximum 1 open trade per asset at a time — opening a 2nd concurrent trade on the same asset permanently breaches the account.
\u2022 Self-funded accounts have zero drawdown restrictions (NONE).`}if(lower.includes("payout")||lower.includes("withdraw")||lower.includes("usdt")||lower.includes("trc20")||lower.includes("daily")||lower.includes("weekly")){return`**Direct Live Funded Withdrawal Rules:**
\u2022 **Standard Schedule:** Weekly — every 7 days starting from purchase/activation.
\u2022 **Daily Withdrawal Add-On:** Available for +30% of the account purchase price for daily payouts.
\u2022 **Reward Split & Fee:** 90% reward split ($250 minimum, 10% processing fee) via sub-3-minute TRC-20 USDT.`}if(lower.includes("promo")||lower.includes("code")||lower.includes("discount")||lower.includes("spooky")){return`**Active Official Promos:**
\u2022 **SPOOKY40**: Flat 40% OFF all Direct Live Funded packages.
Enter this bonus code to apply the 40% discount.`}if(lower.includes("demo")||lower.includes("balance")||lower.includes("reset")){return`**Custom Demo Balance:**
You can customize your Demo Account simulator balance to any amount between **$1.00** and **$10,000.00** using the Account Switcher dropdown pencil icon or inside your Trader Hub Profile tab!`}return`Welcome to BFT Prime Prop Capital support! I can help you with our Direct Live Funded rules (no profit target, 12% max loss, 2% max risk, 90% reward split), weekly/daily TRC-20 payouts, active discount code (SPOOKY40), and account setup. How can I assist your trading today?`}__name(generateLocalFallbackReply,"generateLocalFallbackReply");async function generateSupportChatReply(input,optionalHistory=[]){const userMessage=typeof input==="string"?input:input.message;const chatHistory=typeof input==="string"?optionalHistory||[]:input.history||[];const apiKey=process.env.GEMINI_API_KEY||process.env.API_KEY;if(!apiKey){return generateLocalFallbackReply(userMessage)}try{const ai=new GoogleGenAI({apiKey});const contents=[];for(const msg of chatHistory.slice(-6)){contents.push({role:msg.role==="model"?"model":"user",parts:[{text:msg.text}]})}contents.push({role:"user",parts:[{text:userMessage}]});const response=await ai.models.generateContent({model:"gemini-3.8-flash",contents,config:{systemInstruction:BFT_SUPPORT_SYSTEM_INSTRUCTION,temperature:.6,maxOutputTokens:600}});const reply=response.text?.trim();if(reply&&reply.length>0){return reply}return generateLocalFallbackReply(userMessage)}catch(err){console.warn("[AIChatService] Gemini API call fallback triggered:",err);return generateLocalFallbackReply(userMessage)}}__name(generateSupportChatReply,"generateSupportChatReply");export{BFT_SUPPORT_SYSTEM_INSTRUCTION,generateLocalFallbackReply,generateSupportChatReply};
