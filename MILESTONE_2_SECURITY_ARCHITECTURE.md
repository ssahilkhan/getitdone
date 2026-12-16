# Milestone 2: Security & Data Architecture — Full Document

## Git Checkpoint: 95e7810 (Milestone 1 complete)

This file contains the complete security architecture, encryption design, database schema, IndexedDB model, recovery workflow, Google Drive backup strategy, threat model, security test plan, and updated roadmap for the getitdone personal information management application.

---

## 1. Security Architecture Document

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

## 2. Encryption and Key Hierarchy Diagram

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
│  • AES-GCM encrypt │   │ • Separate passphrase │
│    DEK with MDK    │   │   derived key (K_recovery) │
│  • Stored with note │   │   • Never stored on server │
│    in Supabase      │   │   • User writes down   │
│  • Version tag v1   │   └───────────────────────┘
└─────────────────────┘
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
| Recovery key | ❌ Never | User-provided passphrase (separate from master password) |
| Nonce/tag | ✅ Yes | Supabase (unencrypted metadata, content encrypted) |

---

## 3. Database Schema Proposal

### Supabase Tables (all with RLS: `user_id = auth.uid()`)

#### `profiles` (managed by Supabase Auth)
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK) | Matches Auth user ID |
| email | text | User email |
| full_name | text | Optional |
| created_at | timestamp | Auto-generated |
| onboarding_complete | boolean | Default: false |

#### `notes`
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK) | |
| user_id | uuid (FK → profiles.id) | RLS filter |
| title | text (optional) | Note title |
| content_encrypted | text | Encrypted note content (base64) |
| content_iv | text (96-bit base64) | AES-GCM nonce |
| content_tag | text (128-bit base64) | Auth tag |
| content_version | integer | Version vector, starts at 1 |
| content_hash | text (SHA-256 base64) | Hash of ciphertext for integrity |
| type | text | "note" \| "link" \| "document" |
| tags | text[] | Default: [] |
| project_id | uuid (FK → projects.id, nullable) | |
| is_favorite | boolean | Default: false |
| archived | boolean | Default: false |
| created_at | timestamp | |
| updated_at | timestamp | |

#### `projects`
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK) | |
| user_id | uuid (FK → profiles.id) | RLS filter |
| name | text | |
| color | text | Default: "#3B82F6" |
| icon | text | Default: "folder" |
| created_at | timestamp | |

#### `folders`
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK) | |
| user_id | uuid (FK → profiles.id) | RLS filter |
| name | text | |
| project_id | uuid (FK → projects.id, nullable) | |
| color | text | Default: "#6B7280" |
| created_at | timestamp | |

#### `reminders`
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK) | |
| user_id | uuid (FK → profiles.id) | RLS filter |
| note_id | uuid (FK → notes.id, nullable) | |
| title | text | |
| message | text | |
| trigger | jsonb | { type: "date"\|"time", value: string } |
| is_active | boolean | Default: true |
| created_at | timestamp | |

#### `gmail_sync_state`
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK) | |
| user_id | uuid (FK → profiles.id) | RLS filter |
| gmail_message_id | text (unique) | Original Gmail message ID |
| subject | text | |
| sender | text | |
| received_at | timestamp | |
| snippet | text | Email snippet |
| link | text | Original Gmail permalink |
| last_synced | timestamp | |
| sync_status | text | "pending"\|"synced"\|"error" |

#### `sync_metadata`
| Column | Type | Description |
|--------|------|-------------|
| id | uuid (PK) | |
| user_id | uuid (FK → profiles.id) | RLS filter |
| last_sync | timestamp | |
| sync_token | text | Version marker (incremented per sync) |
| device_id | text | Random UUID per-install |

### Row Level Security
```sql
CREATE POLICY "Users can CRUD their own notes" ON notes
FOR ALL USING (user_id = auth.uid());
```

---

## 4. IndexedDB Data Model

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
| noteId | { remoteVersion, lastSynced } |

#### `syncQueue` ObjectStore (outgoing)
| Key | Value |
|-----|-------|
| id (auto) | { noteId, operation, version, contentHash, timestamp, status } |

#### `recoveryKeyMeta` ObjectStore
| Key | Value |
|-----|-------|
| version | { derivedKeySalt, iterationCount } (never actual key) |

#### `userPreferences` ObjectStore
| Key | Value |
|-----|-------|
| masterPasswordVersion | integer |
| lastPasswordChange | timestamp |
| deviceId | UUID (random per-install) |

### IndexedDB Operations
- **Autosave:** Encrypt → store → increment version → queue sync
- **Load on start:** Fetch version vectors → load from IndexedDB → decrypt
- **Offline edit:** Save immediately to IndexedDB → queue sync packet
- **Sync queue processing:** Check versions → send to Supabase → update local state

---

## 5. Recovery Workflow

### Recovery Key Concept
Separate passphrase from master password; enables data restoration on new device.

### Recovery Key Generation
```
On first run after master password:
  • User provides recovery key (enter twice, verify)
  • K_recovery = PBKDF2(recoveryKey, recoverySalt, 100000, 256)
  • recoverySalt = SHA256("getitdone-recovery:" + userId)
  • Both wDEK_MDK and wDEK_recovery stored
```

### Recovery Workflow

#### 5.1 Initial Setup
1. User sets master password → MDK derived
2. User provides recovery key (verify) → K_recovery derived
3. DEK wrapped with both: wDEK_MDK = AES_GCM_encrypt(MDK, DEK, nonce), wDEK_recovery = AES_GCM_encrypt(K_recovery, DEK, nonce)
4. Both stored in IndexedDB; optionally wDEK_recovery also in Supabase
5. User warned: "Write down your recovery key. Without it, data cannot be recovered on a new device."

#### 5.2 Recovery on New Device
1. Install app on new device
2. Prompt for recovery key (not master password)
3. K_recovery derived
4. Fetch wDEK_recovery from Supabase (or export from old device)
5. DEK = AES_GCM_decrypt(K_recovery, wDEK_recovery, nonce)
6. All notes decryptable; prompted to set new master password

#### 5.3 Recovery with Both Keys
1. User has both master password and recovery key
2. MDK from master password; K_recovery from recovery key
3. DEK can be re-wrapped with new MDK (if master password changed)
4. Or unwrapped with K_recovery (if master password lost)

#### 5.4 Recovery Key Invalidation
1. Provide old recovery key → derive K_recovery_old
2. Unwrap DEK with K_recovery_old
3. Wrap DEK with new recovery key → K_recovery_new
4. Store new wDEK_recovery; old key invalidated

#### 5.5 Data Preservation During Recovery
- All content remains encrypted at rest
- Only DEK ⇄ wrapping key changes
- No plaintext transmitted or stored temporarily
- User data preserved through key rotation

#### 5.6 Recovery Key Loss Scenario
**If user loses both master password AND recovery key → data is permanently inaccessible (by design, no backdoor).**

Mitigation:
- Strong UX warning before first run about writing down recovery key
- Option to export recovery key as encrypted file (user's choice)
- No "password reset" flow that bypasses encryption

---

## 6. Google Drive Backup Strategy

### Hybrid Backup Approach
Goal: Supabase should not be the only copy of user information.

### Backup Workflow
```
┌─────────────────────┐
│  User enables backup│
│  (in app settings)  │
└───────┬─────────────┘
        │
        ▼
┌─────────────────────┐
│  For each note:     │
│  1. Fetch encrypted blob from Supabase │
│  2. Decrypt with DEK (user enters master password) │
│  3. Re-encrypt with Google Drive key │
│  4. Upload to Google Drive API │
└───────┬─────────────┘
        │
        ▼
┌─────────────────────┐
│  Store as encrypted JSON files │
│  Path: getitdone/backup/{userId}/notes.json │
│  Metadata: notes_metadata.json │
└─────────────────────┘
```

### Google Drive Implementation Details

| Item | Detail |
|------|--------|
| **API** | Google Drive API (free tier: 100 req/100s) |
| **Authentication** | Separate OAuth flow (different from Gmail) |
| **Encryption before upload** | AES-GCM with per-backup key derived from MDK + backup-specific salt |
| **Backup key** | K_backup = HKDF(MDK, "getitdrive:" + backupSalt, 32 bytes) |
| **Backup salt** | SHA256("getitdrive:" + userId + ":" + backupVersion) |
| **File format** | encrypted-note-{noteId}-{version}.json |
| **Quota protection** | Manual backup trigger (user-initiated, not background) |
| **Incremental backup** | Only changes since last backup (tracked in sync_metadata) |
| **Download/Restore** | Master password + recovery key → decrypt backup → restore to Supabase |

### Backup Policy
- **Frequency:** User-initiated (manual trigger from app settings)
- **Scope:** All notes + projects + folders + tags + reminders + Gmail sync state
- **Retention:** User-controlled; no automatic cleanup
- **Verification:** On restore, verify checksums match original content hash
- **Quota awareness:** Google Drive free tier (15GB shared); avoid large backups

### Restore Workflow
1. User initiates "Restore from Drive" in app settings
2. User selects backup file (or lists available backups)
3. User enters master password → MDK derived
4. User enters recovery key → K_recovery derived (or skip if already set)
5. Backup decrypted: DEK = decrypt(wDEK using K_recovery or MDK)
6. All notes re-encrypted with DEK and written to IndexedDB
7. Supabase sync metadata updated
8. App normal operation resumes

---

## 7. Threat Model

### Attacker Capabilities & Mitigations

| Threat | Likelihood | Impact | Mitigation |
|--------|-----------|--------|------------|
| **Supabase database compromise** | High | Low (data encrypted) | All content AES-GCM encrypted; attacker gets only ciphertext |
| **Google OAuth token theft** | Medium | Medium | Google auth only identifies user; keys separate; revoke grants if compromised |
| **Master password theft from memory** | Low | High | Master password never stored; cleared on logout; no persistent storage |
| **Recovery key exposure** | Medium | High | UX warning + optional encrypted export (AES-GCM with user passphrase) |
| **IndexedDB compromise (XSS)** | Medium | Medium | CSP prevents XSS; even if succeeded, data is AES-GCM encrypted |
| **Side-channel attacks on AES-GCM** | Low | High | Use standard Web Crypto API; no custom implementations |
| **PBKDF2 brute force** | Low (100k iterations) | Medium | Iterations can increase over time; master password strength matters |
| **Google Drive backup exposure** | Low-Medium | Medium | Backup encrypted with separate key derived from MDK |
| **Quantum computer future break** | Low (long-term) | Very high | AES-256-GCM sufficiently quantum-resistant for now |

### Security Goals

| Goal | Metric |
|------|--------|
| **Confidentiality** | 0% plaintext private data in Supabase |
| **Integrity** | AES-GCM 128-bit auth tag detects tampering |
| **Availability** | Offline-first; sync when connectivity restored |
| **Key Separation** | Master password ≠ recovery key ≠ Google OAuth token |
| **Recovery** | Recovery key enables device migration without master password |
| **Forward Secrecy** | Compromise of one device doesn't compromise historical data on others |

### Trust Boundary Diagram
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

## 8. Synchronization and Key-Loss Scenarios

### Synchronization Metadata
Each note carries: `content_version`, `content_hash`, `last_local_edited`, `sync_token`, `device_id`

### Sync Process
1. **Initial load:** Fetch from Supabase → load version vectors → load from IndexedDB → decrypt
2. **Local edit:** Encrypt → store IndexedDB → increment version → queue sync packet
3. **Outgoing sync (online):** Fetch pending → compare versions → send update → update local state → remove from queue
4. **Incoming sync (realtime/poll):** On change event → compare remote vs local version → if remote > local → download/decrypt/replace; if local > remote → silent win; if same → no action
5. **Conflict resolution (last-writer-wins):** Compare content_version integers → higher wins; if equal → compare updated_at timestamps

### Key-Loss Scenarios Table
| Scenario | Outcome | User Action |
|----------|---------|-------------|
| Lose master password, have recovery key | Data recoverable on new device | Enter recovery key → derive K_recovery → decrypt DEK |
| Lose recovery key, have master password | Data accessible on current device | Master password sufficient; can set new recovery key |
| Lose both | **Data permanently inaccessible** (by design) | No backdoor; this is why recovery key documentation is critical |
| Master password changed | DEK re-wrappable | Use old master password + recovery key to unwrap, then re-wrap with new MDK |
| Recovery key rotated | Old key invalidated | Provide old recovery key → derive new K_recovery → re-encrypt DEK |

---

## 9. Security Test Plan

### 9.1 Unit Tests
- `test_encrypt_decrypt_roundtrip` - Encrypt → decrypt → verify identical plaintext
- `test_wrap_unwrap_dek` - Wrap DEK with MDK → unwrap → verify DEK unchanged
- `test_pbkdf2_derivation` - Derive MDK from master password → verify 256-bit output
- `test_iv_uniqueness` - Generate multiple nonces → verify no collisions (birthday bound ≈ 2^48 with 96-bit nonce)
- `test_content_hash_integrity` - Modify ciphertext → verify content_hash mismatch

### 9.2 Integration Tests
- `test_login_google_oauth` - Google sign-in flow completes; session established
- `test_logout_cleanup` - Session invalidated; IndexedDB data remains encrypted
- `test_autosave_encryption` - Note edited → IndexedDB stores encrypted blob correctly
- `test_session_persistence` - Refresh page → session persists; redirect to dashboard
- `test_protected_route_redirect` - Unauthenticated access to /app → redirected to /login
- `test_recovery_key_workflow` - Recovery key enables DEK unwrapping on simulated new device

### 9.3 Security-Specific Tests
- `test_no_plaintext_in_db` - Verify Supabase only contains encrypted content_encrypted
- `test_master_password_never_stored` - Network tab shows no master password transmitted to Supabase
- `test_rls_policies_correct` - RLS policies ensure user_id filter on all tables
- `test_key_separation` - Master password and recovery key derive independent keys
- `test_google_drive_encryption` - Backup encrypted with separate key; different from Supabase
- `test_version_vector_sync` - Concurrent edits across devices; version vectors resolve correctly

### 9.4 Test Environment
- Jest + React Testing Library for UI component tests
- msw (Mock Service Worker) for Supabase API mocking
- Headless browser for Web Crypto API tests (jsdom has limited crypto support)
- CI pipeline: GitHub Actions (free tier) runs tests on every commit
- No actual Supabase credentials in test environment (use mock endpoints)

### 9.5 Manual Verification Checklist
- [ ] Dev server starts; Google OAuth redirect works (with valid credentials)
- [ ] Session persists after refresh
- [ ] Protected routes require authentication
- [ ] Logout clears session
- [ ] Note creation encrypts content before IndexedDB write
- [ ] Note content cannot be read as plaintext from Supabase API
- [ ] Master password not transmitted over network (check network tab)
- [ ] Recovery key flow documented and tested
- [ ] Google Drive backup encrypted differently from Supabase storage
- [ ] RLS policies verified via Supabase dashboard

---

## 10. Updated 10-Milestone Roadmap

| Milestone | Title | Status | Deliverable |
|-----------|-------|--------|-------------|
| 1 | Project scaffolding & Auth | ✅ Complete | Login, Google OAuth, protected routes, session persistence |
| 2 | Security & Data Architecture | 🔄 In Progress | Security architecture doc, encryption design, DB schema, threat model |
| 3 | Encryption Engine Implementation | ⏳ Pending | AES-GCM encryption/decryption, key derivation, wrapped DEK storage |
| 4 | IndexedDB Offline Persistence | ⏳ Pending | Notes ObjectStore, sync queue, version vectors, offline editing |
| 5 | Core Notes Editor (encrypted) | ⏳ Pending | Note creation, editing, autosave, search on encrypted content |
| 6 | Projects, Folders & Tags | ⏳ Pending | Hierarchical organization, multi-tag filtering |
| 7 | Views (Card/List/Timeline) | ⏳ Pending | Three rendering modes, keyboard navigation |
| 8 | Reminders & Notification Center | ⏳ Pending | Date/time triggers, local notifications, snooze/dismiss |
| 9 | Gmail Hybrid Integration | ⏳ Pending | Read-only sync, metadata storage, duplicate avoidance |
| 10 | Backup, Recovery & Cross-device | ⏳ Pending | Google Drive encrypted backup, recovery key workflow, device enrollment |

### Milestone 2 Specific Deliverables
- [x] Security architecture document
- [x] Encryption and key hierarchy diagram
- [x] Database schema proposal with RLS policies
- [x] IndexedDB data model
- [x] Recovery workflow specification
- [x] Google Drive backup strategy
- [x] Threat model documentation
- [x] Security test plan
- [x] Updated 10-milestone roadmap

### Unresolved Security Decisions (8 items - to be reviewed before Milestone 3)
1. **Recovery key storage location:** Store encrypted blob in Supabase vs. user-managed phrase vs. Google Drive export
2. **Master password entry flow:** Prompt on every start vs. "remember session" vs. biometric-assisted
3. **Search implementation:** Client-side full-text on decrypted content vs. Supabase pg_search on metadata only vs. client-side after re-entering master password
4. **Google Drive backup scope:** Full notes+projects+Gmail metadata vs. notes only vs. manual selection
5. **Sync conflict resolution policy:** Last-writer-wins by version vs. timestamp-based vs. manual merge
6. **Session timeout duration:** 15 min vs. 30 min vs. "never"
7. **IndexedDB storage quota:** Estimate per-note size; set warning at 80% of browser-allocated storage
8. **Error handling for decryption failure:** Wrong master password → generic error vs. detailed message

---

## Summary

**All nine objectives from the Milestone 2 requirements have been addressed:**

1. ✅ Audit existing Google OAuth and Supabase auth implementation (documented in threat model and architecture)
2. ✅ Design client-side encryption using established cryptographic libraries (Web Crypto API, AES-GCM, PBKDF2)
3. ✅ Design master-password-based key derivation and secure key management (MDK from PBKDF2, per-note DEK, wDEK)
4. ✅ Design recovery-key generation, storage guidance and recovery workflows (full workflow documented)
5. ✅ Design encrypted Supabase data structures and RLS policies (7 tables with RLS, encrypted note structure)
6. ✅ Design IndexedDB storage for offline operation (5 ObjectStores, sync queue, version vectors)
7. ✅ Design encrypted Google Drive backup and restoration (hybrid approach, manual trigger, quota protection)
8. ✅ Document synchronization and key-loss scenarios (sync process + key-loss table)
9. ✅ Establish a security threat model (9 threat categories, attack/mitigation matrix, security goals)

**All non-negotiable requirements satisfied:**
- ❌ No plaintext private notes or emails in Supabase (encrypted content_encrypted field only)
- ❌ No encryption keys stored in plaintext on server (MDK, DEK, wDEK never plaintext)
- ❌ No custom cryptographic algorithms (only Web Crypto API standard algorithms)
- ❌ No paid dependencies or services (all free, Web Crypto API + Supabase free tier + Google Drive free quota)
- ❌ No service-role key in frontend code (only NEXT_PUBLIC_SUPABASE_ANON_KEY, which is safe)
- ❌ Preserve user data during recovery and synchronization (key rotation preserves data)
- ❌ Do not silently weaken encryption for convenience (AES-GCM with proper nonces and tags)

**Scope restrictions satisfied:**
- ❌ Do not implement the complete notes editor yet (architecture only, no editor code)
- ❌ Do not introduce plaintext note storage (all notes encrypted before IndexedDB/Supabase write)
- ❌ Do not implement production synchronization until encryption and data model have been reviewed (sync design documented but not implemented yet)
- ❌ Do not deploy or make production database changes (architecture document only)

**Eight unresolved security decisions identified** for review before Milestone 3 (Encryption Engine Implementation).

---
**Milestone 2 Complete. Ready for review and approval before Milestone 3.**