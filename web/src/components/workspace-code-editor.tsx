"use client";

import Editor, { loader } from "@monaco-editor/react";

loader.config({ paths: { vs: "/editor-assets/vs" } });

export default Editor;
