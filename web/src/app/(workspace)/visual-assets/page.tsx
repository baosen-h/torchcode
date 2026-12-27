import type { Metadata } from "next";
import "@/app/visual-assets.css";
import { VisualAssetsStudio, type VisualManifest } from "@/components/visual-assets-studio";
import { serverApi } from "@/lib/auth-server";

export const metadata: Metadata = {
  title: "视觉资产",
};

export default async function VisualAssetsPage() {
  const initialManifest = await serverApi<VisualManifest>("/visual-assets");
  return <VisualAssetsStudio initialManifest={initialManifest} />;
}
