"use client";

// IndexedDB Persistence Layer for getitdone
// Stores ENCRYPTED records only — never persists decrypted private content.
// All data coming into this layer must already be encrypted (e.g., via AES-GCM).

// ============================================
// Database Name & Version
// ============================================

const DB_NAME = "getitdone-db";
const DB_VERSION = 5;

// ============================================
// Object Stores (tables)
// ============================================

// Store keys (namespaces):
//   - records: //<recordId>  -> { ciphertext, tag, nonce, metadata, version, updatedAt, projectId, folderId, tagData }
//   - meta: key -> value   // database-wide metadata (currentKeyVersion, projects, folders, note-ids, view)

// ============================================
// KeySchema
// ============================================

type KeySchema = {
  records: "recordId";
  meta: "key";
};

type TableName = "records" | "meta";

// ============================================
// Encrypted Name Structure
// ============================================

// ============================================
// Project Record (stored in meta as JSON)
// ============================================

export interface StoredProject {
  id: string;               // unique project identifier
  nameCiphertext: Uint8Array; // AES-GCM ciphertext of project name (incl. tag)
  nameNonce: Uint8Array;    // 12-byte AES-GCM nonce used for project name encryption
  nameTag: Uint8Array;      // 16-byte auth tag for project name
  order: number;            // display order within the project root
}

// ============================================
// Folder Record (stored in meta as JSON)
// ============================================

export interface StoredFolder {
  id: string;               // unique folder identifier
  projectId: string;        // links to parent project
  nameCiphertext: Uint8Array; // AES-GCM ciphertext of folder name (incl. tag)
  nameNonce: Uint8Array;    // 12-byte AES-GCM nonce used for folder name encryption
  nameTag: Uint8Array;      // 16-byte auth tag for folder name
  order: number;            // display order within the project
}

// ============================================
// Note Record (enhanced from previous version)
// ============================================

export interface IndexedDBRecordMetadata {
  // The key version that was used to encrypt/wrap this record
  keyVersion: number;
  // Monotonically increasing version for this specific record
  recordVersion: number;
  // Timestamp when the record was last updated (ms since epoch)
  updatedAt: number;
  // Optional: which wrapping key was used (MDK or K_recovery)
  wrappingKey?: "MDK" | "K_recovery";
  // Links to project and folder
  projectId: string;        // empty string if note is in root (no project)
  folderId: string;         // empty string if note is not in a folder
}

// ============================================
// Stored Record Value (what goes into IndexedDB)
// ============================================

export interface StoredRecord {
  ciphertext: Uint8Array;   // AES-GCM ciphertext (cipher + 16-byte tag appended)
  tag: Uint8Array;          // 16-byte auth tag (included in ciphertext per our convention)
  nonce: Uint8Array;        // 12-byte AES-GCM nonce
  metadata: IndexedDBRecordMetadata;
  // DEK version used to encrypt this record's payload (for key rotation tracking)
  dekVersion: number;
  // Encrypted tag data: AES-GCM encrypted JSON of tag name strings
  // Stored as: nonce (12 bytes) + encrypted JSON + tag (16 bytes appended)
  // When decrypting: extract nonce (first 12 bytes), tag (last 16 bytes),
  // ciphertext (middle), then decrypt, then JSON.parse to get tag name strings
  tagData: Uint8Array; // encrypted tag list (may be empty if no tags)
}

// ============================================
// View Mode (persisted in IndexedDB meta)
// ============================================

export interface StoredViewMode {
  view: "card" | "compact" | "timeline"; // Current note view mode
}

// ============================================
// Reminder Record (stored encrypted in IndexedDB)
// ============================================

export interface StoredReminder {
  id: string;                       // unique reminder identifier
  noteId: string;                   // links to note (empty string if standalone)
  titleCiphertext: Uint8Array;     // AES-GCM ciphertext of reminder title (incl. tag)
  titleNonce: Uint8Array;          // 12-byte AES-GCM nonce used for title encryption
  titleTag: Uint8Array;            // 16-byte auth tag for title
  dueDate: number;                  // milliseconds since epoch when reminder is due
  isCompleted: boolean;            // whether the reminder has been completed
  isDismissed: boolean;            // whether the reminder has been dismissed
  createdAt: number;                // timestamp when reminder was created
  lastTriggered: number;           // timestamp when last notification was shown
}

// ============================================
// Database Error Types
// ============================================

export interface StoredReminderMetadata {
  keyVersion: number;
  recordVersion: number;
  updatedAt: number;
}

// ============================================
// Database Error Types
// ============================================

export class IndexedDBError extends Error {
  constructor(
    message: string,
    public readonly name: "version mismatch" | "quota exceeded" | "access denied" | "unknown" = "unknown"
  ) {
    super(message);
    this.name = name;
  }
}

export class DatabaseNotReadyError extends IndexedDBError {
  constructor() {
    super("Database has not yet loaded from IndexedDB", "version mismatch");
  }
}

// ============================================
// IndexedDB Persistence Service
// ============================================

export class IndexedDBPersistence {
  private db: IDBDatabase | null = null;
  private readonly onReadyResolve: ((db: IDBDatabase) => void) | null = null;
  private readonly onReadyReject: ((err: any) => void) | null = null;
  private readonly readyPromise: Promise<IDBDatabase>;

  constructor() {
    this.readyPromise = new Promise<IDBDatabase>((resolve, reject) => {
      this.onReadyResolve = resolve;
      this.onReadyReject = reject;
    });
  }

  // ============ Open / upgrade database ============

  async init(): Promise<IDBDatabase> {
    // If database is already open, return it immediately
    if (this.db) {
      return this.db;
    }

    // If there's already a pending request, wait for it
    if (this.onReadyResolve && this.onReadyReject) {
      // Already initializing; wait for the promise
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
        this.onReadyReject(new IndexedDBError("IndexedDB not supported in this environment", "access denied"));
      }
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      const oldVersion = (event.target as IDBOpenDBRequest).oldVersion;

      // We always set up the stores we need; oldVersion helps us know
      // if we need to migrate existing data

      // v4: set up all stores for projects, folders, tags, and view mode
      if (!db.objectStoreNames.contains("records")) {
        const recordsStore = db.createObjectStore("records", { keyPath: "id" });
        // Index by user-friendly key for lookups
        recordsStore.createIndex("byUserKey", "userKey", { unique: false });
      }

      if (!db.objectStoreNames.contains("meta")) {
        db.createObjectStore("meta", { keyPath: "key" });
      }

      // v4 migration: set up project/folder/tag structures and view mode
      if (oldVersion < 4) {
        // Ensure records and meta stores exist (they should from v3)
        // We'll use meta entries for projects/folders/configuration/view
      }
    };

    request.onsuccess = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      this.db = db;
      // Resolve the ready promise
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

  // ============ Wait for database to be ready ============

  async waitUntilReady(): Promise<void> {
    await this.readyPromise;
  }

  // ============ Note CRUD Operations ============

  // Store a single encrypted note record
  async setRecord(
    recordId: string,
    record: StoredRecord,
    userKey: string = recordId
  ): Promise<void> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["records"], "readwrite");
    const store = transaction.objectStore("records");

    // Add userKey to metadata for lookup
    const recordWithUserKey = {
      ...record,
      userKey,
      id: recordId,
      updatedAt: Date.now(),
    } as StoredRecord & { userKey: string; id: string };

    const request = store.put(recordWithUserKey, recordId);
    await this._waitForRequest(request);
  }

  // Retrieve a single note record by recordId
  async getRecord(
    recordId: string,
    userKey: string = recordId
  ): Promise<StoredRecord | null> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["records"], "readonly");
    const store = transaction.objectStore("records");
    const request = store.get(recordId);

    return this._wrapRequest<StoredRecord>(request, (result) => {
      if (!result) return null;
      // Filter out internal fields before returning
      const { userKey: _, id: __, ...record } = result as any;
      return record as StoredRecord;
    });
  }

  // Retrieve a note by userKey (alternative lookup path via index)
  async getRecordByUserKey(
    userKey: string
  ): Promise<StoredRecord | null> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["records"], "readonly");
    const store = transaction.objectStore("records");
    const index = store.index("byUserKey");
    const request = index.get(userKey);

    return this._wrapRequest<StoredRecord>(request, (result) => {
      if (!result) return null;
      const { userKey: _, id: __, ...record } = result as any;
      return record as StoredRecord;
    });
  }

  // Delete a single note record
  async deleteRecord(
    recordId: string
  ): Promise<void> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["records"], "readwrite");
    const store = transaction.objectStore("records");
    const request = store.delete(recordId);

    return this._waitForRequest(request);
  }

  // Delete all notes (e.g., on user logout / key rotation)
  async deleteAllNotes(): Promise<void> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["records"], "readwrite");
    const store = transaction.objectStore("records");
    const request = store.clear();

    return this._waitForRequest(request);
  }

  // ============ Project/Folder/Tag Metadata Operations ============

  // Store a project in the meta database
  async setProject(
    project: StoredProject
  ): Promise<void> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["meta"], "readwrite");
    const store = transaction.objectStore("meta");
    // Store project with its ID as key; the value will be JSON-serialized
    // But we need to store the encrypted name components too
    // We'll store a JSON object that includes the encrypted name parts
    const projectData = {
      id: project.id,
      nameCiphertext: Array.from(project.nameCiphertext),
      nameNonce: Array.from(project.nameNonce),
      nameTag: Array.from(project.nameTag),
      order: project.order,
    };
    const request = store.put(projectData, `project-${project.id}`);

    return this._waitForRequest(request);
  }

  // Retrieve a project by ID
  async getProject(
    projectId: string
  ): Promise<StoredProject | null> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["meta"], "readonly");
    const store = transaction.objectStore("meta");
    const request = store.get(`project-${projectId}`);

    return this._wrapRequest<StoredProject>(request, (result) => {
      if (!result) return null;
      // Convert arrays back to Uint8Array
      const project: StoredProject = {
        id: result.id,
        nameCiphertext: new Uint8Array(result.nameCiphertext),
        nameNonce: new Uint8Array(result.nameNonce),
        nameTag: new Uint8Array(result.nameTag),
        order: result.order,
      };
      return project;
    });
  }

  // Get all projects
  async getAllProjects(): Promise<StoredProject[]> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["meta"], "readonly");
    const store = transaction.objectStore("meta");
    const request = store.getAll();

    return this._wrapRequest<StoredProject[]>(request, (results) => {
      const projects: StoredProject[] = [];
      results.forEach((item) => {
        if (item.key && item.key.startsWith("project-")) {
          const project: StoredProject = {
            id: item.id,
            nameCiphertext: new Uint8Array(item.nameCiphertext),
            nameNonce: new Uint8Array(item.nameNonce),
            nameTag: new Uint8Array(item.nameTag),
            order: item.order,
          };
          projects.push(project);
        }
      });
      // Sort by order
      projects.sort((a, b) => a.order - b.order);
      return projects;
    });
  }

  // Delete a project (notes in this project should be moved or handled)
  async deleteProject(
    projectId: string
  ): Promise<void> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    // First, reassign any notes in this project to the root (no project)
    await indexedDBPersistence.reassignNotesProject(projectId, "");

    // Delete the project meta entry
    await this.deleteMetaEntry(`project-${projectId}`);
  }

  // ============ Folder Operations ============

  // Store a folder in the meta database
  async setFolder(
    folder: StoredFolder
  ): Promise<void> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["meta"], "readwrite");
    const store = transaction.objectStore("meta");
    const folderData = {
      id: folder.id,
      projectId: folder.projectId,
      nameCiphertext: Array.from(folder.nameCiphertext),
      nameNonce: Array.from(folder.nameNonce),
      nameTag: Array.from(folder.nameTag),
      order: folder.order,
    };
    const request = store.put(folderData, `folder-${folder.id}`);

    return this._waitForRequest(request);
  }

  // Retrieve a folder by ID
  async getFolder(
    folderId: string
  ): Promise<StoredFolder | null> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["meta"], "readonly");
    const store = transaction.objectStore("meta");
    const request = store.get(`folder-${folderId}`);

    return this._wrapRequest<StoredFolder>(request, (result) => {
      if (!result) return null;
      const folder: StoredFolder = {
        id: result.id,
        projectId: result.projectId,
        nameCiphertext: new Uint8Array(result.nameCiphertext),
        nameNonce: new Uint8Array(result.nameNonce),
        nameTag: new Uint8Array(result.nameTag),
        order: result.order,
      };
      return folder;
    });
  }

  // Get all folders for a specific project
  async getFoldersForProject(
    projectId: string
  ): Promise<StoredFolder[]> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["meta"], "readonly");
    const store = transaction.objectStore("meta");
    const request = store.getAll();

    return this._wrapRequest<StoredFolder[]>(request, (results) => {
      const folders: StoredFolder[] = [];
      results.forEach((item) => {
        if (item.key && item.key.startsWith("folder-") && item.projectId === projectId) {
          const folder: StoredFolder = {
            id: item.id,
            projectId: item.projectId,
            nameCiphertext: new Uint8Array(item.nameCiphertext),
            nameNonce: new Uint8Array(item.nameNonce),
            nameTag: new Uint8Array(item.nameTag),
            order: item.order,
          };
          folders.push(folder);
        }
      });
      // Sort by order
      folders.sort((a, b) => a.order - b.order);
      return folders;
    });
  }

  // Delete a folder (notes in this folder should be moved or handled)
  async deleteFolder(
    folderId: string
  ): Promise<void> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    // First, reassign any notes in this folder to the project root or no folder
    await indexedDBPersistence.reassignNotesFolder(folderId, "");

    // Delete the folder meta entry
    await this.deleteMetaEntry(`folder-${folderId}`);
  }

  // ============ Tag Operations ============

  // Encrypt and store tag data for a note
  async setTagData(
    noteId: string,
    tagNames: string[]
  ): Promise<void> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    // Serialize tag names to JSON, then encrypt with AES-GCM using a key derived from note ID
    const jsonString = JSON.stringify(tagNames);
    const jsonBytes = new TextEncoder().encode(jsonString);

    // Generate a random 12-byte nonce for AES-GCM
    const tagNonce = crypto.getRandomValues(new Uint8Array(12));

    // Derive a key from the note ID using SHA-256 + import as AES-GCM key
    const noteIdKeyMaterial = new TextEncoder().encode(noteId);
    const keyMaterial = await crypto.subtle.digest("SHA-256", noteIdKeyMaterial);
    const tagKey = await crypto.subtle.importKey(
      "raw",
      keyMaterial,
      "AES-GCM",
      false,
      ["encrypt", "decrypt"]
    );

    const encryptedTagData = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: tagNonce },
      tagKey,
      jsonBytes
    );

    // Build the tag data: nonce (12 bytes) + ciphertext + tag (16 bytes)
    const tagData = new Uint8Array(12 + encryptedTagData.byteLength);
    tagData.set(tagNonce, 0);
    tagData.set(new Uint8Array(encryptedTagData), 12);

    // Store the tag data in the note record
    // We need to update the note record with the new tagData
    const existingNote = await indexedDBPersistence.getRecord<StoredRecord>(noteId);
    if (!existingNote) {
      throw new IndexedDBError(`Note ${noteId} not found`, "unknown");
    }

    const updatedNote = {
      ...existingNote,
      tagData: tagData,
    };

    await indexedDBPersistence.setRecord(noteId, updatedNote);
  }

  // Retrieve and decrypt tag data for a note
  async getTagData(
    noteId: string
  ): Promise<string[]> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const storedNote = await indexedDBPersistence.getRecord<StoredRecord>(noteId);
    if (!storedNote) return [];

    // Decrypt the tag data
    // The tagData format: nonce (12 bytes) + ciphertext + tag (16 bytes)
    const tagNonce = storedNote.tagData.slice(0, 12);
    const encryptedTagPortion = storedNote.tagData.slice(12);
    const tagTag = encryptedTagPortion.slice(
      encryptedTagPortion.byteLength - 16
    );
    const ciphertext = encryptedTagPortion.slice(
      0,
      encryptedTagPortion.byteLength - 16
    );

    // Derive the same key used for encryption
    const noteIdKeyMaterial = new TextEncoder().encode(noteId);
    const keyMaterial = await crypto.subtle.digest(
      "SHA-256",
      noteIdKeyMaterial
    );
    const cryptoKey = await crypto.subtle.importKey(
      "raw",
      keyMaterial,
      "AES-GCM",
      false,
      ["encrypt", "decrypt"]
    );

    try {
      const decrypted = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: tagNonce },
        cryptoKey,
        ciphertext.concat(tagTag)
      );

      const jsonString = new TextDecoder().decode(decrypted);
      return JSON.parse(jsonString);
    } catch (e) {
      // If decryption fails (e.g., note not yet unlocked), return empty
      return [];
    }
  }

  // Private helper: delete a meta entry
  private async deleteMetaEntry(
    key: string
  ): Promise<void> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["meta"], "readwrite");
    const store = transaction.objectStore("meta");
    const request = store.delete(key);

    await this._waitForRequest(request);
  }

  // Reassign notes from a project to a new projectId
  async reassignNotesProject(
    fromProjectId: string,
    toProjectId: string
  ): Promise<void> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const notes = await this.getAllNotes();
    for (const note of notes) {
      if (note.metadata.projectId === fromProjectId) {
        // Update the note's projectId metadata
        const updatedMetadata = {
          ...note.metadata,
          projectId: toProjectId,
          updatedAt: Date.now(),
        };
        // Create updated record
        const updatedRecord = {
          ...note,
          metadata: updatedMetadata,
        };
        await indexedDBPersistence.setRecord(note.id, updatedRecord);
      }
    }
  }

  // Reassign notes from a folder to a new folderId
  async reassignNotesFolder(
    fromFolderId: string,
    toFolderId: string
  ): Promise<void> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const notes = await this.getAllNotes();
    for (const note of notes) {
      if (note.metadata.folderId === fromFolderId) {
        // Update the note's folderId metadata
        const updatedMetadata = {
          ...note.metadata,
          folderId: toFolderId,
          updatedAt: Date.now(),
        };
        // Create updated record
        const updatedRecord = {
          ...note,
          metadata: updatedMetadata,
        };
        await indexedDBPersistence.setRecord(note.id, updatedRecord);
      }
    }
  }

  // Get all notes (for reassignment operations)
  async getAllNotes(): Promise<StoredRecord[]> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["records"], "readonly");
    const store = transaction.objectStore("records");
    const request = store.getAll();

    return this._wrapRequest<StoredRecord[]>(request, (results) => {
      const notes: StoredRecord[] = [];
      results.forEach((item) => {
        const { userKey: _, id: __, ...record } = item as any;
        notes.push(record as StoredRecord);
      });
      return notes;
    });
  }

  // ============ View Mode Operations ============

  // Store the selected view mode in meta
  async setViewMode(view: "card" | "compact" | "timeline"): Promise<void> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["meta"], "readwrite");
    const store = transaction.objectStore("meta");
    const request = store.put({ view }, "view-mode");

    await this._waitForRequest(request);
  }

  // Retrieve the selected view mode from meta
  async getViewMode(): Promise<"card" | "compact" | "timeline"> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["meta"], "readonly");
    const store = transaction.objectStore("meta");
    const request = store.get(`view-mode`);

    return this._wrapRequest<"card" | "compact" | "timeline">(request, (result) => {
      if (!result) return "card"; // default view mode
      return result.view;
    });
  }

  // Sync Metadata Operations

  // Store sync metadata (last sync timestamp, device ID, version vectors)
  async setSyncMetadata(
    metadata: { lastSync: number; deviceId: string; versionVector: Map<string, number> }
  ): Promise<void> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["meta"], "readwrite");
    const store = transaction.objectStore("meta");
    const metadataJson = JSON.stringify({
      lastSync: metadata.lastSync,
      deviceId: metadata.deviceId,
      versionVector: Array.from(metadata.versionVector.entries()),
    });
    const request = store.put({ key: "sync-metadata", value: metadataJson }, "sync-metadata");

    return this._waitForRequest(request);
  }

  // Retrieve sync metadata
  async getSyncMetadata(): Promise<{ lastSync: number; deviceId: string; versionVector: Map<string, number> } | null> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["meta"], "readonly");
    const store = transaction.objectStore("meta");
    const request = store.get("sync-metadata");

    return this._wrapRequest<{ lastSync: number; deviceId: string; versionVector: Map<string, number> } | null>(request, (result) => {
      if (!result) return null;

      const parsed = JSON.parse(result.value as string) as {
        lastSync: number;
        deviceId: string;
        versionVector: [string, number][];
      };

      const versionVector = new Map<string, number>();
      parsed.versionVector.forEach(([key, value]) => versionVector.set(key, value));

      return {
        lastSync: parsed.lastSync,
        deviceId: parsed.deviceId,
        versionVector,
      };
    });
  }

  // ============ Get all metadata entries (for various lookups) ============
  async getAllMeta(): Promise<Map<string, any>> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["meta"], "readonly");
    const store = transaction.objectStore("meta");
    const request = store.getAll();

    return this._wrapRequest<Map<string, any>>(request, (results) => {
      const map = new Map<string, any>();
      results.forEach((item) => {
        map.set(item.key, item.value);
      });
      return map;
    });
  }

  // ============ Reminder Operations ============

  // Store a single encrypted reminder record
  async setReminder(
    reminder: StoredReminder
  ): Promise<void> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["records"], "readwrite");
    const store = transaction.objectStore("records");

    // Store reminder data attached to the note record's metadata
    // We'll encode the reminder as JSON and store it with a special key
    const reminderKey = `reminder-${reminder.id}`;
    const request = store.put({
      ...reminder,
      userKey: reminderKey,
      id: reminderKey,
    } as any, reminderKey);

    return this._waitForRequest(request);
  }

  // Retrieve a single reminder by reminder ID
  async getReminder(
    reminderId: string
  ): Promise<StoredReminder | null> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["records"], "readonly");
    const store = transaction.objectStore("records");
    const request = store.get(`reminder-${reminderId}`);

    return this._wrapRequest<StoredReminder>(request, (result) => {
      if (!result) return null;
      const { userKey: _, id: __, ...reminder } = result as any;
      return reminder as StoredReminder;
    });
  }

  // Get all reminders attached to a specific note
  async getRemindersForNote(
    noteId: string
  ): Promise<StoredReminder[]> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    // Get all records and filter for reminders attached to this note
    const transaction = this.db!.transaction(["records"], "readonly");
    const store = transaction.objectStore("records");
    const request = store.getAll();

    return this._wrapRequest<StoredReminder[]>(request, (results) => {
      const reminders: StoredReminder[] = [];
      results.forEach((item) => {
        // Check if this record is a reminder for this note
        const key = item.key || "";
        if (key.startsWith("reminder-") && item.userKey === `reminder-${noteId}`) {
          // Hmm, this approach won't work well. Let me reconsider.
          // Actually, we stored the reminder with userKey = reminderKey
          // and id = reminderKey. Let me check the structure differently.
          // The reminder's noteId field tells us which note it's attached to.
          if (item.noteId === noteId) {
            const { userKey: _, id: __, ...reminder } = item as any;
            reminders.push(reminder as StoredReminder);
          }
        }
      });
      // Sort by due date (upcoming first)
      reminders.sort((a, b) => a.dueDate - b.dueDate);
      return reminders;
    });
  }

  // Update a reminder (e.g., mark completed, reschedule)
  async updateReminder(
    reminderId: string,
    updates: Partial<StoredReminder>
  ): Promise<void> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    // First, get the existing reminder
    const existing = await this.getReminder(reminderId);
    if (!existing) {
      throw new IndexedDBError(`Reminder ${reminderId} not found`, "unknown");
    }

    // Merge updates with existing
    const updated: StoredReminder = {
      ...existing,
      ...updates,
      lastTriggered: updates.lastTriggered !== undefined ? updates.lastTriggered : existing.lastTriggered,
    };

    // Store the updated reminder
    await this.setReminder(updated);
  }

  // Delete a reminder
  async deleteReminder(
    reminderId: string
  ): Promise<void> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["records"], "readwrite");
    const store = transaction.objectStore("records");
    const request = store.delete(`reminder-${reminderId}`);

    return this._waitForRequest(request);
  }

  // Delete all reminders for a note
  async deleteAllRemindersForNote(
    noteId: string
  ): Promise<void> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["records"], "readwrite");
    const store = transaction.objectStore("records");
    
    // Get all reminders for this note first
    const reminders = await this.getRemindersForNote(noteId);
    for (const reminder of reminders) {
      const request = store.delete(`reminder-${reminder.id}`);
      await this._waitForRequest(request);
    }
  }

  // Check for overdue reminders
  async checkOverdueReminders(): Promise<StoredReminder[]> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const allReminders = await this.getAllReminders();
    const now = Date.now();
    const overdue: StoredReminder[] = [];

    for (const reminder of allReminders) {
      if (!reminder.isCompleted && !reminder.isDismissed && reminder.dueDate < now) {
        overdue.push(reminder);
      }
    }

    return overdue;
  }

  // Get all reminders across all notes
  async getAllReminders(): Promise<StoredReminder[]> {
    await this.waitUntilReady();
    if (!this.db) throw new DatabaseNotReadyError();

    const transaction = this.db!.transaction(["records"], "readonly");
    const store = transaction.objectStore("records");
    const request = store.getAll();

    return this._wrapRequest<StoredReminder[]>(request, (results) => {
      const reminders: StoredReminder[] = [];
      results.forEach((item) => {
        const key = item.key || "";
        if (key.startsWith("reminder-")) {
          const { userKey: _, id: __, ...reminder } = item as any;
          reminders.push(reminder as StoredReminder);
        }
      });
      // Sort by due date (upcoming first)
      reminders.sort((a, b) => a.dueDate - b.dueDate);
      return reminders;
    });
  }
}

// Export a singleton instance for convenience
export const indexedDBPersistence = new IndexedDBPersistence();

// Export types for external use
export type {
  StoredProject,
  StoredFolder,
  IndexedDBRecordMetadata,
  StoredRecord,
  StoredViewMode,
  StoredReminder,
  StoredReminderMetadata,
}

// Initialize on first access (lazy)
// This ensures the database is created before any operations
export async function ensureInitialized(): Promise<IDBDatabase> {
  return indexedDBPersistence.init();
}