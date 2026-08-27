import React from "react";
import ReactDOM from "react-dom/client";
import { RouterProvider } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { router } from "./router";
import { UseCaseProvider } from "./state/UseCaseContext";
import "./styles.css";

const qc = new QueryClient();

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={qc}>
      <UseCaseProvider>
        <RouterProvider router={router} />
      </UseCaseProvider>
    </QueryClientProvider>
  </React.StrictMode>
);