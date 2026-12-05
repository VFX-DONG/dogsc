import React from "react";
import ReactDOM from "react-dom/client";
import Startup from "./Startup";
import "./styles";
import { installTooltips } from "./ui/tooltips";
import { installFocusRelease } from "./ui/focusRelease";
installTooltips();
installFocusRelease();
ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <Startup />
  </React.StrictMode>,
);
