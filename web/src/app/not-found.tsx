import type { Metadata } from "next";
import { NotFoundView } from "@/components/not-found-view";

export const metadata: Metadata = {
  title: "页面未找到",
};

export default function NotFound() {
  return <NotFoundView />;
}
