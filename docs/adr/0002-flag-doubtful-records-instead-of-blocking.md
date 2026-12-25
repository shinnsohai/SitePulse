# Flag doubtful records instead of blocking them

When the face check fails, the worker may rescan or submit the record as Flagged. When only the geofence check fails, the record is saved as Flagged at once, because rescanning a face does not change where someone is; the worker and the admins are told. Blocking would be stricter, but poor GPS, dust or a helmet would leave honest workers with no proof they were on site. The same reasoning applies to a missed clock-out: the record is flagged with no hours, because an invented clock-out time would look like evidence in payroll.

## Consequences

An admin must review flagged records before payroll is run.
