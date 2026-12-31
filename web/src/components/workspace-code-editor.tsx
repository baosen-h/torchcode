"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Editor, { loader, type EditorProps, type Monaco, type OnMount } from "@monaco-editor/react";
import { Bot } from "lucide-react";
import { useLanguage } from "@/lib/i18n";
import { useAppTheme } from "@/lib/theme";

loader.config({ paths: { vs: "/editor-assets/vs" } });

export type EditorCodeSelection = {
  text: string;
  startLine: number;
  endLine: number;
  isRange: boolean;
};

type WorkspaceCodeEditorProps = EditorProps & {
  onSelectionChange?: (selection: EditorCodeSelection | null) => void;
  onAskCodeSelection?: (selection: EditorCodeSelection) => void;
  askActionLabel?: string;
};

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
      "editor.background": "#fbfcfe",
      "editor.foreground": "#0f172a",
      "editor.lineHighlightBackground": "#eef4fb",
      "editorCursor.foreground": "#b53d12",
      "editorLineNumber.foreground": "#7c8ea8",
      "editorLineNumber.activeForeground": "#0f172a",
      "editor.selectionBackground": "#cfe1fb",
      "editor.inactiveSelectionBackground": "#e2edfc",
      "editorIndentGuide.background1": "#e2e8f0",
      "editorIndentGuide.activeBackground1": "#94a3b8",
    },
  });
}

export default function WorkspaceCodeEditor({
  beforeMount,
  onMount,
  onSelectionChange,
  onAskCodeSelection,
  askActionLabel = "问 Web AI：只问这行 / 选中代码",
  ...props
}: WorkspaceCodeEditorProps) {
  const { t } = useLanguage();
  const { theme } = useAppTheme();
  const [floating, setFloating] = useState<{
    top: number;
    left: number;
    selection: EditorCodeSelection;
  } | null>(null);

  const onSelectionRef = useRef(onSelectionChange);
  const onAskRef = useRef(onAskCodeSelection);
  const currentSelRef = useRef<EditorCodeSelection | null>(null);
  const disposablesRef = useRef<{ dispose: () => void }[]>([]);

  useEffect(() => {
    onSelectionRef.current = onSelectionChange;
    onAskRef.current = onAskCodeSelection;
  }, [onSelectionChange, onAskCodeSelection]);

  useEffect(() => {
    return () => {
      for (const d of disposablesRef.current) d.dispose();
      disposablesRef.current = [];
    };
  }, []);

  const handleBeforeMount = useCallback(
    (monaco: Monaco) => {
      registerTorchcodeThemes(monaco);
      beforeMount?.(monaco);
    },
    [beforeMount],
  );

  const handleMount: OnMount = useCallback(
    (editor, monaco) => {
      for (const d of disposablesRef.current) d.dispose();
      disposablesRef.current = [];

      const readSelection = (): EditorCodeSelection | null => {
        const model = editor.getModel();
        const sel = editor.getSelection();
        if (!model || !sel) return null;

        if (!sel.isEmpty()) {
          const raw = model.getValueInRange(sel);
          const trimmed = raw.trim();
          if (!trimmed) return null;
          let endLine = sel.endLineNumber;
          if (sel.endColumn === 1 && endLine > sel.startLineNumber) {
            endLine -= 1;
          }
          return {
            text: trimmed,
            startLine: sel.startLineNumber,
            endLine,
            isRange: true,
          };
        }

        const lineNumber = sel.positionLineNumber;
        const lineText = model.getLineContent(lineNumber).trim();
        if (!lineText) return null;
        return {
          text: lineText,
          startLine: lineNumber,
          endLine: lineNumber,
          isRange: false,
        };
      };

      const syncSelection = () => {
        const next = readSelection();
        currentSelRef.current = next;
        onSelectionRef.current?.(next);

        if (next && next.isRange && onAskRef.current) {
          const sel = editor.getSelection();
          const pos = sel ? editor.getScrolledVisiblePosition({ lineNumber: sel.startLineNumber, column: sel.startColumn }) : null;
          const layout = editor.getLayoutInfo();
          if (pos) {
            const top = Math.max(8, pos.top - 36);
            const left = Math.min(Math.max(56, pos.left), Math.max(56, layout.width - 170));
            setFloating({ top, left, selection: next });
            return;
          }
        }
        setFloating(null);
      };

      disposablesRef.current.push(
        editor.onDidChangeCursorSelection(syncSelection),
        editor.onDidScrollChange(({ scrollLeftChanged, scrollTopChanged }) => {
          if (scrollLeftChanged || scrollTopChanged) setFloating(null);
        }),
        editor.onDidBlurEditorText(() => {
          window.setTimeout(() => setFloating(null), 160);
        }),
      );

      if (onAskRef.current) {
        disposablesRef.current.push(
          editor.addAction({
            id: "torchcode.ask-code-line",
            label: askActionLabel,
            keybindings: [monaco.KeyMod.Alt | monaco.KeyMod.Shift | monaco.KeyCode.KeyA],
            contextMenuGroupId: "navigation",
            contextMenuOrder: 1.5,
            run: () => {
              const current = readSelection() ?? currentSelRef.current;
              if (current) onAskRef.current?.(current);
            },
          }),
        );
      }

      syncSelection();
      onMount?.(editor, monaco);
    },
    [askActionLabel, onMount],
  );

  return (
    <div className="workspace-code-editor-host">
      <Editor
        {...props}
        theme={theme === "light" ? "torchcode-ice" : "torchcode-haulix"}
        beforeMount={handleBeforeMount}
        onMount={handleMount}
      />
      {floating && onAskCodeSelection && (
        <button
          type="button"
          className="editor-ask-floating"
          style={{ top: floating.top, left: floating.left }}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            onAskCodeSelection(floating.selection);
            setFloating(null);
          }}
        >
          <Bot size={13} aria-hidden="true" />
          <span>
            {floating.selection.startLine === floating.selection.endLine
              ? t("只问 L{0}", floating.selection.startLine)
              : t("只问 L{0}", `${floating.selection.startLine}–${floating.selection.endLine}`)}
          </span>
        </button>
      )}
    </div>
  );
}
