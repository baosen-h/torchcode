import type { Metadata } from "next";
import "@/app/library.css";
import { CategoryManager } from "@/components/category-manager";

export const metadata: Metadata = {
  title: "分类管理",
};

export default function CategoriesPage() {
  return <CategoryManager />;
}
