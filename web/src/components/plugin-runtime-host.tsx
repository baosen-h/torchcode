"use client";

import { useEffect } from "react";
import {
  applyInstalledPluginsToDom,
  loadInstalledPlugins,
  subscribeInstalledPlugins,
} from "@/lib/plugin-registry";

export function PluginRuntimeHost() {
  useEffect(() => {
    const sync = () => applyInstalledPluginsToDom(loadInstalledPlugins());
    sync();
    return subscribeInstalledPlugins(sync);
  }, []);
  return null;
}
