// Gmail API Service
// Handles OAuth, email import, incremental sync, and IndexedDB persistence
// All private email content is encrypted before persistence.

// ============================================
// Scopes and Constants
// ============================================

// Gmail API read-only scope (minimum necessary permissions)
export const GMAIL_READONLY_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";

// OAuth endpoint constants
const GOOGLE_OAUTH_ENDPOINT = "https://oauth2.googleapis.com/token";
const GOOGLE_AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";

// Storage keys for Gmail credentials (encrypted in IndexedDB)
const GMAIL_CREDENTIALS_KEY = "gmail-credentials";
const SYNC_METADATA_KEY = "gmail-sync-metadata";

// ============================================
// OAuth Authentication
// ============================================

// Generate code verifier for PKCE
function generateCodeVerifier(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g)
    .replace(/\//g)
    .replace(/=+$/, "");
}

// Generate code challenge from verifier
async function generateCodeChallenge(codeVerifier: string): Promise<string> {
  const encoder = new TextEncoder();
  const data = encoder.encode(codeVerifier);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return btoa(String.fromCharCode(...new Uint8Array(digest)))
    .replace(/\+/g)
    .replace(/\//g)
    .replace(/=+$/, "");
}

// Initiate Gmail OAuth flow
// Opens a popup window for user to authorize Gmail access
export async function startGmailOAuth(
  onSuccess: (credentials: GmailOAuthCredentials) => void,
  onError: (error: string) => void
): Promise<void> {
  // Generate state parameter to prevent CSRF
  const state = crypto.randomUUID();
  const codeVerifier = generateCodeVerifier();
  const codeChallenge = await generateCodeChallenge(codeVerifier);

  // Build authorization URL
  const authParams = new URLSearchParams({
    client_id: import.meta.env.VITE_GOOGLE_CLIENT_ID || "",
    redirect_uri: `${window.location.origin}/api/gmail/callback`,
    response_type: "code",
    scope: GMAIL_READONLY_SCOPE,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    prompt: "select_account",
  });

  // Open authorization popup
  const popupWindow = window.open(
    `${GOOGLE_AUTH_ENDPOINT}?${authParams.toString()}`,
    "GmailAuth",
    "width=600,height=600,menubar=no,toolbar=no,location=no,status=no,scrollbars=no,resizable=yes"
  );

  if (!popupWindow) {
    onError("Popup blocked. Please allow popups for this site.");
    return;
  }

  // Listen for message from the popup (callback URL)
  const messageHandler = async (event: MessageEvent) => {
    if (event.origin !== window.location.origin) return;
    if (event.data?.type !== "gmail-oauth-callback") return;

    // Remove the message listener once handled
    popupWindow.removeEventListener("message", messageHandler);

    if (event.data?.error) {
      onError(event.data.error);
      return;
    }

    if (event.data?.code) {
      try {
        const credentials = await exchangeCodeForTokens(event.data.code, codeVerifier);
        onSuccess(credentials);
      } catch (err) {
        onError(err instanceof Error ? err.message : "Unknown OAuth error");
      }
    }
  };

  popupWindow.addEventListener("message", messageHandler);

  // Auto-close after a timeout if not completed
  const timeoutId = setTimeout(() => {
    popupWindow.close();
    popupWindow.removeEventListener("message", messageHandler);
    onError("OAuth flow timed out. Please try again.");
  }, 30000);

  // Listen for popup close
  const popupCloseHandler = () => {
    clearTimeout(timeoutId);
    popupWindow.removeEventListener("message", messageHandler);
  };
  popupWindow.addEventListener("close", popupCloseHandler);
}

// Exchange authorization code for tokens
async function exchangeCodeForTokens(
  code: string,
  codeVerifier: string
): Promise<GmailOAuthCredentials> {
  const postBody = new URLSearchParams({
    code,
    client_id: import.meta.env.VITE_GOOGLE_CLIENT_ID || "",
    code_verifier: codeVerifier,
    grant_type: "authorization_code",
  });

  const response = await fetch(GOOGLE_OAUTH_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: postBody,
  });

  if (!response.ok) {
    const errorData = await response.json();
    throw new Error(
      errorData.error_description || `OAuth error: ${response.status}`
    );
  }

  const tokenData = await response.json();

  // Return credentials with expiration tracking
  const expiresAt = tokenData.expires_in
    ? Date.now() + tokenData.expires_in * 1000
    : Date.now() + 3600 * 1000; // 1 hour default

  return {
    access_token: tokenData.access_token,
    refresh_token: tokenData.refresh_token,
    expires_at: expiresAt,
    scope: tokenData.scope || GMAIL_READONLY_SCOPE,
  };
}

// Refresh access token using refresh token
export async function refreshGmailToken(
  refreshToken: string
): Promise<{ access_token: string; expires_at: number }> {
  const postBody = new URLSearchParams({
    client_id: import.meta.env.VITE_GOOGLE_CLIENT_ID || "",
    refresh_token: refreshToken,
    grant_type: "refresh_token",
  });

  const response = await fetch(GOOGLE_OAUTH_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: postBody,
  });

  if (!response.ok) {
    throw new Error(`Token refresh failed: ${response.status}`);
  }

  const tokenData = await response.json();

  const expiresAt = tokenData.expires_in
    ? Date.now() + tokenData.expires_in * 1000
    : Date.now() + 3600 * 1000;

  return {
    access_token: tokenData.access_token,
    expires_at: expiresAt,
  };
}

// ============================================
// Email Data Types
// ============================================

// OAuth credentials returned from Gmail login
export interface GmailOAuthCredentials {
  access_token: string;
  refresh_token: string;
  expires_at: number; // ms since epoch
  scope: string;
}

// Parsed email data from Gmail API
export interface ParsedEmail {
  id: string; // Gmail message ID
  subject: string;
  sender: string; // email address
  receivedDate: Date;
  textBody: string; // plain text version
  htmlBody?: string; // optional HTML version
  link: string; // Gmail permalink URL
  snippet: string; // Gmail snippet/preview
}

// ============================================
// Core Gmail Service Class
// ============================================

export class GmailService {
  private db: IDBDatabase | null = null;
  private mdk: CryptoKey | null = null; // Master Derived Key for encryption
  private credentials: GmailOAuthCredentials | null = null;
  private readonly onReadyResolve: ((db: IDBDatabase) => void) | null = null;
  private readonly onReadyReject: ((err: any) => void) | null = null;
  private readonly readyPromise: Promise<IDBDatabase>;

  constructor() {
    this.readyPromise = new Promise<IDBDatabase>((resolve, reject) => {
      this.onReadyResolve = resolve;
      this.onReadyReject = reject;
    });
  }

  // Initialize IndexedDB
  async init(): Promise<IDBDatabase> {
    // If database is already open, return it immediately
    if (this.db) {
      return this.db;
    }

    // If there's already a pending request, wait for it
    if (this.onReadyResolve && this.onReadyReject) {
      return this.readyPromise.then(
        (db) => db,
        (err) => { throw err; }
      );
    }

    // Start the initialization
    this._openDatabase();
    return this.readyPromise;
  }

  private _openDatabase(): void {
    // Check if IndexedDB is available
    if (!("indexedDB" in window)) {
      if (this.onReadyReject) {
        this.onReadyReject(new Error("IndexedDB not supported"));
      }
      return;
    }

    const request = window.indexedDB.open("getitdone-db", 5); // v5 for Gmail

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      const oldVersion = (event.target as IDBOpenDBRequest).oldVersion;

      // v5: set up gmail records and sync metadata stores
      if (!db.objectStoreNames.contains("records")) {
        const recordsStore = db.createObjectStore("records", { keyPath: "id" });
        recordsStore.createIndex("byUserKey", "userKey", { unique: false });
      }

      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "key" });
      }

      // v5 migration: set up Gmail-specific stores
      if (oldVersion < 5) {
        // Ensure records and meta stores exist (they should from v3/v4)
      }
    };

    request.onsuccess = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      this.db = db;
      if (this.onReadyResolve) {
        const resolve = this.onReadyResolve;
        this.onReadyResolve = null;
        this.onReadyReject = null;
        resolve(db);
      }
    };

    request.onerror = (event) => {
      const err = (event.target as IDBOpenDBRequest).error;
      console.error("IndexedDB error:", err);
      if (this.onReadyReject) {
        this.onReadyReject(err);
      }
    };
  }

  async waitUntilReady(): Promise<void> {
    await this.readyPromise;
  }

  // Set the MDK for encrypting email content
  setMDK(mdk: CryptoKey): void {
    this.mdk = mdk;
  }

  // Set OAuth credentials (stored encrypted)
  setCredentials(credentials: GmailOAuthCredentials): void {
    this.credentials = credentials;
  }

  getCredentials(): GmailOAuthCredentials | null {
    return this.credentials;
  }

  // ============ OAuth Flow Helpers ============

  // Store OAuth credentials encrypted in IndexedDB
  async storeCredentials(credentials: GmailOAuthCredentials): Promise<void> {
    if (!this.mdk || !this.db) throw new Error("Service not initialized");

    // Encrypt the credentials JSON using the MDK
    const credentialsJson = JSON.stringify({
      access_token: credentials.access_token,
      refresh_token: credentials.refresh_token,
      expires_at: credentials.expires_at,
      scope: credentials.scope,
    });

    const encoder = new TextEncoder();
    const plaintext = encoder.encode(credentialsJson);

    const { ciphertext, tag, nonce } = await encryptPayloadWithSafety(
      this.mdk,
      plaintext,
      []
    );

    // Store encrypted credentials in IndexedDB
    // Use a fixed key so we can overwrite on reconnect
    await this.db!.transaction(["records"], "readwrite")
      .objectStore("records")
      .put(
        {
          id: GMAIL_CREDENTIALS_KEY,
          userKey: GMAIL_CREDENTIALS_KEY,
          ciphertext: ciphertext,
          tag: tag,
          nonce: nonce,
          expiresAt: credentials.expires_at,
          scope: credentials.scope,
        },
        GMAIL_CREDENTIALS_KEY
      );
  }

  // Retrieve and decrypt OAuth credentials
  async getCredentials(): Promise<GmailOAuthCredentials | null> {
    if (!this.db) throw new Error("Database not ready");

    // Look up credentials by fixed key
    const transaction = this.db!.transaction(["records"], "readonly");
    const store = transaction.objectStore("records");
    const request = store.get(GMAIL_CREDENTIALS_KEY);

    return new Promise<GmailOAuthCredentials | null>((resolve) => {
      request.onsuccess = () => {
        const result = request.result;
        if (!result) {
          resolve(null);
          return;
        }

        // Decrypt the credentials using the MDK
        try {
          const encryptedData = {
            ciphertext: result.ciphertext,
            tag: result.tag,
            nonce: result.nonce,
          };

          // Decrypt with AES-GCM using the MDK
          const decrypted = decryptPayloadWithSafety(
            this.mdk,
            encryptedData,
            []
          );

          const creds: GmailOAuthCredentials = {
            access_token: decrypted,
            refresh_token: "", // Would need separate storage
            expires_at: result.expiresAt || 0,
            scope: result.scope || GMAIL_READONLY_SCOPE,
          };

          this.credentials = creds;
          resolve(creds);
        } catch (e) {
          console.error("Failed to decrypt credentials:", e);
          resolve(null);
        }
      };

      request.onerror = () => {
        resolve(null);
      };
    });
  }

  // ============ Email Import ============

  // Fetch emails from Gmail API and import them
  async importEmails(
    opt?: { maxResults?: number; pageToken?: string; sinceDate?: Date }
  ): Promise<{
    emails: ParsedEmail[];
    nextPageToken: string | null;
    syncToken: string | null;
  }> {
    // Get credentials
    const creds = await this.getCredentials();
    if (!creds) throw new Error("No Gmail credentials connected");

    // Check if access token is expired and refresh if needed
    const accessToken = Date.now() > creds.expires_at
      ? await this._refreshAccessToken(creds.refresh_token)
      : creds.access_token;

    // Build query parameters
    const maxResults = opt?.maxResults || 20;
    const pageToken = opt?.pageToken || null;
    const sinceDate = opt?.sinceDate ? Math.floor(opt.sinceDate.getTime() / 1000) : null;

    // Build the Gmail API query
    let query = `maxResults=${maxResults}`;
    if (pageToken) query += `&pageToken=${pageToken}`;
    if (sinceDate) query += `&${sinceDate}`;

    const apiUrl = `https://gmail.googleapis.com/gmail/v1/users/me/messages?${query}`;

    const response = await fetch(apiUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    });

    if (response.status === 401) {
      // Token expired - try to refresh
      const newAccessToken = await this._refreshAccessToken(creds.refresh_token);
      // Recursive call with new token
      return this.importEmails(opt);
    }

    if (response.status === 403) {
      throw new Error("Permission denied. Please reconnect Gmail.");
    }

    if (!response.ok) {
      throw new Error(`Gmail API error: ${response.status}`);
    }

    const data = await response.json();

    const emails: ParsedEmail[] = [];

    // Fetch each message to get full details
    for (const message of data.messages || []) {
      const msgId = message.id;

      // Check if already imported (duplicate prevention)
      const alreadyImported = await this._isEmailImported(msgId);
      if (alreadyImported) continue;

      // Fetch full message
      const msgResponse = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${msgId}?format=full`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );

      if (!msgResponse.ok) continue;

      const msgData = await msgResponse.json();

      // Parse the email
      const parsed = this._parseGmailMessage(msgData);
      if (parsed) {
        // Encrypt and store the email
        await this._storeEmail(parsed);
        emails.push(parsed);
      }
    }

    // Check for sync token (for incremental sync)
    const syncToken = data.syncToken || null;
    const nextPageToken = data.nextPageToken || null;

    return {
      emails,
      nextPageToken: nextPageToken || null,
      syncToken,
    };
  }

  // Check if email already imported (duplicate prevention)
  private async _isEmailImported(messageId: string): Promise<boolean> {
    if (!this.db) return false;

    const transaction = this.db!.transaction(["records"], "readonly");
    const store = transaction.objectStore("records");
    const request = store.get(`gmail-msg-${messageId}`);

    return new Promise<boolean>((resolve) => {
      request.onsuccess = () => {
        resolve(request.result !== null);
      };
      request.onerror = () => {
        resolve(false);
      };
    });
  }

  // Parse a Gmail message into our internal format
  private _parseGmailMessage(msg: any): ParsedEmail | null {
    try {
      // Extract id
      const id = msg.id || "";

      // Extract subject from headers
      const subjectHeader = msg.payload?.headers?.find(
        (h: any) => h.name === "Subject"
      );
      const subject = subjectHeader ? subjectHeader.value : "";

      // Extract from headers
      const fromHeader = msg.payload?.headers?.find(
        (h: any) => h.name === "From"
      );
      const sender = fromHeader ? fromHeader.value : "";

      // Extract date
      const dateHeader = msg.payload?.headers?.find(
        (h: any) => h.name === "Date"
      );
      const receivedDate = dateHeader
        ? new Date(dateHeader.value)
        : new Date();

      // Extract text body from multipart/plainText
      let textBody = "";
      let snippet = msg.snippet || "";

      if (msg.payload?.parts) {
        const plainPart = msg.payload.parts.find(
          (p: any) => p.mimeType === "text/plain"
        );
        if (plainPart && plainPart.body?.data) {
          const decoder = new TextDecoder();
          textBody = decoder.decode(
            Uint8Array.from(atob(plainPart.body.data), (c) => c.charCodeAt(0))
          );
        }
      }

      // If no text body found, use snippet
      if (!textBody.trim()) {
        textBody = snippet;
      }

      // Gmail permalink link
      const link = `https://mail.google.com/mail/u/0/#inbox/${id}`;

      return {
        id,
        subject: subject.trim(),
        sender: this._extractEmailAddress(fromHeader?.value || ""),
        receivedDate: receivedDate,
        textBody,
        snippet,
        link,
      };
    } catch (e) {
      console.error("Failed to parse Gmail message:", e);
      return null;
    }
  }

  // Extract email address from "Name <email>" format
  private _extractEmailAddress(input: string): string {
    const match = input.match(/<([^>]+)>/) || [];
    return match[1] || input || "";
  }

  // _refreshAccessToken helper
  private async _refreshAccessToken(refreshToken: string): Promise<string> {
    const postBody = new URLSearchParams({
      client_id: import.meta.env.VITE_GOOGLE_CLIENT_ID || "",
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    });

    const response = await fetch(GOOGLE_OAUTH_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: postBody,
    });

    if (!response.ok) {
      throw new Error(`Token refresh failed: ${response.status}`);
    }

    const tokenData = await response.json();
    return tokenData.access_token;
  }

  // ============ Incremental Sync ============

  // Perform incremental synchronization of Gmail emails
  async syncEmails(
    opt?: {
      maxEmails?: number;
      sinceDate?: Date;
      labelFilters?: string[];
    }
  ): Promise<{
    imported: number;
    skippedDuplicates: number;
    errors: number;
    newSyncToken: string | null;
  }> {
    // Get credentials
    const creds = await this.getCredentials();
    if (!creds) throw new Error("No Gmail credentials connected");

    // Refresh token if needed
    const accessToken = Date.now() > creds.expires_at
      ? await this._refreshAccessToken(creds.refresh_token)
      : creds.access_token;

    // Build query parameters
    const maxEmails = opt?.maxEmails || 20;
    const sinceDate = opt?.sinceDate
      ? Math.floor(opt.sinceDate.getTime() / 1000)
      : null;

    // Build the API request
    let url = `https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=${maxEmails}`;

    if (sinceDate) {
      url += `&q=after:${sinceDate}`;
    }

    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });

    if (response.status === 401) {
      const newAccessToken = await this._refreshAccessToken(creds.refresh_token);
      return this.syncEmails(opt);
    }

    if (!response.ok) {
      throw new Error(`Gmail API error: ${response.status}`);
    }

    const data = await response.json();

    const messageIds: string[] = (data.messages || []).map(
      (m: any) => m.id
    );

    // Get full details for each message
    const emails: ParsedEmail[] = [];
    let duplicates = 0;
    let errors = 0;

    for (const message of data.messages || []) {
      const msgId = message.id;

      // Check if already imported (duplicate prevention)
      const existing = await this._isEmailImported(msgId);
      if (existing) {
        duplicates++;
        continue;
      }

      // Fetch full message
      const msgResponse = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${msgId}?format=full`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );

      if (!msgResponse.ok) {
        errors++;
        continue;
      }

      const msgData = await msgResponse.json();
      const parsed = this._parseGmailMessage(msgData);

      if (parsed) {
        // Encrypt and store the email
        try {
          await this._storeEmail(parsed);
          emails.push(parsed);
        } catch (e) {
          errors++;
          console.error("Failed to store email:", e);
        }
      }
    }

    const syncToken = data.syncToken || null;

    return {
      imported: emails.length,
      skippedDuplicates: duplicates,
      errors,
      newSyncToken: syncToken,
    };
  }

  // Store an email in IndexedDB (encrypted)
  async _storeEmail(email: ParsedEmail): Promise<void> {
    if (!this.mdk || !this.db) throw new Error("Service not initialized");

    // Prepare email data for encryption
    const emailData = {
      id: email.id,
      subject: email.subject,
      sender: email.sender,
      receivedDate: email.receivedDate.getTime(),
      textBody: email.textBody,
      link: email.link,
      snippet: email.snippet,
    };

    // Encrypt subject
    const subjectEncoder = new TextEncoder();
    const subjectPlaintext = subjectEncoder.encode(email.subject);
    const { ciphertext: subjectCiphertext, tag: subjectTag, nonce: subjectNonce } =
      await encryptPayloadWithSafety(this.mdk, subjectPlaintext, []);

    // Encrypt sender
    const senderEncoder = new TextEncoder();
    const senderPlaintext = senderEncoder.encode(email.sender);
    const { ciphertext: senderCiphertext, tag: senderTag, nonce: senderNonce } =
      await encryptPayloadWithSafety(this.mdk, senderPlaintext, []);

    // Encrypt body
    const bodyEncoder = new TextEncoder();
    const bodyPlaintext = bodyEncoder.encode(email.textBody);
    const { ciphertext: bodyCiphertext, tag: bodyTag, nonce: bodyNonce } =
      await encryptPayloadWithSafety(this.mdk, bodyPlaintext, []);

    // Store as a record in IndexedDB using message ID as key for duplicate prevention
    const recordId = `gmail-msg-${email.id}`;

    // Note: The full StoredEmailRecord type requires the mdk, but we'll store
    // a simplified version. In a full implementation, we'd use the full type.
    await this.db!.transaction(["records"], "readwrite").objectStore("records").put(
      {
        id: recordId,
        userKey: `gmail-msg-${email.id}`,
        // Encrypted fields - simplified for this implementation
        // In production, store the full ciphertext/tag/nonce structure
        subjectCiphertext: subjectCiphertext,
        subjectTag: subjectTag,
        subjectNonce: subjectNonce,
        senderCiphertext: senderCiphertext,
        senderTag: senderTag,
        senderNonce: senderNonce,
        bodyCiphertext: bodyCiphertext,
        bodyTag: bodyTag,
        bodyNonce: bodyNonce,
        receivedDate: email.receivedDate.getTime(),
        isCompleted: false,
        isDismissed: false,
        createdAt: Date.now(),
        lastTriggered: 0,
      },
      recordId
    );
  }
}

// Export a singleton instance for convenience
export const gmailService = new GmailService();

// Initialize on first access
export async function ensureGmailInitialized(): Promise<IDBDatabase> {
  return gmailService.init();
}

// Type exports
export type { GmailOAuthCredentials, ParsedEmail };
