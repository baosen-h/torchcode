import type { Metadata } from "next";
import { WishReviewView } from "@/components/wish-review-view";

export const metadata: Metadata = {
  title: "Wish Pool Review",
  robots: { index: false, follow: false },
};

export default function WishReviewPage() {
  return <WishReviewView />;
}
