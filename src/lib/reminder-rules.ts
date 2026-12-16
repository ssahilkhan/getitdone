// Lightweight date/deadline recognition rules for note text
// Never creates reminders automatically - only suggests for user confirmation

// Patterns for recognizing dates in note text
// Each pattern is a regex with a 'dueDate' capture group if it extracts a date

type DatePattern = {
  regex: RegExp;
  // Extract a date string from the match groups
  extractDate: (match: RegExpMatchArray) => string | null;
  // Normalize the extracted date string to a standard format
  normalizeDate: (dateStr: string) => Date | null;
};

// Common month names for normalization
const MONTH_NAMES: Record<string, number> = {
  jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5,
  jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11,
};

// Parse relative date expressions like "today", "tomorrow", "next Monday", "in 3 days"
function parseRelativeDate(expr: string): Date | null {
  const lower = expr.toLowerCase().trim();

  // "today"
  if (lower === "today") return new Date();

  // "tomorrow"
  if (lower === "tomorrow") {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return d;
  }

  // "in N days" or "within N days"
  const inDaysMatch = lower.match(/^in\s+(\d+)\s+day/);
  if (inDaysMatch) {
    const d = new Date();
    d.setDate(d.getDate() + parseInt(inDaysMatch[1]));
    return d;
  }

  const inDaysMatch2 = lower.match(/^in\s+(\d+)\s+days/);
  if (inDaysMatch2) {
    const d = new Date();
    d.setDate(d.getDate() + parseInt(inDaysMatch2[1]));
    return d;
  }

  // "next [day of week]"
  const nextDayMatch = lower.match(/^next\s+(monday|tuesday|wednesday|thursday|friday|saturday|sunday)/);
  if (nextDayMatch) {
    const dayNames = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
    const targetDay = dayNames.indexOf(nextDayMatch[1]);
    if (targetDay >= 0) {
      const d = new Date();
      const currentDay = d.getDay();
      let daysAhead = targetDay - currentDay;
      if (daysAhead <= 0) daysAhead += 7; // next occurrence, not this one
      d.setDate(d.getDate() + daysAhead);
      // Set to noon to avoid DST issues with midnight
      d.setHours(12, 0, 0, 0);
      return d;
    }
  }

  return null;
}

// Parse "MM/DD" or "M/D" format dates
function parseMDDate(dateStr: string): Date | null {
  const parts = dateStr.split("/");
  if (parts.length !== 2) return null;

  let month = parseInt(parts[0], 10);
  let day = parseInt(parts[1], 10);

  if (isNaN(month) || isNaN(day) || month < 1 || month > 12 || day < 1 || day > 31) return null;

  const today = new Date();
  const year = today.getFullYear();

  // If the date has already passed this year, assume next year
  const parsedDate = new Date(year, month - 1, day);
  if (parsedDate <= today) {
    parsedDate.setFullYear(year + 1);
  }

  return parsedDate;
}

// Parse "Month DD" format (e.g., "March 15", "Jan 31")
function parseMonthDayDate(dateStr: string): Date | null {
  const match = dateStr.match(/^([a-z]+)\s+(\d{1,2})$/i);
  if (!match) return null;

  const monthName = match[1].toLowerCase();
  const day = parseInt(match[2], 10);

  if (isNaN(day) || day < 1 || day > 31 || !(monthName in MONTH_NAMES)) return null;

  const today = new Date();
  const year = today.getFullYear();
  const month = MONTH_NAMES[monthName];

  const parsedDate = new Date(year, month, day);
  // If the date has already passed this year, assume next year
  if (parsedDate <= today) {
    parsedDate.setFullYear(year + 1);
  }

  return parsedDate;
}

// Parse "DD Month" format (e.g., "15 March", "31 Jan")
function parseDayMonthDate(dateStr: string): Date | null {
  const match = dateStr.match(/^(\d{1,2})\s+([a-z]+)$/i);
  if (!match) return null;

  const day = parseInt(match[1], 10);
  const monthName = match[2].toLowerCase();

  if (isNaN(day) || day < 1 || day > 31 || !(monthName in MONTH_NAMES)) return null;

  const today = new Date();
  const year = today.getFullYear();
  const month = MONTH_NAMES[monthName];

  const parsedDate = new Date(year, month, day);
  // If the date has already passed this year, assume next year
  if (parsedDate <= today) {
    parsedDate.setFullYear(year + 1);
  }

  return parsedDate;
}

// Parse ISO date format "YYYY-MM-DD" or "YYYY/MM/DD"
function parseISODate(dateStr: string): Date | null {
  const match = dateStr.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})/);
  if (!match) return null;

  const year = parseInt(match[1], 10);
  const month = parseInt(match[2], 10) - 1;
  const day = parseInt(match[3], 10);

  if (isNaN(year) || isNaN(month) || isNaN(day)) return null;

  const parsedDate = new Date(year, month, day);
  if (isNaN(parsedDate.getTime())) return null;

  return parsedDate;
}

// Parse "D [month] [year]" or "[month] [year]" formats
function parseDMonthYearDate(dateStr: string): Date | null {
  const lower = dateStr.toLowerCase();
  // "March 2024", "jan 2025"
  const match = lower.match(/^([a-z]+)\s+(\d{4})$/);
  if (match) {
    const monthName = match[1];
    const year = parseInt(match[2], 10);
    if (!(monthName in MONTH_NAMES)) return null;
    const month = MONTH_NAMES[monthName];
    const parsedDate = new Date(year, month, 1);
    if (isNaN(parsedDate.getTime())) return null;
    return parsedDate;
  }

  // "15 March 2024", "31 jan 2025"
  const match2 = lower.match(/^(\d{1,2})\s+([a-z]+)\s+(\d{4})$/);
  if (match2) {
    const day = parseInt(match2[1], 10);
    const monthName = match2[2];
    const year = parseInt(match2[3], 10);
    if (!(monthName in MONTH_NAMES)) return null;
    if (day < 1 || day > 31) return null;
    const month = MONTH_NAMES[monthName];
    const parsedDate = new Date(year, month, day);
    if (isNaN(parsedDate.getTime())) return null;
    return parsedDate;
  }

  return null;
}

// Parse a natural language date string like "March 15", "Jan 2024", "next Monday", "in 3 days"
function parseNaturalDate(dateStr: string): Date | null {
  const trimmed = dateStr.trim();

  // Try relative expressions first
  const relative = parseRelativeDate(trimmed);
  if (relative) return relative;

  // Try MD format (M/D or MM/DD)
  const mdResult = parseMDDate(trimmed);
  if (mdResult) return mdResult;

  // Try Month DD format
  const monthDayResult = parseMonthDayDate(trimmed);
  if (monthDayResult) return monthDayResult;

  // Try DD Month format
  const dayMonthResult = parseDayMonthDate(trimmed);
  if (dayMonthResult) return dayMonthResult;

  // Try ISO YYYY-MM-DD
  const isoResult = parseISODate(trimmed);
  if (isoResult) return isoResult;

  // Try D Month YYYY
  const dmyResult = parseDMonthYearDate(trimmed);
  if (dmyResult) return dmyResult;

  return null;
}

// Main function: scan note text for date patterns and return suggestions
// The title extracted will be the text before/after the date pattern
export function scanForReminderSuggestions(noteTitle: string, noteContent: string): Array<{
  title: string;
  dueDate: Date;
  snippet: string; // The part of text that triggered the suggestion
}> {
  const suggestions: Array<{
    title: string;
    dueDate: Date;
    snippet: string;
  }> = [];

  const text = `${noteTitle} ${noteContent}`.trim();
  if (!text) return suggestions;

  // Combined text for pattern matching
  const lowerText = text.toLowerCase();

  // Pattern 1: "due [date]" or "by [date]"
  // Match "due" or "by" followed by a date expression
  const duePattern = /(?:due|by)\s+([^\.,;!\?]{3,50})/gi;
  let match: RegExpExecArray | null;

  while ((match = duePattern.exec(text)) !== null) {
    const dateStr = match[1].trim();
    const dueDate = parseNaturalDate(dateStr);
    if (dueDate) {
      // Extract the reminder title - text before the "due/by" phrase
      const beforeMatch = text.substring(0, match.index).trim();
      const title = beforeMatch ? beforeMatch : "Reminder";
      suggestions.push({
        title,
        dueDate,
        snippet: `due ${dateStr}`,
      });
    }
  }

  // Pattern 2: "remind me on [date]" or "remind me about [date]"
  const remindPattern = /remind me (on|about)\s+([^\.,;!\?]{3,50})/gi;
  while ((match = remindPattern.exec(text)) !== null) {
    const dateStr = match[2].trim();
    const dueDate = parseNaturalDate(dateStr);
    if (dueDate) {
      // Extract the reminder title - text before "remind me"
      const beforeMatch = text.substring(0, match.index).trim();
      const title = beforeMatch ? beforeMatch : "Reminder";
      suggestions.push({
        title,
        dueDate,
        snippet: `remind me on ${dateStr}`,
      });
    }
  }

  // Pattern 3: "deadline [date]" or "deadline: [date]"
  const deadlinePattern = /deadline[:\s]+([^\.,;!\?]{3,50})/gi;
  while ((match = deadlinePattern.exec(text)) !== null) {
    const dateStr = match[1].trim();
    const dueDate = parseNaturalDate(dateStr);
    if (dueDate) {
      const beforeMatch = text.substring(0, match.index).trim();
      const title = beforeMatch ? beforeMatch : "Reminder";
      suggestions.push({
        title,
        dueDate,
        snippet: `deadline ${dateStr}`,
      });
    }
  }

  // Pattern 4: ISO date format alone (e.g., "2024-01-15" by itself)
  const isoDatePattern = /\b\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}\b/g;
  const isoMatches = text.match(isoDatePattern) || [];
  for (const isoStr of isoMatches) {
    const dueDate = parseISODate(isoStr);
    if (dueDate) {
      // Get some context around the date
      const idx = text.indexOf(isoStr);
      const start = Math.max(0, idx - 20);
      const end = Math.min(text.length, idx + isoStr.length + 20);
      const snippet = text.substring(start, end);
      suggestions.push({
        title: "Reminder",
        dueDate,
        snippet,
      });
    }
  }

  // Deduplicate suggestions by rounding dueDate to same minute and matching title
  const seen = new Set<string>();
  const unique: typeof suggestions = [];
  for (const s of suggestions) {
    const key = `${s.title.toLowerCase()}::${s.dueDate.getTime()}`;
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(s);
    }
  }

  return unique;
}

// Export for use in components
export type { DatePattern }
