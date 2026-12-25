/** What a browser adds about itself, since phones no longer put their model in the user agent. */
export type DeviceHints = { model?: string; osVersion?: string; touch?: boolean; screen?: string };

const BROWSERS: [RegExp, string][] = [
  [/(?:EdgA|EdgiOS|Edg)\/(\d+)/, "Edge"],
  [/SamsungBrowser\/(\d+)/, "Samsung Internet"],
  [/(?:OPR|OPT)\/(\d+)/, "Opera"],
  [/(?:FxiOS|Firefox)\/(\d+)/, "Firefox"],
  [/(?:CriOS|Chrome)\/(\d+)/, "Chrome"],
  [/Version\/(\d+)[\d.]* .*Safari/, "Safari"],
];

/** A device type and browser that an admin can recognise, such as "SM-S911B, Android 14" and "Chrome 130". */
export function describeDevice(userAgent: string, hints: DeviceHints = {}): { type: string; browser: string } {
  const [, browserVersion, browser] = BROWSERS.flatMap(([pattern, name]) => {
    const found = userAgent.match(pattern);
    return found ? [[found[0], found[1], name]] : [];
  })[0] ?? ["", "", "Unknown browser"];

  let type = "Unknown device";
  const ios = userAgent.match(/(iPhone|iPad).*? OS (\d+)/);
  const android = userAgent.match(/Android (\d+)[^;)]*(?:; ([^;)]+))?/);
  if (ios) type = `${ios[1]}, iOS ${ios[2]}`;
  else if (android) {
    // Chrome writes "K" in place of every model.
    const inAgent = android[2]?.replace(/ Build\/.*/, "").trim();
    const model = hints.model || (inAgent && inAgent !== "K" ? inAgent : "");
    const fallback = userAgent.includes("Mobile") ? "Android phone" : "Android tablet";
    type = `${model || fallback}, Android ${hints.osVersion?.split(".")[0] || android[1]}`;
  } else if (/Macintosh/.test(userAgent)) type = hints.touch ? "iPad" : "Mac computer";
  else if (/Windows/.test(userAgent)) type = "Windows computer";
  else if (/Linux|CrOS/.test(userAgent)) type = "Linux computer";
  return { type: type.slice(0, 80), browser: `${browser} ${browserVersion}`.trim() };
}

/** Enough of the hidden ID to compare two records by eye. */
export const shortDeviceId = (id: string) => id.slice(0, 8);
