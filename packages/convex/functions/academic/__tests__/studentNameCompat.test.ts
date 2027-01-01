import { expect, test } from "vitest";
import { getReadableUserName, resolveStoredUserNameFields } from "../studentNameCompat";

test("explicit middle and compound fields are preserved; omission retains and null clears", () => {
  expect(resolveStoredUserNameFields({ firstName: "Mary Anne", middleName: "Helen", lastName: "Van Dyke" })).toMatchObject({ firstName: "Mary Anne", middleName: "Helen", name: "Mary Anne Helen Van Dyke" });
  const fallback = { fallbackName: "Ada Grace Okafor", fallbackFirstName: "Ada", fallbackMiddleName: "Grace", fallbackLastName: "Okafor" };
  expect(resolveStoredUserNameFields({ ...fallback, lastName: "Van Okafor" })).toMatchObject({ name: "Ada Grace Van Okafor", middleName: "Grace" });
  expect(resolveStoredUserNameFields({ ...fallback, middleName: null })).toMatchObject({ name: "Ada Okafor", middleName: undefined });
});

test("ambiguous full-name-only records remain full names and unchanged fields do not erase parts", () => {
  expect(getReadableUserName({ name: "Mary Anne van Dyke" })).toEqual({ displayName: "Mary Anne Van Dyke", firstName: null, middleName: null, lastName: null });
  expect(resolveStoredUserNameFields({ fallbackName: "John Smith" })).toEqual({ name: "John Smith", firstName: undefined, middleName: undefined, lastName: undefined });
  expect(resolveStoredUserNameFields({ name: "Ada Grace Okafor", fallbackName: "Ada Grace Okafor", fallbackFirstName: "Ada", fallbackMiddleName: "Grace", fallbackLastName: "Okafor" })).toMatchObject({ firstName: "Ada", middleName: "Grace" });
  expect(resolveStoredUserNameFields({ name: "Changed Whole Name", fallbackName: "Ada Grace Okafor", fallbackFirstName: "Ada", fallbackMiddleName: "Grace", fallbackLastName: "Okafor" })).toMatchObject({ name: "Changed Whole Name", firstName: undefined, middleName: undefined, lastName: undefined });
});
