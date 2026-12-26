import type { Metadata } from "next";
import { WishlistBoard, type WishlistSnapshot } from "@/components/wishlist-board";
import { serverApi } from "@/lib/auth-server";
import "@/app/wishlist.css";

export const metadata: Metadata = {
  title: "许愿池",
};

export const dynamic = "force-dynamic";

export default async function WishlistPage() {
  const snapshot = await serverApi<WishlistSnapshot>("/wishes");
  return <WishlistBoard initialSnapshot={snapshot} />;
}
