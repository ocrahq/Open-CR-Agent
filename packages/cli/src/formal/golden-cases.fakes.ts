import type { ReportedFinding } from "@open-cr-agent/core";

// Seeded cases for the formal checks (ADR-0091): a change with one real
// defect, the finding a reviewer would report, and the specification a model
// would write for it. The scripted model answers with them; Z3 is real.
export interface GoldenCase {
  name: string;
  file: string;
  before: string;
  after: string;
  finding: Pick<ReportedFinding, "title" | "body" | "existingCode" | "suggestion">;
  specification: {
    property: string;
    assumptions: string[];
    model: string;
    violation: string;
  };
  // A fragment of the counterexample Z3 must find.
  counterexample: RegExp;
}

const lines = (...text: string[]) => text.join("\n");

// Two actors, each a read step then a write step, at four distinct places
// in one schedule.
const TWO_ACTORS = lines(
  "(declare-const fix_applied Bool)",
  "(declare-const r1 Int) (declare-const w1 Int)",
  "(declare-const r2 Int) (declare-const w2 Int)",
  "(assert (distinct r1 w1 r2 w2))",
  "(assert (and (<= 1 r1 4) (<= 1 w1 4) (<= 1 r2 4) (<= 1 w2 4)))",
  "(assert (and (< r1 w1) (< r2 w2)))",
  "(assert (=> fix_applied (or (< w1 r2) (< w2 r1))))",
);

export const GOLDEN_CASES: readonly GoldenCase[] = [
  {
    name: "lost update",
    file: "src/wallet.ts",
    before: lines("export async function deposit(id: string, amount: number) {", "}", ""),
    after: lines(
      "export async function deposit(id: string, amount: number) {",
      "  const wallet = await db.wallets.get(id);",
      "  await db.wallets.put(id, { balance: wallet.balance + amount });",
      "}",
      "",
    ),
    finding: {
      title: "Lost update when two deposits run concurrently",
      body: "The balance is read and written in two steps without a transaction, so two deposits that interleave both add to the same balance and one is lost.",
      existingCode: "  await db.wallets.put(id, { balance: wallet.balance + amount });",
      suggestion: "Read and write in one transaction, or use an atomic increment.",
    },
    specification: {
      property: "After two deposits the balance has grown by both amounts.",
      assumptions: ["Two deposits to the same wallet can run at once.", "Amounts are positive."],
      model: lines(
        TWO_ACTORS,
        "(declare-const b0 Int) (declare-const a1 Int) (declare-const a2 Int)",
        "(assert (and (> a1 0) (> a2 0)))",
        "(declare-const seen1 Int) (declare-const seen2 Int)",
        "(define-fun wrote1 () Int (+ seen1 a1))",
        "(define-fun wrote2 () Int (+ seen2 a2))",
        "(assert (= seen1 (ite (< w2 r1) wrote2 b0)))",
        "(assert (= seen2 (ite (< w1 r2) wrote1 b0)))",
        "(define-fun final () Int (ite (< w1 w2) wrote2 wrote1))",
      ),
      violation: "(not (= final (+ b0 a1 a2)))",
    },
    counterexample: /seen1 -> /,
  },
  {
    name: "double submit",
    file: "src/checkout.ts",
    before: lines("export async function submit(order: Order) {", "}", ""),
    after: lines(
      "export async function submit(order: Order) {",
      "  if (order.paid) return;",
      "  await payments.charge(order.total);",
      "  await orders.markPaid(order.id);",
      "}",
      "",
    ),
    finding: {
      title: "Double submit charges the customer twice",
      body: "A second request that arrives before markPaid still sees paid as false, so both requests charge.",
      existingCode: "  await payments.charge(order.total);",
      suggestion: "Claim the order with a conditional update before charging.",
    },
    specification: {
      property: "An order is charged at most once.",
      assumptions: ["The same order can be submitted twice at once."],
      model: lines(
        TWO_ACTORS,
        "(define-fun unpaid1 () Bool (not (< w2 r1)))",
        "(define-fun unpaid2 () Bool (not (< w1 r2)))",
      ),
      violation: "(and unpaid1 unpaid2)",
    },
    counterexample: /r1 -> /,
  },
  {
    name: "off-by-one bound",
    file: "src/total.ts",
    before: lines("export function total(prices: number[]) {", "  return 0;", "}", ""),
    after: lines(
      "export function total(prices: number[]) {",
      "  let sum = 0;",
      "  for (let i = 0; i <= prices.length; i++) sum += prices[i];",
      "  return sum;",
      "}",
      "",
    ),
    finding: {
      title: "Off-by-one: the loop reads one element past the end",
      body: "The bound is i <= prices.length, so the last pass reads prices[prices.length], which is undefined, and the sum becomes NaN.",
      existingCode: "  for (let i = 0; i <= prices.length; i++) sum += prices[i];",
      suggestion: "Use i < prices.length.",
    },
    specification: {
      property: "Every index the loop reads is below the array's length.",
      assumptions: ["n is the array's length."],
      model: lines(
        "(declare-const fix_applied Bool)",
        "(declare-const n Int) (declare-const i Int)",
        "(assert (>= n 0))",
        "(assert (>= i 0))",
        "(assert (ite fix_applied (< i n) (<= i n)))",
      ),
      violation: "(>= i n)",
    },
    counterexample: /i -> /,
  },
  {
    name: "rounding rule",
    file: "src/discount.ts",
    before: lines("export function discountCents(cents: number, percent: number) {", "}", ""),
    after: lines(
      "export function discountCents(cents: number, percent: number) {",
      "  return Math.floor((cents * percent) / 100);",
      "}",
      "",
    ),
    finding: {
      title: "Discount rounds against the customer",
      body: "The pricing rule rounds a discount up to the next cent, but Math.floor rounds it down, so the customer pays up to a cent more than the rule allows.",
      existingCode: "  return Math.floor((cents * percent) / 100);",
      suggestion: "Use Math.ceil.",
    },
    specification: {
      property: "The discount is never below the exact percentage of the price.",
      assumptions: ["t is the price in cents times the percentage, and is not negative."],
      model: lines(
        "(declare-const fix_applied Bool)",
        "(declare-const t Int)",
        "(assert (>= t 0))",
        "(define-fun discount () Int (ite fix_applied (div (+ t 99) 100) (div t 100)))",
      ),
      violation: "(< (* 100 discount) t)",
    },
    counterexample: /t -> /,
  },
  {
    name: "permission order",
    file: "src/access.ts",
    before: lines("export function canEdit(user: User, doc: Doc) {", "  return false;", "}", ""),
    after: lines(
      "export function canEdit(user: User, doc: Doc) {",
      "  if (doc.ownerId === user.id) return true;",
      "  if (user.suspended) return false;",
      "  return user.role === 'admin';",
      "}",
      "",
    ),
    finding: {
      title: "Owner check runs before the suspended check",
      body: "The permission rule denies suspended users everything, but the owner branch returns first, so a suspended owner can still edit.",
      existingCode: "  if (doc.ownerId === user.id) return true;",
      suggestion: "Check user.suspended first.",
    },
    specification: {
      property: "A suspended user can never edit.",
      assumptions: [],
      model: lines(
        "(declare-const fix_applied Bool)",
        "(declare-const owner Bool) (declare-const suspended Bool) (declare-const admin Bool)",
        "(define-fun allowed () Bool",
        "  (ite fix_applied",
        "    (and (not suspended) (or owner admin))",
        "    (or owner (and (not suspended) admin))))",
      ),
      violation: "(and suspended allowed)",
    },
    counterexample: /suspended -> true/,
  },
];
