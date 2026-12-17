import { decodeBase64Url, getHeader, extractBody, htmlToText, parseMessage, parseAuthCallback, GMAIL_SCOPE } from "@/lib/gmail-service";

const b64u = (s: string) => Buffer.from(s, "utf8").toString("base64url");

describe("gmail parsing", () => {
  test("decodeBase64Url handles url-safe chars and utf8", () => {
    expect(decodeBase64Url(b64u("héllo wörld ✓ ??>>"))).toBe("héllo wörld ✓ ??>>");
    expect(decodeBase64Url("")).toBe("");
  });

  test("getHeader is case-insensitive", () => {
    const h = [{ name: "SUBJECT", value: " Hi " }];
    expect(getHeader(h, "Subject")).toBe("Hi");
    expect(getHeader(h, "From")).toBe("");
    expect(getHeader(undefined, "From")).toBe("");
  });

  test("htmlToText strips tags and decodes entities", () => {
    expect(htmlToText("<style>x{}</style><p>a &amp; b&nbsp;c</p><p>d&#39;s &#x41;</p>")).toBe("a & b c\nd's A");
  });

  test("extractBody prefers text/plain in multipart/alternative", () => {
    const payload = {
      mimeType: "multipart/alternative",
      parts: [
        { mimeType: "text/html", body: { data: b64u("<b>html</b>") } },
        { mimeType: "text/plain", body: { data: b64u("plain") } },
      ],
    };
    expect(extractBody(payload)).toBe("plain");
  });

  test("extractBody falls back to html and walks nested parts, ignoring attachments", () => {
    const payload = {
      mimeType: "multipart/mixed",
      parts: [
        { mimeType: "text/plain", filename: "a.txt", body: { data: b64u("attachment") } },
        { mimeType: "multipart/alternative", parts: [{ mimeType: "text/html", body: { data: b64u("<p>Hello<br>World</p>") } }] },
      ],
    };
    expect(extractBody(payload)).toBe("Hello\nWorld");
    expect(extractBody(undefined)).toBe("");
  });

  test("parseMessage builds payload with link and dates", () => {
    const p = parseMessage({
      id: "abc", threadId: "t1", snippet: "Hi &amp; bye", internalDate: "1700000000000",
      payload: { mimeType: "text/plain", headers: [{ name: "From", value: "a@b.c" }], body: { data: b64u("body") } },
    }, 5);
    expect(p).toMatchObject({
      gmailId: "abc", threadId: "t1", subject: "(no subject)", from: "a@b.c", date: 1700000000000,
      snippet: "Hi & bye", body: "body", link: "https://mail.google.com/mail/u/0/#inbox/abc", savedAt: 5,
    });
  });
});

describe("oauth callback", () => {
  const ok = `#access_token=tok&expires_in=3600&scope=${encodeURIComponent(GMAIL_SCOPE)}&state=s1&token_type=Bearer`;
  test("accepts valid", () => {
    const t = parseAuthCallback(ok, "s1", 1000);
    expect(t.accessToken).toBe("tok");
    expect(t.expiresAt).toBe(1000 + 3600_000);
  });
  test("rejects bad state, denial, missing scope", () => {
    expect(() => parseAuthCallback(ok, "other")).toThrow(/state/);
    expect(() => parseAuthCallback(ok, null)).toThrow(/state/);
    expect(() => parseAuthCallback("#error=access_denied&state=s1", "s1")).toThrow(/denied/);
    expect(() => parseAuthCallback("#access_token=t&scope=email&state=s1", "s1")).toThrow(/permission/);
  });
});
