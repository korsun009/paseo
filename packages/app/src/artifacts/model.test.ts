import { describe, expect, it } from "vitest";
import type { AgentToolCallItem, StreamItem } from "@/types/stream";
import { collectArtifacts, relativeArtifactPath } from "./model";

const root = "X:/Work/Пример";
function call(output: unknown, name = "imagegen"): AgentToolCallItem {
  return {
    id: "tool-1",
    kind: "tool_call",
    timestamp: new Date(0),
    turnId: "turn",
    payload: {
      source: "agent",
      data: {
        callId: "one",
        name,
        provider: "pi",
        status: "completed",
        error: null,
        detail: { type: "unknown", input: {}, output },
      },
    },
  };
}
const result = {
  content: [
    {
      type: "text",
      text: "Generated image: .pi\\openai-codex-images\\ig_a.png\nLatest: .pi\\openai-codex-images\\latest.png",
    },
  ],
};
function reply(text: string, messageId = "answer"): StreamItem {
  return {
    id: messageId,
    messageId,
    kind: "assistant_message",
    turnId: "turn",
    timestamp: new Date(1),
    text,
  };
}

describe("workspace artifacts", () => {
  it("only offers a complete fenced HTML document and does not invent a workspace path", () => {
    const page = "<html><body>report</body></html>";
    const code = "\x60\x60\x60html\n" + page + "\n";
    expect(collectArtifacts([reply(code)], root)).toEqual([]);
    expect(collectArtifacts([reply(code + "\x60\x60\x60")], root)).toMatchObject([
      { inline: true, html: page },
    ]);
    expect(
      collectArtifacts([reply(code.replace(page, "<b>demo</b>") + "\x60\x60\x60")], root),
    ).toEqual([]);
  });
  it("preserves the latest written page in the turn but never labels a partial edit a snapshot", () => {
    const write = call(null, "write");
    write.payload.data.detail = {
      type: "write",
      filePath: "index.html",
      content: "<html>first</html>",
    };
    expect(collectArtifacts([write], root)[0]?.html).toBe("<html>first</html>");
    const edit = call(null, "edit");
    edit.payload.data.detail = {
      type: "edit",
      filePath: "index.html",
      oldString: "first",
      newString: "second",
    };
    expect(collectArtifacts([write, edit], root)[0]?.html).toBeUndefined();
  });
  it("uses the immutable Pi result, not latest.png or prompt text", () => {
    expect(collectArtifacts([call(result)], root).map((a) => a.path)).toEqual([
      ".pi/openai-codex-images/ig_a.png",
    ]);
    expect(collectArtifacts([call(result, "read")], root)).toEqual([]);
  });
  it("suppresses the fallback when the native image or Markdown is already present", () => {
    expect(
      collectArtifacts(
        [call(result), reply("![Image](file:///cache/foo.png)", "tool-image:one:0")],
        root,
      ),
    ).toEqual([]);
    expect(
      collectArtifacts([call(result), reply("![fox](.pi/openai-codex-images/ig_a.png)")], root),
    ).toEqual([]);
    expect(
      collectArtifacts(
        [call(result), reply("![Image](file:///cache/foo.png)", "tool-image:other:0")],
        root,
      ),
    ).toHaveLength(1);
  });
  it("keeps explicit writes, not arbitrary terminal output, failed calls, or duplicate paths", () => {
    const write = call(null, "write");
    write.payload.data.detail = {
      type: "write",
      filePath: root + "/отчёт 1.html",
      content: "<html></html>",
    };
    expect(
      collectArtifacts([write, write, call("secret.png", "bash")], root).map((a) => a.path),
    ).toEqual(["отчёт 1.html"]);
    write.payload.data.status = "failed";
    expect(collectArtifacts([write], root)).toEqual([]);
  });
  it("rejects links, aliases, traversal, secrets and misleading root prefixes", () => {
    for (const path of [
      "../a.png",
      "C:/etc/a.png",
      "X:/Work/Пример2/foo.png",
      "file:///tmp/x.png",
      "https://x/a.png",
      "\\\\server\\x.png",
      ".git/x.png",
      "a/../../foo.png",
      "a/%2e%2e/a.png",
      "node_modules/demo/a.png",
      "b.png?x",
      "latest.png",
      "folder/.env.png",
      "a\\..\\b.png",
      "report.html:foo.png",
    ]) {
      expect(relativeArtifactPath(path, root), path).toBeNull();
    }
    expect(relativeArtifactPath("x:\\work\\Пример\\docs\\вид (1).png", root)).toBe(
      "docs/вид (1).png",
    );
    expect(relativeArtifactPath("/tmp/Documents/page.html", "/tmp/documents")).toBeNull();
  });
});
