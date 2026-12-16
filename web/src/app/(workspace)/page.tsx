import { HomeCockpit } from "@/components/home-cockpit";
import type { Library } from "@/lib/api";
import { serverApi } from "@/lib/auth-server";

export default async function Home() {
  const initialLibrary = await serverApi<Library>("/library?view=compact");
  return <HomeCockpit initialLibrary={initialLibrary} />;
}
