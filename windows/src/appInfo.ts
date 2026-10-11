import packageInfo from "../package.json";

/** Product facts shown in About, the status bar and update checks. */
export const APP_NAME = "DogSC";
export const APP_EDITION = "Windows";
export const APP_VERSION: string = packageInfo.version;
/** The Windows port is published from this fork; the macOS original lives upstream. */
export const REPOSITORY_URL = "https://github.com/VFX-DONG/dogsc";
export const ISSUES_URL = `${REPOSITORY_URL}/issues`;
export const RELEASES_URL = `${REPOSITORY_URL}/releases`;
export const RELEASES_API_URL = "https://api.github.com/repos/VFX-DONG/dogsc/releases?per_page=20";
export const UPSTREAM_URL = "https://github.com/laogou717/dogsc";
