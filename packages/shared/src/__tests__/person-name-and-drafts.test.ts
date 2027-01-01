import { expect, test } from "vitest";
import { parseDraftPayload } from "../drafts/registry";

test("drafts retain middle names, explicit contact/address choices and actual custom relationships", () => {
  const fields = { contactChoice: "existing", selectedContactId: "parent-id", parentMiddleName: "Helen", parentRelationship: "Foster carer", customRelationship: "Foster carer", emergencyContactMode: "primary", addressMode: "residential", parentAddressMode: "different", parentAddressOverride: "Other road", confirmPrimaryChange: true };
  expect(parseDraftPayload("student_onboarding", { firstName: "Mary", middleName: "Anne", ...fields })).toMatchObject({ middleName: "Anne", ...fields });
  expect(parseDraftPayload("family_onboarding", { studentFirstName: "Mary", studentMiddleName: "Anne", ...fields })).toMatchObject({ studentMiddleName: "Anne", ...fields });
  expect(parseDraftPayload("staff_onboarding", { name: "Grace Helen Jones", firstName: "Grace", middleName: "Helen", lastName: "Jones", email: "staff@school.edu.ng" })).toMatchObject({ middleName: "Helen" });
  expect(() => parseDraftPayload("student_onboarding", { temporaryPassword: "never-save" })).toThrow();
  expect(() => parseDraftPayload("family_onboarding", { photoData: "never-save" })).toThrow();
});
