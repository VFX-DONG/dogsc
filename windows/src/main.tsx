import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import "./styles.css";
import "./layout/app-shell.css";
import "./theme-dark.css";
import { installTooltips } from "./ui/tooltips";
import { installFocusRelease } from "./ui/focusRelease";
installTooltips();
installFocusRelease();
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
