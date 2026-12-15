"use client";

import type { Id } from "@school/convex/_generated/dataModel";

import { getStudentPhotoValidationError } from "./studentPhotoValidation";

export type SaveStudentPhotoArgs = {
  schoolId?: Id<"schools">;
  studentId: any;
  bytes: ArrayBuffer;
  photoFileName: string;
  photoContentType: string;
};

export type SaveStudentPhotoAction =
  | ((args: SaveStudentPhotoArgs) => Promise<unknown>)
  | ((args: never) => Promise<unknown>);

export async function uploadStudentPhoto(
  file: File,
  studentId: any,
  saveStudentPhoto: SaveStudentPhotoAction,
  schoolId?: Id<"schools">,
): Promise<void> {
  const validationError = getStudentPhotoValidationError(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const bytes = await file.arrayBuffer();
  await (saveStudentPhoto as (args: unknown) => Promise<unknown>)({
    ...(schoolId ? { schoolId } : {}),
    studentId,
    bytes,
    photoFileName: file.name,
    photoContentType: file.type,
  });
}
