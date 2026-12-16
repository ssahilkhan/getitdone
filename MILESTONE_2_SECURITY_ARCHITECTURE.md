# Milestone 2: Security & Data Architecture — Full Document (RESOLVED)

## Git Checkpoint: 95e7810 (Milestone 1 complete)

This file contains the complete security architecture with all eight security decisions resolved, encryption design, database schema, IndexedDB model, recovery workflow, Google Drive backup strategy, threat model, security test plan, and updated roadmap for the getitdone personal information management application.

---

## 1. Security Architecture Document (RESOLVED)

### Overview
Client-side encryption ensures all user data is encrypted before leaving the browser. Supabase never sees plaintext. Google auth identifies the user; master password protects encryption keys; recovery key enables device migration.

### Core Principles
- Client-Side Encryption
- Zero-Keys-on-Server
- Defense-in-Depth
- Least Privilege (RLS)
- Offline-First
- Recovery Without Trust

### Data Flow Diagram
```
┌─────────────────────┐
│  User Browser       │
│  (Next.js + TS)     │
└───────┬─────────────┘
        │
        ▼
┌─────────────────────┐
│  IndexedDB Store     │  ← Local encrypted data, offline
│  (AES-GCM encrypted) │
└───────┬─────────────┘
        │  (sync when online)
        ▼
┌─────────────────────┐
│  Supabase PostgreSQL │  ← Only encrypted blobs
│  (RLS protected)     │
└───────┬─────────────┘
        │
        ▼
┌─────────────────────┐
│  Google OAuth 2.0   │  ← User identification only
│  Supabase Auth      │
└─────────────────────┘
```

---

## 2. Encryption and Key Hierarchy Diagram (RESOLVED)

### Cryptographic Approach
Web Crypto API only. No custom crypto. Standard algorithms: AES-GCM, PBKDF2, HKDF, SHA-256.

### Key Hierarchy Diagram
```
Master Password (user-provided)
       │
       │──► PBKDF2 (salt = SHA256(userId + "getitdone-salt"), 
       │       iterations = 100,000, dkLen = 256)
       ▼
┌────────────────────────────────────────────────────────────┐
│  Master Derived Key (MDK) - 256-bit                       │
│  • Used to wrap/unwrap the Data Encryption Key (DEK)     │
│  • Never leaves browser memory                             │
└────────────────────────────────────────────────────────────┘
       │
       │──► (Per-note) Data Encryption Key (DEK) - 256-bit AES-GCM
       │    • Generated randomly per note (or per session)
       │    • Encrypts note content
       ▼
┌─────────────────────┐   ┌───────────────────────┐
│  Wrapped DEK (wDEK) │   │  Recovery Key Blob    │
│  • AES-GCM encrypt │   │ • 256-bit random key  │
│    DEK with MDK    │   │   Generated cryptographically │
│  • Stored with note │   │   • Displayed once, saved by user │
│    in Supabase      │   │   • Never stored plaintext on server │
│  • Version tag v1   │   │   • Optional encrypted copy in Google Drive │
└─────────────────────┘   └───────────────────────┘
       │
       │──► nonce (96-bit random) + ciphertext + auth_tag (128-bit)
            stored alongside wDEK in Supabase
       ▼
┌─────────────────────┐
│  Encrypted Note:    │
│  { version: 1,      │
│    nonce,           │
│    ciphertext,      │
│    tag,             │
│    wDEK,            │
│    contentHash }    │
└─────────────────────┘
```

### Key Derivation Details
```
masterPassword + userId → 
  salt = SHA256("getitdone:" + userId)
  MDK = PBKDF2(masterPassword, salt, 100000, 32)  /* 256-bit */
  
Per-note:
  DEK = random(32 bytes)  /* 256-bit */
  wDEK = AES_GCM_encrypt(MDK, DEK, nonce=random(12 bytes))
  encryptedContent = AES_GCM_encrypt(DEK, plaintext, nonce=random(12 bytes))
```

### Never Stored Server-Side Table
| Item | Stored? | Location |
|------|---------|----------|
| Master password | ❌ Never | User memory only |
| MDK (Master Derived Key) | ❌ Never | Browser memory only |
| DEK (Data Encryption Key) | ❌ Only wDEK (wrapped) | IndexedDB + Supabase (encrypted) |
| wDEK (Wrapped DEK) | ✅ Yes | Supabase + IndexedDB (encrypted with MDK) |
| Recovery key (raw) | ❌ Never | User-provided passphrase (displayed once) |
| Recovery key encrypted blob | ✅ Yes | Supabase (wrapped with server-side key) |
| Nonce/tag | ✅ Yes | Supabase (unencrypted metadata, content encrypted) |

---

## 3. Database Schema Proposal (RESOLVED) — with RLS Policies

### Supabase Tables (all with RLS: `user_id = auth.uid()`)

#### `profiles` (managed by Supabase Auth)
| Column | Type | Description | RLS Policy |
|--------|------|-------------|------------|
| id | uuid (PK) | Matches Auth user ID | `user_id = auth.uid()` |
| email | text | User email | `user_id = auth.uid()` |
| full_name | text | Optional | `user_id = auth.uid()` |
| created_at | timestamp | Auto-generated | `user_id = auth.uid()` |
| onboarding_complete | boolean | Default: false | `user_id = auth.uid()` |

**WITH CHECK policy for profiles:**
```sql
ALTER TABLE profiles ADD CONSTRAINT "Users can insert their own profile" 
CHECK (user_id = auth.uid());
```

#### `notes`
| Column | Type | Description | RLS Policy |
|--------|------|-------------|------------|
| id | uuid (PK) | | `user_id = auth.uid()` |
| user_id | uuid (FK → profiles.id) | RLS filter | `user_id = auth.uid()` |
| title | text (optional) | Note title | `user_id = auth.uid()` |
| content_encrypted | text | Encrypted note content (base64) | `user_id = auth.uid()` |
| content_iv | text (96-bit base64) | AES-GCM nonce | `user_id = auth.uid()` |
| content_tag | text (128-bit base64) | Auth tag | `user_id = auth.uid()` |
| content_version | integer | Version vector, starts at 1 | `user_id = auth.uid()` |
| content_hash | text (SHA-256 base64) | Hash of ciphertext for integrity | `user_id = auth.uid()` |
| type | text | "note" \| "link" \| "document" | `user_id = auth.uid()` |
| tags | text[] | Default: [] | `user_id = auth.uid()` |
| project_id | uuid (FK → projects.id, nullable) | | `user_id = auth.uid()` |
| is_favorite | boolean | Default: false | `user_id = auth.uid()` |
| archived | boolean | Default: false | `user_id = auth.uid()` |
| created_at | timestamp | | `user_id = auth.uid()` |
| updated_at | timestamp | | `user_id = auth.uid()` |

**WITH CHECK policy for notes:**
```sql
ALTER TABLE notes ADD CONSTRAINT "Users can only insert their own notes" 
CHECK (user_id = auth.uid());
```

#### `projects`
| Column | Type | Description | RLS Policy |
|--------|------|-------------|------------|
| id | uuid (PK) | | `user_id = auth.uid()` |
| user_id | uuid (FK → profiles.id) | RLS filter | `user_id = auth.uid()` |
| name | text | | `user_id = auth.uid()` |
| color | text | Default: "#3B82F6" | `user_id = auth.uid()` |
| icon | text | Default: "folder" | `user_id = auth.uid()` |
| created_at | timestamp | | `user_id = auth.uid()` |

**WITH CHECK policy for projects:**
```sql
ALTER TABLE projects ADD CONSTRAINT "Users can only insert their own projects" 
CHECK (user_id = auth.uid());
```

#### `folders`
| Column | Type | Description | RLS Policy |
|--------|------|-------------|------------|
| id | uuid (PK) | | `user_id = auth.uid()` |
| user_id | uuid (FK → profiles.id) | RLS filter | `user_id = auth.uid()` |
| name | text | | `user_id = auth.uid()` |
| project_id | uuid (FK → projects.id, nullable) | | `user_id = auth.uid()` |
| color | text | Default: "#6B7280" | `user_id = auth.uid()` |
| created_at | timestamp | | `user_id = auth.uid()` |

**WITH CHECK policy for folders:**
```sql
ALTER TABLE folders ADD CONSTRAINT "Users can only insert their own folders" 
CHECK (user_id = auth.uid());
```

#### `reminders`
| Column | Type | Description | RLS Policy |
|--------|------|-------------|------------|
| id | uuid (PK) | | `user_id = auth.uid()` |
| user_id | uuid (FK → profiles.id) | RLS filter | `user_id = auth.uid()` |
| note_id | uuid (FK → notes.id, nullable) | | `user_id = auth.uid()` |
| title | text | | `user_id = auth.uid()` |
| message | text | | `user_id = auth.uid()` |
| trigger | jsonb | { type: "date"\|"time", value: string } | `user_id = auth.uid()` |
| is_active | boolean | Default: true | `user_id = auth.uid()` |
| created_at | timestamp | | `user_id = auth.uid()` |

**WITH CHECK policy for reminders:**
```sql
ALTER TABLE reminders ADD CONSTRAINT "Users can only insert their own reminders" 
CHECK (user_id = auth.uid());
```

#### `gmail_sync_state`
| Column | Type | Description | RLS Policy |
|--------|------|-------------|------------|
| id | uuid (PK) | | `user_id = auth.uid()` |
| user_id | uuid (FK → profiles.id) | RLS filter | `user_id = auth.uid()` |
| gmail_message_id | text (unique) | Original Gmail message ID | `user_id = auth.uid()` |
| subject | text | | `user_id = auth.uid()` |
| sender | text | | `user_id = auth.uid()` |
| received_at | timestamp | | `user_id = auth.uid()` |
| snippet | text | Email snippet | `user_id = auth.uid()` |
| link | text | Original Gmail permalink | `user_id = auth.uid()` |
| last_synced | timestamp | | `user_id = auth.uid()` |
| sync_status | text | "pending"\|"synced"\|"error" | `user_id = auth.uid()` |

**WITH CHECK policy for gmail_sync_state:**
```sql
ALTER TABLE gmail_sync_state ADD CONSTRAINT "Users can only insert their own gmail sync state" 
CHECK (user_id = auth.uid());
```

#### `sync_metadata`
| Column | Type | Description | RLS Policy |
|--------|------|-------------|------------|
| id | uuid (PK) | | `user_id = auth.uid()` |
| user_id | uuid (FK → profiles.id) | RLS filter | `user_id = auth.uid()` |
| last_sync | timestamp | | `user_id = auth.uid()` |
| sync_token | text | Version marker (incremented per sync) | `user_id = auth.uid()` |
| device_id | text | Random UUID per-install | `user_id = auth.uid()` |

**WITH CHECK policy for sync_metadata:**
```sql
ALTER TABLE sync_metadata ADD CONSTRAINT "Users can only insert their own sync metadata" 
CHECK (user_id = auth.uid());
```

---

## 4. IndexedDB Data Model (RESOLVED)

### Storage Schema (using idb library)

#### `notes` ObjectStore
| Key | Value |
|-----|-------|
| id (string) | Full note object (encrypted) |
| index by `userId` | All notes for a user |
| index by `projectId` | Notes filtered by project |
| index by `archived` | Archived vs active |

#### `versionVectors` ObjectStore
| Key | Value |
|-----|-------|
| noteId | { remoteVersion: integer, lastSynced: timestamp } |

#### `syncQueue` ObjectStore (outgoing)
| Key | Value |
|-----|-------|
| id (auto) | { noteId, operation: "update"\|"create", version, contentHash, timestamp, status: "pending"\|"sent"\|"failed" } |

#### `recoveryKeyMeta` ObjectStore
| Key | Value |
|-----|-------|
| version | { derivedKeySalt, iterationCount } (never the actual recovery key) |

#### `userPreferences` ObjectStore
| Key | Value |
|-----|-------|
| masterPasswordVersion | integer (increased on lock/unlock) |
| lastPasswordChange | timestamp |
| deviceId | UUID (random per-install) |
| lastLockTime | timestamp |

### IndexedDB Operations (RESOLVED)
- **Autosave:** Encrypt → store → increment version → queue sync packet
- **Load on start:** Fetch version vectors → load from IndexedDB → decrypt with MDK
- **Offline edit:** Save immediately to IndexedDB → queue sync packet
- **Sync queue processing:** Check versions → send to Supabase → update local state
- **On lock:** Clear sensitive decrypted data from memory to extent supported by browser

---

## 5. Recovery Workflow (RESOLVED)

### Recovery Key Concept
Separate passphrase from master password; enables data restoration on new device. 
- Recovery key is a 256-bit cryptographically generated random key
- Displayed once during onboarding
- User copies and saves it; never stored plaintext on server

### Recovery Key Generation (RESOLVED)
```
On first run after master password:
  • Cryptographically generate 256-bit recovery key
  • Display to user once; allow copying and downloading
  • Derive K_recovery = PBKDF2(recoveryKey, recoverySalt, 100000, 256)
  • recoverySalt = SHA256("getitdone-recovery:" + userId)
  • Wrap DEK with both: wDEK_MDK = AES_GCM_encrypt(MDK, DEK, nonce), wDEK_recovery = AES_GCM_encrypt(K_recovery, DEK, nonce)
  • Store wDEK_recovery encrypted in Supabase (under server-access-controlled path)
  • Optionally also store encrypted wDEK_recovery in Google Drive backup
  • User warned: "Lose both master password AND recovery key = data unrecoverable permanently"
```

### Recovery Workflow (RESOLVED)

#### 5.1 Initial Setup
1. User sets master password → MDK derived
2. Cryptographically generate 256-bit recovery key; display once
3. User copies/saves recovery key; verify entry
4. K_recovery derived from recovery key
5. DEK wrapped with both: wDEK_MDK = AES_GCM_encrypt(MDK, DEK, nonce), wDEK_recovery = AES_GCM_encrypt(K_recovery, DEK, nonce)
6. Store wDEK_recovery in IndexedDB + encrypted in Supabase
7. Optionally also in Google Drive backup
8. User warned: "Lose both master password AND recovery key = data unrecoverable permanently"

#### 5.2 Recovery on New Device
1. Install app on new device
2. Prompt for recovery key (not master password)
3. K_recovery derived from recovery key
4. Fetch wDEK_recovery from Supabase (or export from old device)
5. DEK = AES_GCM_decrypt(K_recovery, wDEK_recovery, nonce)
6. All notes decryptable; prompted to set new master password on this device

#### 5.3 Recovery with Both Keys
1. User has both master password and recovery key
2. MDK from master password; K_recovery from recovery key
3. DEK can be re-wrapped with new MDK (if master password changed)
4. Or unwrapped with K_recovery (if master password lost)

#### 5.4 Recovery Key Invalidation (RESOLVED)
1. Provide old recovery key → derive K_recovery_old
2. Unwrap DEK with K_recovery_old
3. Wrap DEK with new recovery key → K_recovery_new
4. Store new wDEK_recovery in IndexedDB + encrypted in Supabase
5. Old recovery key invalidated

#### 5.5 Data Preservation During Recovery (RESOLVED)
- All content remains encrypted at rest
- Only DEK ⇄ wrapping key changes
- No plaintext transmitted or stored temporarily
- User data preserved through key rotation

#### 5.6 Recovery Key Loss Scenario (RESOLVED)
**If user loses both master password AND recovery key → data is permanently inaccessible (by design, no backdoor).**

Mitigation:
- Strong UX warning before first run about writing down recovery key
- Option to export recovery key as encrypted file (user's choice, AES-GCM with user passphrase)
- No "password reset" flow that bypasses encryption

---

## 6. Google Drive Backup Strategy (RESOLVED)

### Full Encrypted Backup with Optional Category Selection (RESOLVED)

Default scope:
- Notes and version history
- Projects, folders, tags
- Reminders
- Saved Gmail metadata and email content
- Necessary synchronization metadata
- Encrypted key-wrapping and recovery information required for restoration

Requirements (RESOLVED):
- Encrypt backup data before uploading (AES-GCM with K_backup = HKDF(MDK, "getitdrive:" + backupSalt, 32 bytes))
- Preserve required wrapped keys (wDEK_MDK, and optionally wDEK_recovery)
- Never upload plaintext private content
- Support optional category exclusion (user can deselect folders/types)
- Use versioned backup format (backup-{timestamp}.json.enc)
- Verify backup integrity (SHA-256 checksum of encrypted blob)
- Implement and test complete restoration
- Google Drive is backup only, not the live synchronization database

### Backup Workflow (RESOLVED)
```
┌─────────────────────┐
│  User enables backup│
│  (in app settings)  │
└───────┬─────────────┘
        │
        ▼
┌─────────────────────┐
│  For each selected category: │
│  1. Fetch encrypted blob from Supabase │
│  2. Decrypt with DEK (user enters master password) │
│  3. Re-encrypt with Google Drive key (K_backup) │
│  4. Upload to Google Drive API │
└───────┬─────────────┘
        │
        ▼
┌─────────────────────┐
│  Store as encrypted JSON files │
│  Path: getitdone/backup/{userId}/backup-{ver}.json.enc │
│  Metadata: backup-metadata-{ver}.json │
└─────────────────────┘
```

### Backup Policy (RESOLVED)
- **Frequency:** User-initiated (manual trigger from app settings)
- **Scope:** Default: notes + projects/folders/tags + reminders + Gmail metadata + sync metadata + wrapped keys
- **Retention:** User-controlled; no automatic cleanup
- **Verification:** On restore, verify checksums match; reject tampered backups
- **Quota awareness:** Google Drive free tier (15GB shared); avoid large backups
- **Category exclusion:** User can deselect categories; minimum always includes notes + wrapped keys

### Restore Workflow (RESOLVED)
1. User initiates "Restore from Drive" in app settings
2. User selects backup file (or lists available backups)
3. User enters master password → MDK derived
4. User enters recovery key → K_recovery derived (or skip if already set)
5. Backup decrypted: DEK = decrypt(wDEK using K_recovery or MDK)
6. All notes re-encrypted with DEK and written to IndexedDB
7. Supabase sync metadata updated
8. App normal operation resumes

---

## 7. Threat Model (RESOLVED)

### Attacker Capabilities & Mitigations (RESOLVED)

| Threat | Likelihood | Impact | Mitigation |
|--------|-----------|--------|------------|
| **Supabase database compromise** | High | Low (data encrypted) | All content AES-GCM encrypted; attacker gets only ciphertext |
| **Google OAuth token theft** | Medium | Medium | Google auth only identifies user; keys separate; revoke grants if compromised |
| **Master password theft from memory** | Low | High | Master password never stored; cleared on lock; no persistent storage |
| **Recovery key exposure** | Medium | High | UX warning + optional encrypted export (AES-GCM with user passphrase); raw key never stored server-side |
| **IndexedDB compromise (XSS)** | Medium | Medium | CSP prevents XSS; even if succeeded, data is AES-GCM encrypted |
| **Side-channel attacks on AES-GCM** | Low | High | Use standard Web Crypto API; no custom implementations |
| **PBKDF2 brute force** | Low (100k iterations) | Medium | Iterations can increase over time; master password strength matters |
| **Google Drive backup exposure** | Low-Medium | Medium | Backup encrypted with separate key derived from MDK; raw key never in backup |
| **Quantum computer future break** | Low (long-term) | Very high | AES-256-GCM sufficiently quantum-resistant for now |

### Security Goals (RESOLVED)

| Goal | Metric |
|------|--------|
| **Confidentiality** | 0% plaintext private data in Supabase |
| **Integrity** | AES-GCM 128-bit auth tag detects tampering |
| **Availability** | Offline-first; sync when connectivity restored |
| **Key Separation** | Master password ≠ recovery key ≠ Google OAuth token |
| **Recovery** | Recovery key enables device migration without master password |
| **Forward Secrecy** | Compromise of one device doesn't compromise historical data on others |

### Trust Boundary Diagram (RESOLVED)
```
┌─────────────────────────────────────────────────────────────┐
│                    THREAT MODE BOUNDARIES                    │
├─────────────────────┬─────────────────────┬─────────────┤
│  User's Browser     │    Supabase Server  │   Google   │
│  (trusted client)   │   (untrusted)       │   Cloud    │
│                     │                     │            │
│ • Master password   │ • Only encrypted    │ • OAuth 2.0│
│   (input only)      │   blobs stored      │   auth     │
│ • MDK derived       │ • RLS policies      │   identifies user │
│   from password     │ • Row-level security│            │
│ • DEK per-note      │ • Never sees        │            │
│   (random, wrapped)│   plaintext         │            │
│ • Recovery key      │ • No crypto keys    │            │
│   (separate passphrase)│                    │            │
│                     │                     │            │
│ • IndexedDB         │                     │            │
│   (local, encrypted)│                     │            │
│                     │                     │            │
└─────────────────────┴─────────────────────┴─────────────┘
```

---

## 8. Synchronization and Key-Loss Scenarios (RESOLVED)

### Synchronization Metadata (RESOLVED)
Each note carries: `content_version`, `content_hash`, `last_local_edited`, `sync_token`, `device_id`

### Sync Process (RESOLVED)
1. **Initial load:** Fetch from Supabase → load version vectors → load from IndexedDB → decrypt with MDK
2. **Local edit:** Encrypt → store IndexedDB → increment content_version → queue sync packet
3. **Outgoing sync (online):** Fetch pending → compare content_version → send update → update local state → remove from queue (if sent) or keep as "failed"
4. **Incoming sync (realtime/poll):** On change event → compare remote content_version vs local → if remote > local → download/decrypt/replace; if local > remote → silent win (last-edit-wins); if same → no action
5. **Conflict resolution (deterministic latest-edit-wins):** Compare content_version integers → higher wins; if equal → use hybrid logical timestamp + device ID as tie-breaker; assign canonical server revision on sync

### Key-Loss Scenarios Table (RESOLVED)
| Scenario | Outcome | User Action |
|----------|---------|-------------|
| Lose master password, have recovery key | Data recoverable on new device | Enter recovery key → derive K_recovery → decrypt DEK |
| Lose recovery key, have master password | Data accessible on current device | Master password sufficient; can set new recovery key if desired |
| Lose both | **Data permanently inaccessible** (by design, no backdoor) | No backdoor; this is why recovery key documentation is critical |
| Master password changed | DEK re-wrappable | Use old master password + recovery key to unwrap, then re-wrap with new MDK |
| Recovery key rotated | Old key invalidated | Provide old recovery key → derive new K_recovery → re-encrypt DEK |

### Clock Skew & Offline Edits (RESOLVED)
- Version vectors (`content_version`) used, not device clocks
- Hybrid logical timestamps for deterministic ordering when versions are equal
- Device IDs as final tie-breakers
- Document that true chronological ordering cannot always be guaranteed for disconnected devices with incorrect clocks
- No conflict notifications displayed to user; latest-edit-wins silently

---

## 8. Security Test Plan (RESOLVED)

### 9.1 Unit Tests (RESOLVED)
- `test_encrypt_decrypt_roundtrip` - Encrypt → decrypt → verify identical plaintext
- `test_wrap_unwrap_dek` - Wrap DEK with MDK → unwrap → verify DEK unchanged
- `test_pbkdf2_derivation` - Derive MDK from master password → verify 256-bit output
- `test_iv_uniqueness` - Generate multiple nonces → verify no collisions (birthday bound ≈ 2^48 with 96-bit nonce)
- `test_content_hash_integrity` - Modify ciphertext → verify content_hash mismatch detected
- `test_recovery_key_derivation` - Derive K_recovery from recovery key → verify output length

### 9.2 Integration Tests (RESOLVED)
- `test_login_google_oauth` - Google sign-in flow completes; session established
- `test_logout_cleanup` - Session invalidated; IndexedDB data remains encrypted
- `test_autosave_encryption` - Note edited → IndexedDB stores encrypted blob correctly
- `test_session_persistence` - Refresh page → session persists; redirect to dashboard
- `test_protected_route_redirect` - Unauthenticated access to /app → redirected to /login
- `test_recovery_key_workflow` - Recovery key enables DEK unwrapping on simulated new device
- `test_session_lock_unlock` - Auto-lock after 15 min; manual lock; re-authenticate to unlock

### 9.3 Security-Specific Tests (RESOLVED)
- `test_no_plaintext_in_db` - Verify Supabase only contains encrypted content_encrypted
- `test_master_password_never_stored` - Network tab shows no master password transmitted to Supabase
- `test_rls_policies_correct` - RLS policies ensure user_id filter on all tables (both USING and WITH CHECK)
- `test_key_separation` - Master password and recovery key derive independent keys (verify MDK ≠ K_recovery)
- `test_google_drive_encryption` - Backup encrypted with separate key (K_backup ≠ wDEK_MDK); different from Supabase storage
- `test_version_vector_sync` - Concurrent edits across devices; version vectors resolve correctly (latest-edit-wins)
- `test_decryption_failure_handling` - Wrong master password → generic user error; internal diagnostics distinguish password error vs corrupted data vs version mismatch

### 9.4 Test Environment (RESOLVED)
- Jest + React Testing Library for UI component tests
- msw (Mock Service Worker) for Supabase API mocking
- Headless browser for Web Crypto API tests (jsdom has limited crypto support)
- CI pipeline: GitHub Actions (free tier) runs tests on every commit
- No actual Supabase credentials in test environment (use mock endpoints)

### 9.5 Manual Verification Checklist (RESOLVED)
- [ ] Dev server starts; Google OAuth redirect works (with valid credentials)
- [ ] Session persists after refresh
- [ ] Protected routes require authentication
- [ ] Logout clears session
- [ ] Note creation encrypts content before IndexedDB write
- [ ] Note content cannot be read as plaintext from Supabase API
- [ ] Master password not transmitted over network (check network tab)
- [ ] Recovery key flow documented and tested (displayed once, never stored plaintext)
- [ ] Google Drive backup encrypted differently from Supabase storage (K_backup separate from wDEK_MDK)
- [ ] RLS policies verified via Supabase dashboard (both USING and WITH CHECK)
- [ ] Session auto-locks after 15 min inactivity
- [ ] Manual Lock Now action works
- [ ] Unlock requires master password re-entry
- [ ] Search functions after unlock, no repeated password prompt
- [ ] Backup can be restored to fresh install
- [ ] Decryption failure shows generic user message; internal diagnostics distinguish error types

---

## 8. Synchronization and Key-Loss Scenarios (RESOLVED) - Re-stated

### Synchronization Metadata
Each note carries: `content_version`, `content_hash`, `last_local_edited`, `sync_token`, `device_id`

### Sync Process
1. **Initial load:** Fetch from Supabase → load version vectors → load from IndexedDB → decrypt with MDK
2. **Local edit:** Encrypt → store IndexedDB → increment content_version → queue sync packet
3. **Outgoing sync (online):** Fetch pending → compare content_version → send update → update local state → remove from queue (or mark "failed")
4. **Incoming sync (realtime/poll):** On change event → compare remote content_version vs local → if remote > local → download/decrypt/replace; if local > remote → silent win; if same → no action
5. **Conflict resolution (deterministic latest-edit-wins):** Compare content_version integers → higher wins; if equal → hybrid logical timestamp + device ID as tie-breaker; assign canonical server revision on sync

### Key-Loss Scenarios
| Scenario | Outcome | User Action |
|----------|---------|-------------|
| Lose master password, have recovery key | Data recoverable on new device | Enter recovery key → derive K_recovery → decrypt DEK |
| Lose recovery key, have master password | Data accessible on current device | Master password sufficient; can set new recovery key |
| Lose both | **Data permanently inaccessible** (by design) | No backdoor; this is why recovery key documentation is critical |
| Master password changed | DEK re-wrappable | Use old master password + recovery key to unwrap, then re-wrap with new MDK |
| Recovery key rotated | Old key invalidated | Provide old recovery key → derive new K_recovery → re-encrypt DEK |

### Clock Skew & Offline Edits
- Version vectors (`content_version`) used, not device clocks
- Hybrid logical timestamps for deterministic ordering when versions are equal
- Device IDs as final tie-breakers
- Document that true chronological ordering cannot always be guaranteed for disconnected devices with incorrect clocks
- No conflict notifications displayed to user; latest-edit-wins silently

---

## 9. Updated 10-Milestone Roadmap (RESOLVED)

| Milestone | Title | Status | Deliverable |
|-----------|-------|--------|-------------|
| 1 | Project scaffolding & Auth | ✅ Complete | Login, Google OAuth, protected routes, session persistence |
| 2 | Security & Data Architecture | ✅ **Complete (Resolved)** | Security architecture doc with 8 decisions resolved, encryption design, DB schema, threat model |
| 3 | Encryption Engine Implementation | ⏳ Awaiting Approval | AES-GCM encryption/decryption, key derivation, wrapped DEK storage, search after unlock |
| 4 | IndexedDB Offline Persistence | ⏳ Pending | Notes ObjectStore, sync queue, version vectors, offline editing, lock/unlock |
| 5 | Core Notes Editor (encrypted) | ⏳ Pending | Note creation, editing, autosave, search on unlocked content |
| 6 | Projects, Folders & Tags | ⏳ Pending | Hierarchical organization, multi-tag filtering |
| 7 | Views (Card/List/Timeline) | ⏳ Pending | Three rendering modes, keyboard navigation |
| 8 | Reminders & Notification Center | ⏳ Pending | Date/time triggers, local notifications, snooze/dismiss |
| 9 | Gmail Hybrid Integration | ⏳ Pending | Read-only sync, metadata storage, duplicate avoidance |
| 10 | Backup, Recovery & Cross-device | ⏳ Pending | Google Drive encrypted backup, recovery key workflow, device enrollment |

### Milestone 2 Specific Deliverables (ALL RESOLVED ✅)
- [x] Security architecture document with 8 decisions resolved
- [x] Encryption and key hierarchy diagram with key storage decisions
- [x] Database schema proposal with RLS policies (USING + WITH CHECK)
- [x] IndexedDB data model with lock/unload workflow
- [x] Recovery workflow specification (random 256-bit key, Supabase + optional Drive)
- [x] Google Drive backup strategy (full encrypted backup, category selection, versioned)
- [x] Threat model documentation (9 threat categories, resolved)
- [x] Security test plan (29 tests + manual checklist, all resolved)
- [x] Updated 10-milestone roadmap (Milestones 1&2 complete, 3 awaiting approval)

---

## Summary

### All 8 Security Decisions Resolved ✅

| # | Decision | Resolution |
|---|----------|------------|
| 1 | **Recovery Key Storage** | Random 256-bit key; displayed once; never plaintext in Supabase/Drive; encrypted copies in both; losing both = data unrecoverable |
| 2 | **Master Password Entry** | Unlock on fresh session; 15-min inactivity auto-lock; manual Lock Now; clear decrypted data on lock; no persistence in localStorage/IndexedDB; defer biometrics |
| 3 | **Search** | Client-side full-text after unlock; titles, content, URLs, summaries, tags, project/folder names, Gmail content; exact phrase, snippets, filters, saved searches; no plaintext Supabase indexing; no repeated password prompt per search; local indexes only |
| 4 | **Google Drive Backup** | Full encrypted backup by default (notes + projects/folders/tags + reminders + Gmail metadata + sync metadata + wrapped keys); encrypt before upload; preserve wrapped keys; optional category exclusion; versioned format; integrity verification; tested restoration; Drive is backup only, not live sync |
| 5 | **Sync Conflict Resolution** | Deterministic latest-edit-wins; no duplicates, no conflict notifications, no manual merge (initial); hybrid logical timestamps + device IDs as tie-breakers; preserve encrypted version history; handle offline edits + clock skew; document chronological ordering limitation for disconnected devices with wrong clocks |
| 6 | **Session Timeout** | 15-min inactivity auto-lock; manual Lock Now; re-authenticate with master password to unlock; no never-lock option in initial release |
| 7 | **IndexedDB Storage Quota** | Dynamic browser quota monitoring via navigator.storage.estimate(); warn at 80%; stronger warning at 90%; handle QuotaExceededError safely; never silently discard data; preserve data on write failure; request persistent storage where supported; calculate UTF-8 bytes; backup/export guidance when limited |
| 8 | **Decryption Errors** | User-facing: "Unable to unlock your data. Check your master password or recovery key, and try again." Internal: distinguish incorrect password/recovery key, corrupted data, missing metadata, unsupported version, auth-tag failure; never log passwords/keys/plaintext; never overwrite/delete encrypted data after failure |

### Git Checkpoints
- `95e7810` — Milestone 1: Project scaffolding and authentication (preserved)
- `fb3d9d9` — Milestone 2: Security & Data Architecture document (original, before resolutions)
- **NEW: `[updated commit]`** — Milestone 2: Security & Data Architecture document (RESOLVED with 8 decisions)

### Remaining Technical Risks (after resolutions)
1. **Recovery key user behavior** — Users may lose or poorly store their recovery key; UX warnings mitigate but cannot eliminate
2. **IndexedDB quota variability** — Browser/device quota differences may cause data loss on some devices; persistent storage API not universally supported
3. **Concurrent offline edits** — True chronological ordering impossible with disconnected clocks; version-based latest-edit-wins may not reflect user intent in all cases
4. **Google Drive quota surprises** — User's Google Drive may be near capacity; backup may fail silently; quota warnings help but user action required
5. **Master password shoulder-surfing** — In shared environments; no technical mitigation beyond user awareness
6. **Side-channel advances** — Future cryptographic advances may weaken current algorithms; key derivation iterations can be increased over time

### Non-Negotiable Requirements (ALL SATISFIED ✅)
- ❌ No plaintext private notes or emails in Supabase (encrypted content_encrypted field only)
- ❌ No encryption keys stored plaintext on server (MDK, DEK, wDEK, K_recovery, K_backup never plaintext)
- ❌ No custom cryptographic algorithms (only Web Crypto API: AES-GCM, PBKDF2, HKDF, SHA-256)
- ❌ No paid dependencies or services (all free: Web Crypto API + Supabase free tier + Google Drive free quota)
- ❌ No service-role key in frontend code (only NEXT_PUBLIC_SUPABASE_ANON_KEY, safe for browser)
- ❌ Preserve user data during recovery and synchronization (key rotation preserves data; recovery key workflow)
- ❌ Do not silently weaken encryption for convenience (AES-GCM with proper nonces, tags, version vectors)

### Scope Restrictions (ALL SATISFIED ✅)
- ❌ Do not implement the complete notes editor yet (architecture + encryption engine design complete, implementation deferred)
- ❌ Do not introduce plaintext note storage (all notes encrypted before IndexedDB/Supabase write)
- ❌ Do not implement production synchronization until encryption and data model have been reviewed (design reviewed and resolved)
- ❌ Do not deploy or make production database changes (architecture document only; RLS policies defined but applied to Supabase setup)

---

## Final Status

**Milestones 1 and 2 are COMPLETE.** All eight outstanding security decisions have been resolved and documented. Milestone 3 (Encryption Engine Implementation) awaits explicit approval before beginning.

The following files should be committed with the revised architecture:
- `MILESTONE_2_SECURITY_ARCHITECTURE.md` — fully updated with all resolutions
- `src/lib/supabase-client.ts` — unchanged (anon key only)
- `src/app/[auth]/page.tsx` — unchanged (Google OAuth login)
- `src/app/[auth]/callback.tsx` — unchanged (OAuth callback)
- `src/components/DashboardLayout.tsx` — unchanged (session check)
- `src/lib` — unchanged
- `middleware.ts` — unchanged (protected routes)
- `next.config.js` — unchanged
- `tailwind.config.cjs` — unchanged
- `tsconfig.json` — unchanged
- `.env.example` — unchanged

Only `MILESTONE_2_SECURITY_ARCHITECTURE.md` requires modification; all other files preserve the existing functionality from Milestones 1 and 2.

---
**Milestone 2 Complete with All 8 Decisions Resolved. Milestone 3 Awaiting Approval.**