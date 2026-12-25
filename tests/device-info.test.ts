import { expect, it } from "vitest";
import { describeDevice } from "@/lib/device-info";

const CHROME = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";

it.each([
  [CHROME, { model: "SM-S911B", osVersion: "14.0.0" }, "SM-S911B, Android 14", "Chrome 130"],
  [CHROME, {}, "Android phone, Android 10", "Chrome 130"],
  ["Mozilla/5.0 (Linux; Android 13; SM-A536E) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36", {}, "SM-A536E, Android 13", "Samsung Internet 25"],
  [IPHONE, {}, "iPhone, iOS 17", "Safari 17"],
  [IPHONE.replace("Version/17.5", "CriOS/129.0"), {}, "iPhone, iOS 17", "Chrome 129"],
  [MAC, { touch: true }, "iPad", "Safari 18"],
  [MAC, {}, "Mac computer", "Safari 18"],
  ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0", {}, "Windows computer", "Edge 130"],
  ["", {}, "Unknown device", "Unknown browser"],
])("names the device and browser of %s", (agent, hints, type, browser) => {
  expect(describeDevice(agent, hints)).toEqual({ type, browser });
});
