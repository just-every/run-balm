# Cliniko CSV rehearsal

These fictional CSVs use the native column shapes shown in Cliniko's public help. They keep 19-digit IDs as text and use Data file timestamps with explicit offsets. They include the documented fields used by Balm and representative extra columns visible in the vendor examples. The files were built from the examples and do not come from a clinic.

- Patients has 722 rows, including 720 active patients, an archived patient and an identical duplicate. Two different patients share one address and one has no email. [Patient export](https://help.cliniko.com/en/articles/1780957-exporting-patients)
- Calendar events and Attendees each have 1,085 rows, including paired calendar and attendee rows, the two occurrences of 01:15 at the end of daylight saving time, a group visit, an unavailable block, an archived visit and patient references absent from the active patient list. An example.com scan link occurs once in each export for the same visit. [Calendar events and Attendees exports](https://help.cliniko.com/en/articles/5167881-export-appointment-calendar-and-attendees-data)
- Treatment notes has 213 rows, including a draft, an archived note and a long quoted multilingual note. [Treatment note export](https://help.cliniko.com/en/articles/1983989-find-draft-treatment-notes)
- Invoices has 161 rows, including 80 open, 80 paid and one archived invoice. The independent aging control is in Balm's review format and contains 160 patient balances. [Cliniko invoice and archive column example](https://help.cliniko.com/en/articles/1983903-view-archived-records)
