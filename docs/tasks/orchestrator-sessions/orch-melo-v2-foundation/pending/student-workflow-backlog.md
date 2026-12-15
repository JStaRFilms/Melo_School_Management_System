# Student workflow — prototype and wiring backlog

**Tracking:** [GitHub #287](https://github.com/JStaRFilms/Melo_School_Management_System/issues/287)

**Status:** Design-only, no cutover or approval implied. [Doop study](https://doop.design/c/yDCUiwC-AF?page=melo-students-flow-study) and [interactive local sample](../../../../v2/design-explorations/student-workflow.html). In the sample the Family view is `#family/0/0`; no live Admin route or navigation has changed. Existing screens and approved designs remain in place.

| Surface | Reuse | Work still needed after design approval |
| --- | --- | --- |
| Subject assignments | `/academic/students`, `SubjectSelectionMatrix`, existing desktop table/mobile editor, `getClassStudentSubjectMatrix` and `setStudentSubjectSelections` | Separate subject work from the inline admission form and enrollment directory; open the student profile from their name. Keep the class and session, and keep term for related links (the assignment itself is session-scoped). Preserve mobile picking, validation and authorized writes. |
| Student editor | [Students desktop](https://doop.design/c/yDCUiwC-AF?frame=BZZhyTP5_n), `StudentProfileEditor`, `StudentEnrollmentDirectory`, existing student photo, family and enrollment APIs | Search/select students, edit identity and photo, school details, and parents/contacts in separate sections; provide a clear return to Subject assignments. Consolidate the learning path without removing access to audited enrollment history, archive/transfer or corrections. Verify separate onboarding still covers admission. |
| Family record | `StudentFamilyPanel`, `getStudentFamilyProfile`, existing parent-link and household mutations | Proposed scoped route: `/admin/records/family?familyId=<id>`; no duplicate nav map. A Family-by-ID read must verify tenant, explicit access, family membership/links and branch scope before returning authorized fields. Do not assume student-scoped authorization is sufficient. |
| Family fees | Existing invoice and ledger-backed read models | Separately authorized term-scoped per-student applied totals and still-due amounts, scoped to linked students; don't infer who paid. Define loading, no issued invoices, partial access and unavailable states. No ledger writes. |
| Email this parent | Check existing authorized communications workflows before creating a sender | Resolve the selected guardian and verified recipient on the server; show recipient, subject and message before send, enforce permission and preferences, deduplicate, audit, and distinguish accepted from delivered. No direct send from a prototype. |

## Acceptance for wiring

- Use the canonical Admin route registry and server-side tests for cross-tenant, unauthorized, mixed-permission and unlinked contacts; no contact or payment projection to Gate.
- Return to the same student/class/session/term when moving between the subject picker, editor and family. Use shared UI and semantic tokens; test keyboard and phone layout.
- No backend or policy change is approved by this note. Stop at missing contracts and report exact APIs, authorization, failure states and migration needs.
