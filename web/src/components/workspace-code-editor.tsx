"use client";

import { useCallback } from "react";
import Editor, { loader, type EditorProps, type Monaco } from "@monaco-editor/react";

loader.config({ paths: { vs: "/editor-assets/vs" } });

function registerTorchcodeDarkTheme(monaco: Monaco) {
  monaco.editor.defineTheme("torchcode-graphite", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "7d796f", fontStyle: "italic" },
      { token: "keyword", foreground: "e0825e" },
      { token: "string", foreground: "9ac098" },
      { token: "number", foreground: "dfb27a" },
      { token: "type", foreground: "7fb8c6" },
    ],
    colors: {
      "editor.background": "#161615",
      "editor.foreground": "#e5e2db",
      "editor.lineHighlightBackground": "#21201d",
      "editorCursor.foreground": "#d97757",
      "editorLineNumber.foreground": "#6c6860",
      "editorLineNumber.activeForeground": "#d8d3c9",
      "editor.selectionBackground": "#3f332b",
      "editor.inactiveSelectionBackground": "#2e2824",
      "editorIndentGuide.background1": "#2a2925",
      "editorIndentGuide.activeBackground1": "#45423a",
    },
  });
}

export default function WorkspaceCodeEditor({ beforeMount, ...props }: EditorProps) {
  const handleBeforeMount = useCallback(
    (monaco: Monaco) => {
      registerTorchcodeDarkTheme(monaco);
      beforeMount?.(monaco);
    },
    [beforeMount],
  );

  return <Editor {...props} theme="torchcode-graphite" beforeMount={handleBeforeMount} />;
}
