# Patient accessibility status

Balm does not yet claim WCAG 2.2 AA conformance. Booking and intake evidence was updated on **1 December 2026**. The portal results date to **23 October 2026**. English and Spanish UI coverage is partial; patient messages, clinical text and practice-authored materials are not automatically translated.

The patient selects English or Spanish in the portal and the choice is remembered on their patient file without invalidating their session. The portal's sign-in page also offers the two display languages. Selected portal headings, navigation, sign-in, exercise and action labels are translated. Booking and private intake also offer English and Spanish. Successful intake saves the language on the same patient file the portal uses.

Automated checking uses pinned `axe-core@4.11.0`, running its `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` and `wcag22aa` tags. The public-door language journey in `tests/portal.test.mjs` invokes `tests/viewport-proof.mjs` with `BALM_AXE=1` and a private `BALM_UI_SCREENSHOTS` directory. The English and Spanish portal home and sign-in checks at 1440 and 390 pixels pass with zero serious or critical violations. The follow-up link target was increased to at least 24 pixels after the guardian state exposed a target-size failure. This covers those states only; it does not establish conformance for every patient page or PDF.

| Page | English and Spanish coverage | axe | Keyboard-only completion | Focus and names and announcements with VoiceOver and NVDA | 200% zoom / 320px reflow | Errors and suggestions / extendable timing |
| --- | --- | --- | --- | --- | --- | --- |
| Portal sign-in | Partial UI | Pass: both language selections at 1440/390 | NOT RUN | NOT RUN | NOT RUN | NOT RUN |
| Portal home, program and messages | Partial UI; clinical content retained | Pass: both language selections at 1440/390 | NOT RUN | NOT RUN | NOT RUN | NOT RUN |
| Portal follow-up scheduling | English | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN |
| Booking | English and Spanish booking pages | Pass: booking details in both languages at 320 px | Pass: Spanish in Chromium at 390 px | NOT RUN | Automated 320 px reflow passed in both languages. Manual zoom pending. | NOT RUN |
| Private intake | English and Spanish UI and shipped questions. Clinic-authored text is retained. | Pass: intake form in both languages at 320 px | Pass: Spanish in Chromium at 390 px | NOT RUN | Automated 320 px reflow passed in both languages. Manual zoom pending. | Spanish browser and server errors with keyboard recovery passed. Timing review pending. |
| Consent and renewal | English, practice-authored documents | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN |
| Reminder visit and reply | English | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN |
| Payment and statement pages and PDFs | The public booking payment page is bilingual. Spanish bookings request Spanish Stripe Checkout and open Spanish intake from the patient portal. Other payment and statement pages and PDFs are English. | NOT RUN | NOT RUN | NOT RUN | NOT RUN | NOT RUN |
| Record and program PDFs | English text; print illustrations incomplete | NOT RUN (PDF) | NOT RUN | NOT RUN | NOT RUN | NOT RUN |

The automated keyboard journey in `tests/spanish-booking-browser.mjs` selects Spanish from `/book`, books and signs private intake using the keyboard, and checks that the receipt remains Spanish after the redirect. The English and Spanish booking details and private intake form fit a 320-pixel viewport and have zero serious or critical axe-core violations with the five WCAG tags above.

A human using VoiceOver and NVDA must complete Spanish booking and intake and record results for every page, including keyboard-only operation, visible focus, names and announcements, error recovery, zoom and reflow and timing extension. Browser DOM checks cannot substitute for those screen-reader results. The checklist remains open until these are actually performed.
