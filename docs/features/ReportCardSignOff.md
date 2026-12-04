# Report card sign-off and stamp

In Admin School Settings, staff can set the head teacher's name and upload a signature and stamp for graded report cards. This does not change the separate narrative report workflow.

## Permissions and data flow

- Staff with `settings.general.edit` or `settings.branding.manage` can save the name through the school profile. Leaving the field blank and saving clears it. Older profile callers that omit the field leave the stored name unchanged.
- Staff with `settings.branding.manage` can upload or remove the images for the selected school. The server checks the caller before storing bytes and checks school membership and permissions again before attaching the image. It accepts PNG, JPEG, or WebP up to 768 KB and checks the file's signature bytes.
- A live report uses the school's current name and images. Certification saves the head teacher name and the storage IDs used for that copy. Admin and Teacher read the frozen copy; Portal does so only after class release. Replacing or removing an image cannot delete a file referenced by a certified report.
- Print View embeds the report's images in the PDF. If an image is missing or cannot be served safely, the signature or stamp space is left blank. Images and names are not published to the school website by this feature.

## Convex storage

`schools` holds the optional head teacher name and each image's storage ID, file name, MIME type, and update time. `issuedReportCards` holds optional signature and stamp storage IDs alongside the existing frozen report. The storage boundary indexes current owners and historical references for replacement, removal, and tenant-scoped reads. Existing documents can remain unchanged; no backfill of old report content is required.
