import React from "react";
import ReactDOM from "react-dom/client";
import "./editor/monacoSetup";
import App from "./App";
import "./index.css";
import { installUnhandledErrorReporting } from "./utils/unhandledErrors";

installUnhandledErrorReporting();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
