import type { DeviceHints } from "@/lib/device-info";

type HighEntropy = { model?: string; platformVersion?: string };
type AgentData = { getHighEntropyValues?: (names: string[]) => Promise<HighEntropy> };

/** Read in the browser and sent with a sign-in or clocking, as JSON. Never fails. */
export async function readDevice(): Promise<string> {
  const hints: DeviceHints = {
    touch: navigator.maxTouchPoints > 1,
    screen: `${window.screen.width} x ${window.screen.height}`,
  };
  try {
    const data = (navigator as Navigator & { userAgentData?: AgentData }).userAgentData;
    const more = await data?.getHighEntropyValues?.(["model", "platformVersion"]);
    hints.model = more?.model;
    hints.osVersion = more?.platformVersion;
  } catch {
    // Only some browsers have this. The user agent is enough without it.
  }
  return JSON.stringify(hints);
}
