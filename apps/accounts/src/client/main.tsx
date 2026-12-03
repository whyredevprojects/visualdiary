import "./wa-setup";
import "./styles/fonts.css";
import "@awesome.me/webawesome/dist/styles/webawesome.css";
import "./styles/theme.css";
import "./styles/app.css";
import "./wa-components";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router/dom";
import { router } from "./router";

const root = document.getElementById("root");
if (!root) throw new Error("Missing #root element");

createRoot(root).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
