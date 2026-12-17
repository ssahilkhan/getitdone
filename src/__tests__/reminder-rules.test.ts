import { scanForReminderSuggestions, parseNaturalDate } from "@/lib/reminder-rules";

// Wednesday 2026-12-16 10:00 local
const NOW = new Date(2026, 11, 16, 10, 0, 0, 0);
const ymd = (d: Date) => [d.getFullYear(), d.getMonth() + 1, d.getDate()];

describe("scanForReminderSuggestions", () => {
  it("returns nothing for empty or date-less text", () => {
    expect(scanForReminderSuggestions("", "", NOW)).toEqual([]);
    expect(scanForReminderSuggestions("Groceries", "milk and eggs", NOW)).toEqual([]);
  });

  it("parses 'due tomorrow' with context title", () => {
    const r = scanForReminderSuggestions("Todo", "Submit the report due tomorrow", NOW);
    expect(r).toHaveLength(1);
    expect(ymd(r[0].dueDate)).toEqual([2026, 12, 17]);
    expect(r[0].title).toBe("Submit the report");
  });

  it("parses full month names and ordinals", () => {
    const r = scanForReminderSuggestions("", "Pay rent by January 5th", NOW);
    expect(ymd(r[0].dueDate)).toEqual([2027, 1, 5]); // rolls to next year
  });

  it("parses 'DD Month' and explicit year", () => {
    const r = scanForReminderSuggestions("", "Passport deadline: 3 March 2027", NOW);
    expect(ymd(r[0].dueDate)).toEqual([2027, 3, 3]);
  });

  it("parses time of day", () => {
    const r = scanForReminderSuggestions("", "Call Bob due tomorrow at 5pm", NOW);
    expect(r[0].dueDate.getHours()).toBe(17);
    expect(r[0].dueDate.getMinutes()).toBe(0);
  });

  it("parses weekdays and 'next <weekday>'", () => {
    const fri = scanForReminderSuggestions("", "Report due friday", NOW);
    expect(ymd(fri[0].dueDate)).toEqual([2026, 12, 18]);
    const wed = scanForReminderSuggestions("", "Report due next wednesday", NOW);
    expect(ymd(wed[0].dueDate)).toEqual([2026, 12, 23]);
  });

  it("parses 'in N days' and M/D", () => {
    expect(ymd(scanForReminderSuggestions("", "due in 3 days", NOW)[0].dueDate)).toEqual([2026, 12, 19]);
    expect(ymd(scanForReminderSuggestions("", "due 12/31", NOW)[0].dueDate)).toEqual([2026, 12, 31]);
  });

  it("uses text after 'remind me on ... to' as title", () => {
    const r = scanForReminderSuggestions("", "Remind me on Dec 20 to buy gifts", NOW);
    expect(ymd(r[0].dueDate)).toEqual([2026, 12, 20]);
    expect(r[0].title).toBe("buy gifts");
  });

  it("suggests standalone future ISO dates but ignores past ones", () => {
    const r = scanForReminderSuggestions("", "Launch 2027-02-01 and kickoff 2020-01-01", NOW);
    expect(r).toHaveLength(1);
    expect(ymd(r[0].dueDate)).toEqual([2027, 2, 1]);
  });

  it("rejects invalid dates and words merely containing 'by'", () => {
    expect(scanForReminderSuggestions("", "due Feb 31", NOW)).toEqual([]);
    expect(scanForReminderSuggestions("", "the baby tomorrow", NOW)).toEqual([]);
  });

  it("deduplicates identical suggestions", () => {
    const r = scanForReminderSuggestions("", "Ship it due 2027-02-01", NOW);
    expect(r).toHaveLength(1);
  });
});

describe("parseNaturalDate", () => {
  it("returns null for non-dates", () => {
    expect(parseNaturalDate("hello world", NOW)).toBeNull();
  });
});
