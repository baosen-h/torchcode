import { StudyPlans } from "@/components/study-plans";
import "../../../study-plans.css";

export default async function StudyPlanPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <StudyPlans id={id} />;
}
