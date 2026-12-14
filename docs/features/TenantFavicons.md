# School favicons

Admin and Teacher resolve the tab icon from the signed-in school on the server. An account’s saved branch is sent as a session-bound hint. Convex still checks membership before the server reads that branch’s logo. Portal resolves the school through the same student-access check as the portal layout. Authenticated workspace changes update the one icon in place, including a return to the Melo fallback for a school without a logo.

Apply resolves the icon by the school slug through its existing public header query. It only returns a logo for an active school with online admissions enabled. Sites gets its icon from the published favicon or published logo on the verified host. An Admin draft or school logo save does not publish a Sites change. Melo’s marketing and platform apps keep their own icons.

School logos use `?v=<logoUpdatedAt>`, or the school’s update timestamp for an older logo without its own timestamp. Published Sites icons use `?v=<publishedAt>` in the page metadata and the site manifest. The school-facing apps no longer ship a competing static `/favicon.ico` or Next-generated file icon. There are no schema changes.

## Browser acceptance

Use approved synthetic schools and identities only. Check the first HTML response for a single favicon on the branded Admin, Teacher, Portal, Apply and Sites pages. Confirm a direct Portal link with a selected student uses that student’s school. Switch from a branded school to a school without a logo and check there is no stale school icon, both before and after reload. Change a synthetic logo and confirm the URL version changes after the server saves it. For Sites, check a new publication changes the version while an unpublished edit does not. Do not exercise payment or outbound messaging.
