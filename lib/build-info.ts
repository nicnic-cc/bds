/**
 * Build metadata, baked in at build time by next.config.ts. Safe to import from
 * client components — the value is inlined as a plain string, no runtime git
 * access.
 */

/** owner/repo slug for this project's GitHub. */
export const GITHUB_REPO = "nicnic-cc/bds";

/** 7-char short commit hash the build was produced from. */
export const BUILD_SHA = process.env.NEXT_PUBLIC_BUILD_SHA || "";

/** Link to a commit on GitHub. */
export function commitUrl(sha: string): string {
  return `https://github.com/${GITHUB_REPO}/commit/${sha}`;
}
