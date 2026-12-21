import { formatVersionWithPrefix } from "@/desktop/updates/desktop-updates";
import { resolveAppVersion } from "./app-version";

// The fork label is for the installed client, never the daemon or update comparisons.
export function installedVersionLabel() {
  return formatVersionWithPrefix(resolveAppVersion()) + " · kor 0.4";
}
