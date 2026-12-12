/*
 * Global stylesheet entry point — explicit cascade order:
 *   1. Design tokens & fonts
 *   2. Core editor layout & component styles
 *   3. Editor overlays & canvas controls
 *   4. Theme & Graphite chrome refinement layers
 *
 * Uses ES module imports (not CSS @import) so Vite deduplicates component-level
 * CSS imports and preserves exact cascade order without duplicating chunks.
 */

import "./tokens.css";
import "./fonts.css";

import "../styles.css";
import "../clipLinks.css";
import "../layout/app-shell.css";
import "../material-library.css";
import "../project-hub.css";
import "../settings/settings.css";
import "../recorder.css";
import "../canvas-ratio.css";
import "../clip-context-menu.css";
import "../TimelineAssist.css";
import "../wallpaper-library.css";
import "../onboarding/first-use-guide.css";
import "../startup-screen.css";
import "../capture-frame.css";
import "../monitor.css";

import "./canvas-overlays.css";
import "../ui/inspector/inspector.css";
import "../theme-dark.css";
import "../ui/graphite.css";
import "../ui/window-refresh.css";
