import { DailyBrief } from "@/components/daily-brief";
import { notFound } from "next/navigation";
import "../../../daily.css";

export default async function DailyPage({ params }: { params: Promise<{ edition?: string[] }> }) {
  const { edition = [] } = await params;
  const [date, article] = edition;
  if (edition.length > 2 || (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) || (article && !/^[a-z0-9-]{1,50}$/.test(article))) notFound();
  return <DailyBrief key={edition.join("/")} requestedDate={date} articleId={article} />;
}

