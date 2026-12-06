import { Suspense } from "react";
import { QualityDashboard } from "@/components/quality-dashboard";
import "../../../quality.css";

export default function QualityPage() {
  return <Suspense><QualityDashboard /></Suspense>;
}

