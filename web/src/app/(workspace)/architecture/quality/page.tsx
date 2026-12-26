import type { Metadata } from "next";
import { Suspense } from "react";
import { QualityDashboard } from "@/components/quality-dashboard";
import "../../../quality.css";

export const metadata: Metadata = {
  title: "质量实测",
};

export default function QualityPage() {
  return <Suspense><QualityDashboard /></Suspense>;
}

