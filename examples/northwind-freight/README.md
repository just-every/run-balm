# Northwind Freight Driver Care

Northwind Freight is an invented regional carrier with 60 trucks. It runs
Ohio and neighboring-state routes from Toledo, with relay stops in Lima and
Columbus. An occupational therapist sees drivers at the Toledo
terminal. Clinic staff manage appointments and use a fleet driver ID to
distinguish drivers with similar names. Dispatch coordinates route coverage
without access to clinic records. Drivers book at least 12 hours ahead so
the clinic can prepare for their visit.

## Apply the example

Use a separate Balm checkout and install its pinned tools as described in
[Run it locally](../../RUN-LOCALLY.md). Run the commands below from the
checkout root. The sample answers contain a fictional owner address.

```sh
rer install
cp examples/northwind-freight/customization.json src/balm/customization.json
git apply examples/northwind-freight/theme.patch
mkdir -p .seed
install -m 600 examples/northwind-freight/branding.answers.json .seed/northwind-answers.json
rer setup --answers .seed/northwind-answers.json --non-interactive
rer dev
```

If using a Linux container with the cleanup failure described in [container
setup recovery](../../RUN-LOCALLY.md#run-in-a-linux-container-without-a-reaping-init),
prefix the setup and dev commands with `python3 scripts/run-with-reaper.py`
and add `--foreground` to `rer dev`.

1. Open the private owner link. Complete **Staff security** and **Finish
   setup**. Enter **Northwind Freight Driver Care** as the **Clinic name**,
   choose **Eastern (New York)** and select **Save and open the schedule**.
2. Under **Clinic → Hosting and patient mode → Change patient mode**, choose
   **Demo: synthetic data only**. Record `Northwind example, invented records
   only` as the reason and confirm.
3. In **Clinic → Services → Add a service**, create **Driver mobility
   evaluation**, a 45-minute visit at a sample price of **95.00**. Keep
   **Patient self-booking** enabled and set **Minimum booking notice
   (minutes)** to **720**. Under **Staff**, add a practitioner such as
   **Morgan Hale**, using `morgan@northwind-freight.test`, and set their
   discipline to **Occupational therapy** and their weekly hours to weekdays
   from **08:00** to **16:00**.

## Check the result

- Open `/book` on the running app address. Look for **Northwind Freight
  Driver Care**, the navy booking button and **Book a driver care visit**.
  Choose the service and practitioner. Offered times start at least 12 hours
  ahead. Use the schedule for shorter-notice bookings arranged by clinic staff.
- In **Clients → Add a client**, set **Home terminal** to **Toledo** for one
  invented driver and **Dayton** for another. Filter by terminal within the
  client directory.
- In **Clients → Add a client**, create an invented client such as **Avery
  Ortiz** with **Fleet driver ID** set to `NW-1842`. Add another client with
  a different reference. Search `nw-1842` as reception or the owner. The
  result should show Avery's name and reference.

The example uses the shared setup manifest, the optional booking copy and
client reference configuration, and Balm's existing per-service booking rule.
The clinic name, practitioner and booking policy are entered through the
product's normal setup screens.

The physical therapy preset uses
[`physical-therapy.customization.json`](physical-therapy.customization.json)
and [`setup-answers.example.json`](setup-answers.example.json). Use these two
files in the same setup commands and set the service's minimum booking notice
to 1440 minutes. The preset tracks home terminals for drivers based in
Columbus, Dayton and Toledo.

For either preset, stop the app and use [the backup and restore
workflow](../../README.md#back-up-and-restore) to check that the client fields
survive a whole-installation archive. Apply the same customization in the
destination checkout so staff can see the saved values.
