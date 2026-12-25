"use client";

import { useCallback, useEffect, useRef } from "react";
import Editor, { loader, type EditorProps, type Monaco } from "@monaco-editor/react";
import type { editor as MonacoEditorNS } from "monaco-editor";
import { useAppTheme } from "@/lib/theme";
import { formatProbeRecordInline, type LineProbePayload } from "./test-results";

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

type WorkspaceCodeEditorProps = EditorProps & {
  lineProbes?: LineProbePayload | null;
  onProbeLineSelect?: (line: number) => void;
};

export default function WorkspaceCodeEditor({
  beforeMount,
  onMount,
  lineProbes = null,
  onProbeLineSelect,
  ...props
}: WorkspaceCodeEditorProps) {
  const { theme } = useAppTheme();
  const editorRef = useRef<MonacoEditorNS.IStandaloneCodeEditor | null>(null);
  const monacoRef = useRef<Monaco | null>(null);
  const decorationsRef = useRef<MonacoEditorNS.IEditorDecorationsCollection | null>(null);
  const selectCbRef = useRef(onProbeLineSelect);

  useEffect(() => {
    selectCbRef.current = onProbeLineSelect;
  }, [onProbeLineSelect]);

  const applyDecorations = useCallback((probes: LineProbePayload | null) => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco) return;
    const model = editor.getModel();
    if (!model) return;

    const nextDecorations: MonacoEditorNS.IModelDeltaDecoration[] = [];
    if (probes?.lines) {
      const lineCount = model.getLineCount();
      for (const rec of Object.values(probes.lines)) {
        if (!rec || rec.line < 1 || rec.line > lineCount) continue;
        const maxCol = model.getLineMaxColumn(rec.line);
        const isBad = Boolean(rec.has_nan || rec.has_inf);
        nextDecorations.push({
          range: new monaco.Range(rec.line, maxCol, rec.line, maxCol),
          options: {
            isWholeLine: isBad,
            className: isBad ? "tc-probe-line-alert" : undefined,
            after: {
              content: formatProbeRecordInline(rec),
              inlineClassName: isBad ? "tc-probe-inline is-alert" : "tc-probe-inline",
            },
          },
        });
      }
    }
    if (probes?.error_line && probes.error_line >= 1) {
      const lineCount = model.getLineCount();
      const errLine = Math.min(probes.error_line, lineCount);
      const maxCol = model.getLineMaxColumn(errLine);
      nextDecorations.push({
        range: new monaco.Range(errLine, maxCol, errLine, maxCol),
        options: {
          isWholeLine: true,
          className: "tc-probe-line-alert",
          after: {
            content: `  !! ${probes.error_msg || "Runtime error"}`,
            inlineClassName: "tc-probe-inline is-alert",
          },
        },
      });
    }

    if (!decorationsRef.current) {
      decorationsRef.current = editor.createDecorationsCollection(nextDecorations);
    } else {
      decorationsRef.current.set(nextDecorations);
    }
  }, []);

  useEffect(() => {
    applyDecorations(lineProbes);
  }, [lineProbes, applyDecorations]);

  const handleBeforeMount = useCallback(
    (monaco: Monaco) => {
      registerTorchcodeThemes(monaco);
      beforeMount?.(monaco);
    },
    [beforeMount],
  );

  const handleMount = useCallback(
    (editor: MonacoEditorNS.IStandaloneCodeEditor, monaco: Monaco) => {
      editorRef.current = editor;
      monacoRef.current = monaco;
      editor.onMouseDown((event) => {
        const ln = event.target.position?.lineNumber;
        if (ln && selectCbRef.current) {
          selectCbRef.current(ln);
        }
      });
      applyDecorations(lineProbes);
      onMount?.(editor, monaco);
    },
    [applyDecorations, lineProbes, onMount],
  );

  return (
    <Editor
      {...props}
      theme={theme === "light" ? "torchcode-ice" : "torchcode-haulix"}
      beforeMount={handleBeforeMount}
      onMount={handleMount}
    />
  );
}
