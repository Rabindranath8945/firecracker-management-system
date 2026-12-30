"use client";
import type {ReactNode} from "react";
import type {DashboardSummary} from "@/features/dashboard/types/dashboard.type";
import Header from "./Header";
import BottomNavigation from "./BottomNavigation";
export default function OfflineShell({dashboard,children}:{dashboard:DashboardSummary;children:ReactNode}){
 return <div className="min-h-screen bg-slate-50 dark:bg-background">
  <Header dashboard={dashboard} offline/>
  <div className="mx-auto min-h-screen w-full max-w-md pt-[84px] pb-[116px]">{children}</div>
  <BottomNavigation/>
 </div>;
}
