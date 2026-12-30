# Platform Stream Privacy

On the Super Admin dashboard, use **Stream privacy** beside the theme control or in the mobile Platform menu. It hides names and email addresses in the workspace. With privacy off, select a name or email to hide it. With privacy on, select a mask to reveal only that item on screen. Select it again to hide it. Changing privacy mode or navigating to another workspace clears those temporary choices.

The browser remembers the global setting (`melo.platform.streamPrivacy` in local storage). The first render masks identities while the setting loads. Per-item choices stay in memory and aren't saved. Native dropdowns show numbered choices while privacy is on; relevant editable fields and search boxes stay hidden until explicitly opened. Audit summaries and before/after fields are masked as whole fields because they can contain names. Printable audit PDF is unavailable while privacy is on; CSV downloads aren't redacted by Stream privacy.

This is an on-screen aid, not an access control or a guarantee about everything visible while sharing a screen. Names and emails still travel to the authorized browser. Site hostnames, unrelated free-text and provider data, other tabs and apps, and downloaded files are outside this protection. Take care before revealing an item or opening a private field on stream.

The persistent Platform shell owns the setting, and `@school/ui` renders fixed-length masks without including the value in their text or accessible attributes. The feature makes no server, authorization, or database changes.
