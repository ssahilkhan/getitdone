// Lightweight date/deadline recognition for note text.
// Never creates reminders automatically - only suggests, for user confirmation.

export interface ReminderSuggestion {
  title: string;
  dueDate: Date;
  /** The part of the text that triggered the suggestion */
  snippet: string;
}

const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];
const DAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

const DEFAULT_HOUR = 9;

function monthIndex(name: string): number {
  const n = name.toLowerCase().replace(/\.$/, "");
  if (n.length < 3) return -1;
  if (n === "sept") return 8;
  return MONTHS.findIndex((m) => m === n || (n.length === 3 && m.startsWith(n)));
}

function dayIndex(name: string): number {
  const n = name.toLowerCase();
  if (n.length < 3) return -1;
  return DAYS.findIndex((d) => d === n || (n.length === 3 && d.startsWith(n)));
}

/** Build a valid local date or null (rejects e.g. Feb 31). */
function makeDate(y: number, m: number, d: number, h = DEFAULT_HOUR, min = 0): Date | null {
  const date = new Date(y, m, d, h, min, 0, 0);
  if (date.getFullYear() !== y || date.getMonth() !== m || date.getDate() !== d) return null;
  return date;
}

/** Next occurrence of month/day at or after today; rolls to next year if passed. */
function upcomingMonthDay(m: number, d: number, now: Date): Date | null {
  let date = makeDate(now.getFullYear(), m, d);
  if (date && date.getTime() <= now.getTime()) date = makeDate(now.getFullYear() + 1, m, d);
  return date;
}

/** Parse "5pm", "5:30 pm", "17:30" at the start of s. Returns [hour, minute, consumedLength]. */
function parseTime(s: string): { h: number; min: number; len: number } | null {
  const m = s.match(/^\s*(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const min = m[2] ? parseInt(m[2], 10) : 0;
  const ap = m[3]?.toLowerCase();
  if (!ap && !m[2] && !/^\s*at\s/i.test(s)) return null; // bare number is not a time
  if (min > 59) return null;
  if (ap) {
    if (h < 1 || h > 12) return null;
    if (ap === "pm" && h < 12) h += 12;
    if (ap === "am" && h === 12) h = 0;
  } else if (h > 23) return null;
  return { h, min, len: m[0].length };
}

/**
 * Parse a date expression at the START of `input`.
 * Returns the date and how many characters were consumed, or null.
 */
function parseDateExpr(input: string, now: Date): { date: Date; len: number } | null {
  const s = input.replace(/^\s+/, "");
  const offset = input.length - s.length;
  let isWeekday = false;
  let m: RegExpMatchArray | null;
  let base: Date | null = null;

  if ((m = s.match(/^(?:on\s+|the\s+)?(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/i))) {
    base = makeDate(+m[1], +m[2] - 1, +m[3]);
  } else if ((m = s.match(/^(?:on\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/i))) {
    const mo = +m[1] - 1, d = +m[2];
    if (m[3]) {
      const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
      base = makeDate(y, mo, d);
    } else base = upcomingMonthDay(mo, d, now);
  } else if ((m = s.match(/^(?:on\s+)?([a-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s+(\d{4}))?\b/i)) && monthIndex(m[1]) >= 0) {
    const mo = monthIndex(m[1]);
    base = m[3] ? makeDate(+m[3], mo, +m[2]) : upcomingMonthDay(mo, +m[2], now);
  } else if ((m = s.match(/^(?:on\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]{3,9})\.?(?:,?\s+(\d{4}))?\b/i)) && monthIndex(m[2]) >= 0) {
    const mo = monthIndex(m[2]);
    base = m[3] ? makeDate(+m[3], mo, +m[1]) : upcomingMonthDay(mo, +m[1], now);
  } else if ((m = s.match(/^today\b/i))) {
    base = makeDate(now.getFullYear(), now.getMonth(), now.getDate());
  } else if ((m = s.match(/^tomorrow\b/i))) {
    base = makeDate(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  } else if ((m = s.match(/^in\s+(\d+)\s+(day|week)s?\b/i))) {
    const n = +m[1] * (m[2].toLowerCase() === "week" ? 7 : 1);
    base = makeDate(now.getFullYear(), now.getMonth(), now.getDate() + n);
  } else if ((m = s.match(/^next\s+week\b/i))) {
    base = makeDate(now.getFullYear(), now.getMonth(), now.getDate() + 7);
  } else if ((m = s.match(/^(next\s+|this\s+|on\s+)?([a-z]{3,9})\b/i)) && dayIndex(m[2]) >= 0) {
    const target = dayIndex(m[2]);
    let ahead = (target - now.getDay() + 7) % 7;
    if ((m[1] || "").trim().toLowerCase() === "next" && ahead === 0) ahead = 7;
    base = makeDate(now.getFullYear(), now.getMonth(), now.getDate() + ahead);
    isWeekday = true;
  } else {
    return null;
  }
  if (!m || !base) return null;
  let len = offset + m[0].length;

  const t = parseTime(s.slice(m[0].length));
  if (t) {
    base.setHours(t.h, t.min, 0, 0);
    len += t.len;
  }
  // A weekday whose time already passed today means the following week
  if (isWeekday && base.getTime() <= now.getTime()) base.setDate(base.getDate() + 7);
  return { date: base, len };
}

/** Public helper: parse a single date expression (whole string must start with a date). */
export function parseNaturalDate(input: string, now: Date = new Date()): Date | null {
  return parseDateExpr(input.trim(), now)?.date ?? null;
}

function contextTitle(text: string, index: number, fallback = "Reminder"): string {
  // Use the sentence/line containing the match, minus the trigger phrase handled by caller.
  const start = Math.max(text.lastIndexOf("\n", index - 1), text.lastIndexOf(". ", index - 1) + 1, -1) + 1;
  const before = text.slice(start, index).replace(/[\s\-:,;*••]+$/g, "").replace(/^[\s\-*••]+/, "").trim();
  return before.length > 0 ? before.slice(0, 80) : fallback;
}

const TRIGGERS: RegExp[] = [
  /\b(?:due(?:\s+(?:on|by))?|deadline(?:\s+is)?|by|before|remind me(?:\s+(?:on|about|at))?|on)\b[:\s]+/gi,
];

/**
 * Scan note text for date/deadline phrases. `now` is injectable for tests.
 * Only future dates are suggested.
 */
export function scanForReminderSuggestions(
  noteTitle: string,
  noteContent: string,
  now: Date = new Date()
): ReminderSuggestion[] {
  const text = `${noteTitle}\n${noteContent}`.trim();
  if (!text) return [];
  const out: ReminderSuggestion[] = [];

  const consumed: Array<[number, number]> = [];
  for (const re of TRIGGERS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const afterIdx = m.index + m[0].length;
      const parsed = parseDateExpr(text.slice(afterIdx, afterIdx + 60), now);
      if (!parsed || parsed.date.getTime() <= now.getTime()) continue;
      const trigger = m[0].trim().toLowerCase();
      const end = afterIdx + parsed.len;
      consumed.push([m.index, end]);
      out.push({
        title: trigger.startsWith("remind") ? contextTitleAfter(text, end, m.index) : contextTitle(text, m.index),
        dueDate: parsed.date,
        snippet: text.slice(m.index, end).trim(),
      });
    }
  }

  // Standalone ISO dates not already covered
  const iso = /\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/g;
  let m: RegExpExecArray | null;
  while ((m = iso.exec(text)) !== null) {
    if (consumed.some(([a, b]) => m!.index >= a && m!.index < b)) continue;
    const d = makeDate(+m[1], +m[2] - 1, +m[3]);
    if (!d || d.getTime() <= now.getTime()) continue;
    out.push({
      title: contextTitle(text, m.index),
      dueDate: d,
      snippet: text.slice(Math.max(0, m.index - 20), m.index + m[0].length + 20).trim(),
    });
  }

  const seen = new Set<string>();
  return out.filter((s) => {
    const k = `${s.title.toLowerCase()}::${s.dueDate.getTime()}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

function contextTitleAfter(text: string, end: number, idx: number): string {
  // "remind me on Friday to call Bob" -> "call Bob"
  const rest = text.slice(end).match(/^\s*(?:to\s+)?([^\n.!?;]{3,80})/i);
  if (rest) return rest[1].trim();
  return contextTitle(text, idx);
}
