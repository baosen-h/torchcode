"use client";

import { useCallback, useEffect, useRef } from "react";
import Editor, { loader, type EditorProps, type Monaco } from "@monaco-editor/react";
import { useAppTheme } from "@/lib/theme";

loader.config({ paths: { vs: "/editor-assets/vs" } });

function registerTorchcodeThemes(monaco: Monaco) {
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

  monaco.editor.defineTheme("torchcode-paper", {
    base: "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: "7e796e", fontStyle: "italic" },
      { token: "keyword", foreground: "b84a27", fontStyle: "bold" },
      { token: "string", foreground: "2b7546" },
      { token: "number", foreground: "9c5513" },
      { token: "type", foreground: "1d6b7c" },
    ],
    colors: {
      "editor.background": "#faf9f5",
      "editor.foreground": "#24221e",
      "editor.lineHighlightBackground": "#f1eee5",
      "editorCursor.foreground": "#c96442",
      "editorLineNumber.foreground": "#9f9a8e",
      "editorLineNumber.activeForeground": "#2b2925",
      "editor.selectionBackground": "#ebd9c8",
      "editor.inactiveSelectionBackground": "#f0e6db",
      "editorIndentGuide.background1": "#e7e3d7",
      "editorIndentGuide.activeBackground1": "#cdc7b8",
    },
  });
}

export default function WorkspaceCodeEditor({ beforeMount, ...props }: EditorProps) {
  const { theme } = useAppTheme();
  const monacoRef = useRef<Monaco | null>(null);
  const monacoTheme = theme === "light" ? "torchcode-paper" : "torchcode-graphite";

  const handleBeforeMount = useCallback(
    (monaco: Monaco) => {
      monacoRef.current = monaco;
      registerTorchcodeThemes(monaco);
      beforeMount?.(monaco);
    },
    [beforeMount],
  );

  useEffect(() => {
    if (monacoRef.current) {
      monacoRef.current.editor.setTheme(monacoTheme);
    }
  }, [monacoTheme]);

  return <Editor {...props} theme={monacoTheme} beforeMount={handleBeforeMount} />;
}
