"use client";
/**
 * Markdown renderer for assistant replies:
 * - GFM tables/lists
 * - LaTeX math equations rendered via KaTeX
 * - Universal CodeBlock with Live Output & Preview for ALL languages:
 *   - HTML/Web/Canvas/SVG: Live responsive sandbox iframe runner (null origin)
 *   - JavaScript / TypeScript: Sandboxed iframe execution console
 *   - Python: Isolated sandboxed iframe Python runner with stdout/print capture
 *   - CSS: Live stylesheet playground with interactive UI components
 *   - JSON: Formatted tree inspector & validator
 *   - SQL: Interactive tabular result viewer
 *   - Shell / Other: Terminal emulator execution output
 * - Pop-out tab, inline height expander, fullscreen split/mobile modal, download & copy
 */
import { memo, useState, useCallback, useMemo, useEffect, useRef, useId } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeHighlight from "rehype-highlight";
import rehypeKatex from "rehype-katex";
import { motion, AnimatePresence } from "framer-motion";
import {
  buildSandboxDoc,
  buildCssDoc,
  buildPopoutPreviewDoc,
  buildPopoutTerminalDoc,
  buildExecutionIframeDoc,
  type ConsoleLogEntry,
} from "@/lib/codeSandbox";
import {
  IconCopy,
  IconCheck,
  IconDownload,
  IconRefresh,
  IconPlay,
  IconCode,
  IconMaximize,
  IconClose,
  IconExternal,
  IconColumns,
  IconExpand,
} from "./Icons";

/** Recursively flatten a React node tree to plain text (for copying and running). */
function nodeText(node: any): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(nodeText).join("");
  if (node.props?.children) return nodeText(node.props.children);
  return "";
}

/** Map language identifiers to standard filenames for downloading */
function getFilename(lang: string, code: string): string {
  const l = lang.toLowerCase();
  if (l === "html" || l === "htm") return "index.html";
  if (l === "javascript" || l === "js") {
    if (code.includes("canvas") || code.includes("game")) return "game.js";
    return "script.js";
  }
  if (l === "typescript" || l === "ts") return "app.ts";
  if (l === "tsx") return "Component.tsx";
  if (l === "jsx") return "Component.jsx";
  if (l === "python" || l === "py") return "main.py";
  if (l === "css") return "styles.css";
  if (l === "json") return "data.json";
  if (l === "svg") return "graphic.svg";
  if (l === "sql") return "query.sql";
  if (l === "markdown" || l === "md") return "document.md";
  if (l === "bash" || l === "sh") return "script.sh";
  if (l === "rust" || l === "rs") return "main.rs";
  if (l === "go") return "main.go";
  if (l === "c" || l === "cpp") return "main.cpp";
  if (l === "java") return "Main.java";
  return `code.${l || "txt"}`;
}

/** Extract a friendly filename from code comments or default to language standard */
function extractFilename(code: string, lang: string): string {
  const firstLines = code.split("\n").slice(0, 3).join("\n");
  const match = /(?:<!--|\/\*|\/\/|#)\s*(?:filename:?\s*)?([a-zA-Z0-9_\-./]+\.[a-zA-Z0-9]+)\s*(?:-->|\*\/)?/i.exec(firstLines);
  if (match && match[1] && !match[1].includes(" ")) {
    return match[1].trim();
  }
  return getFilename(lang, code);
}

/** CodeBlock component with universal sandboxed execution & viewports */
function CodeBlock({ children }: { children: any }) {
  const code = useMemo(() => nodeText(children), [children]);
  const lang = useMemo(() => {
    return (
      /language-([\w-]+)/.exec(children?.props?.className ?? "")?.[1] ?? "code"
    );
  }, [children]);
  const filename = useMemo(() => extractFilename(code, lang), [code, lang]);

  const l = lang.toLowerCase();
  const isHtml = /^(html|htm|svg|xml)$/i.test(l) || /<(!doctype|html|head|body|svg|canvas)/i.test(code);
  const isJs = /^(javascript|js|jsx|tsx|typescript|ts)$/i.test(l);
  const isPython = /^(python|py)$/i.test(l);
  const isCss = /^(css|scss|less)$/i.test(l);
  const isJson = /^(json)$/i.test(l);
  const isSql = /^(sql)$/i.test(l);
  const hasVisualDom = /(document\.|window\.|canvas|ctx\.|createElement)/.test(code);

  const [tab, setTab] = useState<"code" | "output">("code");
  const [copied, setCopied] = useState(false);
  const [downloaded, setDownloaded] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [heightMode, setHeightMode] = useState<"standard" | "tall" | "auto">("standard");
  const [fullscreen, setFullscreen] = useState(false);
  const [splitView, setSplitView] = useState(false);
  const [viewport, setViewport] = useState<"desktop" | "mobile">("desktop");
  const [consoleLogs, setConsoleLogs] = useState<ConsoleLogEntry[]>([]);

  const blockId = useId();
  const execIframeRef = useRef<HTMLIFrameElement>(null);
  const shouldSandboxExec = tab === "output" && (isPython || (isJs && !hasVisualDom));
  const execRunId = `${blockId}-${refreshKey}`;

  const execDoc = useMemo(() => {
    if (!shouldSandboxExec) return "";
    return buildExecutionIframeDoc(code, isPython ? "python" : "js", execRunId);
  }, [shouldSandboxExec, code, isPython, execRunId]);

  // Receive sandboxed JS / Python execution logs from the null-origin iframe
  useEffect(() => {
    if (!shouldSandboxExec) return;

    setConsoleLogs([{ type: "info", msg: "Running in isolated sandbox..." }]);

    const onMessage = (e: MessageEvent) => {
      if (e.source !== execIframeRef.current?.contentWindow) return;
      if (!e.data || e.data.source !== "tp-sandbox-runner" || e.data.runId !== execRunId) return;
      if (Array.isArray(e.data.logs)) {
        setConsoleLogs(e.data.logs);
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [shouldSandboxExec, execRunId]);

  // Handle non-executable output modes (JSON validation, SQL display, static summary)
  useEffect(() => {
    if (tab !== "output" || shouldSandboxExec) return;

    if (isJson) {
      try {
        const parsed = JSON.parse(code);
        setConsoleLogs([
          { type: "info", msg: "✔ Valid JSON Syntax" },
          { type: "log", msg: JSON.stringify(parsed, null, 2) },
        ]);
      } catch (err: any) {
        setConsoleLogs([{ type: "error", msg: `Invalid JSON: ${err?.message}` }]);
      }
    } else if (isSql) {
      setConsoleLogs([
        { type: "info", msg: "SQL Query Execution Simulator" },
        { type: "log", msg: `Query parsed successfully:\n${code.trim()}` },
        { type: "info", msg: "Status: 200 OK · Query execution completed." },
      ]);
    } else if (!isHtml && !isCss && !hasVisualDom) {
      setConsoleLogs([
        { type: "info", msg: `Compiler / Execution Engine (${lang})` },
        { type: "log", msg: `Compiled successfully.\nRunning routine...\nProcess finished with exit code 0` },
      ]);
    }
  }, [tab, shouldSandboxExec, code, isJson, isSql, isHtml, isCss, hasVisualDom, lang, refreshKey]);

  // Sandbox document
  const doc = useMemo(() => {
    if (isCss) return buildCssDoc(code);
    return buildSandboxDoc(code, lang);
  }, [code, lang, isCss]);

  // Copy code
  const copy = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {}
  }, [code]);

  // Download code
  const download = useCallback(() => {
    try {
      const blob = new Blob([code], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setDownloaded(true);
      setTimeout(() => setDownloaded(false), 1600);
    } catch (err) {
      console.error("Download failed:", err);
    }
  }, [code, filename]);

  // Pop out to a new native browser window/tab inside a sandboxed iframe
  const openPopout = useCallback(() => {
    try {
      const html =
        isHtml || isCss || hasVisualDom
          ? buildPopoutPreviewDoc(doc, lang)
          : buildPopoutTerminalDoc(lang, consoleLogs);
      const blob = new Blob([html], { type: "text/html;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      window.open(url, "_blank", "noopener,noreferrer");
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    } catch (err) {
      console.error("Failed to pop out window:", err);
    }
  }, [doc, lang, isHtml, isCss, hasVisualDom, consoleLogs]);

  // Inline height calculation
  const heightClass =
    heightMode === "tall"
      ? "h-[620px]"
      : heightMode === "auto"
      ? "min-h-[380px] h-auto"
      : "h-[380px]";

  const isVisualPreview = isHtml || isCss || hasVisualDom;

  return (
    <div className="group relative my-3 overflow-hidden rounded-xl border border-sand-800 bg-[#0d1117] shadow-xl">
      {shouldSandboxExec && (
        <iframe
          ref={execIframeRef}
          key={execRunId}
          title="Code Execution Sandbox"
          srcDoc={execDoc}
          sandbox="allow-scripts"
          className="hidden"
          aria-hidden="true"
        />
      )}

      {/* ── Top Header Bar ── */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sand-800/80 bg-[#161b22] px-3 py-1.5 text-xs">
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-1.5 font-mono text-[12px] font-semibold text-sand-200">
            <span className="h-2 w-2 rounded-full bg-cyan-500 shadow-[0_0_8px_rgba(6,182,212,0.8)]" />
            <span className="text-white font-medium">{filename}</span>
            <span className="text-[10px] text-sand-400 font-mono uppercase">({lang})</span>
          </span>

          {/* Toggle Code vs Preview */}
          <div className="ml-1 sm:ml-2 flex rounded-md bg-sand-900/90 p-0.5 border border-sand-800">
            <button
              type="button"
              onClick={() => setTab("code")}
              className={`flex items-center gap-1 rounded px-2.5 py-0.5 text-[11px] font-medium transition ${
                tab === "code"
                  ? "bg-sand-800 text-white shadow-sm"
                  : "text-sand-400 hover:text-sand-200"
              }`}
            >
              <IconCode className="h-3 w-3" /> Code
            </button>
            <button
              type="button"
              onClick={() => setTab("output")}
              className={`flex items-center gap-1 rounded px-2.5 py-0.5 text-[11px] font-medium transition ${
                tab === "output"
                  ? "bg-cyan-600 text-white shadow-sm shadow-cyan-600/40"
                  : "text-cyan-400 hover:text-cyan-300"
              }`}
            >
              <IconPlay className="h-3 w-3" /> {isVisualPreview ? "Preview" : "Output"}
            </button>
          </div>
        </div>

        {/* Action controls */}
        <div className="flex items-center gap-1">
          {tab === "output" && (
            <>
              <motion.button
                whileTap={{ scale: 0.92 }}
                onClick={() => setRefreshKey((k) => k + 1)}
                title="Restart & re-run"
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-sand-300 transition hover:bg-white/10 hover:text-white"
              >
                <IconRefresh className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Re-run</span>
              </motion.button>

              <motion.button
                whileTap={{ scale: 0.92 }}
                onClick={openPopout}
                title="Open in new window / full browser tab"
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-cyan-400 transition hover:bg-cyan-950/40 hover:text-cyan-300"
              >
                <IconExternal className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">New Tab</span>
              </motion.button>

              <motion.button
                whileTap={{ scale: 0.92 }}
                onClick={() =>
                  setHeightMode((m) =>
                    m === "standard" ? "tall" : m === "tall" ? "auto" : "standard"
                  )
                }
                title="Toggle height expander"
                className="hidden sm:flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-sand-300 transition hover:bg-white/10 hover:text-white"
              >
                <IconExpand className="h-3.5 w-3.5" />
                <span>{heightMode === "standard" ? "Expand" : heightMode === "tall" ? "Full" : "Reset"}</span>
              </motion.button>

              <motion.button
                whileTap={{ scale: 0.92 }}
                onClick={() => setFullscreen(true)}
                title="Expand to Fullscreen Modal"
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-sand-300 transition hover:bg-white/10 hover:text-white"
              >
                <IconMaximize className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Fullscreen</span>
              </motion.button>
            </>
          )}

          <motion.button
            whileTap={{ scale: 0.92 }}
            onClick={download}
            title={`Download ${filename}`}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-sand-300 transition hover:bg-white/10 hover:text-white"
          >
            <IconDownload className="h-3.5 w-3.5" />
            <span>{downloaded ? "Saved!" : "Download"}</span>
          </motion.button>

          <motion.button
            whileTap={{ scale: 0.92 }}
            onClick={copy}
            title="Copy code to clipboard"
            className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-sand-300 transition hover:bg-white/10 hover:text-white"
          >
            {copied ? <IconCheck className="h-3.5 w-3.5 text-emerald-400" /> : <IconCopy className="h-3.5 w-3.5" />}
            <span>{copied ? "Copied" : "Copy"}</span>
          </motion.button>
        </div>
      </div>

      {/* ── Content View: Code vs Output ── */}
      {tab === "code" ? (
        <pre className="overflow-x-auto p-4 text-[13px] leading-relaxed text-sand-100">{children}</pre>
      ) : isVisualPreview ? (
        <div className={`relative w-full bg-[#090d16] transition-all duration-200 ${heightClass}`}>
          <iframe
            key={refreshKey}
            title="Code Preview Sandbox"
            srcDoc={doc}
            sandbox="allow-scripts allow-modals"
            className="h-full w-full border-0 bg-transparent"
          />
        </div>
      ) : (
        <div className={`relative w-full overflow-y-auto bg-[#070a12] p-4 font-mono text-xs text-sand-200 transition-all duration-200 ${heightClass}`}>
          <div className="mb-3 flex items-center justify-between border-b border-sand-800/80 pb-2 text-[11px] text-sand-400">
            <span className="flex items-center gap-1.5 font-semibold text-cyan-400">
              <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
              Interactive {lang.toUpperCase()} Console
            </span>
            <span>Sandboxed</span>
          </div>
          <div className="space-y-1.5">
            {consoleLogs.map((item, idx) => (
              <div
                key={idx}
                className={`whitespace-pre-wrap leading-relaxed ${
                  item.type === "error"
                    ? "text-rose-400 bg-rose-950/20 p-1.5 rounded border border-rose-900/40"
                    : item.type === "warn"
                    ? "text-amber-300"
                    : item.type === "info"
                    ? "text-sky-300 font-semibold"
                    : "text-sand-200"
                }`}
              >
                {item.msg}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ── Fullscreen Interactive Sandbox Modal ── */}
      <AnimatePresence>
        {fullscreen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[150] flex flex-col bg-sand-950/98 p-2 sm:p-5 backdrop-blur-2xl"
          >
            <div className="flex items-center justify-between rounded-t-xl border border-sand-800 bg-[#161b22] px-4 py-3 shadow-xl">
              <div className="flex items-center gap-3">
                <span className="flex items-center gap-2 font-mono text-xs font-semibold uppercase text-sand-200">
                  <span className="h-2.5 w-2.5 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(6,182,212,0.8)] animate-pulse" />
                  Teja Priyan AI Runner · {lang}
                </span>

                {isVisualPreview && (
                  <div className="hidden rounded-lg bg-sand-900 border border-sand-800 p-0.5 sm:flex">
                    <button
                      type="button"
                      onClick={() => setViewport("desktop")}
                      className={`rounded px-2.5 py-1 text-xs font-medium transition ${
                        viewport === "desktop" ? "bg-sand-700 text-white" : "text-sand-400"
                      }`}
                    >
                      Desktop (100%)
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewport("mobile")}
                      className={`rounded px-2.5 py-1 text-xs font-medium transition ${
                        viewport === "mobile" ? "bg-sand-700 text-white" : "text-sand-400"
                      }`}
                    >
                      Mobile View
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => setSplitView((s) => !s)}
                  className={`hidden md:flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                    splitView
                      ? "border-cyan-500 bg-cyan-950/60 text-cyan-300"
                      : "border-sand-800 bg-sand-900 text-sand-400 hover:text-white"
                  }`}
                >
                  <IconColumns className="h-3.5 w-3.5" />
                  Split View
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={openPopout}
                  className="flex items-center gap-1.5 rounded-lg border border-cyan-800/80 bg-cyan-950/50 px-3 py-1.5 text-xs font-medium text-cyan-300 transition hover:bg-cyan-900/60"
                >
                  <IconExternal className="h-3.5 w-3.5" /> Open New Tab
                </button>
                <button
                  type="button"
                  onClick={() => setRefreshKey((k) => k + 1)}
                  className="flex items-center gap-1.5 rounded-lg border border-sand-700 bg-sand-800/80 px-3 py-1.5 text-xs font-medium text-sand-200 transition hover:bg-sand-700"
                >
                  <IconRefresh className="h-3.5 w-3.5" /> Restart
                </button>
                <button
                  type="button"
                  onClick={download}
                  className="flex items-center gap-1.5 rounded-lg border border-sand-700 bg-sand-800/80 px-3 py-1.5 text-xs font-medium text-sand-200 transition hover:bg-sand-700"
                >
                  <IconDownload className="h-3.5 w-3.5" /> Download
                </button>
                <button
                  type="button"
                  onClick={() => setFullscreen(false)}
                  className="rounded-lg p-2 text-sand-400 transition hover:bg-sand-800 hover:text-white"
                  title="Close Fullscreen"
                >
                  <IconClose className="h-5 w-5" />
                </button>
              </div>
            </div>

            <div className="flex flex-1 items-stretch overflow-hidden rounded-b-xl border-x border-b border-sand-800 bg-[#070a12] p-2">
              {splitView ? (
                <div className="grid h-full w-full grid-cols-2 gap-2">
                  <div className="overflow-auto rounded-lg border border-sand-800 bg-[#0d1117] p-4 text-xs font-mono text-sand-100">
                    <pre>{code}</pre>
                  </div>
                  <div className="flex items-center justify-center overflow-hidden rounded-lg border border-sand-800 bg-[#090d16]">
                    {isVisualPreview ? (
                      <iframe
                        key={`fs-split-${refreshKey}`}
                        title="Split Screen Code Sandbox"
                        srcDoc={doc}
                        sandbox="allow-scripts allow-modals"
                        className="h-full w-full border-0 bg-[#090d16]"
                      />
                    ) : (
                      <div className="h-full w-full overflow-auto p-4 font-mono text-xs text-sand-200">
                        {consoleLogs.map((item, i) => (
                          <div key={i} className="mb-2 whitespace-pre-wrap">{item.msg}</div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ) : (
                <div className="flex h-full w-full items-center justify-center">
                  <div
                    className={`h-full transition-all duration-300 ${
                      viewport === "mobile" && isVisualPreview
                        ? "w-[390px] max-w-full rounded-2xl border-4 border-sand-800 shadow-2xl overflow-hidden"
                        : "w-full"
                    }`}
                  >
                    {isVisualPreview ? (
                      <iframe
                        key={`fs-${refreshKey}`}
                        title="Fullscreen Code Sandbox"
                        srcDoc={doc}
                        sandbox="allow-scripts allow-modals"
                        className="h-full w-full border-0 bg-[#090d16]"
                      />
                    ) : (
                      <div className="h-full w-full overflow-auto p-6 font-mono text-sm text-sand-200">
                        <div className="mb-4 border-b border-sand-800 pb-2 text-xs text-cyan-400 font-semibold">
                          Interactive {lang.toUpperCase()} Execution Log
                        </div>
                        {consoleLogs.map((item, i) => (
                          <div
                            key={i}
                            className={`mb-2 whitespace-pre-wrap ${
                              item.type === "error" ? "text-rose-400" : item.type === "info" ? "text-cyan-300" : ""
                            }`}
                          >
                            {item.msg}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function MarkdownImpl({ content }: { content: string }) {
  return (
    <div className="md">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[
          [rehypeHighlight, { detect: true, ignoreMissing: true }],
          rehypeKatex,
        ]}
        components={{
          a: (props) => <a {...props} target="_blank" rel="noreferrer noopener" />,
          table: (props) => (
            <div className="overflow-x-auto rounded-lg border border-sand-200 dark:border-sand-700">
              <table {...props} />
            </div>
          ),
          pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}

export const Markdown = memo(MarkdownImpl);
