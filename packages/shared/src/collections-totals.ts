const amounts = ["subtotalMinor", "expectedMinor", "collectedMinor", "unpaidMinor", "discountMinor"] as const;
const sources = ["family", "sponsor", "grant", "loan", "waiver", "legacyUnattributed"] as const;

type Totals = Record<(typeof amounts)[number], number> & {
  fundingMinor: Record<(typeof sources)[number], number>;
};

type Contribution<ClassId extends string, StudentId extends string> = Totals & {
  invoiceId: string;
  classId: ClassId;
  className: string | null;
  studentId: StudentId;
  student: { displayName: string | null; photoUrl: string | null } | null;
};

function emptyTotals(): Totals {
  return { subtotalMinor: 0, expectedMinor: 0, collectedMinor: 0, unpaidMinor: 0, discountMinor: 0,
    fundingMinor: { family: 0, sponsor: 0, grant: 0, loan: 0, waiver: 0, legacyUnattributed: 0 } };
}

function addMinor(left: number, right: number) {
  const total = left + right;
  if (!Number.isSafeInteger(right) || !Number.isSafeInteger(total)) throw new RangeError("Collections amounts exceed the supported precision");
  return total;
}

function addTotals(total: Totals, row: Totals) {
  for (const key of amounts) total[key] = addMinor(total[key], row[key]);
  for (const key of sources) total.fundingMinor[key] = addMinor(total.fundingMinor[key], row.fundingMinor[key]);
}

type StudentRow<ClassId extends string, StudentId extends string> = Totals & {
  classId: ClassId;
  studentId: StudentId;
  displayName: string | null;
  photoUrl: string | null;
};

/** Sum the current Convex pagination result, never an unfinished or incrementally cached page set. */
export function summarizeCollections<ClassId extends string, StudentId extends string>(
  rows: readonly Contribution<ClassId, StudentId>[],
  status: "LoadingFirstPage" | "CanLoadMore" | "LoadingMore" | "Exhausted",
  classId?: ClassId,
) {
  if (status !== "Exhausted") return null;
  const totals = emptyTotals();
  const classes = new Map<ClassId, { className: string | null; totals: Totals; students: Set<StudentId> }>();
  const students = new Map<StudentId, StudentRow<ClassId, StudentId>>();
  const invoices = new Set<string>();
  for (const row of rows) {
    if (invoices.has(row.invoiceId) || (classId !== undefined && row.classId !== classId)) {
      throw new Error("Collections pages did not contain a complete, distinct invoice set");
    }
    invoices.add(row.invoiceId);
    addTotals(totals, row);
    let group = classes.get(row.classId);
    if (!group) classes.set(row.classId, group = { className: row.className, totals: emptyTotals(), students: new Set() });
    addTotals(group.totals, row);
    group.students.add(row.studentId);
    if (classId === undefined) continue;
    let student = students.get(row.studentId);
    if (!student) students.set(row.studentId, student = {
      classId, studentId: row.studentId, displayName: row.student?.displayName ?? null, photoUrl: row.student?.photoUrl ?? null, ...emptyTotals(),
    });
    addTotals(student, row);
  }
  return {
    totals,
    classes: [...classes].map(([classId, group]) => ({ classId, className: group.className, studentCount: group.students.size, ...group.totals })),
    students: [...students.values()].map((student) => {
      const status: "part_paid" | "unpaid" | "waived" | "paid" = student.unpaidMinor !== 0 ? (student.collectedMinor > 0 ? "part_paid" : "unpaid")
        : student.expectedMinor === 0 && student.collectedMinor === 0 ? "waived" : "paid";
      return { ...student, status };
    }),
  };
}
