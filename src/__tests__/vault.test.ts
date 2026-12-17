import "fake-indexeddb/auto";
import { createKeyring, unlockKeyring } from "../lib/crypto-service";
import { indexedDBPersistence } from "../lib/indexeddb-persistence";
import { getItem, listItems, putItem, removeItem } from "../lib/vault";

const note = (title: string) => ({
  title,
  content: "body of " + title,
  projectId: "",
  folderId: "",
  tags: ["a", "b"],
  createdAt: 1,
});

describe("vault + indexeddb persistence", () => {
  beforeEach(async () => {
    await indexedDBPersistence.clearAll();
  });

  test("stores only ciphertext, never plaintext", async () => {
    const { session } = await createKeyring("pw", "d".repeat(32), 1000);
    await putItem(session, "note", "n1", note("Secret title"));
    const raw = JSON.stringify(await indexedDBPersistence.getAllRecords());
    expect(raw).not.toContain("Secret title");
    expect(raw).not.toContain("body of");
  });

  test("create, read, list, delete (tombstone) and outbox", async () => {
    const { session } = await createKeyring("pw", "d".repeat(32), 1000);
    await putItem(session, "note", "n1", note("one"));
    await putItem(session, "note", "n2", note("two"));
    expect((await getItem(session, "note", "n1"))?.data.title).toBe("one");
    expect((await listItems(session, "note")).items).toHaveLength(2);
    expect((await listItems(session, "project")).items).toHaveLength(0);
    await removeItem("note", "n1");
    expect((await listItems(session, "note")).items.map((i) => i.id)).toEqual(["n2"]);
    expect((await indexedDBPersistence.getRecord("n1"))?.deleted).toBe(true);
    expect((await indexedDBPersistence.getOutboxIds()).sort()).toEqual(["n1", "n2"]);
  });

  test("records written on one device are readable on another, wrong key fails", async () => {
    const a = await createKeyring("pw", "a".repeat(32), 1000);
    await putItem(a.session, "note", "n1", note("shared"));
    const b = await unlockKeyring(a.keyring, "pw", "b".repeat(32));
    expect((await getItem(b, "note", "n1"))?.data.title).toBe("shared");
    const other = await createKeyring("pw", "c".repeat(32), 1000);
    const res = await listItems(other.session, "note");
    expect(res.items).toHaveLength(0);
    expect(res.failed).toBe(1);
  });

  test("a ciphertext moved to another record id fails to decrypt", async () => {
    const { session } = await createKeyring("pw", "d".repeat(32), 1000);
    await putItem(session, "note", "n1", note("one"));
    const rec = (await indexedDBPersistence.getRecord("n1"))!;
    await indexedDBPersistence.putRecord({ ...rec, id: "n9" });
    const res = await listItems(session, "note");
    expect(res.items.map((i) => i.id)).toEqual(["n1"]);
    expect(res.failed).toBe(1);
  });
});
