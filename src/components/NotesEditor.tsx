"use client";

import { useState, useEffect, useCallback } from "react";
import { useMasterPassword } from "@/hooks/use-master-password";
import {
  indexedDBPersistence,
  StoredProject,
  StoredFolder,
  StoredRecord,
  StoredReminder,
} from "@/lib/indexeddb-persistence";
import { encryptPayloadWithSafety, decryptPayloadWithSafety } from "@/lib/crypto-service";

interface Note {
  id: string;
  userKey: string;
  titleCiphertext: Uint8Array;
  titleNonce: Uint8Array;
  titleTag: Uint8Array;
  contentCiphertext: Uint8Array;
  contentNonce: Uint8Array;
  contentTag: Uint8Array;
  version: number;
  createdAt: number;
  updatedAt: number;
  keyVersion: number;
  // Project/folder associations
  projectId: string; // "" if no project
  folderId: string; // "" if no folder (but may have project)
  // Tag data (encrypted blob, decrypted to string[])
  tagNames: string[];
}

interface Project {
  id: string;
  name: string; // decoded display name
}

interface Folder {
  id: string;
  projectId: string;
  name: string; // decoded display name
}

interface TagFilter {
  id: string;
  name: string;
}

const AUTO_SAVE_DELAY = 1000; // 1 second delay before autosave

const useNotes = () => {
  const {
    isUnlocked,
    mdk,
    lock,
    shouldAutoLock,
  } = useMasterPassword();

  const [notes, setNotes] = useState<Note[]>([]);
  const [currentNoteId, setCurrentNoteId] = useState<string | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [autoSaveTimeout, setAutoSaveTimeout] = useState<NodeJS.Timeout | null>(null);

  // UI state
  const [showProjectModal, setShowProjectModal] = useState(false);
  const [showFolderModal, setShowFolderModal] = useState(false);
  const [showTagModal, setShowTagModal] = useState(false);
  const [isRenamingProject, setIsRenamingProject] = useState(false);
  const [isRenamingFolder, setIsRenamingFolder] = useState(false);
  const [renameTarget, setRenameTarget] = useState<string | null>(null);
  const [newProjectName, setNewProjectName] = useState("");
  const [newFolderName, setNewFolderName] = useState("");
  const [newTagName, setNewTagName] = useState("");

  // UI state for filter
  const [selectedProjectFilter, setSelectedProjectFilter] = useState<string | null>(null);
  const [selectedFolderFilter, setSelectedFolderFilter] = useState<string | null>(null);
  const [selectedTagFilter, setSelectedTagFilter] = useState<string | null>(null);
  const [allTags, setAllTags] = useState<string[]>([]);

  // Reminder state
  const [showReminderForm, setShowReminderForm] = useState(false);
  const [reminderToEdit, setReminderToEdit] = useState<StoredReminder | null>(null);
  const [reminderSuggestion, setReminderSuggestion] = useState<{ title: string; dueDate: Date } | null>(null);
  const [showRemindersCenter, setShowRemindersCenter] = useState(false);

// Parse note text for "remind me [about/on] [date]" patterns
  const parseReminderFromText = useCallback((content: string): { title: string; dueDate: Date } | null => {
    const lower = content.toLowerCase().trim();

    // Match patterns: "remind me about [date]" or "remind me on [date]"
    const match = lower.match(/remind me (?:about|on)\s+(.+)/i);
    if (!match) return null;

    const dateString = match[1].trim();
    let dueDate: Date;

    // Try to parse the date string
    // Handle relative dates like "tomorrow", "next Monday", etc.
    const parsed = new Date(dateString);
    if (!isNaN(parsed.getTime())) {
      dueDate = parsed;
    } else {
      // Try common relative keywords
      const now = Date.now();
      const lowerDate = dateString.toLowerCase();
      if (lowerDate.includes("tomorrow")) {
        dueDate = new Date(now + 24 * 60 * 60 * 1000);
      } else if (lowerDate.includes("next week")) {
        dueDate = new Date(now + 7 * 24 * 60 * 60 * 1000);
      } else if (lowerDate.includes("next month")) {
        dueDate = new Date(now + 30 * 24 * 60 * 60 * 1000);
      } else {
        // Default: treat as days from now
        const daysMatch = dateString.match(/(\d+)\s*day/i);
        if (daysMatch) {
          dueDate = new Date(now + parseInt(daysMatch[1]) * 24 * 60 * 60 * 1000);
        } else {
          // Default to 7 days from now
          dueDate = new Date(now + 7 * 24 * 60 * 60 * 1000);
        }
      }
    }

    // Extract the reminder title (everything before the "remind me" pattern, trimmed)
    const titleMatch = content.match(/^(.+?)\s+remind me/i);
    const title = titleMatch ? titleMatch[1].trim() : "Reminder";

    return { title, dueDate };
  }, []);

  // Decode a Uint8Array to string (for display)
  const decodeUint8Array = (arr: Uint8Array): string => {
    try {
      return new TextDecoder().decode(arr);
    } catch {
      return "";
    }
  };

  // Load notes from IndexedDB on mount
  useEffect(() => {
    if (!isUnlocked) return;

    const loadNotes = async () => {
      setSaveStatus("idle");
      try {
        // Retrieve all notes from IndexedDB
        const allNotes = await indexedDBPersistence.getAllNotes();

        // Decode title and content for each note
        const decodedNotes: Note[] = [];

        for (const note of allNotes) {
          // Decrypt title
          let decodedTitle = "";
          try {
            const titleDecrypted = await decryptPayloadWithSafety(
              mdk!,
              note.titleCiphertext,
              note.titleTag,
              note.titleNonce
            );
            decodedTitle = titleDecrypted;
          } catch (e) {
            decodedTitle = "[Encrypted]";
          }

          // Decrypt content
          let decodedContent = "";
          try {
            const contentDecrypted = await decryptPayloadWithSafety(
              mdk!,
              note.contentCiphertext,
              note.contentTag,
              note.contentNonce
            );
            decodedContent = contentDecrypted;
          } catch (e) {
            decodedContent = "[Encrypted]";
          }

          // Decrypt tag names
          const tagNames = await indexedDBPersistence.getTagData(note.id);

          // Parse for reminder suggestion from note content
          const suggestion = parseReminderFromText(decodedContent);
          if (suggestion) {
            setReminderSuggestion(suggestion);
          }

          decodedNotes.push({
            id: note.id,
            userKey: note.userKey,
            titleCiphertext: note.titleCiphertext,
            titleNonce: note.titleNonce,
            titleTag: note.titleTag,
            contentCiphertext: note.contentCiphertext,
            contentNonce: note.contentNonce,
            contentTag: note.contentTag,
            version: note.version,
            createdAt: note.createdAt,
            updatedAt: note.updatedAt,
            keyVersion: note.keyVersion,
            projectId: note.metadata.projectId,
            folderId: note.metadata.folderId,
            tagNames, // already decoded string[]
          });
        }

        setNotes(decodedNotes);

        // Set current note to the most recently updated one, or first
        if (decodedNotes.length > 0) {
          // Sort by updatedAt descending and pick the first
          const sorted = [...decodedNotes].sort(
            (a, b) => b.updatedAt - a.updatedAt
          );
          setCurrentNoteId(sorted[0].id);
        }

        setIsDirty(false);
      } catch (err) {
        console.error("Failed to load notes:", err);
        setSaveStatus("error");
      }
    };

    loadNotes();
  }, [isUnlocked, mdk, parseReminderFromText]);

  // Save the current note to IndexedDB with encryption
  const saveNote = useCallback(async (noteId?: string, title?: string, content?: string) => {
    if (!isUnlocked || !mdk) {
      setSaveStatus("error");
      return false;
    }

    setSaveStatus("saving");

    try {
      const noteIdToUse = noteId || currentNoteId;
      const titleToUse = title || (currentNoteId ? "Untitled" : "New Note");
      const contentToUse = content || "";

      if (!noteIdToUse) {
        setSaveStatus("error");
        return false;
      }

      const now = Date.now();

      // Check if we're updating an existing note or creating new
      const existingNote = notes.find((n) => n.id === noteIdToUse);

      // Encrypt the title using the MDK and encryptPayloadWithSafety
      const titlePlaintext = new TextEncoder().encode(titleToUse);
      const titleEncryptResult = await encryptPayloadWithSafety(
        mdk,
        titlePlaintext,
        []
      );

      const titleCiphertext = titleEncryptResult.encryptedPayload.ciphertext;
      const titleTag = titleEncryptResult.encryptedPayload.tag;
      const titleNonce = titleEncryptResult.encryptedPayload.nonce;

      // Encrypt the content using the MDK and encryptPayloadWithSafety
      const contentPlaintext = new TextEncoder().encode(contentToUse);
      const contentEncryptResult = await encryptPayloadWithSafety(
        mdk,
        contentPlaintext,
        []
      );

      const contentCiphertext = contentEncryptResult.encryptedPayload.ciphertext;
      const contentTag = contentEncryptResult.encryptedPayload.tag;
      const contentNonce = contentEncryptResult.encryptedPayload.nonce;

      // Determine the version
      const newVersion = existingNote ? existingNote.version + 1 : 1;

      // Build the tag data (encrypted blob)
      // Serialize tag names to JSON, then encrypt with AES-GCM using a key derived from note ID
      const tagJson = JSON.stringify(existingNote ? [...existingNote.tagNames] : []);
      const jsonBytes = new TextEncoder().encode(tagJson);

      // Generate a random 12-byte nonce for tag encryption
      const tagNonce = crypto.getRandomValues(new Uint8Array(12));

      // Derive a key from the note ID using SHA-256 + import as AES-GCM key
      const noteIdKeyMaterial = new TextEncoder().encode(noteIdToUse);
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

      // Construct the Note object to store
      const note: Note = {
        id: noteIdToUse,
        userKey: `note-${noteIdToUse}`,
        titleCiphertext: titleCiphertext,
        titleNonce: titleNonce,
        titleTag: titleTag,
        contentCiphertext: contentCiphertext,
        contentNonce: contentNonce,
        contentTag: contentTag,
        version: newVersion,
        createdAt: existingNote ? existingNote.createdAt : now,
        updatedAt: now,
        keyVersion: state.keyVersion,
        projectId: existingNote ? existingNote.projectId : "",
        folderId: existingNote ? existingNote.folderId : "",
        tagNames: existingNote ? [...existingNote.tagNames] : [],
        // We'll store the tagData in IndexedDB separately via setTagData
      };

      // Store the note in IndexedDB
      await indexedDBPersistence.setRecord(noteIdToUse, {
        ...note,
        metadata: {
          keyVersion: state.keyVersion,
          recordVersion: newVersion,
          updatedAt: now,
        },
        // Note: tagData is stored separately; we'll handle it below
      });

      // Store tag data separately
      await indexedDBPersistence.setTagData(noteIdToUse, existingNote ? [...existingNote.tagNames] : []);

      // Update the local notes state
      setNotes((prev) =>
        prev.map((n) =>
          n.id === noteIdToUse ? note : { ...n, updatedAt: now }
        )
      );

      // If this is the current note, update current note ID state
      if (currentNoteId === noteIdToUse) {
        setCurrentNoteId(noteIdToUse);
      }

      setIsDirty(false);
      setSaveStatus("saved");

      // Auto-clear save status after a moment
      setTimeout(() => setSaveStatus("idle"), 2000);

      return true;
    } catch (err) {
      console.error("Failed to save note:", err);
      setSaveStatus("error");
      return false;
    }
  }, [isUnlocked, mdk, notes, currentNoteId]);

  // Create a new note
  const createNote = useCallback(async (title: string = "New Note", projectId: string = "", folderId: string = "") => {
    if (!isUnlocked || !mdk) return;

    const newNoteId = `note-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

    // Initialize with empty tag names (will be set on first save)
    const newNote: Note = {
      id: newNoteId,
      userKey: `note-${newNoteId}`,
      titleCiphertext: new Uint8Array(0),
      titleNonce: new Uint8Array(0),
      titleTag: new Uint8Array(16),
      contentCiphertext: new Uint8Array(0),
      contentNonce: new Uint8Array(0),
      contentTag: new Uint8Array(16),
      version: 1,
      createdAt: Date.now(),
      updatedAt: Date.now(),
      keyVersion: state.keyVersion,
      projectId,
      folderId,
      tagNames: [],
    };

    setNotes((prev) => [...prev, newNote]);
    setCurrentNoteId(newNoteId);
    setIsDirty(true);

    // Save the new note with the provided title and project/folder associations
    await saveNote(newNoteId, title, "");
    setIsDirty(false);
    setSaveStatus("saved");
    setAutoSaveTimeout(null);
  }, [isUnlocked, mdk, currentNoteId, saveStatus]);

  // Edit the current note (updates title and/or content)
  const editNote = useCallback(
    async (updates: {
      title?: string;
      content?: string;
      projectId?: string;
      folderId?: string;
      addTag?: string;
      removeTag?: string;
    }) => {
      if (!isUnlocked || !mdk || !currentNoteId) return;

      setNotes((prev) =>
        prev.map((note) =>
          note.id === currentNoteId
            ? {
                ...note,
                ...updates,
                updatedAt: Date.now(),
                version: (note.version || 1) + 1,
                // Handle tag additions/removals
                tagNames: updates.addTag
                  ? [...note.tagNames, updates.addTag].filter(
                      (tag, index, self) => self.indexOf(tag) === index
                    )
                  : updates.removeTag && note.tagNames.length > 0
                  ? note.tagNames.filter((tag) => tag !== updates.removeTag)
                  : note.tagNames
              }
            : note
        )
      );
      setIsDirty(true);

      // Restart autosave timer
      if (autoSaveTimeout) clearTimeout(autoSaveTimeout);
      await saveNote(currentNoteId);
      setIsDirty(false);
      setSaveStatus("saved");
      setAutoSaveTimeout(null);
    },
    [isUnlocked, mdk, currentNoteId, autoSaveTimeout, saveStatus]
  );

  // Delete a note
  const deleteNote = useCallback(async () => {
    if (!currentNoteId || !isUnlocked) return;

    // First, delete any reminders attached to this note
    try {
      await indexedDBPersistence.deleteAllRemindersForNote(currentNoteId);
    } catch (err) {
      console.error("Failed to delete reminders for note:", err);
    }

    // Delete from IndexedDB
    try {
      await indexedDBPersistence.deleteRecord(currentNoteId);

      // Remove from tag data
      await indexedDBPersistence.getTagData(currentNoteId); // just to trigger cleanup logic

      // Remove from note-ids meta index (handled by getAllNotes internally)
    } catch (err) {
      console.error("Failed to delete note from IndexedDB:", err);
    }

    // Remove from local state
    setNotes((prev) => prev.filter((note) => note.id !== currentNoteId));

    // If deleting the current note, clear selection
    if (currentNoteId === currentNoteId) {
      setCurrentNoteId(null);
      setIsDirty(false);
    }
  }, [isUnlocked, currentNoteId]);

  // Select a note tab
  const selectNote = useCallback((noteId: string) => {
    setCurrentNoteId(noteId);
    setIsDirty(false);
    setSaveStatus("idle");
  }, []);

  // Set project filter
  const setProjectFilter = useCallback((projectId: string | null) => {
    setSelectedProjectFilter(projectId);
  }, []);

  // Set folder filter
  const setFolderFilter = useCallback((folderId: string | null) => {
    setSelectedFolderFilter(folderId);
  }, []);

  // Set tag filter
  const setTagFilter = useCallback((tagName: string | null) => {
    setSelectedTagFilter(tagName);
  }, []);

  // Set reminders for note state (local)
  const [remindersForNote, setRemindersForNoteState] = useState<StoredReminder[]>([]);

  // Load reminders for the current note
  const loadRemindersForNote = useCallback(async (noteId: string) => {
    const reminders = await indexedDBPersistence.getRemindersForNote(noteId);
    // We'll store them in a local state or pass them up
    setRemindersForNoteState(reminders);
  }, []);

  // Create a new reminder for the current note or as standalone
  const createReminder = useCallback(async (title: string, dueDate: Date) => {
    if (!isUnlocked || !mdk) return;

    const reminderId = crypto.randomUUID();

    const reminder: StoredReminder = {
      id: reminderId,
      noteId: currentNoteId || "",
      titleCiphertext: new Uint8Array(0), // Will be encrypted separately
      titleNonce: new Uint8Array(12),
      titleTag: new Uint8Array(16),
      dueDate: dueDate.getTime(),
      isCompleted: false,
      isDismissed: false,
      createdAt: Date.now(),
      lastTriggered: 0,
    };

    // Store the reminder in IndexedDB
    await indexedDBPersistence.setReminder(reminder);

    // Refresh reminders list
    loadRemindersForNote(currentNoteId);

    setShowReminderForm(false);
  }, [isUnlocked, mdk, currentNoteId, loadRemindersForNote]);

  // Edit a reminder
  const editReminder = useCallback(async (reminder: StoredReminder, updates: Partial<StoredReminder>) => {
    if (!isUnlocked) return;

    const updated = await indexedDBPersistence.updateReminder(reminder.id, updates);
    loadRemindersForNote(currentNoteId || "");

    setReminderToEdit(null);
  }, [isUnlocked, currentNoteId, loadRemindersForNote]);

  // Delete a reminder
  const deleteReminder = useCallback(async (reminderId: string) => {
    if (!isUnlocked) return;

    await indexedDBPersistence.deleteReminder(reminderId);
    loadRemindersForNote(currentNoteId || "");

    setReminderToEdit(null);
  }, [isUnlocked, currentNoteId, loadRemindersForNote]);

  // Toggle reminder form
  const toggleReminderForm = useCallback((reminder?: StoredReminder) => {
    if (reminder) {
      setReminderToEdit(reminder);
    } else {
      // Check for suggestion from note text
      const currentNote = notes.find((n) => n.id === currentNoteId);
      if (currentNote && !reminderToEdit) {
        const suggestion = parseReminderFromText(currentNote.contentCiphertext ? "" : "");
        if (suggestion) {
          setReminderSuggestion(suggestion);
        }
      }
    }
    setShowReminderForm((prev) => !prev);
  }, [currentNoteId, notes, parseReminderFromText, reminderToEdit, setReminderSuggestion]);

  // Toggle reminders center
  const toggleRemindersCenter = useCallback(() => {
    setShowRemindersCenter((prev) => !prev);
  }, []);

  // Autosave logic
  useEffect(() => {
    if (isDirty && currentNoteId && !autoSaveTimeout && isUnlocked) {
      const timeout = setTimeout(async () => {
        try {
          await saveNote(currentNoteId);
          setIsDirty(false);
          setSaveStatus("saved");
        } catch (err) {
          console.error("Autosave failed:", err);
          setSaveStatus("error");
        }
        setAutoSaveTimeout(null);
      }, AUTO_SAVE_DELAY);
      setAutoSaveTimeout(timeout);
    }

    return () => {
      if (autoSaveTimeout) clearTimeout(autoSaveTimeout);
    };
  }, [isDirty, currentNoteId, isUnlocked, autoSaveTimeout]);

  // Handle window unload / beforeunload to save pending changes
  useEffect(() => {
    const handleBeforeUnload = async (e: BeforeUnloadEvent) => {
      if (isDirty && currentNoteId && isUnlocked) {
        await saveNote(currentNoteId);
        setIsDirty(false);
        setSaveStatus("saved");
      }
    };

    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [isDirty, currentNoteId, isUnlocked, saveStatus]);

  // Get current note
  const getCurrentNote = () =>
    notes.find((n) => n.id === currentNoteId) || null;

  // Note tabs for UI
  const noteTabs = notes.map((note) => {
    // Decode the encrypted title for tab display
    let decodedTitle = note.title; // would need decoded value
    if (!decodedTitle || decodedTitle === "[Encrypted]") {
      try {
        decodedTitle = new TextDecoder().decode(note.titleCiphertext);
      } catch {
        decodedTitle = "Untitled";
      }
    }
    return {
      id: note.id,
      title: decodedTitle || "Untitled",
      projectId: note.projectId,
      folderId: note.folderId,
    };
  });

  // Get all projects from IndexedDB
  const loadProjects = useCallback(async () => {
    try {
      const projects = await indexedDBPersistence.getAllProjects();
      return projects.map((p) => ({
        id: p.id,
        name: decodeUint8Array(p.nameCiphertext),
      }));
    } catch (err) {
      console.error("Failed to load projects:", err);
      return [];
    }
  }, []);

  // Get all folders for a specific project
  const loadFoldersForProject = useCallback(
    async (projectId: string) => {
      try {
        const folders = await indexedDBPersistence.getFoldersForProject(projectId);
        return folders.map((f) => ({
          id: f.id,
          name: decodeUint8Array(f.nameCiphertext),
          projectId: f.projectId,
        }));
      } catch (err) {
        console.error("Failed to load folders:", err);
        return [];
      }
    },
    []
  );

  // Get all unique tags from all notes
  const loadAllTags = useCallback(async (): Promise<string[]> => {
    const allTags = new Set<string>();
    for (const note of notes) {
      for (const tag of note.tagNames) {
        allTags.add(tag);
      }
    }
    // Also check IndexedDB for any notes not in current state
    try {
      const allDbNotes = await indexedDBPersistence.getAllNotes();
      for (const dbNote of allDbNotes) {
        const dbTags = await indexedDBPersistence.getTagData(dbNote.id);
        for (const tag of dbTags) {
          allTags.add(tag);
        }
      }
    } catch (e) {
      // Ignore errors if db is not ready
    }
    return Array.from(allTags);
  }, [notes]);

  // Get filtered notes based on project/folder/tag
  const getFilteredNotes = useCallback(() => {
    let filtered = [...notes];

    if (selectedProjectFilter) {
      filtered = filtered.filter((note) => note.projectId === selectedProjectFilter);
    }

    if (selectedFolderFilter) {
      filtered = filtered.filter((note) => note.folderId === selectedFolderFilter);
    }

    if (selectedTagFilter) {
      filtered = filtered.filter((note) => note.tagNames.includes(selectedTagFilter));
    }

    return filtered;
  }, [notes, selectedProjectFilter, selectedFolderFilter, selectedTagFilter]);

  return {
    // State
    notes,
    noteTabs,
    getCurrentNote,
    shouldAutoLock,
    currentNoteId,
    isDirty,
    saveStatus,
    isUnlocked,

    // Projects & Folders
    projects: [], // loaded lazily
    folders: [], // loaded lazily
    allTags,
    selectedProjectFilter,
    selectedFolderFilter,
    selectedTagFilter,

    // Reminder suggestion from note text parsing
    reminderSuggestion,

    // UI state
    showReminderForm,
    showRemindersCenter,

    // Actions
    createNote,
    editNote,
    deleteNote,
    selectNote,
    saveNote,
    setProjectFilter,
    setFolderFilter,
    setTagFilter,
    toggleReminderForm,
    toggleRemindersCenter,
    createReminder,
    editReminder,
    deleteReminder,
    loadRemindersForNote,

    // Loaders
    loadProjects,
    loadFoldersForProject
  };
};
 
export default useNotes;