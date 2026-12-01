# Northwind Freight

Northwind Freight is a fictional 60-truck regional carrier based in Columbus,
Ohio, with terminals in Dayton and Toledo. A physical therapy clinic serves its
drivers around their regional routes. Clinic staff need a driver's home terminal
when arranging follow-ups. They ask drivers to book online a day ahead because
route assignments are made the day before. The clinic's care team uses Balm for
appointments and clinical records.

## Start a local trial

Run these commands from a fresh Balm checkout. Install `rer` and recover runtime
downloads if needed using the [local guide](../../RUN-LOCALLY.md).

```sh
(
  set -e
  cp examples/northwind-freight/customization.json src/balm/customization.json
  git apply examples/northwind-freight/theme.patch
  rer install
  (
    mkdir -p -m 700 .rer/answers
    answers=$(mktemp .rer/answers/northwind.XXXXXX)
    trap 'rm -f "$answers"' EXIT
    cp examples/northwind-freight/setup-answers.example.json "$answers"
    rer setup --answers "$answers" --non-interactive
  )
  rer dev
)
```

In a container without a reaping init, prefix `rer setup` with
`python3 scripts/reap-child-processes.py` and launch `rer dev --foreground`
under the same wrapper. Open the private `RER_OPEN` link and complete staff
security. When the app asks for the clinic name and time zone, enter
**Northwind Freight Driver Clinic**, select **Eastern (New York)** and save.

Under **Clinic → Hosting and patient mode → Change patient mode**, choose
**Demo: synthetic data only**, give the trial as the reason, confirm and save.
Then add a **Driver physical therapy visit** service with a
30-minute duration, a **$0.00** trial fee and **1440** minutes of booking notice.
Add a physical therapist and set weekly hours, for example Monday to Friday,
08:00–16:00 Eastern. Only the trial needs these example names and settings.

## Walk through the adaptation

1. Open `/book` signed out. Check the Northwind name, blue action colour and
   driver booking copy. Choose the service and practitioner and check that
   displayed times are at least 24 hours away.
2. In the staff session open **Clients**, create a synthetic record and set
   **Home terminal** to **Dayton**. Create another synthetic record for **Toledo**.
   Filter by **Dayton** and open the matching client file. Staff can fill this in
   for a new self-booked driver after the first booking.
3. Stop the app with `rer dev --stop`. Run `rer export --output exports/northwind-trial.rer`.
   The private archive carries the two terminal values. To verify the restore,
   import it into an empty checkout at the same revision, apply the same
   customization and use the archived owner address for setup.

The [adaptation guide](../../docs/adapt-balm.md) describes these extension points
for other businesses.
