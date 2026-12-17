# Report card sign-off and stamp

Teachers can manage their own signature in the report card workbench. Staff with permission to edit teacher profiles can manage it in the teacher's Admin record. In Admin School Settings, staff can set the head teacher's name and upload a signature and stamp. These images are for graded reports only.

## Permissions and data flow

- Staff with `settings.general.edit` or `settings.branding.manage` can save the name through the school profile. Leaving the field blank and saving clears it. Older profile callers that omit the field leave the stored name unchanged.
- Staff with `settings.branding.manage` can upload or remove the images for the selected school. The server checks the caller before storing bytes and checks school membership and permissions again before attaching the image. It accepts PNG, JPEG, or WebP up to 768 KB and checks the file's signature bytes.
- A live report uses the signature of the form teacher assigned for its session, falling back to the class's form teacher when there is no session assignment. The server verifies school membership and the target record, checks the storage allowance, and audits each upload, replacement and removal. Files use the same PNG, JPEG and WebP validation and 768 KB limit as school sign-off images.
- Certification freezes the signature and stamp storage IDs for that copy. Admin and Teacher read the frozen copy; Portal does so only after class release. Older certified reports never look up a teacher's current signature. Replacing or removing an image cannot delete a file referenced by a certified report.
- The digital report and print views use the same frozen images. The classic and modern PDFs embed them and leave the signature line blank if no image is available. Signatures are not published to the school website.

## Convex storage

`schools` holds the head teacher signature and stamp metadata. `users` holds the current teacher signature ID, file name, content type and update time. The school-scoped `teacherSignatureAssets` table records ownership of each uploaded file. The transaction that freezes a signature on `issuedReportCards` also marks its ownership record as retained. A replaced or removed file stays charged while retained. If no certified report used it, the mutation deletes the file and releases those bytes.

The new storage indexes on `users` and `issuedReportCards` are staged and not used at runtime. The active ownership index supports retention and asset reads until index activation can be reviewed. No historical report content needs a backfill.
