// server.ts
import "dotenv/config";
import express from "express";
import fs2 from "fs";
import path2 from "path";
import { z } from "zod";

// src/core/grievanceLogic.ts
var CONFIDENCE_THRESHOLD = 0.75;
var DUPLICATE_SIMILARITY_THRESHOLD = 0.42;
var DUPLICATE_WINDOW_HOURS = 48;
var STOP_WORDS = /* @__PURE__ */ new Set([
  "the",
  "and",
  "for",
  "with",
  "near",
  "from",
  "that",
  "this",
  "have",
  "has",
  "been",
  "are",
  "was",
  "were",
  "not",
  "our",
  "your",
  "please",
  "kindly",
  "since",
  "days",
  "day",
  "very",
  "into",
  "onto",
  "over",
  "after",
  "before",
  "ward",
  "road",
  "main",
  "issue",
  "complaint",
  "report",
  "local",
  "area",
  "\u092E\u0947\u0902",
  "\u0915\u0947",
  "\u0915\u0940",
  "\u0915\u093E",
  "\u0938\u0947",
  "\u0939\u0948",
  "\u0939\u0948\u0902",
  "\u0914\u0930",
  "\u0915\u094B",
  "\u092A\u0930",
  "\u0928\u0939\u0940\u0902",
  "\u0930\u0939\u093E",
  "\u0930\u0939\u0940",
  "\u0939\u094B",
  "\u0917\u092F\u093E",
  "\u0917\u0908",
  "\u0915\u0943\u092A\u092F\u093E",
  "\u092E\u0947\u0930\u093E",
  "\u092E\u0947\u0930\u0940",
  "\u092F\u0947\u0925\u0940\u0932",
  "\u092E\u0927\u0940\u0932",
  "\u0906\u0939\u0947",
  "\u0906\u0939\u0947\u0924",
  "\u0906\u0923\u093F",
  "\u0935\u0930\u0942\u0928",
  "\u091D\u093E\u0932\u0940",
  "\u091D\u093E\u0932\u093E",
  "\u0915\u0943\u092A\u092F\u093E",
  "\u092E\u093E\u091D\u0947",
  "\u0915\u0930\u093E",
  "\u0915\u0930\u093E\u0935\u0947",
  "\u092A\u093E\u0938\u0942\u0928",
  "\u0917\u0947\u0932\u094D\u092F\u093E",
  "\u0928\u093E\u0939\u0940",
  "\u0924\u0947",
  "\u092F\u093E",
  "\u0935"
]);
var CONCEPT_EXPANSION = [
  {
    match: /street\s*light|lamp|bulb|led|pole|स्ट्रीट\s*लाईट|स्ट्रीट\s*लाइट|दिवा|बल्ब|खांब|अंधार|पोल/i,
    tags: ["streetlight", "lighting", "lamp", "pole", "electrical"]
  },
  {
    match: /pipe|leak|burst|water\s*line|पाईप|पाइप|फुटली|फट|लीक|लीकेज|पाणी\s*वाहत/i,
    tags: ["pipeline", "water", "leak", "burst", "supply"]
  },
  {
    match: /no\s*water|low\s*pressure|tap|dry|पाणी\s*आलेले\s*नाही|पाणी\s*नाही|पानी\s*नहीं|नल|प्रेशर/i,
    tags: ["water", "pressure", "tap", "supply"]
  },
  {
    match: /garbage|trash|waste|bin|dustbin|कचरा|कूड़ा|कूड़ेदान|दुर्गंधी|बदबू|सफाई/i,
    tags: ["garbage", "sanitation", "waste", "bin"]
  },
  {
    match: /pothole|asphalt|broken\s*road|खड्डे|गड्ढे|रस्ता\s*खराब|सड़क\s*टूट|डांबरीकरण/i,
    tags: ["pothole", "road", "asphalt", "damaged"]
  },
  {
    match: /drain|sewage|gutter|manhole|choked|नाली|तुंब|चेंबर|मेनहोल|सांडपाणी|ओव्हरफ्लो|ओवरफ्लो/i,
    tags: ["drainage", "drain", "sewage", "manhole", "overflow"]
  },
  {
    match: /bribe|corrupt|extort|extra\s*fee|money\s*demand|रिश्वत|लाच|पैशांची\s*मागणी|पैसे\s*की\s*मांग|गोपनीय/i,
    tags: ["bribery", "vigilance", "corruption", "confidential", "sensitive"]
  },
  {
    match: /harass|stalk|unsafe|woman|women|child|abuse|molest|छेड़छाड़|त्रास|असुरक्षित|महिला|बच्चा|धमकी/i,
    tags: ["harassment", "safety", "women", "confidential", "sensitive"]
  },
  {
    match: /power|electric|transformer|outage|voltage|बिजली|वीज|ट्रान्सफॉर्मर|ट्रांसफार्मर|वोल्टेज/i,
    tags: ["electricity", "power", "transformer", "outage"]
  },
  {
    match: /certificate|income|caste|e-seva|दाखला|प्रमाण\s*पत्र|आय|जात|जाति|उत्पन्न/i,
    tags: ["certificate", "eseva", "income", "caste", "delay"]
  },
  {
    match: /fogging|mosquito|medicine|phc|clinic|डेंगू|मच्छर|डास|औषध|दवा|रुग्णालय/i,
    tags: ["health", "mosquito", "medicine", "phc"]
  }
];
function tokenizeCivicText(text) {
  const normalized = text.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  const rawTokens = normalized.split(" ").filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok));
  const tags = [];
  for (const rule of CONCEPT_EXPANSION) {
    if (rule.match.test(text)) {
      tags.push(...rule.tags, ...rule.tags);
    }
  }
  return [...rawTokens, ...tags];
}
function computeTermVector(tokens) {
  const vec = /* @__PURE__ */ new Map();
  for (const tok of tokens) {
    vec.set(tok, (vec.get(tok) ?? 0) + 1);
  }
  return vec;
}
function cosineSimilarityMap(a, b) {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const [k, v] of a.entries()) {
    normA += v * v;
    const bv = b.get(k);
    if (bv) dot += v * bv;
  }
  for (const v of b.values()) {
    normB += v * v;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
function cosineSimilarityArray(a, b) {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}
function retrieveSimilarCases(params) {
  const { queryText, categoryId, taluka, history, topK = 4 } = params;
  const queryVec = computeTermVector(tokenizeCivicText(queryText));
  const scored = history.map((item) => {
    const itemVec = computeTermVector(
      tokenizeCivicText(`${item.complaint_text} ${item.resolution_summary} ${item.taluka}`)
    );
    let score = cosineSimilarityMap(queryVec, itemVec);
    if (categoryId && item.category_id === categoryId) {
      score += 0.22;
    }
    if (taluka && item.taluka.toLowerCase() === taluka.toLowerCase()) {
      score += 0.08;
    }
    const clamped = Math.min(0.98, Math.max(0, Number(score.toFixed(3))));
    return { item, similarity: clamped };
  });
  scored.sort((a, b) => b.similarity - a.similarity);
  return scored.slice(0, topK).map(({ item, similarity }) => ({
    case_id: item.case_id,
    category_id: item.category_id,
    taluka: item.taluka,
    similarity,
    resolution_hours: item.resolution_hours,
    resolution_summary: item.resolution_summary,
    complaint_excerpt: item.complaint_text.slice(0, 140),
    status: item.status,
    source: "tfidf_vector"
  }));
}
function maskCitizenIdentity(rawName, refSeed, hide) {
  if (!hide) {
    return {
      displayName: rawName?.trim() || "Citizen Applicant",
      maskedId: `CIT-${refSeed.slice(-4).toUpperCase()}`
    };
  }
  const hash = refSeed.split("").reduce((acc, ch) => (acc * 31 + ch.charCodeAt(0)) % 9e3, 1e3);
  const maskedId = `ANON-${hash}`;
  return {
    displayName: `Protected Identity (${maskedId})`,
    maskedId
  };
}
function evaluatePolicyGate(params) {
  const { category, confidence, rawText, refSeed, citizenName } = params;
  const reasons = [];
  const sensitiveTextFlag = /bribe|bribing|corrupt|extort|blackmail|commission|cut\s*money|under\s*table|rishwat|rishvat|ghus|ghoos|lach|laach|hafta|vasooli|vasuli|bhrashtachar|pais[ae]\s*(mang|maang|dene|de)|harass|abuse|threat|violence|assault|stalk|molest|child\s*labou?r|domestic\s*violence|dowry|dahej|hunda|chedchad|chhedchhad|chhedkhani|dhamki|marpit|mara\s*mari|balatkar|atyachar|ashleel|badtameezi|pichha|peecha|whistle\s*blow|रिश्वत|घूस|लाच|भ्रष्टाचार|हफ्ता|वसूली|छेड़छाड़|छेडछाड|धमकी|मारहाण|मारपीट|अत्याचार|दहेज|हुंडा|ब्लैकमेल|असुरक्षित|गोपनीय|नाव\s*गुप्त|नाम.*गुप्त|ओळख\s*गुप्त|पहचान\s*गुप्त/i.test(
    rawText
  );
  const is_sensitive = Boolean(category.is_sensitive || sensitiveTextFlag);
  const identity_hidden = Boolean(
    category.identity_hidden || /anonymous|identity|hide\s*(my\s*)?name|keep\s*(it\s*)?secret|do\s*not\s*reveal|confidential|gopya|gopniya|gupt|naam\s*gupt|naav\s*gupt|naam\s*chhupa|naav\s*lapva|नाम.*गुप्त|नाव.*गुप्त|ओळख.*गुप्त|पहचान.*गुप्त|गुप्त\s*ठेवा|गोपनीय/i.test(
      rawText
    )
  );
  const { maskedId } = maskCitizenIdentity(citizenName, refSeed, identity_hidden);
  if (category.is_sensitive) {
    reasons.push(`Master policy flags ${category.category_id} (${category.subcategory}) as Sensitive.`);
  } else if (sensitiveTextFlag) {
    reasons.push("Safety keyword scanner detected sensitive/confidential terms in complaint text.");
  }
  if (identity_hidden) {
    reasons.push(`Identity-Hiding enforced: citizen identity masked as ${maskedId}.`);
  }
  const meetsConfidence = confidence >= CONFIDENCE_THRESHOLD;
  if (!meetsConfidence) {
    reasons.push(
      `AI confidence ${(confidence * 100).toFixed(0)}% is below auto-action threshold ${(CONFIDENCE_THRESHOLD * 100).toFixed(0)}%.`
    );
  }
  if (is_sensitive) {
    reasons.push("Mandatory safeguard: sensitive grievances are strictly blocked from auto-closure and routed to Human Review.");
    return {
      allowed_auto_action: false,
      action: "human_review_hold",
      is_sensitive: true,
      identity_hidden,
      masked_citizen_id: maskedId,
      confidence_threshold: CONFIDENCE_THRESHOLD,
      confidence_actual: confidence,
      reasons,
      policy_source: "grievance_category_master.csv"
    };
  }
  if (!meetsConfidence) {
    return {
      allowed_auto_action: false,
      action: "human_review_hold",
      is_sensitive: false,
      identity_hidden,
      masked_citizen_id: maskedId,
      confidence_threshold: CONFIDENCE_THRESHOLD,
      confidence_actual: confidence,
      reasons,
      policy_source: "grievance_category_master.csv"
    };
  }
  if (category.auto_resolve_allowed) {
    reasons.push(
      `Routine category ${category.category_id} allows automated work-order dispatch at confidence ${(confidence * 100).toFixed(0)}%.`
    );
    return {
      allowed_auto_action: true,
      action: "auto_resolve",
      is_sensitive: false,
      identity_hidden,
      masked_citizen_id: maskedId,
      confidence_threshold: CONFIDENCE_THRESHOLD,
      confidence_actual: confidence,
      reasons,
      policy_source: "grievance_category_master.csv"
    };
  }
  reasons.push(`Category ${category.category_id} requires field-team verification before closure; routed directly to assigned officer.`);
  return {
    allowed_auto_action: false,
    action: "standard_route",
    is_sensitive: false,
    identity_hidden,
    masked_citizen_id: maskedId,
    confidence_threshold: CONFIDENCE_THRESHOLD,
    confidence_actual: confidence,
    reasons,
    policy_source: "grievance_category_master.csv"
  };
}
function detectDuplicateGroup(params) {
  const {
    text,
    categoryId,
    taluka,
    createdAtIso,
    existingTickets,
    existingGroups,
    embedding,
    windowHours = DUPLICATE_WINDOW_HOURS,
    threshold = DUPLICATE_SIMILARITY_THRESHOLD
  } = params;
  const queryVec = computeTermVector(tokenizeCivicText(text));
  const nowMs = Date.parse(createdAtIso);
  let bestTicket;
  let bestScore = 0;
  for (const ticket of existingTickets) {
    if (ticket.status === "resolved" || ticket.status === "auto_resolved") continue;
    if (ticket.taluka.toLowerCase() !== taluka.toLowerCase()) continue;
    const ticketMs = Date.parse(ticket.created_at);
    const hoursDiff = Math.abs(nowMs - ticketMs) / 36e5;
    if (hoursDiff > windowHours) continue;
    const ticketVec = computeTermVector(
      tokenizeCivicText(`${ticket.raw_text} ${ticket.description} ${ticket.locality}`)
    );
    const lexicalScore = cosineSimilarityMap(queryVec, ticketVec);
    const categoryBonus = ticket.category_id === categoryId ? 0.18 : 0;
    let blended = lexicalScore + categoryBonus;
    if (embedding && ticket.embedding && embedding.length > 0 && ticket.embedding.length > 0) {
      const embedSim = cosineSimilarityArray(embedding, ticket.embedding);
      blended = embedSim * 0.6 + lexicalScore * 0.4 + categoryBonus;
    }
    if (blended > bestScore) {
      bestScore = blended;
      bestTicket = ticket;
    }
  }
  const rounded = Number(Math.min(0.99, bestScore).toFixed(3));
  if (bestTicket && rounded >= threshold) {
    const matchedGroup = bestTicket.root_incident_id ? existingGroups.find((g) => g.incident_id === bestTicket.root_incident_id) : void 0;
    return {
      matchedTicket: bestTicket,
      matchedGroup,
      similarity: rounded,
      isDuplicate: true
    };
  }
  return {
    similarity: rounded,
    isDuplicate: false
  };
}
function predictSlaRisk(params) {
  const {
    category,
    taluka,
    elapsedHours,
    history,
    duplicateClusterSize = 1,
    isDisputed = false
  } = params;
  const slaHours = category.sla_days * 24;
  const matching = history.filter(
    (h) => h.category_id === category.category_id && h.taluka.toLowerCase() === taluka.toLowerCase()
  );
  const pool = matching.length >= 4 ? matching : history.filter((h) => h.category_id === category.category_id);
  const durations = pool.map((h) => h.resolution_hours).sort((a, b) => a - b);
  const historical_avg_hours = durations.length > 0 ? Math.round(durations.reduce((s, n) => s + n, 0) / durations.length) : Math.round(slaHours * 0.8);
  const p90Idx = Math.min(durations.length - 1, Math.floor(durations.length * 0.9));
  const historical_p90_hours = durations.length > 0 ? Math.round(durations[p90Idx]) : Math.round(slaHours * 1.25);
  const surgeMultiplier = duplicateClusterSize >= 3 ? 1.35 : duplicateClusterSize === 2 ? 1.15 : 1;
  const disputeAdder = isDisputed ? 12 : 0;
  const predicted_total_hours = Math.round(
    Math.max(elapsedHours + 4, historical_avg_hours * surgeMultiplier + disputeAdder)
  );
  const remaining_hours = Math.round(slaHours - elapsedHours);
  let risk_level = "nominal";
  let alert_message = `Tracking within ${category.sla_days}-day SLA target (hist. avg ${historical_avg_hours}h).`;
  if (elapsedHours >= slaHours * 0.85 || predicted_total_hours > slaHours || duplicateClusterSize >= 3 || isDisputed) {
    risk_level = "breach_likely";
    if (duplicateClusterSize >= 3) {
      alert_message = `Pre-emptive alert: ${duplicateClusterSize} linked tickets in ${taluka} push predicted closure (${predicted_total_hours}h) past ${slaHours}h SLA.`;
    } else if (isDisputed) {
      alert_message = `Reopened dispute escalated; predicted resolution ${predicted_total_hours}h exceeds ${slaHours}h SLA.`;
    } else {
      alert_message = `Pre-emptive breach warning: elapsed ${elapsedHours}h with historical P90 ${historical_p90_hours}h vs ${slaHours}h SLA.`;
    }
  } else if (elapsedHours >= slaHours * 0.55 || historical_p90_hours > slaHours * 1.05 || duplicateClusterSize === 2) {
    risk_level = "at_risk";
    alert_message = `Monitor closely: historical P90 (${historical_p90_hours}h) approaches ${slaHours}h SLA deadline.`;
  }
  return {
    sla_days: category.sla_days,
    sla_hours: slaHours,
    elapsed_hours: Math.round(elapsedHours),
    historical_avg_hours,
    historical_p90_hours,
    remaining_hours,
    predicted_total_hours,
    risk_level,
    alert_message
  };
}
function transitionTicketStatus(params) {
  const { ticket, action, actor, reason } = params;
  if (actor === "AI_SYSTEM" && ticket.is_sensitive && action === "resolve") {
    return {
      ok: false,
      nextStatus: ticket.status,
      error: "Policy Violation: Sensitive grievances can never be auto-closed or auto-rejected by AI.",
      summary: "Blocked automated closure attempt on sensitive ticket."
    };
  }
  switch (action) {
    case "confirm":
      if (ticket.status !== "resolved" && ticket.status !== "auto_resolved") {
        return {
          ok: false,
          nextStatus: ticket.status,
          error: "Only dispatched or resolved tickets can be confirmed by the citizen.",
          summary: "Invalid confirm transition."
        };
      }
      return {
        ok: true,
        nextStatus: "resolved",
        summary: "Citizen confirmed the work is fixed."
      };
    case "dispute":
      if (ticket.status !== "resolved" && ticket.status !== "auto_resolved") {
        return {
          ok: false,
          nextStatus: ticket.status,
          error: "Only dispatched or resolved tickets can be disputed.",
          summary: "Invalid dispute transition."
        };
      }
      if (!reason || reason.trim().length < 5) {
        return {
          ok: false,
          nextStatus: ticket.status,
          error: "Please provide a brief reason (at least 5 characters) for disputing the resolution.",
          summary: "Dispute reason missing."
        };
      }
      return {
        ok: true,
        nextStatus: "disputed",
        summary: `Citizen disputed resolution; ticket automatically reopened for human officer review: ${reason.trim()}`
      };
    case "resolve":
      if (actor === "HUMAN_OFFICER" && (!reason || reason.trim().length < 3)) {
        return {
          ok: false,
          nextStatus: ticket.status,
          error: "Please record a brief officer resolution note before closing.",
          summary: "Missing resolution note."
        };
      }
      return {
        ok: true,
        nextStatus: "resolved",
        summary: `Ticket marked resolved by ${actor}.`
      };
    case "in_progress":
      return {
        ok: true,
        nextStatus: "in_progress",
        summary: "Officer accepted case and started field verification."
      };
    case "escalate":
      return {
        ok: true,
        nextStatus: "escalated",
        summary: `Ticket escalated to senior department tier${reason ? `: ${reason}` : "."}`
      };
    case "reopen":
      return {
        ok: true,
        nextStatus: "human_review_hold",
        summary: "Ticket reopened and returned to human review queue."
      };
  }
}

// server/auth.ts
import crypto from "crypto";
var SESSION_TTL_MS = 12 * 60 * 60 * 1e3;
var sessions = /* @__PURE__ */ new Map();
function sha256Hex(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}
function timingSafeEqualHex(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex"));
  } catch {
    return false;
  }
}
function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}
function verifyPassword(password, storedHash) {
  const parts = storedHash.split(":");
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const stored = Buffer.from(keyHex, "hex");
    if (derived.length !== stored.length) return false;
    return crypto.timingSafeEqual(derived, stored);
  } catch {
    return false;
  }
}
function createOfficerSession(email) {
  const now = Date.now();
  for (const [key, sess] of sessions.entries()) {
    if (sess.expiresAtMs <= now) sessions.delete(key);
  }
  const token = crypto.randomBytes(32).toString("base64url");
  const expiresAtMs = now + SESSION_TTL_MS;
  sessions.set(sha256Hex(token), { email, role: "officer", expiresAtMs });
  return { token, expiresAt: new Date(expiresAtMs).toISOString() };
}
function verifyOfficerSession(authHeader) {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return null;
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  const record = sessions.get(sha256Hex(token));
  if (!record) return null;
  if (record.expiresAtMs <= Date.now()) {
    sessions.delete(sha256Hex(token));
    return null;
  }
  return { email: record.email, role: record.role };
}
function revokeOfficerSession(authHeader) {
  if (!authHeader || !authHeader.startsWith("Bearer ")) return;
  const token = authHeader.slice(7).trim();
  if (!token) return;
  sessions.delete(sha256Hex(token));
}
var CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function generateTrackingCode() {
  const bytes = crypto.randomBytes(8);
  let chars = "";
  for (let i = 0; i < 8; i++) {
    chars += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  }
  return `JS-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
}
function normalizeTrackingCode(code) {
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
}
function hashTrackingCode(code) {
  return sha256Hex(normalizeTrackingCode(code));
}
function verifyTrackingCode(providedCode, storedHash) {
  if (!providedCode || !storedHash) return false;
  const computed = hashTrackingCode(providedCode);
  return timingSafeEqualHex(computed, storedHash);
}

// server/gemini.ts
import { GoogleGenAI } from "@google/genai";

// src/core/csvSeed.ts
var TALUKAS = [
  "Nanded",
  "Ardhapur",
  "Mudkhed",
  "Bhokar",
  "Umri",
  "Dharmabad",
  "Biloli",
  "Naigaon",
  "Mukhed",
  "Degloor",
  "Kandhar",
  "Loha",
  "Hadgaon",
  "Himayatnagar",
  "Kinwat",
  "Mahur"
];
var SEED_DEPARTMENTS = [
  {
    department_id: "DEPT-01",
    department_name: "Municipal Lighting & Electrical",
    head_officer: "Shri Rajesh Deshmukh",
    talukas_covered: ["Nanded", "Ardhapur", "Mudkhed", "Loha"],
    contact_email: "lighting@nanded-civic.example",
    whatsapp_number: "+91-2462-210101",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-01/lighting",
    escalation_tier: "Executive Engineer (Electrical)"
  },
  {
    department_id: "DEPT-02",
    department_name: "Water Supply & Pipeline Board",
    head_officer: "Smt. Sunita Kulkarni",
    talukas_covered: ["Nanded", "Biloli", "Naigaon", "Degloor"],
    contact_email: "water@nanded-civic.example",
    whatsapp_number: "+91-2462-210102",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-02/water",
    escalation_tier: "Superintending Engineer (Water Works)"
  },
  {
    department_id: "DEPT-03",
    department_name: "Solid Waste & Sanitation",
    head_officer: "Shri Manoj Jadhav",
    talukas_covered: ["Nanded", "Mukhed", "Kandhar", "Dharmabad"],
    contact_email: "sanitation@nanded-civic.example",
    whatsapp_number: "+91-2462-210103",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-03/sanitation",
    escalation_tier: "Health & Sanitation Officer"
  },
  {
    department_id: "DEPT-04",
    department_name: "Public Works & Roads",
    head_officer: "Shri Vinayak Patil",
    talukas_covered: ["Bhokar", "Umri", "Hadgaon", "Himayatnagar"],
    contact_email: "pwd@nanded-civic.example",
    whatsapp_number: "+91-2462-210104",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-04/roads",
    escalation_tier: "Chief Engineer (PWD)"
  },
  {
    department_id: "DEPT-05",
    department_name: "Drainage & Stormwater Systems",
    head_officer: "Smt. Rekha Pawar",
    talukas_covered: ["Nanded", "Ardhapur", "Loha", "Kandhar"],
    contact_email: "drainage@nanded-civic.example",
    whatsapp_number: "+91-2462-210105",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-05/drainage",
    escalation_tier: "Deputy Engineer (Drainage)"
  },
  {
    department_id: "DEPT-06",
    department_name: "District Public Health",
    head_officer: "Dr. Ashok More",
    talukas_covered: ["Kinwat", "Mahur", "Hadgaon", "Nanded"],
    contact_email: "health@nanded-civic.example",
    whatsapp_number: "+91-2462-210106",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-06/health",
    escalation_tier: "District Health Officer"
  },
  {
    department_id: "DEPT-07",
    department_name: "Women & Child Safety Cell",
    head_officer: "Smt. Priya Joshi",
    talukas_covered: [...TALUKAS],
    contact_email: "wcd-safety@nanded-civic.example",
    whatsapp_number: "+91-2462-210107",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-07/wcd-safety",
    escalation_tier: "District Protection Officer (Confidential)"
  },
  {
    department_id: "DEPT-08",
    department_name: "Vigilance & Anti-Corruption Bureau",
    head_officer: "Shri Sandeep Gokhale",
    talukas_covered: [...TALUKAS],
    contact_email: "vigilance@nanded-civic.example",
    whatsapp_number: "+91-2462-210108",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-08/vigilance",
    escalation_tier: "Additional District Collector (Confidential)"
  },
  {
    department_id: "DEPT-09",
    department_name: "Electricity Distribution (Rural & Urban)",
    head_officer: "Shri Nitin Shinde",
    talukas_covered: ["Degloor", "Mukhed", "Biloli", "Dharmabad"],
    contact_email: "power@nanded-civic.example",
    whatsapp_number: "+91-2462-210109",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-09/power",
    escalation_tier: "Circle Superintendent (Power)"
  },
  {
    department_id: "DEPT-10",
    department_name: "Primary Education & Schools",
    head_officer: "Smt. Vandana Chavan",
    talukas_covered: ["Kinwat", "Mahur", "Himayatnagar", "Bhokar"],
    contact_email: "education@nanded-civic.example",
    whatsapp_number: "+91-2462-210110",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-10/education",
    escalation_tier: "District Education Officer"
  },
  {
    department_id: "DEPT-11",
    department_name: "Revenue & Land Records",
    head_officer: "Shri Hemant Sawant",
    talukas_covered: ["Nanded", "Mudkhed", "Umri", "Naigaon"],
    contact_email: "revenue@nanded-civic.example",
    whatsapp_number: "+91-2462-210111",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-11/revenue",
    escalation_tier: "Sub-Divisional Officer (Revenue)"
  },
  {
    department_id: "DEPT-12",
    department_name: "Agriculture & Irrigation",
    head_officer: "Shri Ganesh Rathod",
    talukas_covered: ["Hadgaon", "Ardhapur", "Bhokar", "Biloli"],
    contact_email: "agri@nanded-civic.example",
    whatsapp_number: "+91-2462-210112",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-12/agri",
    escalation_tier: "District Agriculture Officer"
  },
  {
    department_id: "DEPT-13",
    department_name: "Food & Civil Supplies (PDS)",
    head_officer: "Smt. Meera Gaikwad",
    talukas_covered: ["Kandhar", "Loha", "Mukhed", "Degloor"],
    contact_email: "pds@nanded-civic.example",
    whatsapp_number: "+91-2462-210113",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-13/pds",
    escalation_tier: "District Supply Officer"
  },
  {
    department_id: "DEPT-14",
    department_name: "Public Transport & Traffic",
    head_officer: "Shri Kiran Kale",
    talukas_covered: ["Nanded", "Ardhapur", "Loha", "Dharmabad"],
    contact_email: "transport@nanded-civic.example",
    whatsapp_number: "+91-2462-210114",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-14/transport",
    escalation_tier: "Regional Transport Officer"
  },
  {
    department_id: "DEPT-15",
    department_name: "Social Welfare & Pension Cell",
    head_officer: "Smt. Kavita Bhalerao",
    talukas_covered: ["Kinwat", "Mahur", "Himayatnagar", "Umri"],
    contact_email: "welfare@nanded-civic.example",
    whatsapp_number: "+91-2462-210115",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-15/welfare",
    escalation_tier: "Social Welfare Officer"
  },
  {
    department_id: "DEPT-16",
    department_name: "Municipal Property Tax & Permits",
    head_officer: "Shri Amitabh Rao",
    talukas_covered: ["Nanded", "Mudkhed", "Naigaon", "Kandhar"],
    contact_email: "tax@nanded-civic.example",
    whatsapp_number: "+91-2462-210116",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-16/tax",
    escalation_tier: "Assessor & Collector"
  },
  {
    department_id: "DEPT-17",
    department_name: "Animal Husbandry & Stray Control",
    head_officer: "Dr. Rohit Bansode",
    talukas_covered: ["Bhokar", "Biloli", "Mukhed", "Hadgaon"],
    contact_email: "animal@nanded-civic.example",
    whatsapp_number: "+91-2462-210117",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-17/animal",
    escalation_tier: "District Veterinary Officer"
  },
  {
    department_id: "DEPT-18",
    department_name: "Forest & Environment Protection",
    head_officer: "Smt. Anjali Thorat",
    talukas_covered: ["Kinwat", "Mahur", "Himayatnagar", "Bhokar"],
    contact_email: "environment@nanded-civic.example",
    whatsapp_number: "+91-2462-210118",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-18/environment",
    escalation_tier: "Divisional Forest Officer"
  },
  {
    department_id: "DEPT-19",
    department_name: "Citizen Certificate & e-Seva Kendra",
    head_officer: "Shri Deepak Sonawane",
    talukas_covered: [...TALUKAS],
    contact_email: "eseva@nanded-civic.example",
    whatsapp_number: "+91-2462-210119",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-19/eseva",
    escalation_tier: "District e-Governance Manager"
  },
  {
    department_id: "DEPT-20",
    department_name: "Law, Order & Emergency Grievance Cell",
    head_officer: "Shri Vikram Salunkhe",
    talukas_covered: [...TALUKAS],
    contact_email: "emergency@nanded-civic.example",
    whatsapp_number: "+91-2462-210120",
    webhook_endpoint: "https://api.mock-civic.local/webhooks/dept-20/emergency",
    escalation_tier: "Resident Deputy Collector (Confidential)"
  }
];
var SEED_CATEGORIES = [
  {
    category_id: "CAT-01",
    category_name: "Street Lighting",
    subcategory: "Non-Functional Streetlight",
    department_id: "DEPT-01",
    default_assignee: "Ward Electrical Technician",
    sla_days: 3,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: true,
    description: "Broken, flickering, or unlit LED streetlights along public roads or lanes."
  },
  {
    category_id: "CAT-02",
    category_name: "Street Lighting",
    subcategory: "Exposed Electrical Wire",
    department_id: "DEPT-01",
    default_assignee: "Emergency Line Inspector",
    sla_days: 1,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: false,
    description: "Live hanging cables or open junction boxes creating electrocution hazard."
  },
  {
    category_id: "CAT-03",
    category_name: "Water Supply",
    subcategory: "Pipeline Leakage",
    department_id: "DEPT-02",
    default_assignee: "Junior Engineer (Water)",
    sla_days: 2,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: false,
    description: "Burst main pipeline, valve leakage, or water wastage on public street."
  },
  {
    category_id: "CAT-04",
    category_name: "Water Supply",
    subcategory: "No Water / Low Pressure",
    department_id: "DEPT-02",
    default_assignee: "Area Valve Operator",
    sla_days: 2,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: true,
    description: "Delayed water supply schedule, dry taps, or insufficient pressure."
  },
  {
    category_id: "CAT-05",
    category_name: "Water Supply",
    subcategory: "Contaminated Drinking Water",
    department_id: "DEPT-02",
    default_assignee: "Water Quality Chemist",
    sla_days: 1,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: false,
    description: "Muddy, foul-smelling, or sewage-mixed tap water supply."
  },
  {
    category_id: "CAT-06",
    category_name: "Sanitation",
    subcategory: "Missed Garbage Collection",
    department_id: "DEPT-03",
    default_assignee: "Sanitary Supervisor",
    sla_days: 2,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: true,
    description: "Overflowing community bin or missed door-to-door collection van."
  },
  {
    category_id: "CAT-07",
    category_name: "Sanitation",
    subcategory: "Illegal Dumping / Debris",
    department_id: "DEPT-03",
    default_assignee: "Ward Sanitation Inspector",
    sla_days: 4,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: false,
    description: "Construction rubble or bulk waste dumped on public land."
  },
  {
    category_id: "CAT-08",
    category_name: "Roads & Infrastructure",
    subcategory: "Potholes / Damaged Road",
    department_id: "DEPT-04",
    default_assignee: "Assistant Engineer (Roads)",
    sla_days: 7,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: false,
    description: "Large potholes, broken asphalt, or waterlogged cratered road stretch."
  },
  {
    category_id: "CAT-09",
    category_name: "Roads & Infrastructure",
    subcategory: "Footpath Encroachment",
    department_id: "DEPT-04",
    default_assignee: "Anti-Encroachment Officer",
    sla_days: 5,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: false,
    description: "Obstruction blocking pedestrian walkways or market access."
  },
  {
    category_id: "CAT-10",
    category_name: "Drainage & Sewage",
    subcategory: "Blocked Storm Drain",
    department_id: "DEPT-05",
    default_assignee: "Drainage Desilting Crew Lead",
    sla_days: 3,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: false,
    description: "Clogged roadside gutter or overflowing manhole causing water stagnation."
  },
  {
    category_id: "CAT-11",
    category_name: "Drainage & Sewage",
    subcategory: "Missing Manhole Cover",
    department_id: "DEPT-05",
    default_assignee: "Emergency Civil Crew",
    sla_days: 1,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: false,
    description: "Open or broken chamber slab posing severe fall risk."
  },
  {
    category_id: "CAT-12",
    category_name: "Public Health",
    subcategory: "Medicine Shortage at PHC",
    department_id: "DEPT-06",
    default_assignee: "PHC Medical Officer",
    sla_days: 2,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: false,
    description: "Essential generic medicines or vaccines unavailable at local clinic."
  },
  {
    category_id: "CAT-13",
    category_name: "Public Health",
    subcategory: "Mosquito Fogging Request",
    department_id: "DEPT-06",
    default_assignee: "Vector Control Officer",
    sla_days: 3,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: true,
    description: "Request for fogging or anti-larval spraying due to mosquito breeding."
  },
  {
    category_id: "CAT-14",
    category_name: "Women & Child Safety",
    subcategory: "Harassment / Unsafe Zone",
    department_id: "DEPT-07",
    default_assignee: "Protection Officer (Human Review)",
    sla_days: 1,
    is_sensitive: true,
    identity_hidden: true,
    auto_resolve_allowed: false,
    description: "Reports of harassment, stalking, or acute safety threat to women or minors."
  },
  {
    category_id: "CAT-15",
    category_name: "Women & Child Safety",
    subcategory: "Domestic Violence / Child Labor",
    department_id: "DEPT-07",
    default_assignee: "Childline & WCD Officer",
    sla_days: 1,
    is_sensitive: true,
    identity_hidden: true,
    auto_resolve_allowed: false,
    description: "Confidential complaint involving abuse, neglect, or illegal child labor."
  },
  {
    category_id: "CAT-16",
    category_name: "Vigilance & Corruption",
    subcategory: "Bribery / Extortion Allegation",
    department_id: "DEPT-08",
    default_assignee: "Vigilance Inquiry Officer",
    sla_days: 3,
    is_sensitive: true,
    identity_hidden: true,
    auto_resolve_allowed: false,
    description: "Alleged bribe demand, unauthorized fee, or misuse of official position."
  },
  {
    category_id: "CAT-17",
    category_name: "Vigilance & Corruption",
    subcategory: "Tender / Fund Misappropriation",
    department_id: "DEPT-08",
    default_assignee: "Senior Audit Officer",
    sla_days: 7,
    is_sensitive: true,
    identity_hidden: true,
    auto_resolve_allowed: false,
    description: "Suspected fraud, ghost beneficiary billing, or substandard contractor work."
  },
  {
    category_id: "CAT-18",
    category_name: "Electricity Supply",
    subcategory: "Transformer Failure / Outage",
    department_id: "DEPT-09",
    default_assignee: "Substation Junior Engineer",
    sla_days: 2,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: false,
    description: "Unscheduled feeder outage or damaged distribution transformer."
  },
  {
    category_id: "CAT-19",
    category_name: "Electricity Supply",
    subcategory: "Billing Discrepancy",
    department_id: "DEPT-09",
    default_assignee: "Revenue Billing Clerk",
    sla_days: 5,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: true,
    description: "Inflated meter reading, duplicate billing, or incorrect tariff slab."
  },
  {
    category_id: "CAT-20",
    category_name: "Education",
    subcategory: "Teacher Absence / Mid-Day Meal",
    department_id: "DEPT-10",
    default_assignee: "Block Education Officer",
    sla_days: 4,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: false,
    description: "Irregular teacher attendance or poor mid-day meal quality in school."
  },
  {
    category_id: "CAT-21",
    category_name: "Revenue & Land",
    subcategory: "7/12 Extract / Mutation Delay",
    department_id: "DEPT-11",
    default_assignee: "Talathi / Circle Officer",
    sla_days: 10,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: false,
    description: "Delayed land mutation record update or clerical correction in 7/12."
  },
  {
    category_id: "CAT-22",
    category_name: "Agriculture",
    subcategory: "Crop Insurance / Canal Water",
    department_id: "DEPT-12",
    default_assignee: "Taluka Agriculture Officer",
    sla_days: 7,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: false,
    description: "Pending PMFBY crop loss survey or irregular irrigation canal release."
  },
  {
    category_id: "CAT-23",
    category_name: "Food & Civil Supplies",
    subcategory: "Ration Shop Shortage / Overcharging",
    department_id: "DEPT-13",
    default_assignee: "Supply Inspector",
    sla_days: 3,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: false,
    description: "Denied ration quota, faulty e-PoS weighing, or overpricing at FPS."
  },
  {
    category_id: "CAT-24",
    category_name: "Transport & Traffic",
    subcategory: "Broken Traffic Signal / Bus Stop",
    department_id: "DEPT-14",
    default_assignee: "Traffic Signal Engineer",
    sla_days: 3,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: true,
    description: "Non-working junction signal or damaged public transit shelter."
  },
  {
    category_id: "CAT-25",
    category_name: "Social Welfare",
    subcategory: "Pension Disbursement Delay",
    department_id: "DEPT-15",
    default_assignee: "Welfare Scheme Officer",
    sla_days: 7,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: false,
    description: "Delayed senior citizen, widow, or disability monthly pension credit."
  },
  {
    category_id: "CAT-26",
    category_name: "Property Tax",
    subcategory: "Assessment Receipt Correction",
    department_id: "DEPT-16",
    default_assignee: "Tax Assessment Clerk",
    sla_days: 5,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: true,
    description: "Online payment not reflected on tax receipt or name typo fix."
  },
  {
    category_id: "CAT-27",
    category_name: "Animal Control",
    subcategory: "Stray Cattle / Dog Menace",
    department_id: "DEPT-17",
    default_assignee: "Animal Rescue Squad Lead",
    sla_days: 3,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: false,
    description: "Aggressive stray dogs or cattle obstructing highways and residential lanes."
  },
  {
    category_id: "CAT-28",
    category_name: "Environment",
    subcategory: "Illegal Tree Cutting / Burning",
    department_id: "DEPT-18",
    default_assignee: "Range Forest Officer",
    sla_days: 4,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: false,
    description: "Unauthorized tree felling or open waste burning causing heavy smoke."
  },
  {
    category_id: "CAT-29",
    category_name: "Citizen Certificates",
    subcategory: "Caste / Income Certificate Delay",
    department_id: "DEPT-19",
    default_assignee: "e-Seva Kendra Coordinator",
    sla_days: 5,
    is_sensitive: false,
    identity_hidden: false,
    auto_resolve_allowed: true,
    description: "Status delay or document re-upload query on citizen certificate portal."
  },
  {
    category_id: "CAT-30",
    category_name: "Discrimination & Rights",
    subcategory: "Caste / Community Harassment",
    department_id: "DEPT-20",
    default_assignee: "Senior Grievance Magistrate",
    sla_days: 1,
    is_sensitive: true,
    identity_hidden: true,
    auto_resolve_allowed: false,
    description: "Sensitive report of discrimination, intimidation, or threat to safety."
  }
];
function createRng(seed) {
  let state = seed >>> 0;
  return () => {
    state += 1831565813;
    let t = Math.imul(state ^ state >>> 15, 1 | state);
    t ^= t + Math.imul(t ^ t >>> 7, 61 | t);
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}
var COMPLAINT_TEMPLATES = {
  "CAT-01": {
    en: [
      "Two LED streetlights near {loc} have been off for 4 nights making the lane completely dark.",
      "Streetlight pole #{num} opposite the bus stand in {loc} keeps flickering and went dead yesterday."
    ],
    hi: [
      "{loc} \u092E\u0947\u0902 \u092E\u0941\u0916\u094D\u092F \u0938\u0921\u093C\u0915 \u0915\u0940 \u0938\u094D\u091F\u094D\u0930\u0940\u091F \u0932\u093E\u0907\u091F \u092A\u093F\u091B\u0932\u0947 \u0924\u0940\u0928 \u0926\u093F\u0928\u094B\u0902 \u0938\u0947 \u092C\u0902\u0926 \u0939\u0948, \u0930\u093E\u0924 \u092E\u0947\u0902 \u091A\u0932\u0928\u093E \u092E\u0941\u0936\u094D\u0915\u093F\u0932 \u0939\u0948\u0964",
      "{loc} \u092C\u093E\u091C\u093E\u0930 \u0930\u094B\u0921 \u092A\u0930 \u092A\u094B\u0932 \u0928\u0902\u092C\u0930 {num} \u0915\u093E \u092C\u0932\u094D\u092C \u0916\u0930\u093E\u092C \u0939\u094B \u0917\u092F\u093E \u0939\u0948\u0964"
    ],
    mr: [
      "{loc} \u092F\u0947\u0925\u0940\u0932 \u092E\u0941\u0916\u094D\u092F \u0930\u0938\u094D\u0924\u094D\u092F\u093E\u0935\u0930\u0940\u0932 \u0938\u094D\u091F\u094D\u0930\u0940\u091F \u0932\u093E\u0908\u091F \u096A \u0926\u093F\u0935\u0938\u093E\u0902\u092A\u093E\u0938\u0942\u0928 \u092C\u0902\u0926 \u0906\u0939\u0947, \u0930\u093E\u0924\u094D\u0930\u0940 \u0905\u0902\u0927\u093E\u0930 \u0939\u094B\u0924\u094B.",
      "{loc} \u092C\u0938 \u0938\u094D\u091F\u0901\u0921\u091C\u0935\u0933\u0940\u0932 \u0916\u093E\u0902\u092C \u0915\u094D\u0930\u092E\u093E\u0902\u0915 {num} \u091A\u093E \u0926\u093F\u0935\u093E \u092C\u0902\u0926 \u092A\u0921\u0932\u093E \u0906\u0939\u0947."
    ],
    resolution: [
      "LED luminaire and photocell relay replaced by ward electrical crew; lighting restored.",
      "Fuse repaired at feeder box and timer schedule calibrated; verified lit at night."
    ]
  },
  "CAT-03": {
    en: [
      "Major drinking water pipeline burst near {loc} leaking heavily onto the road since morning.",
      "Underground water line joint broken outside lane {num} in {loc}; continuous water wastage."
    ],
    hi: [
      "{loc} \u092E\u0947\u0902 \u092E\u0941\u0916\u094D\u092F \u092A\u093E\u0928\u0940 \u0915\u0940 \u092A\u093E\u0907\u092A\u0932\u093E\u0907\u0928 \u092B\u091F \u0917\u0908 \u0939\u0948 \u0914\u0930 \u0938\u0921\u093C\u0915 \u092A\u0930 \u092D\u093E\u0930\u0940 \u092A\u093E\u0928\u0940 \u092C\u0939 \u0930\u0939\u093E \u0939\u0948\u0964",
      "{loc} \u0917\u0932\u0940 \u0928\u0902\u092C\u0930 {num} \u0915\u0947 \u092A\u093E\u0938 \u092A\u093E\u0907\u092A \u0932\u0940\u0915\u0947\u091C \u0938\u0947 \u0938\u0941\u092C\u0939 \u0938\u0947 \u092A\u093E\u0928\u0940 \u092C\u0930\u094D\u092C\u093E\u0926 \u0939\u094B \u0930\u0939\u093E \u0939\u0948\u0964"
    ],
    mr: [
      "{loc} \u092F\u0947\u0925\u0947 \u092A\u093F\u0923\u094D\u092F\u093E\u091A\u094D\u092F\u093E \u092A\u093E\u0923\u094D\u092F\u093E\u091A\u0940 \u092E\u0941\u0916\u094D\u092F \u092A\u093E\u0908\u092A\u0932\u093E\u0908\u0928 \u092B\u0941\u091F\u0932\u0940 \u0905\u0938\u0942\u0928 \u0930\u0938\u094D\u0924\u094D\u092F\u093E\u0935\u0930 \u092E\u094B\u0920\u094D\u092F\u093E \u092A\u094D\u0930\u092E\u093E\u0923\u093E\u0924 \u092A\u093E\u0923\u0940 \u0935\u093E\u0939\u0924 \u0906\u0939\u0947.",
      "{loc} \u092E\u0927\u0940\u0932 \u0917\u0932\u094D\u0932\u0940 \u0915\u094D\u0930\u092E\u093E\u0902\u0915 {num} \u091C\u0935\u0933 \u092A\u093E\u0908\u092A \u0932\u093E\u0908\u0928 \u0932\u0940\u0915 \u091D\u093E\u0932\u094D\u092F\u093E\u092E\u0941\u0933\u0947 \u092A\u093E\u0923\u0940 \u0935\u093E\u092F\u093E \u091C\u093E\u0924 \u0906\u0939\u0947."
    ],
    resolution: [
      "Supply valve isolated, ruptured 150mm CI pipe section replaced with collar clamp, pressure tested.",
      "Repair squad sealed leaking flange joint and sanitized surrounding line."
    ]
  },
  "CAT-04": {
    en: [
      "No municipal water supply received in {loc} for the past 48 hours despite scheduled morning timing.",
      "Very low tap pressure in {loc} Ward {num}; overhead tanks remain empty."
    ],
    hi: [
      "{loc} \u092E\u0947\u0902 \u092A\u093F\u091B\u0932\u0947 \u0926\u094B \u0926\u093F\u0928\u094B\u0902 \u0938\u0947 \u0928\u0932 \u092E\u0947\u0902 \u092A\u093E\u0928\u0940 \u0928\u0939\u0940\u0902 \u0906 \u0930\u0939\u093E \u0939\u0948, \u0932\u094B\u0917 \u092A\u0930\u0947\u0936\u093E\u0928 \u0939\u0948\u0902\u0964",
      "{loc} \u0935\u093E\u0930\u094D\u0921 {num} \u092E\u0947\u0902 \u092A\u093E\u0928\u0940 \u0915\u093E \u092A\u094D\u0930\u0947\u0936\u0930 \u092C\u0939\u0941\u0924 \u0915\u092E \u0939\u0948\u0964"
    ],
    mr: [
      "{loc} \u092E\u0927\u094D\u092F\u0947 \u092E\u093E\u0917\u0940\u0932 \u0926\u094B\u0928 \u0926\u093F\u0935\u0938\u093E\u0902\u092A\u093E\u0938\u0942\u0928 \u0928\u0933\u093E\u0932\u093E \u092A\u093E\u0923\u0940 \u0906\u0932\u0947\u0932\u0947 \u0928\u093E\u0939\u0940, \u0915\u0943\u092A\u092F\u093E \u0924\u094D\u0935\u0930\u093F\u0924 \u092A\u0941\u0930\u0935\u0920\u093E \u0938\u0941\u0930\u0942 \u0915\u0930\u093E\u0935\u093E.",
      "{loc} \u092A\u094D\u0930\u092D\u093E\u0917 {num} \u092E\u0927\u094D\u092F\u0947 \u092A\u093E\u0923\u094D\u092F\u093E\u091A\u093E \u0926\u093E\u092C \u0905\u0924\u094D\u092F\u0902\u0924 \u0915\u092E\u0940 \u0906\u0939\u0947."
    ],
    resolution: [
      "Air-lock cleared from distribution line and pump runtime extended by 90 minutes.",
      "Valve timing adjusted to balance tail-end pressure; confirmed normal supply."
    ]
  },
  "CAT-06": {
    en: [
      "Garbage collection truck has not visited {loc} for 3 days; waste piling up near corner.",
      "Community dustbin overflowing outside market gate in {loc} creating foul smell."
    ],
    hi: [
      "{loc} \u092E\u0947\u0902 \u0915\u091A\u0930\u093E \u0917\u093E\u0921\u093C\u0940 \u0924\u0940\u0928 \u0926\u093F\u0928 \u0938\u0947 \u0928\u0939\u0940\u0902 \u0906\u0908 \u0939\u0948, \u0917\u0932\u0940 \u092E\u0947\u0902 \u092C\u0926\u092C\u0942 \u092B\u0948\u0932 \u0930\u0939\u0940 \u0939\u0948\u0964",
      "{loc} \u091A\u094C\u0915 \u092A\u0930 \u0915\u0942\u0921\u093C\u0947\u0926\u093E\u0928 \u092D\u0930 \u0917\u092F\u093E \u0939\u0948 \u0914\u0930 \u0915\u091A\u0930\u093E \u092C\u093E\u0939\u0930 \u092B\u0948\u0932 \u0917\u092F\u093E \u0939\u0948\u0964"
    ],
    mr: [
      "{loc} \u092F\u0947\u0925\u0947 \u0924\u0940\u0928 \u0926\u093F\u0935\u0938\u093E\u0902\u092A\u093E\u0938\u0942\u0928 \u0915\u091A\u0930\u093E \u0917\u093E\u0921\u0940 \u0906\u0932\u0947\u0932\u0940 \u0928\u093E\u0939\u0940, \u092A\u0930\u093F\u0938\u0930\u093E\u0924 \u0926\u0941\u0930\u094D\u0917\u0902\u0927\u0940 \u092A\u0938\u0930\u0932\u0940 \u0906\u0939\u0947.",
      "{loc} \u091A\u094C\u0915\u093E\u0924\u0940\u0932 \u0915\u091A\u0930\u093E\u0915\u0941\u0902\u0921\u0940 \u0913\u0935\u094D\u0939\u0930\u092B\u094D\u0932\u094B \u091D\u093E\u0932\u0940 \u0905\u0938\u0942\u0928 \u0924\u093E\u0924\u0921\u0940\u0928\u0947 \u0938\u092B\u093E\u0908 \u0915\u0930\u093E\u0935\u0940."
    ],
    resolution: [
      "Extra tipper dispatched, accumulated waste cleared, bleaching powder dusted around bin.",
      "Missed route supervisor notified and daily GPS collection schedule verified."
    ]
  },
  "CAT-08": {
    en: [
      "Deep potholes on the main approach road at {loc} causing two-wheeler skids every day.",
      "Asphalt completely washed away near bridge turn in {loc}; urgent patching needed."
    ],
    hi: [
      "{loc} \u0915\u0940 \u092E\u0941\u0916\u094D\u092F \u0938\u0921\u093C\u0915 \u092A\u0930 \u092C\u0921\u093C\u0947 \u0917\u0921\u094D\u0922\u0947 \u0939\u094B \u0917\u090F \u0939\u0948\u0902, \u0935\u093E\u0939\u0928 \u091A\u093E\u0932\u0915\u094B\u0902 \u0915\u094B \u0926\u0941\u0930\u094D\u0918\u091F\u0928\u093E \u0915\u093E \u0916\u0924\u0930\u093E \u0939\u0948\u0964",
      "{loc} \u092A\u0941\u0932 \u0915\u0947 \u092A\u093E\u0938 \u0938\u0921\u093C\u0915 \u091F\u0942\u091F \u0917\u0908 \u0939\u0948, \u0924\u0941\u0930\u0902\u0924 \u092E\u0930\u092E\u094D\u092E\u0924 \u0915\u0930\u093E\u0908 \u091C\u093E\u090F\u0964"
    ],
    mr: [
      "{loc} \u092F\u0947\u0925\u0940\u0932 \u092E\u0941\u0916\u094D\u092F \u0930\u0938\u094D\u0924\u094D\u092F\u093E\u0935\u0930 \u092E\u094B\u0920\u092E\u094B\u0920\u0947 \u0916\u0921\u094D\u0921\u0947 \u092A\u0921\u0932\u0947 \u0906\u0939\u0947\u0924, \u0905\u092A\u0918\u093E\u0924\u093E\u091A\u0940 \u0936\u0915\u094D\u092F\u0924\u093E \u0906\u0939\u0947.",
      "{loc} \u092A\u0941\u0932\u093E\u091C\u0935\u0933\u0940\u0932 \u0930\u0938\u094D\u0924\u093E \u092A\u0942\u0930\u094D\u0923\u092A\u0923\u0947 \u0916\u0930\u093E\u092C \u091D\u093E\u0932\u093E \u0905\u0938\u0942\u0928 \u0924\u093E\u0924\u0921\u0940\u0928\u0947 \u0921\u093E\u0902\u092C\u0930\u0940\u0915\u0930\u0923 \u0915\u0930\u093E\u0935\u0947."
    ],
    resolution: [
      "Cold-mix patch work executed over 45 sq m stretch; road leveling completed.",
      "Work order issued under monsoon repair head; gravel base and bituminous coat laid."
    ]
  },
  "CAT-10": {
    en: [
      "Stormwater drain choked near {loc}; dirty sewage water backing up onto the footpath.",
      "Manhole overflowing outside school lane in {loc} since heavy rain last night."
    ],
    hi: [
      "{loc} \u092E\u0947\u0902 \u0928\u093E\u0932\u0940 \u091C\u093E\u092E \u0939\u094B \u0917\u0908 \u0939\u0948 \u0914\u0930 \u0917\u0902\u0926\u093E \u092A\u093E\u0928\u0940 \u0938\u0921\u093C\u0915 \u092A\u0930 \u092D\u0930 \u0930\u0939\u093E \u0939\u0948\u0964",
      "{loc} \u0938\u094D\u0915\u0942\u0932 \u0915\u0947 \u092A\u093E\u0938 \u092E\u0947\u0928\u0939\u094B\u0932 \u0913\u0935\u0930\u092B\u094D\u0932\u094B \u0939\u094B \u0930\u0939\u093E \u0939\u0948\u0964"
    ],
    mr: [
      "{loc} \u092F\u0947\u0925\u0940\u0932 \u0928\u093E\u0932\u0940 \u0924\u0941\u0902\u092C\u0932\u094D\u092F\u093E\u092E\u0941\u0933\u0947 \u0938\u093E\u0902\u0921\u092A\u093E\u0923\u0940 \u0930\u0938\u094D\u0924\u094D\u092F\u093E\u0935\u0930 \u092F\u0947\u0924 \u0906\u0939\u0947.",
      "{loc} \u0936\u093E\u0933\u0947\u091C\u0935\u0933\u0940\u0932 \u091A\u0947\u0902\u092C\u0930 \u0913\u0935\u094D\u0939\u0930\u092B\u094D\u0932\u094B \u0939\u094B\u0924 \u0905\u0938\u0942\u0928 \u0924\u094D\u0935\u0930\u093F\u0924 \u0938\u094D\u0935\u091A\u094D\u091B\u0924\u093E \u0915\u0930\u093E\u0935\u0940."
    ],
    resolution: [
      "Suction jetting machine cleared silt blockage and restored free drainage flow.",
      "Chamber desilted by sanitation crew; slab resealed and disinfected."
    ]
  },
  "CAT-14": {
    en: [
      "Confidential safety report: repeated verbal harassment near the bus depot lane in {loc} after 8 pm.",
      "Unsafe poorly lit alley near {loc} college where groups harass commuting women daily."
    ],
    hi: [
      "\u0917\u094B\u092A\u0928\u0940\u092F \u0936\u093F\u0915\u093E\u092F\u0924: {loc} \u092C\u0938 \u0921\u093F\u092A\u094B \u0915\u0947 \u092A\u093E\u0938 \u0936\u093E\u092E \u0915\u094B \u092E\u0939\u093F\u0932\u093E\u0913\u0902 \u0915\u0947 \u0938\u093E\u0925 \u091B\u0947\u0921\u093C\u091B\u093E\u0921\u093C \u0915\u0940 \u0918\u091F\u0928\u093E\u090F\u0902 \u0939\u094B \u0930\u0939\u0940 \u0939\u0948\u0902\u0964",
      "{loc} \u0915\u0949\u0932\u0947\u091C \u0930\u094B\u0921 \u092A\u0930 \u0938\u0941\u0930\u0915\u094D\u0937\u093E \u0915\u0940 \u0915\u092E\u0940 \u0939\u0948, \u0924\u0941\u0930\u0902\u0924 \u0915\u093E\u0930\u094D\u0930\u0935\u093E\u0908 \u0939\u094B\u0964"
    ],
    mr: [
      "\u0917\u094B\u092A\u0928\u0940\u092F \u0924\u0915\u094D\u0930\u093E\u0930: {loc} \u092C\u0938 \u0921\u0947\u092A\u094B \u092A\u0930\u093F\u0938\u0930\u093E\u0924 \u0938\u0902\u0927\u094D\u092F\u093E\u0915\u093E\u0933\u0940 \u092E\u0939\u093F\u0932\u093E\u0902\u0928\u093E \u0924\u094D\u0930\u093E\u0938 \u0926\u093F\u0932\u093E \u091C\u093E\u0924 \u0906\u0939\u0947, \u0915\u0943\u092A\u092F\u093E \u0928\u093E\u0935 \u0917\u0941\u092A\u094D\u0924 \u0920\u0947\u0935\u093E\u0935\u0947.",
      "{loc} \u0915\u0949\u0932\u0947\u091C \u0930\u094B\u0921\u0935\u0930\u0940\u0932 \u0905\u0938\u0941\u0930\u0915\u094D\u0937\u093F\u0924 \u092A\u0930\u093F\u0938\u0930\u093E\u0924 \u0924\u094D\u0935\u0930\u093F\u0924 \u0917\u0938\u094D\u0924 \u0938\u0941\u0930\u0942 \u0915\u0930\u093E\u0935\u0940."
    ],
    resolution: [
      "Referred confidentially to Protection Officer & Police Patrol; evening patrol deployed and complainant identity masked.",
      "Human committee reviewed case, CCTV survey sanctioned, identity kept strictly anonymized."
    ]
  },
  "CAT-16": {
    en: [
      "Confidential vigilance complaint: clerk at local office in {loc} demanded an extra fee to issue a routine document.",
      "Suspected bribery demand during permit verification at {loc}; requesting anonymous inquiry."
    ],
    hi: [
      "\u0917\u094B\u092A\u0928\u0940\u092F \u0936\u093F\u0915\u093E\u092F\u0924: {loc} \u0915\u093E\u0930\u094D\u092F\u093E\u0932\u092F \u092E\u0947\u0902 \u092A\u094D\u0930\u092E\u093E\u0923 \u092A\u0924\u094D\u0930 \u0915\u0947 \u0932\u093F\u090F \u0905\u0924\u093F\u0930\u093F\u0915\u094D\u0924 \u092A\u0948\u0938\u0947 \u0915\u0940 \u092E\u093E\u0902\u0917 \u0915\u0940 \u0917\u0908\u0964",
      "{loc} \u092E\u0947\u0902 \u0932\u093E\u0907\u0938\u0947\u0902\u0938 \u0938\u0924\u094D\u092F\u093E\u092A\u0928 \u0915\u0947 \u0928\u093E\u092E \u092A\u0930 \u0930\u093F\u0936\u094D\u0935\u0924 \u092E\u093E\u0902\u0917\u0928\u0947 \u0915\u0940 \u0936\u093F\u0915\u093E\u092F\u0924, \u092E\u0947\u0930\u0940 \u092A\u0939\u091A\u093E\u0928 \u0917\u0941\u092A\u094D\u0924 \u0930\u0916\u0947\u0902\u0964"
    ],
    mr: [
      "\u0917\u094B\u092A\u0928\u0940\u092F \u0924\u0915\u094D\u0930\u093E\u0930: {loc} \u0915\u093E\u0930\u094D\u092F\u093E\u0932\u092F\u093E\u0924 \u0915\u093E\u0917\u0926\u092A\u0924\u094D\u0930 \u092E\u0902\u091C\u0941\u0930\u0940\u0938\u093E\u0920\u0940 \u092A\u0948\u0936\u093E\u0902\u091A\u0940 \u092E\u093E\u0917\u0923\u0940 \u0915\u0930\u0923\u094D\u092F\u093E\u0924 \u0906\u0932\u0940 \u0906\u0939\u0947, \u0928\u093E\u0935 \u0909\u0918\u0921 \u0915\u0930\u0942 \u0928\u092F\u0947.",
      "{loc} \u092E\u0927\u094D\u092F\u0947 \u092A\u0930\u0935\u093E\u0928\u094D\u092F\u093E\u0938\u093E\u0920\u0940 \u0932\u093E\u091A \u092E\u093E\u0917\u093F\u0924\u0932\u0940 \u091C\u093E\u0924 \u0906\u0939\u0947, \u0935\u0930\u093F\u0937\u094D\u0920 \u0905\u0927\u093F\u0915\u093E\u0931\u094D\u092F\u093E\u0902\u0928\u0940 \u091A\u094C\u0915\u0936\u0940 \u0915\u0930\u093E\u0935\u0940."
    ],
    resolution: [
      "Escalated directly to Vigilance & Additional Collector; sworn confidential inquiry initiated under protected whistleblower protocol.",
      "Human officer audit opened; zero auto-close applied; departmental explanation sought."
    ]
  },
  "CAT-18": {
    en: [
      "Frequent power cuts and low voltage in {loc} damaging household appliances since 2 days.",
      "Distribution transformer sparking near {loc} substation; immediate shutdown inspection needed."
    ],
    hi: [
      "{loc} \u092E\u0947\u0902 \u0926\u094B \u0926\u093F\u0928 \u0938\u0947 \u092C\u093E\u0930-\u092C\u093E\u0930 \u092C\u093F\u091C\u0932\u0940 \u091C\u093E \u0930\u0939\u0940 \u0939\u0948 \u0914\u0930 \u0935\u094B\u0932\u094D\u091F\u0947\u091C \u092C\u0939\u0941\u0924 \u0915\u092E \u0939\u0948\u0964",
      "{loc} \u091F\u094D\u0930\u093E\u0902\u0938\u092B\u093E\u0930\u094D\u092E\u0930 \u0938\u0947 \u091A\u093F\u0902\u0917\u093E\u0930\u0940 \u0928\u093F\u0915\u0932 \u0930\u0939\u0940 \u0939\u0948, \u0924\u0941\u0930\u0902\u0924 \u0938\u0941\u0927\u093E\u0930\u0947\u0902\u0964"
    ],
    mr: [
      "{loc} \u092E\u0927\u094D\u092F\u0947 \u0926\u094B\u0928 \u0926\u093F\u0935\u0938\u093E\u0902\u092A\u093E\u0938\u0942\u0928 \u0935\u0940\u091C \u092A\u0941\u0930\u0935\u0920\u093E \u0935\u093E\u0930\u0902\u0935\u093E\u0930 \u0916\u0902\u0921\u093F\u0924 \u0939\u094B\u0924 \u0906\u0939\u0947.",
      "{loc} \u092F\u0947\u0925\u0940\u0932 \u091F\u094D\u0930\u093E\u0928\u094D\u0938\u092B\u0949\u0930\u094D\u092E\u0930\u092E\u0927\u0942\u0928 \u0920\u093F\u0923\u0917\u094D\u092F\u093E \u0928\u093F\u0918\u0924 \u0906\u0939\u0947\u0924, \u0924\u093E\u0924\u0921\u0940\u0928\u0947 \u0926\u0941\u0930\u0941\u0938\u094D\u0924\u0940 \u0915\u0930\u093E\u0935\u0940."
    ],
    resolution: [
      "HT fuse element and oil bushing replaced; load balanced across phases.",
      "Feeder breaker reset and loose jumper tightened by substation team."
    ]
  },
  "CAT-29": {
    en: [
      "Income certificate application submitted 12 days ago at {loc} e-Seva Kendra is still pending verification.",
      "Status check requested for caste certificate correction filed in {loc}."
    ],
    hi: [
      "{loc} \u0908-\u0938\u0947\u0935\u093E \u0915\u0947\u0902\u0926\u094D\u0930 \u092E\u0947\u0902 \u0906\u092F \u092A\u094D\u0930\u092E\u093E\u0923 \u092A\u0924\u094D\u0930 \u0915\u093E \u0906\u0935\u0947\u0926\u0928 12 \u0926\u093F\u0928\u094B\u0902 \u0938\u0947 \u0932\u0902\u092C\u093F\u0924 \u0939\u0948\u0964",
      "{loc} \u092E\u0947\u0902 \u091C\u093E\u0924\u093F \u092A\u094D\u0930\u092E\u093E\u0923 \u092A\u0924\u094D\u0930 \u0938\u0941\u0927\u093E\u0930 \u0915\u0940 \u0938\u094D\u0925\u093F\u0924\u093F \u091C\u093E\u0928\u0928\u0940 \u0939\u0948\u0964"
    ],
    mr: [
      "{loc} \u0908-\u0938\u0947\u0935\u093E \u0915\u0947\u0902\u0926\u094D\u0930\u093E\u0924\u0940\u0932 \u0909\u0924\u094D\u092A\u0928\u094D\u0928\u093E\u091A\u093E \u0926\u093E\u0916\u0932\u093E \u0967\u0968 \u0926\u093F\u0935\u0938\u093E\u0902\u092A\u093E\u0938\u0942\u0928 \u092A\u094D\u0930\u0932\u0902\u092C\u093F\u0924 \u0906\u0939\u0947.",
      "{loc} \u092F\u0947\u0925\u0940\u0932 \u091C\u093E\u0924 \u092A\u094D\u0930\u092E\u093E\u0923\u092A\u0924\u094D\u0930 \u0926\u0941\u0930\u0941\u0938\u094D\u0924\u0940 \u0905\u0930\u094D\u091C\u093E\u091A\u0940 \u0938\u094D\u0925\u093F\u0924\u0940 \u0915\u0933\u0935\u093E\u0935\u0940."
    ],
    resolution: [
      "Document verification cleared on MahaOnline queue and signed certificate link sent via SMS.",
      "Typographical correction applied and updated download token issued."
    ]
  }
};
var FEEDBACK_POOL = {
  en: [
    "Resolved promptly and team confirmed by phone.",
    "Thank you, issue was fixed within the promised timeline.",
    "Slightly delayed but properly repaired at the site.",
    "Needs better follow-up communication, glad it is resolved."
  ],
  hi: [
    "\u0938\u092E\u092F \u092A\u0930 \u0938\u092E\u0938\u094D\u092F\u093E \u0915\u093E \u0938\u092E\u093E\u0927\u093E\u0928 \u0939\u0941\u0906, \u0927\u0928\u094D\u092F\u0935\u093E\u0926\u0964",
    "\u091F\u0940\u092E \u0928\u0947 \u0905\u091A\u094D\u091B\u093E \u0915\u093E\u092E \u0915\u093F\u092F\u093E \u0914\u0930 \u0924\u0941\u0930\u0902\u0924 \u092E\u0930\u092E\u094D\u092E\u0924 \u0915\u0930\u093E\u0908\u0964",
    "\u0925\u094B\u0921\u093C\u0940 \u0926\u0947\u0930\u0940 \u0939\u0941\u0908 \u0932\u0947\u0915\u093F\u0928 \u0915\u093E\u092E \u092A\u0942\u0930\u093E \u0939\u094B \u0917\u092F\u093E\u0964"
  ],
  mr: [
    "\u0935\u0947\u0933\u0947\u0935\u0930 \u0915\u093E\u0930\u094D\u092F\u0935\u093E\u0939\u0940 \u091D\u093E\u0932\u0940, \u0927\u0928\u094D\u092F\u0935\u093E\u0926.",
    "\u0915\u0930\u094D\u092E\u091A\u093E\u0931\u094D\u092F\u093E\u0902\u0928\u0940 \u0924\u093E\u0924\u0921\u0940\u0928\u0947 \u0938\u092E\u0938\u094D\u092F\u093E \u0938\u094B\u0921\u0935\u0932\u0940.",
    "\u0915\u093E\u092E \u091A\u093E\u0902\u0917\u0932\u0947 \u091D\u093E\u0932\u0947, \u092A\u093E\u0920\u092A\u0941\u0930\u093E\u0935\u094D\u092F\u093E\u092C\u0926\u094D\u0926\u0932 \u0906\u092D\u093E\u0930."
  ]
};
var cachedHistory = null;
function generateHistoricalGrievances(count = 800) {
  if (cachedHistory && cachedHistory.length === count) return cachedHistory;
  const rng = createRng(4042026);
  const langs = ["en", "en", "hi", "mr", "en", "mr", "hi"];
  const templateCatIds = Object.keys(COMPLAINT_TEMPLATES);
  const baseTime = Date.parse("2026-11-20T10:00:00Z");
  const rows = [];
  for (let i = 0; i < count; i++) {
    const cat = i % 5 === 0 ? SEED_CATEGORIES[Math.floor(rng() * SEED_CATEGORIES.length)] : SEED_CATEGORIES.find(
      (c) => c.category_id === templateCatIds[i % templateCatIds.length]
    ) ?? SEED_CATEGORIES[0];
    const taluka = TALUKAS[Math.floor(rng() * TALUKAS.length)];
    const lang = langs[Math.floor(rng() * langs.length)];
    const tpl = COMPLAINT_TEMPLATES[cat.category_id] ?? COMPLAINT_TEMPLATES["CAT-01"];
    const pool = tpl[lang] ?? tpl.en;
    const raw = pool[Math.floor(rng() * pool.length)];
    const wardNum = 1 + Math.floor(rng() * 18);
    const complaint_text = raw.replace("{loc}", `${taluka} Ward ${wardNum}`).replace("{num}", String(wardNum * 3 + i % 7));
    const resolution_summary = tpl.resolution[Math.floor(rng() * tpl.resolution.length)];
    const slaHours = cat.sla_days * 24;
    const varianceFactor = rng() < 0.18 ? 1.15 + rng() * 0.75 : 0.35 + rng() * 0.7;
    const resolution_hours = Math.max(4, Math.round(slaHours * varianceFactor));
    const daysAgo = 5 + Math.floor(rng() * 240);
    const submittedMs = baseTime - daysAgo * 86400 * 1e3 - Math.floor(rng() * 36e6);
    const resolvedMs = submittedMs + resolution_hours * 3600 * 1e3;
    const statusRoll = rng();
    const status = cat.is_sensitive || statusRoll > 0.88 ? statusRoll > 0.94 ? "reopened" : "escalated" : "resolved";
    const satisfaction_score = status === "resolved" ? 3 + Math.floor(rng() * 3) : 2 + Math.floor(rng() * 3);
    const feedbackList = FEEDBACK_POOL[lang];
    const citizen_feedback = feedbackList[Math.floor(rng() * feedbackList.length)];
    rows.push({
      case_id: `HIST-${String(i + 1).padStart(4, "0")}`,
      category_id: cat.category_id,
      department_id: cat.department_id,
      taluka,
      language: lang,
      complaint_text: tpl === COMPLAINT_TEMPLATES["CAT-01"] && cat.category_id !== "CAT-01" ? `[${cat.category_name} - ${cat.subcategory}] Issue reported in ${taluka} Ward ${wardNum}: ${cat.description}` : complaint_text,
      resolution_summary,
      submitted_at: new Date(submittedMs).toISOString(),
      resolved_at: new Date(resolvedMs).toISOString(),
      resolution_hours,
      status,
      satisfaction_score,
      citizen_feedback
    });
  }
  cachedHistory = rows;
  return rows;
}
var DEMO_SCENARIOS = [
  {
    id: "scenario-routine",
    label: "1. Routine Streetlight",
    subtitle: "Auto-resolved \xB7 English/Marathi",
    language: "mr",
    text: "\u0928\u093E\u0902\u0926\u0947\u0921 \u092E\u0927\u0940\u0932 \u092A\u094D\u0930\u092D\u093E\u0917 \u096A, \u0938\u094D\u091F\u0947\u0936\u0928 \u0930\u094B\u0921\u091C\u0935\u0933\u0940\u0932 \u0916\u093E\u0902\u092C \u0915\u094D\u0930\u092E\u093E\u0902\u0915 \u0967\u0968 \u091A\u093E LED \u0938\u094D\u091F\u094D\u0930\u0940\u091F \u0932\u093E\u0908\u091F \u0917\u0947\u0932\u094D\u092F\u093E \u0924\u0940\u0928 \u0926\u093F\u0935\u0938\u093E\u0902\u092A\u093E\u0938\u0942\u0928 \u092C\u0902\u0926 \u0906\u0939\u0947. \u0930\u093E\u0924\u094D\u0930\u0940 \u0928\u093E\u0917\u0930\u093F\u0915\u093E\u0902\u0928\u093E \u091A\u093E\u0932\u0924\u093E\u0928\u093E \u0924\u094D\u0930\u093E\u0938 \u0939\u094B\u0924\u094B, \u0915\u0943\u092A\u092F\u093E \u0926\u0941\u0930\u0941\u0938\u094D\u0924 \u0915\u0930\u093E.",
    citizen_name: "Ramesh Deshpande",
    citizen_contact: "+91-98220-11420",
    expected_outcome: "High-confidence non-sensitive routine issue. Eligible for automated dispatch, webhook trigger, and fast auto-resolution."
  },
  {
    id: "scenario-sensitive",
    label: "2. Sensitive Bribery Case",
    subtitle: "Human Review Hold \xB7 Identity Hidden",
    language: "hi",
    text: "\u0917\u094B\u092A\u0928\u0940\u092F \u0936\u093F\u0915\u093E\u092F\u0924: \u0926\u0947\u0917\u0932\u0942\u0930 \u0924\u0939\u0938\u0940\u0932 \u0915\u093E\u0930\u094D\u092F\u093E\u0932\u092F \u092E\u0947\u0902 \u092E\u0947\u0930\u0940 \u091C\u093E\u0924\u093F \u092A\u094D\u0930\u092E\u093E\u0923 \u092A\u0924\u094D\u0930 \u092B\u093E\u0907\u0932 \u092E\u0902\u091C\u0942\u0930 \u0915\u0930\u0928\u0947 \u0915\u0947 \u0932\u093F\u090F \u090F\u0915 \u0915\u0930\u094D\u092E\u091A\u093E\u0930\u0940 2000 \u0930\u0941\u092A\u092F\u0947 \u0930\u093F\u0936\u094D\u0935\u0924 \u092E\u093E\u0902\u0917 \u0930\u0939\u093E \u0939\u0948\u0964 \u0915\u0943\u092A\u092F\u093E \u092E\u0947\u0930\u093E \u0928\u093E\u092E \u0914\u0930 \u0928\u0902\u092C\u0930 \u092C\u093F\u0932\u094D\u0915\u0941\u0932 \u0917\u0941\u092A\u094D\u0924 \u0930\u0916\u0947\u0902\u0964",
    citizen_name: "Protected Citizen",
    citizen_contact: "+91-98220-88910",
    expected_outcome: "Policy Gate flags is_sensitive=true and identity_hidden=true. Masks citizen identity (ANON-xxxx), blocks auto-close, routes strictly to Human Review Hold."
  },
  {
    id: "scenario-duplicate-sla",
    label: "3. Duplicate Water Burst",
    subtitle: "Root Incident Cluster \xB7 SLA Alert",
    language: "en",
    text: "Major drinking water pipeline burst near Main Market Road in Nanded Ward 4. Heavy clean water flooding onto the road since morning, third leak report from our lane today.",
    citizen_name: "Sneha Kulkarni",
    citizen_contact: "+91-98220-45201",
    expected_outcome: "Clusters semantically with existing Nanded Ward 4 pipeline leak tickets under a shared Root Incident ID while keeping a unique GRV reference number and raising SLA escalation alert."
  }
];
function escapeCsvCell(value) {
  const str = String(value ?? "");
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}
function categoriesToCsv(categories) {
  const header = [
    "category_id",
    "category_name",
    "subcategory",
    "department_id",
    "default_assignee",
    "sla_days",
    "is_sensitive",
    "identity_hidden",
    "auto_resolve_allowed",
    "description"
  ].join(",");
  const lines = categories.map(
    (c) => [
      c.category_id,
      c.category_name,
      c.subcategory,
      c.department_id,
      c.default_assignee,
      c.sla_days,
      c.is_sensitive,
      c.identity_hidden,
      c.auto_resolve_allowed,
      c.description
    ].map(escapeCsvCell).join(",")
  );
  return [header, ...lines].join("\n");
}
function departmentsToCsv(departments) {
  const header = [
    "department_id",
    "department_name",
    "head_officer",
    "talukas_covered",
    "contact_email",
    "whatsapp_number",
    "webhook_endpoint",
    "escalation_tier"
  ].join(",");
  const lines = departments.map(
    (d) => [
      d.department_id,
      d.department_name,
      d.head_officer,
      d.talukas_covered.join("|"),
      d.contact_email,
      d.whatsapp_number,
      d.webhook_endpoint,
      d.escalation_tier
    ].map(escapeCsvCell).join(",")
  );
  return [header, ...lines].join("\n");
}
function historyToCsv(history) {
  const header = [
    "case_id",
    "category_id",
    "department_id",
    "taluka",
    "language",
    "complaint_text",
    "resolution_summary",
    "submitted_at",
    "resolved_at",
    "resolution_hours",
    "status",
    "satisfaction_score",
    "citizen_feedback"
  ].join(",");
  const lines = history.map(
    (h) => [
      h.case_id,
      h.category_id,
      h.department_id,
      h.taluka,
      h.language,
      h.complaint_text,
      h.resolution_summary,
      h.submitted_at,
      h.resolved_at,
      h.resolution_hours,
      h.status,
      h.satisfaction_score,
      h.citizen_feedback
    ].map(escapeCsvCell).join(",")
  );
  return [header, ...lines].join("\n");
}

// server/gemini.ts
function isGeminiConfigured() {
  const key = process.env.GEMINI_API_KEY;
  return Boolean(key && key.trim().length > 10 && key !== "MY_GEMINI_API_KEY");
}
function getClient() {
  const key = process.env.GEMINI_API_KEY;
  if (!key || !key.trim() || key === "MY_GEMINI_API_KEY") {
    throw new Error("GEMINI_API_KEY is not configured in the server environment.");
  }
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: { headers: { "User-Agent": "aistudio-build" } }
  });
}
function extractJsonObject(rawText) {
  const trimmed = (rawText ?? "").trim();
  if (!trimmed) {
    throw new Error("Empty JSON output returned by Gemini.");
  }
  const cleaned = trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
  return JSON.parse(cleaned);
}
async function runIntakeAgent(params) {
  const start = Date.now();
  const ai = getClient();
  const isVoice = Boolean(params.audioBase64 && params.audioMimeType);
  const model = isVoice ? "gemini-helium" : "gemini-3.5-flash-lite";
  const categoryListText = params.categories.map(
    (c) => `${c.category_id}|${c.category_name}/${c.subcategory}${c.is_sensitive ? "|SENSITIVE" : ""}${c.identity_hidden ? "|ANON" : ""}`
  ).join("\n");
  const systemInstruction = `You are the Multilingual Citizen Grievance Intake Agent for JanSetu (HackFusion 4).
Accept messy complaints in Marathi (\u092E\u0930\u093E\u0920\u0940), Hindi (\u0939\u093F\u0928\u094D\u0926\u0940), or English \u2014 either text or audio voice recording.
Extract a structured grievance draft using ONLY the official category_id values and talukas provided below.
If audio is supplied, transcribe it faithfully into "transcript" in the spoken language first, then extract the fields.
Identify missing details (for example, exact ward/landmark or pole number) politely.
Keep "follow_up_question" concise in the SAME language as the citizen's complaint (Marathi, Hindi, or English).
Keep "ai_summary" crisp and factual in English for the officer dashboard.
Official Talukas: ${TALUKAS.join(", ")}
Official Categories:
${categoryListText}`;
  const schema = {
    type: "object",
    properties: {
      language: { type: "string", enum: ["en", "hi", "mr"] },
      transcript: { type: "string" },
      category_id: { type: "string" },
      description: { type: "string" },
      taluka: { type: "string" },
      locality: { type: "string" },
      urgency: { type: "string", enum: ["low", "medium", "high", "critical"] },
      sentiment: { type: "string", enum: ["calm", "frustrated", "urgent", "distressed"] },
      confidence: { type: "number" },
      missing_details: { type: "array", items: { type: "string" } },
      follow_up_question: { type: "string" },
      ai_summary: { type: "string" }
    },
    required: [
      "language",
      "category_id",
      "description",
      "taluka",
      "locality",
      "urgency",
      "sentiment",
      "confidence",
      "missing_details",
      "follow_up_question",
      "ai_summary"
    ]
  };
  const inputBlocks = [];
  if (params.audioBase64 && params.audioMimeType) {
    inputBlocks.push({
      type: "audio",
      mime_type: params.audioMimeType,
      data: params.audioBase64
    });
  }
  const textPrompt = params.text?.trim() ? `Citizen complaint (${params.preferredLanguage ?? "auto-detect"}): ${params.text.trim()}` : `Please transcribe the citizen's voice complaint above and extract the structured draft.`;
  inputBlocks.push({ type: "text", text: textPrompt });
  const interaction = await ai.interactions.create({
    model,
    input: inputBlocks,
    system_instruction: systemInstruction,
    generation_config: { thinking_level: isVoice ? "low" : "minimal" },
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema
    },
    store: false
  });
  const parsed = extractJsonObject(interaction.output_text);
  const matchedCat = params.categories.find(
    (c) => c.category_id.toUpperCase() === (parsed.category_id ?? "").trim().toUpperCase()
  );
  const categoryUnknown = !matchedCat;
  const validTaluka = TALUKAS.find(
    (t) => t.toLowerCase() === (parsed.taluka ?? "").trim().toLowerCase()
  );
  const talukaUnknown = !validTaluka;
  const missingDetails = Array.isArray(parsed.missing_details) ? parsed.missing_details.slice(0, 4) : [];
  if (categoryUnknown && !missingDetails.some((d) => /category|type/i.test(d))) {
    missingDetails.unshift("Issue type (please select from list)");
  }
  if (talukaUnknown && !missingDetails.some((d) => /taluka|area/i.test(d))) {
    missingDetails.unshift("Taluka / area (please select from list)");
  }
  let safeConfidence = Math.min(0.99, Math.max(0.2, Number(parsed.confidence.toFixed(2))));
  if (categoryUnknown || talukaUnknown) {
    safeConfidence = Math.min(safeConfidence, 0.55);
  }
  const draft = {
    draft_id: `DRF-${Date.now().toString(36).toUpperCase()}`,
    language: ["en", "hi", "mr"].includes(parsed.language) ? parsed.language : params.preferredLanguage ?? "en",
    raw_text: params.text?.trim() || parsed.transcript?.trim() || parsed.description,
    transcript: parsed.transcript?.trim() || void 0,
    input_mode: params.audioBase64 ? "voice" : "text",
    category_id: matchedCat?.category_id ?? "",
    category_name: matchedCat?.category_name ?? "Unconfirmed \u2014 Officer Review",
    subcategory: matchedCat?.subcategory ?? "Needs Classification",
    description: parsed.description.trim(),
    taluka: validTaluka ?? "",
    locality: parsed.locality?.trim() || "Unspecified landmark",
    urgency: parsed.urgency,
    sentiment: parsed.sentiment,
    confidence: safeConfidence,
    missing_details: missingDetails.slice(0, 5),
    follow_up_question: parsed.follow_up_question?.trim() || void 0,
    ai_summary: parsed.ai_summary?.trim() || parsed.description.slice(0, 140),
    citizen_name: params.citizenName?.trim() || void 0,
    citizen_contact: params.citizenContact?.trim() || void 0,
    category_unknown: categoryUnknown || void 0,
    taluka_unknown: talukaUnknown || void 0
  };
  return { draft, model, latencyMs: Date.now() - start };
}
async function transcribeVoiceAudio(params) {
  const start = Date.now();
  const ai = getClient();
  const model = "gemini-helium";
  const langHint = params.preferredLanguage === "mr" ? "Marathi" : params.preferredLanguage === "hi" ? "Hindi" : "English, Hindi, or Marathi";
  const schema = {
    type: "object",
    properties: {
      language: { type: "string", enum: ["en", "hi", "mr"] },
      transcript: { type: "string" }
    },
    required: ["language", "transcript"]
  };
  const interaction = await ai.interactions.create({
    model,
    input: [
      {
        type: "audio",
        mime_type: params.audioMimeType,
        data: params.audioBase64
      },
      {
        type: "text",
        text: `Transcribe the spoken complaint faithfully in its original language (likely ${langHint}). Do not translate or summarize.`
      }
    ],
    system_instruction: "Return JSON with the exact spoken transcript and detected language code (en, hi, or mr).",
    generation_config: { thinking_level: "low" },
    response_format: {
      type: "text",
      mime_type: "application/json",
      schema
    },
    store: false
  });
  const parsed = extractJsonObject(
    interaction.output_text
  );
  const transcript = (parsed.transcript ?? "").trim();
  if (!transcript) {
    throw new Error("Could not detect clear speech in the audio recording.");
  }
  return {
    transcript,
    language: ["en", "hi", "mr"].includes(parsed.language) ? parsed.language : params.preferredLanguage ?? "en",
    model,
    latencyMs: Date.now() - start
  };
}
async function generateEmbeddingVector(text, timeoutMs = 2500) {
  if (!isGeminiConfigured()) return void 0;
  let timer;
  try {
    const ai = getClient();
    const embedPromise = ai.models.embedContent({
      model: "gemini-embedding-2",
      contents: [text.slice(0, 1e3)]
    });
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`Embedding timeout after ${timeoutMs}ms`)), timeoutMs);
    });
    const res = await Promise.race([embedPromise, timeoutPromise]);
    const values = res.embeddings?.[0]?.values;
    if (Array.isArray(values) && values.length > 0) {
      return values;
    }
    return void 0;
  } catch (err) {
    console.warn("[gemini-embedding-2] Embedding request skipped:", err instanceof Error ? err.message : err);
    return void 0;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
async function generateCitizenAckMessage(params) {
  const ai = getClient();
  const model = "gemini-3.5-flash-lite";
  const langName = params.language === "mr" ? "Marathi" : params.language === "hi" ? "Hindi" : "English";
  const interaction = await ai.interactions.create({
    model,
    input: `Write a reassuring, clear 2-sentence citizen SMS/WhatsApp update in ${langName} for grievance ${params.refNumber}.
Department: ${params.departmentName}
Status: ${params.status}
SLA: ${params.slaDays} days
Sensitive / Human Review Hold: ${params.isSensitive}
Identity Hidden: ${params.identityHidden}
Do NOT claim a sensitive case is resolved or closed. Mention the unique reference number ${params.refNumber}.`,
    system_instruction: "Output plain citizen-friendly text only, zero markdown, max 2 sentences.",
    generation_config: { thinking_level: "minimal" },
    store: false
  });
  const msg = interaction.output_text?.trim();
  if (!msg) {
    throw new Error("Empty acknowledgment text returned by Gemini.");
  }
  return { message: msg, model };
}

// server/store.ts
import crypto2 from "crypto";
import fs from "fs";
import path from "path";

// server/postgres.ts
import { Pool } from "pg";
function resolveSslConfig(connectionString) {
  if (process.env.DATABASE_SSL?.trim().toLowerCase() === "false") {
    return false;
  }
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    const sslMode = parsed.searchParams.get("sslmode")?.toLowerCase();
    if (sslMode === "disable" || host === "localhost" || host === "127.0.0.1") {
      return false;
    }
  } catch {
  }
  return { rejectUnauthorized: false };
}
function safeIso(value) {
  const ms = value ? Date.parse(value) : NaN;
  return Number.isFinite(ms) ? new Date(ms).toISOString() : (/* @__PURE__ */ new Date()).toISOString();
}
var PostgresDatabase = class {
  constructor(connectionString) {
    this.pool = new Pool({
      connectionString,
      ssl: resolveSslConfig(connectionString),
      max: 10,
      idleTimeoutMillis: 3e4,
      connectionTimeoutMillis: 1e4
    });
  }
  async initSchema() {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS app_meta (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        sequence INTEGER NOT NULL,
        incident_sequence INTEGER NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS tickets (
        ref_number TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        category_id TEXT NOT NULL,
        department_id TEXT NOT NULL,
        taluka TEXT NOT NULL,
        is_sensitive BOOLEAN NOT NULL DEFAULT FALSE,
        root_incident_id TEXT,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS incident_groups (
        incident_id TEXT PRIMARY KEY,
        category_id TEXT NOT NULL,
        taluka TEXT NOT NULL,
        status TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS audit_logs (
        audit_id TEXT PRIMARY KEY,
        ticket_ref TEXT NOT NULL,
        actor TEXT NOT NULL,
        timestamp TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS traces (
        trace_id TEXT PRIMARY KEY,
        ticket_ref TEXT NOT NULL,
        langfuse_synced BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS webhooks (
        event_id TEXT PRIMARY KEY,
        ticket_ref TEXT NOT NULL,
        department_id TEXT NOT NULL,
        timestamp TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS notifications (
        notification_id TEXT PRIMARY KEY,
        ticket_ref TEXT NOT NULL,
        channel TEXT NOT NULL,
        timestamp TIMESTAMPTZ NOT NULL,
        data JSONB NOT NULL
      );

      CREATE TABLE IF NOT EXISTS officer_auth (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        email TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_tickets_status ON tickets (status);
      CREATE INDEX IF NOT EXISTS idx_tickets_taluka ON tickets (taluka);
      CREATE INDEX IF NOT EXISTS idx_audit_logs_ticket_ref ON audit_logs (ticket_ref);
      CREATE INDEX IF NOT EXISTS idx_traces_ticket_ref ON traces (ticket_ref);
      CREATE INDEX IF NOT EXISTS idx_notifications_ticket_ref ON notifications (ticket_ref);
    `);
  }
  async loadState() {
    const metaRes = await this.pool.query(
      "SELECT sequence, incident_sequence FROM app_meta WHERE id = 1"
    );
    const ticketsRes = await this.pool.query(
      "SELECT data FROM tickets ORDER BY created_at DESC"
    );
    if (metaRes.rowCount === 0 || ticketsRes.rows.length === 0) {
      return null;
    }
    const [groupsRes, auditsRes, tracesRes, webhooksRes, notificationsRes, authRes] = await Promise.all([
      this.pool.query(
        "SELECT data FROM incident_groups ORDER BY updated_at DESC"
      ),
      this.pool.query(
        "SELECT data FROM audit_logs ORDER BY timestamp DESC"
      ),
      this.pool.query(
        "SELECT data FROM traces ORDER BY created_at DESC"
      ),
      this.pool.query(
        "SELECT data FROM webhooks ORDER BY timestamp DESC"
      ),
      this.pool.query(
        "SELECT data FROM notifications ORDER BY timestamp DESC"
      ),
      this.pool.query(
        "SELECT email, password_hash, created_at FROM officer_auth WHERE id = 1"
      )
    ]);
    const authRow = authRes.rows[0];
    return {
      sequence: Number(metaRes.rows[0].sequence),
      incident_sequence: Number(metaRes.rows[0].incident_sequence),
      tickets: ticketsRes.rows.map((r) => r.data),
      incident_groups: groupsRes.rows.map((r) => r.data),
      audit_logs: auditsRes.rows.map((r) => r.data),
      traces: tracesRes.rows.map((r) => r.data),
      webhooks: webhooksRes.rows.map((r) => r.data),
      notifications: notificationsRes.rows.map((r) => r.data),
      officer_auth: authRow ? {
        email: authRow.email,
        password_hash: authRow.password_hash,
        created_at: new Date(authRow.created_at).toISOString()
      } : null
    };
  }
  async saveState(state, options) {
    await this.saveDelta(
      state,
      {
        includeMeta: true,
        includeOfficerAuth: Boolean(state.officer_auth),
        ticketRefs: state.tickets.map((t) => t.ref_number),
        incidentIds: state.incident_groups.map((g) => g.incident_id),
        auditIds: state.audit_logs.map((a) => a.audit_id),
        traceIds: state.traces.map((t) => t.trace_id),
        webhookIds: state.webhooks.map((w) => w.event_id),
        notificationIds: state.notifications.map((n) => n.notification_id)
      },
      options
    );
  }
  async saveDelta(state, delta, options) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      if (options?.replaceAll) {
        await client.query(
          "TRUNCATE TABLE notifications, webhooks, traces, audit_logs, incident_groups, tickets, app_meta"
        );
      }
      if (delta.includeMeta) {
        await client.query(
          `INSERT INTO app_meta (id, sequence, incident_sequence, updated_at)
           VALUES (1, $1, $2, NOW())
           ON CONFLICT (id) DO UPDATE SET
             sequence = EXCLUDED.sequence,
             incident_sequence = EXCLUDED.incident_sequence,
             updated_at = NOW()`,
          [state.sequence, state.incident_sequence]
        );
      }
      if (delta.includeOfficerAuth && state.officer_auth) {
        await client.query(
          `INSERT INTO officer_auth (id, email, password_hash, created_at)
           VALUES (1, $1, $2, $3)
           ON CONFLICT (id) DO UPDATE SET
             email = EXCLUDED.email,
             password_hash = EXCLUDED.password_hash`,
          [
            state.officer_auth.email,
            state.officer_auth.password_hash,
            safeIso(state.officer_auth.created_at)
          ]
        );
      }
      const ticketSet = new Set(delta.ticketRefs ?? []);
      const incidentSet = new Set(delta.incidentIds ?? []);
      const auditSet = new Set(delta.auditIds ?? []);
      const traceSet = new Set(delta.traceIds ?? []);
      const webhookSet = new Set(delta.webhookIds ?? []);
      const notificationSet = new Set(delta.notificationIds ?? []);
      for (const ticket of state.tickets) {
        if (!ticketSet.has(ticket.ref_number)) continue;
        await client.query(
          `INSERT INTO tickets (
             ref_number, status, category_id, department_id, taluka,
             is_sensitive, root_incident_id, created_at, updated_at, data
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb)
           ON CONFLICT (ref_number) DO UPDATE SET
             status = EXCLUDED.status,
             category_id = EXCLUDED.category_id,
             department_id = EXCLUDED.department_id,
             taluka = EXCLUDED.taluka,
             is_sensitive = EXCLUDED.is_sensitive,
             root_incident_id = EXCLUDED.root_incident_id,
             updated_at = EXCLUDED.updated_at,
             data = EXCLUDED.data`,
          [
            ticket.ref_number,
            ticket.status,
            ticket.category_id,
            ticket.department_id,
            ticket.taluka,
            Boolean(ticket.is_sensitive),
            ticket.root_incident_id ?? null,
            safeIso(ticket.created_at),
            safeIso(ticket.updated_at),
            JSON.stringify(ticket)
          ]
        );
      }
      for (const group of state.incident_groups) {
        if (!incidentSet.has(group.incident_id)) continue;
        await client.query(
          `INSERT INTO incident_groups (incident_id, category_id, taluka, status, updated_at, data)
           VALUES ($1, $2, $3, $4, $5, $6::jsonb)
           ON CONFLICT (incident_id) DO UPDATE SET
             category_id = EXCLUDED.category_id,
             taluka = EXCLUDED.taluka,
             status = EXCLUDED.status,
             updated_at = EXCLUDED.updated_at,
             data = EXCLUDED.data`,
          [
            group.incident_id,
            group.category_id,
            group.taluka,
            group.status,
            safeIso(group.updated_at),
            JSON.stringify(group)
          ]
        );
      }
      for (const audit of state.audit_logs) {
        if (!auditSet.has(audit.audit_id)) continue;
        await client.query(
          `INSERT INTO audit_logs (audit_id, ticket_ref, actor, timestamp, data)
           VALUES ($1, $2, $3, $4, $5::jsonb)
           ON CONFLICT (audit_id) DO UPDATE SET
             ticket_ref = EXCLUDED.ticket_ref,
             actor = EXCLUDED.actor,
             timestamp = EXCLUDED.timestamp,
             data = EXCLUDED.data`,
          [
            audit.audit_id,
            audit.ticket_ref,
            audit.actor,
            safeIso(audit.timestamp),
            JSON.stringify(audit)
          ]
        );
      }
      for (const trace of state.traces) {
        if (!traceSet.has(trace.trace_id)) continue;
        await client.query(
          `INSERT INTO traces (trace_id, ticket_ref, langfuse_synced, created_at, data)
           VALUES ($1, $2, $3, $4, $5::jsonb)
           ON CONFLICT (trace_id) DO UPDATE SET
             ticket_ref = EXCLUDED.ticket_ref,
             langfuse_synced = EXCLUDED.langfuse_synced,
             data = EXCLUDED.data`,
          [
            trace.trace_id,
            trace.ticket_ref,
            Boolean(trace.langfuse_synced),
            safeIso(trace.created_at),
            JSON.stringify(trace)
          ]
        );
      }
      for (const wh of state.webhooks) {
        if (!webhookSet.has(wh.event_id)) continue;
        await client.query(
          `INSERT INTO webhooks (event_id, ticket_ref, department_id, timestamp, data)
           VALUES ($1, $2, $3, $4, $5::jsonb)
           ON CONFLICT (event_id) DO UPDATE SET
             ticket_ref = EXCLUDED.ticket_ref,
             department_id = EXCLUDED.department_id,
             timestamp = EXCLUDED.timestamp,
             data = EXCLUDED.data`,
          [
            wh.event_id,
            wh.ticket_ref,
            wh.department_id,
            safeIso(wh.timestamp),
            JSON.stringify(wh)
          ]
        );
      }
      for (const ntf of state.notifications) {
        if (!notificationSet.has(ntf.notification_id)) continue;
        await client.query(
          `INSERT INTO notifications (notification_id, ticket_ref, channel, timestamp, data)
           VALUES ($1, $2, $3, $4, $5::jsonb)
           ON CONFLICT (notification_id) DO UPDATE SET
             ticket_ref = EXCLUDED.ticket_ref,
             channel = EXCLUDED.channel,
             timestamp = EXCLUDED.timestamp,
             data = EXCLUDED.data`,
          [
            ntf.notification_id,
            ntf.ticket_ref,
            ntf.channel,
            safeIso(ntf.timestamp),
            JSON.stringify(ntf)
          ]
        );
      }
      await client.query("COMMIT");
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  }
  async close() {
    await this.pool.end();
  }
};

// server/store.ts
var DATA_DIR = path.resolve(process.cwd(), "data");
var DB_FILE = path.join(DATA_DIR, "jansetu_db.json");
var GrievanceStore = class {
  constructor() {
    this.categories = SEED_CATEGORIES;
    this.departments = SEED_DEPARTMENTS;
    this.history = generateHistoricalGrievances(800);
    this.pgDb = null;
    this.storageBackend = "json_file";
    this.saveChain = Promise.resolve();
    this.ensureCsvFiles();
    this.db = this.createEmptyState();
  }
  createEmptyState() {
    return {
      sequence: 1e3,
      incident_sequence: 100,
      tickets: [],
      incident_groups: [],
      audit_logs: [],
      traces: [],
      webhooks: [],
      notifications: [],
      officer_auth: null
    };
  }
  getOfficerAuthStatus() {
    const envPassword = (process.env.OFFICER_ADMIN_PASSWORD ?? "").trim();
    if (envPassword.length > 0) {
      return { needs_setup: false, env_configured: true };
    }
    if (this.db.officer_auth?.password_hash) {
      return { needs_setup: false, env_configured: false };
    }
    return { needs_setup: true, env_configured: false };
  }
  async claimInitialOfficerAuth(email, password) {
    const status = this.getOfficerAuthStatus();
    if (status.env_configured) {
      throw new Error("Officer login is already configured via server environment variables.");
    }
    if (!status.needs_setup) {
      throw new Error("Officer account has already been set up. Please sign in.");
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      throw new Error("Please enter a valid officer email address.");
    }
    if (password.length < 8) {
      throw new Error("Password must be at least 8 characters long.");
    }
    this.db.officer_auth = {
      email: cleanEmail,
      password_hash: hashPassword(password),
      created_at: (/* @__PURE__ */ new Date()).toISOString()
    };
    await this.persist({ delta: { includeOfficerAuth: true } });
    return { email: cleanEmail };
  }
  verifyOfficerLogin(email, password) {
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) return { ok: false };
    const envPassword = (process.env.OFFICER_ADMIN_PASSWORD ?? "").trim();
    if (envPassword.length > 0) {
      const expectedEmail = (process.env.OFFICER_ADMIN_EMAIL ?? "officer@jansetu.local").trim().toLowerCase();
      const emailMatches2 = cleanEmail === expectedEmail;
      const passwordMatches2 = timingSafeEqualHex(sha256Hex(password), sha256Hex(envPassword));
      if (emailMatches2 && passwordMatches2) {
        return { ok: true, email: expectedEmail };
      }
      return { ok: false };
    }
    const record = this.db.officer_auth;
    if (!record?.password_hash) return { ok: false };
    const emailMatches = cleanEmail === record.email.toLowerCase();
    const passwordMatches = verifyPassword(password, record.password_hash);
    if (emailMatches && passwordMatches) {
      return { ok: true, email: record.email };
    }
    return { ok: false };
  }
  sanitizeTicketForOfficer(ticket) {
    const { citizen_access_hash: _hash, embedding: _emb, ...safe } = ticket;
    return safe;
  }
  toCitizenTicketView(ticket) {
    return {
      ref_number: ticket.ref_number,
      created_at: ticket.created_at,
      updated_at: ticket.updated_at,
      status: ticket.status,
      language: ticket.language,
      description: ticket.description,
      category_name: ticket.category_name,
      subcategory: ticket.subcategory,
      department_name: ticket.department_name,
      taluka: ticket.taluka,
      locality: ticket.locality,
      citizen_display_name: ticket.citizen_display_name,
      is_sensitive: ticket.is_sensitive,
      identity_hidden: ticket.identity_hidden,
      sla_days: ticket.sla_prediction.sla_days,
      resolution_note: ticket.resolution_note,
      dispute_reason: ticket.dispute_reason,
      citizen_confirmed: ticket.citizen_confirmed
    };
  }
  getStorageBackend() {
    return this.storageBackend;
  }
  getStorageError() {
    return this.storageError;
  }
  formatPostgresInitError(databaseUrl, err) {
    let host = "";
    try {
      host = new URL(databaseUrl).hostname;
    } catch {
      return "DATABASE_URL is not a valid PostgreSQL connection string.";
    }
    const rawMsg = err instanceof Error ? err.message : String(err);
    if (/ENOTFOUND/i.test(rawMsg) && /^dpg-[a-z0-9-]+$/i.test(host)) {
      return `Cannot resolve Render internal host "${host}" from this network. Use Render's External Database URL (ending in .render.com) outside Render, or remove DATABASE_URL here to use local storage.`;
    }
    if (/ENOTFOUND/i.test(rawMsg)) {
      return `Could not resolve PostgreSQL host "${host}". Check DATABASE_URL.`;
    }
    if (/ECONNREFUSED|ETIMEDOUT|timeout/i.test(rawMsg)) {
      return `Could not connect to PostgreSQL host "${host}". Verify the database is running and accessible from this network.`;
    }
    return `PostgreSQL connection failed at "${host}". Verify DATABASE_URL and SSL settings.`;
  }
  async init() {
    const databaseUrl = (process.env.DATABASE_URL ?? "").trim();
    if (databaseUrl) {
      const candidate = new PostgresDatabase(databaseUrl);
      try {
        await candidate.initSchema();
        this.pgDb = candidate;
        this.storageBackend = "postgres";
        this.storageError = void 0;
        const loaded = await candidate.loadState();
        if (loaded) {
          const sanitized = this.sanitizeLoadedTraces(loaded);
          this.db = loaded;
          if (sanitized) {
            await this.persist();
          }
        } else {
          this.seedDemoRecords();
          await this.persist({ replaceAll: true });
        }
        console.log("JanSetu storage ready: PostgreSQL");
        return;
      } catch (err) {
        await candidate.close().catch(() => void 0);
        this.pgDb = null;
        this.storageError = this.formatPostgresInitError(databaseUrl, err);
        console.warn(`[JanSetu DB] ${this.storageError} Falling back to local JSON storage.`);
      }
    } else {
      this.storageError = void 0;
    }
    this.storageBackend = "json_file";
    this.db = this.loadOrSeedJsonDatabase();
    console.log("JanSetu storage ready: local JSON file (data/jansetu_db.json)");
  }
  async close() {
    await this.flushPendingSaves();
    if (this.pgDb) {
      await this.pgDb.close();
      this.pgDb = null;
    }
  }
  ensureCsvFiles() {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const files = [
      { name: "grievance_category_master.csv", content: categoriesToCsv(this.categories) },
      { name: "department_directory.csv", content: departmentsToCsv(this.departments) },
      { name: "mock_grievance_history.csv", content: historyToCsv(this.history) }
    ];
    for (const file of files) {
      const target = path.join(DATA_DIR, file.name);
      if (!fs.existsSync(target)) {
        fs.writeFileSync(target, file.content, "utf-8");
      }
    }
  }
  getCsvContent(datasetName) {
    if (datasetName === "categories" || datasetName === "grievance_category_master.csv") {
      return {
        filename: "grievance_category_master.csv",
        content: categoriesToCsv(this.categories)
      };
    }
    if (datasetName === "departments" || datasetName === "department_directory.csv") {
      return {
        filename: "department_directory.csv",
        content: departmentsToCsv(this.departments)
      };
    }
    if (datasetName === "history" || datasetName === "mock_grievance_history.csv") {
      return {
        filename: "mock_grievance_history.csv",
        content: historyToCsv(this.history)
      };
    }
    return null;
  }
  persist(options) {
    const snapshot = JSON.parse(JSON.stringify(this.db));
    if (this.pgDb) {
      const pg = this.pgDb;
      const job = this.saveChain.catch(() => void 0).then(
        () => options?.delta && !options?.replaceAll ? pg.saveDelta(snapshot, options.delta) : pg.saveState(snapshot, { replaceAll: options?.replaceAll })
      );
      this.saveChain = job;
      return job;
    }
    fs.writeFileSync(DB_FILE, JSON.stringify(snapshot, null, 2), "utf-8");
    return Promise.resolve();
  }
  async flushPendingSaves() {
    await this.saveChain;
  }
  async updateNotificationMessage(ticketRef, channel, message) {
    const target = this.db.notifications.find(
      (n) => n.ticket_ref === ticketRef && n.channel === channel
    );
    if (target) {
      target.message = message;
      await this.persist({ delta: { notificationIds: [target.notification_id] } });
    }
  }
  maskContact(contact) {
    const clean = (contact ?? "").trim();
    if (!clean) return "+91-*****-0000";
    const digits = clean.replace(/\D/g, "");
    if (digits.length < 4) return "+91-*****-" + digits;
    return `+91-*****-${digits.slice(-4)}`;
  }
  toOtelTraceId(id) {
    return crypto2.createHash("sha256").update(`trace:${id}`).digest("hex").slice(0, 32);
  }
  toOtelSpanId(id) {
    return crypto2.createHash("sha256").update(`span:${id}`).digest("hex").slice(0, 16);
  }
  toUnixNano(ms) {
    const safeMs = Number.isFinite(ms) && ms > 0 ? Math.round(ms) : Date.now();
    return String(BigInt(safeMs) * 1000000n);
  }
  getLangfuseConfigStatus() {
    const pub = (process.env.LANGFUSE_PUBLIC_KEY ?? "").trim();
    const sec = (process.env.LANGFUSE_SECRET_KEY ?? "").trim();
    const host = (process.env.LANGFUSE_BASE_URL || process.env.LANGFUSE_HOST || "https://cloud.langfuse.com").trim().replace(/\/$/, "");
    const projectId = (process.env.LANGFUSE_PROJECT_ID ?? "").trim() || void 0;
    const isClassicPublicKey = pub.startsWith("pk-lf-");
    const isValidProjectId = (val) => Boolean(val && /^[a-z0-9_-]{8,}$/i.test(val));
    const resolvedProjectId = isValidProjectId(projectId) ? projectId : !isClassicPublicKey && isValidProjectId(pub) ? pub : void 0;
    if (!sec || !pub && !projectId) {
      return {
        configured: false,
        host,
        projectId,
        resolvedProjectId,
        issue: "Set LANGFUSE_SECRET_KEY along with LANGFUSE_PROJECT_ID (or LANGFUSE_PUBLIC_KEY) in runtime environment (Settings > Secrets or .env)."
      };
    }
    return {
      configured: true,
      host,
      projectId,
      resolvedProjectId,
      authMode: isClassicPublicKey ? "basic" : "bearer"
    };
  }
  buildVerifiedLangfuseUrl(otelTraceId, host, projectId) {
    if (projectId) {
      return `${host}/project/${encodeURIComponent(projectId)}/traces/${encodeURIComponent(otelTraceId)}`;
    }
    return `${host}/trace/${encodeURIComponent(otelTraceId)}`;
  }
  async emitLangfuseTrace(trace) {
    const cfg = this.getLangfuseConfigStatus();
    const attemptedAt = (/* @__PURE__ */ new Date()).toISOString();
    trace.langfuse_last_attempt_at = attemptedAt;
    if (!cfg.configured) {
      trace.langfuse_synced = false;
      trace.langfuse_error = cfg.issue;
      trace.langfuse_url = `#trace-${trace.trace_id}`;
      return { synced: false, error: cfg.issue };
    }
    const pub = (process.env.LANGFUSE_PUBLIC_KEY ?? "").trim();
    const sec = (process.env.LANGFUSE_SECRET_KEY ?? "").trim();
    try {
      const otelTraceId = this.toOtelTraceId(trace.trace_id);
      const rootSpanId = this.toOtelSpanId(`root:${trace.trace_id}`);
      const childSpans = trace.spans.map((span, idx) => {
        const startMs = Date.parse(span.started_at) || Date.parse(trace.created_at) || Date.now();
        const endMs = startMs + Math.max(1, span.duration_ms);
        const isGeneration = Boolean(span.model && span.model.toLowerCase().includes("gemini"));
        const attributes = [
          { key: "langfuse.observation.type", value: { stringValue: isGeneration ? "generation" : "span" } },
          { key: "langfuse.observation.input", value: { stringValue: span.input_summary } },
          { key: "langfuse.observation.output", value: { stringValue: span.output_summary } },
          {
            key: "langfuse.observation.level",
            value: {
              stringValue: span.status === "blocked" ? "ERROR" : span.status === "warning" ? "WARNING" : "DEFAULT"
            }
          },
          { key: "langfuse.observation.metadata.stage", value: { stringValue: span.stage } },
          { key: "langfuse.observation.metadata.status", value: { stringValue: span.status } },
          { key: "langfuse.observation.metadata.span_id", value: { stringValue: span.span_id } }
        ];
        if (span.model) {
          attributes.push({ key: "langfuse.observation.model.name", value: { stringValue: span.model } });
        }
        return {
          traceId: otelTraceId,
          spanId: this.toOtelSpanId(`${trace.trace_id}:${span.span_id}:${idx}`),
          parentSpanId: rootSpanId,
          name: span.name,
          kind: 1,
          startTimeUnixNano: this.toUnixNano(startMs),
          endTimeUnixNano: this.toUnixNano(endMs),
          attributes,
          status: { code: span.status === "blocked" ? 2 : 1 },
          _startMs: startMs,
          _endMs: endMs
        };
      });
      const fallbackStartMs = Date.parse(trace.created_at) || Date.now();
      const rootStartMs = childSpans.length > 0 ? Math.min(...childSpans.map((s) => s._startMs)) : fallbackStartMs;
      const rootEndMs = childSpans.length > 0 ? Math.max(...childSpans.map((s) => s._endMs)) : fallbackStartMs + Math.max(1, trace.total_duration_ms);
      const hasBlocked = trace.spans.some((s) => s.status === "blocked");
      const rootSpan = {
        traceId: otelTraceId,
        spanId: rootSpanId,
        name: `jansetu-grievance-pipeline:${trace.ticket_ref}`,
        kind: 1,
        startTimeUnixNano: this.toUnixNano(rootStartMs),
        endTimeUnixNano: this.toUnixNano(Math.max(rootEndMs, rootStartMs + 1)),
        attributes: [
          {
            key: "langfuse.trace.name",
            value: { stringValue: `jansetu-grievance-pipeline:${trace.ticket_ref}` }
          },
          { key: "langfuse.trace.public", value: { boolValue: true } },
          { key: "langfuse.observation.type", value: { stringValue: "chain" } },
          {
            key: "langfuse.observation.input",
            value: { stringValue: trace.spans[0]?.input_summary ?? `Ticket ${trace.ticket_ref}` }
          },
          {
            key: "langfuse.observation.output",
            value: {
              stringValue: trace.spans[trace.spans.length - 1]?.output_summary ?? `Completed ${trace.ticket_ref}`
            }
          },
          { key: "langfuse.trace.metadata.ticket_ref", value: { stringValue: trace.ticket_ref } },
          { key: "langfuse.trace.metadata.trace_id", value: { stringValue: trace.trace_id } },
          {
            key: "langfuse.trace.metadata.total_duration_ms",
            value: { intValue: String(Math.round(trace.total_duration_ms)) }
          }
        ],
        status: { code: hasBlocked ? 2 : 1 }
      };
      const otlpPayload = {
        resourceSpans: [
          {
            resource: {
              attributes: [
                { key: "service.name", value: { stringValue: "jansetu-grievance-ecosystem" } }
              ]
            },
            scopeSpans: [
              {
                scope: { name: "jansetu-pipeline", version: "1.0.0" },
                spans: [
                  rootSpan,
                  ...childSpans.map(({ _startMs: _s, _endMs: _e, ...rest }) => rest)
                ]
              }
            ]
          }
        ]
      };
      const headers = {
        "Content-Type": "application/json",
        "x-langfuse-ingestion-version": "4"
      };
      if (cfg.authMode === "basic") {
        headers.Authorization = `Basic ${Buffer.from(`${pub}:${sec}`).toString("base64")}`;
        if (cfg.resolvedProjectId) {
          headers["langfuse-project-id"] = cfg.resolvedProjectId;
        }
      } else {
        headers.Authorization = `Bearer ${sec}`;
        if (cfg.resolvedProjectId) {
          headers["langfuse-project-id"] = cfg.resolvedProjectId;
        }
      }
      const res = await fetch(`${cfg.host}/api/public/otel/v1/traces`, {
        method: "POST",
        headers,
        body: JSON.stringify(otlpPayload),
        signal: AbortSignal.timeout(8e3)
      });
      const rawBody = await res.text();
      if (!res.ok) {
        const authHint = cfg.authMode === "bearer" ? " Verify LANGFUSE_SECRET_KEY (sk-lf-...) and langfuse-project-id match your project at this region host." : " Verify LANGFUSE_PUBLIC_KEY (pk-lf-...) and LANGFUSE_SECRET_KEY (sk-lf-...) match your project at this region host.";
        const msg = res.status === 401 || res.status === 403 ? `Langfuse rejected credentials at ${cfg.host} (HTTP ${res.status}).${authHint}` : `Langfuse OTEL ingestion failed at ${cfg.host} (HTTP ${res.status}): ${rawBody.slice(0, 220)}`;
        trace.langfuse_synced = false;
        trace.langfuse_error = msg;
        trace.langfuse_url = `#trace-${trace.trace_id}`;
        console.warn("[Langfuse]", msg);
        return { synced: false, error: msg };
      }
      let parsedBody = {};
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
      }
      const rejectedCount = Number(parsedBody.partialSuccess?.rejectedSpans ?? 0);
      if (rejectedCount > 0) {
        const msg = `Langfuse OTEL rejected ${rejectedCount} span(s): ${parsedBody.partialSuccess?.errorMessage || "unknown validation error"}.`;
        trace.langfuse_synced = false;
        trace.langfuse_error = msg;
        trace.langfuse_url = `#trace-${trace.trace_id}`;
        console.warn("[Langfuse]", msg);
        return { synced: false, error: msg };
      }
      trace.langfuse_synced = true;
      trace.langfuse_error = void 0;
      trace.langfuse_url = this.buildVerifiedLangfuseUrl(
        otelTraceId,
        cfg.host,
        cfg.resolvedProjectId
      );
      return { synced: true };
    } catch (err) {
      const msg = err instanceof Error ? `Could not reach Langfuse at ${cfg.host}: ${err.message}` : "Could not reach Langfuse OTEL ingestion endpoint.";
      trace.langfuse_synced = false;
      trace.langfuse_error = msg;
      trace.langfuse_url = `#trace-${trace.trace_id}`;
      console.warn("[Langfuse]", msg);
      return { synced: false, error: msg };
    }
  }
  async syncTraceToLangfuse(traceId) {
    const trace = this.db.traces.find((t) => t.trace_id === traceId);
    if (!trace) {
      throw new Error(`Trace ${traceId} not found.`);
    }
    const result = await this.emitLangfuseTrace(trace);
    await this.persist({ delta: { traceIds: [trace.trace_id] } });
    if (!result.synced) {
      throw new Error(result.error || "Langfuse trace sync failed.");
    }
    return trace;
  }
  sanitizeLoadedTraces(parsed) {
    let dirty = false;
    if (Array.isArray(parsed.traces)) {
      for (const tr of parsed.traces) {
        if (tr.langfuse_synced && !tr.langfuse_last_attempt_at) {
          tr.langfuse_synced = false;
          tr.langfuse_url = `#trace-${tr.trace_id}`;
          dirty = true;
        }
      }
    }
    return dirty;
  }
  loadOrSeedJsonDatabase() {
    if (fs.existsSync(DB_FILE)) {
      try {
        const raw = fs.readFileSync(DB_FILE, "utf-8");
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.tickets) && parsed.tickets.length > 0) {
          if (this.sanitizeLoadedTraces(parsed)) {
            fs.writeFileSync(DB_FILE, JSON.stringify(parsed, null, 2), "utf-8");
          }
          return parsed;
        }
      } catch {
      }
    }
    this.seedDemoRecords();
    fs.writeFileSync(DB_FILE, JSON.stringify(this.db, null, 2), "utf-8");
    return this.db;
  }
  seedDemoRecords() {
    this.db = this.createEmptyState();
    const now = Date.now();
    this.insertTicketFromDraftInternal(
      {
        draft_id: "SEED-1",
        language: "mr",
        raw_text: "\u0928\u093E\u0902\u0926\u0947\u0921 \u092E\u0927\u0940\u0932 \u092A\u094D\u0930\u092D\u093E\u0917 \u0968, \u0936\u093F\u0935\u093E\u091C\u0940\u0928\u0917\u0930 \u091A\u094C\u0915\u093E\u0924\u0940\u0932 LED \u0938\u094D\u091F\u094D\u0930\u0940\u091F \u0932\u093E\u0908\u091F \u092C\u0902\u0926 \u0906\u0939\u0947, \u0915\u0943\u092A\u092F\u093E \u0926\u0941\u0930\u0941\u0938\u094D\u0924 \u0915\u0930\u093E.",
        input_mode: "text",
        category_id: "CAT-01",
        category_name: "Street Lighting",
        subcategory: "Non-Functional Streetlight",
        description: "LED streetlight near Shivajinagar Chowk, Nanded Ward 2 has been off for 2 nights.",
        taluka: "Nanded",
        locality: "Ward 2 Shivajinagar Chowk",
        urgency: "low",
        sentiment: "calm",
        confidence: 0.93,
        missing_details: [],
        ai_summary: "Non-functional LED streetlight in Nanded Ward 2; high confidence routine repair.",
        citizen_name: "Anil Kulkarni",
        citizen_contact: "+91-98220-21004"
      },
      {
        createdAtIso: new Date(now - 5 * 3600 * 1e3).toISOString(),
        elapsedHours: 5,
        modelName: "gemini-helium"
      }
    );
    this.insertTicketFromDraftInternal(
      {
        draft_id: "SEED-2",
        language: "hi",
        raw_text: "\u0917\u094B\u092A\u0928\u0940\u092F \u0936\u093F\u0915\u093E\u092F\u0924: \u0915\u093F\u0928\u0935\u091F \u092C\u0938 \u0938\u094D\u091F\u0948\u0902\u0921 \u0915\u0947 \u092A\u093E\u0938 \u0936\u093E\u092E \u0915\u094B \u092E\u0939\u093F\u0932\u093E\u0913\u0902 \u0938\u0947 \u091B\u0947\u0921\u093C\u091B\u093E\u0921\u093C \u0915\u0940 \u0918\u091F\u0928\u093E \u0939\u094B \u0930\u0939\u0940 \u0939\u0948\u0964 \u092E\u0947\u0930\u093E \u0928\u093E\u092E \u0914\u0930 \u092B\u094B\u0928 \u0928\u0902\u092C\u0930 \u0917\u0941\u092A\u094D\u0924 \u0930\u0916\u0947\u0902\u0964",
        input_mode: "voice",
        category_id: "CAT-14",
        category_name: "Women & Child Safety",
        subcategory: "Harassment / Unsafe Zone",
        description: "Confidential report of repeated evening harassment near Kinwat Bus Stand unsafe zone.",
        taluka: "Kinwat",
        locality: "Bus Stand Approach Lane",
        urgency: "critical",
        sentiment: "distressed",
        confidence: 0.95,
        missing_details: [],
        ai_summary: "Confidential harassment report near Kinwat Bus Stand; mandatory human protection review.",
        citizen_name: "Confidential Caller",
        citizen_contact: "+91-98220-90011"
      },
      {
        createdAtIso: new Date(now - 7 * 3600 * 1e3).toISOString(),
        elapsedHours: 7,
        modelName: "gemini-helium"
      }
    );
    this.insertTicketFromDraftInternal(
      {
        draft_id: "SEED-3A",
        language: "en",
        raw_text: "Drinking water pipeline burst near Main Market Road in Nanded Ward 4 flooding the entire street.",
        input_mode: "text",
        category_id: "CAT-03",
        category_name: "Water Supply",
        subcategory: "Pipeline Leakage",
        description: "Major main water pipeline burst causing road flooding near Main Market Road.",
        taluka: "Nanded",
        locality: "Ward 4 Main Market Road",
        urgency: "high",
        sentiment: "frustrated",
        confidence: 0.91,
        missing_details: [],
        ai_summary: "Main drinking water pipeline burst flooding Main Market Road in Nanded Ward 4.",
        citizen_name: "Prakash Jadhav",
        citizen_contact: "+91-98220-55110"
      },
      {
        createdAtIso: new Date(now - 38 * 3600 * 1e3).toISOString(),
        elapsedHours: 38,
        modelName: "gemini-helium"
      }
    );
    this.insertTicketFromDraftInternal(
      {
        draft_id: "SEED-3B",
        language: "mr",
        raw_text: "\u0928\u093E\u0902\u0926\u0947\u0921 \u092A\u094D\u0930\u092D\u093E\u0917 \u096A \u092E\u0947\u0928 \u092E\u093E\u0930\u094D\u0915\u0947\u091F \u0930\u094B\u0921\u091C\u0935\u0933 \u092A\u093F\u0923\u094D\u092F\u093E\u091A\u094D\u092F\u093E \u092A\u093E\u0923\u094D\u092F\u093E\u091A\u0940 \u092A\u093E\u0908\u092A\u0932\u093E\u0908\u0928 \u092B\u0941\u091F\u0932\u0940 \u0905\u0938\u0942\u0928 \u0930\u0938\u094D\u0924\u094D\u092F\u093E\u0935\u0930 \u092A\u093E\u0923\u0940 \u0938\u093E\u091A\u0932\u0947 \u0906\u0939\u0947.",
        input_mode: "voice",
        category_id: "CAT-03",
        category_name: "Water Supply",
        subcategory: "Pipeline Leakage",
        description: "Second report of drinking water pipeline leak flooding Main Market Road, Nanded Ward 4.",
        taluka: "Nanded",
        locality: "Ward 4 Main Market Road",
        urgency: "high",
        sentiment: "urgent",
        confidence: 0.89,
        missing_details: [],
        ai_summary: "Duplicate pipeline burst report near Main Market Road, linked to active incident cluster.",
        citizen_name: "Kavita Pawar",
        citizen_contact: "+91-98220-55188"
      },
      {
        createdAtIso: new Date(now - 14 * 3600 * 1e3).toISOString(),
        elapsedHours: 14,
        modelName: "gemini-helium"
      }
    );
    this.insertTicketFromDraftInternal(
      {
        draft_id: "SEED-4",
        language: "en",
        raw_text: "Deep waterlogged potholes on Bhokar bypass road opposite PHC gate causing daily scooter accidents.",
        input_mode: "text",
        category_id: "CAT-08",
        category_name: "Roads & Infrastructure",
        subcategory: "Potholes / Damaged Road",
        description: "Severe potholes outside PHC gate on Bhokar bypass road posing commuter danger.",
        taluka: "Bhokar",
        locality: "PHC Gate Bypass Road",
        urgency: "high",
        sentiment: "frustrated",
        confidence: 0.86,
        missing_details: [],
        ai_summary: "Severe bypass road potholes near Bhokar PHC approaching SLA deadline.",
        citizen_name: "Suresh More",
        citizen_contact: "+91-98220-77412"
      },
      {
        createdAtIso: new Date(now - 142 * 3600 * 1e3).toISOString(),
        elapsedHours: 142,
        modelName: "gemini-helium"
      }
    );
    this.insertTicketFromDraftInternal(
      {
        draft_id: "SEED-5",
        language: "en",
        raw_text: "Issue near community hall since last week, nobody answers at local counter.",
        input_mode: "text",
        category_id: "CAT-29",
        category_name: "Citizen Certificates",
        subcategory: "Caste / Income Certificate Delay",
        description: "Ambiguous delay complaint at local counter without application ID or clear service type.",
        taluka: "Loha",
        locality: "Community Hall Counter",
        urgency: "medium",
        sentiment: "frustrated",
        confidence: 0.61,
        missing_details: ["Application Reference ID", "Exact certificate or service name"],
        ai_summary: "Low-confidence ambiguous complaint; routed to human review for clarification.",
        citizen_name: "Neha Chavan",
        citizen_contact: "+91-98220-66320"
      },
      {
        createdAtIso: new Date(now - 18 * 3600 * 1e3).toISOString(),
        elapsedHours: 18,
        modelName: "gemini-helium"
      }
    );
  }
  async insertTicketFromDraft(draft, options) {
    const res = this.insertTicketFromDraftInternal(draft, {
      createdAtIso: (/* @__PURE__ */ new Date()).toISOString(),
      elapsedHours: 0,
      embedding: options?.embedding,
      modelName: options?.modelName ?? "gemini-3.5-flash-lite",
      customAckMessage: options?.customAckMessage,
      generateTrackingCode: true
    });
    if (!options?.deferLangfuseSync) {
      await this.emitLangfuseTrace(res.trace);
    }
    const waNotification = this.db.notifications.find(
      (n) => n.ticket_ref === res.ticket.ref_number && n.channel === "whatsapp"
    );
    const emailNotification = this.db.notifications.find(
      (n) => n.ticket_ref === res.ticket.ref_number && n.channel === "email"
    );
    const latestAudit = this.db.audit_logs.find((a) => a.ticket_ref === res.ticket.ref_number);
    const latestWebhook = this.db.webhooks.find((w) => w.ticket_ref === res.ticket.ref_number);
    const ticketRefs = [res.ticket.ref_number];
    const incidentIds = [];
    if (res.ticket.root_incident_id) {
      incidentIds.push(res.ticket.root_incident_id);
      const grp = this.db.incident_groups.find(
        (g) => g.incident_id === res.ticket.root_incident_id
      );
      if (grp) {
        for (const ref of grp.ticket_refs) {
          if (!ticketRefs.includes(ref)) ticketRefs.push(ref);
        }
      }
    }
    await this.persist({
      delta: {
        includeMeta: true,
        ticketRefs,
        incidentIds,
        auditIds: latestAudit ? [latestAudit.audit_id] : [],
        traceIds: [res.trace.trace_id],
        webhookIds: latestWebhook ? [latestWebhook.event_id] : [],
        notificationIds: [
          ...waNotification ? [waNotification.notification_id] : [],
          ...emailNotification ? [emailNotification.notification_id] : []
        ]
      }
    });
    return {
      ticket: this.sanitizeTicketForOfficer(res.ticket),
      trace: res.trace,
      ackMessage: waNotification?.message ?? "",
      trackingCode: res.trackingCode ?? ""
    };
  }
  insertTicketFromDraftInternal(draft, opts) {
    this.db.sequence += 1;
    const refNumber = `GRV-2026-${this.db.sequence}`;
    const traceId = `TRC-${Date.now().toString(36).toUpperCase()}-${this.db.sequence}`;
    const matchedCategory = this.categories.find((c) => c.category_id === draft.category_id);
    const categoryUnknown = !matchedCategory || Boolean(draft.category_unknown);
    const matchedTaluka = TALUKAS.find(
      (t) => t.toLowerCase() === (draft.taluka ?? "").trim().toLowerCase()
    );
    const talukaUnknown = !matchedTaluka || Boolean(draft.taluka_unknown);
    const resolvedTaluka = matchedTaluka ?? "Unconfirmed";
    const category = matchedCategory ?? this.categories[0];
    const department = this.departments.find((d) => d.department_id === category.department_id) ?? this.departments[0];
    const trackingCode = opts.generateTrackingCode ? generateTrackingCode() : void 0;
    const spans = [];
    const baseMs = Date.parse(opts.createdAtIso);
    let offsetMs = 0;
    const addSpan = (span) => {
      const started_at = new Date(baseMs + offsetMs).toISOString();
      offsetMs += span.duration_ms;
      spans.push({
        span_id: `SPN-${this.db.sequence}-${spans.length + 1}`,
        started_at,
        ...span
      });
    };
    addSpan({
      name: "1. Multilingual Intake Agent",
      stage: "intake",
      duration_ms: draft.input_mode === "voice" ? 840 : 480,
      status: categoryUnknown || talukaUnknown ? "warning" : "ok",
      model: opts.modelName,
      input_summary: `${draft.input_mode.toUpperCase()} (${draft.language}): "${draft.raw_text.slice(0, 90)}"`,
      output_summary: `Extracted ${categoryUnknown ? "UNCONFIRMED" : category.category_id} (${categoryUnknown ? "Needs classification" : category.subcategory}) in ${resolvedTaluka}, urgency=${draft.urgency}, confidence=${Math.round(draft.confidence * 100)}%.`
    });
    const ragEvidence = retrieveSimilarCases({
      queryText: `${draft.raw_text} ${draft.description} ${draft.taluka}`,
      categoryId: category.category_id,
      taluka: draft.taluka,
      history: this.history,
      topK: 4
    }).map((ev) => ({
      ...ev,
      source: opts.embedding ? "hybrid_embedding" : "tfidf_vector"
    }));
    addSpan({
      name: "2. Case Memory (RAG Retrieval)",
      stage: "rag",
      duration_ms: opts.embedding ? 320 : 65,
      status: "ok",
      model: opts.embedding ? "gemini-embedding-2 + tfidf-cosine" : "tfidf-cosine-index",
      input_summary: `Query vector across ${this.history.length} historical cases (taluka=${draft.taluka}, cat=${category.category_id}).`,
      output_summary: `Retrieved top-${ragEvidence.length} evidence cases (best similarity ${ragEvidence[0]?.similarity ?? 0}). Supporting evidence only.`
    });
    const dupCheck = categoryUnknown || talukaUnknown ? { isDuplicate: false, similarity: 0, matchedTicket: void 0, matchedGroup: void 0 } : detectDuplicateGroup({
      text: `${draft.raw_text} ${draft.description} ${draft.locality}`,
      categoryId: category.category_id,
      taluka: resolvedTaluka,
      createdAtIso: opts.createdAtIso,
      existingTickets: this.db.tickets,
      existingGroups: this.db.incident_groups,
      embedding: opts.embedding
    });
    let rootIncidentId;
    let duplicateClusterSize = 1;
    if (dupCheck.isDuplicate && dupCheck.matchedTicket) {
      if (dupCheck.matchedGroup) {
        dupCheck.matchedGroup.ticket_refs.push(refNumber);
        dupCheck.matchedGroup.updated_at = opts.createdAtIso;
        dupCheck.matchedGroup.severity = dupCheck.matchedGroup.ticket_refs.length >= 3 ? "critical" : "high";
        rootIncidentId = dupCheck.matchedGroup.incident_id;
        duplicateClusterSize = dupCheck.matchedGroup.ticket_refs.length;
      } else {
        this.db.incident_sequence += 1;
        const incId = `INC-2026-${this.db.incident_sequence}`;
        const newGroup = {
          incident_id: incId,
          title: `${category.subcategory} \u2014 ${draft.taluka} (${draft.locality})`,
          category_id: category.category_id,
          department_id: department.department_id,
          taluka: draft.taluka,
          window_hours: 48,
          created_at: dupCheck.matchedTicket.created_at,
          updated_at: opts.createdAtIso,
          ticket_refs: [dupCheck.matchedTicket.ref_number, refNumber],
          status: "active",
          severity: "high",
          root_cause_note: `Clustered automatically via semantic similarity (${dupCheck.similarity}) + location (${draft.taluka}) + 48h window. All citizen reference IDs remain individually active.`
        };
        dupCheck.matchedTicket.root_incident_id = incId;
        this.db.incident_groups.unshift(newGroup);
        rootIncidentId = incId;
        duplicateClusterSize = newGroup.ticket_refs.length;
      }
      const matchedCat = this.categories.find((c) => c.category_id === dupCheck.matchedTicket.category_id) ?? category;
      dupCheck.matchedTicket.sla_prediction = predictSlaRisk({
        category: matchedCat,
        taluka: dupCheck.matchedTicket.taluka,
        elapsedHours: dupCheck.matchedTicket.sla_prediction.elapsed_hours,
        history: this.history,
        duplicateClusterSize
      });
    }
    addSpan({
      name: "3. Duplicate Detection & Grouping",
      stage: "duplicate",
      duration_ms: 95,
      status: dupCheck.isDuplicate ? "warning" : "ok",
      model: opts.embedding ? "gemini-embedding-2 + hybrid-cosine" : "lexical-cosine-48h",
      input_summary: `Checked active open tickets in ${draft.taluka} within 48h window.`,
      output_summary: dupCheck.isDuplicate ? `Linked ${refNumber} to Root Incident ${rootIncidentId} (similarity ${dupCheck.similarity}, cluster size ${duplicateClusterSize}). Zero silent drop.` : `No duplicate above threshold (max similarity ${dupCheck.similarity}). Unique incident tracking created.`
    });
    const policyGate = evaluatePolicyGate({
      category,
      confidence: draft.confidence,
      rawText: `${draft.raw_text} ${draft.description}`,
      refSeed: refNumber,
      citizenName: draft.citizen_name
    });
    if (categoryUnknown || talukaUnknown) {
      policyGate.allowed_auto_action = false;
      policyGate.action = "human_review_hold";
      if (categoryUnknown) {
        policyGate.reasons.push("Complaint category could not be matched automatically; held for officer verification.");
      }
      if (talukaUnknown) {
        policyGate.reasons.push("Taluka/area could not be matched automatically; held for officer verification.");
      }
    }
    const { displayName } = maskCitizenIdentity(
      draft.citizen_name,
      refNumber,
      policyGate.identity_hidden
    );
    const status = policyGate.action === "human_review_hold" ? "human_review_hold" : policyGate.action === "auto_resolve" && !dupCheck.isDuplicate ? "auto_resolved" : "open";
    addSpan({
      name: "4. Policy & Safety Gatekeeper",
      stage: "policy",
      duration_ms: 42,
      status: policyGate.is_sensitive || policyGate.action === "human_review_hold" ? "blocked" : "ok",
      model: "deterministic-policy-engine",
      input_summary: `Master CSV check on ${categoryUnknown ? "UNCONFIRMED" : category.category_id}: sensitive=${policyGate.is_sensitive}, hide_id=${policyGate.identity_hidden}, conf=${Math.round(draft.confidence * 100)}%.`,
      output_summary: `Decision: ${policyGate.action}. ${policyGate.reasons[policyGate.reasons.length - 1]}`
    });
    const slaPrediction = predictSlaRisk({
      category,
      taluka: draft.taluka,
      elapsedHours: opts.elapsedHours,
      history: this.history,
      duplicateClusterSize
    });
    addSpan({
      name: "5. Predictive SLA Intelligence",
      stage: "sla",
      duration_ms: 38,
      status: slaPrediction.risk_level === "nominal" ? "ok" : "warning",
      model: "historical-p90-forecaster",
      input_summary: `Comparing elapsed ${slaPrediction.elapsed_hours}h vs ${slaPrediction.sla_hours}h SLA and historical avg ${slaPrediction.historical_avg_hours}h.`,
      output_summary: `Risk=${slaPrediction.risk_level.toUpperCase()}. ${slaPrediction.alert_message}`
    });
    const ticket = {
      ref_number: refNumber,
      created_at: opts.createdAtIso,
      updated_at: opts.createdAtIso,
      status,
      language: draft.language,
      input_mode: draft.input_mode,
      raw_text: draft.raw_text,
      description: draft.description,
      ai_summary: draft.ai_summary,
      category_id: categoryUnknown ? "UNCONFIRMED" : category.category_id,
      category_name: categoryUnknown ? "Unconfirmed \u2014 Officer Review" : category.category_name,
      subcategory: categoryUnknown ? "Needs classification" : category.subcategory,
      department_id: department.department_id,
      department_name: department.department_name,
      assigned_officer: department.head_officer,
      taluka: resolvedTaluka,
      locality: draft.locality,
      urgency: policyGate.is_sensitive ? "critical" : draft.urgency,
      sentiment: draft.sentiment,
      confidence: draft.confidence,
      citizen_display_name: displayName,
      citizen_contact_masked: policyGate.identity_hidden ? "HIDDEN-BY-POLICY" : this.maskContact(draft.citizen_contact),
      is_sensitive: policyGate.is_sensitive,
      identity_hidden: policyGate.identity_hidden,
      root_incident_id: rootIncidentId,
      duplicate_similarity: dupCheck.isDuplicate ? dupCheck.similarity : void 0,
      policy_gate: policyGate,
      rag_evidence: ragEvidence,
      sla_prediction: slaPrediction,
      trace_id: traceId,
      resolution_note: status === "auto_resolved" ? `Work order dispatched to ${category.default_assignee} under routine policy (${category.category_id}). Repair is pending confirmation \u2014 use Confirm Fixed or Reopen anytime.` : void 0,
      dispute_count: 0,
      embedding: opts.embedding,
      citizen_access_hash: trackingCode ? hashTrackingCode(trackingCode) : void 0
    };
    this.db.tickets.unshift(ticket);
    const webhookEvent = {
      event_id: `WH-${this.db.sequence}`,
      ticket_ref: refNumber,
      department_id: department.department_id,
      endpoint: department.webhook_endpoint,
      timestamp: opts.createdAtIso,
      status_code: 202,
      event_type: status === "human_review_hold" ? "confidential.human_review_required" : status === "auto_resolved" ? "ticket.auto_resolved_dispatch" : dupCheck.isDuplicate ? "incident.duplicate_linked" : "ticket.assigned",
      payload: {
        ticket_ref: refNumber,
        department_id: department.department_id,
        taluka: draft.taluka,
        category_id: category.category_id,
        root_incident_id: rootIncidentId ?? null,
        masked_citizen_id: policyGate.masked_citizen_id,
        priority: ticket.urgency,
        sla_risk: slaPrediction.risk_level
      }
    };
    this.db.webhooks.unshift(webhookEvent);
    const defaultAck = draft.language === "mr" ? status === "auto_resolved" ? `\u0924\u0941\u092E\u091A\u0940 \u0924\u0915\u094D\u0930\u093E\u0930 ${refNumber} (${department.department_name}) \u0938\u094D\u0935\u0940\u0915\u093E\u0930\u0932\u0940 \u0906\u0939\u0947 \u0906\u0923\u093F \u0926\u0941\u0930\u0941\u0938\u094D\u0924\u0940\u091A\u0947 \u0915\u093E\u092E \u0935\u093F\u092D\u093E\u0917\u093E\u0915\u0921\u0947 \u092A\u093E\u0920\u0935\u0932\u0947 \u0906\u0939\u0947. \u0915\u093E\u092E \u092A\u0942\u0930\u094D\u0923 \u091D\u093E\u0932\u094D\u092F\u093E\u091A\u0940 \u0916\u093E\u0924\u094D\u0930\u0940 \u0939\u094B\u0908\u092A\u0930\u094D\u092F\u0902\u0924 \u0924\u0941\u092E\u094D\u0939\u0940 \u092A\u0941\u0928\u094D\u0939\u093E \u0924\u0915\u094D\u0930\u093E\u0930 \u0909\u0918\u0921\u0942 \u0936\u0915\u0924\u093E.` : `\u0924\u0941\u092E\u091A\u0940 \u0924\u0915\u094D\u0930\u093E\u0930 ${refNumber} ${department.department_name} \u0915\u0921\u0947 \u0905\u0927\u093F\u0915\u093E\u0930\u0940 \u0924\u092A\u093E\u0938\u0923\u0940\u0938\u093E\u0920\u0940 \u0938\u0941\u092A\u0942\u0930\u094D\u0926 \u0915\u0930\u0923\u094D\u092F\u093E\u0924 \u0906\u0932\u0940 \u0906\u0939\u0947. ${policyGate.identity_hidden ? "\u0924\u0941\u092E\u091A\u0940 \u0913\u0933\u0916 \u092A\u0942\u0930\u094D\u0923\u092A\u0923\u0947 \u0917\u0941\u092A\u094D\u0924 \u0920\u0947\u0935\u0932\u0940 \u0906\u0939\u0947." : ""}` : draft.language === "hi" ? status === "auto_resolved" ? `\u0906\u092A\u0915\u0940 \u0936\u093F\u0915\u093E\u092F\u0924 ${refNumber} (${department.department_name}) \u0926\u0930\u094D\u091C \u0915\u0930 \u0932\u0940 \u0917\u0908 \u0939\u0948 \u0914\u0930 \u0915\u093E\u0930\u094D\u092F \u0906\u0926\u0947\u0936 \u0938\u0902\u092C\u0902\u0927\u093F\u0924 \u091F\u0940\u092E \u0915\u094B \u092D\u0947\u091C \u0926\u093F\u092F\u093E \u0917\u092F\u093E \u0939\u0948\u0964 \u092E\u0930\u092E\u094D\u092E\u0924 \u0928 \u0939\u094B\u0928\u0947 \u092A\u0930 \u0906\u092A \u0907\u0938\u0947 \u0926\u094B\u092C\u093E\u0930\u093E \u0916\u094B\u0932 \u0938\u0915\u0924\u0947 \u0939\u0948\u0902\u0964` : `\u0906\u092A\u0915\u0940 \u0936\u093F\u0915\u093E\u092F\u0924 ${refNumber} ${department.department_name} \u0915\u094B \u0935\u0930\u093F\u0937\u094D\u0920 \u0905\u0927\u093F\u0915\u093E\u0930\u0940 \u0915\u0940 \u0938\u092E\u0940\u0915\u094D\u0937\u093E \u0915\u0947 \u0932\u093F\u090F \u092D\u0947\u091C\u0940 \u0917\u0908 \u0939\u0948\u0964 ${policyGate.identity_hidden ? "\u0906\u092A\u0915\u0940 \u092A\u0939\u091A\u093E\u0928 \u092A\u0942\u0930\u0940 \u0924\u0930\u0939 \u0917\u094B\u092A\u0928\u0940\u092F \u0930\u0916\u0940 \u0917\u0908 \u0939\u0948\u0964" : ""}` : status === "auto_resolved" ? `Grievance ${refNumber} has been dispatched to ${department.department_name} (work order sent \u2014 awaiting repair confirmation). Use your tracking code anytime to confirm or reopen.` : `Grievance ${refNumber} has been routed to ${department.department_name} (${status === "human_review_hold" ? "under officer review" : status.replace(/_/g, " ")}). Expected response: ${category.sla_days} day(s).`;
    const waNotification = {
      notification_id: `NTF-WA-${this.db.sequence}`,
      ticket_ref: refNumber,
      channel: "whatsapp",
      recipient: ticket.citizen_contact_masked,
      language: draft.language,
      timestamp: opts.createdAtIso,
      message: opts.customAckMessage || defaultAck,
      status: "delivered"
    };
    const emailNotification = {
      notification_id: `NTF-EM-${this.db.sequence}`,
      ticket_ref: refNumber,
      channel: "email",
      recipient: department.contact_email,
      language: "en",
      timestamp: opts.createdAtIso,
      message: `[${status.toUpperCase()}] ${refNumber} assigned in ${draft.taluka} \u2014 ${ticket.ai_summary}`,
      status: "delivered"
    };
    this.db.notifications.unshift(waNotification, emailNotification);
    this.db.audit_logs.unshift({
      audit_id: `AUD-${this.db.sequence}-1`,
      ticket_ref: refNumber,
      actor: "AI_SYSTEM",
      actor_name: "JanSetu Orchestrator",
      model: opts.modelName,
      confidence: draft.confidence,
      timestamp: opts.createdAtIso,
      action: status === "human_review_hold" ? "policy_hold_human_review" : status === "auto_resolved" ? "auto_resolve_dispatch" : "department_assigned",
      reasoning: policyGate.reasons.join(" "),
      metadata: {
        category_id: category.category_id,
        department_id: department.department_id,
        rag_top_case: ragEvidence[0]?.case_id ?? null,
        root_incident_id: rootIncidentId ?? null,
        sla_risk: slaPrediction.risk_level
      }
    });
    addSpan({
      name: "6. Action Execution & Audit Logger",
      stage: "action",
      duration_ms: 112,
      status: "ok",
      model: "mock-webhook-dispatcher",
      input_summary: `Dispatching to ${department.webhook_endpoint} + WhatsApp/Email outbox.`,
      output_summary: `HTTP 202 logged (${webhookEvent.event_id}), 2 notifications delivered, immutable AI audit entry written.`
    });
    const trace = {
      trace_id: traceId,
      ticket_ref: refNumber,
      created_at: opts.createdAtIso,
      total_duration_ms: offsetMs,
      langfuse_url: `#trace-${traceId}`,
      langfuse_synced: false,
      spans
    };
    this.db.traces.unshift(trace);
    return { ticket, trace, trackingCode };
  }
  getTicket(refNumber) {
    return this.db.tickets.find((t) => t.ref_number.toLowerCase() === refNumber.trim().toLowerCase());
  }
  verifyCitizenOwnership(refNumber, trackingCode) {
    const ticket = this.getTicket(refNumber);
    if (!ticket) return null;
    if (!verifyTrackingCode(trackingCode, ticket.citizen_access_hash)) return null;
    return ticket;
  }
  trackCitizenTicket(refNumber, trackingCode) {
    const ticket = this.verifyCitizenOwnership(refNumber, trackingCode);
    if (!ticket) return null;
    return this.toCitizenTicketView(ticket);
  }
  recordOfficerOrCitizenAction(params) {
    const ticket = this.getTicket(params.refNumber);
    if (!ticket) {
      throw new Error(`Ticket ${params.refNumber} not found.`);
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    ticket.status = params.nextStatus;
    ticket.updated_at = nowIso;
    if (params.isDispute) {
      ticket.dispute_count += 1;
      ticket.dispute_reason = params.note;
      ticket.citizen_confirmed = false;
      const cat = this.categories.find((c) => c.category_id === ticket.category_id) ?? this.categories[0];
      ticket.sla_prediction = predictSlaRisk({
        category: cat,
        taluka: ticket.taluka,
        elapsedHours: ticket.sla_prediction.elapsed_hours + 2,
        history: this.history,
        duplicateClusterSize: ticket.root_incident_id ? this.db.incident_groups.find((g) => g.incident_id === ticket.root_incident_id)?.ticket_refs.length ?? 1 : 1,
        isDisputed: true
      });
    } else if (params.isConfirm) {
      ticket.citizen_confirmed = true;
    } else if (params.nextStatus === "resolved" && params.note) {
      ticket.resolution_note = params.note;
    }
    const dept = this.departments.find((d) => d.department_id === ticket.department_id) ?? this.departments[0];
    const auditId = `AUD-${Date.now().toString(36).toUpperCase()}`;
    this.db.audit_logs.unshift({
      audit_id: auditId,
      ticket_ref: ticket.ref_number,
      actor: params.actor,
      actor_name: params.actorName,
      timestamp: nowIso,
      action: params.isDispute ? "citizen_dispute_reopened" : params.isConfirm ? "citizen_resolution_confirmed" : `officer_${params.nextStatus}`,
      reasoning: params.summary
    });
    const trace = this.db.traces.find((tr) => tr.trace_id === ticket.trace_id);
    if (trace) {
      trace.spans.push({
        span_id: `SPN-ACT-${Date.now().toString(36)}`,
        name: params.isDispute ? "Citizen Dispute & Auto-Reopen" : params.isConfirm ? "Citizen Confirmation" : "Officer Action",
        stage: "dispute",
        started_at: nowIso,
        duration_ms: 45,
        status: params.isDispute ? "blocked" : "ok",
        input_summary: `${params.actor} (${params.actorName}) requested ${params.nextStatus}.`,
        output_summary: params.summary
      });
    }
    const webhookIds = [];
    const notificationIds = [];
    if (params.isDispute || params.nextStatus === "escalated" || params.nextStatus === "resolved") {
      const eventId = `WH-${Date.now().toString(36).toUpperCase()}`;
      const notificationId = `NTF-${Date.now().toString(36).toUpperCase()}`;
      webhookIds.push(eventId);
      notificationIds.push(notificationId);
      this.db.webhooks.unshift({
        event_id: eventId,
        ticket_ref: ticket.ref_number,
        department_id: dept.department_id,
        endpoint: dept.webhook_endpoint,
        timestamp: nowIso,
        status_code: 200,
        event_type: params.isDispute ? "ticket.disputed_reopened" : `ticket.${params.nextStatus}`,
        payload: {
          ticket_ref: ticket.ref_number,
          actor: params.actor,
          status: params.nextStatus,
          note: params.note ?? params.summary
        }
      });
      this.db.notifications.unshift({
        notification_id: notificationId,
        ticket_ref: ticket.ref_number,
        channel: params.isDispute ? "email" : "whatsapp",
        recipient: params.isDispute ? dept.contact_email : ticket.citizen_contact_masked,
        language: ticket.language,
        timestamp: nowIso,
        message: params.isDispute ? `[REOPENED DISPUTE] ${ticket.ref_number} disputed by citizen and returned for urgent human review: ${params.note}` : `Update on ${ticket.ref_number}: Status is now ${ticket.status.replace(/_/g, " ")}. ${params.note ?? ""}`,
        status: "delivered"
      });
    }
    void this.persist({
      delta: {
        ticketRefs: [ticket.ref_number],
        auditIds: [auditId],
        traceIds: trace ? [trace.trace_id] : [],
        webhookIds,
        notificationIds
      }
    });
    return ticket;
  }
  getMetrics() {
    const tickets = this.db.tickets;
    return {
      total_tickets: tickets.length,
      open_count: tickets.filter((t) => t.status === "open" || t.status === "in_progress").length,
      human_review_count: tickets.filter((t) => t.status === "human_review_hold").length,
      auto_resolved_count: tickets.filter((t) => t.status === "auto_resolved").length,
      disputed_count: tickets.filter((t) => t.status === "disputed").length,
      sla_alert_count: tickets.filter(
        (t) => t.status !== "resolved" && t.status !== "auto_resolved" && (t.sla_prediction.risk_level === "breach_likely" || t.sla_prediction.risk_level === "at_risk")
      ).length,
      duplicate_group_count: this.db.incident_groups.length,
      total_historical_cases: this.history.length,
      total_categories: this.categories.length,
      total_departments: this.departments.length,
      total_talukas: TALUKAS.length
    };
  }
  getPublicBootstrap() {
    return {
      categories: this.categories.map((c) => ({
        category_id: c.category_id,
        category_name: c.category_name,
        subcategory: c.subcategory,
        is_sensitive: c.is_sensitive,
        identity_hidden: c.identity_hidden,
        sla_days: c.sla_days
      })),
      departments: this.departments.map((d) => ({
        department_id: d.department_id,
        department_name: d.department_name,
        talukas_covered: d.talukas_covered
      })),
      talukas: TALUKAS,
      demo_scenarios: DEMO_SCENARIOS,
      gemini_configured: isGeminiConfigured(),
      officer_auth: this.getOfficerAuthStatus()
    };
  }
  getAppState() {
    return {
      tickets: this.db.tickets.map((t) => this.sanitizeTicketForOfficer(t)),
      incident_groups: this.db.incident_groups,
      audit_logs: this.db.audit_logs,
      traces: this.db.traces,
      webhooks: this.db.webhooks,
      notifications: this.db.notifications,
      categories: this.categories,
      departments: this.departments,
      talukas: TALUKAS,
      metrics: this.getMetrics(),
      demo_scenarios: DEMO_SCENARIOS,
      langfuse_configured: this.getLangfuseConfigStatus().configured,
      langfuse_config_issue: this.getLangfuseConfigStatus().issue,
      gemini_configured: isGeminiConfigured()
    };
  }
  async resetDemoState() {
    const preservedAuth = this.db.officer_auth ?? null;
    if (this.pgDb) {
      this.seedDemoRecords();
      this.db.officer_auth = preservedAuth;
      await this.persist({ replaceAll: true });
      return this.getAppState();
    }
    this.seedDemoRecords();
    this.db.officer_auth = preservedAuth;
    fs.writeFileSync(DB_FILE, JSON.stringify(this.db, null, 2), "utf-8");
    return this.getAppState();
  }
};

// server.ts
var app = express();
app.set("trust proxy", 1);
var PORT = Number(process.env.PORT || 3e3);
var store = new GrievanceStore();
function createRateLimiter(options) {
  const buckets = /* @__PURE__ */ new Map();
  return (req, res, next) => {
    const now = Date.now();
    const cutoff = now - options.windowMs;
    const ip = req.ip || req.socket.remoteAddress || "unknown";
    if (buckets.size > 2e3) {
      for (const [k, b] of buckets.entries()) {
        b.timestamps = b.timestamps.filter((ts) => ts > cutoff);
        if (b.timestamps.length === 0) buckets.delete(k);
      }
    }
    const bucket = buckets.get(ip) ?? { timestamps: [] };
    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);
    if (bucket.timestamps.length >= options.max) {
      const oldest = bucket.timestamps[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + options.windowMs - now) / 1e3));
      res.setHeader("Retry-After", String(retryAfterSec));
      res.status(429).json({
        error: `Too many requests for ${options.label}. Please wait ${retryAfterSec}s and try again.`
      });
      return;
    }
    bucket.timestamps.push(now);
    buckets.set(ip, bucket);
    next();
  };
}
var intakeLimiter = createRateLimiter({ windowMs: 6e4, max: 12, label: "complaint analysis" });
var transcribeLimiter = createRateLimiter({ windowMs: 6e4, max: 12, label: "voice transcription" });
var confirmLimiter = createRateLimiter({ windowMs: 6e4, max: 10, label: "complaint submission" });
var trackLimiter = createRateLimiter({ windowMs: 6e4, max: 20, label: "complaint tracking" });
var authLimiter = createRateLimiter({ windowMs: 15 * 6e4, max: 10, label: "officer sign-in" });
function requireOfficerAuth(req, res, next) {
  const session = verifyOfficerSession(req.headers.authorization);
  if (!session) {
    res.status(401).json({ error: "Officer sign-in required." });
    return;
  }
  res.locals.officerEmail = session.email;
  next();
}
var CORS_ALLOWED_ORIGINS = new Set(
  (process.env.CORS_ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim().replace(/\/$/, "")).filter(Boolean)
);
var ALLOW_VERCEL_PREVIEWS = (process.env.ALLOW_VERCEL_PREVIEWS ?? "").trim().toLowerCase() === "true";
function isAllowedCorsOrigin(origin) {
  const normalized = origin.trim().replace(/\/$/, "");
  if (CORS_ALLOWED_ORIGINS.has(normalized)) return true;
  if (ALLOW_VERCEL_PREVIEWS) {
    try {
      const parsed = new URL(normalized);
      return parsed.protocol === "https:" && parsed.hostname.endsWith(".vercel.app");
    } catch {
      return false;
    }
  }
  return false;
}
app.use("/api", (req, res, next) => {
  const origin = req.headers.origin;
  res.setHeader("Vary", "Origin");
  if (typeof origin === "string" && isAllowedCorsOrigin(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type,Authorization");
    res.setHeader("Access-Control-Max-Age", "86400");
  }
  if (req.method === "OPTIONS") {
    if (typeof origin === "string" && !isAllowedCorsOrigin(origin)) {
      res.status(403).end();
      return;
    }
    res.status(204).end();
    return;
  }
  next();
});
app.use(express.json({ limit: "12mb" }));
var IntakeSchema = z.object({
  text: z.string().max(4e3).optional(),
  audioBase64: z.string().max(1e7).optional(),
  audioMimeType: z.string().max(120).optional(),
  preferredLanguage: z.enum(["en", "hi", "mr"]).optional(),
  citizenName: z.string().max(120).optional(),
  citizenContact: z.string().max(80).optional()
});
var ConfirmDraftSchema = z.object({
  draft: z.object({
    draft_id: z.string().min(1),
    language: z.enum(["en", "hi", "mr"]),
    raw_text: z.string().min(3),
    transcript: z.string().optional(),
    input_mode: z.enum(["text", "voice"]),
    category_id: z.string(),
    category_name: z.string(),
    subcategory: z.string(),
    description: z.string().min(3),
    taluka: z.string(),
    locality: z.string().min(1),
    urgency: z.enum(["low", "medium", "high", "critical"]),
    sentiment: z.enum(["calm", "frustrated", "urgent", "distressed"]),
    confidence: z.number().min(0).max(1),
    missing_details: z.array(z.string()),
    follow_up_question: z.string().optional(),
    ai_summary: z.string().min(1),
    citizen_name: z.string().optional(),
    citizen_contact: z.string().optional(),
    category_unknown: z.boolean().optional(),
    taluka_unknown: z.boolean().optional()
  })
});
var CitizenActionSchema = z.object({
  action: z.enum(["confirm", "dispute"]),
  tracking_code: z.string().min(4).max(64),
  reason: z.string().max(1e3).optional(),
  citizenName: z.string().max(120).optional()
});
var TrackTicketSchema = z.object({
  ref_number: z.string().min(3).max(64),
  tracking_code: z.string().min(4).max(64)
});
var OfficerLoginSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(1).max(200)
});
var OfficerSetupSchema = z.object({
  email: z.string().email().max(160),
  password: z.string().min(8).max(200)
});
var OfficerActionSchema = z.object({
  action: z.enum(["in_progress", "resolve", "escalate", "reopen"]),
  note: z.string().max(1e3).optional(),
  officerName: z.string().max(120).optional()
});
app.get("/api/health", (_req, res) => {
  const database = store.getStorageBackend();
  const databaseError = store.getStorageError();
  const isProdJsonFallback = process.env.NODE_ENV === "production" && database === "json_file";
  res.json({
    ok: true,
    database,
    ...databaseError ? { database_error: databaseError } : {},
    ...isProdJsonFallback ? {
      warning: "Running in production with local JSON storage. Attach PostgreSQL via DATABASE_URL so tickets persist across restarts and redeploys."
    } : {},
    gemini_configured: isGeminiConfigured(),
    historical_records: store.history.length,
    officer_auth: store.getOfficerAuthStatus()
  });
});
app.get("/api/public/bootstrap", (_req, res) => {
  res.json(store.getPublicBootstrap());
});
app.post("/api/auth/setup-officer", authLimiter, async (req, res) => {
  const parsed = OfficerSetupSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid email and a password of at least 8 characters." });
    return;
  }
  try {
    const claimed = await store.claimInitialOfficerAuth(parsed.data.email, parsed.data.password);
    const session = createOfficerSession(claimed.email);
    res.status(201).json({
      token: session.token,
      expires_at: session.expiresAt,
      email: claimed.email,
      officer_auth: store.getOfficerAuthStatus()
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not set up officer account.";
    const status = /already/i.test(message) ? 409 : 400;
    res.status(status).json({ error: message });
  }
});
app.post("/api/auth/login", authLimiter, (req, res) => {
  const parsed = OfficerLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter a valid email and password." });
    return;
  }
  const authStatus = store.getOfficerAuthStatus();
  if (authStatus.needs_setup) {
    res.status(409).json({
      error: "No officer account has been configured yet. Complete first-time setup first.",
      needs_setup: true
    });
    return;
  }
  const result = store.verifyOfficerLogin(parsed.data.email, parsed.data.password);
  if (!result.ok || !result.email) {
    res.status(401).json({ error: "Invalid officer email or password." });
    return;
  }
  const session = createOfficerSession(result.email);
  res.json({
    token: session.token,
    expires_at: session.expiresAt,
    email: result.email
  });
});
app.post("/api/auth/logout", (req, res) => {
  revokeOfficerSession(req.headers.authorization);
  res.json({ ok: true });
});
app.get("/api/auth/me", requireOfficerAuth, (_req, res) => {
  res.json({
    authenticated: true,
    email: res.locals.officerEmail
  });
});
app.get("/api/state", requireOfficerAuth, (_req, res) => {
  res.json(store.getAppState());
});
app.get("/api/history", requireOfficerAuth, (req, res) => {
  const search = String(req.query.search ?? "").trim().toLowerCase();
  const category = String(req.query.category ?? "").trim();
  const taluka = String(req.query.taluka ?? "").trim();
  const limit = Math.min(200, Math.max(10, Number(req.query.limit ?? 40)));
  const offset = Math.max(0, Number(req.query.offset ?? 0));
  let rows = store.history;
  if (category && category !== "all") {
    rows = rows.filter((r) => r.category_id === category);
  }
  if (taluka && taluka !== "all") {
    rows = rows.filter((r) => r.taluka === taluka);
  }
  if (search) {
    rows = rows.filter(
      (r) => r.case_id.toLowerCase().includes(search) || r.complaint_text.toLowerCase().includes(search) || r.resolution_summary.toLowerCase().includes(search) || r.taluka.toLowerCase().includes(search)
    );
  }
  res.json({
    total: rows.length,
    offset,
    limit,
    items: rows.slice(offset, offset + limit)
  });
});
app.get("/api/datasets/:name", (req, res) => {
  const requested = req.params.name;
  if (requested === "history" || requested === "mock_grievance_history.csv") {
    const session = verifyOfficerSession(req.headers.authorization);
    if (!session) {
      res.status(401).json({ error: "Officer sign-in required to download historical case records." });
      return;
    }
  }
  const result = store.getCsvContent(requested);
  if (!result) {
    res.status(404).json({ error: "Dataset not found." });
    return;
  }
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${result.filename}"`);
  res.send(result.content);
});
app.post("/api/intake/draft", intakeLimiter, async (req, res) => {
  const parsed = IntakeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid intake request payload.", details: parsed.error.flatten() });
    return;
  }
  const { text, audioBase64, audioMimeType, preferredLanguage, citizenName, citizenContact } = parsed.data;
  if (!text?.trim() && !audioBase64) {
    res.status(400).json({ error: "Please provide a text complaint or a voice recording." });
    return;
  }
  if (!isGeminiConfigured()) {
    res.status(503).json({
      error: "GEMINI_API_KEY is not configured. Please verify your API key in Settings > Secrets to run live multilingual intake.",
      code: "GEMINI_NOT_CONFIGURED"
    });
    return;
  }
  try {
    const result = await runIntakeAgent({
      text,
      audioBase64,
      audioMimeType,
      preferredLanguage,
      categories: store.categories,
      citizenName,
      citizenContact
    });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to process complaint with Gemini.";
    console.error("[POST /api/intake/draft]", message);
    res.status(502).json({ error: message });
  }
});
app.post("/api/intake/transcribe", transcribeLimiter, async (req, res) => {
  const TranscribeSchema = z.object({
    audioBase64: z.string().min(10).max(1e7),
    audioMimeType: z.string().min(3).max(120),
    preferredLanguage: z.enum(["en", "hi", "mr"]).optional()
  });
  const parsed = TranscribeSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid voice recording payload." });
    return;
  }
  if (!isGeminiConfigured()) {
    res.status(503).json({
      error: "GEMINI_API_KEY is not configured for server-side voice transcription.",
      code: "GEMINI_NOT_CONFIGURED"
    });
    return;
  }
  try {
    const result = await transcribeVoiceAudio({
      audioBase64: parsed.data.audioBase64,
      audioMimeType: parsed.data.audioMimeType,
      preferredLanguage: parsed.data.preferredLanguage
    });
    res.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to transcribe voice note.";
    console.error("[POST /api/intake/transcribe]", message);
    res.status(502).json({ error: message });
  }
});
app.post("/api/tickets/track", trackLimiter, (req, res) => {
  const parsed = TrackTicketSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Enter both your reference number and private tracking code." });
    return;
  }
  const view = store.trackCitizenTicket(parsed.data.ref_number, parsed.data.tracking_code);
  if (!view) {
    res.status(404).json({
      error: "No matching complaint found for that reference number and tracking code."
    });
    return;
  }
  res.json({ ticket: view });
});
app.post("/api/tickets/confirm", confirmLimiter, async (req, res) => {
  const parsed = ConfirmDraftSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid draft payload.", details: parsed.error.flatten() });
    return;
  }
  const draft = parsed.data.draft;
  const embedding = await generateEmbeddingVector(
    `${draft.raw_text} ${draft.description} ${draft.taluka} ${draft.locality}`,
    2500
  );
  const cat = store.categories.find((c) => c.category_id === draft.category_id) ?? store.categories[0];
  const dept = store.departments.find((d) => d.department_id === cat.department_id) ?? store.departments[0];
  const intakeModel = isGeminiConfigured() ? draft.input_mode === "voice" ? "gemini-helium" : "gemini-3.5-flash-lite" : "deterministic-policy";
  const { ticket, trace, ackMessage, trackingCode } = await store.insertTicketFromDraft(draft, {
    embedding,
    modelName: intakeModel,
    deferLangfuseSync: true
  });
  res.status(201).json({
    ticket: store.toCitizenTicketView(ticket),
    tracking_code: trackingCode,
    ack_message: ackMessage
  });
  const bgTasks = [
    store.syncTraceToLangfuse(trace.trace_id).catch((err) => {
      console.warn("[Langfuse background sync]", err instanceof Error ? err.message : err);
    })
  ];
  if (isGeminiConfigured()) {
    bgTasks.push(
      generateCitizenAckMessage({
        language: ticket.language,
        refNumber: ticket.ref_number,
        departmentName: dept.department_name,
        status: ticket.status,
        slaDays: cat.sla_days,
        isSensitive: ticket.is_sensitive,
        identityHidden: ticket.identity_hidden,
        ragEvidence: ticket.rag_evidence
      }).then((ack) => store.updateNotificationMessage(ticket.ref_number, "whatsapp", ack.message)).catch((err) => {
        console.warn(
          "[gemini-3.5-flash-lite] Background ack skipped:",
          err instanceof Error ? err.message : err
        );
      })
    );
  }
  void Promise.allSettled(bgTasks);
});
app.get("/api/tickets/:ref", requireOfficerAuth, (req, res) => {
  const ticket = store.getTicket(req.params.ref);
  if (!ticket) {
    res.status(404).json({ error: `No grievance found with reference ${req.params.ref}.` });
    return;
  }
  const state = store.getAppState();
  res.json({
    ticket: store.sanitizeTicketForOfficer(ticket),
    trace: state.traces.find((t) => t.trace_id === ticket.trace_id) ?? null,
    audits: state.audit_logs.filter((a) => a.ticket_ref === ticket.ref_number),
    notifications: state.notifications.filter((n) => n.ticket_ref === ticket.ref_number)
  });
});
app.post("/api/tickets/:ref/citizen-action", trackLimiter, async (req, res) => {
  const parsed = CitizenActionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid citizen action payload. Include your private tracking code." });
    return;
  }
  const ticket = store.verifyCitizenOwnership(req.params.ref, parsed.data.tracking_code);
  if (!ticket) {
    res.status(403).json({
      error: "Invalid reference number or private tracking code."
    });
    return;
  }
  const transition = transitionTicketStatus({
    ticket,
    action: parsed.data.action,
    actor: "CITIZEN",
    reason: parsed.data.reason
  });
  if (!transition.ok) {
    res.status(400).json({ error: transition.error });
    return;
  }
  try {
    const updated = store.recordOfficerOrCitizenAction({
      refNumber: ticket.ref_number,
      actor: "CITIZEN",
      actorName: ticket.identity_hidden ? ticket.policy_gate.masked_citizen_id : parsed.data.citizenName || ticket.citizen_display_name,
      nextStatus: transition.nextStatus,
      summary: transition.summary,
      note: parsed.data.reason,
      isDispute: parsed.data.action === "dispute",
      isConfirm: parsed.data.action === "confirm"
    });
    await store.flushPendingSaves();
    res.json({ ticket: store.toCitizenTicketView(updated) });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to persist citizen action.";
    console.error("[POST /api/tickets/:ref/citizen-action]", message);
    res.status(500).json({ error: "Failed to save ticket update to database." });
  }
});
app.post("/api/tickets/:ref/officer-action", requireOfficerAuth, async (req, res) => {
  const parsed = OfficerActionSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid officer action payload." });
    return;
  }
  const ticket = store.getTicket(req.params.ref);
  if (!ticket) {
    res.status(404).json({ error: `Ticket ${req.params.ref} not found.` });
    return;
  }
  const transition = transitionTicketStatus({
    ticket,
    action: parsed.data.action,
    actor: "HUMAN_OFFICER",
    reason: parsed.data.note
  });
  if (!transition.ok) {
    res.status(400).json({ error: transition.error });
    return;
  }
  try {
    const updated = store.recordOfficerOrCitizenAction({
      refNumber: ticket.ref_number,
      actor: "HUMAN_OFFICER",
      actorName: parsed.data.officerName || res.locals.officerEmail || ticket.assigned_officer,
      nextStatus: transition.nextStatus,
      summary: transition.summary,
      note: parsed.data.note
    });
    await store.flushPendingSaves();
    res.json({ ticket: store.sanitizeTicketForOfficer(updated), state: store.getAppState() });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to persist officer action.";
    console.error("[POST /api/tickets/:ref/officer-action]", message);
    res.status(500).json({ error: "Failed to save officer action to database." });
  }
});
app.post("/api/traces/:traceId/sync-langfuse", requireOfficerAuth, async (req, res) => {
  try {
    const trace = await store.syncTraceToLangfuse(req.params.traceId);
    res.json({ trace, state: store.getAppState() });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to sync trace to Langfuse.";
    const status = /not found/i.test(message) ? 404 : /not set|must start with/i.test(message) ? 400 : 502;
    res.status(status).json({ error: message });
  }
});
app.post("/api/reset-demo", requireOfficerAuth, async (_req, res) => {
  try {
    res.json(await store.resetDemoState());
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to reset demo data.";
    console.error("[POST /api/reset-demo]", message);
    res.status(500).json({ error: "Failed to reset database state." });
  }
});
async function startServer() {
  await store.init();
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path2.resolve(process.cwd(), "dist");
    if (fs2.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get("*", (_req, res) => {
        res.sendFile(path2.join(distDir, "index.html"));
      });
    }
  }
  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`JanSetu server listening on http://localhost:${PORT}`);
  });
  const shutdown = async () => {
    server.close();
    await store.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown());
  process.on("SIGINT", () => void shutdown());
}
void startServer();
