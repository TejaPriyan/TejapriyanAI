/**
 * Pure HTML / iframe sandbox document builders for CodeBlock previews,
 * isolated JS/Python execution, and popout tabs.
 */

export type ConsoleLogEntry = { type: string; msg: string };

/** Escape HTML special characters before interpolating untrusted strings into HTML. */
export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Serialize arbitrary values safely for embedding inside an HTML <script> element. */
export function escapeScriptJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** Wraps standalone HTML, SVG, or Canvas game scripts into a runnable HTML document. */
export function buildSandboxDoc(code: string, lang: string): string {
  const l = lang.toLowerCase();
  const isFullHtml = /<(!doctype|html|head|body)/i.test(code);
  if (isFullHtml) return code;

  if (l === "svg" || code.trim().startsWith("<svg")) {
    return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body { margin:0; display:flex; justify-content:center; align-items:center; min-height:100vh; background:#0b0f19; padding:20px; }
    svg { max-width:90%; max-height:85vh; height:auto; filter: drop-shadow(0 10px 25px rgba(0,0,0,0.5)); }
  </style>
</head>
<body>${code}</body>
</html>`;
  }

  const bodyContent =
    /<[a-z][\s\S]*>/i.test(code) && !l.includes("js")
      ? code
      : `<script>${code.replace(/<\/script/gi, "<\\/script")}</script>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Preview Sandbox</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 16px;
      background: #090d16;
      color: #f1f5f9;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      overflow: auto;
    }
    canvas {
      max-width: 100%;
      height: auto;
      border-radius: 8px;
      box-shadow: 0 12px 36px rgba(0,0,0,0.6);
      background: #000;
    }
    button {
      cursor: pointer;
      font-weight: 600;
      border-radius: 6px;
      border: none;
      padding: 8px 16px;
      background: #0284c7;
      color: white;
      transition: opacity 0.2s;
    }
    button:hover { opacity: 0.9; }
    .tp-err {
      color: #f87171;
      background: #450a0a;
      border: 1px solid #7f1d1d;
      padding: 8px 14px;
      border-radius: 6px;
      margin-top: 12px;
      font-family: monospace;
      font-size: 12px;
      max-width: 90%;
      word-break: break-all;
    }
  </style>
</head>
<body>
  <div id="root"></div>
  <div id="app"></div>
  <script>
    window.onerror = function(msg, url, line) {
      var d = document.createElement('div');
      d.className = 'tp-err';
      d.textContent = 'Runtime error: ' + msg + ' (line ' + line + ')';
      document.body.appendChild(d);
    };
  </script>
  ${bodyContent}
</body>
</html>`;
}

/** Builds an interactive CSS visual test document. */
export function buildCssDoc(css: string): string {
  const safeCss = css.replace(/<\/style/gi, "<\\/style");
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body {
      margin: 0; padding: 24px; background: #0b0f19; color: #f8fafc;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .preview-canvas { max-width: 600px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
    .demo-box { padding: 16px; border-radius: 10px; background: #161e2e; border: 1px solid #233047; }
    ${safeCss}
  </style>
</head>
<body>
  <div class="preview-canvas">
    <div class="demo-box">
      <h3>Live CSS Styling Playground</h3>
      <p>Styles applied dynamically to sample elements:</p>
      <button class="btn btn-primary primary">Primary Button</button>
      <button class="btn btn-secondary secondary">Secondary Button</button>
      <div class="card" style="margin-top:12px; padding:12px; border-radius:8px;">
        <h4>Sample Card Element</h4>
        <p>Interactive styled card container.</p>
        <span class="badge">Badge Pill</span>
      </div>
    </div>
  </div>
</body>
</html>`;
}

/**
 * Wraps a visual preview document inside a sandboxed iframe in the popout tab
 * so untrusted HTML/JS never runs directly on the app's same-origin Blob URL.
 */
export function buildPopoutPreviewDoc(doc: string, lang: string): string {
  const safeTitle = escapeHtml(lang || "Preview");
  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${safeTitle} Preview — Teja Priyan AI</title>
  <style>
    html, body, iframe {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      border: 0;
      background: #090d16;
      overflow: hidden;
    }
  </style>
</head>
<body>
  <iframe id="tp-popout-frame" title="Sandboxed Preview" sandbox="allow-scripts allow-modals"></iframe>
  <script>
    document.getElementById("tp-popout-frame").srcdoc = ${escapeScriptJson(doc)};
  </script>
</body>
</html>`;
}

/** Builds an HTML-escaped standalone terminal output document for popout tabs. */
export function buildPopoutTerminalDoc(
  lang: string,
  consoleLogs: ConsoleLogEntry[]
): string {
  const safeLang = escapeHtml(lang);
  const safeLangUpper = escapeHtml(lang.toUpperCase());
  const renderedLogs = consoleLogs
    .map((entry) => {
      const cls =
        entry.type === "error"
          ? "err"
          : entry.type === "warn"
          ? "warn"
          : entry.type === "info"
          ? "info"
          : "";
      return `<div class="line ${cls}">${escapeHtml(entry.msg)}</div>`;
    })
    .join("");

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>${safeLang} Output — Teja Priyan AI</title>
  <style>
    body { margin:0; padding:24px; background:#070a12; color:#e2e8f0; font-family:monospace; font-size:14px; line-height:1.6; }
    .header { padding-bottom:16px; border-bottom:1px solid #1e293b; margin-bottom:16px; font-weight:bold; color:#38bdf8; }
    .line { white-space:pre-wrap; word-break:break-word; margin-bottom:10px; }
    .err { color:#f87171; }
    .warn { color:#fcd34d; }
    .info { color:#7dd3fc; font-weight:600; }
  </style>
</head>
<body>
  <div class="header">Teja Priyan AI — Standalone ${safeLangUpper} Output Runner</div>
  <div>${renderedLogs}</div>
</body>
</html>`;
}

/**
 * Builds an isolated null-origin sandboxed iframe document that executes
 * JS or simulated Python off the host Next.js window and posts results back.
 */
export function buildExecutionIframeDoc(
  code: string,
  mode: "js" | "python",
  runId: string
): string {
  const serializedCode = escapeScriptJson(code);
  const serializedRunId = escapeScriptJson(runId);
  const serializedMode = escapeScriptJson(mode);

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval';">
</head>
<body>
  <script>
    (function () {
      var CODE = ${serializedCode};
      var RUN_ID = ${serializedRunId};
      var MODE = ${serializedMode};

      function formatConsoleVal(val) {
        if (val === null) return "null";
        if (val === undefined) return "undefined";
        if (typeof val === "object") {
          try {
            return JSON.stringify(val, null, 2);
          } catch (e) {
            return String(val);
          }
        }
        return String(val);
      }

      function runPythonSimulator(pyCode) {
        var outputs = [];
        var lines = pyCode.split("\\n");
        var vars = Object.create(null);

        function evalInScope(expr) {
          var keys = Object.keys(vars);
          var vals = keys.map(function (k) { return vars[k]; });
          return Function.apply(null, keys.concat(["return (" + expr + ")"]))
            .apply(null, vals);
        }

        try {
          for (var i = 0; i < lines.length; i++) {
            var line = lines[i].trim();
            if (!line || line.charAt(0) === "#") continue;

            var printMatch = /^print\\s*\\((.*)\\)$/.exec(line);
            if (printMatch) {
              var argStr = printMatch[1].trim();
              if (
                (argStr.charAt(0) === '"' && argStr.charAt(argStr.length - 1) === '"') ||
                (argStr.charAt(0) === "'" && argStr.charAt(argStr.length - 1) === "'")
              ) {
                outputs.push(argStr.slice(1, -1));
              } else if (argStr.slice(0, 2) === 'f"' || argStr.slice(0, 2) === "f'") {
                var raw = argStr.slice(2, -1);
                raw = raw.replace(/\\{([^}]+)\\}/g, function (_, exp) {
                  try {
                    return String(evalInScope(exp));
                  } catch (e) {
                    return exp;
                  }
                });
                outputs.push(raw);
              } else {
                try {
                  var res = evalInScope(argStr);
                  outputs.push(formatConsoleVal(res));
                } catch (e) {
                  outputs.push(argStr);
                }
              }
              continue;
            }

            var assignMatch = /^([a-zA-Z_]\\w*)\\s*=\\s*(.+)$/.exec(line);
            if (assignMatch) {
              var varName = assignMatch[1];
              var expr = assignMatch[2].trim();
              try {
                vars[varName] = evalInScope(expr);
              } catch (e) {
                vars[varName] = expr;
              }
            }
          }

          if (outputs.length === 0) {
            outputs.push("Python script executed successfully with no stdout output.");
          }
        } catch (err) {
          outputs.push("Traceback (most recent call last):\\n  Error: " + (err && err.message ? err.message : String(err)));
        }
        return outputs.map(function (line) { return { type: "log", msg: line }; });
      }

      function runJs(jsCode) {
        var logs = [];
        var customConsole = {
          log: function () {
            logs.push({ type: "log", msg: Array.prototype.map.call(arguments, formatConsoleVal).join(" ") });
          },
          info: function () {
            logs.push({ type: "info", msg: Array.prototype.map.call(arguments, formatConsoleVal).join(" ") });
          },
          warn: function () {
            logs.push({ type: "warn", msg: Array.prototype.map.call(arguments, formatConsoleVal).join(" ") });
          },
          error: function () {
            logs.push({ type: "error", msg: Array.prototype.map.call(arguments, formatConsoleVal).join(" ") });
          },
          table: function () {
            logs.push({ type: "info", msg: JSON.stringify(arguments[0], null, 2) });
          }
        };

        try {
          var fn = new Function("console", '"use strict";\\n' + jsCode);
          var result = fn(customConsole);
          if (result !== undefined) {
            logs.push({ type: "info", msg: "=> Output: " + formatConsoleVal(result) });
          }
          if (logs.length === 0) {
            logs.push({ type: "log", msg: "Executed cleanly. (No console output produced)" });
          }
        } catch (err) {
          logs.push({ type: "error", msg: "Runtime Error: " + (err && err.message ? err.message : String(err)) });
        }
        return logs;
      }

      var logs = MODE === "python" ? runPythonSimulator(CODE) : runJs(CODE);
      window.parent.postMessage({ source: "tp-sandbox-runner", runId: RUN_ID, logs: logs }, "*");
    })();
  </script>
</body>
</html>`;
}
