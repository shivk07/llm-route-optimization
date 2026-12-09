import { Navigate, createBrowserRouter, useLocation, type RouteObject } from "react-router";
import App from "./App";
import { Planner, PlanStepOutlet } from "./components/Planner";
import { planSteps } from "./components/plan/planFlow";

function Home() {
  const { hash } = useLocation();
  const legacyPath = hash.slice(1);
  return (
    <Navigate
      replace
      to={
        /^(plans|documents|trips|profiles|settings)(\/[A-Za-z0-9-]+){0,2}$/.test(legacyPath)
          ? `/${legacyPath}`
          : "/plans"
      }
    />
  );
}

export const routes: RouteObject[] = [
  {
    Component: App,
    children: [
      { index: true, Component: Home },
      {
        path: "plans",
        id: "screen-plans",
        children: [
          { index: true },
          {
            path: ":planId",
            Component: Planner,
            children: [
              { index: true },
              ...planSteps.map((step) => ({
                path: step,
                id: `step-${step}`,
                Component: PlanStepOutlet,
              })),
            ],
          },
        ],
      },
      { path: "documents/:itemId?", id: "screen-documents" },
      { path: "trips/:itemId?", id: "screen-trips" },
      { path: "profiles", id: "screen-profiles" },
      { path: "settings", id: "screen-settings" },
      { path: "*", id: "not-found" },
    ],
  },
];

export const router = createBrowserRouter(routes, {
  basename: new URL(import.meta.env.BASE_URL, window.location.origin).pathname,
});
