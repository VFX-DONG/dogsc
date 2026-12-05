import React from "react";
import ReactDOM from "react-dom/client";
import Startup from "./Startup";
import "./styles.css";
import "./clipLinks.css";
import "./layout/app-shell.css";
import "./material-library.css";
import "./project-hub.css";
import "./settings/settings.css";
import "./recorder.css";
import "./canvas-ratio.css";
import "./clip-context-menu.css";
import "./TimelineAssist.css";
import "./wallpaper-library.css";
import "./onboarding/first-use-guide.css";
import "./startup-screen.css";
import "./capture-frame.css";
import "./monitor.css";
import "./theme-dark.css";
import "./ui/graphite.css";
import "./ui/window-refresh.css";
import { installTooltips } from "./ui/tooltips";
import { installFocusRelease } from "./ui/focusRelease";
installTooltips();
installFocusRelease();
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Startup />
  </React.StrictMode>,
);
