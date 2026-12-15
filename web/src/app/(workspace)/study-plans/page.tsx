import { StudyPlans } from "@/components/study-plans";
import type { Library } from "@/lib/api";
import { serverApi } from "@/lib/auth-server";
import "../../study-plans.css";

export default async function StudyPlansPage() {
  const initialLibrary = await serverApi<Library>("/library?view=compact");
  return <StudyPlans initialLibrary={initialLibrary} />;
}
