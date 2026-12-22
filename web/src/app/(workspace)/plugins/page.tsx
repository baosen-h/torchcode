import { PluginsHub, type PluginsPayload } from "@/components/plugins-hub";
import { serverApi } from "@/lib/auth-server";

export const dynamic = "force-dynamic";

export default async function PluginsPage() {
  const initialPlugins = await serverApi<PluginsPayload>("/plugins");
  return <PluginsHub initialPlugins={initialPlugins} />;
}
