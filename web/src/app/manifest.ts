import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "TorchCode",
    short_name: "TorchCode",
    description: "PyTorch, CUDA, and ML Systems hands-on coding workspace.",
    start_url: "/",
    display: "standalone",
    background_color: "#0d0e11",
    theme_color: "#0d0e11",
    icons: [
      {
        src: "/favicon.ico",
        sizes: "48x48",
        type: "image/x-icon",
      },
    ],
  };
}
