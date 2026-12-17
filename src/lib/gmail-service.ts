"use client";

/*
 * Gmail (read-only) integration.
 *
 * OAuth choice
 *   Scope: ONLY https://www.googleapis.com/auth/gmail.readonly.
 *   Flow:  OAuth 2.0 "implicit" redirect flow (response_type=token) with a random
 *          `state` check, redirecting to <origin>/gmail/callback.
 *   Why:   the authorization-code + PKCE flow cannot be completed from a pure
 *          browser client with a Google "Web application" client: Google's token
 *          endpoint still demands a client_secret, and a secret must never be
 *          embedded in browser code. The implicit flow needs no secret and no
 *          third-party script. Trade-offs: access tokens last ~1 hour and there is
 *          no refresh token, so when the token expires (or access is revoked) the
 *          UI shows "Reconnect" (a one-click re-consent). If you later add a tiny
 *          backend holding the secret, swap in code+PKCE here.
 *   Storage: tokens are encrypted with the vault session
 *          (session.encryptJSON(tokens, 'gmail-token')) and stored in the IndexedDB
 *          meta store under 'gmail-token'. Only the short-lived `state` lives in
 *          sessionStorage.
 *
 * Google Cloud Console setup
 *   1. Create a project, enable the "Gmail API".
 *   2. OAuth consent screen: add scope gmail.readonly (add yourself as test user
 *      while the app is in "Testing").
 *   3. Credentials -> Create OAuth client ID -> type "Web application".
 *      Authorized redirect URI: <origin>/gmail/callback
 *      (e.g. http://localhost:3000/gmail/callback). Authorized JS origin: <origin>.
 *   4. Put the client ID in NEXT_PUBLIC_GOOGLE_CLIENT_ID (.env.local).
 */

import type { CryptoSession } from "./crypto-service";
import { indexedDBPersistence } from "./indexeddb-persistence";
import { getItem, putItem, type EmailPayload } from "./vault";

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
export const GMAIL_TOKEN_META = "gmail-token";
export const GMAIL_TOKEN_CONTEXT = "gmail-token";
const STATE_KEY = "gmail-oauth-state";
const API = "https://gmail.googleapis.com/gmail/v1/users/me";

export interface GmailTokens {
  accessToken: string;
  /** epoch ms */
  expiresAt: number;
  scope: string;
  connectedAt: number;
}

export class GmailAuthError extends Error {
  constructor(message = "Gmail access expired or was revoked. Please reconnect.") {
    super(message);
    this.name = "GmailAuthError";
  }
}

export function getClientId(): string | null {
  const id = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID;
  return id && id.trim() ? id.trim() : null;
}

export function isGmailConfigured(): boolean {
  return getClientId() !== null;
}

// ---------- pure parsing helpers (exported for tests) ----------

export interface GmailHeader { name: string; value: string }
export interface GmailPart {
  mimeType?: string;
  filename?: string;
  headers?: GmailHeader[];
  body?: { size?: number; data?: string; attachmentId?: string };
  parts?: GmailPart[];
}
export interface GmailMessage {
  id: string;
  threadId: string;
  snippet?: string;
  internalDate?: string;
  payload?: GmailPart;
}

/** Decode Gmail's base64url (RFC 4648 §5) into a UTF-8 string. */
export function decodeBase64Url(data: string): string {
  if (!data) return "";
  let b64 = data.replace(/-/g, "+").replace(/_/g, "/");
  while (b64.length % 4) b64 += "=";
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder("utf-8").decode(bytes);
}

/** Case-insensitive header lookup. */
export function getHeader(headers: GmailHeader[] | undefined, name: string): string {
  const lower = name.toLowerCase();
  return headers?.find((h) => h.name.toLowerCase() === lower)?.value.trim() ?? "";
}

const ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'",
};

/** Strip HTML to readable plain text. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const code = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        if (e === "#39") return "'";
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function findPart(part: GmailPart | undefined, mime: string): string | null {
  if (!part) return null;
  if (part.mimeType === mime && part.body?.data && !part.filename) return decodeBase64Url(part.body.data);
  for (const p of part.parts ?? []) {
    const found = findPart(p, mime);
    if (found !== null) return found;
  }
  return null;
}

/** Extract readable body: prefer text/plain, fall back to stripped text/html. */
export function extractBody(payload: GmailPart | undefined): string {
  if (!payload) return "";
  const plain = findPart(payload, "text/plain");
  if (plain && plain.trim()) return plain.trim();
  const html = findPart(payload, "text/html");
  if (html && html.trim()) return htmlToText(html);
  return "";
}

export function gmailLink(id: string): string {
  return `https://mail.google.com/mail/u/0/#inbox/${id}`;
}

export function emailItemId(gmailId: string): string {
  return `gmail-${gmailId}`;
}

export function parseMessage(msg: GmailMessage, now: number = Date.now()): EmailPayload {
  const h = msg.payload?.headers;
  const headerDate = Date.parse(getHeader(h, "Date"));
  const internal = msg.internalDate ? Number(msg.internalDate) : NaN;
  return {
    gmailId: msg.id,
    threadId: msg.threadId,
    subject: getHeader(h, "Subject") || "(no subject)",
    from: getHeader(h, "From"),
    date: Number.isFinite(internal) ? internal : Number.isFinite(headerDate) ? headerDate : now,
    snippet: htmlToText(msg.snippet ?? ""),
    body: extractBody(msg.payload),
    link: gmailLink(msg.id),
    savedAt: now,
  };
}

// ---------- OAuth ----------

function randomState(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

/** Redirect the browser to Google's consent screen. */
export function startGmailAuth(): void {
  const clientId = getClientId();
  if (!clientId) throw new Error("Gmail not configured");
  const state = randomState();
  sessionStorage.setItem(STATE_KEY, state);
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `${window.location.origin}/gmail/callback`,
    response_type: "token",
    scope: GMAIL_SCOPE,
    state,
    include_granted_scopes: "true",
    prompt: "consent",
  });
  window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
}

/** Parse the callback URL hash, verify state and return tokens (not yet stored). */
export function parseAuthCallback(hash: string, expectedState: string | null, now: number = Date.now()): GmailTokens {
  const p = new URLSearchParams(hash.replace(/^#/, ""));
  const err = p.get("error");
  if (err) throw new Error(err === "access_denied" ? "Gmail access was denied." : `Google error: ${err}`);
  if (!expectedState || p.get("state") !== expectedState) throw new Error("OAuth state mismatch; please try connecting again.");
  const accessToken = p.get("access_token");
  if (!accessToken) throw new Error("Google did not return an access token.");
  const scope = p.get("scope") ?? "";
  if (!scope.split(" ").includes(GMAIL_SCOPE)) throw new Error("Gmail read permission was not granted.");
  const expiresIn = Number(p.get("expires_in") ?? "3600");
  return { accessToken, expiresAt: now + expiresIn * 1000, scope, connectedAt: now };
}

/** Called by the callback page. Verifies state, encrypts and stores tokens. */
export async function completeAuthFromHash(session: CryptoSession, hash: string): Promise<void> {
  const expected = sessionStorage.getItem(STATE_KEY);
  const tokens = parseAuthCallback(hash, expected);
  await saveTokens(session, tokens);
  sessionStorage.removeItem(STATE_KEY);
}

export async function saveTokens(session: CryptoSession, tokens: GmailTokens): Promise<void> {
  const blob = await session.encryptJSON(tokens, GMAIL_TOKEN_CONTEXT);
  await indexedDBPersistence.setMeta(GMAIL_TOKEN_META, blob);
}

export async function loadTokens(session: CryptoSession): Promise<GmailTokens | null> {
  const blob = await indexedDBPersistence.getMeta<Parameters<CryptoSession["decryptJSON"]>[0]>(GMAIL_TOKEN_META);
  if (!blob) return null;
  try {
    return await session.decryptJSON<GmailTokens>(blob, GMAIL_TOKEN_CONTEXT);
  } catch {
    return null;
  }
}

/** Forget the stored tokens and (best effort) revoke them at Google. */
export async function disconnectGmail(session: CryptoSession | null): Promise<void> {
  if (session) {
    const t = await loadTokens(session);
    if (t) {
      try {
        await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t.accessToken)}`, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
        });
      } catch {
        /* offline: still forget locally */
      }
    }
  }
  await indexedDBPersistence.deleteMeta(GMAIL_TOKEN_META);
}

export type GmailStatus = "not-configured" | "disconnected" | "connected" | "expired";

export async function getGmailStatus(session: CryptoSession): Promise<GmailStatus> {
  if (!isGmailConfigured()) return "not-configured";
  const t = await loadTokens(session);
  if (!t) return "disconnected";
  return t.expiresAt - 30_000 <= Date.now() ? "expired" : "connected";
}

// ---------- API ----------

async function gmailFetch<T>(token: string, path: string): Promise<T> {
  const res = await fetch(`${API}/${path}`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401 || res.status === 403) {
    // 403 can also be a disabled API / quota; surface the reason when present.
    let reason = "";
    try {
      reason = ((await res.json()) as { error?: { message?: string } }).error?.message ?? "";
    } catch { /* ignore */ }
    if (res.status === 401 || /insufficient|invalid|expired|revoked/i.test(reason)) throw new GmailAuthError();
    throw new Error(reason || "Gmail request was forbidden (is the Gmail API enabled?)");
  }
  if (!res.ok) throw new Error(`Gmail API error ${res.status}`);
  return (await res.json()) as T;
}

export interface SyncOptions {
  /** Gmail search syntax, e.g. "label:inbox is:unread from:boss" */
  query?: string;
  maxResults?: number;
  onProgress?: (done: number, total: number) => void;
}

export interface SyncResult { fetched: number; skipped: number; total: number }

/** Fetch new messages (skipping ones already stored) and save them encrypted. */
export async function syncGmail(session: CryptoSession, opts: SyncOptions = {}): Promise<SyncResult> {
  const tokens = await loadTokens(session);
  if (!tokens) throw new GmailAuthError("Gmail is not connected.");
  if (tokens.expiresAt - 30_000 <= Date.now()) throw new GmailAuthError();
  const max = Math.min(Math.max(opts.maxResults ?? 25, 1), 100);
  const params = new URLSearchParams({ maxResults: String(max) });
  if (opts.query?.trim()) params.set("q", opts.query.trim());

  const list = await gmailFetch<{ messages?: { id: string; threadId: string }[] }>(tokens.accessToken, `messages?${params}`);
  const ids = list.messages ?? [];
  let fetched = 0;
  let skipped = 0;
  opts.onProgress?.(0, ids.length);
  for (let i = 0; i < ids.length; i++) {
    const { id } = ids[i];
    let existing: unknown = null;
    try {
      existing = await getItem(session, "email", emailItemId(id));
    } catch { /* undecryptable: refetch and overwrite */ }
    if (existing) {
      skipped++;
    } else {
      const msg = await gmailFetch<GmailMessage>(tokens.accessToken, `messages/${encodeURIComponent(id)}?format=full`);
      await putItem(session, "email", emailItemId(id), parseMessage(msg));
      fetched++;
    }
    opts.onProgress?.(i + 1, ids.length);
  }
  return { fetched, skipped, total: ids.length };
}
