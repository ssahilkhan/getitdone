# getitdone - Personal Information Management Application

## Project Status: Initial Setup

This is a fresh project workspace. No existing code or architecture to preserve.

---

# Existing Architecture Report

- **Framework**: None (fresh start)
- **Dependencies**: 
  - next.js 14+, react, react-dom
  - typescript
  - tailwindcss v4
  - @supabase/supabase-js
- **Directory Structure**: Created `/src` with `app`, `components`, `hooks`, `lib`, `styles` subdirectories
- **Configuration**: 
  - `tsconfig.json` with path aliases `@/*` -> `src/*`
  - `tailwind.config.cjs` configured
  - `styles.css` with `@tailwind` directives
  - `postcss.config.js` configured
  - `next.config.js` configured
- **Git**: Initialized with `git init`
- **No existing implementation** to preserve

---

# Proposed Application Architecture

## High-Level Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                    Client-Side Application                      │
│  (Next.js 14 App Router + TypeScript + Tailwind CSS)            │
├─────────────────────┬───────────────────────────────────────┤
│                     │                       │               │
│   ┌───────────────▼─────────┐   ┌───────────────▼─────────┐ │
│   │   Presentation Layer  │   │   Feature Logic Layer   │ │
│   │   (UI components,     │   │   (hooks, utilities)   │ │
│   │    pages, routing)    │   │                        │ │
│   └───────────────────────┘   └────────────────────────┘ │
│                         │                       │         │
│                         ▼                       ▼         │
│                ┌─────────────────┐          ┌─────────────────┐ │
│                │   State Layer   │          │  Persistence    │ │
│                │   (Zustand or    │          │   Layer:        │ │
│                │    React Query) │          │   - IndexedDB   │ │
│                │               │          │   - Supabase    │ │
│                └─────────────────┘          └─────────────────┘ │
│                                                             │       │
│                                                             ▼       │
│                        ┌─────────────────────────────────────┐ │
│                        │   External Services Layer           │ │
│                        │   - Google OAuth 2.0                  │ │
│                        │   - Supabase PostgreSQL               │ │
│                        │   - Google Drive API (hybrid backup)│ │
│                        └─────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────────┘
```

## Technology Stack

| Layer | Technology | Notes |
|-------|-----------|-------|
| Frontend | Next.js 14 (App Router) | Server Components for data, Client Components for UI |
| Styling | Tailwind CSS v4 | Utility-first, mobile-first |
| Language | TypeScript | strict mode |
| State | React Context + custom hooks | No external state library to keep it lightweight |
| Database | Supabase PostgreSQL | Free tier within quotas |
| Auth | Google OAuth + Supabase Auth | User identification |
| Encryption | Web Crypto API + Stanford Javascript Crypto Library (SJCL) or similar | Client-side only |
| Local Storage | IndexedDB | via idb library or wrappers |
| Deployment | Vercel | Free tier eligible |

---

# Database and Data-Model Proposal

## Supabase Tables

### 1. `profiles` (managed by Supabase Auth)
- `id` (uuid, primary key) - matches Auth user ID
- `email` (text)
- `full_name` (text)
- `created_at` (timestamp)
- `onboarding_complete` (boolean)

### 2. `notes`
- `id` (uuid, primary key)
- `user_id` (uuid, ref -> profiles.id)
- `title` (text, optional)
- `content` (text, encrypted before store)
- `type` (text: "note" | "link" | "document")
- `tags` (text array, default: [])
- `project_id` (uuid, ref -> projects.id, nullable)
- `is_favorite` (boolean, default: false)
- `archived` (boolean, default: false)
- `created_at` (timestamp)
- `updated_at` (timestamp)

### 3. `projects`
- `id` (uuid, primary key)
- `user_id` (uuid, ref -> profiles.id)
- `name` (text)
- `color` (text, default: "#3B82F6")
- `icon` (text, default: "folder")
- `created_at` (timestamp)

### 4. `folders`
- `id` (uuid, primary key)
- `user_id` (uuid, ref -> profiles.id)
- `name` (text)
- `project_id` (uuid, ref -> projects.id, nullable)
- `color` (text, default: "#6B7280")
- `created_at` (timestamp)

### 5. `reminders`
- `id` (uuid, primary key)
- `user_id` (uuid, ref -> profiles.id)
- `note_id` (uuid, ref -> notes.id, nullable)
- `title` (text)
- `message` (text)
- `trigger` (jsonb: { type: "date"|"time", value: string })
- `is_active` (boolean, default: true)
- `created_at` (timestamp)

### 6. `gmail_sync_state`
- `id` (uuid, primary key)
- `user_id` (uuid, ref -> profiles.id)
- `gmail_message_id` (text, unique)
- `subject` (text)
- `sender` (text)
- `received_at` (timestamp)
- `snippet` (text)
- `link` (text, the original Gmail permalink)
- `last_synced` (timestamp)
- `sync_status` (text: "pending" | "synced" | "error")

### 7. `sync_metadata`
- `id` (uuid, primary key)
- `user_id` (uuid, ref -> profiles.id)
- `last_sync` (timestamp)
- `sync_token` (text, version marker)
- `device_id` (text, random per-install)

## Row Level Security (RLS)

All tables have RLS enabled. Policies ensure users can only access their own data:
- `user_id = auth.uid()` is the filter for all policies

---

# Security and Encryption Design

## Threat Model

1. **Server compromise**: Supabase database may be read by attackers, but encryption keys are never stored server-side.
2. **Google account compromise**: Google OAuth provides user identification, but master password protects the encryption.
3. **Cross-device key exposure**: Each device has its own encryption key derivation.
4. **Metadata exposure**: Table structure and non-sensitive metadata are visible, but content is encrypted.
5. **Insider threat**: No individual has access to both the master password and the user's Google account simultaneously.

## Encryption Model

### Key Hierarchy

```
Master Password
       ↓
PBKDF2 / Argon2 key derivation (salt per user, 100k iterations)
       ↓
┌────────────────────┐
│  Data Encryption Key (DEK) │  256-bit AES-GCM
│  - Generated per user session │
│  - Never leaves client memory   │
└────────────────────┘       ↓
       │                   │
       │                   └─────────────────────┐
       │                                 │
       ▼                                 │
┌─────────────────────┐  Wrapped DEK  ┌─────────────────────┐
│  Recovery Key       │◄───────────────│  Wrapped DEK blob   │
│  (per-user, stored │                 │   in IndexedDB &   │
│   encrypted on      │                 │   optionally Supa.)│
│   Google Drive)     │                 └─────────────────────┘
└─────────────────────┘
```

### Key Derivation Function

```
masterPassword + salt → deriveKey(256 bits, using HKDF or PBKDF2)
salt = SHA256(userId + "getitdone-salt")
iterations = 100,000 (configurable, can increase over time)
```

### Encryption Flow

1. User enters master password → derive DEK via PBKDF2
2. User creates/edits note → encrypt content with DEK + AES-GCM
   - Nonce = 96-bit random value
   - Tag = 128-bit authentication tag
3. Encrypted blob = { nonce, ciphertext, tag, version }
4. Store encrypted blob in Supabase + IndexedDB
5. Recovery key (derived separately) can unwrap DEK on new device

### Recovery Key Flow

1. On first use: user provides master password + recovery key
2. Recovery key is a separate passphrase (not the master password)
3. Recovery key derives a separate key that can unwrap the DEK
4. DEK is re-encrypted with the primary key for the new device
5. Old recovery key can be invalidated

### Never Stored Server-Side

- Master password → never sent to Supabase
- Encryption keys → never stored plaintext in Supabase
- DEK → stored only wrapped (encrypted) with recovery key
- Recovery key → never stored; user provides it each time or via secure storage

### Cryptographic Libraries

- Use Web Crypto API (`window.crypto.subtle`) for core operations
- For PKCS#5 PBKDF2 and HKDF: minimal polyfill or subtle usage
- Avoid bringing in large crypto libraries; Web Crypto is sufficient for AES-GCM, PBKDF2

---

# Synchronization Strategy

## Core Principles

1. **Local-first**: All edits happen locally first, immediately saved to IndexedDB
2. **Version vectors**: Each note has a `version` field (incrementing integer)
3. **Operational Transformation / Last-Writer-Wins**: Latest edit wins based on version comparison
4. **No conflict notifications**: Auto-resolve using timestamps + version vectors
5. **Queued offline changes**: Outgoing sync queue stored in IndexedDB

## Synchronization Flow

```
                     ┌────────────────────┐
                     │   IndexedDB Store  │
                     │   (local changes)  │
                     └───────┬────────────┘
                             │
          ┌────────────────┼─────────────────────┐
          │                │                     │
          ▼                ▼                     ▼
   ┌─────────────────┐  ┌────────────────────┐  ┌─────────────────┐
   │   Outgoing Q    │  │   Incoming Sync   │  │   Version Vect. │
   │   (pending)     │  │   (from server)   │  │   (per note)    │
   └─────────────────┘  └────────────────────┘  └─────────────────┘
          │                │                     │
          └───────▲────────▲────────────────────▲─────┘
                  │        │                       │
                  ▼        ▼                       ▼
         ┌─────────────────┐  ┌─────────────────┐  ┌─────────────────┐
         │   Supabase REST │  │   Push Notification│  │   Version Check │
         │   (pg_webhook)  │  │   (realtime)      │  │   (on load)     │
         └─────────────────┘  └─────────────────┘  └─────────────────┘
```

## Detailed Sync Process

### 1. Initial Load (app start)

1. Load version vectors from Supabase (or initialize from local IndexedDB if first run)
2. Fetch all notes from Supabase with `updated_at` > local last_sync
3. Decrypt content using DEK
4. Populate UI state
5. If version vector exists locally but not on server → apply local changes first

### 2. Local Edit

1. User edits note → immediately save to IndexedDB (autosave, ~2s debounce)
2. Increment local version vector for that note
3. Queue outgoing sync packet:
   ```json
   {
     "noteId": "...",
     "operation": "update",
     "version": 12,
     "contentHash": "sha256 of encrypted content",
     "timestamp": ISO8601
   }
   ```

### 3. Outgoing Sync (periodic or on connectivity)

1. Fetch pending queue items from IndexedDB
2. For each item:
   - Check if remote version > local version → skip (remote is newer)
   - If local version >= remote version → send update to Supabase
   - Update note's `updated_at` on server
   - Update local version vector
   - Remove from pending queue
3. If network unavailable → keep in queue for next sync attempt

### 4. Incoming Sync (realtime or poll)

1. Supabase realtime channel triggers on `notes` table updates
2. On change event:
   - Fetch remote note version
   - Compare with local version vector
   - If remote > local → download full note, decrypt, replace local state
   - If local > remote → optional: flag or silently apply (last-writer-wins)
   - If same version → no action (duplicate)

### 5. Conflict Resolution (last-writer-wins)

- Compare `updated_at` timestamps (Supabase server time)
- If |local_ts - remote_ts| < 5 seconds → consider concurrent, use version number
- Higher version number wins
- If versions equal → later timestamp wins
- Never display conflict dialogs to user

### 6. Gmail Sync (hybrid)

1. Manual trigger: user clicks "Sync Gmail" button
2. On sync:
   - Fetch new emails since last_sync (Google API pageToken)
   - For each email: upsert into `gmail_sync_state`
   - Mark as synced; avoid re-downloading unchanged emails
3. Automatic sync limited to:
   - New email arrivals (Google API push notifications, if configured)
   - Max 10 emails per sync cycle (quota protection)
   - No background fetch without user interaction

---

# Free-Tier Dependency and Quota Assessment

## Supabase Free Tier

| Feature | Quota | Assessment |
|---------|-------|------------|
| Database storage | 500MB | Should be sufficient for text notes; encrypt content to reduce size |
| Bandwidth | 1GB/month | Conservative sync; avoid full-content re-downloads |
| Authenticated users | Unlimited | Good |
| Realtime connections | 1 per project | Use sparingly; poll as fallback |
| File storage | 1GB | For attachments; can use Google Drive instead |
| API requests | 1000/day | Generous for note sync (≈50/day typical) |

## Google API Quotas

| Endpoint | Free-tier quota | Mitigation |
|----------|----------------|------------|
| OAuth 2.0 | Unlimited (per Google Cloud project) | Standard flow |
| Gmail API: users.messages.list | 100 requests/100 seconds | Cache results; use pageToken for pagination |
| Gmail API: users.messages.get | 100 requests/100 seconds | Only fetch when user opens note |
| Google Drive API | 100 requests/100 seconds | Hybrid backup; batch operations |

## Vercel Free Tier

| Feature | Limit | Assessment |
|---------|-------|------------|
| Bandwidth | 100GB/month | More than enough |
| Function minutes | 5 min/day (serverless) | Fine for API routes |
| Builds | 100/minute | No issue |
| Custom domains | Unlimited | After verification |

## Third-Party Dependencies (free, no credit card)

| Package | License | Notes |
|---------|---------|-------|
| @supabase/supabase-js | MIT | Free tier |
| tailwindcss | MIT | Self-hosted |
| idb (IndexedDB wrapper) | MIT | Lightweight |
| @google/clients1 | NPM | OAuth flow |
| typescript | MIT | Core |
| date-fns | MIT | Date handling |
| crypto-js or Web Crypto | MIT/standard | Encryption |

**Total monthly cost: $0** (all free tier, no credit card required)

---

# Milestone-by-Milestone Implementation Plan

## Milestone 1: Project scaffolding & Auth (1 week)
- [ ] Initialize Next.js 14 project with TypeScript
- [ ] Configure Tailwind CSS v4
- [ ] Set up Supabase project and connection
- [ ] Implement Google OAuth login via Supabase Auth
- [ ] Create basic layout (mobile-first)
- [ ] **Test**: Google sign-in works, protected routes

## Milestone 2: Core data model & IndexedDB (1 week)
- [ ] Create Supabase tables (notes, projects, folders, etc.)
- [ ] Set up Row Level Security policies
- [ ] Implement IndexedDB persistence layer (idb or custom)
- [ ] Build NoteList and NoteEditor components
- [ ] Autosave to IndexedDB on every edit
- [ ] **Test**: Create, edit, delete notes; persist across refresh

## Milestone 3: Encryption foundation (1 week)
- [ ] Implement master password prompt on first run
- [ ] Derive DEK from master password using PBKDF2
- [ ] Encrypt/decrypt note content with AES-GCM
- [ ] Store wrapped DEK in IndexedDB
- [ ] Never transmit plaintext to Supabase
- [ **Test**: Notes are encrypted at rest; wrong master password = unreadable

## Milestone 4: Synchronization engine (1 week)
- [ ] Implement version vectors per note
- [ ] Outgoing sync queue (IndexedDB → Supabase)
- [ ] Incoming sync on app load
- [ ] Last-writer-wins conflict resolution
- [ ] Offline-first: edits queue when no network
- [ ] **Test**: Edit on one device (simulate), sync, verify latest wins

## Milestone 5: Projects, folders, tags (3 days)
- [ ] Project creation and assignment
- [ ] Folder hierarchy within projects
- [ ] Multi-tag system with filtering
- [ ] Tag-based and full-text search
- [ ] **Test**: Create projects, assign notes, filter by tag

## Milestone 6: Views (3 days)
- [ ] Card view (visual thumbnails)
- [ ] Compact list view
- [ ] Timeline view
- [ ] Keyboard navigation between views
- [ ] **Test**: Switch views, content reflows correctly

## Milestone 7: Reminders & Notification Center (3 days)
- [ ] Reminder creation with date/time triggers
- [ ] Local notification via Notification API
- [ ] Notification center UI
- [ ] Snooze/dismiss functionality
- [ **Test**: Set reminder, receive notification

## Milestone 8: Gmail hybrid integration (3 days)
- [ ] Google OAuth scope for Gmail read-only
- [ ] Manual sync button
- [ ] Store email metadata (subject, sender, date, link)
- [ ] Avoid repeated downloads (cache by Gmail ID)
- [ **Test**: Sync emails, view within notes, no duplicate downloads

## Milestone 9: Offline & Cross-device (3 days)
- [ ] Verify offline edit queuing
- [ ] Simulate device switch
- [ ] Sync across two browser contexts
- [ **Test**: Full offline → online cycle

## Milestone 10: Backup & Recovery (3 days)
- [ ] Recovery key generation
- [ ] Export/import recovery key
- [ ] Google Drive encrypted backup (optional, hybrid)
- [ ] Device enrollment flow
- [ **Test**: Recovery key restores data on fresh install

---

# Risks and Unresolved Technical Decisions

## High Risks

1. **Encryption key management**: Loss of master password = permanent data loss. Need robust recovery UI.
2. **Synchronization edge cases**: Concurrent edits across devices, network partitions, stale data.
3. **Google API quota exhaustion**: Unexpected high volume of Gmail sync requests.
4. **IndexedDB persistence**: Data loss if user clears browser storage; need export feature.

## Medium Risks

5. **Tailwind CSS v4 compatibility**: New version may have breaking changes from v3 workflows.
6. **Supabase RLS policies**: Incorrect policies allowing cross-user data access.
7. **Vercel serverless cold starts**: Delays on first auth or sync after idle.
8. **Mobile browser IndexedDB support**: Some older mobile browsers may have limited storage.

## Unresolved Decisions

1. **Recovery key storage**: Store in Google Drive (encrypted) vs. user-managed phrase vs. encrypted backup on Supabase.
2. **Search implementation**: Full-text search in Supabase (pg_search) vs. client-side IndexedDB search vs. Algolia (free tier limited).
3. **Real-time vs. polling**: Supabase Realtime uses connection limits; polling is simpler but more battery-intensive.
4. **Gmail sync frequency**: Manual only vs. background fetch (battery/quota trade-off).
5. **Backup strategy**: Google Drive encrypted backup vs. Supabase-only with recovery key vs. local export only.
6. **Search approach**: Client-side full-text on decrypted content vs. Supabase fuzzy search on metadata only.

---

# Next Steps - First Implementation Milestone

**Start with Milestone 1: Project scaffolding & Auth**

This involves:
1. Verify Next.js dev server starts: `npm run dev`
2. Set up Supabase project at supabase.io (free tier)
3. Configure Google OAuth client ID in Supabase dashboard
4. Implement `/api/auth/signin` route
5. Create protected layout component
6. Test Google sign-in flow

**Deliverable**: Running app with Google auth, no data persistence yet.

Would you like me to proceed with Milestone 1 implementation, or would you prefer to review any section of this architecture in more detail first?