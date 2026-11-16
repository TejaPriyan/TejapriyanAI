import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import {
  buildCssDoc,
  buildExecutionIframeDoc,
  buildPopoutPreviewDoc,
  buildPopoutTerminalDoc,
  buildSandboxDoc,
  escapeHtml,
} from "@/lib/codeSandbox";

describe("code sandbox isolation and escaping", () => {
  it("escapes HTML special characters", () => {
    assert.equal(
      escapeHtml(`<script>alert("xss" & '1')</script>`),
      "&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;1&#39;)&lt;/script&gt;"
    );
  });

  it("escapes lang and consoleLogs in popout terminal HTML", () => {
    const html = buildPopoutTerminalDoc("<script>alert(1)</script>", [
      { type: "log", msg: `<img src=x onerror="alert(2)">` },
      { type: "error", msg: `Error: <b>boom</b>` },
    ]);
    assert.equal(html.includes("<script>alert(1)</script>"), false);
    assert.equal(html.includes("<SCRIPT>ALERT(1)</SCRIPT>"), false);
    assert.equal(html.includes(`<img src=x onerror="alert(2)">`), false);
    assert.equal(html.includes("&lt;img src=x onerror=&quot;alert(2)&quot;&gt;"), true);
    assert.equal(html.includes("&lt;b&gt;boom&lt;/b&gt;"), true);
  });

  it("wraps popout preview inside a null-origin sandbox iframe without allow-same-origin", () => {
    const html = buildPopoutPreviewDoc("<h1>Hi</h1><script>alert('</script>')</script>", "html");
    assert.equal(html.includes('sandbox="allow-scripts allow-modals"'), true);
    assert.equal(html.includes("allow-same-origin"), false);
    assert.equal(html.includes("\\u003c/script\\u003e"), true);
  });

  it("builds isolated execution iframe docs with strict CSP and safe JSON serialization", () => {
    const doc = buildExecutionIframeDoc("console.log('</script><img src=x>')", "js", "run-1");
    assert.equal(doc.includes("default-src 'none'"), true);
    assert.equal(doc.includes("\\u003c/script\\u003e"), true);
    assert.equal(doc.includes("tp-sandbox-runner"), true);

    const pyDoc = buildExecutionIframeDoc("print('</script>')", "python", "run-2");
    assert.equal(pyDoc.includes('MODE = "python"'), true);
    assert.equal(pyDoc.includes("\\u003c/script\\u003e"), true);
  });

  it("escapes closing script and style tags in inline preview builders", () => {
    const jsDoc = buildSandboxDoc("const x = '</script>';", "js");
    assert.equal(jsDoc.includes("const x = '<\\/script>';"), true);

    const cssDoc = buildCssDoc("body { color: red; }</style><script>alert(1)</script>");
    assert.equal(cssDoc.includes("<\\/style>"), true);
  });

  it("ensures Markdown.tsx never uses allow-same-origin or host-context eval/new Function", () => {
    const mdPath = path.resolve(process.cwd(), "components", "Markdown.tsx");
    const src = fs.readFileSync(mdPath, "utf-8");
    assert.equal(src.includes("allow-same-origin"), false);
    assert.equal(/\bnew\s+Function\b/.test(src), false);
    assert.equal(/\beval\s*\(/.test(src), false);
    assert.equal(src.includes("URL.revokeObjectURL"), true);
  });

  it("executes JS and Python mode inside isolated iframe script without host window", () => {
    function runIframeScript(html: string) {
      const m = /<script>([\s\S]*)<\/script>/i.exec(html);
      assert.ok(m, "Expected script block in execution iframe doc");
      let posted: any = null;
      const sandbox = {
        window: {
          parent: {
            postMessage(msg: unknown) {
              posted = msg;
            },
          },
        },
        JSON,
        String,
        Object,
        Array,
        Function,
        RegExp,
      };
      vm.runInNewContext(m[1], sandbox);
      return JSON.parse(JSON.stringify(posted));
    }

    const jsRes = runIframeScript(
      buildExecutionIframeDoc('console.log("hi", 2 + 3); return 42;', "js", "run-js")
    );
    assert.equal(jsRes.source, "tp-sandbox-runner");
    assert.equal(jsRes.runId, "run-js");
    assert.deepEqual(jsRes.logs, [
      { type: "log", msg: "hi 5" },
      { type: "info", msg: "=> Output: 42" },
    ]);

    const pyRes = runIframeScript(
      buildExecutionIframeDoc('x = 7\nprint(f"val={x * 2}")\nprint("done")', "python", "run-py")
    );
    assert.equal(pyRes.source, "tp-sandbox-runner");
    assert.equal(pyRes.runId, "run-py");
    assert.deepEqual(pyRes.logs, [
      { type: "log", msg: "val=14" },
      { type: "log", msg: "done" },
    ]);
  });
});
