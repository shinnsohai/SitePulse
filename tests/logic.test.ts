import { createClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { attendanceCsv } from "@/lib/attendance-csv";
import { fetchReport, parseFilters, summarise } from "@/lib/attendance-report";
import type { AttendanceReportRow, Database } from "@/lib/database.types";
import { attendanceDate, sgDate, sgTimestamp } from "@/lib/dates";
import { faceDistance } from "@/lib/face-match";
import { checkGeofence, distanceMeters } from "@/lib/geo";
import { summarisePpe } from "@/lib/ppe-summary";
import { importRowSchema, packageSchema } from "@/lib/validation";
import { parseWorkerCsv, WORKER_CSV_TEMPLATE } from "@/lib/worker-csv";
import { missingDetails } from "@/lib/worker-details";

const row = (over: Partial<AttendanceReportRow> = {}) =>
  ({
    worker_id: "w1",
    worker_code: "W001",
    worker_name: "Tan Wei Ming",
    trade: null,
    attendance_date: "2026-01-05",
    shift: "Day",
    package_code: "CSA",
    package_name: "CSA",
    sub_package_name: "L2",
    clock_in_at: "2026-01-04T23:58:00Z",
    clock_in_lat: 1.3,
    clock_in_lng: 103.8,
    clock_in_distance_m: 12.5,
    clock_in_within_fence: true,
    clock_in_face_match_score: 0.31,
    clock_out_at: null,
    clock_out_lat: null,
    clock_out_lng: null,
    clock_out_distance_m: null,
    clock_out_within_fence: null,
    clock_out_face_match_score: null,
    total_hours: null,
    status: "Clocked In",
    flag_reason: null,
    ...over,
  }) as AttendanceReportRow;

describe("geofence", () => {
  const site = { site_lat: 1.3, site_lng: 103.8, geofence_radius_m: 500 };
  it("measures distance", () => {
    // One degree of latitude is about 111.2 km.
    expect(distanceMeters({ lat: 1, lng: 103 }, { lat: 2, lng: 103 })).toBeCloseTo(111_195, -1);
  });
  it("splits inside from outside and skips packages without a location", () => {
    expect(checkGeofence({ lat: 1.304, lng: 103.8 }, site).within).toBe(true);
    expect(checkGeofence({ lat: 1.305, lng: 103.8 }, site).within).toBe(false);
    expect(checkGeofence({ lat: 50, lng: 0 }, { ...site, site_lat: null, site_lng: null })).toEqual({ distance: null, within: true });
  });
});

describe("dates in Singapore", () => {
  it("uses the local day", () => expect(sgDate(new Date("2026-01-04T16:30:00Z"))).toBe("2026-01-05"));
  it("files an after-midnight night shift under the previous day", () => {
    const halfPastMidnight = new Date("2026-01-04T16:30:00Z");
    expect(attendanceDate(halfPastMidnight, "Night")).toBe("2026-01-04");
    expect(attendanceDate(halfPastMidnight, "Day")).toBe("2026-01-05");
    expect(attendanceDate(new Date("2026-01-05T12:00:00Z"), "Night")).toBe("2026-01-05");
  });
  it("formats timestamps", () => expect(sgTimestamp("2026-01-04T23:58:00Z")).toBe("2026-01-05 07:58:00"));
});

it("computes Euclidean face distance", () => expect(faceDistance([0, 0], [0.3, 0.4])).toBeCloseTo(0.5));

describe("report filters", () => {
  it("drops invalid values and orders the range", () => {
    expect(parseFilters({ from: "2026-02-01", to: "2026-01-01", package: "x", status: "Bad", sort: "toString" })).toMatchObject({
      from: "2026-01-01",
      to: "2026-02-01",
      packageId: undefined,
      status: undefined,
      sort: "in",
    });
  });
  it("filters by trade, and finds one from the search box", async () => {
    let asked = new URLSearchParams();
    const db = createClient<Database>("http://db.test", "key", {
      global: {
        fetch: async (input) => {
          asked = new URL(String(input instanceof Request ? input.url : input)).searchParams;
          return new Response("[]", { headers: { "content-type": "application/json" } });
        },
      },
    });
    await fetchReport(db, parseFilters({ trade: "Welder (6G)", q: "rig" }));
    expect(asked.get("trade")).toBe("eq.Welder (6G)");
    expect(asked.get("or")).toContain("trade.ilike.*rig*");
  });
  it("strips filter syntax from the search", () =>
    expect(parseFilters({ q: "tan,status.eq.Flagged)*" }).search).toBe("tan status.eq.Flagged"));
});

/** A tiny PostgREST: real client requests, answered from an array. */
function fakeDatabase(rows: AttendanceReportRow[], afterFirstPage: () => void) {
  let calls = 0;
  const answer: typeof fetch = async (input) => {
    const params = new URL(String(input instanceof Request ? input.url : input)).searchParams;
    let found = [...rows];
    const after = params.get("id")?.replace("gt.", "");
    if (after) found = found.filter((r) => r.id > after);
    const order = params.get("order") ?? "";
    found.sort((a, b) => (order.startsWith("clock_in_at.desc") ? b.clock_in_at.localeCompare(a.clock_in_at) : a.id.localeCompare(b.id)));
    const offset = Number(params.get("offset") ?? 0);
    const body = JSON.stringify(found.slice(offset, offset + Math.min(1000, Number(params.get("limit") ?? 1000))));
    if (++calls === 1) afterFirstPage();
    return new Response(body, { headers: { "content-type": "application/json" } });
  };
  return createClient<Database>("http://db.test", "key", { global: { fetch: answer } });
}

it("exports each record once, newest first, even when someone clocks in midway", async () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 0, 5, 0, minute)).toISOString();
  const rows = Array.from({ length: 1500 }, (_, i) => row({ id: String((i * 7) % 1500).padStart(4, "0"), clock_in_at: at(i) }));
  const db = fakeDatabase(rows, () => rows.push(row({ id: "0000a", clock_in_at: at(5000) })));

  const exported = await fetchReport(db, parseFilters({ from: "2026-01-05" }));

  const ids = exported.map((r) => r.id);
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).toHaveLength(1500);
  expect(exported[0].clock_in_at).toBe(at(1499));
});

it("puts records without a clock-out last in either direction", async () => {
  const rows = [row({ id: "1" }), row({ id: "2", clock_out_at: "2026-01-05T09:00:00Z" }), row({ id: "3", clock_out_at: "2026-01-05T08:00:00Z" })];
  const order = async (dir: string) =>
    (await fetchReport(fakeDatabase(rows, () => {}), parseFilters({ sort: "out", dir }))).map((r) => r.id);
  expect(await order("asc")).toEqual(["3", "2", "1"]);
  expect(await order("desc")).toEqual(["2", "3", "1"]);
});

it("counts a flagged clock-out as flagged, not completed", () => {
  const out = { clock_out_at: "2026-01-05T09:00:00Z" };
  const s = summarise([row({ ...out, status: "Completed" }), row({ ...out, status: "Flagged" })]);
  expect(s).toMatchObject({ completed: 1, flagged: 1 });
});

it("counts missed clock-outs among the flags", () => {
  expect(summarise([row({ status: "Flagged", flag_reason: "Missed Clock Out", missed_clock_out: true })]).missedClockOuts).toBe(1);
});

it("counts distinct workers per package and shift", () => {
  const s = summarise([
    row(),
    row({ clock_out_at: "2026-01-05T09:00:00Z", status: "Completed" }),
    row({ worker_id: "w2", shift: "Night", status: "Flagged", flag_reason: "Clock In: Outside Geofence, Low Face Match" }),
  ]);
  expect(s).toMatchObject({ headcount: 2, completed: 1, flagged: 1, geofenceFlags: 1, faceFlags: 1 });
  expect(s.byPackage).toEqual([{ name: "CSA", Day: 1, Night: 1 }]);
});

it("counts distinct workers per trade, largest first", () => {
  const s = summarise([
    row({ trade: "Rigger" }),
    row({ worker_id: "w2", trade: "Welder" }),
    row({ worker_id: "w3", trade: "Welder", shift: "Night" }),
    row({ worker_id: "w3", trade: "Welder", shift: "Night" }),
    row({ worker_id: "w4", trade: null }),
  ]);
  expect(s.byTrade).toEqual([
    { name: "Welder", Day: 1, Night: 1 },
    { name: "No trade", Day: 1, Night: 0 },
    { name: "Rigger", Day: 1, Night: 0 },
  ]);
});

describe("csv", () => {
  it("exports Singapore time and defuses formulas", () => {
    const csv = attendanceCsv([row({ worker_name: "=HYPERLINK(1)" })]);
    expect(csv).toContain("2026-01-05 07:58:00");
    expect(csv).toContain("'=HYPERLINK(1)");
  });
  const lists = { trades: ["Rigger"], sites: ["North Yard", "South Yard"], ppe: ["Safety Helmet", "Harness"] };
  it("imports the template and keeps leading zeros", () => {
    expect(parseWorkerCsv(WORKER_CSV_TEMPLATE, lists)).toMatchObject({ rows: [{ worker_code: "W101", pin: "4826" }], errors: [] });
    expect(parseWorkerCsv("\uFEFFWorker ID,Full Name,FIN,Trade,PIN\nw7,Lim,G0000007X,Rigger,0042", lists).rows[0].pin).toBe("0042");
  });
  it("reads a register with the site office's own headings", () => {
    const csv =
      "Worker ID,FIN,WORKER NAME,Trade,Designation,PERMIT LIST,NAMED EMPLOYER,WP NO,NATIONALITY,SITE,DOB,Passport No,PPE Issued,PIN\n" +
      "W1,g0000001x,Test One,rigger,Lifting Supervisor,List A,Example Pte Ltd,0 1234567,Indian,north yard; South Yard,5/3/1990,p123,Harness;safety helmet,1234";
    const { rows, errors } = parseWorkerCsv(csv, lists);
    expect(errors).toEqual([]);
    expect(importRowSchema.parse(rows[0])).toEqual({
      worker_code: "W1",
      full_name: "Test One",
      pin: "1234",
      trade: "Rigger",
      fin: "G0000001X",
      designation: "Lifting Supervisor",
      permit_list: "List A",
      named_employer: "Example Pte Ltd",
      wp_no: "0 1234567",
      nationality: "Indian",
      sites: ["North Yard", "South Yard"],
      date_of_birth: "1990-03-05",
      passport_no: "P123",
      ppe_issued: ["Harness", "Safety Helmet"],
    });
  });
  it("reports bad rows by line number", () => {
    const head = "Worker ID,Full Name,FIN,Trade,PIN,DOB,Site\n";
    const { rows, errors } = parseWorkerCsv(
      head +
        [
          "W1,A,G0000001X,rigger,1234,,",
          "w1,B,G0000002X,Rigger,1234,,",
          "W2,C,G0000002X,Rigger,12,,",
          "W3,D,G0000003X,Pilot,1234,,",
          "W4,E,G0000004X,,1234,,",
          "W5,F,123,Rigger,1234,,",
          "W6,G,G0000001X,Rigger,1234,,",
          "W7,H,G0000007X,Rigger,1234,31/02/1990,",
          "W8,I,G0000008X,Rigger,1234,,Moon",
        ].join("\n"),
      lists,
    );
    expect(rows).toMatchObject([{ worker_code: "W1", trade: "Rigger" }]);
    expect(errors).toEqual([
      "Row 3: W1 is repeated.",
      "Row 4: The PIN must be 4 to 8 digits.",
      "Row 5: Pilot is not in your trade list.",
      "Row 6: Choose a trade.",
      "Row 7: Enter a valid FIN or NRIC, such as G1234567X.",
      "Row 8: This FIN is repeated.",
      "Row 9: Enter the date of birth as DD/MM/YYYY.",
      "Row 10: Moon is not in your site list.",
    ]);
  });
});

it("lists the details a worker still needs, without asking a citizen for a work permit", () => {
  const full = {
    fin: "G0000001X", designation: "a", permit_list: "a", named_employer: "a", wp_no: "a",
    nationality: "a", sites: ["a"], date_of_birth: "1990-01-01", passport_no: "a", ppe_issued: ["a"],
  };
  expect(missingDetails(full)).toEqual([]);
  expect(missingDetails({ ...full, wp_no: null, sites: [] })).toEqual(["WP No", "Site"]);
  expect(missingDetails({ ...full, fin: "S0000001X", wp_no: null })).toEqual([]);
});

it("sums up PPE by type, with damaged items first", () => {
  const item = (worker_id: string, item_name: string, status: "In use" | "Damaged" = "In use", photo_url: string | null = "p.jpg") => ({
    worker_id, item_name, status, photo_url,
  });
  expect(
    summarisePpe([item("w1", "Boots"), item("w1", "Gloves", "Damaged"), item("w2", "Boots", "In use", null)], 5),
  ).toEqual({
    inUse: 2,
    damaged: 1,
    withoutPhoto: 1,
    workersWithout: 3,
    byItem: [
      { name: "Gloves", inUse: 0, damaged: 1 },
      { name: "Boots", inUse: 2, damaged: 0 },
    ],
  });
});

it("needs both package coordinates or neither", () => {
  const base = { code: "a", name: "A", geofence_radius_m: "500" };
  expect(packageSchema.parse({ ...base, site_lat: "", site_lng: "" })).toMatchObject({ code: "A", site_lat: null });
  expect(packageSchema.safeParse({ ...base, site_lat: "1.3", site_lng: "" }).success).toBe(false);
  expect(packageSchema.safeParse({ ...base, site_lat: "abc", site_lng: "103" }).success).toBe(false);
});
