import type { Metadata } from "next";
import { CategoryManager } from "@/components/category-manager";

export const metadata: Metadata = {
  title: "分类管理",
};

export default function CategoriesPage() {
  return <CategoryManager />;
}
