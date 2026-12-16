"use client";

import { useCallback } from "react";
import Editor, { loader, type EditorProps, type Monaco } from "@monaco-editor/react";
import { useAppTheme } from "@/lib/theme";

loader.config({ paths: { vs: "/editor-assets/vs" } });

function registerTorchcodeThemes(monaco: Monaco) {
  monaco.editor.defineTheme("torchcode-haulix", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "757882", fontStyle: "italic" },
      { token: "keyword", foreground: "e88d67" },
      { token: "string", foreground: "87d1a4" },
      { token: "number", foreground: "f0b974" },
      { token: "type", foreground: "7cb8e8" },
    ],
    colors: {
      "editor.background": "#121316",
      "editor.foreground": "#e8e9ed",
      "editor.lineHighlightBackground": "#1a1c21",
      "editorCursor.foreground": "#e4875e",
      "editorLineNumber.foreground": "#5d606a",
      "editorLineNumber.activeForeground": "#d6d8e0",
      "editor.selectionBackground": "#313646",
      "editor.inactiveSelectionBackground": "#242731",
      "editorIndentGuide.background1": "#23252c",
      "editorIndentGuide.activeBackground1": "#3b3f4c",
    },
  });

  monaco.editor.defineTheme("torchcode-ice", {
    base: "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: "7887a0", fontStyle: "italic" },
      { token: "keyword", foreground: "1d46a8", fontStyle: "bold" },
      { token: "string", foreground: "0e7c5b" },
      { token: "number", foreground: "b45309" },
      { token: "type", foreground: "0f5e8a" },
    ],
    colors: {
      "editor.background": "#f6faff",
      "editor.foreground": "#111c33",
      "editor.lineHighlightBackground": "#eaf2fd",
      "editorCursor.foreground": "#1d46a8",
      "editorLineNumber.foreground": "#8d9db8",
      "editorLineNumber.activeForeground": "#1d46a8",
      "editor.selectionBackground": "#cde0fc",
      "editor.inactiveSelectionBackground": "#dfecfd",
      "editorIndentGuide.background1": "#e1ebf8",
      "editorIndentGuide.activeBackground1": "#bdd3f0",
    },
  });
}

export default function WorkspaceCodeEditor({ beforeMount, ...props }: EditorProps) {
  const { theme } = useAppTheme();
  const handleBeforeMount = useCallback(
    (monaco: Monaco) => {
      registerTorchcodeThemes(monaco);
      beforeMount?.(monaco);
    },
    [beforeMount],
  );

  return (
    <Editor
      {...props}
      theme={theme === "light" ? "torchcode-ice" : "torchcode-haulix"}
      beforeMount={handleBeforeMount}
    />
  );
}
