import type { Metadata } from "next";
import "@/app/lounge.css";
import { PublicLoungeRoom } from "@/components/public-lounge-room";

export const metadata: Metadata = {
  title: "Torch Café 聊天室",
};

export default function LoungePage() {
  return <PublicLoungeRoom />;
}
