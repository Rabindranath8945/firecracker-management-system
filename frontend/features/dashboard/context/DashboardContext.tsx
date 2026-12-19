"use client";

import { createContext, useContext } from "react";

import { useDashboard as useDashboardData } from "../hooks/useDashboard";

/* -------------------------------------------------------------------------- */
/* Dashboard Context Type                                                      */
/* -------------------------------------------------------------------------- */

type DashboardContextValue = ReturnType<typeof useDashboardData>;

/* -------------------------------------------------------------------------- */
/* Context                                                                     */
/* -------------------------------------------------------------------------- */

const DashboardContext = createContext<DashboardContextValue | undefined>(
  undefined,
);

/* -------------------------------------------------------------------------- */
/* Dashboard Provider                                                          */
/* -------------------------------------------------------------------------- */

export function DashboardProvider({ children }: { children: React.ReactNode }) {
  const dashboardState = useDashboardData();

  return (
    <DashboardContext.Provider value={dashboardState}>
      {children}
    </DashboardContext.Provider>
  );
}

/* -------------------------------------------------------------------------- */
/* Consume Shared Dashboard                                                    */
/* -------------------------------------------------------------------------- */

export function useDashboard() {
  const context = useContext(DashboardContext);

  if (!context) {
    throw new Error("useDashboard must be used inside DashboardProvider.");
  }

  return context;
}
