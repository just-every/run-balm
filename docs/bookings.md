## Online booking

Your booking page is `/book` on your Balm's address. A new client:

1. Chooses a service, a practitioner and, when needed, a **Location / room**, then selects **Show available times**.
2. Picks a time. Balm checks starts every 15 minutes, at least two hours ahead and up to 60 days out. The full service must fit within working hours. The time zone above the choices is the location's when set, otherwise the clinic's. **Show the next week** moves on.
3. Enters their name, date of birth, email and, if they like, their mobile number, agrees that the clinic keeps their details and health information, and selects **Book this appointment**.

They land on their private intake link, which is also emailed to them when mail is set up. If someone else took the same time a moment earlier, the booking is refused and they choose another.

A client whose name, date of birth and email exactly match an existing file continues that file with a practitioner they have already seen; a new practitioner is booked from the signed-in patient portal. A new client's email or mobile number that another patient file or a guardian already signs in with is left off the new file, so that person keeps their portal sign-in; the booking itself goes ahead, and its email still goes to the address entered. The clinic adds a shared email or number to the new file once it knows the two share it. One email address can hold at most three upcoming online bookings. Set **Online booking** to **Closed** on the **Clinic** page to stop taking bookings.

## The schedule

**Schedule** is the clinic's calendar, in the clinic's time zone: everyone's for the owner and reception, and their own for a practitioner.

- **Day** shows one column per practitioner; **Week** shows the seven days, Sunday to Saturday, for the practitioner you choose under **Practitioner**. **Previous**, **Today** and **Next** move by a day or a week.
- With rooms set up (see [Set up your clinic](/docs/set-up-your-clinic)), the owner and reception can switch to **Rooms**: one column per room, plus **No room** for visits without one. With equipment set up, **Equipment** shows one column per item (a pool, an AlterG).
- Each card also carries its flags: **Intake due** or **Intake in**, the authorization that covers it ("10 of 12 visits left", counting attended and booked visits), and for the owner and reception the patient's balance owed.
- Under **Day view**, **Print day sheet** opens the shown day as a page to print and **Export day sheet (CSV)** downloads it, with the same practitioner, room or equipment filter.
- Each visit shows its time, the client, the service, the room or practitioner, and its status: **Booked**, **Attended** or **Did not attend**, with **Series** for a recurring visit and **Waitlist** for one booked from an offer. Canceled visits leave the calendar and stay in the list under it. Shaded times are outside the practitioner's hours.
- Under the calendar, the same day or week as a list.

### Read a room’s schedule

Open **Day view** or **Week view** and choose **Rooms**. On a phone, tap a room name to see its agenda. Check the room heading. Each phone card shows **AM** or **PM** beside both the start and end time in the clinic’s time zone. **12:00 AM** is midnight and **12:00 PM** is noon.

For a handover after midnight, start at the top of the new day. A visit from Saturday at **11:35 PM** to Sunday at **12:35 AM** appears on both days, even as the week changes. Sunday’s **Continues from** card shows both dates and times. Compare its end time with the start on the next card. A visit ending at **12:00 AM** stays off the new day’s agenda.

The room buttons in **Day view** switch just that day’s agenda. To follow one room across days, select it under **Room** and choose **Show** before using the arrows. In **Week view**, choose a room and open a date to keep that room selected, even on an empty day.

On the grid, read AM or PM from the time scale on the left. Point to a short card or use Tab to see the full interval. To compare rooms in time order, choose **All rooms** and **Show** in **Day view**, then open **This day as a list** below the calendar. The day and week lists include canceled visits and show each visit once, even when two cards appear in the same week. The room day sheet also shows both dates for an overnight visit.

### Which starts fit in a room?

A blank cell or a gap between cards can include a break. If a room frees up at 11:10 am, the first online start might be 11:15 am. With a noon break, 30 minutes could fit there. An hour would cross the break.

1. Leave the schedule open. In another tab, open Balm’s online booking page (`/book`).
2. Choose the **Service** with the length you need and the **Practitioner**. Set **Location / room** to the named room and **From date** to the day you want. Select **Show available times**.
3. Read the starts under that date. Check the time zone above the list, which can differ from the schedule’s. Change only **Service** and repeat the check for the second length.

Showing a time doesn’t reserve it. After a move or cancellation, select **Show available times** again with the same choices. If an earlier start has disappeared, use the new list. To finish without booking, leave the times unselected and switch back to the schedule tab.

## Move or cancel a visit

Select a visit to open it under the calendar.

- **Move this visit**: choose a new date, start time, practitioner (owner and reception) or room, and select **Move visit**. On a computer you can also drag the visit onto a free time instead.
- **Mark attended** or **Did not attend**, from one hour before the start time.
- **Cancel this visit** at any time before then. When the visit is at least two hours ahead, its time is offered to the [waitlist](/docs/waitlist).

A move is checked exactly like a booking: it must sit inside the practitioner's hours, and Balm refuses it when it would overlap another visit of that practitioner, or another visit in the same room. Nothing changes when a move is refused.

## Book from the schedule or a client file

Select an empty time in the calendar, or use **Book a visit** under it, or open **Clients**, then the file, then **Book an appointment**. Choose the client, the practitioner, the service, a room if you use them, the date and the start time in the clinic's time zone. Reception and the owner book for anyone; a practitioner books their own calendar, for a patient already in their care or one no practitioner has seen yet. The time must sit inside the practitioner's hours and must not overlap another booking of that practitioner or that room.

After booking, Balm shows the client's private intake link once, and emails it when the client has an email address and mail is set up.

To add someone first, use **Add a client** on the **Clients** page.

## Recurring visits

For a plan of care such as twice a week for six weeks, open **Book recurring visits** (in a client's file, or under the calendar):

1. Choose the practitioner, the service and, if you like, a room.
2. Check each weekday under **Every**, set the **Start time**, **For how many weeks** and the **Starting** date, and select **Check the dates**.
3. Balm lists every date with **Free** or the reason it can't be booked: it overlaps another visit (shown with that visit's time), the room is booked, or it is outside the practitioner's hours. Nothing is saved yet.
4. For each date that can't be booked, change its time or check **Skip**, then select **Check again**. **Book** stays unavailable until every date is free or skipped; Balm never drops a date on its own.
5. Select **Book N visits**. All of them are booked at once, or none if someone took one of the times a moment earlier. The intake link goes with the first visit, and skipped dates are recorded with the series.

Select a visit of a series to change one visit or the rest:

- **Move this visit** or **Cancel this visit** changes that visit only.
- **Move this and the later visits in the series** gives each remaining visit a new start time (and, if you like, practitioner or room) on its own date. If any of them would overlap or fall outside hours, nothing moves and those dates are listed.
- **Cancel this and the rest of the series** cancels that visit and every later one.

An attended visit is ready for its invoice: see [Invoices and payments](/docs/invoices).
