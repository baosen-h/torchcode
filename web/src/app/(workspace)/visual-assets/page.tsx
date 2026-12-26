import type { Metadata } from "next";
import "@/app/visual-assets.css";
import { VisualAssetsStudio } from "@/components/visual-assets-studio";

export const metadata: Metadata = {
  title: "视觉资产",
};

export default function VisualAssetsPage() {
  return <VisualAssetsStudio />;
}
