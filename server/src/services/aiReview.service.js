import axios from 'axios';
import { env } from '../config/env.js';
import { DEMO_SHOP, getShopDetails } from '../utils/shopProfile.js';

/**
 * Safe AI Provider Logger
 * Logs provider telemetry without leaking API keys, auth headers, or customer PII.
 */
const logAiAttempt = ({ provider, model, success, durationMs, failureCategory, errorMessage }) => {
  const logObj = {
    timestamp: new Date().toISOString(),
    provider,
    model,
    success,
    durationMs,
    ...(failureCategory ? { failureCategory } : {}),
    ...(errorMessage ? { error: errorMessage.substring(0, 150) } : {}),
  };

  if (success) {
    console.log(`🤖 [AI Review] Provider '${provider}' (${model}) succeeded in ${durationMs}ms`);
  } else {
    console.warn(`⚠️ [AI Review] Provider '${provider}' (${model}) failed [${failureCategory}]: ${logObj.error || 'Unknown error'}`);
  }
};

/**
 * Classify API errors into standardized categories
 */
const categorizeError = (err) => {
  if (err.code === 'ECONNABORTED' || err.message?.includes('timeout')) {
    return 'TIMEOUT';
  }
  const status = err.response?.status;
  if (status === 429) return 'RATE_LIMIT';
  if (status === 401 || status === 403) return 'INVALID_KEY_OR_AUTH';
  if (status === 404) return 'MODEL_NOT_FOUND';
  if (status >= 500) return 'SERVER_ERROR';
  if (err.response?.data?.error?.message?.toLowerCase().includes('quota')) return 'QUOTA_EXCEEDED';
  if (err.code === 'ENOTFOUND' || err.code === 'ECONNREFUSED') return 'NETWORK_ERROR';
  return 'PROVIDER_ERROR';
};

/**
 * Clean & constrain review text to 25-55 words without quotes or artificial prefixes
 */
const cleanReviewOutput = (rawText, maxWords = 55) => {
  if (!rawText || typeof rawText !== 'string') return '';
  let cleaned = rawText
    .replace(/^["'`]+|["'`]+$/g, '') // Remove outer quotes
    .replace(/^(here is (a|the|your) (review|reply):?|customer review:?|owner reply:?|review:?|reply:?|response:?)/i, '') // Remove model preambles
    .replace(/\*\*/g, '') // Remove bold markdown
    .trim();

  // Remove reasoning blocks if model wrapped in <think> tags
  cleaned = cleaned.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

  // Check word count
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length > maxWords) {
    cleaned = words.slice(0, maxWords).join(' ') + '.';
    // Fix any double punctuation
    cleaned = cleaned.replace(/\.\.+$/, '.');
  }

  return cleaned;
};

/**
 * Build a structured, honest prompt adhering strictly to Google Review policies
 */
const buildReviewPrompt = ({ shopName, rating, customerFeedback, previousDraft, regenerate, deviceBrand, deviceModel, problem, servicePerformed, language = 'English' }) => {
  const stars = Math.min(5, Math.max(1, parseInt(rating || 5, 10)));
  const device = `${deviceBrand || ''} ${deviceModel || ''}`.trim() || 'phone';
  const issue = problem || 'device issue';
  const service = servicePerformed || 'repair service';
  const feedback = (customerFeedback || '').trim();
  const prev = (previousDraft || '').trim();

  let languageInstruction = 'Write the review in English.';
  const langLower = (language || 'English').toLowerCase();
  if (langLower.includes('hindi') || langLower === 'hi') {
    languageInstruction = 'Write the review in Hindi language (using Devanagari script).';
  } else if (langLower.includes('gujarati') || langLower === 'gu') {
    languageInstruction = 'Write the review in Gujarati language (using Gujarati script). Use Kathiyawadi tone/dialect, which is warm, colloquial, and friendly, as commonly spoken in the Saurashtra region.';
  }

  const variationPrompt = (regenerate && prev)
    ? `\nVARIATION INSTRUCTION:
This is a RE-GENERATION request. You must write a completely NEW and DIFFERENT variation.
Do not repeat the structure, phrasing, or opening of the previous draft below:
PREVIOUS DRAFT TO AVOID: "${prev}"\n`
    : '';

  return `You are a real customer writing a short, authentic Google review for a mobile repair shop named "${getShopDetails({ name: shopName }).name}".

RATING: ${stars} out of 5 stars
DEVICE: ${device}
REPORTED PROBLEM: ${issue}
SERVICE DONE: ${service}
CUSTOMER'S OWN WORDS/FEEDBACK: ${feedback ? `"${feedback}"` : "None provided"}
${languageInstruction}
${variationPrompt}
STRICT GUIDELINES:
1. Write in FIRST PERSON ("I", "my" or equivalent in the specified language) as the customer who got their device serviced.
2. LENGTH: Exactly 25 to 50 words. Be short, natural, and conversational.
3. TONE:
   - If 5 stars: Genuinely pleased and appreciative of getting the phone fixed.
   - If 4 stars: Positive and satisfied.
   - If 3 stars: Balanced and fair experience.
   - If 1 or 2 stars: Honest, disappointed, or matter-of-fact about the problem. Do NOT make it positive.
4. STRICT TRUTH - DO NOT INVENT:
   - Do NOT invent discounts, prices, or cheap rates.
   - Do NOT invent fast timing or speed unless mentioned in customer feedback.
   - Do NOT invent staff behavior or shop cleanliness.
   - Do NOT use clichés like "100% satisfied", "best shop ever", or "highly recommend" unless customer feedback says so.
5. Only reference the actual device (${device}) and service (${service}).
6. OUTPUT ONLY the final review text. No greeting, no quotes, no explanations, no titles.`;
};

/**
 * Provider 1: Google Gemini (Primary)
 */
const callGemini = async ({ prompt, timeout, maxWords = env.AI_REVIEW_MAX_WORDS, temperature = 0.85, maxOutputTokens = 300 }) => {
  const apiKey = env.GEMINI_API_KEY;
  const model = env.GEMINI_TEXT_MODEL || 'gemini-2.5-flash';
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured');

  const startTime = Date.now();
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
    const payload = {
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: {
        thinkingConfig: { thinkingBudget: 0 },
        temperature,
        maxOutputTokens,
      },
    };

    const res = await axios.post(url, payload, {
      headers: { 'Content-Type': 'application/json' },
      timeout,
    });

    const durationMs = Date.now() - startTime;
    const rawReply = res.data?.candidates?.[0]?.content?.parts?.[0]?.text;
    const cleaned = cleanReviewOutput(rawReply, maxWords);

    if (!cleaned) throw new Error('Empty response received from Gemini');

    logAiAttempt({ provider: 'gemini', model, success: true, durationMs });
    return { text: cleaned, provider: 'gemini', model, durationMs };
  } catch (err) {
    const durationMs = Date.now() - startTime;
    const category = categorizeError(err);
    logAiAttempt({
      provider: 'gemini',
      model,
      success: false,
      durationMs,
      failureCategory: category,
      errorMessage: err.response?.data?.error?.message || err.message,
    });
    throw err;
  }
};

/**
 * Provider 2: Groq (First Fallback)
 */
const callGroq = async ({
  prompt,
  timeout,
  maxWords = env.AI_REVIEW_MAX_WORDS,
  temperature = 0.7,
  maxOutputTokens = 250,
  systemPrompt = 'You write short, natural, authentic first-person customer reviews. Output ONLY the review text with no quotes or preamble.',
}) => {
  const apiKey = env.GROQ_API_KEY;
  const model = env.GROQ_TEXT_MODEL || 'qwen/qwen3.8-27b';
  if (!apiKey) throw new Error('GROQ_API_KEY is not configured');

  const startTime = Date.now();
  try {
    const url = 'https://api.groq.com/openai/v1/chat/completions';
    const payload = {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: prompt },
      ],
      max_tokens: maxOutputTokens,
      temperature,
    };

    const res = await axios.post(url, payload, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      timeout,
    });

    const durationMs = Date.now() - startTime;
    const rawReply = res.data?.choices?.[0]?.message?.content;
    const cleaned = cleanReviewOutput(rawReply, maxWords);

    if (!cleaned) throw new Error('Empty response received from Groq');

    logAiAttempt({ provider: 'groq', model, success: true, durationMs });
    return { text: cleaned, provider: 'groq', model, durationMs };
  } catch (err) {
    const durationMs = Date.now() - startTime;
    const category = categorizeError(err);
    logAiAttempt({
      provider: 'groq',
      model,
      success: false,
      durationMs,
      failureCategory: category,
      errorMessage: err.response?.data?.error?.message || err.message,
    });
    throw err;
  }
};

/**
 * Provider 3: OpenRouter (Second Fallback)
 */
const callOpenRouter = async ({
  prompt,
  timeout,
  maxWords = env.AI_REVIEW_MAX_WORDS,
  temperature = 0.7,
  maxOutputTokens = 300,
  systemPrompt = 'You write short, natural, authentic first-person customer reviews. Output ONLY the review text with no quotes or preamble.',
}) => {
  const apiKey = env.OPENROUTER_API_KEY;
  const model = env.OPENROUTER_TEXT_MODEL || 'nvidia/nemotron-3.5-lightning:free';
  if (!apiKey) throw new Error('OPENROUTER_API_KEY is not configured');

  const startTime = Date.now();
  try {
    const url = 'https://openrouter.ai/api/v1/chat/completions';
    const payload = {
      model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: prompt },
      ],
      max_tokens: maxOutputTokens,
      reasoning: { max_tokens: 0 },
      temperature,
    };

    const res = await axios.post(url, payload, {
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': env.APP_URL || env.CLIENT_URL || 'http://localhost:5173',
        'X-Title': 'Mobile Repair Management',
      },
      timeout,
    });

    const durationMs = Date.now() - startTime;
    const rawReply = res.data?.choices?.[0]?.message?.content;
    const cleaned = cleanReviewOutput(rawReply, maxWords);

    if (!cleaned) throw new Error('Empty response received from OpenRouter');

    logAiAttempt({ provider: 'openrouter', model, success: true, durationMs });
    return { text: cleaned, provider: 'openrouter', model, durationMs };
  } catch (err) {
    const durationMs = Date.now() - startTime;
    const category = categorizeError(err);
    logAiAttempt({
      provider: 'openrouter',
      model,
      success: false,
      durationMs,
      failureCategory: category,
      errorMessage: err.response?.data?.error?.message || err.message,
    });
    throw err;
  }
};

/**
 * Map provider string to call function
 */
const providerCallers = {
  gemini: callGemini,
  groq: callGroq,
  openrouter: callOpenRouter,
};

/**
 * Centralized AI Review Generation with Automatic Ordered Fallback:
 * Priority 1: Gemini -> Priority 2: Groq -> Priority 3: OpenRouter
 */
export const generateReviewText = async ({
  shopName = DEMO_SHOP.name,
  rating = 5,
  customerFeedback = '',
  previousDraft = '',
  regenerate = false,
  deviceBrand = '',
  deviceModel = '',
  problem = '',
  servicePerformed = '',
  language = 'English',
}) => {
  const prompt = buildReviewPrompt({
    shopName,
    rating,
    customerFeedback,
    previousDraft,
    regenerate,
    deviceBrand,
    deviceModel,
    problem,
    servicePerformed,
    language,
  });

  const timeout = env.AI_REQUEST_TIMEOUT || 20000;
  const primary = (env.AI_PRIMARY_PROVIDER || 'gemini').toLowerCase().trim();
  const fallbacks = (env.AI_FALLBACK_PROVIDERS || ['groq', 'openrouter']).map(p => p.toLowerCase().trim());

  // Deduplicated list of providers in exact priority order
  const providerSequence = Array.from(new Set([primary, ...fallbacks])).filter(p => providerCallers[p]);

  const attempts = [];

  for (const provider of providerSequence) {
    const caller = providerCallers[provider];
    try {
      const result = await caller({ prompt, timeout });
      const wordCount = result.text.split(/\s+/).filter(Boolean).length;

      return {
        success: true,
        reviewText: result.text,
        provider: result.provider,
        model: result.model,
        wordCount,
        durationMs: result.durationMs,
        fallbackOccurred: provider !== primary,
      };
    } catch (err) {
      attempts.push({
        provider,
        category: categorizeError(err),
        message: err.message,
      });
      // Continue automatically to next fallback in priority order
    }
  }

  // All providers failed
  const errorDetails = attempts.map(a => `${a.provider}: ${a.category}`).join(', ');
  console.error(`❌ [AI Review] All providers exhausted. Attempts: ${errorDetails}`);

  return {
    success: false,
    reviewText: null,
    provider: null,
    error: 'All AI review suggestion providers are temporarily unavailable. Please try again or share your review directly.',
    attempts,
  };
};

// ============================================================================
// GOOGLE BUSINESS PROFILE — OWNER AUTO-REPLY AI ENGINE & SAFETY VALIDATION
// Reuses existing Gemini -> Groq -> OpenRouter providerCallers & API keys.
// ============================================================================

const REPLY_MAX_WORDS = 85;
const REPLY_MAX_CHARS = 900;

export const detectReviewLanguage = (comment = '') => {
  const text = String(comment || '').trim();
  if (!text) return 'English';
  if (/[\u0A80-\u0AFF]/.test(text)) return 'Gujarati';
  if (/[\u0900-\u097F]/.test(text)) return 'Hindi';
  if (/[\u0980-\u09FF\u0A00-\u0A7F\u0B00-\u0DFF\u0600-\u06FF\u0400-\u04FF\u4E00-\u9FFF]/.test(text)) {
    return 'ReviewerLanguage';
  }
  const lower = ` ${text.toLowerCase()} `;
  if (/\b(saras|khub|aabhar|dukan|kaam\s+saru|service\s+sari|bahu\s+saru|tamari)\b/i.test(lower)) return 'Gujarati';
  if (/\b(bahut|accha|achha|badiya|badhiya|dhanyawad|shukriya|dukandar|kaam\s+accha)\b/i.test(lower)) return 'Hindi';
  return 'English';
};

export const extractOriginalReviewComment = (rawComment = '') => {
  if (!rawComment || typeof rawComment !== 'string') return '';
  const text = rawComment.trim();
  const origMatch = text.match(/\(Original\)\s*\n?([\s\S]+)$/i);
  if (origMatch && origMatch[1]?.trim()) return origMatch[1].trim();
  if (!text.toLowerCase().startsWith('(translated by google)')) {
    const trailMatch = text.match(/^([\s\S]+?)\s*\(Translated by Google\)[\s\S]*$/i);
    if (trailMatch && trailMatch[1]?.trim()) return trailMatch[1].trim();
  }
  return text.replace(/^\(Translated by Google\)\s*/i, '').trim();
};

export const assessReviewSafetyAndApproval = ({
  starRating = 5,
  reviewComment = '',
  requireNegativeApproval = true,
  negativeRatingThreshold = 3,
}) => {
  const stars = Math.min(5, Math.max(1, parseInt(starRating || 5, 10)));
  const threshold = Math.min(4, Math.max(1, parseInt(negativeRatingThreshold || 3, 10)));
  const cleanComment = extractOriginalReviewComment(reviewComment);
  const reasons = [];

  const legalOrThreatRegex =
    /\b(police|court|lawyer|attorney|legal\s+action|consumer\s+forum|consumer\s+court|sue\b|fir\b|cyber\s*crime|threat\w*|complaint\s+filed)\b|(पुलिस|कोर्ट|वकील|कानूनी|उपभोक्ता\s+फोरम|પોલીસ|કોર્ટ|વકીલ|કાનૂની)/i;
  if (legalOrThreatRegex.test(cleanComment)) {
    reasons.push('Legal issue or escalation threat detected in review');
  }

  const emailInReview = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(cleanComment);
  const phoneOrImeiInReview = /(?:\+?\d[\d\s-]{8,}\d)/.test(cleanComment);
  if (emailInReview || phoneOrImeiInReview) {
    reasons.push('Sensitive personal contact or device identifier detected in review');
  }

  const disputeOrComplaintRegex =
    /\b(refund\w*|money\s*back|overcharg\w*|scam\w*|fraud\w*|cheat\w*|stole\w*|fake\s+part|duplicate\s+part|damaged\s+my|broke\s+my|worst\s+experience|worst\s+shop|pathetic|loot\w*)\b|(रिफंड|पैसे\s*वापस|धोखा|फ्रॉड|ठग|नकली|खराब\s*किया|રિફંડ|પૈસા\s*પાછા|છેતરપિંડી|નકલી|ખરાબ\s*કર્યું)/i;
  const hasDisputeOrComplaint = disputeOrComplaintRegex.test(cleanComment);
  const isNegativeRating = stars <= threshold;

  if (requireNegativeApproval !== false) {
    if (isNegativeRating) reasons.push(`Low rating (${stars}/5 stars) requires manual owner review`);
    if (hasDisputeOrComplaint) reasons.push('Customer complaint or refund dispute detected');
  }

  return {
    requiresManualApproval: reasons.length > 0,
    reasons,
    reasonSummary: reasons.length > 0 ? reasons.join('; ') : null,
    isNegativeRating,
    hasDisputeOrComplaint,
  };
};

export const validateGeneratedReviewReply = ({ replyText, reviewComment = '' }) => {
  const reply = String(replyText || '').replace(/^["'`]+|["'`]+$/g, '').trim();
  if (!reply) return { valid: false, reason: 'Generated reply is empty.' };
  if (reply.length < 12) return { valid: false, reason: 'Generated reply is too short.' };
  if (reply.length > REPLY_MAX_CHARS) return { valid: false, reason: 'Generated reply exceeds length limit.' };

  const cleanReview = extractOriginalReviewComment(reviewComment);
  const normalize = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const normReply = normalize(reply);
  const normReview = normalize(cleanReview);

  if (normReview && normReview.length >= 6) {
    if (normReply === normReview) {
      return { valid: false, reason: 'Generated reply matches reviewer text verbatim.' };
    }
    if (normReply.includes(normReview) && normReview.length >= Math.floor(normReply.length * 0.7)) {
      return { valid: false, reason: 'Generated reply repeats reviewer text without proper response.' };
    }
  }

  if (
    /\b(as an ai|ai language model|cannot fulfill|i am an ai)\b/i.test(reply) ||
    /\[[^\]]*(name|phone|insert|placeholder|customer|shop)[^\]]*\]/i.test(reply) ||
    /\{[a-z_]+\}/i.test(reply)
  ) {
    return { valid: false, reason: 'Generated reply contains AI meta-text or unresolved placeholders.' };
  }

  if (
    /\b(send (us )?your (phone|mobile|whatsapp|imei|password|otp|invoice|address)|share your (number|phone|imei|otp|password))\b/i.test(reply)
  ) {
    return { valid: false, reason: 'Generated reply requests private customer information.' };
  }

  if (/(₹|\brs\.?\s*\d+|\$\s*\d+|\b\d+%\s*(off|discount)|\b\d+\s*(-|\s)?(day|month|year)s?\s+warranty\b|\bfree\s+replacement\b|\bfull\s+refund\b)/i.test(reply)) {
    return { valid: false, reason: 'Generated reply contains unverified price, discount, refund, or warranty promises.' };
  }

  return { valid: true, reason: null, cleanedReply: reply };
};
const NON_PERSON_NAME_WORDS = new Set([
  'google', 'user', 'customer', 'client', 'guest', 'anonymous', 'unknown', 'owner', 'admin',
  'only', 'laptop', 'mobile', 'phone', 'smartphone', 'iphone', 'android', 'tech', 'technology',
  'repair', 'service', 'services', 'care', 'shop', 'store', 'center', 'centre', 'point', 'world',
  'hub', 'zone', 'studio', 'digital', 'solutions', 'enterprise', 'enterprises', 'official', 'team',
  'club', 'group', 'media', 'gaming', 'gamer', 'vlogs', 'vlog', 'channel', 'academy', 'classes',
  'real', 'best', 'new', 'smart', 'super', 'pro', 'plus', 'max', 'king', 'queen', 'the', 'my',
  'bhai', 'sir', 'madam', 'maam', 'bro', 'friend', 'info', 'help', 'support',
]);

const extractUsableFirstName = (reviewerName = '') => {
  const words = String(reviewerName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '';

  // Skip honorific prefixes like "Mr." or "Dr." when picking a first name
  let candidate = words[0];
  if (/^(mr|mrs|ms|miss|dr|er|shri)\.?$/i.test(candidate) && words[1]) {
    candidate = words[1];
  }

  // If the full display name looks like a handle/shop/non-person label (e.g. "only laptop", "tech994")
  if (/\d/.test(candidate)) return '';
  const cleaned = candidate.replace(/[^\p{L}\p{M}'-]/gu, '');
  if (!cleaned || cleaned.length < 2) return '';

  const lowerWords = words.map((w) => w.toLowerCase().replace(/[^\p{L}]/gu, ''));
  if (NON_PERSON_NAME_WORDS.has(cleaned.toLowerCase())) return '';
  if (words.length <= 2 && lowerWords.some((w) => ['laptop', 'mobile', 'repair', 'shop', 'store', 'official', 'vlog', 'gaming', 'solutions', 'enterprises'].includes(w))) {
    return '';
  }

  // Capitalize first Latin letter cleanly while preserving non-Latin scripts
  return /^[a-z]/.test(cleaned) ? cleaned.charAt(0).toUpperCase() + cleaned.slice(1) : cleaned;
};

const buildOwnerReplyPrompt = ({
  shopName,
  businessLocation = '',
  starRating = 5,
  reviewerName = 'Customer',
  reviewComment = '',
  replyTone = 'PROFESSIONAL',
  replyLanguage = 'AUTO',
  customInstructions = '',
  previousDraft = '',
}) => {
  const stars = Math.min(5, Math.max(1, parseInt(starRating || 5, 10)));
  const cleanComment = extractOriginalReviewComment(reviewComment);
  const detectedLang = detectReviewLanguage(cleanComment);
  const usableName = extractUsableFirstName(reviewerName);
  const shortShopName = getShopDetails({ name: shopName }).name;

  let targetLanguageRule =
    'Write the reply ONLY in simple, natural everyday English (the way a friendly local shop owner talks directly to a customer).';
  const pref = String(replyLanguage || 'AUTO').trim();
  if (pref.toUpperCase() === 'AUTO') {
    if (!cleanComment) {
      targetLanguageRule = 'Write the reply ONLY in simple, warm everyday English.';
    } else if (detectedLang === 'Gujarati') {
      targetLanguageRule = /[\u0A80-\u0AFF]/.test(cleanComment)
        ? 'Write the ENTIRE reply ONLY in clean, natural everyday Gujarati script (ગુજરાતી લિપિ). Even the greeting/name must be in Gujarati script (e.g., "મિહિરભાઈ"). Use natural Surat Gujarati phrases ("ખૂબ ખૂબ આભાર", "ખૂબ આનંદ થયો", "ચોક્કસ પધારજો")—never invent awkward literal idioms or ungrammatical verbs.'
        : 'Write the reply in simple, warm everyday Gujarati matching the script used by the customer.';
    } else if (detectedLang === 'Hindi') {
      targetLanguageRule = /[\u0900-\u097F]/.test(cleanComment)
        ? 'Write the ENTIRE reply ONLY in clean, natural everyday Hindi Devanagari script (हिन्दी देवनागरी लिपि). Write names in Devanagari too (never mix English/Roman letters), place emojis at the end AFTER । or !, and keep the Hindi simple and heartfelt.'
        : 'Write the reply in warm, natural conversational Hindi/Hinglish matching the customer.';
    } else if (detectedLang === 'ReviewerLanguage') {
      targetLanguageRule = "Write the reply in the exact same language as the customer's review in a natural, conversational human voice.";
    }
  } else if (pref.toLowerCase() === 'gujarati') {
    targetLanguageRule =
      'Write the ENTIRE reply ONLY in clean, natural everyday Gujarati script (ગુજરાતી લિપિ), including any name greeting. Never use awkward translated idioms.';
  } else if (pref.toLowerCase() === 'hindi') {
    targetLanguageRule =
      'Write the ENTIRE reply ONLY in clean, natural everyday Hindi Devanagari script (हिन्दी देवनागरी लिपि), without mixing Roman letters.';
  }

  const toneUpper = String(replyTone || 'PROFESSIONAL').toUpperCase();
  const toneGuide =
    toneUpper === 'FRIENDLY'
      ? 'Super warm, personal, and genuinely grateful—like texting a familiar customer after handing back their phone. Include 2 to 3 natural emojis (e.g. 😊, 🙏, ❤️, 📱, ✨).'
      : toneUpper === 'FORMAL'
        ? 'Sincere, respectful, and polite without sounding stiff or robotic. Include 1 to 2 polite emojis (e.g. 🙏, 😊) so the message still feels warm and human.'
        : 'Warm, grounded, sincere, and natural—like a real caring shop owner replying personally from their phone (never corporate PR or overly dramatic). Include 2 to 3 fitting emojis (e.g. 😊, 🙏, ❤️, 📱, ✨, 👍).';

  const sanitizedInstructions = String(customInstructions || '').trim().slice(0, 500);
  const cityHint = String(businessLocation || '').trim().slice(0, 120);
  const ratingGuidance =
    stars >= 4
      ? cleanComment
        ? 'Thank them genuinely for trusting the shop, react warmly in simple everyday words to what they appreciated, and welcome them back anytime.'
        : 'Thank them warmly for the star rating—short, real, and genuinely appreciative.'
      : stars === 3
        ? 'Thank them sincerely for honest feedback without sounding defensive, and warmly invite them to drop by anytime if anything needs checking.'
        : 'Reply with real human empathy and care—never corporate stiffness. Say you are genuinely sorry their experience fell short, thank them for sharing honestly, and invite them to visit or message the shop so you can personally look into it and help sort it out (without promising refunds or admitting unverified claims).';

  const variationBlock = previousDraft
    ? `\nAVOID REPEATING THIS PREVIOUS DRAFT (use completely fresh wording):\n"${String(previousDraft).trim().slice(0, 400)}"\n`
    : '';

  return `You are the real owner of "${shortShopName}"${cityHint ? ` (${cityHint})` : ''}, replying personally from your phone to a customer's Google review.

REVIEW DETAILS:
- Star Rating: ${stars} out of 5 stars
- Customer Name to greet: ${usableName ? `"${usableName}"` : 'DO NOT use any name—start naturally with a warm greeting in the target language (e.g. "Hey there!", "Thank you so much!", "So glad to hear this!")'}
- Customer Review: ${cleanComment ? `"${cleanComment}"` : '(Star rating only — no written text)'}

LANGUAGE REQUIREMENT:
- ${targetLanguageRule}

HUMAN VOICE & EMOJI STYLE (${toneUpper}):
- ${toneGuide}
- ${ratingGuidance}
- Sound like an ordinary, kind, real human shop owner—use simple everyday words and natural contractions (like "you're", "we're", "it's", "means a lot"), NOT dramatic clichés or AI fluff.
- Place 2 to 3 natural emojis smoothly at the end of thoughts/sentences to reflect genuine emotion and personal connection—never spam emoji chains.
${sanitizedInstructions ? `\nSHOP NOTES (include subtly only if it fits naturally and stays safe):\n- ${sanitizedInstructions}\n` : ''}${variationBlock}
STRICT ANTI-AI & SAFETY RULES:
1. Length: Keep it short and real — 16 to 45 words (2 to 3 short natural sentences). No long corporate paragraphs.
2. NEVER use robotic or overly dramatic phrases like: "Thank you for your kind feedback", "We are delighted", "functioning perfectly again", "Our team is committed to providing", "for your mobile needs", "warms our hearts", "exceeded expectations", "seamless experience", "valued customer", "your satisfaction is our top priority", "we look forward to serving you again", or reciting our full street address.
3. NEVER copy or repeat the reviewer's exact wording back to them.
4. NEVER invent repair details, device models, prices, discounts, warranty periods, free replacements, or refund promises.
5. NEVER ask the customer to post their phone number, WhatsApp number, IMEI, invoice, OTP, or email publicly.
6. NEVER reveal private customer details.
7. Output ONLY the final reply text—no quotes, no labels, no markdown.`;
};
let testReplyGeneratorOverride = null;
export const __setTestReplyGeneratorOverride = (fn) => {
  testReplyGeneratorOverride = typeof fn === 'function' ? fn : null;
};

export const generateBusinessReviewReply = async ({
  shopName = DEMO_SHOP.name,
  businessLocation = '',
  starRating = 5,
  reviewerName = 'Customer',
  reviewComment = '',
  replyTone = 'PROFESSIONAL',
  replyLanguage = 'AUTO',
  customInstructions = '',
  previousDraft = '',
}) => {
  const cleanComment = extractOriginalReviewComment(reviewComment);
  const detectedLanguage = detectReviewLanguage(cleanComment);

  if (testReplyGeneratorOverride) {
    const mockOut = await testReplyGeneratorOverride({
      shopName,
      businessLocation,
      starRating,
      reviewerName,
      reviewComment: cleanComment,
      replyTone,
      replyLanguage,
      customInstructions,
      previousDraft,
      detectedLanguage,
    });
    if (!mockOut?.success) {
      return {
        success: false,
        replyText: null,
        provider: null,
        model: null,
        detectedLanguage,
        error: mockOut?.error || 'AI reply generation failed.',
        attempts: mockOut?.attempts || [],
      };
    }
    const check = validateGeneratedReviewReply({ replyText: mockOut.replyText, reviewComment: cleanComment });
    if (!check.valid) {
      return {
        success: false,
        replyText: null,
        provider: null,
        model: null,
        detectedLanguage,
        error: check.reason,
        attempts: [{ provider: mockOut.provider || 'gemini', category: 'VALIDATION_FAILED', message: check.reason }],
      };
    }
    return {
      success: true,
      replyText: check.cleanedReply,
      provider: mockOut.provider || 'gemini',
      model: mockOut.model || env.GEMINI_TEXT_MODEL,
      detectedLanguage,
      durationMs: mockOut.durationMs || 5,
      fallbackOccurred: Boolean(mockOut.fallbackOccurred),
    };
  }

  const prompt = buildOwnerReplyPrompt({
    shopName,
    businessLocation,
    starRating,
    reviewerName,
    reviewComment,
    replyTone,
    replyLanguage,
    customInstructions,
    previousDraft,
  });

  const timeout = env.AI_REQUEST_TIMEOUT || 20000;
  const primary = (env.AI_PRIMARY_PROVIDER || 'gemini').toLowerCase().trim();
  const fallbacks = (env.AI_FALLBACK_PROVIDERS || ['groq', 'openrouter']).map((p) => p.toLowerCase().trim());
  const providerSequence = Array.from(new Set([primary, ...fallbacks])).filter((p) => providerCallers[p]);
  const systemPrompt =
    'You are a warm, real mobile repair shop owner replying personally to customer reviews in everyday human language with 2–3 natural emojis. Never sound like corporate AI or use robotic clichés. Output ONLY the reply text with no quotes or preamble.';

  const attempts = [];
  for (const provider of providerSequence) {
    const caller = providerCallers[provider];
    try {
      const result = await caller({
        prompt,
        timeout,
        maxWords: REPLY_MAX_WORDS,
        temperature: 0.85,
        maxOutputTokens: 340,
        systemPrompt,
      });

      const check = validateGeneratedReviewReply({ replyText: result.text, reviewComment: cleanComment });
      if (!check.valid) {
        attempts.push({ provider, category: 'VALIDATION_FAILED', message: check.reason });
        continue;
      }

      return {
        success: true,
        replyText: check.cleanedReply,
        provider: result.provider,
        model: result.model,
        detectedLanguage,
        durationMs: result.durationMs,
        fallbackOccurred: provider !== primary,
      };
    } catch (err) {
      attempts.push({
        provider,
        category: categorizeError(err),
        message: err.response?.data?.error?.message || err.message,
      });
    }
  }

  return {
    success: false,
    replyText: null,
    provider: null,
    model: null,
    detectedLanguage,
    error: attempts[0]?.message || 'AI reply generation failed across all configured providers.',
    attempts,
  };
};
