import { Suspense } from "react";
import { ProblemUniverse } from "@/components/problem-universe";
import "../../universe.css";

export default function UniversePage() {
  return <Suspense><ProblemUniverse /></Suspense>;
}

