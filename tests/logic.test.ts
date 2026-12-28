import { createClient } from "@supabase/supabase-js";
import Papa from "papaparse";
import { describe, expect, it } from "vitest";
import { attendanceCsv } from "@/lib/attendance-csv";
import { fetchReport, parseFilters, summarise } from "@/lib/attendance-report";
import type { AttendanceReportRow, Database } from "@/lib/database.types";
import { attendanceDate, sgDate, sgTimestamp } from "@/lib/dates";
import { faceDistance } from "@/lib/face-match";
import { settingsProblem } from "@/lib/env";
import { checkGeofence, distanceMeters, parseCoordinates, pointEast } from "@/lib/geo";
import { summarisePpe } from "@/lib/ppe-summary";
import { importRowSchema, packageSchema, workerPpeSchema } from "@/lib/validation";
import { exportTable, parseWorkerCsv, tableToCsv, workerTemplate } from "@/lib/worker-csv";
import { missingDetails } from "@/lib/worker-details";

const row = (over: Partial<AttendanceReportRow> = {}) =>
  ({
    worker_id: "w1",
    worker_code: "W001",
    worker_name: "Tan Wei Ming",
    trade: null,
    attendance_date: "2026-01-05",
    shift: "Day",
    package_id: "p1",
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
    expect(checkGeofence({ lat: 1.304, lng: 103.8, accuracy: 5 }, site).within).toBe(true);
    expect(checkGeofence({ lat: 1.305, lng: 103.8, accuracy: 5 }, site).within).toBe(false);
    expect(checkGeofence({ lat: 50, lng: 0, accuracy: 9000 }, { ...site, site_lat: null, site_lng: null })).toEqual({
      distance: null, within: true, uncertain: false,
    });
  });
  it("says so when GPS is too vague to tell inside from outside", () => {
    const at = (lat: number, accuracy: number | null) => {
      const { within, uncertain } = checkGeofence({ lat, lng: 103.8, accuracy }, site);
      return uncertain ? "uncertain" : within ? "inside" : "outside";
    };
    // 1.305 is 556 m away from a 500 m circle.
    expect(at(1.305, 20)).toBe("outside");
    expect(at(1.305, null)).toBe("outside");
    expect(at(1.305, 60)).toBe("uncertain");
    expect(at(1.32, 1000)).toBe("outside");
    expect(at(1.304, 60)).toBe("inside");
    expect(at(1.3, 3000)).toBe("uncertain");
  });
  it("reads pasted coordinates", () => {
    expect(parseCoordinates(" 1.4491, 103.7950 ")).toEqual({ lat: 1.4491, lng: 103.795 });
    expect(parseCoordinates("(1.4491 103.795)")).toEqual({ lat: 1.4491, lng: 103.795 });
    for (const bad of ["", "1.4", "103.795, 1.4491", "a, b", "1.4491, 103.795, 3"]) expect(parseCoordinates(bad)).toBeNull();
  });
  it("puts the circle's handle on its edge", () => {
    const centre = { lat: 1.3, lng: 103.8 };
    expect(distanceMeters(centre, pointEast(centre, 300))).toBeCloseTo(300, 0);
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
      packageIds: [],
      statuses: [],
      sort: "in",
    });
  });
  it("takes several values for a filter, and finds a trade from the search box", async () => {
    let asked = new URLSearchParams();
    const db = createClient<Database>("http://db.test", "key", {
      global: {
        fetch: async (input) => {
          asked = new URL(String(input instanceof Request ? input.url : input)).searchParams;
          return new Response("[]", { headers: { "content-type": "application/json" } });
        },
      },
    });
    await fetchReport(db, parseFilters({ trade: ["Welder (6G)", "Rigger"], shift: ["Day", "Night", "Noon"], q: "rig" }));
    expect(asked.getAll("or")).toContain('(trade.eq."Welder (6G)",trade.eq."Rigger")');
    expect(asked.get("shift")).toBe("in.(Day,Night)");
    expect(asked.has("status")).toBe(false);
    expect(asked.getAll("or").join()).toContain("trade.ilike.*rig*");

    // What the dashboard's cards and charts link to.
    await fetchReport(db, parseFilters({ site: "North Yard", flag: ["face", "bogus"], trade: "No trade" }));
    expect(asked.get("site")).toBe("in.(North Yard)");
    expect(asked.getAll("or")).toEqual(["(trade.is.null)", "(flag_reason.ilike.*Low Face Match*,flag_reason.ilike.*No Face Detected*)"]);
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
  expect(summarise([row({ status: "Flagged", flag_reason: "Missed Clock Out", missed_clock_out: true })]).flags.missed).toBe(1);
});

it("counts distinct workers per package and shift", () => {
  const s = summarise([
    row(),
    row({ clock_out_at: "2026-01-05T09:00:00Z", status: "Completed" }),
    row({ worker_id: "w2", shift: "Night", status: "Flagged", flag_reason: "Clock In: Outside Geofence, Low Face Match" }),
  ]);
  expect(s).toMatchObject({ headcount: 2, completed: 1, flagged: 1, flags: { outside: 1, uncertain: 0, face: 1, missed: 0 } });
  expect(s.byPackage).toEqual([{ name: "CSA", value: "p1", Day: 1, Night: 1 }]);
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
    { name: "Welder", value: "Welder", Day: 1, Night: 1 },
    { name: "No trade", value: "No trade", Day: 1, Night: 0 },
    { name: "Rigger", value: "Rigger", Day: 1, Night: 0 },
  ]);
});

it("shows the site, location check and phone of each clocking in the export", () => {
  const phone = { device_id: "3f9a0000-0000-4000-8000-000000000000", device_type: "iPhone, iOS 17", browser: "Safari 17", screen: null, ip: "10.0.0.1", is_new: true };
  const csv = attendanceCsv([row({ site: "North Yard", clock_in_accuracy_m: 900, clock_in_location_uncertain: true, clock_in_device: phone as never })]);
  const [head, line] = Papa.parse<string[]>(csv.replace("\uFEFF", "")).data;
  const cell = (name: string) => line[head.indexOf(name)];
  expect([cell("Site"), cell("In Within Fence"), cell("In GPS Accuracy (m)"), cell("In Phone ID"), cell("In New Phone")]).toEqual([
    "North Yard", "Uncertain", "900", "3f9a0000", "Yes",
  ]);
});

describe("csv", () => {
  const L2 = "00000000-0000-4000-8000-0000000000a2";
  const L3 = "00000000-0000-4000-8000-0000000000a3";
  it("exports Singapore time and defuses formulas", () => {
    const csv = attendanceCsv([row({ worker_name: "=HYPERLINK(1)" })]);
    expect(csv).toContain("2026-01-05 07:58:00");
    expect(csv).toContain("'=HYPERLINK(1)");
  });
  const lists = {
    trades: ["Rigger", "Welder"],
    sites: ["North Yard", "South Yard"],
    permits: ["Work at Height", "Hot Work"],
    companies: ["Example Pte Ltd", "Other Co"],
    packages: [
      { code: "CSA", name: "Civil", site: null, subs: [] },
      { code: "LIFT", name: "Lifting", site: "North Yard", subs: [{ id: L2, code: "L2", name: "Level 2" }, { id: L3, code: "L3", name: "Level 3" }] },
    ],
    ppe: [{ name: "Safety Shoes", subs: ["Size 8", "Size 9"] }, { name: "Gloves", subs: [] }],
  };
  const nobody = new Set<string>();
  it("builds the template from the current PPE types and packages", () => {
    expect(workerTemplate(lists).replace("\uFEFF", "").split("\r\n")[0]).toBe(
      "Worker ID,FIN,Worker Name,Trade / Designation,Certificate List,WP Company,Payout Company,WP No,WP Expiry,Nationality,Site,DOB,Passport No,Certificate Expiry: Work at Height,Certificate Expiry: Hot Work," +
        "Package: CSA,Package: North Yard > LIFT,PPE: Safety Shoes,PPE: Gloves,PPE Issue Date,PIN",
    );
    expect(parseWorkerCsv(workerTemplate(lists), lists, nobody)).toMatchObject({ rows: [{ worker_code: "W101" }], errors: [] });
  });
  it("reads a register with the site office's own headings", () => {
    const csv =
      "Worker ID,FIN,WORKER NAME,Designation,PERMIT LIST,NAMED EMPLOYER,WP NO,NATIONALITY,SITE,DOB,Passport No,PPE Issued,PIN\n" +
      "W1,g0000001x,Test One,rigger,hot work; Work at Height,example pte ltd,0 1234567,Indian,north yard; South Yard,5/3/1990,p123,gloves;Safety Shoes: size 9,0042";
    const { rows, errors } = parseWorkerCsv(csv, lists, nobody);
    expect(errors).toEqual([]);
    expect(importRowSchema.parse(rows[0])).toEqual({
      worker_code: "W1",
      full_name: "Test One",
      pin: "0042",
      trade: "Rigger",
      fin: "G0000001X",
      permits: ["Hot Work", "Work at Height"],
      named_employer: "Example Pte Ltd",
      wp_no: "0 1234567",
      nationality: "Indian",
      sites: ["North Yard", "South Yard"],
      date_of_birth: "1990-03-05",
      passport_no: "P123",
      ppe: [{ item: "Gloves", sub: null }, { item: "Safety Shoes", sub: "Size 9" }],
    });
  });
  it("lets a company admin add workers only to their own companies", () => {
    const complete = workerTemplate(lists);
    expect(parseWorkerCsv(complete, lists, nobody, ["Example Pte Ltd"]).errors).toEqual([]);
    expect(parseWorkerCsv(complete, lists, nobody, ["Other Co"])).toEqual({ rows: [], errors: ["Row 2: WP Company or Payout Company must be one of yours: Other Co."] });
    // Someone they already see keeps the companies they have.
    expect(parseWorkerCsv(complete, lists, new Set(["W101"]), ["Other Co"]).errors).toEqual([]);
  });

  it("takes only companies from the list, and still reads the older heading", () => {
    const { rows, errors } = parseWorkerCsv("Worker ID,Named Employer,Payout Company\nW1,EXAMPLE pte ltd,other co\nW2,,Nobody Ltd", lists, new Set(["W1", "W2"]));
    expect(rows).toEqual([{ worker_code: "W1", named_employer: "Example Pte Ltd", payout_company: "Other Co" }]);
    expect(errors).toEqual(["Row 3: Nobody Ltd is not in your companies. A Super Admin can add it."]);
  });
  it("reads package and PPE columns, and changes only the filled cells of a worker who exists", () => {
    const csv =
      "Worker ID,Nationality,Site,Package: CSA,Package: LIFT,PPE: Safety Shoes,PPE: Gloves,PPE Issue Date\n" +
      "W1,Thai,,,yes,Size 8;Size 9,x,01/12/2026\nW2,,,,,,,";
    const { rows, errors } = parseWorkerCsv(csv, lists, new Set(["W1", "W2"]));
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      {
        worker_code: "W1",
        nationality: "Thai",
        packages: ["LIFT"],
        sub_packages: [],
        ppe: [{ item: "Safety Shoes", sub: "Size 8" }, { item: "Safety Shoes", sub: "Size 9" }, { item: "Gloves", sub: null }],
        ppe_issued_on: "01/12/2026",
      },
      { worker_code: "W2" },
    ]);
  });
  it("reads sub-packages from a package's column, by code or name", () => {
    const csv = "Worker ID,Package: North Yard > LIFT,Package: Civil\nW1,l2;Level 3,no\nW2,L9,";
    const { rows, errors } = parseWorkerCsv(csv, lists, new Set(["W1", "W2"]));
    expect(rows).toEqual([{ worker_code: "W1", packages: ["LIFT"], sub_packages: [L2, L3] }]);
    expect(errors).toEqual(["Row 3: L9 is not a sub-package of LIFT. Write Yes, its sub-packages, or leave it empty."]);
  });
  it("reads expiry dates, which also give the worker that permit", () => {
    const csv = "Worker ID,WP Expiry,Permit List,Permit Expiry: hot work\nW1,30/4/2027,,31/1/2027\nW2,,Work at Height,31/01/2027\nW3,31/02/2027,,\nW4,,,soon";
    const { rows, errors } = parseWorkerCsv(csv, lists, new Set(["W1", "W2", "W3", "W4"]));
    expect(rows).toEqual([
      // The server adds the permit to those that W1 already has.
      { worker_code: "W1", wp_expires_on: "30/4/2027", permit_expiry: { "Hot Work": "31/1/2027" } },
      { worker_code: "W2", permits: ["Work at Height", "Hot Work"], permit_expiry: { "Hot Work": "31/01/2027" } },
    ]);
    expect(importRowSchema.parse(rows[0])).toMatchObject({ wp_expires_on: "2027-04-30", permit_expiry: { "Hot Work": "2027-01-31" } });
    expect(errors).toEqual(["Row 4: Enter the expiry date as DD/MM/YYYY.", "Row 5: Enter the expiry date as DD/MM/YYYY."]);
  });
  it("reports bad rows by line number", () => {
    const head = "Worker ID,Full Name,FIN,Trade,PIN,DOB,Site,Permit List,PPE: Safety Shoes,Package: CSA\n";
    const { rows, errors } = parseWorkerCsv(
      head +
        [
          "W1,A,G0000001X,rigger,1234",
          "w1,B,G0000002X,Rigger,1234",
          "W2,C,G0000002X,Rigger,12",
          "W3,D,G0000003X,Pilot,1234",
          "W4,E,G0000004X,,1234",
          "W5,F,123,Rigger,1234",
          "W6,G,G0000001X,Rigger,1234",
          "W7,H,G0000007X,Rigger,1234,31/02/1990",
          "W8,I,G0000008X,Rigger,1234,,Moon",
          "W9,J,G0000009X,Rigger,1234,,,Flying",
          "W10,K,G0000010X,Rigger,1234,,,,Size 99",
          "W11,L,G0000011X,Rigger,1234,,,,,maybe",
          "OLD,,,,",
        ].join("\n"),
      lists,
      new Set(["OLD"]),
    );
    expect(rows).toMatchObject([{ worker_code: "W1", trade: "Rigger" }, { worker_code: "OLD" }]);
    expect(errors).toEqual([
      "Row 3: W1 is repeated.",
      "Row 4: The PIN must be 4 to 8 digits.",
      "Row 5: Pilot is not in your trade list.",
      "Row 6: Choose a trade.",
      "Row 7: Enter a valid FIN or NRIC, such as G1234567X.",
      "Row 8: This FIN is repeated.",
      "Row 9: Enter the date of birth as DD/MM/YYYY.",
      "Row 10: Moon is not in your site list.",
      "Row 11: Flying is not in your certificate list.",
      "Row 12: Size 99 is not a sub-category of Safety Shoes.",
      "Row 13: maybe is not a sub-package of CSA. Write Yes, its sub-packages, or leave it empty.",
    ]);
  });
  it("refuses a column for PPE or a package that is not set up", () => {
    expect(parseWorkerCsv("Worker ID,PPE: Cape,Package: X\nW1,Yes,Yes", lists, nobody)).toEqual({
      rows: [],
      errors: ["The column PPE: Cape is not in your PPE types.", "The column Package: X is not in your packages."],
    });
  });
  it("exports a list that imports again without changing anything", () => {
    const worker = {
      worker_code: "W1", full_name: "=Test()", fin: "G0000001X", trade: "Rigger", permits: ["Hot Work", "Work at Height"],
      named_employer: "Example Pte Ltd", payout_company: "Other Co", wp_no: "0 1", wp_expires_on: "2027-04-30", permit_expiry: { "Hot Work": "2027-01-31", "Work at Height": "none" }, nationality: "Thai", sites: ["North Yard"], date_of_birth: "1990-03-05",
      passport_no: null, packages: ["LIFT"], sub_packages: [L3], ppe: [{ item: "Safety Shoes", sub: "Size 9" }, { item: "Safety Shoes", sub: null }],
      is_active: true, enrolled_at: null,
    };
    const table = exportTable([worker], lists);
    expect(Object.fromEntries(table[0].map((h, i) => [h, table[1][i]]))).toMatchObject({
      DOB: "05/03/1990", "Certificate List": "Hot Work;Work at Height", "WP Expiry": "30/04/2027", "Certificate Expiry: Hot Work": "31/01/2027", "Certificate Expiry: Work at Height": "No expiry", "Package: CSA": "", "Package: North Yard > LIFT": "L3",
      "PPE: Safety Shoes": "Size 9;Yes", "PPE: Gloves": "", Active: "Yes", "Face Enrolled": "No",
    });
    const csv = tableToCsv(table);
    expect(csv).toContain("'=Test()");
    const { rows, errors } = parseWorkerCsv(csv, lists, new Set(["W1"]));
    expect(errors).toEqual([]);
    expect(rows[0]).toMatchObject({
      full_name: "=Test()", trade: "Rigger", named_employer: "Example Pte Ltd", payout_company: "Other Co", permits: worker.permits, packages: ["LIFT"], sub_packages: [L3], ppe: worker.ppe, date_of_birth: "05/03/1990",
      wp_expires_on: "30/04/2027", permit_expiry: { "Hot Work": "31/01/2027", "Work at Height": "No expiry" },
    });
  });
});

it("lists the details a worker still needs, without asking a citizen for a work permit", () => {
  const full = {
    fin: "G0000001X", permits: ["a"], named_employer: "a", payout_company: "a", wp_no: "a",
    nationality: "a", sites: ["a"], date_of_birth: "1990-01-01", passport_no: "a", ppe_issued: ["a"],
  };
  expect(missingDetails(full)).toEqual([]);
  expect(missingDetails({ ...full, wp_no: null, sites: [] })).toEqual(["WP No", "Site"]);
  expect(missingDetails({ ...full, fin: "S0000001X", wp_no: null, named_employer: null })).toEqual([]);
});

it("sums up PPE by type, with damaged items first", () => {
  const item = (worker_id: string, item_name: string, status: "In use" | "Damaged" = "In use", photos: string[] = ["p.jpg"]) => ({
    worker_id, item_name, status, photos,
  });
  expect(
    summarisePpe([item("w1", "Boots"), item("w1", "Gloves", "Damaged"), item("w2", "Boots", "In use", [])], 5),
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
  const base = { code: "a", name: "A", site: "", geofence_radius_m: "500" };
  expect(packageSchema.parse({ ...base, site_lat: "", site_lng: "" })).toMatchObject({ code: "A", site_lat: null });
  expect(packageSchema.safeParse({ ...base, site_lat: "1.3", site_lng: "" }).success).toBe(false);
  expect(packageSchema.safeParse({ ...base, site_lat: "abc", site_lng: "103" }).success).toBe(false);
});

describe("PPE a worker adds", () => {
  const item = "00000000-0000-4000-8000-00000000000a";
  const check = (v: object) => workerPpeSchema.safeParse({ ppe_item_id: item, ppe_sub_item_id: "", issued_on: "", ...v });
  it("needs a type from the list, and takes a date only if it is known and past", () => {
    expect(check({}).data).toEqual({ ppe_item_id: item, ppe_sub_item_id: null, issued_on: null });
    expect(check({ issued_on: "2026-01-05" }).data?.issued_on).toBe("2026-01-05");
    expect(check({ issued_on: "2999-01-01" }).success).toBe(false);
    expect(check({ ppe_item_id: "Hard hat" }).success).toBe(false);
  });
});

describe("deployment settings", () => {
  const good = {
    NEXT_PUBLIC_SUPABASE_URL: "https://abc.supabase.co",
    NEXT_PUBLIC_SUPABASE_ANON_KEY: "public",
    SUPABASE_SERVICE_ROLE_KEY: "private",
  };
  it("names what is missing or wrong without showing a value", () => {
    expect(settingsProblem(good)).toBeNull();
    expect(settingsProblem({ ...good, NEXT_PUBLIC_SUPABASE_ANON_KEY: undefined, SUPABASE_SERVICE_ROLE_KEY: " " })).toBe(
      "Missing: NEXT_PUBLIC_SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY.",
    );
    for (const url of ["abc.supabase.co", "https://abc.supabase.co/rest/v1", "private-key"]) {
      const problem = settingsProblem({ ...good, NEXT_PUBLIC_SUPABASE_URL: url });
      expect(problem).toContain("NEXT_PUBLIC_SUPABASE_URL is not valid");
      expect(problem).not.toContain(url + " ");
    }
  });
});
