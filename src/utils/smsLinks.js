export const REVIEW_SITE_ORIGIN = 'https://reviewzly.com';

export function buildReviewLink(shortCode) {
  return `${REVIEW_SITE_ORIGIN}/review/${shortCode}`;
}

export function buildOptOutLink(businessId) {
  return `${REVIEW_SITE_ORIGIN}/opt-out?b=${businessId}`;
}

/** Collapse https://https://… mistakes from legacy normalizer runs. */
export function collapseDuplicateProtocols(message) {
  return message.replace(/(?:https:\/\/)+/gi, 'https://');
}

/**
 * Fix legacy reviewzly.com/r/… links only. Never rewrites URLs that already
 * start with https://reviewzly.com/review/
 */
export function normalizeReviewLinksInMessage(message, shortCode) {
  if (!message) return message;

  let result = message;

  if (shortCode) {
    result = result.replace(/\{\{review_link\}\}/gi, buildReviewLink(shortCode));
  }

  // Legacy /r/ slug (with or without protocol)
  result = result.replace(
    /https?:\/\/reviewzly\.com\/r\/([a-zA-Z0-9]+)/gi,
    (_, code) => buildReviewLink(code)
  );
  result = result.replace(
    /(^|[^\w/])reviewzly\.com\/r\/([a-zA-Z0-9]+)/gi,
    (_, pre, code) => `${pre}${buildReviewLink(code)}`
  );

  // Bare domain /review/ without https — do NOT match inside https://reviewzly.com/…
  result = result.replace(
    /(^|[^:/])reviewzly\.com\/review\/([a-zA-Z0-9]+)/gi,
    (_, pre, code) => `${pre}${buildReviewLink(code)}`
  );

  return collapseDuplicateProtocols(result);
}

/**
 * Convert whatever Google link a business pasted (gmb_url) into the direct
 * "write a review" deep link, which opens the review-writing box immediately
 * instead of the listing. Used by the NEW 5-star redirect mode only — the old
 * SMS flow is untouched.
 *
 * Recognised inputs:
 *   - https://search.google.com/local/writereview?placeid=XXXX  (already correct)
 *   - any URL with ?placeid=XXXX / ?place_id=XXXX / ?query_place_id=XXXX
 *
 * If no Place ID can be confidently extracted, the ORIGINAL url is returned
 * unchanged so we never break a working link.
 */
export function toWriteReviewLink(gmbUrl) {
  if (!gmbUrl || typeof gmbUrl !== 'string') return gmbUrl;
  const url = gmbUrl.trim();

  // Already a write-review deep link — leave as-is.
  if (/search\.google\.com\/local\/writereview/i.test(url)) return url;

  // Try to pull a Place ID out of common query params.
  const placeIdMatch = url.match(/[?&](?:placeid|query_place_id|place_id)=([^&#]+)/i);
  if (placeIdMatch && placeIdMatch[1]) {
    return `https://search.google.com/local/writereview?placeid=${placeIdMatch[1]}`;
  }

  // Couldn't parse a Place ID — return the original link untouched.
  return url;
}

export function sanitizeReviewSmsTemplate(template) {
  if (!template) return template;
  return template
    .replace(/https?:\/\/reviewzly\.com\/r\/[a-zA-Z0-9]+/gi, '{{review_link}}')
    .replace(/reviewzly\.com\/r\/[a-zA-Z0-9]+/gi, '{{review_link}}')
    .replace(/https?:\/\/reviewzly\.com\/review\/[a-zA-Z0-9]+/gi, '{{review_link}}')
    .replace(/reviewzly\.com\/review\/[a-zA-Z0-9]+/gi, '{{review_link}}');
}
